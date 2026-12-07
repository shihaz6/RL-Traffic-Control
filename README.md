# RL-Traffic-Control

A custom, web-based traffic simulator for a single four-way junction (left-hand
traffic, as in Sri Lanka), where a reinforcement-learning model controls the
traffic lights. No SUMO or other traffic engine is used.

## Status

| Milestone | Status |
|---|---|
| 1. Rust core: one lane, vehicles follow each other, unit tests | Done |
| 2. Full junction: signals with safety layer, mixed vehicles, turning, realism tests | Done |
| 3. Fixed-timer and Max-Pressure baselines, results table | Not started |
| 4. Web page (Rust core compiled to WebAssembly) | Not started |
| 5. Python module and Gymnasium environment | Not started |
| 6. PPO training, policy export, comparison | Not started |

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
* **Filtering**: motorcycles and three-wheelers can move sideways past slow
  cars and reach the front of a queue. A sideways move is only made if the new
  spot is free, so filtering never causes a collision.
* **Sensor**: the controller sees queue length, waiting times and the phase,
  exactly, through `sensor::observe`.

## Folder layout

```
RL-Traffic-Control/
├── README.md               this file
├── config/default.toml     every tunable number (timing, demand, vehicle presets)
└── core/                   crate `traffic_core`: headless simulation engine
    ├── Cargo.toml          crate settings and dependencies
    ├── src/
    │   ├── lib.rs          lists the modules
    │   ├── rng.rs          seeded random numbers (same seed = same run)
    │   ├── config.rs       loads config/default.toml
    │   ├── vehicle.rs      vehicle types, presets, IDM, sideways footprint
    │   ├── lane.rs         one lane: stop line, filtering, entry and exit
    │   ├── signal.rs       four approaches, yellow/all-red, safety layer
    │   ├── controller.rs   Controller trait and a fixed-timer controller
    │   ├── sensor.rs       what a controller is allowed to see
    │   └── junction.rs     four approaches x two lanes, arrivals, turns, stats
    ├── tests/
    │   └── realism.rs      whole-junction realism checks
    └── examples/
        └── junction_text.rs   10-minute text view of the junction
```

## Requirements

* Rust (stable), installed with [rustup](https://rustup.rs). Check with `cargo --version`.

## Running the core

Run everything from the `core` folder:

```bash
cd core

# All unit tests and realism checks
cargo test

# Realism checks with their numbers printed
cargo test --test realism -- --nocapture --test-threads=1

# Text view: 10 minutes at a fixed 30 s green per approach
cargo run --example junction_text
```

### What the realism checks prove

| Check | What it tests |
|---|---|
| `no_overlaps_and_no_junction_conflicts_over_one_hour` | No two vehicles overlap; no vehicle from another approach is in the junction box while a different approach has green. |
| `queue_discharging_from_red_releases_at_a_plausible_rate` | Cars leave a queue at about 1,950 veh/h per lane (accepted band 1,500 to 2,100). |
| `queues_build_under_overload_and_clear_when_demand_stops` | Short queues at normal demand; queues grow under overload and clear afterwards. |
| `same_seed_gives_identical_runs_and_different_seed_does_not` | Reproducible by seed. |
| `safety_layer_keeps_every_approach_getting_green_under_a_stubborn_controller` | A controller that asks for one approach forever cannot starve the others. |
| `turning_movements_follow_the_configured_shares` | Left, straight and right shares match the config. |

## Notes for a Rust beginner

* **crate**: a Rust package. `core/` is the `traffic_core` crate.
* **module**: one `.rs` file, pulled in with `pub mod` in `lib.rs`.
* **`cargo test`**: builds and runs every `#[test]` function.
* **integration tests** (`core/tests/`): test the crate from the outside, using only its public API.
* **`cargo run --example name`**: builds and runs a program in `core/examples/`.
* **IDM** (Intelligent Driver Model): the formula that decides how hard a
  vehicle accelerates or brakes, based on the gap and speed of the car in front.
* **Placeholders**: `width`, `time_headway`, `imperfection`, `lateral_speed_mps`,
  `filter_speed_kmh` and `filter_range_m` in `config/default.toml` are guesses.
  They will be calibrated against real traffic counts later.

## Simplifications in milestone 2

* Outbound roads are free-flowing: vehicles leave the junction and do not
  queue downstream.
* Vehicles inside the junction box are modelled as continuing along their
  inbound lane, so a vehicle turning right can be followed by one going
  straight without a crossing conflict being modelled in detail. The
  signal phases prevent conflicts between approaches.
* Lane changes other than filtering are not modelled.

## Planned (later milestones)

* Fixed-timer and Max-Pressure baselines with a results table (milestone 3).
* WebAssembly build for the browser (`wasm-pack`), Python module (`maturin`).
* Web page built with Vite, plain JavaScript and Canvas.
* Training with Stable-Baselines3 (PPO).
