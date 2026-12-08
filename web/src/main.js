// Page logic: builds the simulations, runs the frame loop, handles the controls.
//
// The simulator is the Rust core compiled to WebAssembly (bindings/wasm). Each
// frame, the page advances every simulation, reads a JSON snapshot, draws it,
// and updates the stats and charts.

import init, { Sim, config_json } from '../../bindings/wasm/pkg/traffic_wasm.js';
import { drawJunction } from './render.js';
import { drawChart } from './charts.js';
import { chooseApproach, observationFrom, parsePolicy } from './policy.js';

const APPROACH_NAMES = ['North', 'East', 'South', 'West'];
const APPROACH_COLORS = ['#56ccf2', '#6fcf97', '#f2c94c', '#eb5757'];
const PANEL_COLORS = ['#56ccf2', '#f2994a'];
const STEPS_PER_SIM_SECOND = 10; // dt = 0.1 s
const MAX_STEPS_PER_FRAME = 500; // keeps a slow frame from freezing the page
const HISTORY_LIMIT = 4000; // samples kept per panel (one per simulated second)
const RL_ID = 'rl'; // the learned policy's controller name (bindings/wasm RL_ID)
const DECISION_STEPS = 50; // one decision every 5 s (traffic_py.DECISION_S), in 0.1 s steps
const POLICY_URL = 'policy.json';
const POLICY_POLL_MS = 15000; // training rewrites policy.json; pick up a newer one

const $ = (id) => document.getElementById(id);

let cfg;
let geo;
let panels = [];
let paused = false;
let speed = 1;
let owed = 0; // fractional simulation steps not yet taken
let lastFrame = performance.now();
let frameCount = 0;
let policy = null; // the checked policy, or null
let policyText = null; // the text last read, so an unchanged file is not parsed again
const rlOptions = [];

async function main() {
  await init();
  cfg = JSON.parse(config_json());
  geo = { approach_length_m: cfg.approach_length_m, lane_width_m: cfg.lane_width_m, signal: cfg.signal };
  populateControls();
  bindControls();
  buildPanels();
  await refreshPolicy();
  setInterval(refreshPolicy, POLICY_POLL_MS);
  requestAnimationFrame(frame);
}

// ----- setup -------------------------------------------------------------------

function populateControls() {
  for (const s of cfg.scenarios) {
    $('scenario').append(new Option(`${s.name} (${Math.round(sum(s.rates))} veh/h)`, s.name));
  }
  $('scenario').value = 'normal';
  for (const select of [$('ctrlA'), $('ctrlB')]) {
    for (const c of cfg.controllers) select.append(new Option(c.name, c.id));
    // Enabled only while a valid policy.json is loaded (see refreshPolicy).
    const rl = new Option('RL policy', RL_ID);
    rl.disabled = true;
    select.append(rl);
    rlOptions.push(rl);
  }
  $('ctrlA').value = 'fixed';
  $('ctrlB').value = 'max_pressure';
}

function bindControls() {
  $('rate').addEventListener('input', () => {
    $('rateOut').textContent = `${$('rate').value}%`;
    applyDemand();
  });
  $('scenario').addEventListener('change', applyDemand);
  $('ctrlA').addEventListener('change', () => applyController(0));
  $('ctrlB').addEventListener('change', () => applyController(1));
  $('compare').addEventListener('change', () => {
    $('ctrlBWrap').hidden = !$('compare').checked;
    buildPanels();
  });
  $('reset').addEventListener('click', resetAll);
  $('pause').addEventListener('click', () => {
    paused = !paused;
    $('pause').textContent = paused ? 'Resume' : 'Pause';
  });
  for (const button of document.querySelectorAll('[data-speed]')) {
    button.addEventListener('click', () => {
      speed = Number(button.dataset.speed);
      for (const b of document.querySelectorAll('[data-speed]')) b.classList.toggle('on', b === button);
    });
  }
  for (const button of document.querySelectorAll('[data-zoom]')) {
    button.addEventListener('click', () => {
      const index = Number(button.dataset.panel);
      if (button.dataset.zoom === 'fit') resetView(index);
      else zoomPanel(index, button.dataset.zoom === 'in' ? 1.25 : 1 / 1.25, null);
    });
  }
  bindPanelView(0);
  bindPanelView(1);
}

