"""PPO training on the toy environment (Workstream 2 smoke test).

Run from the repo root.
Windows (PowerShell or cmd):
    .venv\Scripts\python rl\train_ppo.py            # uses [train] in rl/settings.toml
    .venv\Scripts\python rl\train_ppo.py --timesteps 2000
macOS or Linux:
    .venv/bin/python rl/train_ppo.py
    .venv/bin/python rl/train_ppo.py --timesteps 2000

Checkpoints are written to rl/checkpoints/ (git-ignored).
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from pathlib import Path

from stable_baselines3 import PPO

sys.path.insert(0, str(Path(__file__).resolve().parent))
from toy_env import SETTINGS_PATH, make_toy_env  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--timesteps", type=int, default=None)
    parser.add_argument("--out", type=str, default=None)
    args = parser.parse_args()

    with open(SETTINGS_PATH, "rb") as f:
        train_cfg = tomllib.load(f)["train"]

    timesteps = args.timesteps or int(train_cfg["total_timesteps"])
    ckpt_dir = Path(args.out or train_cfg["checkpoint_dir"])
    ckpt_dir.mkdir(parents=True, exist_ok=True)

    env = make_toy_env()
    model = PPO(
        "MlpPolicy",
        env,
        learning_rate=float(train_cfg["learning_rate"]),
        n_steps=int(train_cfg["n_steps"]),
        batch_size=int(train_cfg["batch_size"]),
        n_epochs=int(train_cfg["n_epochs"]),
        gamma=float(train_cfg["gamma"]),
        seed=int(train_cfg["seed"]),
        verbose=1,
    )
    model.learn(total_timesteps=timesteps)

    out_path = ckpt_dir / f"ppo_toy_{timesteps}.zip"
    model.save(out_path)
    print(f"Saved {out_path}")


if __name__ == "__main__":
    main()
