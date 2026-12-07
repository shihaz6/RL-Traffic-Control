# traffic_py: Python bridge to the Rust simulator

`traffic_py` is the real junction simulator (the Rust core) as a Python module.
It is built with PyO3 and maturin, using the **abi3** stable ABI. One built wheel
works on Python 3.10 and every later version.

The Gymnasium environment that uses it is `rl/traffic_env.py`.

## Requirements

* Python 3.10 or newer. Check with `python --version`.
* Rust (stable) with the default toolchain. Install from https://rustup.rs. Check
  with `cargo --version`. **If `cargo` is not found after installing Rust, open a
  new terminal first.** On Windows you can also add `%USERPROFILE%\.cargo\bin` to
  `PATH` for the current PowerShell session:
  `$env:Path = "$env:USERPROFILE\.cargo\bin;" + $env:Path`
* On Windows: the Microsoft C++ Build Tools (needed by Rust's linker). Rust
  shows an error with the install link if they are missing.
* On Linux: a C compiler (`build-essential` on Debian and Ubuntu).
* On macOS: the command-line tools (`xcode-select --install`). See the macOS section.

## Windows (plain venv, PowerShell)

Run from the repository root. This was run from a fresh clone of the branch on
2026-12-07 (Windows 11, Python 3.15, Rust 1.100): every step succeeded and
`pytest rl/tests` gave 37 passed (the check was run on the final commit of this branch; see the pull request).

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r rl\requirements.txt "maturin>=1.5,<2.0"
.venv\Scripts\maturin build --release --manifest-path bindings\py\Cargo.toml --out wheels
.venv\Scripts\python -m pip install --force-reinstall wheels\traffic_py-0.1.0-cp310-abi3-win_amd64.whl
.venv\Scripts\python -c "import traffic_py; print(traffic_py.DECISION_S)"
.venv\Scripts\python -m pytest rl\tests -q
```

The last line should print `5.0`, then the pytest summary.

For development, activate the venv (`.venv\Scripts\Activate.ps1`) and run
`maturin develop --release --manifest-path bindings\py\Cargo.toml`. It installs an
editable build and needs the venv to be active. Rebuild after changing `core/` or
`bindings/py/`.

## Linux, from a fresh clone

```bash
git clone https://github.com/shihaz6/RL-Traffic-Control.git
cd RL-Traffic-Control
git checkout feat/train-prep     # or main, once this branch is merged

# Rust (skip if `cargo --version` already works)
curl https://sh.rustup.rs -sSf | sh -s -- -y
. "$HOME/.cargo/env"

# Python venv and build tools
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r rl/requirements.txt "maturin>=1.5,<2.0"

# Build the abi3 wheel and install it
.venv/bin/maturin build --release --manifest-path bindings/py/Cargo.toml --out wheels
.venv/bin/python -m pip install --force-reinstall wheels/traffic_py-0.1.0-cp310-abi3-*.whl
.venv/bin/python -c "import traffic_py; print(traffic_py.DECISION_S)"

# Tests
.venv/bin/python -m pytest rl/tests -q
```

**Not tested yet.** This path has not been run on Linux. It is the first thing to
check (see the pull request for the status of the Linux run).

## macOS (untested on macOS)

**Untested.** These commands follow the same steps as Windows and Linux. They have
not been run on a Mac, on Apple Silicon or on Intel. The wheel name has a macOS
platform tag, so the `*` in the install line matches the Mac's own tag.

```bash
# Apple Silicon (arm64) and Intel (x86_64) use the same commands.
xcode-select --install                 # command-line tools: the C linker

# Rust
curl https://sh.rustup.rs -sSf | sh -s -- -y
. "$HOME/.cargo/env"

# From the repository root
python3 -m venv .venv
.venv/bin/python -m pip install --upgrade pip
.venv/bin/python -m pip install -r rl/requirements.txt "maturin>=1.5,<2.0"

# Release build, abi3 (one wheel for Python 3.10 and later)
.venv/bin/maturin build --release --manifest-path bindings/py/Cargo.toml --out wheels
.venv/bin/python -m pip install --force-reinstall wheels/traffic_py-0.1.0-cp310-abi3-macosx_*.whl
.venv/bin/python -c "import traffic_py; print(traffic_py.DECISION_S)"
.venv/bin/python -m pytest rl/tests -q
```

macOS starts worker processes with `spawn`, as Windows does. `rl/tests/test_spawn.py`
creates and steps the real environment in spawned workers. It is the test to read first
on a Mac.

## Google Colab (not tested here)

Colab has Python but not Rust, so install Rust first. Run each line in its own cell,
or chain them in one cell with `!`:

```bash
!curl https://sh.rustup.rs -sSf | sh -s -- -y
!git clone https://github.com/shihaz6/RL-Traffic-Control.git
%cd RL-Traffic-Control
!. $HOME/.cargo/env && pip install -q "maturin>=1.5,<2.0" gymnasium stable-baselines3 numpy pytest
!. $HOME/.cargo/env && maturin build --release --manifest-path bindings/py/Cargo.toml --out wheels
!pip install -q --force-reinstall wheels/traffic_py-0.1.0-cp310-abi3-*.whl
!python -c "import traffic_py; print(traffic_py.DECISION_S)"
```

Because the build compiles Rust, the first build takes several minutes on Colab.
This path has not been run.

## Using it

```python
import traffic_py

sim = traffic_py.Simulator()
state = sim.reset("peak", seed=7, demand_scale=1.2)   # scenario, seed, rate multiplier
state = sim.decide(2)                                  # request South, 5 simulated seconds
print(state["phase"], state["queue"], state["true"]["queue_seconds"])
```

The full state layout is in `docs/interfaces.md`.

Evaluation and episode summaries:

```python
import traffic_py

traffic_py.run_episode("fixed", "peak", seed=1, demand_scale=1.0)        # the results-table code
sim = traffic_py.Simulator()
sim.reset("normal", seed=1, demand_scale=1.0)
# ... decide() once per 5 s decision ...
sim.summary()          # avg_delay_s, avg_queue, worst_wait_s, served, arrived
traffic_py.engine_info()   # git commit, dirty flag, config hash, observation contract
```

Store `engine_info()` with every result file. The summary fields are defined in
`docs/interfaces.md`.

## Speed (measured)

Measured with `python rl/bench_envs.py --repeat 3` on 2026-12-07, Windows 11,
Python 3.15, release build, the same settings for every row (scenario `normal`,
demand 1.0, seed 42, 720 decisions per episode). Median of 3 runs.

| Setup | Decisions per s | Simulated hours per min |
|---|---|---|
| 1 environment, one process | 10958 | 913 |
| SubprocVecEnv, 2 workers | 336 | 28 |
| SubprocVecEnv, 4 workers (4 physical cores) | 450 | 38 |
| SubprocVecEnv, 8 workers (8 logical processors) | 587 | 49 |

Machine: AMD Ryzen 3 7320U with Radeon Graphics, 4 physical cores, 8 logical
processors. The laptop's power mode was not recorded. The numbers vary between
runs (the 8-worker runs ranged from 431 to 599 decisions per s).

**What this shows.** One environment in one process is about 30 times faster
than the same work through `SubprocVecEnv` on Windows. Each vector step pays a
fixed cost to pass data between processes, and with 720 decisions per episode
that cost dominates. This is measured, not profiled: the cause has not been
confirmed. More workers help a little, but not enough to match one process.
Before training, measure again on the training machine, and consider whether
PPO should use one process for the environment.

## Tests

* Rust: `cargo test --manifest-path core/Cargo.toml` (core), `cargo test --manifest-path bindings/wasm/Cargo.toml` (web).
* Python, from the repository root: `pytest rl/tests`. These need `traffic_py` installed in the active environment. Without it, the bridge tests are skipped and the output says so.
