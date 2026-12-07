# RL-Traffic-Control

A custom, web-based traffic simulator for a single four-way junction (left-hand
traffic, as in Sri Lanka), where a reinforcement-learning model controls the
traffic lights. No SUMO or other traffic engine is used.

## Status

| Milestone | Status |
|---|---|
| 1. Rust core: one lane, vehicles follow each other, unit tests | Done |
| 2. Full junction with signals, turning, realism tests | Not started |
| 3. Fixed-timer and Max-Pressure baselines | Not started |
| 4. Web page (Rust core compiled to WebAssembly) | Not started |
| 5. Python module and Gymnasium environment | Not started |
| 6. PPO training, policy export, comparison | Not started |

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
    │   ├── vehicle.rs      vehicle types, presets, IDM car-following rule
    │   └── lane.rs         one lane: arrivals, driving, exits
    └── examples/
        └── one_lane.rs     prints a text snapshot of the lane
```

## Requirements

* Rust (stable), installed with [rustup](https://rustup.rs). Check with `cargo --version`.

## Running the core (milestone 1)

Run everything from the `core` folder:

```bash
cd core

# Run all unit tests
cargo test

# Run the text demo: one minute of traffic on one lane
cargo run --example one_lane
```

`cargo test` runs the checks that the simulation is correct: no two vehicles
overlap, nothing is lost, the same seed gives the same run, and the car
following rule behaves sensibly.

## Notes for a Rust beginner

* **crate**: a Rust package. `core/` is the `traffic_core` crate.
* **module**: one `.rs` file, pulled in with `pub mod` in `lib.rs`.
* **`cargo test`**: builds and runs every `#[test]` function.
* **`cargo run --example name`**: builds and runs a program in `core/examples/`.
* **IDM** (Intelligent Driver Model): the formula that decides how hard a
  vehicle accelerates or brakes, based on the gap and speed of the car in front.
* **Placeholders**: `width`, `time_headway` and `imperfection` in
  `config/default.toml` are guesses. They will be calibrated against real
  traffic counts later.

## Planned (later milestones)

* WebAssembly build for the browser (`wasm-pack`), Python module (`maturin`).
* Web page built with Vite, plain JavaScript and Canvas.
* Training with Stable-Baselines3 (PPO).
