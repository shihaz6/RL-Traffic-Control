# RL-Traffic-Control

A custom, web-based traffic simulator for a single four-way junction (left-hand
traffic, as in Sri Lanka), where a reinforcement-learning model controls the
traffic lights. No SUMO or other traffic engine is used.

## Status

| Milestone | Status |
|---|---|
| 1. Rust core: one lane, vehicles follow each other, unit tests | Done |
| 2. Full junction: signals with safety layer, mixed vehicles, turning, realism tests | Done |
| 3. Fixed-timer and Max-Pressure baselines, scenarios, results table | Done |
| 4. Web page (Rust core compiled to WebAssembly), compare mode | Done |
| 5. Python module (`traffic_py`) and Gymnasium environment | Done (merged to `main`). Interface FINAL v1, see `docs/interfaces.md`; engine frozen as described in `docs/FROZEN.md` (tag not yet made) |
| 6. PPO training, policy export, comparison | Code merged to `main` (`feat/rl-training`). **No trained policy yet**: the PPO results have not been produced |

Next: train the first PPO policy on the real environment and record its results
with `engine_info()`; check the test-vector files (see `docs/policy_test_vectors.md`);
the web page's RL option stays off until a policy is loaded.

## What the core does now

* **Four approaches** (North, East, South, West), each with two inbound lanes.
  Vehicles arrive at random, pick a vehicle type from the mix, and turn left,
  go straight or turn right.
* **Signals**: one approach has green at a time, with amber (3 s) and all-red
  (2 s) between greens.
* **Safety layer** (always on, whatever the controller asks):
  minimum green 7 s, maximum green 60 s, and an approach that has waited 90 s
  is served next.
* **Car following**: the Intelligent Driver Model (IDM) for every vehicle.
  Vehicles stop at the stop line on red, and on amber only if they can stop
  comfortably.
* **Driver variation**: each arriving driver gets a personal deviation drawn
  from the seeded generator, within the vehicle's `imperfection`. An
  aggressive driver wants a higher speed and keeps a shorter time gap. Same
  seed gives the same drivers; a different seed gives different ones.
* **Filtering**: motorcycles and three-wheelers can move sideways past slow
  cars and reach the front of a queue. A sideways move is only made if the new
  spot is free, so filtering never causes a collision.
* **Controllers**:
  * *Fixed timer*: 30 s green per approach, in turn.
  * *Max-Pressure*: gives green to the approach with the most vehicles waiting.
    Ties go to the approach already green. Its requests go through the safety
    layer like any other controller's.
* **Scenarios** (exact arrival rates per approach, vehicles per hour):

  | Scenario | N | E | S | W | Total |
  |---|---|---|---|---|---|
  | light | 150 | 150 | 150 | 150 | 600 |
  | normal | 300 | 300 | 300 | 300 | 1,200 |
  | peak | 650 | 650 | 650 | 650 | 2,600 |
  | uneven | 200 | 550 | 200 | 200 | 1,150 (East busy) |

* **Sensor**: the controller sees queue length, waiting times and the phase,
  exactly, through `sensor::observe`.

## Results: one simulated hour, 10 seeds

Produced by `cargo run --release --example scenario_table`. Each value is the
mean ± standard deviation across the 10 seeds (1 to 10).

| Controller | Scenario | Veh/h | Avg delay (s) | Avg queue (veh) | Worst wait (s) |
|---|---|---|---|---|---|
| Fixed timer | light | 600 | 39.2 ± 0.9 | 5.6 ± 0.2 | 107.1 ± 2.1 |
| Fixed timer | normal | 1200 | 42.2 ± 0.6 | 11.7 ± 0.4 | 118.4 ± 10.8 |
| Fixed timer | peak | 2600 | 58.5 ± 3.8 | 34.5 ± 3.0 | 207.3 ± 25.1 |
| Fixed timer | uneven | 1150 | 43.9 ± 1.3 | 11.6 ± 0.6 | 149.9 ± 16.7 |
| Max-Pressure | light | 600 | 15.0 ± 0.7 | 1.6 ± 0.1 | 83.6 ± 14.6 |
| Max-Pressure | normal | 1200 | 20.8 ± 0.8 | 4.7 ± 0.3 | 104.5 ± 12.1 |
| Max-Pressure | peak | 2600 | 231.0 ± 31.1 | 143.7 ± 24.8 | 706.3 ± 76.7 |
| Max-Pressure | uneven | 1150 | 19.6 ± 0.9 | 4.1 ± 0.3 | 107.5 ± 7.4 |