// ----- zoom and pan ------------------------------------------------------------

const ZOOM_MIN = 0.5; // the whole approach fits
const ZOOM_MAX = 8;

// Scroll to zoom about the cursor, drag to pan. Listeners live on the canvas
// elements, which are reused when the panels are rebuilt, so bind them once.
function bindPanelView(index) {
  const canvas = $(index === 0 ? 'cvA' : 'cvB');
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoomPanel(index, e.deltaY < 0 ? 1.15 : 1 / 1.15, e);
    },
    { passive: false },
  );
  let drag = null;
  canvas.addEventListener('pointerdown', (e) => {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = panels[index];
    if (!drag || !p || drag.id !== e.pointerId) return;
    const ratio = canvasRatio(canvas);
    p.view.panX += (e.clientX - drag.x) * ratio;
    p.view.panY += (e.clientY - drag.y) * ratio;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (p) clampPan(p);
  });
  const endDrag = (e) => {
    if (drag && drag.id === e.pointerId) {
      drag = null;
      canvas.classList.remove('dragging');
    }
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);
}

// Canvas pixels per CSS pixel on screen.
function canvasRatio(canvas) {
  return canvas.width / canvas.getBoundingClientRect().width;
}

// Multiply the zoom by `factor`. With a mouse event, the point under the
// cursor stays under the cursor; otherwise the centre stays put.
function zoomPanel(index, factor, event) {
  const p = panels[index];
  if (!p) return;
  const v = p.view;
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
  const k = next / v.zoom;
  if (event) {
    const rect = p.canvas.getBoundingClientRect();
    const ratio = canvasRatio(p.canvas);
    const mx = (event.clientX - rect.left) * ratio - p.canvas.width / 2;
    const my = (event.clientY - rect.top) * ratio - p.canvas.height / 2;
    v.panX = mx - (mx - v.panX) * k;
    v.panY = my - (my - v.panY) * k;
  } else {
    v.panX *= k;
    v.panY *= k;
  }
  v.zoom = next;
  clampPan(p);
}

function resetView(index) {
  const p = panels[index];
  if (p) p.view = { zoom: 1, panX: 0, panY: 0 };
}

// Keep the junction centre on the canvas.
function clampPan(p) {
  const limitX = p.canvas.width / 2;
  const limitY = p.canvas.height / 2;
  p.view.panX = Math.max(-limitX, Math.min(limitX, p.view.panX));
  p.view.panY = Math.max(-limitY, Math.min(limitY, p.view.panY));
}

// Keep the drawing buffer the same size as the canvas on screen, so the
// junction is fitted to the panel at any window size and stays sharp.
function fitCanvasToPanel(p) {
  const size = Math.round(p.canvas.clientWidth * (window.devicePixelRatio || 1));
  if (size > 0 && p.canvas.width !== size) {
    // Pan is stored in canvas pixels, so scale it with the canvas: the junction
    // keeps its place on screen, and Fit still centres it.
    const k = size / p.canvas.width;
    p.view.panX *= k;
    p.view.panY *= k;
    p.canvas.width = size;
    p.canvas.height = size;
  }
}

