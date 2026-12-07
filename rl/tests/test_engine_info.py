"""traffic_py.engine_info(): what engine produced a result.

The config hash must be the SHA-256 of config/default.toml in this checkout, and
the observation contract must be the version this code uses.

Run from the repo root, with traffic_py installed (bindings/py/README.md):
    pytest rl/tests/test_engine_info.py
"""

import hashlib
import re
import sys
from pathlib import Path

import pytest

traffic_py = pytest.importorskip("traffic_py")

ROOT = Path(__file__).resolve().parents[2]


def test_engine_info_has_every_field():
    info = traffic_py.engine_info()
    assert set(info) == {
        "git_commit",
        "git_dirty",
        "config_sha256",
        "observation_contract",
        "package_version",
        "decision_s",
    }
    assert isinstance(info["git_dirty"], bool)
    assert info["observation_contract"] == "14-value-v1"
    assert info["decision_s"] == 5.0


def test_config_hash_is_the_sha256_of_the_config_file():
    # The hash ignores line endings (CR is dropped), so CRLF and LF checkouts agree.
    info = traffic_py.engine_info()
    text = (ROOT / "config" / "default.toml").read_bytes().replace(b"\r", b"")
    assert info["config_sha256"] == hashlib.sha256(text).hexdigest()


def test_commit_is_a_full_git_hash_or_unknown():
    commit = traffic_py.engine_info()["git_commit"]
    assert commit == "unknown" or re.fullmatch(r"[0-9a-f]{40}", commit)
