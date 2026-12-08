// Checks for the browser policy (web/src/policy.js). Run with: npm test (in web/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { chooseApproach, observationFrom, parsePolicy, policyScores } from '../src/policy.js';

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, '..', 'public');
const SCALE = { queue: 50, wait: 120, max_green_s: 60 };

// The example policy and observation in docs/interfaces.md (example values, not trained).
const EXAMPLE_POLICY = {
  version: 1,
  obs_size: 14,
  obs_scale: { queue: 50.0, wait: 120.0, max_green_s: 60.0 },
  action_map: ['N', 'E', 'S', 'W'],
  layers: [
    {
      weight: [
        [0.104, 0.246, 0.099, -0.391, 0.272, 0.134, -0.161, 0.174, 0.109, 0.088, 0.009, 0.164, -0.221, -0.049],
        [-0.145, 0.18, 0.012, -0.088, -0.235, -0.077, 0.002, -0.083, 0.388, 0.302, -0.813, -0.567, -0.052, -0.127],
        [0.064, 0.065, 0.635, -0.334, -0.113, 0.613, 0.194, 0.199, -0.154, -0.494, 0.05, 0.033, -0.368, -0.205],
        [-0.022, -0.283, -0.029, 0.029, 0.011, -0.152, 0.178, 0.267, 0.096, -0.245, 0.219, -0.15, 0.264, -0.322],
      ],
      bias: [0.091, -0.002, -0.125, -0.031],
      activation: 'tanh',
    },
  ],
  output: {
    weight: [
      [0.016, 0.082, -0.295, -0.332],
      [0.06, -0.14, 0.071, 0.228],
      [-0.495, 0.076, 0.367, -0.089],
      [-0.243, 0.226, 0.076, 0.269],
    ],
    bias: [-0.035, -0.148, -0.011, -0.045],
    activation: 'none',
  },
};

test('forward pass reproduces the worked example in docs/interfaces.md', () => {
  const policy = parsePolicy(JSON.stringify(EXAMPLE_POLICY));
  const obs = [0.2, 0.0, 0.5, 0.1, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.25];
  const scores = policyScores(policy, obs);
  const expected = [-0.103708, -0.165633, 0.047364, -0.082102];
  scores.forEach((s, i) => assert.ok(Math.abs(s - expected[i]) < 1e-5, `score ${i}: ${s}`));
  assert.equal(chooseApproach(policy, obs), 2); // S, as the document says
});

test('observation matches the 14-value definition', () => {
  const snap = {
    approaches: [
      { queue: 10, max_wait: 0 },
      { queue: 0, max_wait: 120 },
      { queue: 25, max_wait: 900 }, // capped at 5 after dividing by 120
      { queue: 3, max_wait: 30 },
    ],
    green: 1,
    next_green: 3,
    in_transition: false,
    time_in_phase: 15,
  };
  const obs = observationFrom(snap, SCALE);
  assert.equal(obs.length, 14);
  assert.deepEqual(obs.slice(0, 4), [0.2, 0, 0.5, 0.06]);
  assert.deepEqual(obs.slice(4, 8), [0, 1, 5, 0.25]);
  assert.deepEqual(obs.slice(8, 12), [0, 1, 0, 0]); // green is E
  assert.equal(obs[12], 0); // not in transition
  assert.equal(obs[13], 0.25); // 15 s of 60 s
});

test('during amber and all-red the one-hot is the next green and the time is 0', () => {
  const snap = {
    approaches: [0, 1, 2, 3].map(() => ({ queue: 0, max_wait: 0 })),
    green: 0,
    next_green: 2,
    in_transition: true,
    time_in_phase: 2.5,
  };
  const obs = observationFrom(snap, SCALE);
  assert.deepEqual(obs.slice(8, 12), [0, 0, 1, 0]);
  assert.equal(obs[12], 1);
  assert.equal(obs[13], 0);
});

test('time in green is capped at 1 (60 s)', () => {
  const snap = {
    approaches: [0, 1, 2, 3].map(() => ({ queue: 0, max_wait: 0 })),
    green: 0,
    next_green: 0,
    in_transition: false,
    time_in_phase: 200,
  };
  assert.equal(observationFrom(snap, SCALE)[13], 1);
});

test('a malformed policy is refused with a reason', () => {
  const bad = (edit) => {
    const copy = structuredClone(EXAMPLE_POLICY);
    edit(copy);
    return JSON.stringify(copy);
  };
  assert.throws(() => parsePolicy(bad((p) => (p.version = 2))), /version/);
  assert.throws(() => parsePolicy(bad((p) => (p.obs_size = 12))), /inputs/);
  assert.throws(() => parsePolicy(bad((p) => (p.layers[0].weight[0].pop()))), /inputs/);
  assert.throws(
    () => parsePolicy(bad((p) => {
      p.output.weight = p.output.weight.slice(0, 3);
      p.output.bias = p.output.bias.slice(0, 3);
    })),
    /4 scores/,
  );
  assert.throws(() => parsePolicy(bad((p) => (p.layers[0].activation = 'gelu'))), /activation/);
  assert.throws(() => parsePolicy('not json'), SyntaxError);
});

test('policy_test_vectors.json agrees with the policy file it was made from', (t) => {
  const vectorsPath = join(publicDir, 'policy_test_vectors.json');
  const policyPath = join(publicDir, 'policy.json');
  if (!existsSync(vectorsPath) || !existsSync(policyPath)) {
    t.skip('no policy_test_vectors.json yet: the export script writes it after training');
    return;
  }
  const policyBytes = readFileSync(policyPath);
  const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'));
  const policy = parsePolicy(policyBytes.toString('utf8'));

  assert.equal(vectors.format, 'policy_test_vectors');
  assert.equal(vectors.version, policy.version);
  assert.equal(vectors.policy_sha256, createHash('sha256').update(policyBytes).digest('hex'));
  assert.ok(vectors.cases.length > 0);
  for (const c of vectors.cases) {
    const scores = policyScores(policy, c.obs);
    scores.forEach((s, i) => assert.ok(Math.abs(s - c.scores[i]) <= vectors.tolerance, `${c.name}: score ${i}`));
    assert.equal(chooseApproach(policy, c.obs), c.action, c.name);
  }
});
