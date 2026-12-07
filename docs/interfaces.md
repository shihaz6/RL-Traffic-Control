# Interfaces (DRAFT: decisions recorded, awaiting sign-off)

Owners: Workstream 1 (Python bridge) and Workstream 2 (RL training).
Status: decisions below are recorded. Everyone signs off before this is final.

## Observation (14 values, float32)

| Index | Meaning | Scaling |
|---|---|---|
| 0–3 | queue per approach (N, E, S, W): vehicles stopped or nearly stopped on the approach, plus vehicles waiting outside to enter, both lanes (`core/src/sensor.rs`) | divided by `queue_scale` (50) |
| 4–7 | longest current wait of any waiting vehicle on the approach, seconds; 0 when nobody is waiting | divided by `wait_scale` (120), capped at 5 |
| 8–11 | one-hot of the approach that has, or has just been given, green. During amber and all-red this is the approach that gets green next | none |
| 12 | `in_transition`: 1 while amber or all-red is running, otherwise 0 | none |
| 13 | time in the current green phase | divided by `max_green_s` (60), capped at 1; 0 during amber and all-red |

### Waiting vehicles (the wait clock)

A vehicle is **waiting** from the moment it first becomes queued until it crosses the stop line:

* It becomes queued when it is stopped or nearly stopped (speed below 0.5 m/s) short of the stop line.
* A vehicle waiting outside the junction (no room to enter) is queued from the moment it arrived.
* Its wait is **not reset** when it creeps forward. It keeps running until the vehicle crosses the stop line.
* A vehicle that never stops is never waiting.

Slots 4–7 use this definition (Rust: `Vehicle::queued_since`, `sensor::observe`). The queue count in slots 0–3 is unchanged.

## Action

`Discrete(4)`: the approach to give green next (0 = N, 1 = E, 2 = S, 3 = W).

The action is held for the whole decision interval. The signal sees the request at every 0.1 s sub-step. Requests are ignored during amber and all-red.

## Safety layer (single source of truth: `core/src/signal.rs`)

* Minimum green 7 s: no switch before this.
* Maximum green 60 s: a switch is forced after this, to the most-starved approach.
* Maximum wait 90 s: an approach that has had no green for 90 s is served next, even if the policy asks for something else. This is **time since the approach last had green** (`Signal::wait_of`), not the vehicle wait in the observation.
* Amber 3 s, all-red 2 s.

All signal and safety timings are in `config/default.toml [signal]`.

## Timing

* One agent decision every 5 simulated seconds.
* The simulation and safety checks run every 0.1 s (`[sim] dt` in `config/default.toml`).
* Episode = 1 simulated hour = 720 decisions.

## Reward

**Real environment:** `-(true queue-seconds in the decision) * queue_second_reward_scale`, with scale 0.01 (`rl/settings.toml [traffic_env]`).

* Queue-seconds are the sum, over every 0.1 s sub-step of the decision, of the **true** number of waiting vehicles. That includes slow-moving vehicles and those outside. They come from the simulator, never from the sensor.
* This replaces the earlier draft ("-(total queued vehicles) * reward_scale per decision"). The change was made on purpose so the reward counts time spent waiting, not a snapshot. The toy environment still uses the earlier form until the parity work is finished.

## The bridge: `traffic_py` (Rust core through PyO3)

```python
import traffic_py
sim = traffic_py.Simulator()
state = sim.reset("normal", seed=42, demand_scale=1.0)   # scenario, seed, rate multiplier
state = sim.decide(action)                               # one 5 s decision, applies the safety layer
state = sim.state()                                      # current state, no time advance
```

Each state is a dict:

| Key | Meaning |
|---|---|
| `time` | simulated seconds |
| `queue` | sensor queue per approach (vehicles), N, E, S, W |
| `max_wait_s` | sensor longest wait per approach, seconds |
| `next_green` | approach that has, or has just been given, green (0–3) |
| `green` | approach that physically has green (0–3) |
| `phase` | `"green"`, `"yellow"` or `"all_red"` |
| `in_transition` | `True` during amber and all-red |
| `time_in_phase` | seconds in the current phase |
| `switched` | `True` if a switch started during the decision (only set by `decide`) |
| `true` | simulator's own state, for rewards and results: `waiting_vehicles`, `waiting_seconds`, `longest_wait_s`, `served`, `queue_seconds` |

`traffic_py.DECISION_S` is 5.0. The RL scaling (÷50, ÷120, ÷60) is done in Python, in `rl/traffic_env.py`.

## policy.json

```json
{
  "version": 1,
  "obs_size": 14,
  "obs_scale": {"queue": 50.0, "wait": 120.0, "max_green_s": 60.0},
  "action_map": ["N", "E", "S", "W"],
  "layers": [
    {"weight": [[...]], "bias": [...], "activation": "tanh"}
  ],
  "output": {"weight": [[...]], "bias": [...], "activation": "none"}
}
```

Inference: run the layers, take the argmax of the output, and pass it through the safety layer.

## Simulators used for training

* **Real environment** (`rl/traffic_env.py`, Rust core through `traffic_py`). Final training and all reported results use this only.
* **Toy environment** (`rl/toy_env.py`). A development stand-in with no vehicle motion. Its queue counts every queued vehicle. It mirrors the Rust signal and safety logic, and reads its signal timings from `config/default.toml`.

**Parity check** (`rl/tests/test_parity.py`): the same 300 scripted actions go into both environments from the same start. At every decision the green approach, the next green approach, the phase, the time in phase and the switch flag are compared. Result: 0 differences (125 switches, 75 amber decisions, 50 all-red decisions). The check covers signal timing only. It does not compare waiting counts, because the toy has no vehicle motion.

## Config

* Signal and safety timings: `config/default.toml [signal]`. This is the single source. The toy and the real environment both read it. The toy refuses to start if the timings appear in `rl/settings.toml`.
* RL-only settings (demand range, discharge, observation scales, reward scale, training): `rl/settings.toml`.

## Open items

1. Toy queue does not separate stopped from moving vehicles. It has no motion model. Not a problem for the real environment.
2. All owners sign off before this document is final.
