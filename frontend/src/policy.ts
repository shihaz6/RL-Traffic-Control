// The learned policy in the browser: check policy.json, build the 14 observation values,
// and choose an approach by sampling. The maths matches rl/traffic_env.py (observation)
// and rl/export_policy.py (forward pass). docs/interfaces.md defines both.

export const POLICY_VERSION = 1;
export const OBS_SIZE = 14;
export const ACTIONS = ['N', 'E', 'S', 'W'] as const;

type Activation = (x: number) => number;
const ACTIVATIONS: Record<string, Activation> = {
  tanh: Math.tanh,
  relu: (x) => Math.max(x, 0),
  none: (x) => x,
};

interface Dense { weight: number[][]; bias: number[]; act: Activation }

export interface Policy {
  version: number;
  policy_version?: number;
  obs_scale: { queue: number; wait: number; max_green_s: number };
  layers: Dense[];
  output: Dense;
}

/** A decision as the learner receives it (rl/live_learner.py validate_transition). */
export interface Transition {
  obs: number[]; next_obs: number[]; action: number; logp: number; reward: number; done: boolean;
}

// Read and check a policy.json. Throws an Error saying what is wrong.
export function parsePolicy(text: string): Policy {
  const raw = JSON.parse(text);
  if (raw.version !== POLICY_VERSION) throw new Error(`policy version ${raw.version}, expected ${POLICY_VERSION}`);
  if (raw.obs_size !== OBS_SIZE) throw new Error(`policy takes ${raw.obs_size} inputs, expected ${OBS_SIZE}`);
  if (JSON.stringify(raw.action_map) !== JSON.stringify(ACTIONS)) throw new Error('action_map is not N, E, S, W');
  for (const key of ['queue', 'wait', 'max_green_s'] as const) {
    const v = raw.obs_scale?.[key];
    if (!(Number.isFinite(v) && v > 0)) throw new Error(`obs_scale.${key} must be a positive number`);
  }
  if (!Array.isArray(raw.layers) || raw.layers.length === 0) throw new Error('policy has no hidden layers');

  let width = OBS_SIZE;
  const layers = raw.layers.map((layer: unknown, i: number) => {
    const dense = checkLayer(layer, width, `layer ${i}`);
    width = dense.weight.length;
    return dense;
  });
  const output = checkLayer(raw.output, width, 'output');
  if (output.weight.length !== ACTIONS.length) throw new Error('output must have 4 scores');
  if (raw.output.activation !== 'none') throw new Error('output activation must be "none"');
  return { version: raw.version, policy_version: raw.policy_version, obs_scale: raw.obs_scale, layers, output };
}

function checkLayer(layer: any, inputWidth: number, name: string): Dense {
  if (!layer || !ACTIVATIONS[layer.activation]) throw new Error(`${name}: unknown activation`);
  const rows: unknown = layer.weight;
  if (!Array.isArray(rows) || rows.length === 0) throw new Error(`${name}: no weights`);
  if (!Array.isArray(layer.bias) || layer.bias.length !== rows.length) throw new Error(`${name}: bias size`);
  for (const row of rows) {
    if (!Array.isArray(row) || row.length !== inputWidth) throw new Error(`${name}: expected ${inputWidth} inputs`);
    if (!row.every(Number.isFinite)) throw new Error(`${name}: weight is not a number`);
  }
  if (!layer.bias.every(Number.isFinite)) throw new Error(`${name}: bias is not a number`);
  return { weight: rows as number[][], bias: layer.bias, act: ACTIVATIONS[layer.activation] };
}

/** The snapshot fields the observation needs (bindings/wasm snapshot_json). */
export interface ObsSource {
  approaches: { queue: number; max_wait: number }[];
  green: number; next_green: number; in_transition: boolean; time_in_phase: number;
}

// The 14 values, as rl/traffic_env.py _obs builds them.
export function observationFrom(snap: ObsSource, scale: Policy['obs_scale']): number[] {
  const obs: number[] = [];
  for (const a of snap.approaches) obs.push(a.queue / scale.queue);
  for (const a of snap.approaches) obs.push(Math.min(a.max_wait / scale.wait, 5));
  // During amber and all-red: the approach being given green next. Otherwise the green one.
  const hot = snap.in_transition ? snap.next_green : snap.green;
  for (let a = 0; a < ACTIONS.length; a++) obs.push(a === hot ? 1 : 0);
  obs.push(snap.in_transition ? 1 : 0);
  obs.push(snap.in_transition ? 0 : Math.min(snap.time_in_phase / scale.max_green_s, 1));
  return obs;
}

// Raw output scores (one per approach, before the safety layer).
export function policyScores(policy: Policy, obs: number[]): number[] {
  let x = obs;
  for (const layer of policy.layers) x = dense(layer, x);
  return dense(policy.output, x);
}

function dense(layer: Dense, x: number[]): number[] {
  return layer.weight.map((row, i) => {
    let s = layer.bias[i];
    for (let j = 0; j < row.length; j++) s += row[j] * x[j];
    return layer.act(s);
  });
}

/** Softmax over the scores, and the log-probability of each approach. */
export function logProbs(scores: number[]): number[] {
  const m = Math.max(...scores);
  const logZ = m + Math.log(scores.reduce((acc, s) => acc + Math.exp(s - m), 0));
  return scores.map((s) => s - logZ);
}

/** Pick an approach at random from the policy's distribution. Returns it with its log-probability. */
export function sampleAction(policy: Policy, obs: number[], random: () => number = Math.random): { action: number; logp: number } {
  const logp = logProbs(policyScores(policy, obs));
  const u = random();
  let acc = 0;
  for (let a = 0; a < logp.length; a++) {
    acc += Math.exp(logp[a]);
    if (u < acc) return { action: a, logp: logp[a] };
  }
  const last = logp.length - 1;
  return { action: last, logp: logp[last] };
}

/** The approach with the highest score (first on a tie, as NumPy's argmax). */
export function greedyAction(policy: Policy, obs: number[]): number {
  const scores = policyScores(policy, obs);
  let best = 0;
  for (let i = 1; i < scores.length; i++) if (scores[i] > scores[best]) best = i;
  return best;
}
