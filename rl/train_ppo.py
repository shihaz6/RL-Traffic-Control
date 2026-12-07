"""PPO training on the toy environment (Workstream 2).

Run from the repo root.
Windows (PowerShell or cmd):
    .venv\Scripts\python rl\train_ppo.py            # uses [train] in rl/settings.toml
    .venv\Scripts\python rl\train_ppo.py --timesteps 2000
macOS or Linux:
    .venv/bin/python rl/train_ppo.py
    .venv/bin/python rl/train_ppo.py --timesteps 2000

Long runs (Colab) save a checkpoint every --checkpoint-every steps. If the
session stops, run the same command again with --resume latest: training
continues from the newest checkpoint in --out, or starts fresh if there is none.

    .venv/bin/python rl/train_ppo.py --timesteps 2000000 --out /path/to/drive --resume latest

Files written to --out (default rl/checkpoints/, git-ignored):
    ckpt<tag>_<steps>_steps.zip   periodic checkpoints, used by --resume
    ppo_toy_<timesteps><tag>.zip  final model, written when the target is reached

Step counts: PPO only stops at the end of a rollout (n_steps), so a run can
finish up to n_steps past --timesteps. The file name keeps the requested number.

Limits of a resume: the PPO rollout buffer is not saved, so up to one rollout
(n_steps) of experience is lost. The demand-scale sampler restarts its random
sequence. The hyperparameters (gamma, learning rate, n_steps) come from the
checkpoint, so --gamma and the [train] values are ignored when resuming.
"""

from __future__ import annotations

import argparse
import re
import sys
import tomllib
from pathlib import Path

import gymnasium as gym
import numpy as np
from stable_baselines3 import PPO
from stable_baselines3.common.callbacks import CheckpointCallback

sys.path.insert(0, str(Path(__file__).resolve().parent))
from toy_env import SETTINGS_PATH, make_toy_env  # noqa: E402


class RandomDemandWrapper(gym.Wrapper):
    """Each episode uses one demand scale drawn from the training set."""

    def __init__(self, env, scales: list[float], seed: int):
        super().__init__(env)
        self.scales = list(scales)
        self.rng = np.random.default_rng(seed)

    def reset(self, **kwargs):
        self.env.unwrapped.set_demand_scale(float(self.rng.choice(self.scales)))
        return self.env.reset(**kwargs)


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
    parser.add_argument("--reward-mode", choices=["queue", "queue_seconds"], default=None)
    parser.add_argument("--reward-scale", type=float, default=None)
    parser.add_argument("--gamma", type=float, default=None)
    parser.add_argument("--switch-penalty", type=float, default=None)
    parser.add_argument("--tag", type=str, default="", help="suffix for the checkpoint and model names")
    parser.add_argument("--checkpoint-every", type=int, default=None,
                        help="save a checkpoint every N steps (0 turns checkpoints off)")
    parser.add_argument("--resume", type=str, default=None,
                        help="'latest' (newest checkpoint in --out, or fresh if none) or a .zip path")
    args = parser.parse_args()

    with open(SETTINGS_PATH, "rb") as f:
        train_cfg = tomllib.load(f)["train"]

    timesteps = args.timesteps or int(train_cfg["total_timesteps"])
    ckpt_dir = Path(args.out or train_cfg["checkpoint_dir"])
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    checkpoint_every = (
        args.checkpoint_every if args.checkpoint_every is not None else int(train_cfg["checkpoint_every"])
    )
    suffix = f"_{args.tag}" if args.tag else ""
    prefix = f"ckpt{suffix}"

    env_overrides = {}
    if args.reward_mode is not None:
        env_overrides["reward_mode"] = args.reward_mode
    if args.reward_scale is not None:
        env_overrides["reward_scale"] = args.reward_scale
    if args.switch_penalty is not None:
        env_overrides["switch_penalty"] = args.switch_penalty
    env = RandomDemandWrapper(
        make_toy_env(**env_overrides),
        scales=[float(s) for s in train_cfg["train_demand_scales"]],
        seed=int(train_cfg["seed"]),
    )
    gamma = args.gamma if args.gamma is not None else float(train_cfg["gamma"])
    model = build_model(env, train_cfg, gamma, args.resume, ckpt_dir, prefix)

    if model.num_timesteps >= timesteps:
        print(f"Already at {model.num_timesteps} steps (target {timesteps}); nothing to train.")
    else:
        callbacks = []
        if checkpoint_every > 0:
            callbacks.append(CheckpointCallback(
                save_freq=checkpoint_every, save_path=str(ckpt_dir), name_prefix=prefix))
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
