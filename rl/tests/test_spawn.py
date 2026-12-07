"""The real environment works in worker processes started with the 'spawn' method.

Spawn is the default on Windows and macOS. A worker starts a fresh Python, so the
environment factory has to be a picklable top-level function, and importing the
module must not start anything. This test creates and steps the real environment
in two spawned workers through SubprocVecEnv.

Run from the repo root, with traffic_py installed (bindings/py/README.md):
    pytest rl/tests/test_spawn.py
"""

import multiprocessing as mp
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

traffic_py = pytest.importorskip("traffic_py")
SubprocVecEnv = pytest.importorskip("stable_baselines3.common.vec_env").SubprocVecEnv

from traffic_env import make_traffic_env  # noqa: E402


@pytest.mark.skipif("spawn" not in mp.get_all_start_methods(), reason="no spawn start method")
def test_real_environment_steps_in_spawned_workers():
    vec = SubprocVecEnv([make_traffic_env, make_traffic_env], start_method="spawn")
    try:
        obs = vec.reset()
        assert obs.shape == (2, 14)
        for i in range(20):
            obs, rewards, dones, infos = vec.step(np.array([i % 4, (i + 2) % 4]))
            assert obs.shape == (2, 14)
            assert np.all(np.isfinite(obs))
            assert np.all(np.isfinite(rewards))
            # Reward is minus the queue-seconds of the decision, so it is never positive.
            assert np.all(rewards <= 0.0)
    finally:
        vec.close()


def test_importing_the_environment_starts_no_simulator():
    # Import in a fresh interpreter: nothing may run or print at import time.
    code = (
        "import sys; sys.path.insert(0, sys.argv[1]);"
        "import traffic_env, traffic_py;"
        "env = traffic_env.make_traffic_env();"
        "assert env.sim is None, 'a simulator was created at import';"
        "print('ok')"
    )
    rl_dir = str(Path(__file__).resolve().parents[1])
    result = subprocess.run(
        [sys.executable, "-c", code, rl_dir], capture_output=True, text=True, timeout=120
    )
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "ok"
