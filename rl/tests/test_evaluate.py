"""Tests for baselines and the evaluation harness (real environment). Run: pytest rl/tests"""

import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from baselines import fixed_timer_action, max_pressure_action  # noqa: E402
from evaluate import evaluate_policy, eval_episodes, fixed_policy, summarise  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402


def make_obs(queue_veh, green, in_transition=0.0, time_in_green_s=0.0):
    """An observation in the layout of docs/interfaces.md (queue_scale 50, max_green 60)."""
    obs = np.zeros(14, dtype=np.float32)
    obs[0:4] = np.asarray(queue_veh, dtype=np.float32) / 50.0
    obs[8 + green] = 1.0
    obs[12] = in_transition
    obs[13] = 0.0 if in_transition else min(time_in_green_s / 60.0, 1.0)
    return obs


def test_fixed_timer_holds_green_for_30_seconds():
    assert fixed_timer_action(make_obs([0, 0, 0, 0], green=1, time_in_green_s=20.0)) == 1
    assert fixed_timer_action(make_obs([0, 0, 0, 0], green=1, time_in_green_s=30.0)) == 2


def test_fixed_timer_real_environment_first_green_is_30_seconds():
    env = make_traffic_env()
    obs, _ = env.reset(seed=0, options={"scenario": "light", "demand_scale": 1.0})
    first_change = None
    for step in range(20):
        obs, _, _, _, _ = env.step(fixed_timer_action(obs))
        if int(np.argmax(obs[8:12])) != 0 and first_change is None:
            first_change = step + 1
    # 30 s green = 6 decisions of 5 s. The 7th decision is amber and all-red (5 s),
    # and the observation shows the new approach from then on.
    assert first_change == 7


def test_max_pressure_picks_most_queued_approach():
    assert max_pressure_action(make_obs([1, 2, 30, 3], green=0)) == 2


def test_max_pressure_keeps_green_on_tie():
    assert max_pressure_action(make_obs([5, 5, 5, 5], green=3)) == 3


def test_evaluate_returns_one_row_per_episode():
    episodes = [("light", 1.0, 1000), ("peak", 1.0, 1001)]
    rows = evaluate_policy(fixed_policy(), episodes=episodes)
    assert [(r["scenario"], r["seed"]) for r in rows] == [("light", 1000), ("peak", 1001)]
    for r in rows:
        assert r["avg_queue_veh"] >= 0
        assert r["served_veh"] > 0
        assert r["max_wait_s"] >= 0


def test_eval_episodes_cover_every_scenario_scale_and_seed():
    episodes = eval_episodes()
    assert len(episodes) == 4 * 3 * 10
    assert len({scenario for scenario, _, _ in episodes}) == 4


def test_summarise_gives_mean_and_std_per_metric():
    rows = [
        {"avg_queue_veh": 1.0, "avg_delay_s": 10.0, "max_wait_s": 50.0, "served_veh": 100.0},
        {"avg_queue_veh": 3.0, "avg_delay_s": math.nan, "max_wait_s": 70.0, "served_veh": 300.0},
    ]
    s = summarise(rows)
    assert s["avg_queue_veh"] == (2.0, 1.0)
    assert s["avg_delay_s"][0] == 10.0  # nan is ignored
    assert np.isclose(s["served_veh"][0], 200.0)
