# policy_test_vectors.json: format

A test-vector file lets the training side (Python, NumPy) and the web side (JavaScript)
check that they compute the same policy. Both read the same file, so a difference
between them shows up as a failing check, not as a surprise in the browser.

**Status:** the format is final v1. `rl/export_policy.py` writes `policy.json` and
`policy_test_vectors.json` next to it. Each vector is checked against the trained model
before the file is written. The JavaScript test (`web/test/policy.test.mjs`, run with
`npm test` in `web/`) reads the file and checks the browser's forward pass against every
case. The NumPy check of the policy file against the model is `rl/export_policy.py`
itself, which exits with code 1 on any disagreement.

## Who does what

| Step | Who | Where |
|---|---|---|
| Generate `policy_test_vectors.json` next to `policy.json` | The export script | `rl/export_policy.py` (`write_test_vectors`) |
| Check that the NumPy forward pass reproduces every case | The export script, against the trained model | `rl/export_policy.py` |
| Check that the JavaScript forward pass reproduces every case | The JavaScript test | `web/test/policy.test.mjs` |

The export script must write the vectors from the same `policy.json` it writes, and
must check each case with the training code before writing the file.

## File format

A JSON object with three keys:

| Key | Type | Meaning |
|---|---|---|
| `format` | string | `"policy_test_vectors"` |
| `version` | integer | `1`. Must match the `version` of the `policy.json` it was generated from, and the interface version in `docs/interfaces.md`. |
| `tolerance` | number | Largest allowed absolute difference, for every score. `0.0001` (1e-4). |
| `policy_sha256` | string | SHA-256 of the `policy.json` file the vectors were generated from. Lets a checker refuse vectors that belong to another policy. |
| `cases` | list | The test cases. See below. |

Each case is an object:

| Key | Type | Meaning |
|---|---|---|
| `name` | string | A short label, for error messages. |
| `obs` | list of 14 numbers | The observation, already scaled as the environment scales it (`docs/interfaces.md`). |
| `scores` | list of 4 numbers | The expected output of the network, one per approach (N, E, S, W), before the safety layer. |
| `action` | integer, 0–3 | The expected argmax of `scores`. |

A checker must:

1. Refuse the file if `version` or `policy_sha256` do not match the policy it loads.
2. For each case, run the layers on `obs`, and check every output score is within `tolerance` of `scores`.
3. Check that the argmax of the computed scores equals `action`.

A checker must not compare the action alone. Two different score vectors can share an
argmax, and a small error can flip the argmax when two scores are close.

## Example

The example uses the example policy in `docs/interfaces.md` (example values, not a
trained policy). The observation means: 10 vehicles queued North (0.2 × 50), a 120 s
wait on East (1.0 × 120), North green, not in transition, and 15 s into the green
phase (0.25 × 60).

```json
{
  "format": "policy_test_vectors",
  "version": 1,
  "tolerance": 0.0001,
  "policy_sha256": "<SHA-256 of the policy.json this was generated from>",
  "cases": [
    {
      "name": "north green, east waiting 120 s",
      "obs": [0.2, 0.0, 0.5, 0.1, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.25],
      "scores": [-0.103708, -0.165633, 0.047364, -0.082102],
      "action": 2
    }
  ]
}
```

Notes on the example:

* `policy_sha256` is a placeholder. The export script fills in the real hash, and a
  checker must refuse a file that still has the placeholder.
* The `action` is 2 (S), the argmax of the four scores, even though North has green.
  That is what the policy computes for this observation, and the safety layer is what
  keeps the signal legal. The test checks the network, not the signal.
* The scores were computed by NumPy from the example policy in `docs/interfaces.md`,
  rounded to six decimals. Their comparison uses `tolerance`, so the rounding is well
  inside it.

## Changing this format

The format is part of the frozen interface (`docs/FROZEN.md`). A change means a new
`version` and a new policy, and retraining follows from that change.
