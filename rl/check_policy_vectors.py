"""Independent NumPy check of policy.json against policy_test_vectors.json.

Follows the checker rules in docs/policy_test_vectors.md. It shares no code with
the exporter: it reads the two files and runs the layers itself.

    .venv/bin/python rl/check_policy_vectors.py rl/exports/policy.json

Exit code 1 if any check fails. Refuses a vectors file whose version or
policy_sha256 does not match the policy, and refuses the placeholder hash.
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np

ACTIVATIONS = {"tanh": np.tanh, "none": lambda x: x}
PLACEHOLDER = "<SHA-256 of the policy.json this was generated from>"


def forward(policy: dict, obs: list[float]) -> np.ndarray:
    x = np.asarray(obs, dtype=np.float64)
    for layer in policy["layers"] + [policy["output"]]:
        w = np.asarray(layer["weight"], dtype=np.float64)
        b = np.asarray(layer["bias"], dtype=np.float64)
        x = ACTIVATIONS[layer["activation"]](w @ x + b)
    return x


def check(policy_path: Path, vectors_path: Path) -> list[str]:
    errors: list[str] = []
    policy = json.loads(policy_path.read_text())
    vectors = json.loads(vectors_path.read_text())
    digest = hashlib.sha256(policy_path.read_bytes()).hexdigest()

    if vectors.get("format") != "policy_test_vectors":
        errors.append("vectors: wrong format")
    if vectors.get("version") != policy.get("version"):
        errors.append(f"version mismatch: vectors {vectors.get('version')}, policy {policy.get('version')}")
    if vectors.get("policy_sha256") == PLACEHOLDER:
        errors.append("vectors still contain the placeholder policy_sha256")
    elif vectors.get("policy_sha256") != digest:
        errors.append("policy_sha256 does not match this policy.json (vectors belong to another policy)")

    tol = float(vectors["tolerance"])
    for case in vectors["cases"]:
        name = case["name"]
        if len(case["obs"]) != policy["obs_size"]:
            errors.append(f"{name}: observation has {len(case['obs'])} values")
            continue
        got = forward(policy, case["obs"])
        expected = np.asarray(case["scores"], dtype=np.float64)
        worst = float(np.max(np.abs(got - expected)))
        if worst > tol:
            errors.append(f"{name}: scores differ by {worst:.2e} (tolerance {tol})")
        if int(np.argmax(got)) != case["action"]:
            errors.append(f"{name}: argmax {int(np.argmax(got))} != expected {case['action']}")
    return errors, len(vectors["cases"])


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit("usage: check_policy_vectors.py <policy.json>")
    policy_path = Path(sys.argv[1])
    vectors_path = policy_path.with_name("policy_test_vectors.json")
    errors, n = check(policy_path, vectors_path)
    if errors:
        print("FAIL")
        for e in errors:
            print("  " + e)
        sys.exit(1)
    print(f"PASS: {n} cases, every score within tolerance and every argmax equal")


if __name__ == "__main__":
    main()
