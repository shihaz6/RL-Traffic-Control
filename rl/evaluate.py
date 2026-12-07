"""Evaluation harness (Workstream 2), using the episode summary of docs/interfaces.md.

Every controller is run on the same episodes: the same scenario, demand scale and
simulator seed. Baselines ("fixed", "max_pressure") run through
traffic_py.run_episode. PPO runs through TrafficEnv with the same sim seed, and
reads its summary from info["episode"] on the final step. Both use the engine's
own EpisodeAccumulator, so the numbers agree with the results table by construction.

Two episode sets in rl/settings.toml:
  validation  [tune]  used for choosing training settings. Never reported as results.
  heldout     [eval]  used once per chosen model, for the reported numbers.

Run from the repo root:
    .venv/bin/python rl/evaluate.py                                  # validation set, baselines
    .venv/bin/python rl/evaluate.py --set heldout --model rl/checkpoints/X.zip

Metrics (from the summary; see docs/interfaces.md): avg_delay_s, avg_queue,
worst_wait_s, served, arrived.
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
from toy_env import SETTINGS_PATH  # noqa: E402
from traffic_env import load_traffic_settings, make_traffic_env  # noqa: E402

with open(SETTINGS_PATH, "rb") as _f:
    _CFG = tomllib.load(_f)

SETS = {
    "validation": {"seeds": [int(s) for s in _CFG["tune"]["seeds"]],
                   "scales": [float(s) for s in _CFG["tune"]["demand_scales"]]},
    "heldout": {"seeds": [int(s) for s in _CFG["eval"]["seeds"]],
                "scales": [float(s) for s in _CFG["eval"]["demand_scales"]]},
}
SCENARIOS = [str(s) for s in load_traffic_settings()["scenarios"]]
METRICS = ["avg_delay_s", "avg_queue", "worst_wait_s", "served", "arrived"]
BASELINES = ["fixed", "max_pressure"]

# A PPO-style policy takes the observation and returns the approach to request.
Policy = Callable[[np.ndarray], int]


def episodes_for(set_name: str) -> list[tuple[str, float, int]]:
    """Every (scenario, demand scale, seed) in the named set."""
    s = SETS[set_name]
    return [(sc, scale, seed) for sc in SCENARIOS for scale in s["scales"] for seed in s["seeds"]]


def run_baseline(controller: str, scenario: str, scale: float, seed: int) -> dict:
    return dict(traffic_py.run_episode(controller, scenario, seed, scale))


def run_policy(env, policy: Policy, scenario: str, scale: float, seed: int) -> dict:
    """One episode of a learned policy on the same traffic as run_baseline(seed)."""
    obs, _ = env.reset(seed=seed, options={"scenario": scenario, "demand_scale": scale,
                                           "sim_seed": seed})
    truncated = False
    info = {}
    while not truncated:
        obs, _, _, truncated, info = env.step(policy(obs))
    return dict(info["episode"])


def evaluate(controller_or_policy, episodes, env=None) -> list[dict]:
    """Run one controller on every episode. `controller_or_policy` is a baseline name
    or a Policy callable (then `env` is used)."""
    rows = []
    for scenario, scale, seed in episodes:
        if isinstance(controller_or_policy, str):
            summary = run_baseline(controller_or_policy, scenario, scale, seed)
        else:
            summary = run_policy(env, controller_or_policy, scenario, scale, seed)
        summary.update(scenario=scenario, demand_scale=scale, seed=seed)
        rows.append(summary)
    return rows


def ppo_policy(model_path: str) -> Policy:
    from stable_baselines3 import PPO

    model = PPO.load(model_path)
    return lambda obs: int(model.predict(obs, deterministic=True)[0])


def summarise(rows: list[dict]) -> dict:
    out = {}
    for k in METRICS:
        values = np.array([r[k] for r in rows], dtype=float)
        out[k] = (float(np.nanmean(values)), float(np.nanstd(values)))
    return out


def print_table(results: dict[str, list[dict]], scales: list[float]) -> None:
    header = (f"{'controller':<24}{'demand':>8}{'avg delay (s)':>16}{'avg queue':>14}"
              f"{'worst wait (s)':>17}{'served':>12}")
    print(header)
    print("-" * len(header))
    for name, rows in results.items():
        for scale in scales:
            s = summarise([r for r in rows if r["demand_scale"] == scale])
            print(f"{name:<24}{scale:>8.2f}"
                  f"{s['avg_delay_s'][0]:>10.1f} ± {s['avg_delay_s'][1]:<4.1f}"
                  f"{s['avg_queue'][0]:>8.1f} ± {s['avg_queue'][1]:<4.1f}"
                  f"{s['worst_wait_s'][0]:>10.1f} ± {s['worst_wait_s'][1]:<5.1f}"
                  f"{s['served'][0]:>8.0f} ± {s['served'][1]:<4.0f}")
        print()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--set", choices=sorted(SETS), default="validation",
                        help="episode set; 'heldout' only for final reported numbers")
    parser.add_argument("--model", action="append", default=[], help="PPO .zip (repeatable)")
    args = parser.parse_args()

    episodes = episodes_for(args.set)
    scales = SETS[args.set]["scales"]
    env = make_traffic_env() if args.model else None

    results: dict[str, list[dict]] = {name: evaluate(name, episodes) for name in BASELINES}
    for path in args.model:
        policy = ppo_policy(path)
        results[f"PPO {Path(path).stem}"] = evaluate(policy, episodes, env=env)

    info = traffic_py.engine_info()
    print(f"Set '{args.set}': {len(episodes)} episodes per controller "
          f"(scenarios {SCENARIOS}, seeds {SETS[args.set]['seeds'][0]}-{SETS[args.set]['seeds'][-1]}, "
          f"demand scales {scales})")
    print(f"Engine: commit {info['git_commit'][:10]}, dirty={info['git_dirty']}, "
          f"config {info['config_sha256'][:12]}")
    print("Values are mean ± std over the episodes at that demand level.\n")
    print_table(results, scales)


if __name__ == "__main__":
    main()
