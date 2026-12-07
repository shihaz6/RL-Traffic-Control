"""Tests for the real environment (Rust core via traffic_py).

Run from the repo root, with traffic_py built into the active venv (bindings/py/README.md):
    pytest rl/tests/test_traffic_env.py
"""

import sys
from pathlib import Path

import numpy as np
import pytest
from gymnasium.utils.env_checker import check_env

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

traffic_py = pytest.importorskip("traffic_py")

from toy_env import OBS_SIZE  # noqa: E402
from traffic_env import TrafficEnv, make_traffic_env  # noqa: E402


def test_passes_gymnasium_env_checker():
    check_env(make_traffic_env(), skip_render_check=True)


def test_spaces_match_the_toy_environment():
    env = make_traffic_env()
    assert env.observation_space.shape == (OBS_SIZE,) == (14,)
    assert env.observation_space.dtype == np.float32
    assert env.action_space.n == 4


def test_episode_is_720_decisions():
    env = make_traffic_env()
    env.reset(seed=0)
    steps = 0
    truncated = False
    while not truncated:
        _, _, _, truncated, _ = env.step(0)
        steps += 1
    assert steps == 720
    assert env.decisions == 720


def test_each_decision_is_five_simulated_seconds():
    env = make_traffic_env()
    env.reset(seed=0)
    env.step(0)
    env.step(0)
    assert env.sim.state()["time"] == pytest.approx(10.0, abs=1e-6)


def test_same_seed_gives_the_same_episode():
    def run(seed):
        env = make_traffic_env()
        obs, info = env.reset(seed=seed)
        trace = [obs.copy()]
        rewards = []
        for t in range(60):
            obs, reward, _, _, _ = env.step(t % 4)
            trace.append(obs.copy())
            rewards.append(reward)
        return info, np.array(trace), np.array(rewards)

    info_a, obs_a, rew_a = run(11)
    info_b, obs_b, rew_b = run(11)
    assert info_a == info_b
    assert np.array_equal(obs_a, obs_b)
    assert np.array_equal(rew_a, rew_b)

    info_c, _, _ = run(12)
    assert info_c != info_a  # a different seed gives a different episode


def test_each_episode_draws_scenario_scale_and_seed():
    env = make_traffic_env()
    scenarios, scales = set(), []
    for seed in range(40):
        _, info = env.reset(seed=seed)
        scenarios.add(info["scenario"])
        scales.append(info["demand_scale"])
    assert scenarios == {"light", "normal", "peak", "uneven"}
    assert min(scales) >= 0.6 and max(scales) <= 1.4
    assert len(set(scales)) > 1


def test_safety_layer_overrides_an_early_switch_request():
    env = make_traffic_env()
    env.reset(seed=0, options={"scenario": "normal", "demand_scale": 1.0})
    _, _, _, _, info = env.step(2)  # t = 5 s: minimum green (7 s) has not passed
    assert info["switched"] is False
    assert env.sim.state()["green"] == 0


def test_safety_layer_forces_a_switch_under_a_stubborn_policy():
    env = make_traffic_env()
    env.reset(seed=3, options={"scenario": "normal", "demand_scale": 1.0})
    first_switch = None
    for t in range(1, 25):
        _, _, _, _, info = env.step(0)  # always ask for the current green
        if info["switched"] and first_switch is None:
            first_switch = t * 5.0
    assert first_switch is not None
    assert first_switch <= 60.0 + 5.0  # max green is 60 s
    # Under the same stubborn policy the other approaches still get green.
    greens = set()
    for _ in range(60):
        _, _, _, _, _ = env.step(0)
        greens.add(env.sim.state()["green"])
    assert len(greens) >= 2


def test_true_statistics_are_exposed_and_consistent():
    env = make_traffic_env()
    env.reset(seed=5, options={"scenario": "peak", "demand_scale": 1.0})
    for t in range(120):
        _, reward, _, _, info = env.step(t % 4)
        true = info["true"]
        assert set(true) == {
            "waiting_vehicles",
            "waiting_seconds",
            "longest_wait_s",
            "served",
            "queue_seconds",
        }
        assert true["waiting_vehicles"] >= 0
        assert true["waiting_seconds"] >= 0.0
        assert true["longest_wait_s"] <= true["waiting_seconds"] + 1e-9
        assert true["served"] >= 0
        assert true["queue_seconds"] >= 0.0
        # Reward is computed from the true queue-seconds, not from the sensor.
        assert reward == pytest.approx(-true["queue_seconds"] * env.reward_scale)


def test_queue_seconds_count_slow_moving_vehicles():
    # Under peak demand there are waiting vehicles that the sensor's queue does not
    # count (for example, creeping ones). Queue-seconds must still see them.
    env = make_traffic_env()
    env.reset(seed=9, options={"scenario": "peak", "demand_scale": 1.0})
    hidden = 0
    for t in range(200):
        obs, _, _, _, info = env.step(t % 4)
        sensor_queue = round(float(obs[:4].sum() * env.queue_scale))
        if info["true"]["waiting_vehicles"] > sensor_queue:
            hidden += 1
    assert hidden > 0


def test_observation_matches_the_documented_layout():
    env = make_traffic_env()
    obs, _ = env.reset(seed=1, options={"scenario": "normal", "demand_scale": 1.0})
    # Right after reset: nothing queued, North green, not in transition.
    assert obs[0:8].tolist() == [0.0] * 8
    assert obs[8:12].tolist() == [1.0, 0.0, 0.0, 0.0]
    assert obs[12] == 0.0
    assert obs[13] == 0.0
    for _ in range(200):
        obs, *_ = env.step(0)
        assert np.all(obs[4:8] <= 5.0 + 1e-6)
        assert obs[13] <= 1.0 + 1e-6
        if obs[12] == 1.0:
            assert obs[13] == 0.0  # no green time counted during the transition


def test_constructs_inside_subprocess_workers():
    from stable_baselines3.common.vec_env import SubprocVecEnv

    venv = SubprocVecEnv([make_traffic_env, make_traffic_env])
    try:
        obs = venv.reset()
        assert obs.shape == (2, OBS_SIZE)
        for _ in range(5):
            obs, rewards, dones, _ = venv.step(np.array([0, 1]))
            assert obs.shape == (2, OBS_SIZE)
            assert rewards.shape == (2,)
    finally:
        venv.close()
