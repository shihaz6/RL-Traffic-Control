// The junction simulator, run by the Rust engine (traffic_core) through WebAssembly.
// The engine works in metres and seconds. The drawing works in the units below, so
// positions from the engine are scaled by ARM / approach length.
import init, { Sim as EngineSim, config_json } from '../../bindings/wasm/pkg/traffic_wasm.js';
import { learner } from './learner';
import { observationFrom, sampleAction, type ObsSource, type Policy } from './policy';

// Live learning (docs/live_training.md): one decision every 5 simulated seconds, and an
// episode is one simulated hour (720 decisions), as in rl/traffic_env.py.
const DECISION_STEPS = 50;
const EPISODE_STEPS = 36000;
const REWARD_SCALE = 0.01; // [traffic_env] queue_second_reward_scale in rl/settings.toml

export const ARM = 330, STOP = 90, HALF = 56, LANE = 28;
export const ROT = [Math.PI, 1.5 * Math.PI, 0, Math.PI / 2]; // N,E,S,W: rotation of the local "south arm" frame
export type VType = 'moto' | 'tuk' | 'car' | 'van' | 'bus' | 'goods';
export type Ctl = 'fixed' | 'mp' | 'rl';
export type ScenKey = 'light' | 'normal' | 'peak' | 'uneven';

export const VT: Record<VType, { label: string; len: number; wid: number; vmax: number; acc: number; color: string; share: number }> = {
  moto: { label: 'Motorcycle', len: 16, wid: 7, vmax: 100, acc: 38, color: '#F8FAFC', share: 0.28 },
  tuk: { label: 'Three-wheeler', len: 21, wid: 12, vmax: 78, acc: 26, color: '#2DD4BF', share: 0.17 },
  car: { label: 'Car', len: 34, wid: 15, vmax: 90, acc: 24, color: '#7C98E8', share: 0.34 },
  van: { label: 'Van', len: 40, wid: 17, vmax: 84, acc: 20, color: '#C9B8F5', share: 0.08 },
  bus: { label: 'Bus', len: 88, wid: 20, vmax: 70, acc: 12, color: '#D08A4E', share: 0.06 },
  goods: { label: 'Goods vehicle', len: 60, wid: 20, vmax: 66, acc: 12, color: '#8B95A8', share: 0.07 },
};
export const VKEYS = Object.keys(VT) as VType[];

export const SCEN: Record<ScenKey, { label: string; total: number; w: number[]; note: string }> = {
  light: { label: 'Light', total: 600, w: [1, 1, 1, 1], note: '600/h' },
  normal: { label: 'Normal', total: 1200, w: [1, 1, 1, 1], note: '1,200/h' },
  peak: { label: 'Peak', total: 2600, w: [1, 1, 1, 1], note: '2,600/h' },
  uneven: { label: 'Uneven', total: 1150, w: [1, 3, 1, 1], note: '1,150/h, East busy' },
};
export const CTL_LABEL: Record<Ctl, string> = { fixed: 'Fixed timer', mp: 'Max-Pressure', rl: 'RL (AI)' };

// ---- Engine settings (config/default.toml and core/src/experiment.rs)
const DT = 0.1;                 // seconds per engine step
const FIXED_GREEN_S = 30;       // FIXED_GREEN_S
const YELLOW_S = 3;             // signal.yellow_s
const ALL_RED_S = 2;            // signal.all_red_s
const MAX_GREEN_S = 60;         // signal.max_green_s
const ENGINE_CTL: Record<Ctl, string> = { fixed: 'fixed', mp: 'max_pressure', rl: 'rl' };
const TURN: Record<string, number> = { left: 0, straight: 1, right: 2 }; // indexes into PATHS
const DEPART_LIMIT = ARM + 400; // drawing units past the stop line before a departed vehicle is dropped

