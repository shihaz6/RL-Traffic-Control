import React, { useEffect, useMemo, useRef } from 'react';
import { APP_COLORS, APP_FULL, APP_NAMES, C, FIXED_COLOR } from './tokens';
import { ARM, HALF, LANE, STOP, Sim, VKEYS, VT, VType } from './sim';
import { drawVehicleShape } from './draw';
import { Junction } from './Junction';
import { BottomSheet, Button, ChartCard, Chip, ComparisonBanner, ErrorBanner, ICONS, Icon, LegendItem, Logo, LogoMark, QueueBadge, Segmented, Select, SignalHead, Slider, StatCard, TabBar, TextField, Toggle, Tooltip, Wordmark } from './ui';

function lum(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255);
}
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

function Section({ id, title, intro, children }: { id: string; title: string; intro?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-32 flex flex-col gap-6">
      <div className="border-b border-line pb-4"><h2 className="text-title font-semibold tracking-tight">{title}</h2>{intro && <p className="mt-1 max-w-3xl text-body text-ink-2">{intro}</p>}</div>
      {children}
    </section>
  );
}
const Sub = ({ children }: { children: React.ReactNode }) => <h3 className="lbl mb-3">{children}</h3>;
function Note({ children }: { children: React.ReactNode }) {
  return <div className="rounded-xl border border-dashed border-line-strong bg-surface/50 p-4 text-small text-ink-2"><span className="lbl mr-2 text-accent">Dev note</span>{children}</div>;
}
const Cell = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex min-w-0 flex-col items-start gap-2"><span className="text-small text-muted">{label}</span>{children}</div>;

function VehicleCanvas({ type, zoom, detail }: { type: VType; zoom: number; detail: 'far' | 'near' }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!, dpr = window.devicePixelRatio || 1, w = 150, h = 64;
    c.width = w * dpr; c.height = h * dpr;
    const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = C.road; ctx.fillRect(0, 0, w, h);
    ctx.translate(w / 2, h / 2); ctx.scale(zoom, zoom); drawVehicleShape(ctx, type, detail);
  }, [type, zoom, detail]);
  return <canvas ref={ref} style={{ width: 150, height: 64 }} className="rounded-lg border border-line" />;
}

