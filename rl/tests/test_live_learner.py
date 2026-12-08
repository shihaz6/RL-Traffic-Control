"""Tests for the live learner (rl/live_learner.py) and its HTTP server (rl/live_server.py)."""

from __future__ import annotations

import json
import sys
import threading
import urllib.request
from pathlib import Path

import numpy as np
import pytest
import torch

RL_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(RL_DIR))

import export_policy as ep  # noqa: E402
import live_learner as ll  # noqa: E402
import live_server  # noqa: E402


def small_settings(batch: int, epochs: int = 4) -> dict:
    settings = ll.load_live_settings()
    settings["train"]["n_steps"] = batch
    settings["train"]["batch_size"] = 32
    settings["train"]["n_epochs"] = epochs
    return settings


def decision(learner: ll.LiveLearner, rng: np.random.Generator, reward_for: int | None) -> dict:
    """One decision as the browser would send it: sample from the current policy."""
    obs = rng.uniform(0.0, 1.0, size=ll.OBS_SIZE).astype(np.float32)
    with torch.no_grad():
        logits = learner.actor(torch.tensor(obs))
        probs = torch.softmax(logits, dim=-1).numpy().astype(float)
    action = int(rng.choice(ll.N_ACTIONS, p=probs / probs.sum()))
    reward = 0.0 if reward_for is None else (1.0 if action == reward_for else 0.0)
    return {
        "obs": obs.tolist(),
        "next_obs": rng.uniform(0.0, 1.0, size=ll.OBS_SIZE).tolist(),
        "action": action,
        "logp": float(np.log(probs[action])),
        "reward": reward,
        "done": False,
    }


def test_malformed_transitions_are_refused():
    good = {"obs": [0.0] * 14, "next_obs": [0.0] * 14, "action": 1, "logp": -1.0, "reward": -2.0, "done": False}
    ll.validate_transition(good)
    for bad in (
        {**good, "obs": [0.0] * 13},
        {**good, "action": 4},
        {**good, "action": True},
        {**good, "logp": float("nan")},
        {**good, "done": "no"},
        {**good, "next_obs": [0.0, "x"] + [0.0] * 12},
    ):
        with pytest.raises(ValueError):
            ll.validate_transition(bad)


def test_an_update_changes_the_exported_policy_and_passes_the_format_check(tmp_path):
    learner = ll.LiveLearner(seed=2, settings=small_settings(batch=64))
    rng = np.random.default_rng(0)
    before = learner.current_policy()[1]
    learner.add([decision(learner, rng, reward_for=None) for _ in range(64)])
    learner.wait_for_update()

    version, after = learner.current_policy()
    assert version == 1
    assert after["layers"][0]["weight"] != before["layers"][0]["weight"]
    path = tmp_path / "policy.json"
    path.write_text(json.dumps(after))
    policy = ep.load_policy(path)  # raises if the shape or the sizes are wrong
    obs = rng.uniform(0.0, 1.0, size=ll.OBS_SIZE).astype(np.float32)
    with torch.no_grad():
        model_scores = learner.actor(torch.tensor(obs)).numpy()
    assert np.allclose(ep.policy_scores(policy, obs), model_scores, atol=1e-5)


def test_ppo_learns_to_prefer_the_rewarded_approach():
    # A task the policy can learn in a few updates: approach 2 always earns a reward.
    learner = ll.LiveLearner(seed=3, settings=small_settings(batch=128, epochs=4))
    rng = np.random.default_rng(1)
    for _ in range(40):
        learner.add([decision(learner, rng, reward_for=2) for _ in range(128)])
        learner.wait_for_update()
    assert learner.current_policy()[0] == 40

    obs = rng.uniform(0.0, 1.0, size=(200, ll.OBS_SIZE)).astype(np.float32)
    with torch.no_grad():
        probs = torch.softmax(learner.actor(torch.tensor(obs)), dim=-1).numpy()
    assert (probs[:, 2] > 0.8).mean() > 0.9, probs.mean(axis=0)


def test_a_restart_resumes_from_the_checkpoint(tmp_path):
    first = ll.LiveLearner(seed=6, settings=small_settings(batch=64), checkpoint_dir=tmp_path)
    rng = np.random.default_rng(7)
    first.add([decision(first, rng, reward_for=None) for _ in range(64)])
    first.wait_for_update()
    version, policy = first.current_policy()
    assert version == 1 and (tmp_path / "learner.pt").exists()

    second = ll.LiveLearner(seed=99, settings=small_settings(batch=64), checkpoint_dir=tmp_path, resume=True)
    assert second.current_policy() == (1, policy)
    assert second.version == 1


def test_ppo_still_learns_when_rewards_are_large():
    # Rewards near -20 make the critic's loss large. The actor must still learn the
    # difference between approaches (a shared gradient clip used to stop it).
    learner = ll.LiveLearner(seed=8, settings=small_settings(batch=128, epochs=4))
    rng = np.random.default_rng(9)

    def big_reward(action: int) -> float:
        return -19.0 if action == 2 else -20.0

    for _ in range(40):
        batch = []
        for _ in range(128):
            t = decision(learner, rng, reward_for=None)
            t["reward"] = big_reward(t["action"])
            batch.append(t)
        learner.add(batch)
        learner.wait_for_update()
    obs = rng.uniform(0.0, 1.0, size=(200, ll.OBS_SIZE)).astype(np.float32)
    with torch.no_grad():
        probs = torch.softmax(learner.actor(torch.tensor(obs)), dim=-1).numpy()
    assert probs[:, 2].mean() > 0.5, probs.mean(axis=0)


def test_http_server_serves_the_policy_and_accepts_decisions(tmp_path):
    learner = ll.LiveLearner(seed=4, settings=small_settings(batch=64), checkpoint_dir=tmp_path)
    server = live_server.ThreadingHTTPServer(("127.0.0.1", 0), live_server.make_handler(learner))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with urllib.request.urlopen(f"{base}/policy") as res:
            assert res.headers["Access-Control-Allow-Origin"] == "*"
            body = json.loads(res.read())
        assert body["version"] == 0 and body["policy"]["obs_size"] == 14

        rng = np.random.default_rng(5)
        payload = json.dumps({"transitions": [decision(learner, rng, reward_for=None) for _ in range(64)]}).encode()
        req = urllib.request.Request(f"{base}/experience", data=payload, method="POST",
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req) as res:
            reply = json.loads(res.read())
        assert reply["buffered"] in (0, 64)  # 64 decisions fill one batch: an update starts
        learner.wait_for_update()
        assert learner.current_policy()[0] == 1
        assert (tmp_path / "policy.json").exists()  # checkpoint written after the update

        bad = urllib.request.Request(f"{base}/experience", data=b'{"transitions": [{"obs": 1}]}', method="POST")
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(bad)
        assert err.value.code == 400
    finally:
        server.shutdown()
        server.server_close()
