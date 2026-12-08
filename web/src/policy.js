// The learned policy in the browser: load and check policy.json, build the 14
// observation values, and choose an approach. The maths matches rl/traffic_env.py
// (observation) and rl/export_policy.py (forward pass). docs/interfaces.md defines both.

export const POLICY_VERSION = 1;
export const OBS_SIZE = 14;
const ACTIONS = ['N', 'E', 'S', 'W'];
const ACTIVATIONS = {
  tanh: Math.tanh,
  relu: (x) => Math.max(x, 0),
  none: (x) => x,
};

// Read and check a policy.json. Throws an Error saying what is wrong.
export function parsePolicy(text) {
  const raw = JSON.parse(text);
  if (raw.version !== POLICY_VERSION) throw new Error(`policy version ${raw.version}, expected ${POLICY_VERSION}`);
  if (raw.obs_size !== OBS_SIZE) throw new Error(`policy takes ${raw.obs_size} inputs, expected ${OBS_SIZE}`);
  if (JSON.stringify(raw.action_map) !== JSON.stringify(ACTIONS)) throw new Error('action_map is not N, E, S, W');
  for (const key of ['queue', 'wait', 'max_green_s']) {
    const v = raw.obs_scale?.[key];
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`obs_scale.${key} must be a positive number`);
  }
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) throw new Error('policy has no hidden layers');

  let width = OBS_SIZE;
  const layers = raw.layers.map((layer, i) => checkLayer(layer, width, `layer ${i}`, (w) => (width = w)));
  const output = checkLayer(raw.output, width, 'output', (w) => (width = w));
  if (output.weight.length !== ACTIONS.length) throw new Error('output must have 4 scores');
  if (output.activation !== 'none') throw new Error('output activation must be "none"');
  return { version: raw.version, obs_scale: raw.obs_scale, layers, output };
}

function checkLayer(layer, inputWidth, name, setWidth) {
  if (!layer || !ACTIVATIONS[layer.activation]) throw new Error(`${name}: unknown activation`);
  const rows = layer.weight;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`${name}: no weights`);
  if (!Array.isArray(layer.bias) || layer.bias.length !== rows.length) throw new Error(`${name}: bias size`);
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== inputWidth) throw new Error(`${name}: expected ${inputWidth} inputs`);
    if (!row.every(Number.isFinite)) throw new Error(`${name}: weight is not a number`);
  }
  if (!layer.bias.every(Number.isFinite)) throw new Error(`${name}: bias is not a number`);
  setWidth(rows.length);
  return { weight: rows, bias: layer.bias, act: ACTIVATIONS[layer.activation], activation: layer.activation };
}

// The 14 values, from the state the simulator reports (the same fields as traffic_env._obs).
// `snap` is the page's snapshot: approaches[].queue, approaches[].max_wait, green,
// next_green, in_transition, time_in_phase.
export function observationFrom(snap, scale) {
  const inTransition = snap.in_transition;
  const obs = [];
  for (const a of snap.approaches) obs.push(a.queue / scale.queue);
  for (const a of snap.approaches) obs.push(Math.min(a.max_wait / scale.wait, 5));
  // During amber and all-red: the approach being given green next. Otherwise the green one.
  const hot = inTransition ? snap.next_green : snap.green;
  for (let a = 0; a < ACTIONS.length; a++) obs.push(a === hot ? 1 : 0);
  obs.push(inTransition ? 1 : 0);
  obs.push(inTransition ? 0 : Math.min(snap.time_in_phase / scale.max_green_s, 1));
  return obs;
}

// Raw output scores for one observation, one per approach (before the safety layer).
export function policyScores(policy, obs) {
  let x = obs;
  for (const layer of policy.layers) x = dense(layer, x);
  return dense(policy.output, x);
}

function dense(layer, x) {
  return layer.weight.map((row, i) => {
    let s = layer.bias[i];
    for (let j = 0; j < row.length; j++) s += row[j] * x[j];
    return layer.act(s);
  });
}

// The approach with the highest score (the first one on a tie, as NumPy's argmax does).
export function chooseApproach(policy, obs) {
  const scores = policyScores(policy, obs);
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  return best;
}