// Create one simulation per panel from the current controls.
function buildPanels() {
  const seed = seedValue();
  if (seed === null) return showSeedError();
  const previous = panels;
  const compare = $('compare').checked;
  const scenario = $('scenario').value;
  const scale = rateScale();
  const ids = compare ? [$('ctrlA').value, $('ctrlB').value] : [$('ctrlA').value];

  panels = ids.map((controller, i) => ({
    index: i,
    controller,
    sim: new Sim(seed, controller, scenario, scale),
    simSteps: 0, // steps taken by this simulation, for the decision timing
    lastChoice: null, // the learned policy's last choice, for the panel
    color: PANEL_COLORS[i],
    canvas: $(i === 0 ? 'cvA' : 'cvB'),
    statsEl: $(i === 0 ? 'statsA' : 'statsB'),
    titleEl: $(i === 0 ? 'titleA' : 'titleB'),
    snap: null,
    departed: new Map(),
    hist: [],
    nextSample: 0,
    view: { zoom: 1, panX: 0, panY: 0 },
  }));
  for (const p of panels) p.ctx = p.canvas.getContext('2d');
  // Free the old simulations only once the new ones exist, so a failure above
  // never leaves the page holding freed simulations.
  for (const p of previous) p.sim.free();
  $('panelB').hidden = !compare;
  for (const p of panels) {
    p.titleEl.textContent = controllerName(p.controller);
  }
  $('banner').textContent = '';
  owed = 0;
}

function applyDemand() {
  const scenario = $('scenario').value;
  const scale = rateScale();
  for (const p of panels) {
    p.sim.set_demand(scenario, scale);
    p.departed.clear();
    p.hist = [];
    p.nextSample = p.snap ? p.snap.time : 0;
  }
}

function applyController(index) {
  const p = panels[index];
  if (!p) return;
  const id = index === 0 ? $('ctrlA').value : $('ctrlB').value;
  p.controller = id;
  p.sim.set_controller(id);
  p.departed.clear();
  p.titleEl.textContent = controllerName(id);
  p.hist = [];
  p.nextSample = p.snap ? p.snap.time : 0;
}

function resetAll() {
  const seed = seedValue();
  if (seed === null) return showSeedError();
  for (const p of panels) {
    p.sim.reset(seed);
    p.hist = [];
    p.nextSample = 0;
    p.snap = null;
    p.simSteps = 0;
    p.lastChoice = null;
    p.departed.clear();
  }
  owed = 0;
}

// ----- frame loop --------------------------------------------------------------

// The simulator removes a vehicle once it has left the junction box, but the
// outbound road is not simulated. So a vehicle that leaves is kept on screen
// for a while, moving on at the speed it left with, and then dropped.
const DEPARTED_LENGTH_M = 60;

function trackDeparted(p, prev) {
  const stop = geo.approach_length_m;
  const dt = prev ? Math.max(0, p.snap.time - prev.time) : 0;
  for (const [id, d] of p.departed) {
    d.v.x += d.v.v * dt;
    if (d.v.x - stop > DEPARTED_LENGTH_M) p.departed.delete(id);
  }
  if (!prev) return;
  const present = new Set(p.snap.vehicles.map((v) => v.id));
  for (const v of prev.vehicles) {
    if (!present.has(v.id) && v.x > stop && !p.departed.has(v.id)) {
      p.departed.set(v.id, { v: { ...v, wait: 0 } });
    }
  }
}

function withDeparted(p) {
  if (p.departed.size === 0) return p.snap;
  const ghosts = [...p.departed.values()].map((d) => d.v);
  return { ...p.snap, vehicles: p.snap.vehicles.concat(ghosts) };
}

// Advance one simulation by `steps` steps (0.1 s each). With the learned policy in
// control, it chooses at every 5 s decision, on the same boundaries the Python
// environment uses (every 50 steps from the start of the simulation).
function advance(p, steps) {
  if (p.controller !== RL_ID) {
    p.sim.step(steps);
    p.simSteps += steps;
    return;
  }
  let left = steps;
  while (left > 0) {
    if (p.simSteps % DECISION_STEPS === 0) decide(p);
    const n = Math.min(left, DECISION_STEPS - (p.simSteps % DECISION_STEPS));
    p.sim.step(n);
    p.simSteps += n;
    left -= n;
  }
}

