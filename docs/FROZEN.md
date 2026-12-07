# Frozen: the engine and the interface

**Status:** prepared on `feat/train-prep` (2026-12-07). **Not tagged.** The tag is made
only when the owner says so.

## What is frozen

| Part | Where | Why it matters |
|---|---|---|
| The engine (simulation code) | `core/` | Every result and every trained policy depends on what it computes. |
| The configuration | `config/default.toml` | Signal timings, safety limits, vehicle and scenario settings. |
| The Python bridge | `bindings/py/` | The functions and dictionary keys the training code uses. |
| The web bindings | `bindings/wasm/` | Same engine in the browser. Its output must match the Python side. |
| The observation | 14 values, `observation_contract` `"14-value-v1"` | The policy's input. The order and scales are in `docs/interfaces.md`. |
| The policy format | `policy.json`, version 1 | How a trained policy is stored and run. |
| The test-vector format | `policy_test_vectors.json`, version 1 | How the Python and JavaScript sides are checked against each other. |

The authoritative description of each part is `docs/interfaces.md`.

## The rule

**Any change to the frozen parts means retraining.** That covers:

* any change under `core/` that changes what the engine computes, including a bug fix;
* any change to `config/default.toml`;
* any change to the observation (order, scales, caps, the wait clock definition);
* any change to the action map, the decision interval (5 s) or the episode length (720 decisions);
* any change to the `policy.json` or test-vector format.

A change to the frozen parts also means a new version number (for example `engine-v2`
for the engine, and `version: 2` for the policy format), and the old policies stay tied
to the old version.

These changes do **not** need retraining, so they are allowed on this branch:

* documentation, the README, and `docs/` that do not change a definition;
* the web app (`web/`, `frontend/`), which reads the engine but does not change it;
* test additions, and speed measurements (`rl/bench_envs.py`);
* refactors that leave every result byte-identical. The results table is checked with
  `diff` before and after (see the pull request).

If you are not sure whether a change is allowed, treat it as frozen and ask.

## The engine_info for the tagged commit

`traffic_py.engine_info()` says which engine produced a number. The tag will point to
one commit. Fill in this table after the tag is made.

| Field | Value |
|---|---|
| Tag | `<TAG_NAME>` (to be chosen by the owner) |
| `git_commit` | `<TAG_COMMIT>` (the full 40-character hash of the tagged commit) |
| `git_dirty` | `False` (must be false for the tagged build) |
| `config_sha256` | `7146c8312e8ed60cd56c65b772b846b6e5017e21faef51fcad705ccb8ac00f1d` (this is the hash of `config/default.toml` on this branch; the table must show the value from the tagged build) |
| `observation_contract` | `14-value-v1` |
| `package_version` | `0.1.0` |
| `decision_s` | `5.0` |

**How to fill it in after the tag:**

1. Create the tag on the agreed commit: `git tag -a <TAG_NAME> <TAG_COMMIT> -m "Engine freeze"`.
   Do not move the tag once it exists.
2. Check out a clean copy of exactly that commit, with no local changes:
   `git status` must print nothing.
3. Build and install the bridge from that copy, following `bindings/py/README.md`.
4. Print the info:
   `python -c "import traffic_py, json; print(json.dumps(traffic_py.engine_info(), indent=1))"`.
   `git_commit` must equal `<TAG_COMMIT>`, and `git_dirty` must be `false`. If either is
   not, stop: the build is not the tagged engine.
5. Replace the placeholders above with the printed values, and commit this table on
   `main` as a documentation change. Do not move the tag.

## How to check that a trained policy matches the engine

Do this at any time, before using a policy or reporting its results:

1. **Same engine.** Run `traffic_py.engine_info()` in the environment you want to use.
   `config_sha256` and `observation_contract` must equal the values stored with the
   training run's results. If they differ, the policy was trained on a different engine
   and must not be compared with these results.
2. **Same numbers.** Re-run `traffic_py.run_episode` (for the baselines) or the policy's
   evaluation for the recorded seeds, and compare the summaries exactly with the stored
   ones. They must be identical.
3. **Same network.** Once the test-vector checks exist (see `docs/policy_test_vectors.md`),
   run them: the NumPy check and the JavaScript test must both pass for the policy's
   `policy_sha256`.

Store `engine_info()` with every training result file, so step 1 can be done later.

## Status of this document

* The engine_info table above has placeholders until the tag is made.
* The test-vector checks named in step 3 are not written yet.