**What the table shows**

* Max-Pressure has much lower delay and queues than the fixed timer in the
  light, normal and uneven scenarios. In the uneven scenario it halves the
  delay (19.6 s against 43.9 s).
* At peak demand Max-Pressure collapses: queues grow without limit and the
  worst wait reaches about 700 s.
* **Why it collapses** (measured in a separate run, not in the table): at peak
  Max-Pressure changes the signal 299 times an hour, against 119 for the fixed
  timer. It spends 1,500 s of the hour in amber and all-red, against 595 s, and
  serves 2,332 vehicles, against 2,562. Max-Pressure has no hysteresis, so a
  queue one vehicle longer than the green's own is enough to switch, and each
  switch costs 5 s of lost time. A version with a minimum pressure difference
  or a minimum-switch interval would likely fix this, but it has not been
  tried, so this is not yet established.
* **Worst wait above 90 s is not a safety failure.** The safety layer bounds the
  time an approach goes without green, not how long one vehicle waits. Once an
  approach is oversaturated, vehicles queue for several cycles, so a single
  vehicle can wait far longer than 90 s. Even the fixed timer's worst wait is
  above 90 s in every scenario, because a vehicle's wait is counted from the
  moment it joins the queue, not from when it last moved.

**Measurement notes**
* "Avg delay" is the extra time from arrival to exit, compared with the same
  driver's own free-flow speed. Time waiting outside the junction counts. Each
  driver's free-flow time uses their own desired speed, so the delay is never
  negative. Before this fix (branch `fix/web-anomalies`) it used the nominal
  speed, which gave small negative values for fast drivers.
* "Avg queue" is the number of vehicles on the approaches plus those waiting to
  enter, averaged over every 0.1 s step of the hour. The sensor counts only
  nearly stopped vehicles on the approaches, so vehicles still moving through
  the stop line are not in this figure.
* "Worst wait" is the longest current wait of any single vehicle. A vehicle is
  waiting from the moment it first becomes queued (stopped or nearly stopped
  short of the stop line, or waiting outside to enter) until it crosses the stop
  line. The wait is not reset when the vehicle creeps forward. Before the wait-clock
  change (branch `feat/py-bridge`) this figure counted only stopped time, so it was lower.
* Each run starts from an empty junction, so the figures include the start-up
  period.

## Browser simulator (milestone 4)

A live, top-down view of the junction in the browser. The simulation is the
same Rust core, compiled to WebAssembly; the page is plain JavaScript and
Canvas, built with Vite.

