"""Toy traffic-light environment for Workstream 2.

This is a stand-in for the real environment that Workstream 1 will provide
(the Rust core packaged as a Python module). It follows the interface agreed
in docs/interfaces.md, so training code can switch to the real environment
without changes:

* Observation (13 values, float32):
    per approach (N, E, S, W): queue length / queue_scale,
                               waiting time / wait_scale   (8 values)
    one-hot of the approach that has green                (4 values)
    time in the current green / max_green_s               (1 value)
* Action: Discrete(4), the approach that should get green next.
  Safety rules override the action (min green, max green, max wait).
* One decision every decision_interval_s seconds. Episode = one simulated hour.
* Reward: -(total queued vehicles) * reward_scale, per decision.

The dynamics are deliberately simple: Poisson arrivals, a constant discharge
rate while green, and a lost-time penalty on every switch. None of the numbers
are calibrated; they live in rl/settings.toml.
"""

from __future__ import annotations

import tomllib
from pathlib import Path
from typing import Any

import gymnasium as gym
import numpy as np

SETTINGS_PATH = Path(__file__).with_name("settings.toml")
N_APPROACHES = 4
OBS_SIZE = 2 * N_APPROACHES + N_APPROACHES + 1  # 13


def load_toy_settings(path: Path = SETTINGS_PATH) -> dict[str, Any]:
    with open(path, "rb") as f:
        return tomllib.load(f)["toy"]


class ToyJunctionEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, settings: dict[str, Any] | None = None, **overrides: Any):
        super().__init__()
        cfg = dict(settings if settings is not None else load_toy_settings())
        cfg.update(overrides)
        self.cfg = cfg

        self.dt = float(cfg["decision_interval_s"])
        self.episode_s = float(cfg["episode_s"])
        self.lost_s = float(cfg["amber_allred_s"])
        self.min_green = float(cfg["min_green_s"])
        self.max_green = float(cfg["max_green_s"])
        self.max_wait = float(cfg["max_wait_s"])
        self.discharge = float(cfg["discharge_veh_per_s"])
        self.base_rates_per_s = np.asarray(cfg["demand_veh_per_hour"], dtype=float) / 3600.0
        self.rates_per_s = self.base_rates_per_s.copy()
        self.queue_scale = float(cfg["queue_scale"])
        self.wait_scale = float(cfg["wait_scale"])
        self.reward_scale = float(cfg["reward_scale"])
        self.reward_mode = str(cfg.get("reward_mode", "queue"))
        self.switch_penalty = float(cfg.get("switch_penalty", 0.0))

        self.n_steps = int(round(self.episode_s / self.dt))

        self.observation_space = gym.spaces.Box(
            low=0.0, high=np.inf, shape=(OBS_SIZE,), dtype=np.float32
        )
        self.action_space = gym.spaces.Discrete(N_APPROACHES)

    # ----- Gymnasium API -------------------------------------------------

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        super().reset(seed=seed)
        self.queue = np.zeros(N_APPROACHES)   # vehicles waiting per approach
        self.wait = np.zeros(N_APPROACHES)    # seconds waited per approach
        self.green = 0
        self.time_in_green = 0.0
        self.lost_left = 0.0                  # lost time still to run (amber + all-red)
        self.step_count = 0
        self.total_served = 0.0
        self.total_queue_seconds = 0.0        # sum over steps of total queue * dt
        return self._obs(), {}

    def step(self, action: int):
        dt = self.dt
        switch_to = self._resolve_switch(int(action))

        if switch_to is not None:
            self.green = switch_to
            self.time_in_green = 0.0
            self.lost_left = self.lost_s
            self.wait[self.green] = 0.0

        # Arrivals.
        arrivals = self.np_random.poisson(self.rates_per_s * dt)
        self.queue += arrivals

        # Discharge: only the part of the step after lost time is green.
        lost_now = min(self.lost_left, dt)
        self.lost_left -= lost_now
        green_time = dt - lost_now
        served = min(self.queue[self.green], self.discharge * green_time)
        self.queue[self.green] -= served
        self.total_served += served

        # Clocks.
        self.time_in_green += dt
        self.wait[self.queue > 0] += dt
        self.wait[self.green] = 0.0          # the green approach is being served
        self.wait[self.queue <= 0] = 0.0

        self.step_count += 1
        self.total_queue_seconds += self.queue.sum() * dt

        if self.reward_mode == "queue":
            reward = -float(self.queue.sum()) * self.reward_scale
        elif self.reward_mode == "queue_seconds":
            # Matches the evaluation metric: vehicle-seconds spent queued.
            reward = -float(self.queue.sum()) * dt * self.reward_scale
        else:
            raise ValueError(f"unknown reward_mode {self.reward_mode!r}")
        if switch_to is not None:
            # Each switch costs lost time; penalise it so the agent does not
            # switch more often than the queues justify.
            reward -= self.switch_penalty
        truncated = self.step_count >= self.n_steps
        info = {
            "served": float(self.total_served),
            "total_queue": float(self.queue.sum()),
            "max_wait": float(self.wait.max()),
            "switched": switch_to is not None,
        }
        return self._obs(), reward, False, truncated, info

    # ----- helpers ---------------------------------------------------------

    def set_demand_scale(self, scale: float) -> None:
        """Set arrivals to `scale` times the base demand (takes effect next step)."""
        self.rates_per_s = self.base_rates_per_s * float(scale)

    def _resolve_switch(self, action: int) -> int | None:
        """Return the approach to switch to this step, or None to keep green.

        Applies the safety rules on top of the agent's action.
        """
        # Overdue approach (waited max_wait) takes priority once min green is met.
        if self.time_in_green >= self.min_green:
            waits = np.where(np.arange(N_APPROACHES) == self.green, -1.0, self.wait)
            overdue = int(np.argmax(waits))
            if waits[overdue] >= self.max_wait:
                return overdue

        # Agent's request, allowed only after min green.
        if action != self.green and self.time_in_green >= self.min_green:
            return action

        # Max green reached: must switch, to the agent's choice if it differs,
        # otherwise to the next approach in turn.
        if self.time_in_green >= self.max_green:
            return (self.green + 1) % N_APPROACHES

        return None

    def _obs(self) -> np.ndarray:
        phase = np.zeros(N_APPROACHES)
        phase[self.green] = 1.0
        obs = np.concatenate(
            [
                self.queue / self.queue_scale,
                np.minimum(self.wait / self.wait_scale, 5.0),
                phase,
                [min(self.time_in_green / self.max_green, 1.0)],
            ]
        )
        return obs.astype(np.float32)


def make_toy_env(**overrides: Any) -> ToyJunctionEnv:
    """Build the toy environment with settings from rl/settings.toml."""
    return ToyJunctionEnv(**overrides)
