"""Tests for rl/export_policy.py: the exported policy.json must reproduce the PPO model."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pytest
from stable_baselines3 import PPO

RL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RL_DIR))

import export_policy as ep  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402

SHORT_EPISODE_DECISIONS = 40  # keeps the test fast (the full hour is 720)


@pytest.fixture(scope="module")
def model() -> PPO:
    env = make_traffic_env(episode_decisions=SHORT_EPISODE_DECISIONS)
    trained = PPO("MlpPolicy", env, n_steps=64, batch_size=32, n_epochs=1, seed=3, verbose=0)
    trained.learn(total_timesteps=128)
    return trained


def test_exported_json_has_the_agreed_shape(model, tmp_path):
    exported = ep.export_policy(model, source_name="test.zip", version=1)
    path = tmp_path / "policy.json"
    path.write_text(json.dumps(exported))

    raw = json.loads(path.read_text())
    assert raw["version"] == 1
    assert raw["obs_size"] == 14
    assert raw["action_map"] == ["N", "E", "S", "W"]
    assert raw["obs_scale"] == {"queue": 50.0, "wait": 120.0, "max_green_s": 60.0}
    assert [layer["activation"] for layer in raw["layers"]] == ["tanh", "tanh"]
    assert len(raw["layers"][0]["weight"][0]) == 14
    assert len(raw["output"]["weight"]) == 4
    assert raw["output"]["activation"] == "none"


def test_exported_policy_matches_model_on_every_decision(model, tmp_path):
    path = tmp_path / "policy.json"
    path.write_text(json.dumps(ep.export_policy(model, source_name="test.zip", version=1)))
    policy = ep.load_policy(path)

    result = ep.check_policy(
        model, policy,
        episodes=[("peak", 1.0, 1000), ("light", 0.5, 1001)],
        random_obs=200,
        env=make_traffic_env(episode_decisions=SHORT_EPISODE_DECISIONS),
    )

    assert result["agree"] == result["decisions"]
    assert result["decisions"] == 2 * SHORT_EPISODE_DECISIONS + 200
    assert result["max_score_gap"] < 1e-4


def test_load_policy_rejects_wrong_observation_size(model, tmp_path):
    raw = ep.export_policy(model, source_name="test.zip", version=1)
    raw["obs_size"] = 12
    path = tmp_path / "bad.json"
    path.write_text(json.dumps(raw))

    with pytest.raises(ValueError, match="obs_size"):
        ep.load_policy(path)


def test_load_policy_rejects_wrong_layer_wiring(model, tmp_path):
    raw = ep.export_policy(model, source_name="test.zip", version=1)
    raw["layers"][1]["weight"] = [[0.0] * 10 for _ in range(64)]  # input 10, should be 64
    path = tmp_path / "bad.json"
    path.write_text(json.dumps(raw))

    with pytest.raises(ValueError, match="input size"):
        ep.load_policy(path)