function decide(p) {
  if (!policy) {
    // The policy was removed or became invalid: fall back to the fixed timer.
    (p.index === 0 ? $('ctrlA') : $('ctrlB')).value = 'fixed';
    applyController(p.index);
    return;
  }
  const snap = JSON.parse(p.sim.snapshot());
  const approach = chooseApproach(policy, observationFrom(snap, policy.obs_scale));
  p.sim.request_green(approach);
  p.lastChoice = { approach, time: snap.time };
}

// Load policy.json and keep it up to date. Training rewrites this file while the
// page is open, so a newer policy is picked up at the next decision.
async function refreshPolicy() {
  let text;
  try {
    const res = await fetch(POLICY_URL, { cache: 'no-store' });
    if (res.status === 404) {
      policyText = null; // a file that comes back later is read again, even if unchanged
      return setPolicy(null, 'No trained policy yet. RL is disabled.');
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    text = await res.text();
  } catch (err) {
    // A failed read keeps the policy we already have.
    if (!policy) setPolicy(null, `Could not read the policy file (${err.message}). RL is disabled.`);
    return;
  }
  if (text === policyText) return;
  policyText = text;
  if (text.trimStart().startsWith('<')) {
    // The dev server answers unknown paths with its HTML page.
    return setPolicy(null, 'No trained policy yet. RL is disabled.');
  }
  try {
    setPolicy(parsePolicy(text), null);
  } catch (err) {
    setPolicy(null, `RL policy invalid, RL disabled (${err.message}).`);
  }
}

function setPolicy(next, problem) {
  policy = next;
  for (const option of rlOptions) option.disabled = !policy;
  $('policyStatus').textContent = policy
    ? `RL policy loaded (v${policy.version}, ${policy.layers[0].weight.length}-unit layer)`
    : problem;
}

function frame(now) {
  const elapsed = Math.min(0.1, (now - lastFrame) / 1000); // seconds, capped
  lastFrame = now;

  let steps = 0;
  if (!paused) {
    owed += speed * STEPS_PER_SIM_SECOND * elapsed;
    steps = Math.min(Math.floor(owed), MAX_STEPS_PER_FRAME);
    owed -= Math.floor(owed);
  }

  for (const p of panels) {
    if (steps > 0) advance(p, steps);
    const prev = p.snap;
    p.snap = JSON.parse(p.sim.snapshot());
    trackDeparted(p, prev);
    sample(p);
    fitCanvasToPanel(p);
    drawJunction(p.ctx, withDeparted(p), geo, p.view);
    showHeader(p);
    showStats(p);
  }
  if (panels.length === 2) showComparison();

  if (frameCount++ % 6 === 0) updateCharts();
  requestAnimationFrame(frame);
}

// Record one sample per simulated second, for the charts.
function sample(p) {
  const s = p.snap;
  while (s.time + 1e-9 >= p.nextSample) {
    const queues = s.approaches.map((a) => a.queue);
    const waiting = s.stats.waiting; // all waiting vehicles, as defined in docs/interfaces.md
    p.hist.push({
      t: p.nextSample,
      delay: s.stats.avg_delay,
      served: s.stats.served,
      queues,
      total: waiting,
    });
    p.nextSample += 1;
  }
  if (p.hist.length > HISTORY_LIMIT) p.hist.splice(0, p.hist.length - HISTORY_LIMIT);
}

// The panel header: the controller name and the key live numbers.
function showHeader(p) {
  const s = p.snap;
  const worst = Math.max(...s.approaches.map((a) => a.max_wait));
  p.titleEl.innerHTML =
    `<span class="name">${controllerName(p.controller)}</span>` +
    `<span class="kpis">` +
    `<span>Avg delay <b>${s.stats.avg_delay.toFixed(1)} s</b></span>` +
    `<span>Waiting <b>${s.stats.waiting}</b></span>` +
    `<span>Worst wait <b>${worst.toFixed(0)} s</b></span>` +
    `</span>`;
}

function showStats(p) {
  const s = p.snap;
  const outside = s.approaches.reduce((sum, a) => sum + a.outside, 0);
  p.statsEl.innerHTML = [
    `Time ${s.time.toFixed(0)} s · green ${APPROACH_NAMES[s.green]} (${phaseText(s.phase)}, ${s.time_in_phase.toFixed(1)} s)`,
    `Arrived ${s.stats.arrivals} · served ${s.stats.served}` +
      (outside ? ` · ${outside} waiting outside the junction` : ''),
  ].concat(
    p.controller === RL_ID && p.lastChoice
      ? [`Policy chose ${APPROACH_NAMES[p.lastChoice.approach]} at ${p.lastChoice.time.toFixed(0)} s`]
      : [],
  ).join('<br>');
}

// The compare banner: how much less average delay the better controller has.
function showComparison() {
  const [a, b] = panels.map((p) => p.snap.stats.avg_delay);
  if (panels[0].snap.stats.served === 0 || panels[1].snap.stats.served === 0) {
    $('banner').textContent = 'Comparing average delay… (waiting for the first vehicles to leave)';
    return;
  }
  const diff = Math.abs(b - a);
  const pct = (diff / Math.max(a, b)) * 100;
  const summary =
    `<span class="small">Average delay: ${controllerName(panels[0].controller)} ${a.toFixed(1)} s · ` +
    `${controllerName(panels[1].controller)} ${b.toFixed(1)} s</span>`;
  if (diff < 0.05) {
    $('banner').innerHTML = `<span class="big">Same average delay so far</span>${summary}`;
    return;
  }
  const better = b < a ? panels[1] : panels[0];
  $('banner').innerHTML =
    `<span class="big">${controllerName(better.controller)}: ${diff.toFixed(1)} s less delay (${pct.toFixed(0)}%)</span>` +
    summary;
}

function updateCharts() {
  const at = panels.map((p) => p.hist);
  drawChart($('chDelay'), {
    title: 'Average delay (s)',
    minTop: 10,
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.delay]) })),
  });
  drawChart($('chQueue'), {
    title: 'Vehicles waiting (incl. slow and outside)',
    integers: true,
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.total]) })),
  });
  const first = panels[0];
  drawChart($('chApproach'), {
    title: `Queue per approach (${controllerName(first.controller)})`,
    integers: true,
    series: APPROACH_NAMES.map((name, a) => ({ label: name, color: APPROACH_COLORS[a], points: first.hist.map((h) => [h.t, h.queues[a]]) })),
  });
  drawChart($('chServed'), {
    title: 'Vehicles served (cumulative)',
    integers: true,
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.served]) })),
  });
}

// ----- small helpers -----------------------------------------------------------

// A whole number from 0 to 4294967295, or null if the box holds anything else.
function seedValue() {
  const raw = $('seed').value.trim();
  const n = Number(raw);
  if (raw === '' || !Number.isInteger(n) || n < 0 || n > 4294967295) return null;
  return n;
}

function showSeedError() {
  $('banner').textContent = 'Seed must be a whole number from 0 to 4294967295. The simulation was not changed.';
}

function rateScale() {
  return Number($('rate').value) / 100;
}

function controllerName(id) {
  if (id === RL_ID) return 'RL policy';
  return cfg.controllers.find((c) => c.id === id)?.name ?? id;
}

function phaseText(phase) {
  return phase === 'all_red' ? 'all red' : phase;
}

function sum(values) {
  return values.reduce((a, b) => a + b, 0);
}

main().catch((err) => {
  document.body.insertAdjacentHTML('afterbegin', `<p style="color:#ef476f">Failed to start: ${err}</p>`);
  console.error(err);
});
