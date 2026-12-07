// Loads a trained (or dummy) policy.json and runs forward-pass inference in JS.

/**
 * Fetch and parse policy.json from the public directory.
 * @param {string} [url='/policy.json']
 */
export async function loadPolicy(url = '/policy.json') {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to load policy from ${url}: ${res.status}`);
  }
  return res.json();
}

/**
 * Build a scaled observation vector from per-approach queues/waits and phase state.
 * Order: [qN, wN, qE, wE, qS, wS, qW, wW, oneHotPhase(4), timeInPhase]
 */
export function buildObservation(policy, { queues, waits, phaseIndex, timeInPhase }) {
  const scale = policy.observation_scale;
  const obs = [];
  for (let i = 0; i < 4; i++) {
    obs.push((queues[i] ?? 0) / scale.queue_length);
    obs.push((waits[i] ?? 0) / scale.waiting_time_s);
  }
  for (let i = 0; i < 4; i++) {
    obs.push(i === phaseIndex ? 1.0 : 0.0);
  }
  obs.push((timeInPhase ?? 0) / scale.time_in_phase_s);
  return obs;
}

/**
 * Run the MLP forward pass and return the chosen approach index (0..3).
 */
export function selectAction(policy, obs) {
  let x = obs;
  for (const layer of policy.layers) {
    const out = new Array(layer.bias.length);
    for (let r = 0; r < layer.weights.length; r++) {
      const row = layer.weights[r];
      let sum = layer.bias[r];
      for (let c = 0; c < row.length; c++) {
        sum += row[c] * x[c];
      }
      out[r] = applyActivation(sum, layer.activation);
    }
    x = out;
  }
  return argmax(x);
}

function applyActivation(v, name) {
  if (name === 'tanh') return Math.tanh(v);
  if (name === 'relu') return v > 0 ? v : 0;
  return v; // 'linear' or unspecified
}

function argmax(arr) {
  let bestIdx = 0;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] > arr[bestIdx]) bestIdx = i;
  }
  return bestIdx;
}
