// The connection to the live learner (rl/live_server.py). The browser sends each decision
// it makes and gets back the newest policy. If the learner is not running, the page keeps
// the last policy it had and keeps the decisions to send when it comes back.

import { parsePolicy, type Policy, type Transition } from './policy';

export const LEARNER_URL: string =
  (import.meta.env.VITE_LEARNER_URL as string | undefined) ?? 'http://127.0.0.1:8765';

const FLUSH_EVERY = 32;      // decisions per POST
const FLUSH_MS = 1000;       // or once a second, whichever comes first
const POLICY_POLL_MS = 10000; // safety net: fetch the policy this often even without a new version
const MAX_OUTBOX = 5000;     // decisions kept while the learner is unreachable

export interface LearnerState {
  online: boolean;
  policy: Policy | null;     // null until a policy has been received
  version: number | null;    // policy version the browser is acting with
  sent: number;              // decisions the learner has accepted
  message: string;
}

type Listener = (s: LearnerState) => void;

export class LearnerClient {
  private state: LearnerState = {
    online: false, policy: null, version: null, sent: 0, message: 'Connecting to the learner…',
  };
  private listeners = new Set<Listener>();
  private outbox: Transition[] = [];
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private flushing = false;

  constructor(private url: string = LEARNER_URL) {
    void this.fetchPolicy();
    setInterval(() => void this.fetchPolicy(), POLICY_POLL_MS);
  }

  get snapshot(): LearnerState { return this.state; }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The policy to act with, or null if none has been received. */
  currentPolicy(): Policy | null { return this.state.policy; }

  /** Queue one decision for the learner. */
  record(t: Transition): void {
    this.outbox.push(t);
    if (this.outbox.length > MAX_OUTBOX) this.outbox.splice(0, this.outbox.length - MAX_OUTBOX);
    if (this.outbox.length >= FLUSH_EVERY) void this.flush();
    else if (!this.flushTimer) this.flushTimer = setTimeout(() => void this.flush(), FLUSH_MS);
  }

  private set(patch: Partial<LearnerState>) {
    this.state = { ...this.state, ...patch };
    for (const l of this.listeners) l(this.state);
  }

  async fetchPolicy(): Promise<void> {
    try {
      const res = await fetch(`${this.url}/policy`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (body.version === this.state.version && this.state.policy) {
        this.set({ online: true });
        return;
      }
      const policy = parsePolicy(JSON.stringify(body.policy));
      this.set({
        online: true, policy, version: body.version,
        message: `Learner online · policy v${body.version}`,
      });
    } catch (err) {
      this.set({ online: false, message: `Learner offline (${(err as Error).message})` });
    }
  }

  private async flush(): Promise<void> {
    if (this.flushTimer) { clearTimeout(this.flushTimer); this.flushTimer = null; }
    if (this.flushing || this.outbox.length === 0) return;
    this.flushing = true;
    const batch = this.outbox.splice(0, this.outbox.length);
    try {
      const res = await fetch(`${this.url}/experience`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transitions: batch }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const reply = await res.json();
      this.set({
        online: true, sent: this.state.sent + batch.length,
        message: `Learner online · policy v${reply.version}${reply.updating ? ' · updating' : ''}`,
      });
      if (this.state.version !== reply.version) await this.fetchPolicy();
    } catch (err) {
      // Put the batch back, in front of anything recorded meanwhile, and try again later.
      this.outbox = [...batch, ...this.outbox].slice(-MAX_OUTBOX);
      this.set({ online: false, message: `Learner offline, keeping ${this.outbox.length} decisions` });
      this.flushTimer = setTimeout(() => void this.flush(), FLUSH_MS * 3);
    } finally {
      this.flushing = false;
    }
  }
}

/** One learner for the whole page. */
export const learner = new LearnerClient();
