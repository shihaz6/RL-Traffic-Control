import { useState } from 'react';
import { CTL_LABEL, SCEN, ScenKey } from './sim';
import { C, FIXED_COLOR } from './tokens';
import { Chip, Icon, LegendItem, Segmented } from './ui';

type M = 'delay' | 'queue' | 'worst';
const CTLS = ['fixed', 'mp', 'rl'] as const;
const COL = { fixed: FIXED_COLOR, mp: '#C7D2EA', rl: C.accent };
// Illustrative placeholder values (mean, std over 10 runs). Replace with the evaluation export.
const DATA: Record<ScenKey, Record<M, [number, number][]>> = {
  light: { delay: [[32.8, 2.1], [13.7, 1.1], [8.5, 0.8]], queue: [[3.1, 0.4], [1.2, 0.2], [0.8, 0.1]], worst: [[81, 7], [48, 6], [26, 4]] },
  normal: { delay: [[32.5, 2.6], [15.9, 1.4], [10.4, 1.0]], queue: [[6.2, 0.7], [2.9, 0.4], [1.9, 0.3]], worst: [[84, 9], [57, 8], [38, 5]] },
  peak: { delay: [[71.3, 9.8], [49.2, 6.1], [41.8, 5.2]], queue: [[14.8, 2.4], [9.6, 1.5], [7.9, 1.2]], worst: [[212, 31], [158, 22], [131, 19]] },
  uneven: { delay: [[44.1, 4.3], [20.2, 2.2], [14.9, 1.6]], queue: [[8.9, 1.1], [4.1, 0.6], [3.0, 0.4]], worst: [[131, 16], [74, 10], [52, 7]] },
};
const MET: { k: M; label: string; unit: string; dp: number }[] = [
  { k: 'delay', label: 'Average delay', unit: 's', dp: 1 }, { k: 'queue', label: 'Average queue', unit: 'veh', dp: 1 }, { k: 'worst', label: 'Worst-case wait', unit: 's', dp: 0 },
];

export function Results() {
  const [m, setM] = useState<M>('delay');
  const met = MET.find((x) => x.k === m)!;
  const max = Math.max(...(Object.keys(SCEN) as ScenKey[]).flatMap((s) => DATA[s][m].map(([a, b]) => a + b))) * 1.08;
  const keys = Object.keys(SCEN) as ScenKey[];
  return (
    <main className="mx-auto flex max-w-[1600px] flex-col gap-6 p-4 lg:p-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-title font-semibold tracking-tight">Evaluation results</h1>
        <p className="max-w-3xl text-body text-ink-2">Three controllers across four traffic scenarios. Lower is better for every metric. Values are mean ± standard deviation over 10 seeded runs.</p>
        <div className="mt-1"><Chip tone="warning" icon="info">Placeholder numbers. Replace with the evaluation export.</Chip></div>
      </div>

      <section className="panel overflow-hidden" aria-label="Results table">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-left">
            <thead>
              <tr className="border-b border-line bg-surface-2">
                <th className="lbl p-4">Scenario</th><th className="lbl p-4">Metric</th>
                {CTLS.map((c) => <th key={c} className="lbl p-4 text-right"><span className="inline-flex items-center gap-2"><span className="size-2.5 rounded-sm" style={{ background: COL[c] }} />{CTL_LABEL[c]}</span></th>)}
              </tr>
            </thead>
            <tbody>
              {keys.map((s) => MET.map((mm, mi) => {
                const row = DATA[s][mm.k], best = Math.min(...row.map((r) => r[0]));
                return (
                  <tr key={s + mm.k} className={`${mi === 2 ? 'border-b border-line-strong' : 'border-b border-line/60'}`}>
                    {mi === 0 && <td rowSpan={3} className="w-[200px] border-r border-line p-4 align-top"><div className="text-panel font-semibold">{SCEN[s].label}</div><div className="num text-small text-muted">{SCEN[s].note}</div></td>}
                    <td className="p-4 text-body text-ink-2">{mm.label} <span className="text-muted">({mm.unit})</span></td>
                    {row.map(([mean, sd], i) => {
                      const isBest = mean === best;
                      return (
                        <td key={i} className="p-2 text-right">
                          <span className={`num inline-flex items-baseline justify-end gap-2 rounded-lg px-3 py-2 ${isBest ? 'bg-accent/15 text-[#9dbcff] ring-1 ring-accent/50' : 'text-ink'}`}>
                            <span className="text-panel font-semibold">{mean.toFixed(mm.dp)}</span>
                            <span className="text-small opacity-70">± {sd.toFixed(mm.dp)}</span>
                            {isBest && <Icon name="check" size={14} />}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <section className="panel p-5" aria-label="Controller comparison chart">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="text-panel font-semibold">Controllers per scenario</h2><p className="text-small text-muted">Bars show the mean, whiskers show ± one standard deviation.</p></div>
            <Segmented label="Metric" value={m} onChange={setM} options={MET.map((x) => ({ value: x.k, label: <span className="font-sans">{x.label.replace('Worst-case wait', 'Worst wait')}</span> }))} />
          </div>
          <div className="flex flex-wrap gap-5 pb-4">{CTLS.map((c) => <LegendItem key={c} shape="square" color={COL[c]} label={CTL_LABEL[c]} />)}</div>
          <div className="grid grid-cols-4 gap-3 sm:gap-6">
            {keys.map((s) => (
              <div key={s} className="flex flex-col items-center gap-3">
                <div className="relative flex h-[260px] w-full items-end justify-center gap-1.5 border-b border-line-strong sm:gap-2.5">
                  {[0.25, 0.5, 0.75].map((f) => <div key={f} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${f * 100}%` }} />)}
                  {DATA[s][m].map(([mean, sd], i) => (
                    <div key={i} className="relative z-10 flex w-full max-w-[44px] flex-col items-center justify-end" style={{ height: '100%' }}>
                      <span className="num mb-1 text-[11px] font-semibold text-ink-2" style={{ position: 'absolute', bottom: `calc(${((mean + sd) / max) * 100}% + 4px)` }}>{mean.toFixed(met.dp)}</span>
                      <div className="w-full rounded-t-md" style={{ height: `${(mean / max) * 100}%`, background: COL[CTLS[i]] }} />
                      <div className="absolute w-px bg-ink/70" style={{ bottom: `${((mean - sd) / max) * 100}%`, height: `${((sd * 2) / max) * 100}%` }} />
                    </div>
                  ))}
                </div>
                <span className="text-small font-semibold text-ink-2">{SCEN[s].label}</span>
              </div>
            ))}
          </div>
        </section>
        <aside className="panel flex flex-col gap-4 p-5">
          <h2 className="text-panel font-semibold">How these numbers were produced</h2>
          <ul className="flex flex-col gap-3 text-body text-ink-2">
            {['Each controller ran 10 times per scenario, using seeds 1 to 10 shared across controllers, so every controller sees identical traffic.', 'Each run simulates one hour after a 5 minute warm-up. Demand follows the scenario table at 100%.', 'Average delay is the extra time per vehicle compared with free-flow travel. Queue is the mean number of stopped vehicles per approach. Worst-case wait is the longest single wait in a run.', 'The RL policy was evaluated with exploration switched off.'].map((t, i) => (
              <li key={i} className="flex gap-3"><span className="num mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-surface-3 text-[11px] font-bold text-ink">{i + 1}</span>{t}</li>
            ))}
          </ul>
        </aside>
      </div>
    </main>
  );
}
