import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { CTL_LABEL, Ctl, SCEN, ScenKey, Sim, VKEYS, VT, fmtTime } from './sim';
import { APP_COLORS, APP_FULL, APP_NAMES, C, FIXED_COLOR } from './tokens';
import { Junction } from './Junction';
import { LineChart, Series, nearest } from './Chart';
import { BottomSheet, Button, Chip, ChartCard, ComparisonBanner, ErrorBanner, Field, Icon, LegendItem, Logo, LogoMark, Segmented, Select, Slider, StatCard, TabBar, TextField, Toggle } from './ui';
import { Results } from './Results';
import { Design } from './Design';
import { Frames } from './Frames';
import { learner } from './learner';

const params = new URLSearchParams(window.location.search);
const P = {
  tab: params.get('tab') ?? 'sim', compare: params.get('mode') === 'compare', state: params.get('state') ?? '',
  warm: +(params.get('warm') ?? 0), sheet: params.get('sheet') === '1', frame: params.get('frame') === '1', freeze: params.get('freeze') === '1',
};

export type Policy = 'loaded' | 'missing' | 'invalid';

function PolicyChip({ policy, text }: { policy: Policy; text: string }) {
  if (policy === 'loaded') return <Chip tone="success" icon="check">{text}</Chip>;
  if (policy === 'invalid') return <Chip tone="danger" icon="alert">{text}</Chip>;
  return <Chip tone="muted">{text}</Chip>;
}

const SCEN_OPTS = (Object.keys(SCEN) as ScenKey[]).map((k) => ({ value: k, label: SCEN[k].label, hint: SCEN[k].note }));

