# Interfaces: FINAL v1

**Status: FINAL v1, 2026-12-07.**
Owners' sign-off: Workstream 1 (Python bridge) and Workstream 2 (RL training) confirm
this document by adding their names and dates below. This change does not record that
sign-off for them.

| Owner | Signed off | Date |
|---|---|---|
| Workstream 1 (Python bridge) | pending | |
| Workstream 2 (RL training) | pending | |

**The 14-value observation and the `policy.json` format cannot change without bumping
their version and retraining the policy.** A change to the engine (`core/`), to
`config/default.toml`, or to the observation or policy format is a change to the
frozen interface. See `docs/FROZEN.md`.

## Observation (14 values, float32)

Order and meaning, index by index:

| Index | Meaning | Scaling and cap |
|---|---|---|
| 0–3 | queue per approach (N, E, S, W): vehicles stopped or nearly stopped on the approach, plus vehicles waiting outside to enter, both lanes (`core/src/sensor.rs`) | divided by 50 (`queue_scale`). No cap. |
| 4–7 | longest current wait of any waiting vehicle on the approach, seconds; 0 when nobody is waiting | divided by 120 (`wait_scale`), **capped at 5** (so at most 600 s) |
| 8–11 | one-hot of the approach that has, or has just been given, green (N, E, S, W). During amber and all-red this is the approach that gets green next | none |
| 12 | `in_transition`: 1 while amber or all-red is running, otherwise 0 | none |
| 13 | time in the current green phase | divided by 60 (`max_green_s`), **capped at 1** (so at most 60 s). 0 during amber and all-red |

The scale constants are 50 (queue), 120 (wait) and 60 (time in green). The queue and
wait scales are in `rl/settings.toml`; the 60 comes from `config/default.toml [signal] max_green_s`.

### Waiting vehicles (the wait clock)

A vehicle is **waiting** from the moment it first becomes queued until it crosses the stop line:

* It becomes queued when it is stopped or nearly stopped (speed below 0.5 m/s) short of the stop line.
* A vehicle waiting outside the junction (no room to enter) is queued from the moment it arrived.
* Its wait is **not reset** when it creeps forward. It keeps running until the vehicle crosses the stop line.
* A vehicle that never stops is never waiting.

Slots 4–7 use this definition (Rust: `Vehicle::queued_since`, `sensor::observe`). The
queue count in slots 0–3 is the sensor queue described above.

## Action

`Discrete(4)`: the approach to give green next.

| Value | Approach |
|---|---|
| 0 | N |
| 1 | E |
| 2 | S |
| 3 | W |

The action is held for the whole decision interval. The signal sees the request at every
0.1 s sub-step. Requests are ignored during amber and all-red.

## Timing

* One agent decision every **5 simulated seconds** (`traffic_py.DECISION_S = 5.0`).
* The simulation and the safety checks run every 0.1 s (`[sim] dt` in `config/default.toml`), so one decision is 50 steps.
* **Episode = 1 simulated hour = 720 decisions** (3600 s).

## Safety layer (single source of truth: `core/src/signal.rs`)

* Minimum green 7 s: no switch before this.
* Maximum green 60 s: a switch is forced after this, to the most-starved approach.
* Maximum wait 90 s: an approach that has had no green for 90 s is served next, even if the policy asks for something else. This is **time since the approach last had green** (`Signal::wait_of`), not the vehicle wait in the observation.
* Amber 3 s, all-red 2 s.

All signal and safety timings are in `config/default.toml [signal]`.

## Reward

**Real environment:** `-(true queue-seconds in the decision) * queue_second_reward_scale`, with scale 0.01 (`rl/settings.toml [traffic_env]`).

* Queue-seconds are the sum, over every 0.1 s sub-step of the decision, of the **true** number of waiting vehicles. That includes slow-moving vehicles and those outside. They come from the simulator, never from the sensor.
* The reward is never positive.

## Episode summary

Every evaluation uses this one summary: the baseline controllers through
`traffic_py.run_episode`, PPO through `TrafficEnv` (`info["episode"]` on the final
step), and `Simulator.summary()`. They share one accumulator in the core
(`traffic_core::experiment::EpisodeAccumulator`), so they agree by construction. The
results table in `README.md` is produced by the same code.

| Field | Definition |
|---|---|
| `avg_delay_s` | Average delay per served vehicle, seconds: (total travel time minus total free-flow time) divided by the number served, from `Stats::average_delay_s`. Vehicles still in the network at the end are not counted. 0 when nothing has been served. |
| `avg_queue` | Average sensor queue, in vehicles: for every simulation step (0.1 s), the sensor queue summed over the four approaches (on the approaches and outside, both lanes); then the mean over all steps. |
| `worst_wait_s` | The largest sensor `max_wait_s` of any approach, at any simulation step, seconds. |
| `served` | Vehicles that have crossed the stop line (`Stats::served`). |
| `arrived` | Vehicles that have arrived at the junction (`Stats::arrivals`). |

One episode of the baseline controllers is one hour (3600 steps of 0.1 s). A `TrafficEnv`
episode is 720 decisions, which is the same 3600 steps.

## The bridge: `traffic_py` (Rust core through PyO3)

