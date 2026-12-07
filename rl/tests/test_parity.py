"""PARITY CHECK: the toy environment and the real environment must run the same
signal timeline for the same scripted actions.

Both start from the same state (North green, not in transition). The same 300
actions (25 simulated minutes) go into both. At every decision we compare:
the physically green approach, the approach that has or has just been given
green, the phase (green, amber, all-red), the time in that phase, and whether a
switch started.

Signal timing does not depend on demand, so the comparison is exact.

Run from the repo root:
    pytest rl/tests/test_parity.py -s      # -s prints the summary
"""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

traffic_py = pytest.importorskip("traffic_py")

from toy_env import make_toy_env  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402

PHASE_NAMES = {0: "green", 1: "yellow", 2: "all_red"}
N_DECISIONS = 300
SCRIPT = [(k * 7 + k // 3) % 4 for k in range(N_DECISIONS)]


def toy_timeline():
    env = make_toy_env()
    env.reset(seed=0)
    rows = []
    for action in SCRIPT:
        _, _, _, _, info = env.step(action)
        rows.append(
            {
                "green": env.green,
                "next_green": env.next_green,
                "phase": PHASE_NAMES[env.phase],
                "time_in_phase": round(env.time_in_phase, 6),
                "switched": bool(info["switched"]),
            }
        )
    return rows


def real_timeline():
    env = make_traffic_env()
    env.reset(options={"scenario": "normal", "demand_scale": 1.0})
    rows = []
    for action in SCRIPT:
        _, _, _, _, info = env.step(action)
        state = env.sim.state()
        rows.append(
            {
                "green": state["green"],
                "next_green": state["next_green"],
                "phase": state["phase"],
                "time_in_phase": round(state["time_in_phase"], 6),
                "switched": info["switched"],
            }
        )
    return rows


def test_toy_and_real_signal_timelines_match():
    toy = toy_timeline()
    real = real_timeline()
    differences = []
    for i, (t, r) in enumerate(zip(toy, real)):
        for key in t:
            a, b = t[key], r[key]
            same = abs(a - b) < 1e-6 if isinstance(a, float) else a == b
            if not same:
                differences.append((i, key, t[key], r[key]))

    counts = {
        "decisions": len(toy),
        "switches (toy)": sum(row["switched"] for row in toy),
        "switches (real)": sum(row["switched"] for row in real),
        "amber decisions (real)": sum(row["phase"] == "yellow" for row in real),
        "all-red decisions (real)": sum(row["phase"] == "all_red" for row in real),
        "differences": len(differences),
    }
    print("\nPARITY SUMMARY:", counts)
    for diff in differences[:20]:
        print("  decision %d, %s: toy=%r real=%r" % diff)
    assert not differences, f"{len(differences)} differences, first: {differences[:5]}"
