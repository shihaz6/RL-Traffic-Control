"""Toy traffic-light environment for Workstream 2.

This is a development stand-in for the real environment that Workstream 1 will
provide (the Rust core packaged as a Python module). It follows the interface in
docs/interfaces.md. It is NOT the source of truth:

* Signal timings and the safety layer are read from config/default.toml [signal]
  and mirror core/src/signal.rs. The Rust code is the single source of truth.
  A parity check against the real environment is required once the Python
  bridge lands. Final training and reported results use the real environment.
* Demand, discharge rate and the observation scales are RL-only and live in
  rl/settings.toml.

Observation (14 values, float32):
    0-3   queue per approach (N, E, S, W) / queue_scale
    4-7   longest current wait of a queued vehicle per approach / wait_scale,
          capped at 5; 0 when nobody is queued
    8-11  one-hot of the approach that has, or has just been given, green
    12    in_transition: 1 while amber or all-red is running, else 0
    13    time in the current green phase / max_green_s, capped at 1
          (0 during amber and all-red)

Action: Discrete(4), the approach that should get green next. The action is
held for the whole decision interval, and the safety layer sees it every
sub-step (dt from config/default.toml [sim]), as the Rust signal does.

Reward: -(total queued vehicles, from the true simulator state) * reward_scale,
per decision.

The dynamics are deliberately simple: Poisson arrivals, a constant discharge
rate during green, and no vehicle motion. None of the RL-only numbers are
calibrated; they live in rl/settings.toml.
"""

from __future__ import annotations

import tomllib
from collections import deque
from pathlib import Path
from typing import Any

import gymnasium as gym
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
SETTINGS_PATH = Path(__file__).with_name("settings.toml")
SHARED_CONFIG_PATH = ROOT / "config" / "default.toml"

N_APPROACHES = 4
OBS_SIZE = 4 + 4 + 4 + 1 + 1  # 14
EPS = 1e-9

# Signal timing keys that must come from config/default.toml, never from settings.
SHARED_SIGNAL_KEYS = ("yellow_s", "all_red_s", "min_green_s", "max_green_s", "max_wait_s")

PHASE_GREEN, PHASE_YELLOW, PHASE_ALLRED = 0, 1, 2


def load_toy_settings(path: Path = SETTINGS_PATH) -> dict[str, Any]:
    with open(path, "rb") as f:
        return tomllib.load(f)["toy"]


def load_shared_config(path: Path = SHARED_CONFIG_PATH) -> tuple[dict[str, Any], dict[str, Any]]:
    """Return (sim, signal) sections from config/default.toml."""
    with open(path, "rb") as f:
        cfg = tomllib.load(f)
    return cfg["sim"], cfg["signal"]


