# Interfaces (DRAFT, needs sign-off)

Owners: Workstream 1 (Python bridge) and Workstream 2 (RL training).
Status: draft from Workstream 2. Everyone signs off before this is final.

## Observation (13 values, float32)

| Index | Meaning | Scaling |
|---|---|---|
| 0–3 | queue length per approach (N, E, S, W) | divided by `queue_scale` (50) |
| 4–7 | waiting time per approach (N, E, S, W) | divided by `wait_scale` (120), capped at 5 |
| 8–11 | one-hot of the approach that has green | none |
| 12 | time in current green | divided by `max_green_s` (60), capped at 1 |

Open question for Workstream 1: is "waiting time" time since the approach was last served, or time since its head vehicle arrived? The toy environment uses time since last served.

## Action

`Discrete(4)`: the approach to give green next (0 = N, 1 = E, 2 = S, 3 = W).
The safety layer can override it (min green 7 s, max green 60 s, an approach waiting 90 s is served next).

## Timing

- One decision every 5 simulated seconds.
- Episode = 1 simulated hour = 720 decisions.

## Reward

`-(total queued vehicles) * reward_scale` per decision, with `reward_scale = 0.01`.

## policy.json

```json
{
  "version": 1,
  "obs_size": 13,
  "obs_scale": {"queue": 50.0, "wait": 120.0, "max_green_s": 60.0},
  "action_map": ["N", "E", "S", "W"],
  "layers": [
    {"weight": [[...]], "bias": [...], "activation": "tanh"}
  ],
  "output": {"weight": [[...]], "bias": [...], "activation": "none"}
}
```

Inference: run the layers, take the argmax of the output, and pass it through the safety layer.

## Config

Settings for the toy environment and training are in `rl/settings.toml` for now. Once the group agrees, they move into `config/default.toml`.
