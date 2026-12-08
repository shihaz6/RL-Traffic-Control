# Live training in the browser (option B)

The simulation runs in the browser (the Rust engine in WebAssembly, `frontend/`). The
RL panel's policy learns from those same decisions while the simulation runs. A Python
learner (`rl/live_server.py`) does the PPO updates.

## What runs where

| Part | Where | What it does |
|---|---|---|
| Simulation | browser, `frontend/src/sim.ts` | Runs the engine. At each 5 s decision it samples an approach from the current policy, and it records each decision with its reward. |
| Policy maths | browser, `frontend/src/policy.ts` | Builds the 14 observation values, runs the actor, samples an action and its log-probability. |
| Learner | Python, `rl/live_learner.py` | Keeps the transitions, computes advantages with the critic, runs PPO updates, exports a new actor. |
| Server | Python, `rl/live_server.py` | HTTP: serves the policy, takes decisions, reports status. |

## Protocol

All endpoints allow any origin. The default address is `http://127.0.0.1:8765`
([live] in `rl/settings.toml`).

* `GET /policy` returns `{"version": v, "policy": {...}}`. The policy is in the
  `policy.json` format (`docs/interfaces.md`).
* `POST /experience` takes `{"transitions": [...]}`. Each transition is one decision:

  | Field | Meaning |
  |---|---|
  | `obs` | the 14 observation values at the decision (the same scaling as `rl/traffic_env.py`) |
  | `next_obs` | the observation at the next decision (or at the end of the episode) |
  | `action` | the approach chosen, 0 to 3 (N, E, S, W) |
  | `logp` | log-probability of the action under the policy the browser used |
  | `reward` | `-(true queue-seconds in the decision) × 0.01`, as the Python environment |
  | `done` | true for the last decision of an episode (one simulated hour, 720 decisions) |

  The reply is `{"version": v, "buffered": n, "updating": bool}`.
* `GET /status` gives counts: decisions, episodes, updates, last reward and loss.

## Learning

* PPO with the settings in `[train]` (learning rate, `n_steps`, batch size, epochs,
  gamma) and `[live]` (GAE lambda, clip range, value coefficient, gradient norm).
* An update runs when `n_steps` decisions have arrived (2,048 by default). It runs in a
  background thread, so the server keeps answering.
* After an update the version goes up. The browser picks up the new policy at its next
  poll or reply, and its next decision uses it.
* The checkpoint (`learner.pt`) and the current `policy.json` are written to
  `rl/checkpoints/live/` after each update (git-ignored).

## Running it

```bash
# the learner, from the repository root (starts from scratch unless --resume is given)
python rl/live_server.py
python rl/live_server.py --resume            # continue from rl/checkpoints/live/

# the browser app, in another terminal (frontend/)
pnpm dev                                     # or npm run dev; open http://127.0.0.1:8443/
```

Pick **RL (AI)** in the controller menu, or use compare mode, which puts the RL controller
in the right panel. The panel shows the episode and the decision count while it learns.
With the learner off, the RL option is disabled and the page runs the baselines only.

## Limits, stated plainly

* **Only the scenario and demand on screen are learned.** The RL panel trains on the
  scenario and demand currently selected. Changing them changes what the policy learns from.
* **Learning speed is the simulation speed.** One simulated hour is 720 decisions. At 1x
  that is one real hour per episode; at 20x about three minutes. The first update needs
  2,048 decisions (about three simulated hours at 1x).
* **The learner needs the browser to keep sending.** If the page or the learner stops, the
  decisions wait in the browser (up to 5,000) and are sent when the learner is back.
* **Episode end is terminal.** The last decision of an hour is treated as the end of the
  episode, not as a cut-off, so its value is not bootstrapped.
* **The policy in the browser can be one update behind** the learner while a batch is
  being processed. The PPO ratio uses the log-probability the browser recorded, so this
  is handled as ordinary off-policy data.
* **No evaluation yet.** A policy learned this way has not been compared with the fixed timer
  or Max-Pressure on held-out seeds. The old offline evaluation (`rl/evaluate.py`) runs on
  saved `policy.json` files and can be used on these as well.
