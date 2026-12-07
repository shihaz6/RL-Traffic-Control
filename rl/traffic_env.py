"""Gymnasium environment on the REAL simulator: the Rust core through `traffic_py`.

It has the same observation and action spaces as the toy environment
(rl/toy_env.py), and follows docs/interfaces.md:

* Observation (14 values, float32): see docs/interfaces.md. The sensor values come
  from the Rust sensor. Scaling constants are shared with the toy env (rl/settings.toml).
* Action: Discrete(4), the approach to give green next. The Rust signal applies the
  safety layer (min green, max green, max wait, amber, all-red).
* One decision every 5 simulated seconds; 720 decisions per episode.
* Reward: -(true queue-seconds in the decision) * queue_second_reward_scale,
  minus switch_penalty for each decision in which a switch starts (default 0,
  so the reward is the documented one unless a training run sets it).
  Queue-seconds come from the simulator's true state, never from the sensor.

Each episode draws a scenario, a demand scale in [0.6, 1.4], and a simulator seed
from the environment's random generator. The same reset seed gives the same episode.

Building the `traffic_py` module is described in bindings/py/README.md.
"""

from __future__ import annotations

import sys
import tomllib
from pathlib import Path
from typing import Any

import gymnasium as gym
import numpy as np
import traffic_py

sys.path.insert(0, str(Path(__file__).resolve().parent))
from toy_env import (  # noqa: E402  (shared constants: one definition of the observation)
    N_APPROACHES,
    OBS_SIZE,
    SETTINGS_PATH,
    load_shared_config,
    load_toy_settings,
)


def load_traffic_settings(path: Path = SETTINGS_PATH) -> dict[str, Any]:
    with open(path, "rb") as f:
        return tomllib.load(f)["traffic_env"]


class TrafficEnv(gym.Env):
    """The real junction, one agent decision per 5 simulated seconds."""

    metadata = {"render_modes": []}

    def __init__(self, settings: dict[str, Any] | None = None, **overrides: Any):
        super().__init__()
        cfg = dict(settings if settings is not None else load_traffic_settings())
        cfg.update(overrides)
        toy = load_toy_settings()
        _, signal = load_shared_config()

        self.scenarios = [str(s) for s in cfg["scenarios"]]
        self.scale_min = float(cfg["demand_scale_min"])
        self.scale_max = float(cfg["demand_scale_max"])
        self.reward_scale = float(cfg["queue_second_reward_scale"])
        self.switch_penalty = float(cfg.get("switch_penalty", 0.0))
        self.n_steps = int(cfg["episode_decisions"])
        self.queue_scale = float(toy["queue_scale"])
        self.wait_scale = float(toy["wait_scale"])
        self.max_green = float(signal["max_green_s"])

        self.sim = None           # created on first reset, so construction is cheap
        self.decisions = 0

        self.observation_space = gym.spaces.Box(
            low=0.0, high=np.inf, shape=(OBS_SIZE,), dtype=np.float32
        )
        self.action_space = gym.spaces.Discrete(N_APPROACHES)

    # ----- Gymnasium API ---------------------------------------------------

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        super().reset(seed=seed)

        options = options or {}
        scenario = options.get("scenario")
        if scenario is None:
            scenario = str(self.np_random.choice(self.scenarios))
        scale = options.get("demand_scale")
        if scale is None:
            scale = float(self.np_random.uniform(self.scale_min, self.scale_max))
        drawn_seed = int(self.np_random.integers(0, 2**32 - 1))  # always drawn, so the stream is unchanged
        sim_seed = drawn_seed if options.get("sim_seed") is None else int(options["sim_seed"])

        if self.sim is None:
            self.sim = traffic_py.Simulator()
        state = self.sim.reset(scenario, sim_seed, float(scale))
        self.decisions = 0
        info = {"scenario": scenario, "demand_scale": float(scale), "sim_seed": sim_seed}
        return self._obs(state), info

    def step(self, action: int):
        state = self.sim.decide(int(action))
        self.decisions += 1
        true = state["true"]
        reward = -float(true["queue_seconds"]) * self.reward_scale
        if state["switched"]:
            reward -= self.switch_penalty
        truncated = self.decisions >= self.n_steps
        info = {
            "switched": bool(state["switched"]),
            "true": true,
            "phase": state["phase"],
        }
        if truncated:
            # The same episode summary the baseline controllers get (run_episode):
            # avg_delay_s, avg_queue, worst_wait_s, served, arrived. See docs/interfaces.md.
            info["episode"] = self.sim.summary()
        return self._obs(state), float(reward), False, truncated, info

    def close(self):
        self.sim = None

    # ----- helpers -------------------------------------------------------------

    def _obs(self, state: dict[str, Any]) -> np.ndarray:
        in_transition = bool(state["in_transition"])
        queue = np.asarray(state["queue"], dtype=float)
        waits = np.asarray(state["max_wait_s"], dtype=float)
        one_hot = np.zeros(N_APPROACHES)
        # During amber and all-red: the approach just given green. Otherwise: the green one.
        one_hot[int(state["next_green"] if in_transition else state["green"])] = 1.0
        time_in_green = 0.0 if in_transition else min(state["time_in_phase"] / self.max_green, 1.0)
        obs = np.concatenate(
            [
                queue / self.queue_scale,
                np.minimum(waits / self.wait_scale, 5.0),
                one_hot,
                [1.0 if in_transition else 0.0],
                [time_in_green],
            ]
        )
        return obs.astype(np.float32)


def make_traffic_env(**overrides: Any) -> TrafficEnv:
    """Factory for SubprocVecEnv and other workers. Safe to call inside a worker process."""
    return TrafficEnv(**overrides)
