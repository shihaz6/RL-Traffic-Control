"""Baseline controllers for the toy environment (Workstream 2).

Each function takes the environment and returns the approach to request next,
using the same interface as the RL agent. The environment's safety rules apply
to all of them, as they do in the Rust core.

* fixed_timer_action:  green for fixed_green_s per approach, in turn (untuned).
* max_pressure_action: green goes to the approach with the most vehicles queued;
                       ties keep the current green (as in the Rust core).
"""

from __future__ import annotations

import tomllib

import numpy as np

from toy_env import SETTINGS_PATH

with open(SETTINGS_PATH, "rb") as _f:
    FIXED_GREEN_S = float(tomllib.load(_f)["baseline"]["fixed_green_s"])


def fixed_timer_action(env) -> int:
    if env.time_in_green >= FIXED_GREEN_S:
        return (env.green + 1) % len(env.queue)
    return env.green


def max_pressure_action(env) -> int:
    queue = env.queue
    best = int(np.argmax(queue))
    if queue[env.green] >= queue[best]:
        return env.green
    return best
