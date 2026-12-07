"""Tests for the toy environment. Run from the repo root: pytest rl/tests"""

import sys
from pathlib import Path

import numpy as np
import pytest
from gymnasium.utils.env_checker import check_env

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from toy_env import OBS_SIZE, make_toy_env  # noqa: E402

IDLE = [0.0, 0.0, 0.0, 0.0]


def test_passes_gymnasium_env_checker():
    check_env(make_toy_env(), skip_render_check=True)


def test_observation_shape_and_episode_length():
    env = make_toy_env()
    obs, _ = env.reset(seed=0)
    assert obs.shape == (OBS_SIZE,) == (14,)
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


def test_signal_timings_come_from_shared_config():
    env = make_toy_env()
    assert env.dt == 0.1
    assert env.yellow_s == 3.0
    assert env.all_red_s == 2.0
    assert env.min_green == 7.0
    assert env.max_green == 60.0
    assert env.max_wait == 90.0


def test_signal_timings_cannot_be_overridden_in_rl_settings():
    with pytest.raises(ValueError, match="config/default.toml"):
        make_toy_env(min_green_s=3.0)


def test_min_green_blocks_early_switch():
    env = make_toy_env()
    env.reset(seed=0)
    # Ask for approach 2 at the first decision (5 s): green must hold (7 s min green).
    _, _, _, _, info = env.step(2)
    assert info["switched"] is False
    assert env.green == 0


def test_request_is_accepted_once_min_green_has_passed():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    env.reset(seed=0)
    env.step(2)  # t = 5 s, too early
    _, _, _, _, info = env.step(2)  # t = 10 s, the switch started at t = 7 s
    assert info["switched"] is True
    assert env.phase != 0  # amber or all-red now


def test_max_green_forces_a_switch():
    env = make_toy_env()
    env.reset(seed=0)
    switched_at = None
    for t in range(1, 50):
        _, _, _, _, info = env.step(0)  # always ask for the current green
        if info["switched"]:
            switched_at = t * env.decision_s
            break
    assert switched_at is not None
    assert switched_at <= 60.0 + env.decision_s


def test_during_amber_and_all_red_requests_are_ignored():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    env.reset(seed=0)
    env.step(0)
    env.step(1)  # switch to East starts at t = 7 s; amber and all-red run until t = 12 s
    # t = 10 to 15 s: South is requested during all-red. It must be ignored, so
    # East gets green at t = 12 s and keeps it past the min-green window.
    env.step(2)
    assert env.green == 1
    assert env.next_green == 1


def test_one_hot_and_flag_show_the_approach_just_given_green():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    obs, _ = env.reset(seed=0)
    assert obs[12] == 0.0  # not in transition
    assert obs[8:12].tolist() == [1.0, 0.0, 0.0, 0.0]

    env.step(1)  # decision at t = 5 s: nothing yet
    obs, _, _, _, info = env.step(1)  # switch to East starts at t = 7 s
    assert info["switched"] is True
    assert obs[12] == 1.0  # amber or all-red
    assert obs[8:12].tolist() == [0.0, 1.0, 0.0, 0.0]  # East, the one just given green
    assert obs[13] == 0.0  # no green time counted during the transition


def test_green_time_counts_only_during_green_phase():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    obs, _ = env.reset(seed=0)
    for _ in range(3):  # 15 s of green, no switch requested
        obs, *_ = env.step(0)
    assert obs[13] == pytest.approx(15.0 / 60.0, abs=1e-6)


def test_no_vehicles_means_zero_waits():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    obs, _ = env.reset(seed=0)
    for _ in range(10):
        obs, *_ = env.step(0)
    assert obs[0:4].tolist() == [0.0, 0.0, 0.0, 0.0]
    assert obs[4:8].tolist() == [0.0, 0.0, 0.0, 0.0]


def test_wait_slot_is_the_longest_queued_vehicle_and_fifo():
    env = make_toy_env(demand_veh_per_hour=IDLE)
    env.reset(seed=0)
    env.time = 100.0
    env.arrivals[2].append([40.0, 1.0])   # oldest vehicle, arrived at t = 40 s
    env.arrivals[2].append([90.0, 2.0])   # newer vehicles, arrived at t = 90 s
    obs = env._obs()
    assert obs[4 + 2] == pytest.approx(60.0 / 120.0, abs=1e-6)
    assert obs[2] == pytest.approx(3.0 / 50.0, abs=1e-6)


def test_safety_uses_time_since_green_not_vehicle_wait():
    # No vehicles at all: the starved approaches must still be served.
    env = make_toy_env(demand_veh_per_hour=IDLE)
    env.reset(seed=0)
    switches = 0
    for _ in range(240):  # 1200 s with a stubborn policy
        _, _, _, _, info = env.step(0)
        switches += int(info["switched"])
    assert switches >= 10
    assert env.total_served == 0.0


def test_no_approach_waits_far_beyond_max_wait_under_stubborn_policy():
    env = make_toy_env(demand_veh_per_hour=[100.0, 100.0, 100.0, 100.0])
    env.reset(seed=0)
    worst = 0.0
    for _ in range(env.n_steps):
        _, _, _, _, info = env.step(0)
        worst = max(worst, info["max_signal_wait"])
    # Safety layer should keep time without green within max_wait plus one cycle.
    assert worst <= 90.0 + 4 * 60.0 + 10.0
