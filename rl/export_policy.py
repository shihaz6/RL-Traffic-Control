"""Export a trained PPO model to policy.json and check that it reproduces the model.

Format: docs/interfaces.md (policy.json section).

Run from the repo root:
    .venv/bin/python rl/export_policy.py rl/checkpoints/ppo_toy_500000_F_sw10.zip
    .venv/bin/python rl/export_policy.py <model.zip> --out rl/exports/policy.json --version 1

The check runs the exported JSON with plain NumPy (no torch or SB3), the way the
browser will, and compares its choice with the trained model on:
  * every decision made during the held-out evaluation episodes (evaluate.py,
    all scenarios and seeds in [eval]), with the model driving the real environment, and
  * random observations inside the observation space.
It also compares the raw output scores (logits). Exit code 1 if any action differs.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import tomllib
from pathlib import Path

import numpy as np
import torch
from stable_baselines3 import PPO

sys.path.insert(0, str(Path(__file__).resolve().parent))
from evaluate import eval_episodes  # noqa: E402
from toy_env import OBS_SIZE, SETTINGS_PATH, load_shared_config  # noqa: E402
from traffic_env import make_traffic_env  # noqa: E402

ACTION_MAP = ["N", "E", "S", "W"]
DEFAULT_OUT = Path(__file__).resolve().parent / "exports" / "policy.json"
RANDOM_CHECK_OBS = 2000
VECTOR_CASES = 200          # policy_test_vectors.json: number of cases
VECTOR_SEED = 1
VECTOR_TOLERANCE = 1e-4     # docs/policy_test_vectors.md
VECTOR_MIN_MARGIN = 1e-3    # skip cases whose two best scores are this close

with open(SETTINGS_PATH, "rb") as _f:
    _CFG = tomllib.load(_f)
OBS_SCALE = {
    "queue": float(_CFG["toy"]["queue_scale"]),
    "wait": float(_CFG["toy"]["wait_scale"]),
    "max_green_s": float(load_shared_config()[1]["max_green_s"]),
}


# ----- export ---------------------------------------------------------------

def _linear_layers(seq: torch.nn.Sequential) -> list[dict]:
    """Turn nn.Sequential(Linear, Tanh, ...) into [{weight, bias, activation}, ...]."""
    layers: list[dict] = []
    for module in seq:
        if isinstance(module, torch.nn.Linear):
            layers.append({
                "weight": module.weight.detach().cpu().numpy().astype(float).tolist(),
                "bias": module.bias.detach().cpu().numpy().astype(float).tolist(),
                "activation": "none",
            })
        elif isinstance(module, torch.nn.Tanh):
            layers[-1]["activation"] = "tanh"
        elif isinstance(module, torch.nn.ReLU):
            layers[-1]["activation"] = "relu"
        else:
            raise ValueError(f"unsupported layer in policy network: {type(module).__name__}")
    return layers


def export_policy(model: PPO, source_name: str, version: int) -> dict:
    """Build the policy.json dict from a trained PPO model (MlpPolicy, Discrete actions)."""
    policy_net = model.policy.mlp_extractor.policy_net
    action_net = model.policy.action_net
    if not isinstance(action_net, torch.nn.Linear):
        raise ValueError("expected a single Linear action head")
    # Only the actor (policy) network is exported; the critic is not needed to act.

    layers = _linear_layers(policy_net)
    output_layer = {
        "weight": action_net.weight.detach().cpu().numpy().astype(float).tolist(),
        "bias": action_net.bias.detach().cpu().numpy().astype(float).tolist(),
        "activation": "none",
    }
    return {
        "version": version,
        "source": source_name,
        "obs_size": OBS_SIZE,
        "obs_scale": OBS_SCALE,
        "action_map": ACTION_MAP,
        "layers": layers,
        "output": output_layer,
    }


# ----- inference (plain NumPy, same maths as the browser) ------------------

_ACTIVATIONS = {
    "tanh": np.tanh,
    "relu": lambda x: np.maximum(x, 0.0),
    "none": lambda x: x,
}


def load_policy(path: Path) -> dict:
    """Read policy.json and convert weights to float32 arrays. Validates the shape."""
    with open(path) as f:
        raw = json.load(f)
    if raw.get("obs_size") != OBS_SIZE:
        raise ValueError(f"obs_size {raw.get('obs_size')} != {OBS_SIZE}")
    if raw.get("action_map") != ACTION_MAP:
        raise ValueError(f"action_map {raw.get('action_map')} != {ACTION_MAP}")

    def to_arrays(layer: dict) -> dict:
        return {
            "weight": np.asarray(layer["weight"], dtype=np.float32),
            "bias": np.asarray(layer["bias"], dtype=np.float32),
            "activation": layer["activation"],
        }

    layers = [to_arrays(layer) for layer in raw["layers"]]
    output = to_arrays(raw["output"])
    expected_in = OBS_SIZE
    for layer in layers + [output]:
        if layer["weight"].shape[1] != expected_in:
            raise ValueError("layer input size does not match the previous layer")
        expected_in = layer["weight"].shape[0]
    if expected_in != len(ACTION_MAP):
        raise ValueError("output size does not match action_map")
    return {"layers": layers, "output": output, "version": raw["version"]}


def policy_scores(policy: dict, obs: np.ndarray) -> np.ndarray:
    """Raw output scores (one per approach) for one observation."""
    x = np.asarray(obs, dtype=np.float32)
    for layer in policy["layers"]:
        x = _ACTIVATIONS[layer["activation"]](layer["weight"] @ x + layer["bias"])
    out = policy["output"]
    return out["weight"] @ x + out["bias"]


def policy_action(policy: dict, obs: np.ndarray) -> int:
    """Chosen approach: argmax of the scores. The safety layer is applied by the environment."""
    return int(np.argmax(policy_scores(policy, obs)))


# ----- check ----------------------------------------------------------------

def _log_softmax(scores: np.ndarray) -> np.ndarray:
    shifted = scores - np.max(scores)
    return shifted - np.log(np.sum(np.exp(shifted)))


def _model_scores(model: PPO, obs: np.ndarray) -> np.ndarray:
    with torch.no_grad():
        tensor, _ = model.policy.obs_to_tensor(obs)
        return model.policy.get_distribution(tensor).distribution.logits.cpu().numpy()[0]


def check_policy(model: PPO, policy: dict, episodes: list[tuple[str, float, int]],
                 random_obs: int = RANDOM_CHECK_OBS, env=None) -> dict:
    """Compare the exported policy with the model. Returns counts and the largest score gap."""
    env = env if env is not None else make_traffic_env()
    decisions = agree = 0
    max_score_gap = 0.0

    def compare(obs: np.ndarray) -> tuple[int, int]:
        nonlocal max_score_gap
        # SB3 reports normalised log-probabilities, so normalise our raw scores the same way.
        model_scores = _log_softmax(_model_scores(model, obs))
        ours = _log_softmax(policy_scores(policy, obs))
        max_score_gap = max(max_score_gap, float(np.max(np.abs(model_scores - ours))))
        return int(np.argmax(model_scores)), int(np.argmax(ours))

    for scenario, scale, seed in episodes:
        obs, _ = env.reset(seed=seed, options={"scenario": scenario, "demand_scale": scale})
        truncated = False
        while not truncated:
            model_choice, our_choice = compare(obs)
            decisions += 1
            agree += model_choice == our_choice
            # The model drives the episode, so the check sees the states it actually reaches.
            obs, _, _, truncated, _ = env.step(model_choice)

    rng = np.random.default_rng(0)
    for obs in rng.uniform(0.0, 3.0, size=(random_obs, OBS_SIZE)).astype(np.float32):
        model_choice, our_choice = compare(obs)
        decisions += 1
        agree += model_choice == our_choice

    return {
        "decisions": decisions,
        "agree": agree,
        "max_score_gap": max_score_gap,
    }


def _model_raw_scores(model: PPO, obs: np.ndarray) -> np.ndarray:
    """Raw output scores of the actor network (the same numbers policy.json reproduces)."""
    with torch.no_grad():
        tensor, _ = model.policy.obs_to_tensor(obs)
        latent = model.policy.mlp_extractor.forward_actor(tensor)
        return model.policy.action_net(latent).cpu().numpy()[0]


def write_test_vectors(model: PPO, policy_path: Path, out_path: Path,
                       cases: int = VECTOR_CASES, tolerance: float = VECTOR_TOLERANCE) -> dict:
    """Write policy_test_vectors.json for policy_path (format: docs/policy_test_vectors.md).

    Every case is checked against the trained model before the file is written: if
    the exported scores differ from the model's by more than `tolerance`, this raises.
    Cases where the two best scores are closer than VECTOR_MIN_MARGIN are skipped, so
    a tiny numerical difference cannot change the expected action.
    """
    policy = load_policy(policy_path)
    policy_sha = hashlib.sha256(Path(policy_path).read_bytes()).hexdigest()
    rng = np.random.default_rng(VECTOR_SEED)
    out_cases = []
    worst = 0.0
    while len(out_cases) < cases:
        # Round to 6 decimals first, so the file holds exactly the numbers that were computed.
        obs = np.round(rng.uniform(0.0, 3.0, size=OBS_SIZE), 6).astype(np.float32)
        scores = policy_scores(policy, obs)
        ranked = np.sort(scores)
        if ranked[-1] - ranked[-2] < VECTOR_MIN_MARGIN:
            continue
        gap = float(np.max(np.abs(_model_raw_scores(model, obs) - scores)))
        worst = max(worst, gap)
        if gap > tolerance:
            raise ValueError(f"policy disagrees with the model by {gap:.2e} (tolerance {tolerance})")
        out_cases.append({
            "name": f"random observation {len(out_cases) + 1}",
            "obs": [float(x) for x in obs],
            "scores": [round(float(s), 6) for s in scores],
            "action": int(np.argmax(scores)),
        })
    doc = {
        "format": "policy_test_vectors",
        "version": policy["version"],
        "tolerance": tolerance,
        "policy_sha256": policy_sha,
        "cases": out_cases,
    }
    out_path = Path(out_path)
    with open(out_path, "w") as f:
        json.dump(doc, f)
    print(f"Wrote {out_path} ({len(out_cases)} cases, largest score difference {worst:.2e})")
    return doc


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("model", type=str, help="PPO .zip checkpoint")
    parser.add_argument("--out", type=str, default=str(DEFAULT_OUT))
    parser.add_argument("--vectors", type=str, default=None,
                        help="test-vector file (default: policy_test_vectors.json next to --out)")
    parser.add_argument("--version", type=int, default=1, help="policy.json version number")
    args = parser.parse_args()

    model = PPO.load(args.model, device="cpu")
    policy_json = export_policy(model, source_name=Path(args.model).name, version=args.version)

    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w") as f:
        json.dump(policy_json, f)
    print(f"Wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KiB)")

    vectors_path = Path(args.vectors) if args.vectors else out_path.parent / "policy_test_vectors.json"
    write_test_vectors(model, out_path, vectors_path)

    # Check the file that was written, not the in-memory dict.
    policy = load_policy(out_path)
    result = check_policy(model, policy, episodes=eval_episodes())
    ok = result["agree"] == result["decisions"]
    print(
        f"Check: {result['agree']} of {result['decisions']} decisions match "
        f"(max score difference {result['max_score_gap']:.2e})"
    )
    print("PASS" if ok else "FAIL: exported policy disagrees with the model")
    if not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
