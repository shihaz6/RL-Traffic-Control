"""Tests for baselines and the evaluation harness (real environment). Run: pytest rl/tests"""

import math
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import traffic_py  # noqa: E402

from baselines import fixed_timer_action, max_pressure_action  # noqa: E402
from evaluate import episodes_for, evaluate, run_policy, summarise  # noqa: E402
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


def test_max_pressure_picks_most_queued_approach():
    assert max_pressure_action(make_obs([1, 2, 30, 3], green=0)) == 2


def test_max_pressure_keeps_green_on_tie():
    assert max_pressure_action(make_obs([5, 5, 5, 5], green=3)) == 3


def test_policy_and_baseline_see_the_same_traffic():
    # Same scenario, demand and seed: the arrivals must match whatever the controller does.
    env = make_traffic_env()
    for scenario, scale, seed in [("peak", 0.8, 2000), ("uneven", 1.2, 2003)]:
        baseline = traffic_py.run_episode("fixed", scenario, seed, scale)
        for policy in (lambda obs: 0, lambda obs: 2):
            ppo_side = run_policy(env, policy, scenario, scale, seed)
            assert ppo_side["arrived"] == baseline["arrived"]


def test_evaluate_rows_carry_the_summary_fields():
    episodes = [("light", 1.0, 2000), ("peak", 1.0, 2001)]
    rows = evaluate("fixed", episodes)
    assert [(r["scenario"], r["seed"]) for r in rows] == [("light", 2000), ("peak", 2001)]
    for r in rows:
        assert r["served"] > 0
        assert r["worst_wait_s"] >= 0
        assert r["avg_queue"] >= 0


def test_episode_sets_are_disjoint_and_complete():
    validation = episodes_for("validation")
    heldout = episodes_for("heldout")
    assert len(validation) == 4 * 2 * 10   # 4 scenarios x 2 demand levels x 10 seeds
    assert len(heldout) == 4 * 3 * 10      # 4 scenarios x 3 demand levels x 10 seeds
    assert not ({s for _, _, s in validation} & {s for _, _, s in heldout})
    assert {scale for _, scale, _ in heldout}.isdisjoint({scale for _, scale, _ in validation})


def test_summarise_gives_mean_and_std_per_metric():
    rows = [
        {"avg_delay_s": 10.0, "avg_queue": 1.0, "worst_wait_s": 50.0, "served": 100.0, "arrived": 110.0},
        {"avg_delay_s": math.nan, "avg_queue": 3.0, "worst_wait_s": 70.0, "served": 300.0, "arrived": 310.0},
    ]
    s = summarise(rows)
    assert s["avg_queue"] == (2.0, 1.0)
    assert s["avg_delay_s"][0] == 10.0  # nan is ignored
    assert np.isclose(s["served"][0], 200.0)
