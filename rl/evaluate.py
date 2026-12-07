"""Evaluation harness (Workstream 2).

Compares controllers on held-out seeds and held-out demand levels, using the
same settings as the rest of rl/ (see [eval] in rl/settings.toml).

Run from the repo root:
    .venv/bin/python rl/evaluate.py                       # baselines only
    .venv/bin/python rl/evaluate.py --model rl/checkpoints/ppo_toy_10000.zip

Metrics per episode (one simulated hour):
  avg_queue_veh : time-average number of vehicles queued
  avg_delay_s   : approximate average wait per served vehicle, from Little's
                  law (queue-seconds / vehicles served). Counts only time in
                  the queue, not time moving through the junction. The Rust
                  core reports a different "avg delay", so do not compare the
                  two numbers directly.
  max_wait_s    : longest wait of any single approach's head vehicle (proxy)
  served_veh    : vehicles served
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from pathlib import Path
from typing import Callable

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from baselines import fixed_timer_action, max_pressure_action  # noqa: E402
from toy_env import SETTINGS_PATH, make_toy_env  # noqa: E402

with open(SETTINGS_PATH, "rb") as _f:
    EVAL_CFG = tomllib.load(_f)["eval"]

EVAL_SEEDS = [int(s) for s in EVAL_CFG["seeds"]]
EVAL_SCALES = [float(s) for s in EVAL_CFG["demand_scales"]]

# A policy takes (env, obs) and returns an action.
Policy = Callable[[object, np.ndarray], int]


def run_episode(env, policy: Policy, seed: int, demand_scale: float) -> dict:
    env.set_demand_scale(demand_scale)
    obs, _ = env.reset(seed=seed)
    max_wait = 0.0
    truncated = False
    while not truncated:
        action = policy(env, obs)
        obs, _, _, truncated, info = env.step(action)
        max_wait = max(max_wait, info["max_wait"])
    served = env.total_served
    return {
        "avg_queue_veh": env.total_queue_seconds / env.episode_s,
        "avg_delay_s": env.total_queue_seconds / served if served > 0 else float("nan"),
        "max_wait_s": max_wait,
        "served_veh": served,
    }


def evaluate_policy(
    policy: Policy,
    scales: list[float] = EVAL_SCALES,
    seeds: list[int] = EVAL_SEEDS,
    env=None,
) -> list[dict]:
    """Run the policy on every (demand scale, seed) pair. Returns one row per episode."""
    env = env if env is not None else make_toy_env()
    rows = []
    for scale in scales:
        for seed in seeds:
            row = run_episode(env, policy, seed, scale)
            row["demand_scale"] = scale
            row["seed"] = seed
            rows.append(row)
    return rows


def summarise(rows: list[dict]) -> dict:
    """Mean and standard deviation of each metric across episodes."""
    keys = ["avg_queue_veh", "avg_delay_s", "max_wait_s", "served_veh"]
    out = {}
    for k in keys:
        values = np.array([r[k] for r in rows], dtype=float)
        out[k] = (float(np.nanmean(values)), float(np.nanstd(values)))
    return out


def fixed_policy() -> Policy:
    return lambda env, obs: fixed_timer_action(env)


def max_pressure_policy() -> Policy:
    return lambda env, obs: max_pressure_action(env)


def ppo_policy(model_path: str) -> Policy:
    from stable_baselines3 import PPO

    model = PPO.load(model_path)
    return lambda env, obs: int(model.predict(obs, deterministic=True)[0])


def print_table(results: dict[str, list[dict]]) -> None:
    header = f"{'controller':<22}{'scale':>7}{'avg queue (veh)':>18}{'avg delay (s)':>16}{'max wait (s)':>15}{'served (veh)':>15}"
    print(header)
    print("-" * len(header))
    for name, rows in results.items():
        for scale in EVAL_SCALES:
            subset = [r for r in rows if r["demand_scale"] == scale]
            s = summarise(subset)
            print(
                f"{name:<22}{scale:>7.2f}"
                f"{s['avg_queue_veh'][0]:>11.1f} ± {s['avg_queue_veh'][1]:<4.1f}"
                f"{s['avg_delay_s'][0]:>10.1f} ± {s['avg_delay_s'][1]:<4.1f}"
                f"{s['max_wait_s'][0]:>9.1f} ± {s['max_wait_s'][1]:<4.1f}"
                f"{s['served_veh'][0]:>9.0f} ± {s['served_veh'][1]:<4.0f}"
            )
        print()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", action="append", default=[], help="PPO .zip to evaluate (repeatable)")
    args = parser.parse_args()

    results: dict[str, list[dict]] = {
        "fixed timer": evaluate_policy(fixed_policy()),
        "max-pressure": evaluate_policy(max_pressure_policy()),
    }
    for path in args.model:
        results[f"PPO {Path(path).stem}"] = evaluate_policy(ppo_policy(path))

    print(f"Held-out seeds {EVAL_SEEDS[0]}-{EVAL_SEEDS[-1]}, demand scales {EVAL_SCALES}")
    print("Values are mean ± std across seeds.\n")
    print_table(results)


if __name__ == "__main__":
    main()
