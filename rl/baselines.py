"""Baseline controllers (Workstream 2).

Each function takes the observation (docs/interfaces.md) and returns the approach
to request next, the same interface as the RL agent. They read only the
observation, so they work with the real environment and the toy one. The safety
layer in the environment applies to all of them.

* fixed_timer_action:  green for fixed_green_s per approach, in turn (untuned).
* max_pressure_action: green goes to the approach with the most vehicles queued;
                       ties keep the current green (as in the Rust core).
"""

from __future__ import annotations

import tomllib

import numpy as np

from toy_env import N_APPROACHES, SETTINGS_PATH, load_shared_config

with open(SETTINGS_PATH, "rb") as _f:
    FIXED_GREEN_S = float(tomllib.load(_f)["baseline"]["fixed_green_s"])
with open(SETTINGS_PATH, "rb") as _f:
    QUEUE_SCALE = float(tomllib.load(_f)["toy"]["queue_scale"])
_SIM, _SIGNAL = load_shared_config()
MAX_GREEN_S = float(_SIGNAL["max_green_s"])
# The observation's time in green lags real time by one simulation step (0.1 s):
# it reads 29.9 s when the green is really 30 s old. Without this allowance the
# fixed timer would hold every green for one decision more (35 s instead of 30 s).
SUBSTEP_S = float(_SIM["dt"])

# Observation slots (docs/interfaces.md).
_QUEUE = slice(0, 4)
_GREEN = slice(8, 12)
_IN_TRANSITION = 12
_TIME_IN_GREEN = 13


def _decode(obs: np.ndarray) -> tuple[np.ndarray, int, float]:
    """Return (queue per approach in vehicles, approach with green, seconds in green)."""
    queue = np.asarray(obs[_QUEUE], dtype=float) * QUEUE_SCALE
    green = int(np.argmax(obs[_GREEN]))
    in_green = obs[_IN_TRANSITION] < 0.5
    seconds = float(obs[_TIME_IN_GREEN]) * MAX_GREEN_S if in_green else 0.0
    return queue, green, seconds


def fixed_timer_action(obs: np.ndarray) -> int:
    _, green, seconds = _decode(obs)
    if seconds >= FIXED_GREEN_S - SUBSTEP_S:
        return (green + 1) % N_APPROACHES
    return green


def max_pressure_action(obs: np.ndarray) -> int:
    queue, green, _ = _decode(obs)
    best = int(np.argmax(queue))
    if queue[green] >= queue[best]:
        return green
    return best
