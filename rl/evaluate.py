"""Evaluation harness (Workstream 2).

Compares controllers on the REAL environment (rl/traffic_env.py, Rust core) using
held-out seeds and held-out demand levels. Every episode is one simulated hour
(720 decisions) in one of the four scenarios. Settings are in [eval] and
[traffic_env] in rl/settings.toml.

Run from the repo root:
    .venv/bin/python rl/evaluate.py                       # baselines only
    .venv/bin/python rl/evaluate.py --model rl/checkpoints/ppo_toy_500000.zip

Metrics per episode, from the simulator's own state (info["true"]):
  avg_queue_veh : time-average number of vehicles waiting (queue-seconds / hour)
  avg_delay_s   : average wait per served vehicle, queue-seconds / vehicles served.
                  An approximation: it counts time in the queue, not time moving
                  through the junction. It is not the Rust core's "avg delay"
                  (core/examples/scenario_table.rs), so do not compare the two.
  max_wait_s    : longest wait of any single vehicle during the episode
  served_veh    : vehicles that crossed the stop line
"""

from __future__ import annotations

import argparse
import sys
import tomllib
from pathlib import Path
from typing import Callable

import numpy as np
import traffic_py

sys.path.insert(0, str(Path(__file__).resolve().parent))
from baselines import fixed_timer_action, max_pressure_action  # noqa: E402
from traffic_env import load_traffic_settings, make_traffic_env  # noqa: E402
from toy_env import SETTINGS_PATH  # noqa: E402

with open(SETTINGS_PATH, "rb") as _f:
    _CFG = tomllib.load(_f)
EVAL_CFG = _CFG["eval"]

EVAL_SEEDS = [int(s) for s in EVAL_CFG["seeds"]]
EVAL_SCALES = [float(s) for s in EVAL_CFG["demand_scales"]]
SCENARIOS = [str(s) for s in load_traffic_settings()["scenarios"]]
METRICS = ["avg_queue_veh", "avg_delay_s", "max_wait_s", "served_veh"]

# A policy takes the observation and returns the approach to request.
Policy = Callable[[np.ndarray], int]


def eval_episodes(
    scenarios: list[str] = SCENARIOS,
    scales: list[float] = EVAL_SCALES,
    seeds: list[int] = EVAL_SEEDS,
) -> list[tuple[str, float, int]]:
    """Every (scenario, demand scale, seed) combination used for evaluation."""
    return [(s, scale, seed) for s in scenarios for scale in scales for seed in seeds]


def run_episode(env, policy: Policy, scenario: str, scale: float, seed: int) -> dict:
    obs, _ = env.reset(seed=seed, options={"scenario": scenario, "demand_scale": scale})
    queue_seconds = 0.0
    max_wait = 0.0
    served = 0.0
    truncated = False
    while not truncated:
        obs, _, _, truncated, info = env.step(policy(obs))
        true = info["true"]
        queue_seconds += true["queue_seconds"]
        max_wait = max(max_wait, true["longest_wait_s"])
        served = true["served"]
    episode_s = env.n_steps * traffic_py.DECISION_S
    return {
        "avg_queue_veh": queue_seconds / episode_s,
        "avg_delay_s": queue_seconds / served if served > 0 else float("nan"),
        "max_wait_s": max_wait,
        "served_veh": float(served),
    }


def evaluate_policy(policy: Policy, episodes=None, env=None) -> list[dict]:
    """Run the policy on every episode. Returns one row per episode."""
    episodes = episodes if episodes is not None else eval_episodes()
    env = env if env is not None else make_traffic_env()
    rows = []
    for scenario, scale, seed in episodes:
        row = run_episode(env, policy, scenario, scale, seed)
        row.update(scenario=scenario, demand_scale=scale, seed=seed)
        rows.append(row)
    return rows


def summarise(rows: list[dict]) -> dict:
    """Mean and standard deviation of each metric across episodes."""
    out = {}
    for k in METRICS:
        values = np.array([r[k] for r in rows], dtype=float)
        out[k] = (float(np.nanmean(values)), float(np.nanstd(values)))
    return out


def fixed_policy() -> Policy:
    return fixed_timer_action


def max_pressure_policy() -> Policy:
    return max_pressure_action


def ppo_policy(model_path: str) -> Policy:
    from stable_baselines3 import PPO

    model = PPO.load(model_path)
    return lambda obs: int(model.predict(obs, deterministic=True)[0])


def print_table(results: dict[str, list[dict]]) -> None:
    header = (f"{'controller':<22}{'demand':>8}{'avg queue (veh)':>18}"
              f"{'avg delay (s)':>16}{'max wait (s)':>15}{'served (veh)':>15}")
    print(header)
    print("-" * len(header))
    for name, rows in results.items():
        for scale in EVAL_SCALES:
            subset = [r for r in rows if r["demand_scale"] == scale]
            s = summarise(subset)
            print(
                f"{name:<22}{scale:>8.2f}"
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

    print(f"Real environment. Scenarios {SCENARIOS}, held-out seeds "
          f"{EVAL_SEEDS[0]}-{EVAL_SEEDS[-1]}, demand scales {EVAL_SCALES}")
    print("Values are mean ± std over all scenario and seed episodes at that demand level.\n")
    print_table(results)


if __name__ == "__main__":
    main()
