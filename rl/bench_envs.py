"""How fast is the real environment? One environment, then SubprocVecEnv with N workers.

Every run uses the same settings: scenario "normal", demand scale 1.0, seed 42,
and the same scripted action pattern (the green approach changes every 20 s).
Each run plays whole episodes (720 decisions each). A run is repeated and the
median is reported.

Reports, for each row: decisions per second (all workers together), and simulated
hours per wall-clock minute (decisions/s x 5 s / 3600 s x 60 s).

Run from the repo root, with traffic_py installed (bindings/py/README.md):
    python rl/bench_envs.py                 # prints a table and a JSON line
    python rl/bench_envs.py --repeat 5
"""

import argparse
import json
import os
import platform
import statistics
import sys
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import traffic_py  # noqa: E402
from stable_baselines3.common.vec_env import SubprocVecEnv  # noqa: E402

from traffic_env import make_traffic_env  # noqa: E402

SETTINGS = dict(scenarios=["normal"], demand_scale_min=1.0, demand_scale_max=1.0)
SEED = 42
EPISODES_PER_WORKER = 1  # 720 decisions each


def scripted_action(i: int) -> int:
    return (i // 4) % 4


def run_single() -> int:
    env = make_traffic_env(**SETTINGS)
    env.reset(seed=SEED)
    decisions = 0
    for _ in range(EPISODES_PER_WORKER):
        truncated = False
        i = 0
        while not truncated:
            _, _, _, truncated, _ = env.step(scripted_action(i))
            i += 1
            decisions += 1
        env.reset()
    env.close()
    return decisions


def run_vec(n: int) -> int:
    # _factory is a top-level function, so the spawned workers can pickle it.
    vec = SubprocVecEnv([_factory] * n, start_method="spawn")
    try:
        vec.seed(SEED)
        vec.reset()
        decisions = 0
        for ep in range(EPISODES_PER_WORKER):
            for i in range(720):
                vec.step(np.full(n, scripted_action(i)))
                decisions += n
            if ep + 1 < EPISODES_PER_WORKER:
                vec.reset()
        return decisions
    finally:
        vec.close()


def _factory():
    return make_traffic_env(**SETTINGS)


def timed(fn) -> tuple[int, float]:
    start = time.perf_counter()
    decisions = fn()
    return decisions, time.perf_counter() - start


def describe_machine() -> dict:
    info = {"os": f"{platform.system()} {platform.release()}", "python": platform.python_version()}
    info["logical_cores"] = os.cpu_count()
    if platform.system() == "Windows":
        import subprocess

        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "Get-CimInstance Win32_Processor | ForEach-Object { $_.Name + '|' + $_.NumberOfCores + '|' + $_.NumberOfLogicalProcessors }"],
            capture_output=True, text=True,
        ).stdout.strip().splitlines()
        if out:
            name, cores, logical = out[0].split("|")
            info.update(cpu=name.strip(), physical_cores=int(cores), logical_processors=int(logical))
    return info


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--repeat", type=int, default=3)
    args = parser.parse_args()

    machine = describe_machine()
    cores = machine.get("logical_processors") or machine["logical_cores"]
    rows = [("1 environment (no workers)", 1, run_single)]
    for n in sorted({2, 4, cores}):
        rows.append((f"SubprocVecEnv, {n} workers", n, lambda n=n: run_vec(n)))

    results = []
    for label, n, fn in rows:
        samples = []
        decisions_done = 0
        for _ in range(args.repeat):
            decisions, seconds = timed(fn)
            decisions_done = decisions
            samples.append(decisions / seconds)
        dps = statistics.median(samples)
        sim_h_per_min = dps * traffic_py.DECISION_S / 3600.0 * 60.0
        results.append({"setup": label, "workers": n, "decisions": decisions_done,
                        "decisions_per_s": round(dps, 1), "sim_hours_per_min": round(sim_h_per_min, 2),
                        "runs": [round(s, 1) for s in samples]})

    print(f"Machine: {machine}")
    print(f"{'setup':<30} {'decisions/s':>12} {'sim h / min':>12}")
    for r in results:
        print(f"{r['setup']:<30} {r['decisions_per_s']:>12.1f} {r['sim_hours_per_min']:>12.2f}")
    print(json.dumps({"machine": machine, "results": results, "engine": traffic_py.engine_info()}))


if __name__ == "__main__":
    main()