```python
import traffic_py

# Whole episode with a named controller, the same code as the results table.
traffic_py.run_episode("fixed", "peak", seed=1, demand_scale=1.0)   # or "max_pressure"

# Step by step, for RL.
sim = traffic_py.Simulator()
state = sim.reset("normal", seed=42, demand_scale=1.0)   # scenario, seed, rate multiplier
state = sim.decide(action)                               # one 5 s decision, applies the safety layer
state = sim.state()                                      # current state, no time advance
sim.summary()                                            # episode summary so far

traffic_py.engine_info()                                 # which engine produced the numbers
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

`run_episode(controller, scenario, seed, demand_scale=1.0)` takes `controller` as
`"fixed"` or `"max_pressure"`, and `scenario` as a name from `config/default.toml`
(`light`, `normal`, `peak`, `uneven`). It returns the episode summary dict. Bad names
and non-positive demand scales raise `ValueError`.

`engine_info()` returns `git_commit`, `git_dirty`, `config_sha256`,
`observation_contract` (`"14-value-v1"`), `package_version` and `decision_s`. Store it
with every result file.

The RL scaling (÷50, ÷120, ÷60, cap 5 and cap 1) is done in Python, in `rl/traffic_env.py`.

## policy.json (format v1)

```json
{ ...see the example below... }
```

Fields:

| Field | Meaning |
|---|---|
| `version` | `1`. Must match this document. |
| `obs_size` | `14`. |
| `obs_scale` | the observation scales: `queue` 50, `wait` 120, `max_green_s` 60. |
| `action_map` | `["N", "E", "S", "W"]`: the output index is the approach. |
| `layers` | hidden layers, in order. Each has `weight` (a matrix, one row per output unit), `bias`, and `activation` (`"tanh"`). |
| `output` | the output layer: `weight`, `bias`, `activation` (`"none"`). Its outputs are the four action scores. |

Inference: scale the observation as the environment does, run the layers, take the
argmax of the output scores, and pass the chosen approach through the safety layer.

Example, **with example values, not a trained policy**: a 14-input network, one hidden
layer of 4 tanh units, and four output scores.

```json
{
 "version": 1,
 "obs_size": 14,
 "obs_scale": {"queue": 50.0, "wait": 120.0, "max_green_s": 60.0},
 "action_map": ["N", "E", "S", "W"],
 "layers": [
  {
   "weight": [
    [0.104, 0.246, 0.099, -0.391, 0.272, 0.134, -0.161, 0.174, 0.109, 0.088, 0.009, 0.164, -0.221, -0.049],
    [-0.145, 0.18, 0.012, -0.088, -0.235, -0.077, 0.002, -0.083, 0.388, 0.302, -0.813, -0.567, -0.052, -0.127],
    [0.064, 0.065, 0.635, -0.334, -0.113, 0.613, 0.194, 0.199, -0.154, -0.494, 0.05, 0.033, -0.368, -0.205],
    [-0.022, -0.283, -0.029, 0.029, 0.011, -0.152, 0.178, 0.267, 0.096, -0.245, 0.219, -0.15, 0.264, -0.322]
   ],
   "bias": [0.091, -0.002, -0.125, -0.031],
   "activation": "tanh"
  }
 ],
 "output": {
  "weight": [
   [0.016, 0.082, -0.295, -0.332],
   [0.06, -0.14, 0.071, 0.228],
   [-0.495, 0.076, 0.367, -0.089],
   [-0.243, 0.226, 0.076, 0.269]
  ],
  "bias": [-0.035, -0.148, -0.011, -0.045],
  "activation": "none"
 }
}
```

The matching test vector is in `docs/policy_test_vectors.md`.

## Simulators used for training

* **Real environment** (`rl/traffic_env.py`, Rust core through `traffic_py`). Final training and all reported results use this only.
* **Toy environment** (`rl/toy_env.py`). A development stand-in with no vehicle motion. Its queue counts every queued vehicle. It mirrors the Rust signal and safety logic, and reads its signal timings from `config/default.toml`.

**Parity check** (`rl/tests/test_parity.py`): the same 300 scripted actions go into both environments from the same start. At every decision the green approach, the next green approach, the phase, the time in phase and the switch flag are compared. Result: 0 differences (125 switches, 75 amber decisions, 50 all-red decisions). The check covers signal timing only.

## Config

* Signal and safety timings: `config/default.toml [signal]`. This is the single source. The toy and the real environment both read it. The toy refuses to start if the timings appear in `rl/settings.toml`.
* RL-only settings (demand range, discharge, observation scales, reward scale, training): `rl/settings.toml`.
* Fixed-timer green: 30 s (`FIXED_GREEN_S` in `core/src/experiment.rs`).

## Open items

| # | Item | Status |
|---|---|---|
| 1 | Toy queue does not separate stopped from moving vehicles. The toy has no motion model. | **Deferred.** The real environment is the only one used for results, so the toy's queue definition does not affect them. The toy keeps the earlier reward form until it is retired. |
| 2 | Owners' sign-off | **Open.** Recorded by the owners in the table at the top. |
| 3 | Policy export and the vector check (`rl/export_policy.py`, the NumPy check, the JavaScript test) | **Done.** `rl/export_policy.py` writes `policy.json` and `policy_test_vectors.json`; the JavaScript check that read the vectors was removed with `web/`; the vectors are still written. See `docs/policy_test_vectors.md`. |
