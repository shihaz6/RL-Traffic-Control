"""Tests for the browser policy: the live policy.json written during training, and
policy_test_vectors.json written next to it by rl/export_policy.py."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from stable_baselines3 import PPO

RL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RL_DIR))

import export_policy as ep  # noqa: E402
import train_ppo  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402


def _tiny_model(env) -> PPO:
    return PPO("MlpPolicy", env, n_steps=64, batch_size=32, n_epochs=1, seed=5, verbose=0)


def test_web_policy_is_written_during_training(tmp_path):
    env = make_traffic_env(episode_decisions=40)
    model = _tiny_model(env)
    path = tmp_path / "public" / "policy.json"
    callback = train_ppo.WebPolicyCallback(path, every=64, source_name="tiny")

    model.learn(total_timesteps=128, callback=callback)

    assert path.exists()
    assert not path.with_name(path.name + ".writing").exists()  # temp file was renamed away
    policy = ep.load_policy(path)
    assert policy["version"] == 1
    raw = json.loads(path.read_text())
    assert raw["source"] == "tiny"


def test_test_vectors_match_the_policy_file_and_the_model(tmp_path):
    env = make_traffic_env(episode_decisions=40)
    model = _tiny_model(env)
    model.learn(total_timesteps=128)
    policy_path = tmp_path / "policy.json"
    policy_path.write_text(json.dumps(ep.export_policy(model, source_name="tiny.zip", version=1)))
    vectors_path = tmp_path / "policy_test_vectors.json"

    doc = ep.write_test_vectors(model, policy_path, vectors_path, cases=5)

    on_disk = json.loads(vectors_path.read_text())
    assert on_disk == doc
    assert on_disk["format"] == "policy_test_vectors"
    assert on_disk["policy_sha256"] == hashlib.sha256(policy_path.read_bytes()).hexdigest()
    assert len(on_disk["cases"]) == 5

    policy = ep.load_policy(policy_path)
    for case in on_disk["cases"]:
        scores = ep.policy_scores(policy, np.asarray(case["obs"], dtype=np.float32))
        assert np.max(np.abs(scores - np.asarray(case["scores"]))) <= on_disk["tolerance"]
        assert int(np.argmax(scores)) == case["action"]