// ---- Paths (local frame of a southern approach; vehicles drive "up" the screen, left-hand traffic)
interface Path { lx: number; turn: number; jLen: number; end: [number, number]; dir: [number, number]; ctl: [number, number]; total: number }
const PATHS: Path[][] = [0, 1].map((lane) => [0, 1, 2].map((turn) => {
  const lx = lane === 0 ? -42 : -14;
  let end: [number, number], dir: [number, number], ctl: [number, number], jLen: number;
  if (turn === 1) { end = [lx, -STOP]; dir = [0, -1]; ctl = [lx, 0]; jLen = 2 * STOP; }
  else {
    const ey = turn === 0 ? 42 : -14;
    end = [turn === 0 ? -130 : 130, ey]; dir = [turn === 0 ? -1 : 1, 0]; ctl = [lx, ey];
    let L = 0, px = lx, py = STOP;
    for (let i = 1; i <= 24; i++) { const t = i / 24, u = 1 - t; const x = u * u * lx + 2 * u * t * ctl[0] + t * t * end[0]; const y = u * u * STOP + 2 * u * t * ctl[1] + t * t * end[1]; L += Math.hypot(x - px, y - py); px = x; py = y; }
    jLen = L;
  }
  return { lx, turn, jLen, end, dir, ctl, total: ARM + jLen + 230 };
}));

export interface Veh { id: number; ap: number; lane: number; turn: number; type: VType; len: number; vmax: number; acc: number; d: number; v: number; wait: number; delay: number; crossed: boolean }
export type SigState = 'green' | 'amber' | 'red';
export interface Sample { t: number; delay: number; waiting: number; q: number[]; maxQ: number; served: number }

/** Pose of the vehicle's rear-centre-offset point at path distance d, in world coords. */
export function pose(ap: number, lane: number, turn: number, d: number) {
  const p = PATHS[lane][turn];
  let x: number, y: number, a: number;
  if (d <= ARM) { x = p.lx; y = STOP + ARM - d; a = -Math.PI / 2; }
  else {
    const j = d - ARM;
    if (j <= p.jLen) {
      if (turn === 1) { x = p.lx; y = STOP - j; a = -Math.PI / 2; }
      else {
        const t = j / p.jLen, u = 1 - t;
        x = u * u * p.lx + 2 * u * t * p.ctl[0] + t * t * p.end[0];
        y = u * u * STOP + 2 * u * t * p.ctl[1] + t * t * p.end[1];
        const dx = 2 * u * (p.ctl[0] - p.lx) + 2 * t * (p.end[0] - p.ctl[0]);
        const dy = 2 * u * (p.ctl[1] - STOP) + 2 * t * (p.end[1] - p.ctl[1]);
        a = Math.atan2(dy, dx);
      }
    } else { const r = j - p.jLen; x = p.end[0] + p.dir[0] * r; y = p.end[1] + p.dir[1] * r; a = Math.atan2(p.dir[1], p.dir[0]); }
  }
  const th = ROT[ap], c = Math.cos(th), s = Math.sin(th);
  return { x: x * c - y * s, y: x * s + y * c, a: a + th };
}

// ---- Engine snapshot (bindings/wasm/src/lib.rs, snapshot_json)
interface EngineVehicle { id: number; approach: number; lane: number; x: number; y: number; v: number; kind: string; length: number; width: number; movement: string; wait: number }
interface EngineApproach { queue: number; waiting: number; outside: number; max_wait: number; total_wait: number; since_green: number }
interface EngineSnapshot {
  time: number; green: number; next_green: number; in_transition: boolean; phase: 'green' | 'yellow' | 'all_red'; time_in_phase: number;
  approaches: EngineApproach[]; vehicles: EngineVehicle[];
  stats: { waiting: number; arrivals: number; served: number; avg_delay: number; avg_travel: number };
}

function vtypeOf(kind: string): VType {
  if (kind === 'motorcycle') return 'moto';
  if (kind === 'three_wheeler') return 'tuk';
  if (kind === 'car') return 'car';
  if (kind === 'van') return 'van';
  if (kind.includes('bus')) return 'bus';
  return 'goods';
}

// Loads the WebAssembly engine. Await this before creating any Sim.
let approachLengthM = 100;
export const engineReady: Promise<void> = init().then(() => {
  approachLengthM = JSON.parse(config_json()).approach_length_m;
});

