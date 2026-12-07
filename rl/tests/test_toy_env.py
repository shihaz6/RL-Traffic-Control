"""Tests for the toy environment. Run from the repo root: pytest rl/tests"""

import sys
from pathlib import Path

import numpy as np
from gymnasium.utils.env_checker import check_env

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from toy_env import OBS_SIZE, make_toy_env  # noqa: E402


def test_passes_gymnasium_env_checker():
    check_env(make_toy_env(), skip_render_check=True)


def test_observation_shape_and_episode_length():
    env = make_toy_env()
    obs, _ = env.reset(seed=0)
    assert obs.shape == (OBS_SIZE,)
    steps = 0
    truncated = False
    while not truncated:
        obs, _, _, truncated, _ = env.step(0)
        steps += 1
    assert steps == 720  # 3600 s / 5 s


def test_same_seed_gives_same_run():
    def run(seed):
        env = make_toy_env()
        env.reset(seed=seed)
        rewards = []
        for t in range(100):
            _, r, _, _, _ = env.step(t % 4)
            rewards.append(r)
        return np.array(rewards)

    assert np.array_equal(run(7), run(7))
    assert not np.array_equal(run(7), run(8))


def test_min_green_blocks_early_switch():
    env = make_toy_env()
    env.reset(seed=0)
    # Ask for approach 2 at the first decision: green must hold (7 s min green).
    _, _, _, _, info = env.step(2)
    assert info["switched"] is False
    assert env.green == 0


def test_max_green_forces_a_switch():
    env = make_toy_env()
    env.reset(seed=0)
    switched_at = None
    for t in range(1, 50):
        _, _, _, _, info = env.step(0)  # always ask for the current green
        if info["switched"]:
            switched_at = t * env.dt
            break
    assert switched_at is not None
    assert switched_at <= 60.0 + env.dt


def test_no_approach_waits_far_beyond_max_wait_under_stubborn_policy():
    env = make_toy_env(demand_veh_per_hour=[100.0, 100.0, 100.0, 100.0])
    env.reset(seed=0)
    worst = 0.0
    for _ in range(env.n_steps):
        _, _, _, _, info = env.step(0)
        worst = max(worst, info["max_wait"])
    # Safety layer should keep waits within max_wait plus one cycle.
    assert worst <= 90.0 + 4 * 60.0 + 10.0
