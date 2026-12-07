"""Tests for baselines and the evaluation harness. Run from the repo root: pytest rl/tests"""

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from baselines import fixed_timer_action, max_pressure_action  # noqa: E402
from evaluate import evaluate_policy, fixed_policy, max_pressure_policy  # noqa: E402
from toy_env import make_toy_env  # noqa: E402


def test_fixed_timer_switches_after_30_seconds():
    env = make_toy_env(demand_veh_per_hour=[0.0, 0.0, 0.0, 0.0])
    env.reset(seed=0)
    switch_steps = []
    for step in range(200):
        _, _, _, _, info = env.step(fixed_timer_action(env))
        if info["switched"]:
            switch_steps.append(step)
    # 30 s green = 6 decisions of 5 s, so switches come every 6 steps.
    assert len(switch_steps) >= 3
    gaps = {b - a for a, b in zip(switch_steps, switch_steps[1:])}
    assert gaps == {6}


def test_max_pressure_picks_most_queued_approach():
    env = make_toy_env()
    env.reset(seed=0)
    env.queue[:] = [1.0, 2.0, 30.0, 3.0]
    env.green = 0
    assert max_pressure_action(env) == 2


def test_max_pressure_keeps_green_on_tie():
    env = make_toy_env()
    env.reset(seed=0)
    env.queue[:] = [5.0, 5.0, 5.0, 5.0]
    env.green = 3
    assert max_pressure_action(env) == 3


def test_evaluate_returns_one_row_per_scale_and_seed():
    rows = evaluate_policy(fixed_policy(), scales=[1.0], seeds=[1000, 1001])
    assert len(rows) == 2
    assert {r["seed"] for r in rows} == {1000, 1001}
    for r in rows:
        assert r["avg_queue_veh"] >= 0
        assert r["served_veh"] >= 0


def test_no_demand_gives_no_queue_and_nan_delay():
    rows = evaluate_policy(
        max_pressure_policy(), scales=[0.0], seeds=[1000], env=make_toy_env()
    )
    assert rows[0]["avg_queue_veh"] == 0.0
    assert rows[0]["served_veh"] == 0.0
    assert math.isnan(rows[0]["avg_delay_s"])