export class Sim {
  cfg: { ctl: Ctl; scenario: ScenKey; demand: number; seed: number };
  t = 0; rev = 0; arrivals = 0; served = 0; worst = 0;
  lanes: Veh[][][] = [0, 1, 2, 3].map(() => [[], []]);
  sig: { ap: number; st: 'G' | 'Y' | 'R'; t: number } = { ap: 0, st: 'G', t: 0 };
  q = [0, 0, 0, 0]; soon = [0, 0, 0, 0]; head = [0, 0, 0, 0];
  hist: Sample[] = [];
  private eng: EngineSim;
  private acc = 0;
  private lastSample = 0;
  private k: number;
  private seen = new Map<number, Veh>();     // vehicles the engine reported on the last refresh
  private departed = new Map<number, Veh>(); // left the junction box; the outbound road is not simulated, so they keep moving on screen
  private last: { waiting: number; avgDelay: number } = { waiting: 0, avgDelay: 0 };
  // Live learning state (RL panel only).
  private steps = 0;                 // engine steps since the episode started
  private episode = 0;               // completed episodes; the seed changes with it
  private pending: { obs: number[]; action: number; logp: number; queue: number } | null = null;
  private lastAction: number | null = null;

  constructor(cfg: { ctl: Ctl; scenario: ScenKey; demand: number; seed: number }) {
    this.cfg = { ...cfg };
    this.k = ARM / approachLengthM;
    this.eng = new EngineSim(cfg.seed, ENGINE_CTL[cfg.ctl], cfg.scenario, cfg.demand);
    this.refresh();
  }

  /** Demand as a fraction of the scenario's rate (1 = 100%). */
  setDemand(demand: number) {
    this.cfg.demand = demand;
    this.eng.set_demand(this.cfg.scenario, demand);
    this.refresh();
  }

  stateOf(ap: number): SigState { return ap === this.sig.ap ? (this.sig.st === 'G' ? 'green' : this.sig.st === 'Y' ? 'amber' : 'red') : 'red'; }
  /** seconds shown on the signal: remaining for fixed timer / amber, elapsed for adaptive green */
  secs() {
    if (this.sig.st === 'Y') return { n: Math.max(0, YELLOW_S - this.sig.t), kind: 'left' as const };
    if (this.sig.st === 'R') return { n: Math.max(0, ALL_RED_S - this.sig.t), kind: 'left' as const };
    if (this.cfg.ctl === 'fixed') return { n: Math.max(0, FIXED_GREEN_S - this.sig.t), kind: 'left' as const };
    return { n: this.sig.t, kind: 'elapsed' as const };
  }
  phaseMax() { return this.sig.st === 'Y' ? YELLOW_S : this.sig.st === 'R' ? ALL_RED_S : this.cfg.ctl === 'fixed' ? FIXED_GREEN_S : MAX_GREEN_S; }

  /** Advance by dt simulated seconds (the engine runs in 0.1 s steps). */
  step(dt: number) {
    this.acc += Math.min(dt, 3);
    const n = Math.floor(this.acc / DT + 1e-9);
    if (n <= 0) return;
    this.acc -= n * DT;
    if (this.cfg.ctl === 'rl') this.stepRl(n);
    else { this.eng.step(n); this.steps += n; }
    this.refresh();
    this.rev++;
  }

  /** The learned policy's decisions, and the experience it sends to the learner. */
  private stepRl(n: number) {
    let left = n;
    while (left > 0) {
      const policy = learner.currentPolicy();
      if (this.steps % DECISION_STEPS === 0) this.decide(policy);
      const m = Math.min(left, DECISION_STEPS - (this.steps % DECISION_STEPS));
      for (let i = 0; i < m; i++) {
        this.eng.step(1);
        this.steps++;
        // The reward counts the true waiting vehicles at every step, as the Python environment does.
        if (this.pending) this.pending.queue += this.eng.true_waiting() * DT;
      }
      left -= m;
      if (this.steps >= EPISODE_STEPS) this.endEpisode(policy);
    }
  }

