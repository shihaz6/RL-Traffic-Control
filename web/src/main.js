// Page logic: builds the simulations, runs the frame loop, handles the controls.
//
// The simulator is the Rust core compiled to WebAssembly (bindings/wasm). Each
// frame, the page advances every simulation, reads a JSON snapshot, draws it,
// and updates the stats and charts.

import init, { Sim, config_json } from '../../bindings/wasm/pkg/traffic_wasm.js';
import { drawJunction } from './render.js';
import { drawChart } from './charts.js';
import { loadPolicy, buildObservation, selectAction } from './policy.js';

const APPROACH_NAMES = ['North', 'East', 'South', 'West'];
const APPROACH_COLORS = ['#56ccf2', '#6fcf97', '#f2c94c', '#eb5757'];
const PANEL_COLORS = ['#56ccf2', '#f2994a'];
const STEPS_PER_SIM_SECOND = 10; // dt = 0.1 s
const MAX_STEPS_PER_FRAME = 500; // keeps a slow frame from freezing the page
const HISTORY_LIMIT = 4000; // samples kept per panel (one per simulated second)

const $ = (id) => document.getElementById(id);

let cfg;
let geo;
let rlPolicy = null;
let panels = [];
let paused = false;
let speed = 1;
let owed = 0; // fractional simulation steps not yet taken
let lastFrame = performance.now();
let frameCount = 0;

async function main() {
  await init();
  cfg = JSON.parse(config_json());
  geo = { approach_length_m: cfg.approach_length_m, lane_width_m: cfg.lane_width_m };
  rlPolicy = await loadPolicy().catch(() => null);
  populateControls();
  bindControls();
  buildPanels();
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
    const label = rlPolicy ? `RL policy (${rlPolicy.version})` : 'RL policy (no policy.json)';
    const rl = new Option(label, 'rl');
    rl.disabled = !rlPolicy;
    select.append(rl);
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
}

// Create one simulation per panel from the current controls.
function buildPanels() {
  for (const p of panels) p.sim.free();
  const compare = $('compare').checked;
  const seed = seedValue();
  const scenario = $('scenario').value;
  const scale = rateScale();
  const ids = compare ? [$('ctrlA').value, $('ctrlB').value] : [$('ctrlA').value];

  panels = ids.map((controller, i) => ({
    index: i,
    controller,
    // Temporary WASM fallback until Workstream 1 exposes an RL phase hook.
    sim: new Sim(seed, controller === 'rl' ? 'max_pressure' : controller, scenario, scale),
    color: PANEL_COLORS[i],
    canvas: $(i === 0 ? 'cvA' : 'cvB'),
    statsEl: $(i === 0 ? 'statsA' : 'statsB'),
    titleEl: $(i === 0 ? 'titleA' : 'titleB'),
    snap: null,
    hist: [],
    nextSample: 0,
  }));
  for (const p of panels) p.ctx = p.canvas.getContext('2d');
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
    p.hist = [];
    p.nextSample = p.snap ? p.snap.time : 0;
  }
}

function applyController(index) {
  const p = panels[index];
  if (!p) return;
  const id = index === 0 ? $('ctrlA').value : $('ctrlB').value;
  p.controller = id;
  p.sim.set_controller(id === 'rl' ? 'max_pressure' : id);
  p.titleEl.textContent = controllerName(id);
  p.hist = [];
  p.nextSample = p.snap ? p.snap.time : 0;
}

function resetAll() {
  const seed = seedValue();
  for (const p of panels) {
    p.sim.reset(seed);
    p.hist = [];
    p.nextSample = 0;
    p.snap = null;
  }
  owed = 0;
}

// ----- frame loop --------------------------------------------------------------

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
    if (steps > 0) p.sim.step(steps);
    p.snap = JSON.parse(p.sim.snapshot());
    if (p.controller === 'rl' && rlPolicy) {
      const interval = rlPolicy.decision_interval_s ?? 5;
      if (p.nextRlDecision === undefined || p.snap.time >= p.nextRlDecision) {
        const obs = buildObservation(rlPolicy, {
          queues: p.snap.queues ?? [0, 0, 0, 0],
          waits: p.snap.waits ?? [0, 0, 0, 0],
          phaseIndex: p.snap.phase ?? 0,
          timeInPhase: p.snap.time_in_phase ?? 0,
        });
        p.rlAction = selectAction(rlPolicy, obs);
        p.nextRlDecision = p.snap.time + interval;
      }
    }
    sample(p);
    drawJunction(p.ctx, p.snap, geo);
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
    p.hist.push({
      t: p.nextSample,
      delay: s.stats.avg_delay,
      served: s.stats.served,
      queues,
      total: queues.reduce((a, b) => a + b, 0),
    });
    p.nextSample += 1;
  }
  if (p.hist.length > HISTORY_LIMIT) p.hist.splice(0, p.hist.length - HISTORY_LIMIT);
}

function showStats(p) {
  const s = p.snap;
  const worst = Math.max(...s.approaches.map((a) => a.max_wait));
  const queue = s.approaches.reduce((sum, a) => sum + a.queue, 0);
  p.statsEl.innerHTML = [
    `Time ${s.time.toFixed(0)} s · green ${APPROACH_NAMES[s.green]} (${phaseText(s.phase)}, ${s.time_in_phase.toFixed(1)} s)`,
    `Arrived ${s.stats.arrivals} · served ${s.stats.served} · waiting now ${queue}`,
    `Average delay <b>${s.stats.avg_delay.toFixed(1)} s</b> · worst wait ${worst.toFixed(0)} s`,
  ].join('<br>');
}

function showComparison() {
  const [a, b] = panels.map((p) => p.snap.stats.avg_delay);
  if (panels[0].snap.stats.served === 0 || panels[1].snap.stats.served === 0) {
    $('banner').textContent = 'Comparing average delay… (waiting for the first vehicles to leave)';
    return;
  }
  const diff = b - a;
  const better = diff < 0 ? panels[1] : panels[0];
  const pct = (Math.abs(diff) / Math.max(a, b)) * 100;
  $('banner').textContent =
    `Average delay: ${controllerName(panels[0].controller)} ${a.toFixed(1)} s · ` +
    `${controllerName(panels[1].controller)} ${b.toFixed(1)} s · ` +
    `${controllerName(better.controller)} is ${pct.toFixed(0)}% lower`;
}

function updateCharts() {
  const at = panels.map((p) => p.hist);
  drawChart($('chDelay'), {
    title: 'Average delay (s)',
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.delay]) })),
  });
  drawChart($('chQueue'), {
    title: 'Vehicles waiting (total)',
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.total]) })),
  });
  const first = panels[0];
  drawChart($('chApproach'), {
    title: `Queue per approach (${controllerName(first.controller)})`,
    series: APPROACH_NAMES.map((name, a) => ({ label: name, color: APPROACH_COLORS[a], points: first.hist.map((h) => [h.t, h.queues[a]]) })),
  });
  drawChart($('chServed'), {
    title: 'Vehicles served (cumulative)',
    series: panels.map((p, i) => ({ label: controllerName(p.controller), color: PANEL_COLORS[i], points: at[i].map((h) => [h.t, h.served]) })),
  });
}

// ----- small helpers -----------------------------------------------------------

function seedValue() {
  return Number($('seed').value) >>> 0;
}

function rateScale() {
  return Number($('rate').value) / 100;
}

function controllerName(id) {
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