export default function App() {
  const [tab, setTab] = useState(P.tab);
  const [compare, setCompare] = useState(P.compare);
  const overloadDemo = P.state === 'overload';
  const [scenario, setScenario] = useState<ScenKey>(overloadDemo ? 'peak' : 'normal');
  const [demand, setDemand] = useState(overloadDemo ? 150 : 100);
  // The learner (rl/live_server.py) supplies the policy. RL is on once one has been received.
  const learnerState = useSyncExternalStore((cb) => learner.subscribe(cb), () => learner.snapshot);
  const policy: Policy = learnerState.policy ? 'loaded' : 'missing';
  const rlOk = learnerState.policy !== null;
  const learnerText = learnerState.policy ? learnerState.message : 'RL learner not running. RL is disabled.';
  const [ctl, setCtl] = useState<Ctl>(overloadDemo || !rlOk ? 'fixed' : 'rl');
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(P.state !== 'paused');
  const [seed, setSeed] = useState(42);
  const [seedText, setSeedText] = useState('42');
  const [resetKey, setResetKey] = useState(0);
  const [loading, setLoading] = useState(!P.warm || P.state === 'loading');
  const [sheet, setSheet] = useState(P.sheet);
  const [hoverT, setHoverT] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const mounted = useRef(false);

  const challenger: Ctl = ctl === 'fixed' ? (rlOk ? 'rl' : 'mp') : ctl;
  const effCtl: Ctl = ctl === 'rl' && !rlOk ? 'fixed' : ctl;

  const sims = useMemo(() => {
    const cfgs: Ctl[] = compare ? ['fixed', challenger] : [effCtl];
    const s = cfgs.map((c) => new Sim({ ctl: c, scenario, demand: demand / 100, seed }));
    if (P.warm && resetKey === 0) s.forEach((x) => { for (let i = 0; i < P.warm * 10; i++) x.step(0.1); });
    return s;
    // demand deliberately excluded: it is applied live below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compare, scenario, seed, effCtl, challenger, resetKey]);
  useEffect(() => { sims.forEach((s) => s.setDemand(demand / 100)); }, [demand, sims]);

  useEffect(() => { if (!loading || P.state === 'loading') return; const t = setTimeout(() => setLoading(false), 1100); return () => clearTimeout(t); }, [loading]);
  useEffect(() => { if (!mounted.current) { mounted.current = true; return; } setLoading(true); }, [compare, scenario, resetKey]);

  // simulation loop
  const live = playing && !loading && !P.freeze;
  const liveRef = useRef({ live, speed, sims });
  liveRef.current = { live, speed, sims };
  useEffect(() => {
    let raf = 0, last = performance.now(), lastUi = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = (now - last) / 1000; last = now;
      const r = liveRef.current;
      if (r.live) r.sims.forEach((s) => s.step(dt * r.speed));
      if (now - lastUi > 200) { lastUi = now; setTick((x) => x + 1); }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.code === 'Space' && !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLButtonElement)) { e.preventDefault(); setPlaying((p) => !p); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, []);

  const reset = () => setResetKey((k) => k + 1);
  const ctlOpts = (compareOnly: boolean) => [
    ...(compareOnly ? [] : [{ value: 'fixed', label: CTL_LABEL.fixed, hint: '30 s cycle' }]),
    { value: 'mp', label: CTL_LABEL.mp, hint: 'adaptive' },
    { value: 'rl', label: CTL_LABEL.rl, hint: 'learned', disabled: !rlOk, disabledReason: 'Start the live learner to enable RL.' },
  ];

  const controls = (layout: 'bar' | 'sheet') => {
    const bar = layout === 'bar';
    const field = bar ? '' : 'w-full';
    return (
      <div className={bar ? 'flex flex-wrap items-end gap-x-6 gap-y-4' : 'flex flex-col gap-5'}>
        <div className={bar ? 'flex items-end gap-4' : 'grid gap-4'}>
          <Select className={bar ? 'w-[212px]' : field} label="Scenario" options={SCEN_OPTS} value={scenario} onChange={(v) => setScenario(v as ScenKey)} />
          <Slider className={bar ? 'w-[200px]' : field} label="Demand" min={50} max={150} step={5} value={demand} onChange={setDemand} format={(v) => `${v}%`} />
        </div>
        {bar && <span className="hidden h-11 w-px bg-line xl:block" />}
        <div className={bar ? 'flex items-end gap-4' : 'grid gap-4'}>
          <Select className={bar ? 'w-[188px]' : field} label={compare ? 'Compare against fixed' : 'Controller'} options={ctlOpts(compare)} value={compare ? challenger : effCtl} onChange={(v) => setCtl(v as Ctl)} />
          <Field label="Speed" className={field}>
            <Segmented label="Simulation speed" value={speed} onChange={setSpeed} options={[1, 5, 20].map((v) => ({ value: v, label: `${v}x` }))} className={bar ? '' : 'w-full [&>button]:flex-1'} />
          </Field>
        </div>
        {bar && <span className="hidden h-11 w-px bg-line xl:block" />}
        <div className={bar ? 'flex items-end gap-3' : 'grid grid-cols-[1fr_auto] items-end gap-3'}>
          {bar && (
            <>
              <Button variant="primary" icon={playing ? 'pause' : 'play'} onClick={() => setPlaying(!playing)} className="min-w-[116px]">{playing ? 'Pause' : 'Play'}</Button>
              <Button variant="secondary" icon="reset" onClick={reset}>Reset</Button>
            </>
          )}
          <TextField className={bar ? 'w-[104px]' : field} label="Seed" inputMode="numeric" value={seedText} onChange={(v) => { setSeedText(v.replace(/\D/g, '').slice(0, 6)); const n = parseInt(v, 10); if (!isNaN(n)) setSeed(n); }} />
        </div>
        <div className={bar ? 'ml-auto flex items-end' : ''}>
          <Toggle checked={compare} onChange={setCompare} label="Compare mode" sub="Fixed timer vs AI, same traffic" />
        </div>
      </div>
    );
  };

  const showDocs = !P.frame;
  const tabs = [{ id: 'sim', label: 'Simulator', icon: 'signal' }, { id: 'results', label: 'Results', icon: 'table' }, ...(showDocs ? [{ id: 'design', label: 'Design system', icon: 'palette' }, { id: 'frames', label: 'Frames', icon: 'layers' }] : [])];

  return (
    <div className="min-h-screen bg-bg pb-24 lg:pb-0">
      <header className="sticky top-0 z-30 border-b border-line bg-bg/95 backdrop-blur-sm">
        <div className="flex h-16 items-center gap-6 px-4 lg:px-6">
          <div className="hidden sm:block"><Logo size={34} tagline /></div>
          <div className="sm:hidden"><Logo size={30} /></div>
          <div className="hidden lg:block"><TabBar tabs={tabs} value={tab} onChange={setTab} /></div>
          <div className="ml-auto hidden sm:block"><PolicyChip policy={policy} text={learnerText} /></div>
        </div>
        <div className="flex items-center justify-between gap-2 overflow-x-auto border-t border-line px-2 no-scrollbar lg:hidden"><div className="[&_.tab]:h-11"><TabBar tabs={tabs.filter((t) => t.id !== 'frames')} value={tab} onChange={setTab} /></div><span className="sm:hidden pr-2 pl-2"><PolicyChip policy={policy} text={learnerText} /></span></div>
      </header>

      {tab === 'results' && <Results />}
      {tab === 'design' && <Design />}
      {tab === 'frames' && <Frames />}
      {tab === 'sim' && (
        <main className="flex flex-col gap-4 p-4 lg:gap-6 lg:p-6">
          {(policy !== 'loaded') && (
            <ErrorBanner tone="warning" title="RL learner not running"
              action={<Button size="sm" variant="secondary">How to start it</Button>}>
              Start the live learner (python rl/live_server.py). The RL controller learns from the simulation while it runs; Fixed timer and Max-Pressure are available in the meantime.
            </ErrorBanner>
          )}
          <section className="panel hidden p-4 lg:block" aria-label="Simulation controls">{controls('bar')}</section>
          {compare ? <CompareView sims={sims} loading={loading} playing={playing} hoverT={hoverT} setHoverT={setHoverT} challenger={challenger} /> : <SingleView sim={sims[0]} loading={loading} playing={playing} hoverT={hoverT} setHoverT={setHoverT} />}
        </main>
      )}

      {tab === 'sim' && (
        <>
          <div className="fixed inset-x-0 bottom-0 z-40 flex items-center gap-2 border-t border-line-strong bg-surface-2 p-3 lg:hidden">
            <Button variant="primary" icon={playing ? 'pause' : 'play'} onClick={() => setPlaying(!playing)} className="flex-1">{playing ? 'Pause' : 'Play'}</Button>
            <Button variant="icon" icon="reset" onClick={reset} aria-label="Reset" />
            <Button variant="secondary" icon="sliders" onClick={() => setSheet(true)} className="flex-1">Controls</Button>
          </div>
          <div className="lg:hidden"><BottomSheet open={sheet} onClose={() => setSheet(false)} title="Simulation controls">{controls('sheet')}</BottomSheet></div>
        </>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- shared pieces */
function Overlay({ loading, playing }: { loading: boolean; playing: boolean }) {
  if (loading) return (
    <div className="absolute inset-0 z-20 grid place-items-center bg-[#080d19]" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-5">
        <div className="relative size-24">
          <div className="skeleton absolute left-[38px] top-0 h-24 w-5 rounded-md" /><div className="skeleton absolute left-0 top-[38px] h-5 w-24 rounded-md" />
          <div className="absolute left-[34px] top-[34px] size-7 animate-spin rounded-full border-[3px] border-accent/30 border-t-accent" />
        </div>
        <div className="text-center"><div className="text-panel font-semibold text-ink">Starting simulation</div><div className="mt-1 text-body text-muted">Seeding traffic and loading the signal controller…</div></div>
      </div>
    </div>
  );
  if (!playing) return (
    <div className="pointer-events-none absolute inset-x-0 top-4 z-10 flex justify-center">
      <span className="chip bg-surface-2/95 shadow-pop"><Icon name="pause" size={14} />Paused <span className="text-muted">· Space to resume</span></span>
    </div>
  );
  return null;
}

function seriesSet(sims: Sim[], kind: 'delay' | 'waiting' | 'served' | 'queue', cmp: boolean, ch?: Ctl): Series[] {
  if (kind === 'queue' && !cmp) return [0, 1, 2, 3].map((a) => ({ key: APP_NAMES[a], label: APP_NAMES[a], color: APP_COLORS[a], values: sims[0].hist.map((h) => h.q[a]) }));
  const pick = (s: Sim) => s.hist.map((h) => (kind === 'delay' ? h.delay : kind === 'waiting' ? h.waiting : kind === 'served' ? h.served : h.maxQ));
  if (!cmp) return [{ key: 'v', label: kind === 'delay' ? 'Average delay' : kind === 'waiting' ? 'Waiting' : 'Served', color: kind === 'delay' ? '#9dbcff' : '#C7D2EA', values: pick(sims[0]) }];
  return [{ key: 'f', label: 'Fixed timer', color: FIXED_COLOR, dash: true, values: pick(sims[0]) }, { key: 'a', label: ch === 'mp' ? 'Max-Pressure' : 'AI (RL)', color: C.accent, values: pick(sims[1]) }];
}

function Charts({ sims, cmp, hoverT, setHoverT, ch }: { sims: Sim[]; cmp: boolean; hoverT: number | null; setHoverT: (t: number | null) => void; ch?: Ctl }) {
  const t = sims[0].hist.map((h) => h.t);
  const tMax = Math.max(60, t[t.length - 1] ?? 0);
  const hi = hoverT !== null && t.length ? nearest(t, hoverT) : t.length - 1;
  const defs: { kind: 'delay' | 'waiting' | 'queue' | 'served'; title: string; unit: string; fmt?: (n: number) => string }[] = [
    { kind: 'delay', title: 'Average delay', unit: 'seconds', fmt: (n) => n.toFixed(1) },
    { kind: 'waiting', title: 'Vehicles waiting', unit: 'vehicles' },
    { kind: 'queue', title: cmp ? 'Longest queue' : 'Queue per approach', unit: 'vehicles' },
    { kind: 'served', title: 'Vehicles served', unit: 'vehicles' },
  ];
  return (
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 lg:gap-6" aria-label="Charts">
      {defs.map((d) => {
        const s = seriesSet(sims, d.kind, cmp, ch);
        const f = d.fmt ?? ((n: number) => n.toFixed(0));
        return (
          <ChartCard key={d.kind} title={d.title} unit={d.unit}
            legend={s.map((x) => <LegendItem key={x.key} color={x.color} label={x.label} shape={x.dash ? 'dash' : 'line'} value={x.values[hi] !== undefined ? f(x.values[hi]) : '–'} />)}>
            <LineChart t={t} series={s} tMax={tMax} hoverT={hoverT} setHoverT={setHoverT} fmt={f} area />
          </ChartCard>
        );
      })}
    </section>
  );
}

/* ---------------------------------------------------------------- single */
function SingleView({ sim, loading, playing, hoverT, setHoverT }: { sim: Sim; loading: boolean; playing: boolean; hoverT: number | null; setHoverT: (t: number | null) => void }) {
  const s = sim.stats();
  const dash = (v: string) => (loading ? '–' : v);
  const g = s.green;
  return (
    <>
      <div className="grid gap-4 lg:gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="panel relative overflow-hidden">
          <Junction sim={sim} className="aspect-square w-full sm:aspect-[4/3] xl:aspect-auto xl:h-[clamp(440px,calc(100vh-480px),720px)]" />
          <Overlay loading={loading} playing={playing} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
          <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 no-scrollbar xl:hidden snap-x">
            {statCards(s, sim, loading, dash, g).map((c, i) => <div key={i} className="w-[168px] shrink-0 snap-start">{c}</div>)}
          </div>
          <div className="hidden grid-cols-2 gap-4 xl:grid">
            {statCards(s, sim, loading, dash, g).map((c, i) => <div key={i} className={i === 6 ? 'col-span-2' : ''}>{c}</div>)}
          </div>
          <Legends />
        </div>
      </div>
      <Charts sims={[sim]} cmp={false} hoverT={hoverT} setHoverT={setHoverT} />
    </>
  );
}

function statCards(s: ReturnType<Sim['stats']>, sim: Sim, loading: boolean, dash: (v: string) => string, g: number) {
  const st = g >= 0 ? sim.stateOf(g) : 'red';
  return [
    <StatCard key="t" label="Simulated time" icon="clock" value={dash(fmtTime(s.t))} sub={`seed ${sim.cfg.seed}`} />,
    <StatCard key="g" label="Active green" icon="signal" value={loading ? '–' : g >= 0 ? <span style={{ color: APP_COLORS[g] }}>{APP_NAMES[g]}</span> : <span className="text-muted">all red</span>} sub={g >= 0 ? `${APP_FULL[g]} · ${st}` : 'clearing junction'} />,
    <StatCard key="a" label="Arrivals" icon="users" value={dash(String(s.arrivals))} sub="vehicles generated" />,
    <StatCard key="s" label="Served" icon="flag" value={dash(String(s.served))} sub="crossed stop line" />,
    <StatCard key="w" label="Waiting" icon="layers" value={dash(String(s.waiting))} sub={s.q.map((q, i) => `${APP_NAMES[i]} ${q}`).join(' · ')} />,
    <StatCard key="d" label="Average delay" icon="gauge" tone="accent" value={dash(s.avgDelay.toFixed(1))} unit="s" sub="per vehicle" />,
    <StatCard key="x" label="Worst wait" icon="alert" tone={s.worst > 60 ? 'danger' : 'default'} value={dash(s.worst.toFixed(0))} unit="s" sub={s.worst > 60 ? 'Over 60 s: shown with red outline on the junction' : 'Longest time any vehicle has waited'} />,
  ];
}

export function Legends() {
  return (
    <div className="panel grid gap-5 p-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
      <div>
        <div className="lbl mb-3">Vehicle types</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {VKEYS.map((k) => <LegendItem key={k} shape="square" color={VT[k].color} label={VT[k].label} />)}
        </div>
      </div>
      <div>
        <div className="lbl mb-3">Approaches</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
          {APP_NAMES.map((n, i) => <LegendItem key={n} shape="dot" color={APP_COLORS[i]} label={`${n} · ${APP_FULL[i]}`} />)}
        </div>
        <div className="mt-3 flex items-center gap-2 text-small text-ink-2"><span className="h-3 w-5 rounded-[3px] border-2" style={{ borderColor: C.danger }} />Waited over 60 s</div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- compare */
function CompareView({ sims, loading, playing, hoverT, setHoverT, challenger }: { sims: Sim[]; loading: boolean; playing: boolean; hoverT: number | null; setHoverT: (t: number | null) => void; challenger: Ctl }) {
  const [a, b] = sims.map((s) => s.stats());
  const ready = a.t > 30;
  const aiName = challenger === 'mp' ? 'Max-Pressure' : 'AI';
  return (
    <>
      <ComparisonBanner fixed={a.avgDelay} ai={b.avgDelay} ready={ready && !loading} label={aiName} />
      <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
        {sims.map((sim, i) => {
          const st = i === 0 ? a : b;
          const ai = i === 1;
          const pct = (x: number, y: number) => (y > 0 ? Math.round(((y - x) / y) * 100) : 0);
          const dd = pct(b.avgDelay, a.avgDelay);
          return (
            <section key={i} className={`panel overflow-hidden ${ai ? 'border-accent/50' : ''}`} aria-label={CTL_LABEL[sim.cfg.ctl]}>
              <header className="flex items-center justify-between gap-3 border-b border-line p-4">
                <div className="flex items-center gap-3">
                  <span className={`grid size-9 place-items-center rounded-lg ${ai ? 'bg-accent/15 text-[#9dbcff]' : 'bg-surface-3 text-ink-2'}`}><Icon name={ai ? 'cpu' : 'clock'} size={18} /></span>
                  <div><h2 className="text-panel font-semibold leading-5">{ai && sim.cfg.ctl === 'rl' ? 'RL controller' : CTL_LABEL[sim.cfg.ctl]}</h2><p className="text-small text-muted">{ai && sim.cfg.ctl === 'rl' ? `Learning · episode ${sim.rlStatus().episode + 1}, decision ${sim.rlStatus().decisions}` : ai ? 'Learns from live queues' : 'Baseline · 30 s per phase'}</p></div>
                </div>
                <Chip tone={ai ? 'accent' : 'muted'}>{ai ? (sim.cfg.ctl === 'rl' ? 'AI' : 'Adaptive') : 'Baseline'}</Chip>
              </header>
              <div className="relative">
                <Junction sim={sim} hud={false} className="aspect-square w-full sm:aspect-[4/3] lg:aspect-auto lg:h-[clamp(320px,calc(100vh-560px),620px)]" />
                <Overlay loading={loading} playing={playing} />
              </div>
              <div className="grid grid-cols-2 gap-px border-t border-line bg-line sm:grid-cols-4">
                <div className="col-span-2 bg-surface p-4 sm:col-span-1">
                  <div className="lbl">Average delay</div>
                  <div className="mt-1 flex items-baseline gap-2"><span className="num text-stat font-semibold" style={{ color: ai ? '#9dbcff' : C.ink }}>{loading ? '–' : st.avgDelay.toFixed(1)}</span><span className="num text-body text-muted">s</span></div>
                  {ai && ready && !loading && <span className={`num mt-1 inline-flex items-center gap-1 text-small font-semibold ${dd >= 0 ? 'text-success' : 'text-danger'}`}><Icon name={dd >= 0 ? 'down' : 'up'} size={14} />{Math.abs(dd)}%</span>}
                  {!ai && <span className="mt-1 block text-small text-muted">reference</span>}
                </div>
                {[['Waiting', st.waiting, ai ? pct(b.waiting, a.waiting) : null, ''], ['Served', st.served, null, ''], ['Worst wait', st.worst.toFixed(0), ai ? pct(b.worst, a.worst) : null, 's']].map(([l, v, d, u]) => (
                  <div key={l as string} className="bg-surface p-4">
                    <div className="lbl">{l}</div>
                    <div className="mt-1 flex items-baseline gap-1"><span className="num text-[28px] font-semibold leading-9 text-ink">{loading ? '–' : v}</span>{u && <span className="num text-small text-muted">{u}</span>}</div>
                    {d !== null && ready && !loading && <span className={`num mt-1 inline-flex items-center gap-1 text-small font-semibold ${Number(d) >= 0 ? 'text-success' : 'text-danger'}`}><Icon name={Number(d) >= 0 ? 'down' : 'up'} size={14} />{Math.abs(Number(d))}%</span>}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
      <Charts sims={sims} cmp hoverT={hoverT} setHoverT={setHoverT} ch={challenger} />
    </>
  );
}