export function Design() {
  const demoSim = useMemo(() => { const s = new Sim({ ctl: 'rl', scenario: 'normal', demand: 1, seed: 7 }); for (let i = 0; i < 1500; i++) s.step(0.1); return s; }, []);
  const nav = ['brand', 'color', 'type', 'layout', 'icons', 'components', 'artwork', 'states', 'tokens'];
  const groups: [string, [string, string, string][]][] = [
    ['Surfaces', [['bg', '#060A13', 'Page background'], ['surface', '#0D1322', 'Panels, cards'], ['surface-2', '#121A2E', 'Inputs, raised'], ['surface-3', '#18223A', 'Hover, tooltips'], ['line', '#1F2A45', 'Panel borders'], ['line-strong', '#2E3B5E', 'Control borders']]],
    ['Text', [['ink', '#EAEFFA', 'Primary text'], ['ink-2', '#A9B4CE', 'Secondary text'], ['muted', '#7C89A8', 'Labels, hints']]],
    ['Accent and system status', [['accent', '#4D86FF', 'Primary actions, AI line'], ['success', '#3BDE8E', 'Policy loaded, improvement'], ['warning', '#FFC21A', 'Overload, caution'], ['danger', '#FF5468', 'Errors, >60 s waits']]],
    ['Approaches (no red / amber / green)', APP_COLORS.map((c, i) => [`approach-${APP_NAMES[i].toLowerCase()}`, c, APP_FULL[i]] as [string, string, string])],
    ['Traffic-light states (reserved)', [['sig-red', C.sigRed, 'Red lamp only'], ['sig-amber', C.sigAmber, 'Amber lamp only'], ['sig-green', C.sigGreen, 'Green lamp only']]],
    ['Chart series', [['series-fixed', FIXED_COLOR, 'Fixed timer (dashed)'], ['series-ai', C.accent, 'AI / RL (solid)'], ['series-neutral', '#C7D2EA', 'Single-series charts']]],
    ['Vehicles', VKEYS.map((k) => [`veh-${k}`, VT[k].color, VT[k].label] as [string, string, string])],
  ];
  return (
    <main className="mx-auto flex max-w-[1400px] flex-col gap-16 p-4 pb-24 lg:p-8">
      <nav aria-label="Sections" className="flex flex-wrap gap-2">{nav.map((n) => <a key={n} href={`#${n}`} className="chip capitalize hover:border-accent hover:text-ink">{n === 'artwork' ? 'Junction artwork' : n}</a>)}</nav>

      {/* ---------------- BRAND */}
      <Section id="brand" title="Brand" intro="The mark is a four-way crossing whose centre is a small signal node. Four arms and one dot: it reads at 16 px, works in one colour, and the accent node signals the AI.">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="panel flex min-h-[220px] flex-col items-center justify-center gap-6 bg-bg p-8"><Logo size={64} tagline /><span className="lbl">Primary lockup on dark</span></div>
          <div className="flex min-h-[220px] flex-col items-center justify-center gap-6 rounded-[14px] bg-[#F4F6FB] p-8"><Logo size={64} tagline color="#0B1220" accent="#2F63E0" taglineColor="#55627F" /><span className="lbl" style={{ color: '#55627F' }}>Primary lockup on light</span></div>
        </div>
        <div className="grid gap-4 md:grid-cols-4">
          {[['Mark, dark', C.ink, C.accent, '#0B1220'], ['Mark, light', '#0B1220', '#2F63E0', '#F4F6FB'], ['One colour, dark', C.ink, C.ink, '#0B1220'], ['One colour, light', '#0B1220', '#0B1220', '#F4F6FB']].map(([l, a, b, bg]) => (
            <div key={l} className="flex flex-col items-center gap-4 rounded-[14px] border border-line p-6" style={{ background: bg }}><LogoMark size={88} color={a} accent={b} /><span className="lbl" style={{ color: bg === '#F4F6FB' ? '#55627F' : undefined }}>{l}</span></div>
          ))}
        </div>
        <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
          <div className="panel flex flex-col gap-5 p-6">
            <Sub>Wordmark</Sub>
            <div className="flex flex-wrap items-end gap-10"><Wordmark size={56} /><Wordmark size={32} /><Wordmark size={20} /></div>
            <p className="text-small text-muted">Inter 500 for "Cross", Inter 700 for "Wise", tracking -3.5%. Always one word, capital C and capital W. Minimum clear space around the lockup: the height of one arm of the mark.</p>
          </div>
          <div className="panel flex flex-col gap-5 p-6">
            <Sub>Favicon (public/favicon.svg)</Sub>
            <div className="flex items-end gap-6">{[16, 32, 64].map((s) => <div key={s} className="flex flex-col items-center gap-2"><LogoMark size={s} tile /><span className="num text-small text-muted">{s}px</span></div>)}</div>
            <div className="flex items-center gap-4 rounded-lg bg-surface-2 p-3"><LogoMark size={16} tile /><span className="text-small text-ink-2">CrossWise · Simulator</span></div>
            <p className="text-small text-muted">Favicon uses thicker arms (7 of 32) on a #0B1220 tile so every arm stays at least 3 px wide at 16 px.</p>
          </div>
        </div>
      </Section>

      {/* ---------------- COLOUR */}
      <Section id="color" title="Colour tokens" intro="Red, amber and green belong to the signal lamps. They also appear in system status messages (success, warning, danger) but never on data, approaches or vehicles. Approaches are labelled with a letter wherever they appear, so colour is never the only cue.">
        <div className="flex flex-col gap-8">
          {groups.map(([g, items]) => (
            <div key={g}><Sub>{g}</Sub>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                {items.map(([n, hex, use]) => (
                  <div key={n} className="panel overflow-hidden"><div className="h-16 border-b border-line" style={{ background: hex }} />
                    <div className="p-3"><div className="text-body font-semibold">{n}</div><div className="num text-small text-ink-2">{hex.toUpperCase()}</div><div className="mt-1 text-small text-muted">{use}</div>
                      <div className="num mt-1 text-small text-muted">{contrast(hex, C.surface).toFixed(1)}:1 on surface</div></div></div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <Note>Text on surface: ink 16.6:1, ink-2 8.6:1, muted 5.2:1 (all AA). All four approach colours exceed 7:1 on surface. Primary button text is #04122E on accent (5.6:1). Approach hues differ in both hue and lightness (cyan light, violet mid, orange warm, pink warm-light) so they remain separable under deuteranopia and protanopia; letters N/E/S/W repeat on every badge and legend.</Note>
      </Section>

      {/* ---------------- TYPE */}
      <Section id="type" title="Typography" intro="Inter for everything. JetBrains Mono with tabular numerals for every live number, so digits never jitter while values update.">
        <div className="panel divide-y divide-line">
          {[
            ['Stat hero', 'text-hero num font-semibold', '38%', 'JetBrains Mono 600 · 56 / 56'],
            ['Stat value', 'text-stat num font-semibold', '23.4 s', 'JetBrains Mono 600 · 36 / 40'],
            ['Page title', 'text-title font-semibold tracking-tight', 'Evaluation results', 'Inter 600 · 28 / 36'],
            ['Panel title', 'text-panel font-semibold', 'Queue per approach', 'Inter 600 · 16 / 24'],
            ['Body', 'text-body', 'Same traffic, same seed, one controller each.', 'Inter 400 · 14 / 20'],
            ['Small', 'text-small text-ink-2', 'Longest time any vehicle has waited', 'Inter 400 · 12 / 16'],
            ['Label (small caps)', 'lbl', 'Average delay', 'Inter 600 · 11 / 16 · +8% tracking · uppercase'],
          ].map(([n, c, s, m]) => (
            <div key={n} className="grid items-center gap-2 p-5 md:grid-cols-[180px_1fr_340px]"><span className="text-small text-muted">{n}</span><span className={c}>{s}</span><span className="num text-small text-muted">{m}</span></div>
          ))}
        </div>
      </Section>

      {/* ---------------- LAYOUT */}
      <Section id="layout" title="Spacing, radii, shadows" intro="Everything snaps to an 8 px grid. 4 px is allowed only inside compact controls (icon gaps, chip padding).">
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="panel p-5"><Sub>Spacing scale</Sub><div className="flex flex-col gap-2.5">{[4, 8, 16, 24, 32, 48, 64].map((s) => <div key={s} className="flex items-center gap-3"><span className="num w-12 text-small text-muted">{s}px</span><span className="h-3 rounded-sm bg-accent/70" style={{ width: s * 2 }} /></div>)}</div></div>
          <div className="panel p-5"><Sub>Corner radii</Sub><div className="grid grid-cols-2 gap-4">{[['sm', 6, 'chips, ticks'], ['md', 10, 'controls'], ['lg', 14, 'panels'], ['xl', 20, 'banner, sheet']].map(([n, r, u]) => <div key={n as string} className="flex items-center gap-3"><span className="size-12 border border-line-strong bg-surface-2" style={{ borderRadius: r as number }} /><div><div className="text-body font-semibold">{n} · {r}</div><div className="text-small text-muted">{u}</div></div></div>)}</div></div>
          <div className="panel p-5"><Sub>Shadows</Sub><div className="flex flex-col gap-4">{[['panel', 'shadow-panel', 'Cards and panels'], ['pop', 'shadow-pop', 'Menus, tooltips, sheets'], ['glow', 'shadow-glow', 'Comparison banner only']].map(([n, c, u]) => <div key={n} className="flex items-center gap-3"><span className={`size-12 rounded-lg bg-surface-2 ${c}`} /><div><div className="text-body font-semibold">{n}</div><div className="text-small text-muted">{u}</div></div></div>)}</div></div>
        </div>
        <Note>Page padding 24 (desktop) / 16 (mobile). Panel padding 16; gaps between panels 24 (16 mobile). Controls are 44 px tall, minimum touch target 44 x 44. Breakpoints: 1280 (side-by-side canvas and stats), 1024 (inline control bar), below 1024 controls move to the bottom sheet.</Note>
      </Section>

      {/* ---------------- ICONS */}
      <Section id="icons" title="Icon set" intro="24 px grid, 1.75 px round stroke, currentColor. Drawn as single paths so they are easy to port to canvas Path2D.">
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-8 xl:grid-cols-10">{Object.keys(ICONS).map((n) => <div key={n} className="panel flex flex-col items-center gap-2 p-4"><Icon name={n} size={24} /><span className="text-small text-muted">{n}</span></div>)}</div>
      </Section>

      {/* ---------------- COMPONENTS */}
      <Section id="components" title="Components" intro="Each component shows default, hover, focus, active and disabled. Forced states use the .is-hover / .is-focus / .is-active classes, which mirror the real pseudo-classes.">
        <div className="panel p-6">
          <Sub>Button</Sub>
          <div className="flex flex-col gap-5">
            {(['primary', 'secondary', 'ghost', 'icon'] as const).map((v) => (
              <div key={v} className="grid items-center gap-4 md:grid-cols-[110px_repeat(5,minmax(0,1fr))]">
                <span className="text-small capitalize text-muted">{v}</span>
                {([['Default', undefined], ['Hover', 'hover'], ['Focus', 'focus'], ['Active', 'active']] as const).map(([l, f]) => (
                  <Cell key={l} label={l}><Button variant={v} force={f} icon={v === 'icon' ? 'plus' : v === 'primary' ? 'play' : undefined} aria-label={v}>{v === 'icon' ? undefined : v === 'primary' ? 'Play' : 'Reset'}</Button></Cell>
                ))}
                <Cell label="Disabled"><Button variant={v} disabled icon={v === 'icon' ? 'plus' : v === 'primary' ? 'play' : undefined} aria-label={v}>{v === 'icon' ? undefined : v === 'primary' ? 'Play' : 'Reset'}</Button></Cell>
              </div>
            ))}
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="panel flex flex-col gap-5 p-6"><Sub>Segmented control</Sub>
            <div className="grid grid-cols-2 gap-5"><Cell label="Default"><Segmented label="s" value={5} options={[1, 5, 20].map((v) => ({ value: v, label: `${v}x` }))} /></Cell><Cell label="Hover (1x)"><Segmented label="s" value={5} force="hover" options={[1, 5, 20].map((v) => ({ value: v, label: `${v}x` }))} /></Cell><Cell label="Disabled"><Segmented label="s" value={1} options={[1, 5, 20].map((v) => ({ value: v, label: `${v}x`, disabled: true }))} /></Cell></div></div>
          <div className="panel flex flex-col gap-5 p-6"><Sub>Toggle</Sub>
            <div className="grid grid-cols-2 gap-5"><Cell label="Off"><Toggle checked={false} label="Compare mode" /></Cell><Cell label="On"><Toggle checked label="Compare mode" /></Cell><Cell label="Hover"><Toggle checked={false} force="hover" label="Compare mode" /></Cell><Cell label="Disabled"><Toggle checked disabled label="Compare mode" /></Cell></div></div>
          <div className="panel flex flex-col gap-5 p-6"><Sub>Select</Sub>
            <div className="grid grid-cols-2 gap-5"><Select label="Default" value="normal" options={[{ value: 'normal', label: 'Normal', hint: '1,200/h' }]} /><Select label="Hover" force="hover" value="normal" options={[{ value: 'normal', label: 'Normal', hint: '1,200/h' }]} /><Select label="Focus" force="focus" value="normal" options={[{ value: 'normal', label: 'Normal', hint: '1,200/h' }]} /><Select label="Disabled" disabled value="normal" options={[{ value: 'normal', label: 'Normal', hint: '1,200/h' }]} /></div>
            <div className="max-w-[260px] rounded-xl bg-surface-2 p-1 shadow-pop">{['Fixed timer', 'Max-Pressure', 'RL (AI)'].map((o, i) => <div key={o} className={`opt ${i === 1 ? 'is-hover' : ''}`} aria-disabled={i === 2} aria-selected={i === 0}><span>{o}</span>{i === 0 && <Icon name="check" size={16} />}{i === 2 && <span className="text-small text-muted">disabled</span>}</div>)}</div></div>
          <div className="panel flex flex-col gap-5 p-6"><Sub>Slider and text input</Sub>
            <div className="grid grid-cols-2 gap-5"><Slider label="Default" min={50} max={150} value={100} format={(v) => `${v}%`} /><Slider label="Hover" force="hover" min={50} max={150} value={120} format={(v) => `${v}%`} /><Slider label="Focus" force="focus" min={50} max={150} value={80} format={(v) => `${v}%`} /><Slider label="Disabled" disabled min={50} max={150} value={100} format={(v) => `${v}%`} />
              <TextField label="Seed" value="42" readOnly /><TextField label="Seed, hover" force="hover" value="42" readOnly /><TextField label="Seed, focus" force="focus" value="42" readOnly /><TextField label="Seed, disabled" disabled value="42" readOnly /></div></div>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="panel flex flex-col gap-4 p-6"><Sub>Chip</Sub><div className="flex flex-wrap gap-3"><Chip tone="success" icon="check">RL policy loaded v1</Chip><Chip tone="muted">No trained policy yet, RL disabled</Chip><Chip tone="danger" icon="alert">Policy invalid</Chip><Chip tone="accent">AI</Chip><Chip tone="warning" icon="alert">Overload</Chip><Chip>Baseline</Chip></div></div>
          <div className="panel flex flex-col gap-4 p-6"><Sub>Tab bar</Sub><div className="-mb-6 border-b border-line"><TabBar value="sim" tabs={[{ id: 'sim', label: 'Simulator' }, { id: 'res', label: 'Results' }]} /></div><div className="pt-6"><TabBar value="x" tabs={[{ id: 'a', label: 'Hover state' }]} /></div></div>
          <div className="panel flex flex-col gap-4 p-6"><Sub>Tooltip</Sub><div className="flex pt-14 pb-2"><span className="tip is-hover"><Button variant="secondary" disabled>RL (AI)</Button><span role="tooltip" className="tip-bubble">No trained policy yet. Train one to enable RL.</span></span><span className="ml-6"><Tooltip text="Zoom in"><Button variant="icon" icon="plus" aria-label="Zoom in" /></Tooltip></span></div></div>
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <div className="grid gap-4"><Sub>Stat card</Sub><div className="grid grid-cols-2 gap-4"><StatCard label="Average delay" icon="gauge" tone="accent" value="23.4" unit="s" sub="per vehicle" /><StatCard label="Worst wait" icon="alert" tone="danger" value="74" unit="s" sub="Over 60 s" /><StatCard size="sm" label="Served" value="412" /><StatCard size="sm" label="Waiting" value="9" /></div></div>
          <div className="grid gap-4"><Sub>Queue badge (HTML spec)</Sub><div className="flex flex-col items-start gap-3"><QueueBadge size="lg" ap={0} count={7} state="green" secs="14s" /><QueueBadge ap={1} count={12} state="red" /><QueueBadge ap={2} count={17} state="red" overload /><QueueBadge size="sm" ap={3} count={3} state="amber" secs="2s" /></div></div>
          <div className="grid gap-4"><Sub>Signal head and legend</Sub><div className="flex items-start gap-6">{(['red', 'amber', 'green', 'off'] as const).map((s, i) => <SignalHead key={s} state={s} size={1.2} label={APP_NAMES[i]} color={APP_COLORS[i]} />)}</div><div className="flex flex-col gap-2"><LegendItem color={C.accent} label="AI (RL)" value="23.4" /><LegendItem color={FIXED_COLOR} shape="dash" label="Fixed timer" value="37.1" /><LegendItem color={VT.car.color} shape="square" label="Car" /><LegendItem color={APP_COLORS[0]} shape="dot" label="N · North" /></div></div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <ChartCard title="Chart card" unit="seconds" legend={[<LegendItem key="a" color={C.accent} label="AI (RL)" value="23.4" />, <LegendItem key="b" color={FIXED_COLOR} shape="dash" label="Fixed timer" value="37.1" />]}>
            <svg viewBox="0 0 400 100" className="h-[110px] w-full"><path d="M0 99H400M0 50H400" stroke={C.line} /><path d="M0 80 C60 70 100 60 140 62 S240 48 300 40 400 36 400 34" stroke={FIXED_COLOR} strokeWidth="2" strokeDasharray="5 4" fill="none" /><path d="M0 84 C60 80 100 74 140 72 S240 66 300 62 400 58 400 56" stroke={C.accent} strokeWidth="2" fill="none" /></svg>
          </ChartCard>
          <div className="flex flex-col gap-4"><Sub>Error banner</Sub><ErrorBanner tone="danger" title="RL policy failed to load">Model expects 12 inputs, found 10. RL is disabled.</ErrorBanner><ErrorBanner tone="warning" title="No trained RL policy found">Fixed timer and Max-Pressure are available.</ErrorBanner><ErrorBanner tone="info" title="Placeholder data">Replace with the evaluation export.</ErrorBanner></div>
        </div>
        <div><Sub>Comparison banner</Sub><ComparisonBanner fixed={37} ai={23} ready /></div>
        <div className="grid gap-6 lg:grid-cols-2"><div><Sub>Bottom sheet (mobile, 390 wide)</Sub><div className="max-w-[390px] overflow-hidden rounded-xl border border-line bg-bg pt-16"><BottomSheet inline open onClose={() => {}} title="Simulation controls"><div className="grid gap-4"><Select label="Scenario" value="normal" options={[{ value: 'normal', label: 'Normal', hint: '1,200/h' }]} /><Slider label="Demand" min={50} max={150} value={100} format={(v) => `${v}%`} /></div></BottomSheet></div></div></div>
      </Section>

      {/* ---------------- ARTWORK */}
      <Section id="artwork" title="Junction artwork specification" intro="All artwork is plain shapes drawn in code. Units are world pixels at zoom 1, where 8 px = 1 m. The camera scales the whole world; overlays (badges, heads) are drawn in screen space.">
        <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
          <div className="panel overflow-hidden"><Junction sim={demoSim} className="h-[520px] w-full" /></div>
          <div className="flex flex-col gap-4">
            <div className="panel p-5"><Sub>Road cross-section (per arm)</Sub>
              <svg viewBox="0 0 460 150" className="w-full"><rect x="10" y="30" width="440" height="84" fill="none" /><g transform="translate(18 24)">
                {[0, 1, 2, 3].map((i) => <rect key={i} x={i * 100} y="0" width="100" height="78" fill={C.road} stroke={C.roadEdge} />)}
                <line x1="200" y1="0" x2="200" y2="78" stroke={C.mark} strokeWidth="2" /><line x1="206" y1="0" x2="206" y2="78" stroke={C.mark} strokeWidth="2" />
                <line x1="100" y1="0" x2="100" y2="78" stroke="#fff" strokeOpacity=".4" strokeDasharray="8 6" /><line x1="300" y1="0" x2="300" y2="78" stroke="#fff" strokeOpacity=".4" strokeDasharray="8 6" />
                {['Inbound kerb', 'Inbound inner', 'Outbound inner', 'Outbound kerb'].map((t, i) => <text key={t} x={i * 100 + 50} y="44" fill={C.ink2} fontSize="10" textAnchor="middle">{t}</text>)}
                {[0, 1, 2, 3].map((i) => <text key={i} x={i * 100 + 50} y="106" fill={C.ink} fontSize="11" textAnchor="middle" fontFamily="JetBrains Mono">{LANE} px · 3.5 m</text>)}
                <text x="200" y="-8" fill={C.ink2} fontSize="11" textAnchor="middle" fontFamily="JetBrains Mono">road {HALF * 2} px = 14 m · centre double line</text>
              </g></svg></div>
            <div className="panel p-5"><Sub>Geometry constants</Sub><dl className="num grid grid-cols-2 gap-x-6 gap-y-1.5 text-small">{[['Lane width', `${LANE} px (3.5 m)`], ['Inbound lanes', '2 per arm'], ['Junction box', `${HALF * 2} x ${HALF * 2} px`], ['Stop line', `${STOP} px from centre`], ['Arm length', `${ARM} px from stop line`], ['Corner fillet', 'r 18 px'], ['Traffic', 'left-hand'], ['Phases', 'one approach green at a time']].map(([a, b]) => <React.Fragment key={a}><dt className="text-muted">{a}</dt><dd className="text-ink">{b}</dd></React.Fragment>)}</dl></div>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="panel p-5"><Sub>Markings</Sub>
            <div className="divide-y divide-line text-small">{[
              ['Asphalt', `fill ${C.road}, 2 px kerb ${C.roadEdge}`], ['Centre line', `double solid, 1.6 px, ${C.mark}, 3.6 px apart`], ['Lane divider', '1.6 px white 30%, dash 14 / gap 12, starts 40 px past stop line'], ['Stop line', '4 px white 95%, inbound lanes only, 2 px inset from kerb'], ['Zebra crossing', 'stripes 8 x 24 px, 6 px gap, white 50%, between box and stop line'], ['Lane arrows', 'through arrow, white 28%, 24 px long'], ['Corner blocks', `${C.block}, 14 px radius, 1 px #121A2E outline (context only)`],
            ].map(([a, b]) => <div key={a} className="grid grid-cols-[130px_1fr] gap-4 py-2.5"><span className="font-semibold text-ink">{a}</span><span className="num text-ink-2">{b}</span></div>)}</div></div>
          <div className="panel p-5"><Sub>Signal head and queue badge</Sub>
            <div className="flex flex-wrap items-start gap-8">
              <div className="flex gap-4">{(['red', 'amber', 'green'] as const).map((s) => <SignalHead key={s} state={s} size={1.5} />)}</div>
              <div className="num text-small leading-5 text-ink-2">Housing 15 x 41 px, r 5, #0A0F1C, 1 px line-strong<br />Lamps r 4.2 px, 3 stacked, off = #26304D<br />Lit lamp: signal colour + 25% halo r 7.5 px<br />Position: stop line, kerb (driver's left) side, 16 px outside the road<br />Letter chip r 9 px in approach colour under the head<br />Active head: countdown pill (mono 12 px) above</div>
            </div>
            <div className="mt-6 flex flex-wrap items-start gap-4">
              <Cell label="Large  168 x 68 (canvas ≥ 640 px)"><QueueBadge size="lg" ap={1} count={12} state="red" /></Cell>
              <Cell label="Medium  128 x 52 (460–640)"><QueueBadge ap={2} count={5} state="green" secs="9s" /></Cell>
              <Cell label="Small  74 x 34 (< 460, mobile)"><QueueBadge size="sm" ap={0} count={3} state="red" /></Cell>
            </div>
            <p className="mt-4 text-small text-muted">Badge: 94% surface fill, 1.5 px border in approach colour, letter tile, count in mono bold, signal dot + state + seconds. Overload (queue ≥ 14): border switches to warning 2 px and a "QUEUE GROWING" tag appears below.</p></div>
        </div>

        <div className="panel p-5"><Sub>Vehicles: top-down, facing right, 8 px = 1 m, at two zoom levels</Sub>
          <div className="grid gap-6 lg:grid-cols-2">
            {([['Zoomed out · zoom ≤ 0.55 · shadow, body, roof, windscreen', 0.8, 'far'], ['Zoomed in · zoom > 0.55 · adds mirrors, lamps, side glass, ribs', 1.5, 'near']] as const).map(([t, z, d]) => (
              <div key={t}><div className="mb-3 text-small text-ink-2">{t}</div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{VKEYS.map((k) => <div key={k} className="flex flex-col gap-1.5"><VehicleCanvas type={k} zoom={z} detail={d} /><div className="flex items-center justify-between"><span className="flex items-center gap-1.5 text-small text-ink-2"><span className="size-2 rounded-[2px]" style={{ background: VT[k].color }} />{VT[k].label}</span><span className="num text-[11px] text-muted">{VT[k].len}x{VT[k].wid}</span></div></div>)}</div></div>
            ))}
          </div>
          <p className="mt-5 text-small text-muted">Sizes in px (length x width). Motorcycle 16x7: wheels, tank, rider shoulders and helmet, handlebar. Three-wheeler 21x12: rounded cab, tapered nose with one front wheel, fabric canopy with seams. Car 34x15: rounded nose, windscreen and rear window, lighter roof, side glass, mirrors. Van 40x17: short bonnet, long ribbed roof, cab side windows. Bus 88x20: roof with AC unit and two hatches, window strip with pillars, full-width windscreen. Goods 60x20: lighter cab with its own windscreen, coupling gap, tarpaulin cargo box with ribs. Layer order: ground shadow (black 42%, offset 1.2, 1.8 in screen space so light stays fixed), tyres, body (type colour, 0.9 px outline in #03060C 85%), roof (type colour mixed 16% toward white), glass #0A1220, details. Flat fills only. Waiting more than 60 s adds a 2 px danger outline, inflated by 2.6 px.</p></div>
        <Note>Draw order: ground, blocks, asphalt, markings, vehicles, then screen-space overlays (signal heads, countdown, badges). Vehicles are filled paths only (no gradients, blur or shadows) so 20x playback stays at 60 fps with 150+ vehicles. Redraw only when the sim revision or camera changes.</Note>
      </Section>

      {/* ---------------- STATES */}
      <Section id="states" title="States" intro="Full-page versions of these states are on the Frames tab.">
        <div className="grid gap-6 lg:grid-cols-2">
          <div className="panel p-5"><Sub>Loading</Sub><div className="grid place-items-center gap-3 py-8"><div className="relative size-16"><div className="skeleton absolute left-[26px] top-0 h-16 w-3.5 rounded-md" /><div className="skeleton absolute left-0 top-[26px] h-3.5 w-16 rounded-md" /><div className="absolute left-[22px] top-[22px] size-5 animate-spin rounded-full border-[3px] border-accent/30 border-t-accent" /></div><div className="text-panel font-semibold">Starting simulation</div></div></div>
          <div className="panel p-5"><Sub>Paused</Sub><div className="grid place-items-center gap-3 py-8"><span className="chip bg-surface-2 shadow-pop"><Icon name="pause" size={14} />Paused <span className="text-muted">· Space to resume</span></span><span className="text-small text-muted">Play button shows "Play"; vehicles freeze in place.</span></div></div>
          <div className="flex flex-col gap-3"><ErrorBanner tone="warning" title="No trained RL policy found">Train a policy to enable the RL controller.</ErrorBanner><ErrorBanner tone="danger" title="RL policy failed to load">Expected 12 inputs, found 10.</ErrorBanner></div>
          <div className="panel p-5"><Sub>Overload</Sub><div className="flex flex-wrap gap-4"><QueueBadge size="lg" ap={0} count={19} state="red" overload /><QueueBadge ap={1} count={6} state="green" secs="11s" /></div></div>
        </div>
      </Section>

      {/* ---------------- TOKENS */}
      <Section id="tokens" title="Design tokens (CSS)" intro="Copy these into the plain CSS build. Canvas code reads the same values from a JS object.">
        <pre className="panel num overflow-x-auto p-5 text-small leading-5 text-ink-2">{`:root {
  --bg:#060A13; --surface:#0D1322; --surface-2:#121A2E; --surface-3:#18223A;
  --line:#1F2A45; --line-strong:#2E3B5E;
  --ink:#EAEFFA; --ink-2:#A9B4CE; --muted:#7C89A8;
  --accent:#4D86FF; --success:#3BDE8E; --warning:#FFC21A; --danger:#FF5468;
  --n:#22D3EE; --e:#B493FF; --s:#FF9A3D; --w:#FF6CB0;
  --sig-red:#FF4D5E; --sig-amber:#FFC21A; --sig-green:#2BE07A;
  --veh-moto:#F8FAFC; --veh-tuk:#2DD4BF; --veh-car:#7C98E8;
  --veh-van:#C9B8F5; --veh-bus:#D08A4E; --veh-goods:#8B95A8;
  --radius-sm:6px; --radius-md:10px; --radius-lg:14px; --radius-xl:20px;
  --font-sans:'Inter',system-ui,sans-serif; --font-mono:'JetBrains Mono',monospace;
}
.num { font-family:var(--font-mono); font-variant-numeric:tabular-nums; }`}</pre>
      </Section>
    </main>
  );
}