  /** Close the previous decision (its reward is known now) and choose the next approach. */
  private decide(policy: Policy | null) {
    if (!policy) { this.pending = null; return; } // no policy yet: the engine holds its phase
    const snap: ObsSource = JSON.parse(this.eng.snapshot());
    const obs = observationFrom(snap, policy.obs_scale);
    if (this.pending) this.close(this.pending, obs, false);
    const { action, logp } = sampleAction(policy, obs);
    this.eng.request_green(action);
    this.pending = { obs, action, logp, queue: 0 };
    this.lastAction = action;
  }

  private close(p: { obs: number[]; action: number; logp: number; queue: number }, nextObs: number[], done: boolean) {
    learner.record({
      obs: p.obs, next_obs: nextObs, action: p.action, logp: p.logp,
      reward: -p.queue * REWARD_SCALE, done,
    });
  }

  /** The last decision of an hour is terminal; then a new episode starts with a new seed. */
  private endEpisode(policy: Policy | null) {
    if (this.pending && policy) {
      const snap: ObsSource = JSON.parse(this.eng.snapshot());
      this.close(this.pending, observationFrom(snap, policy.obs_scale), true);
    }
    this.pending = null;
    this.episode += 1;
    this.steps = 0;
    this.t = 0;
    this.hist = [];
    this.lastSample = 0;
    this.seen.clear();
    this.departed.clear();
    this.eng.reset(this.cfg.seed + this.episode);
  }

  /** What the RL panel shows: episode, decisions so far, and the last approach chosen. */
  rlStatus() {
    return { episode: this.episode, decisions: Math.floor(this.steps / DECISION_STEPS), lastAction: this.lastAction };
  }

  overload(ap: number) { return this.q[ap] >= 14; }

  stats() {
    return {
      t: this.t, arrivals: this.arrivals, served: this.served,
      waiting: this.last.waiting, avgDelay: this.last.avgDelay,
      worst: this.worst, green: this.sig.st === 'R' ? -1 : this.sig.ap, q: this.q,
    };
  }

  private refresh() {
    const s: EngineSnapshot = JSON.parse(this.eng.snapshot());
    const dt = s.time - this.t;
    this.t = s.time;
    this.arrivals = s.stats.arrivals;
    this.served = s.stats.served;
    this.sig = { ap: s.green, st: s.phase === 'green' ? 'G' : s.phase === 'yellow' ? 'Y' : 'R', t: s.time_in_phase };
    this.q = s.approaches.map((a) => a.queue);
    this.head = s.approaches.map((a) => a.max_wait);
    this.worst = Math.max(0, ...s.approaches.map((a) => a.max_wait));
    this.last = { waiting: s.stats.waiting, avgDelay: s.stats.avg_delay };

    const stop = approachLengthM;
    const now = new Map<number, Veh>();
    for (const e of s.vehicles) {
      const type = vtypeOf(e.kind);
      now.set(e.id, {
        id: e.id, ap: e.approach, lane: e.lane, turn: TURN[e.movement] ?? 1, type,
        len: VT[type].len, vmax: VT[type].vmax, acc: VT[type].acc,
        d: e.x * this.k, v: e.v * this.k, wait: e.wait, delay: e.wait, crossed: e.x > stop,
      });
    }
    for (const [id, v] of this.seen) if (!now.has(id) && v.crossed) this.departed.set(id, v);
    for (const [id, v] of this.departed) {
      v.d += v.v * dt;
      if (v.d > DEPART_LIMIT) this.departed.delete(id);
    }

    this.lanes = [0, 1, 2, 3].map(() => [[], []]);
    for (const v of now.values()) this.lanes[v.ap][v.lane].push(v);
    for (const v of this.departed.values()) this.lanes[v.ap][v.lane].push(v);
    this.seen = now;

    if (this.t - this.lastSample >= 5) {
      this.lastSample = this.t;
      this.hist.push({ t: this.t, delay: this.last.avgDelay, waiting: this.last.waiting, q: [...this.q], maxQ: Math.max(...this.q), served: this.served });
    }
  }
}

export const fmtTime = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
