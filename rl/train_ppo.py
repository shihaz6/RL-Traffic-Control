"""PPO training on the REAL environment (Workstream 2).

The environment is rl/traffic_env.py (Rust core through traffic_py). Each episode
draws a scenario and a demand scale, so training is not limited to one demand.
Settings are in [train] and [traffic_env] in rl/settings.toml.

Build traffic_py first (see bindings/py/README.md). Then, from the repo root:
    .venv/bin/python rl/train_ppo.py                     # total_timesteps from settings
    .venv/bin/python rl/train_ppo.py --timesteps 20000 --tag smoke

Long runs (Colab) save a checkpoint every --checkpoint-every steps. If the
session stops, run the same command again with --resume latest: training
continues from the newest checkpoint in --out, or starts fresh if there is none.

    .venv/bin/python rl/train_ppo.py --timesteps 2000000 --out /path/to/drive --resume latest

Files written to --out (default rl/checkpoints/, git-ignored):
    ckpt<tag>_<steps>_steps.zip   periodic checkpoints, used by --resume
    ppo_toy_<timesteps><tag>.zip  final model, written when the target is reached
                                  (the name is kept for continuity with earlier runs)

Step counts: PPO only stops at the end of a rollout (n_steps), so a run can
finish up to n_steps past --timesteps. The file name keeps the requested number.

Limits of a resume: the PPO rollout buffer is not saved, so up to one rollout
(n_steps) of experience is lost. The environment's random stream restarts from
the training seed, so episodes after a resume repeat those from the start. The
hyperparameters (gamma, learning rate, n_steps) come from the checkpoint, so
--gamma and the [train] values are ignored when resuming.
"""

from __future__ import annotations

import argparse
import re
import sys
import tomllib
from pathlib import Path

import json

from stable_baselines3 import PPO
from stable_baselines3.common.callbacks import BaseCallback, CheckpointCallback

sys.path.insert(0, str(Path(__file__).resolve().parent))
from export_policy import export_policy as policy_json_for  # noqa: E402
from toy_env import SETTINGS_PATH  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402


def write_web_policy(model: PPO, path: Path, source_name: str) -> None:
    """Write policy.json for the browser. The page may read it at any time, so the
    file is written to a temporary name and then renamed: a reader never sees half a file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".writing")
    with open(tmp, "w") as f:
        json.dump(policy_json_for(model, source_name=source_name, version=1), f)
    tmp.replace(path)


class WebPolicyCallback(BaseCallback):
    """Keeps the browser's policy.json up to date during training, every `every` steps,
    and once more when training ends."""

    def __init__(self, path: Path, every: int, source_name: str):
        super().__init__()
        self.path = path
        self.every = every
        self.source_name = source_name
        self._next = 0

    def _on_training_start(self) -> None:
        self._next = self.model.num_timesteps + self.every

    def _on_step(self) -> bool:
        if self.num_timesteps >= self._next:
            write_web_policy(self.model, self.path, self.source_name)
            self._next = self.num_timesteps + self.every
            print(f"Browser policy written at {self.num_timesteps} steps")
        return True

    def _on_training_end(self) -> None:
        write_web_policy(self.model, self.path, self.source_name)


def latest_checkpoint(ckpt_dir: Path, prefix: str) -> Path | None:
    """Return the checkpoint with the most steps for this prefix, or None."""
    pattern = re.compile(re.escape(prefix) + r"_(\d+)_steps\.zip")
    found = []
    for path in ckpt_dir.glob(f"{prefix}_*_steps.zip"):
        match = pattern.fullmatch(path.name)
        if match:
            found.append((int(match.group(1)), path))
    if not found:
        return None
    return max(found, key=lambda item: item[0])[1]


def build_model(env, train_cfg: dict, gamma: float, resume: str | None,
                ckpt_dir: Path, prefix: str) -> PPO:
    if resume:
        path = latest_checkpoint(ckpt_dir, prefix) if resume == "latest" else Path(resume)
        if path is not None:
            print(f"Resuming from {path}")
            return PPO.load(path, env=env, verbose=1)
        print(f"No checkpoint named {prefix}_<steps>_steps.zip in {ckpt_dir}; starting fresh.")
    return PPO(
        "MlpPolicy",
        env,
        learning_rate=float(train_cfg["learning_rate"]),
        n_steps=int(train_cfg["n_steps"]),
        batch_size=int(train_cfg["batch_size"]),
        n_epochs=int(train_cfg["n_epochs"]),
        gamma=gamma,
        seed=int(train_cfg["seed"]),
        verbose=1,
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--timesteps", type=int, default=None, help="total training steps (not extra steps)")
    parser.add_argument("--out", type=str, default=None)
    parser.add_argument("--reward-scale", type=float, default=None,
                        help="override queue_second_reward_scale in [traffic_env]")
    parser.add_argument("--gamma", type=float, default=None)
    parser.add_argument("--tag", type=str, default="", help="suffix for the checkpoint and model names")
    parser.add_argument("--checkpoint-every", type=int, default=None,
                        help="save a checkpoint every N steps (0 turns checkpoints off)")
    parser.add_argument("--resume", type=str, default=None,
                        help="'latest' (newest checkpoint in --out, or fresh if none) or a .zip path")
    parser.add_argument("--web-policy", type=str, default=None,
                        help="write the browser's policy.json here during training (see --web-every)")
    parser.add_argument("--web-every", type=int, default=50000,
                        help="steps between browser policy updates (with --web-policy)")
    args = parser.parse_args()

    with open(SETTINGS_PATH, "rb") as f:
        settings = tomllib.load(f)
    train_cfg = settings["train"]

    timesteps = args.timesteps or int(train_cfg["total_timesteps"])
    ckpt_dir = Path(args.out or train_cfg["checkpoint_dir"])
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_every = (
        args.checkpoint_every if args.checkpoint_every is not None else int(train_cfg["checkpoint_every"])
    )
    suffix = f"_{args.tag}" if args.tag else ""
    prefix = f"ckpt{suffix}"

    overrides = {}
    if args.reward_scale is not None:
        overrides["queue_second_reward_scale"] = args.reward_scale
    env = make_traffic_env(**overrides)
    # Seed the environment's random stream once, so the episodes are reproducible.
    env.reset(seed=int(train_cfg["seed"]))

    gamma = args.gamma if args.gamma is not None else float(train_cfg["gamma"])
    model = build_model(env, train_cfg, gamma, args.resume, ckpt_dir, prefix)

    if model.num_timesteps >= timesteps:
        print(f"Already at {model.num_timesteps} steps (target {timesteps}); nothing to train.")
    else:
        callbacks = []
        if checkpoint_every > 0:
            callbacks.append(CheckpointCallback(
                save_freq=checkpoint_every, save_path=str(ckpt_dir), name_prefix=prefix))
        if args.web_policy:
            callbacks.append(WebPolicyCallback(
                Path(args.web_policy), args.web_every, source_name=f"{prefix}"))
        # With reset_num_timesteps=False, SB3 adds the steps already done to this
        # value, so pass only the remaining steps.
        model.learn(
            total_timesteps=timesteps - model.num_timesteps,
            reset_num_timesteps=False,
            callback=callbacks or None,
        )

    out_path = ckpt_dir / f"ppo_toy_{timesteps}{suffix}.zip"
    model.save(out_path)
    print(f"Saved {out_path} ({model.num_timesteps} steps)")


if __name__ == "__main__":
    main()
