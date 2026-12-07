# traffic_py: Python bridge to the Rust simulator

`traffic_py` is the real junction simulator (the Rust core) as a Python module.
It is built with PyO3 and maturin, using the **abi3** stable ABI. One built wheel
works on Python 3.10 and every later version, on Windows and Linux.

The Gymnasium environment that uses it is `rl/traffic_env.py`.

## Requirements

* Python 3.10 or newer.
* Rust (stable) with the default toolchain. Install from https://rustup.rs.
* On Windows: the Microsoft C++ Build Tools (needed by Rust's linker). Rust
  shows an error with the install link if they are missing.
* On Linux: a C compiler (`build-essential` on Debian and Ubuntu).

## Windows (plain venv, PowerShell)

Run from the repository root:

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install --upgrade pip
.venv\Scripts\python -m pip install -r rl\requirements.txt "maturin>=1.5,<2.0"
.venv\Scripts\maturin build --release --manifest-path bindings\py\Cargo.toml --out wheels
.venv\Scripts\python -m pip install --force-reinstall wheels\traffic_py-0.1.0-cp310-abi3-win_amd64.whl
.venv\Scripts\python -c "import traffic_py; print(traffic_py.DECISION_S)"
```

For development, `maturin develop --release --manifest-path bindings\py\Cargo.toml`
(with the venv active) installs an editable build. Rebuild after changing `core/` or `bindings/py/`.

## Linux, from a fresh clone

```bash
git clone https://github.com/shihaz6/RL-Traffic-Control.git
cd RL-Traffic-Control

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
This path has not been run; it is the next thing to check once the bridge is reviewed.

## Using it

```python
import traffic_py

sim = traffic_py.Simulator()
state = sim.reset("peak", seed=7, demand_scale=1.2)   # scenario, seed, rate multiplier
state = sim.decide(2)                                  # request South, 5 simulated seconds
print(state["phase"], state["queue"], state["true"]["queue_seconds"])
```

The full state layout is in `docs/interfaces.md`.

## Tests

* Rust: `cargo test --manifest-path core/Cargo.toml` (core), `cargo test --manifest-path bindings/wasm/Cargo.toml` (web).
* Python, from the repository root: `pytest rl/tests`. These need `traffic_py` installed in the active environment.