class ToyJunctionEnv(gym.Env):
    metadata = {"render_modes": []}

    def __init__(self, settings: dict[str, Any] | None = None, **overrides: Any):
        super().__init__()
        cfg = dict(settings if settings is not None else load_toy_settings())
        cfg.update(overrides)

        clashes = [k for k in SHARED_SIGNAL_KEYS if k in cfg]
        if clashes:
            raise ValueError(
                f"signal timings {clashes} come from config/default.toml [signal], "
                "not from rl/settings.toml or overrides"
            )
        sim, signal = load_shared_config()

        self.cfg = cfg
        self.dt = float(sim["dt"])  # sub-step, matches the Rust simulator
        self.decision_s = float(cfg["decision_interval_s"])
        self.substeps = int(round(self.decision_s / self.dt))
        self.episode_s = float(cfg["episode_s"])
        self.yellow_s = float(signal["yellow_s"])
        self.all_red_s = float(signal["all_red_s"])
        self.min_green = float(signal["min_green_s"])
        self.max_green = float(signal["max_green_s"])
        self.max_wait = float(signal["max_wait_s"])
        self.discharge = float(cfg["discharge_veh_per_s"])
        self.rates_per_s = np.asarray(cfg["demand_veh_per_hour"], dtype=float) / 3600.0
        self.queue_scale = float(cfg["queue_scale"])
        self.wait_scale = float(cfg["wait_scale"])
        self.reward_scale = float(cfg["reward_scale"])

        self.n_steps = int(round(self.episode_s / self.decision_s))

        self.observation_space = gym.spaces.Box(
            low=0.0, high=np.inf, shape=(OBS_SIZE,), dtype=np.float32
        )
        self.action_space = gym.spaces.Discrete(N_APPROACHES)

    # ----- Gymnasium API -------------------------------------------------

    def reset(self, *, seed: int | None = None, options: dict | None = None):
        super().reset(seed=seed)
        self.time = 0.0
        # Per approach, a FIFO of [arrival_time, vehicles] entries. The head is the
        # longest-waiting vehicle.
        self.arrivals = [deque() for _ in range(N_APPROACHES)]
        self.green = 0                    # the approach that has (or last had) green
        self.next_green = 1               # the approach that gets green after amber + all-red
        self.phase = PHASE_GREEN
        self.time_in_phase = 0.0
        self.green_ended_at = [0.0] * N_APPROACHES
        self.step_count = 0
        self.total_served = 0.0
        self.total_queue_seconds = 0.0    # sum over decisions of total queue * interval
        return self._obs(), {}

    def step(self, action: int):
        request = int(action)
        switched = False
        for _ in range(self.substeps):
            switched = self._signal_step(request) or switched
            self._traffic_step()

        self.step_count += 1
        queue = self._queue_counts()
        self.total_queue_seconds += queue.sum() * self.decision_s
        reward = -float(queue.sum()) * self.reward_scale
        truncated = self.step_count >= self.n_steps
        info = {
            "served": float(self.total_served),
            "total_queue": float(queue.sum()),
            "max_wait": max(self._vehicle_wait(a) for a in range(N_APPROACHES)),
            "max_signal_wait": max(self._signal_wait(a) for a in range(N_APPROACHES)),
            "switched": switched,
        }
        return self._obs(), reward, False, truncated, info

    # ----- signal: mirrors core/src/signal.rs --------------------------------

    def _signal_step(self, request: int) -> bool:
        """Advance the signal by one sub-step. Returns True if a switch started."""
        self.time += self.dt
        self.time_in_phase += self.dt
        if self.phase == PHASE_GREEN:
            return self._step_green(request)
        if self.phase == PHASE_YELLOW:
            if self.time_in_phase >= self.yellow_s - EPS:
                self.phase = PHASE_ALLRED
                self.time_in_phase = 0.0
        elif self.time_in_phase >= self.all_red_s - EPS:
            self.green = self.next_green
            self.phase = PHASE_GREEN
            self.time_in_phase = 0.0
        return False

    def _step_green(self, request: int) -> bool:
        # SAFETY: minimum green. Nothing else matters until it has passed.
        if self.time_in_phase < self.min_green - EPS:
            return False

        starved, starved_wait = self._most_starved()
        # SAFETY: maximum wait. A starved approach is served next.
        forced_by_wait = starved_wait >= self.max_wait - EPS
        # SAFETY: maximum green. The green cannot last longer.
        forced_by_time = self.time_in_phase >= self.max_green - EPS
        requested = request if request != self.green else None

        if forced_by_wait:
            nxt = starved
        elif requested is not None:
            nxt = requested
        elif forced_by_time:
            nxt = starved
        else:
            return False

        self.green_ended_at[self.green] = self.time
        self.next_green = nxt
        self.phase = PHASE_YELLOW
        self.time_in_phase = 0.0
        return True

    def _most_starved(self) -> tuple[int, float]:
        """The non-green approach waiting longest for green, and for how long."""
        best, best_wait = 0, float("-inf")
        for a in range(N_APPROACHES):
            if a == self.green:
                continue
            wait = self.time - self.green_ended_at[a]
            if wait > best_wait:
                best, best_wait = a, wait
        return best, best_wait

    def _signal_wait(self, a: int) -> float:
        """Seconds since approach a last had green (0 while it is green). Same as Signal::wait_of."""
        if a == self.green and self.phase == PHASE_GREEN:
            return 0.0
        return self.time - self.green_ended_at[a]

    # ----- traffic ----------------------------------------------------------

    def _traffic_step(self) -> None:
        arrivals = self.np_random.poisson(self.rates_per_s * self.dt)
        for a in range(N_APPROACHES):
            if arrivals[a] > 0:
                self.arrivals[a].append([self.time, float(arrivals[a])])
        if self.phase == PHASE_GREEN:
            self._serve(self.green, self.discharge * self.dt)

    def _serve(self, a: int, amount: float) -> None:
        """Remove up to `amount` vehicles from the head (oldest) of approach a's queue."""
        q = self.arrivals[a]
        remaining = amount
        while remaining > EPS and q:
            head = q[0]
            take = min(head[1], remaining)
            head[1] -= take
            remaining -= take
            self.total_served += take
            if head[1] <= EPS:
                q.popleft()

    def _queue_counts(self) -> np.ndarray:
        return np.array([sum(n for _, n in q) for q in self.arrivals], dtype=float)

    def _vehicle_wait(self, a: int) -> float:
        """Wait of the longest-queued vehicle on approach a, or 0 if none."""
        q = self.arrivals[a]
        return self.time - q[0][0] if q else 0.0

    # ----- observation --------------------------------------------------------

    def _obs(self) -> np.ndarray:
        queue = self._queue_counts()
        waits = np.array([self._vehicle_wait(a) for a in range(N_APPROACHES)])
        one_hot = np.zeros(N_APPROACHES)
        # During amber and all-red, point at the approach that has just been given green.
        one_hot[self.next_green if self.phase != PHASE_GREEN else self.green] = 1.0
        in_transition = 1.0 if self.phase != PHASE_GREEN else 0.0
        time_in_green = (
            min(self.time_in_phase / self.max_green, 1.0) if self.phase == PHASE_GREEN else 0.0
        )
        obs = np.concatenate(
            [
                queue / self.queue_scale,
                np.minimum(waits / self.wait_scale, 5.0),
                one_hot,
                [in_transition],
                [time_in_green],
            ]
        )
        return obs.astype(np.float32)


def make_toy_env(**overrides: Any) -> ToyJunctionEnv:
    """Build the toy environment with RL settings from rl/settings.toml."""
    return ToyJunctionEnv(**overrides)
