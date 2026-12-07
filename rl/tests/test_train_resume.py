"""Tests for checkpointing and resuming in rl/train_ppo.py."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from stable_baselines3 import PPO

RL_DIR = Path(__file__).resolve().parents[1]
TRAIN = RL_DIR / "train_ppo.py"
sys.path.insert(0, str(RL_DIR))

import train_ppo  # noqa: E402


def _touch(folder: Path, names: list[str]) -> None:
    for name in names:
        (folder / name).write_bytes(b"")


def test_latest_checkpoint_picks_most_steps_for_the_same_prefix(tmp_path):
    _touch(tmp_path, ["ckpt_512_steps.zip", "ckpt_2560_steps.zip", "ckpt_1024_steps.zip"])
    _touch(tmp_path, ["ckpt_colab_9999_steps.zip", "ppo_toy_4096.zip"])

    found = train_ppo.latest_checkpoint(tmp_path, "ckpt")

    assert found == tmp_path / "ckpt_2560_steps.zip"


def test_latest_checkpoint_respects_the_tag(tmp_path):
    _touch(tmp_path, ["ckpt_colab_512_steps.zip", "ckpt_colab_1024_steps.zip"])

    assert train_ppo.latest_checkpoint(tmp_path, "ckpt_colab") == tmp_path / "ckpt_colab_1024_steps.zip"
    assert train_ppo.latest_checkpoint(tmp_path, "ckpt") is None


def test_resume_continues_to_the_target_and_writes_checkpoints(tmp_path):
    # Small targets: one PPO rollout is n_steps (2048) steps, so each run ends at a rollout boundary.
    base = [sys.executable, str(TRAIN), "--out", str(tmp_path), "--checkpoint-every", "1024", "--tag", "t"]

    subprocess.run([*base, "--timesteps", "2048"], check=True, capture_output=True)
    first = PPO.load(tmp_path / "ppo_toy_2048_t.zip")
    assert first.num_timesteps == 2048

    subprocess.run([*base, "--timesteps", "4096", "--resume", "latest"], check=True, capture_output=True)
    second = PPO.load(tmp_path / "ppo_toy_4096_t.zip")
    assert second.num_timesteps == 4096
    assert (tmp_path / "ckpt_t_2048_steps.zip").exists()
    assert (tmp_path / "ckpt_t_3072_steps.zip").exists()


def test_resume_with_no_checkpoint_starts_fresh(tmp_path):
    result = subprocess.run(
        [sys.executable, str(TRAIN), "--out", str(tmp_path), "--checkpoint-every", "0",
         "--timesteps", "2048", "--resume", "latest"],
        check=True, capture_output=True, text=True,
    )
    assert "starting fresh" in result.stdout
    assert PPO.load(tmp_path / "ppo_toy_2048.zip").num_timesteps == 2048