**Controls**
* Scenario (light, normal, peak, uneven) and a demand slider (50% to 150% of
  the scenario's rates; changes apply immediately).
* Controller for each panel: Fixed timer or Max-Pressure. The RL option is
  shown but disabled until milestone 6.
* Speed 1×, 5× or 20×; pause; reset (uses the seed box); seed.
* **Compare mode**: two junctions side by side with the same seed and
  demand. Arrivals are identical, so only the signal differs. A banner
  shows the average delay of each and the difference.

**Live view**
* Vehicles coloured by type (see the legend). Vehicles waiting over 60 s have a red outline.
* Signal lights at each approach; the green approach is shown with a green light.
* Stats per panel: simulated time, current green, arrivals, served, vehicles
  waiting, average delay and worst wait.
* Charts: average delay, total vehicles waiting, queue per approach (for the
  first panel), and vehicles served.

**Simplifications in the picture:** vehicles drawn through the junction box
go straight across it, so left and right turns are drawn as straight moves.
Outbound roads are not drawn as queues (they never back up in the model).

### Running it

You need Rust (with the WebAssembly target), `wasm-pack`, and Node.js.

```bash
# once
rustup target add wasm32-unknown-unknown
cargo install wasm-pack

# from the repository root
cd web
npm install

# build the WebAssembly package (writes bindings/wasm/pkg)
npm run build:wasm

# start the page (open the address Vite prints, usually http://localhost:5173)
npm run dev

# production build (writes web/dist)
npm run build
```

Re-run `npm run build:wasm` after changing anything in `core/` or
`bindings/wasm/`.

### Testing the bindings

```bash
cd bindings/wasm
cargo test
```

These check the JSON the page reads, that the same seed gives the same
state, that both controllers see the same arrivals in compare mode, and that
bad scenario or controller names are reported as errors.

### What was checked in a real browser

The live page was opened in headless Microsoft Edge (through the DevTools
protocol). The simulation clock advanced in real time at 1×, reached about
20 times faster at 20×, and compare mode produced identical arrivals in both
panels with a comparison banner. Screenshots show the junction, vehicles at
the stop lines and the charts. This was a check on one machine, not a test
across browsers.

## Python bridge and RL environment (milestone 5)

The Rust core is available to Python as `traffic_py`, built with PyO3 and maturin
(abi3: one wheel for Python 3.10 and later). `rl/traffic_env.py` wraps it as a
Gymnasium environment with the 14-value observation in `docs/interfaces.md`.

Build and run instructions for Windows, a fresh Linux clone, and Colab are in
[`bindings/py/README.md`](bindings/py/README.md).

Measured speed, one process and through `SubprocVecEnv`, is in
[`bindings/py/README.md`](bindings/py/README.md#speed-measured). One process runs about
11,000 decisions per second on the test machine, and `SubprocVecEnv` on Windows is much
slower (see that section).

## Folder layout

```
RL-Traffic-Control/
├── README.md               this file
├── config/default.toml     every tunable number (timing, demand, scenarios, vehicles)
├── bindings/wasm/          crate `traffic_wasm`: WebAssembly bindings for the core
│   ├── src/lib.rs          simulation state, JSON snapshot, JS-facing wrapper, tests
│   └── pkg/                generated by wasm-pack (not committed)
├── bindings/py/            crate `traffic_py`: the simulator as a Python module (PyO3, abi3)
│   ├── src/lib.rs          the `Simulator` class: reset, decide, state
│   └── README.md           build steps for Windows, Linux and Colab
├── rl/                     Workstream 2: Gymnasium environments and PPO training
│   ├── traffic_env.py      the real environment (Rust core through traffic_py)
│   ├── toy_env.py          development stand-in environment
│   ├── baselines.py        fixed timer and Max-Pressure stand-ins (Python, observation only)
│   ├── train_ppo.py        PPO training (Stable-Baselines3) on the real environment
│   ├── export_policy.py    policy.json export, with a check against the model
│   ├── evaluate.py         held-out evaluation; episode summaries and engine_info
│   ├── bench_envs.py       speed of the environment, one process and SubprocVecEnv
│   └── tests/              environment, parity, export, resume and bridge tests
├── web/                    the browser simulator (Vite, plain JavaScript, Canvas)
│   ├── index.html          page layout and controls
│   ├── src/main.js         frame loop, controls, compare mode
│   ├── src/render.js       drawing the junction and vehicles
│   ├── src/charts.js       live line charts
│   └── src/style.css       dark theme
└── core/                   crate `traffic_core`: headless simulation engine
    ├── Cargo.toml          crate settings and dependencies
    ├── src/
    │   ├── lib.rs          lists the modules
    │   ├── rng.rs          seeded random numbers (same seed = same run)
    │   ├── config.rs       loads config/default.toml
    │   ├── vehicle.rs      vehicle types, presets, IDM, sideways footprint
    │   ├── lane.rs         one lane: stop line, filtering, entry and exit
    │   ├── signal.rs       four approaches, yellow/all-red, safety layer
    │   ├── controller.rs   Controller trait, fixed timer, Max-Pressure
    │   ├── sensor.rs       what a controller is allowed to see
    │   ├── junction.rs     four approaches x two lanes, arrivals, turns, stats
    │   └── experiment.rs   one-hour runs and the metrics that are compared
    ├── tests/
    │   ├── realism.rs      whole-junction realism checks
    │   └── controllers.rs  Max-Pressure with the safety layer
    └── examples/
        ├── junction_text.rs   10-minute text view of the junction
        └── scenario_table.rs  the results table above
```

## Requirements

* Rust (stable), installed with [rustup](https://rustup.rs). Check with `cargo --version`.

## Running the core

Run everything from the `core` folder:

```bash
cd core

# All unit, realism and controller tests
cargo test

# Realism checks with their numbers printed
cargo test --test realism -- --nocapture --test-threads=1

# Text view: 10 minutes at a fixed 30 s green per approach
cargo run --example junction_text

# Results table: 2 controllers x 4 scenarios x 10 seeds x 1 hour (about 45 s in release)
cargo run --release --example scenario_table
```

### What the realism checks prove

| Check | What it tests |
|---|---|
| `no_overlaps_and_no_junction_conflicts_over_one_hour` | No two vehicles overlap; no vehicle from another approach is in the junction box while a different approach has green. |
| `queue_discharging_from_red_releases_at_a_plausible_rate` | Cars leave a queue at about 1,830 veh/h per lane (accepted band 1,600 to 2,000). |
| `queues_build_under_overload_and_clear_when_demand_stops` | Short queues at normal demand; queues grow under overload and clear afterwards. |
| `same_seed_gives_identical_runs_and_different_seed_does_not` | Reproducible by seed. |
| `driver_variation_differs_between_seeds_and_repeats_within_a_seed` | Driver deviations are seeded and stay within the configured imperfection. |
| `safety_layer_keeps_every_approach_getting_green_under_a_stubborn_controller` | A controller that asks for one approach forever cannot starve the others. |
| `turning_movements_follow_the_configured_shares` | Left, straight and right shares match the config. |

### What the controller tests prove

| Check | What it tests |
|---|---|
| Max-Pressure unit tests (4) | Asks for the most pressured approach; holds when the current one is most pressured; ties keep the current green; does nothing during amber or all-red. |
| `max_pressure_serves_the_most_pressured_approach_once_minimum_green_has_passed` | With 20 cars on East and 2 on North, the switch to East comes at 12 s: the 7 s minimum green, then amber and all-red. |
| `safety_layer_overrides_max_pressure_when_its_choice_would_hold_forever` | With 40 cars on North, Max-Pressure keeps asking to hold, and the green changes at 65 s (60 s maximum green plus amber and all-red). |
| `starved_approaches_are_still_served_when_one_approach_is_always_pressured` | With North overloaded, East still gets at least 5 greens in 20 minutes, and never waits 200 s or more between them. |

## Notes for a Rust beginner

* **crate**: a Rust package. `core/` is the `traffic_core` crate.
* **module**: one `.rs` file, pulled in with `pub mod` in `lib.rs`.
* **`cargo test`**: builds and runs every `#[test]` function.
* **integration tests** (`core/tests/`): test the crate from the outside, using only its public API.
* **`cargo run --example name`**: builds and runs a program in `core/examples/`.
* **`--release`**: an optimised build, much faster for long simulations.
* **IDM** (Intelligent Driver Model): the formula that decides how hard a
  vehicle accelerates or brakes, based on the gap and speed of the car in front.
* **Placeholders**: `width`, `time_headway`, `imperfection`, `lateral_speed_mps`,
  `filter_speed_kmh` and `filter_range_m` in `config/default.toml` are guesses.
  They will be calibrated against real traffic counts later. The car
  `time_headway` was raised from 1.2 s to 1.35 s, which moved the car discharge
  rate from 1,952 to 1,831 veh/h.

## Simplifications

* **Outbound roads never back up.** Vehicles leave the junction and join a
  free-flowing road. This is why Max-Pressure's downstream term is always zero.
* **The junction box is not modelled.** Vehicles inside it are followed as if
  they were still on their inbound lane, which is conservative. The signal
  phases prevent conflicts between approaches. Crossing conflicts are checked
  by the realism test, not by geometry.
* **No lane changes** except sideways filtering by motorcycles and three-wheelers.
* **Imperfection** only varies desired speed and time gap. It does not add
  random braking or reaction delays.
* **Fixed-timer green** is 30 s for every approach, chosen without tuning.
* Results are for one junction, one set of placeholder values, and the 1-hour
  horizon described above.

## Planned (later milestones)

* A trained PPO policy, evaluated with `rl/evaluate.py --model ...`, recorded with `engine_info()`.
* Policy test-vector checks (NumPy and JavaScript), see `docs/policy_test_vectors.md`.
* The engine tag, and the `docs/FROZEN.md` table filled in after tagging (owner's decision).
