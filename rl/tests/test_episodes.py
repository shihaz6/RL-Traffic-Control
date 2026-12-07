"""Episode summaries: the bridge must give the same numbers as the core.

* The bridge's run_episode is compared with the core's own output
  (rl/tests/data/core_episodes.csv, written by core/examples/episode_values.rs),
  for both controllers, every scenario and seeds 1 to 3. The comparison is exact.
* The 10-seed means and spreads from that output are checked against the
  results table in README.md.
* A TrafficEnv episode driven by a scripted policy has a summary consistent with
  its per-step data.

Run from the repo root, with traffic_py installed (bindings/py/README.md):
    pytest rl/tests/test_episodes.py
"""

import csv
import math
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

traffic_py = pytest.importorskip("traffic_py")

from traffic_env import make_traffic_env  # noqa: E402

DATA = Path(__file__).resolve().parent / "data" / "core_episodes.csv"

# The rows of the results table in README.md: (controller, scenario, delay, queue, worst wait).
README_TABLE = {
    ("fixed", "light"): ("39.2 ± 0.9", "5.6 ± 0.2", "107.1 ± 2.1"),
    ("fixed", "normal"): ("42.2 ± 0.6", "11.7 ± 0.4", "118.4 ± 10.8"),
    ("fixed", "peak"): ("58.5 ± 3.8", "34.5 ± 3.0", "207.3 ± 25.1"),
    ("fixed", "uneven"): ("43.9 ± 1.3", "11.6 ± 0.6", "149.9 ± 16.7"),
    ("max_pressure", "light"): ("15.0 ± 0.7", "1.6 ± 0.1", "83.6 ± 14.6"),
    ("max_pressure", "normal"): ("20.8 ± 0.8", "4.7 ± 0.3", "104.5 ± 12.1"),
    ("max_pressure", "peak"): ("231.0 ± 31.1", "143.7 ± 24.8", "706.3 ± 76.7"),
    ("max_pressure", "uneven"): ("19.6 ± 0.9", "4.1 ± 0.3", "107.5 ± 7.4"),
}


def _core_rows():
    with open(DATA, newline="") as f:
        return list(csv.DictReader(f))


def _core_row(controller, scenario, seed):
    for row in _core_rows():
        if row["controller"] == controller and row["scenario"] == scenario and int(row["seed"]) == seed:
            return row
    raise KeyError((controller, scenario, seed))


def test_bridge_matches_the_core_episodes_exactly():
    for controller in ("fixed", "max_pressure"):
        for scenario in ("light", "normal", "peak", "uneven"):
            for seed in (1, 2, 3):
                got = traffic_py.run_episode(controller, scenario, seed, 1.0)
                want = _core_row(controller, scenario, seed)
                assert got["avg_delay_s"] == float(want["avg_delay_s"]), (controller, scenario, seed)
                assert got["avg_queue"] == float(want["avg_queue"]), (controller, scenario, seed)
                assert got["worst_wait_s"] == float(want["worst_wait_s"]), (controller, scenario, seed)
                assert got["served"] == int(want["served"]), (controller, scenario, seed)
                assert got["arrived"] == int(want["arrived"]), (controller, scenario, seed)


def test_ten_seed_means_match_the_readme_table():
    values = {}
    for row in _core_rows():
        key = (row["controller"], row["scenario"])
        values.setdefault(key, []).append(
            (float(row["avg_delay_s"]), float(row["avg_queue"]), float(row["worst_wait_s"]))
        )
    for key, expected in README_TABLE.items():
        runs = values[key]
        assert len(runs) == 10, key
        got = []
        for column in range(3):
            series = [r[column] for r in runs]
            mean = sum(series) / len(series)
            sd = math.sqrt(sum((v - mean) ** 2 for v in series) / (len(series) - 1))
            got.append(f"{mean:.1f} ± {sd:.1f}")
        assert tuple(got) == expected, key


def test_bad_arguments_are_rejected():
    with pytest.raises(ValueError):
        traffic_py.run_episode("nope", "normal", 1, 1.0)
    with pytest.raises(ValueError):
        traffic_py.run_episode("fixed", "nope", 1, 1.0)
    with pytest.raises(ValueError):
        traffic_py.run_episode("fixed", "normal", 1, 0.0)


def test_scripted_env_episode_summary_matches_its_steps():
    env = make_traffic_env()
    env.reset(seed=3)
    last = None
    worst_per_decision = 0.0
    decisions = 0
    truncated = False
    while not truncated:
        # A scripted policy: change the green approach every 4 decisions (20 s).
        action = (decisions // 4) % 4
        _, reward, _, truncated, info = env.step(action)
        decisions += 1
        if not truncated:
            assert "episode" not in info, "only the final step carries the summary"
        last = info
        worst_per_decision = max(worst_per_decision, info["true"]["longest_wait_s"])
        assert reward <= 0.0
    assert decisions == 720
    assert "episode" in last, "the final step must carry the episode summary"

    summary = last["episode"]
    assert set(summary) == {"avg_delay_s", "avg_queue", "worst_wait_s", "served", "arrived"}
    # Served and arrived are the simulator's own counts: they must agree with the last step.
    assert summary["served"] == last["true"]["served"]
    assert summary["arrived"] >= summary["served"] >= 0
    # The worst wait is taken at every 0.1 s step, so it is at least the worst seen at decisions.
    assert summary["worst_wait_s"] >= worst_per_decision - 1e-9
    assert summary["avg_queue"] >= 0.0
    assert summary["avg_delay_s"] >= 0.0
