# Interfaces (DRAFT: decisions recorded, awaiting sign-off)

Owners: Workstream 1 (Python bridge) and Workstream 2 (RL training).
Status: decisions below are recorded by Workstream 2. Everyone signs off before this is final.

## Observation (14 values, float32)

| Index | Meaning | Scaling |
|---|---|---|
| 0–3 | queue per approach (N, E, S, W): vehicles stopped or nearly stopped on the approach, plus vehicles waiting outside to enter, both lanes (same as `core/src/sensor.rs`) | divided by `queue_scale` (50) |
| 4–7 | longest current wait of any queued vehicle on the approach, seconds; 0 when nobody is queued | divided by `wait_scale` (120), capped at 5 |
| 8–11 | one-hot of the approach that has, or has just been given, green. During amber and all-red this is the approach that gets green next | none |
| 12 | `in_transition`: 1 while amber or all-red is running, otherwise 0 | none |
| 13 | time in the current green phase | divided by `max_green_s` (60), capped at 1; 0 during amber and all-red |

**Open item (Workstream 1):** `core/src/sensor.rs` computes the per-approach max wait differently for vehicles inside a lane (`stopped_for`, which resets when a vehicle creeps forward) and for vehicles waiting outside (time since arrival). The toy uses time since each vehicle joined the queue. One definition has to be chosen, and the sensor aligned to it.

## Action

`Discrete(4)`: the approach to give green next (0 = N, 1 = E, 2 = S, 3 = W).

The action is held for the whole decision interval. The signal sees the request at every 0.1 s sub-step. Requests are ignored during amber and all-red.

## Safety layer (single source of truth: `core/src/signal.rs`)

- Minimum green 7 s: no switch before this.
- Maximum green 60 s: a switch is forced after this, to the most-starved approach.
- Maximum wait 90 s: an approach that has had no green for 90 s is served next, even if the policy asks for something else. "Waiting" here means time since the approach last had green (`Signal::wait_of`), not the vehicle wait in the observation.
- Amber 3 s, all-red 2 s.

All signal and safety timings are in `config/default.toml [signal]`.

## Timing

- One agent decision every 5 simulated seconds.
- The simulation and safety checks run every 0.1 s (`[sim] dt` in `config/default.toml`).
- Episode = 1 simulated hour = 720 decisions.

## Reward

`-(total queued vehicles) * reward_scale` per decision, with `reward_scale = 0.01`.

The reward is computed from the true simulator state, not from the sensor. The sensor is only what the policy sees.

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

## Simulator used for training

- `rl/toy_env.py` is a development stand-in. It is not the source of truth for dynamics. It has no vehicle motion, so its queue counts every queued vehicle.
- A parity check against the real environment is required when the Python bridge lands: same seed and scenario, comparing observations, rewards and safety behaviour.
- Final training and all reported results use the real environment only.

## Config

- Signal and safety timings: `config/default.toml [signal]`. This is the single source. The toy reads them and refuses to start if they appear in `rl/settings.toml`.
- RL-only settings (demand, discharge, observation scales, reward scale, training): `rl/settings.toml`. Once the group agrees, they move into `config/default.toml`.

## Open items

1. Max-wait definition in the sensor (see Observation above). Workstream 1.
2. Toy queue does not separate stopped from moving vehicles. Settled by the parity check.
3. The real environment must expose the true queue counts for the reward. Workstream 1.
4. All owners sign off before this document is final.
