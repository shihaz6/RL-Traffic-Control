import { useEffect, useRef, useState } from 'react';
import { Chip } from './ui';

interface F { id: string; name: string; w: number; h: number; q: string; notes: string[] }
const base = '/?frame=1&freeze=1&warm=150';
const FRAMES: { group: string; intro?: string; cols: number; items: F[] }[] = [
  { group: 'Desktop 1920 x 1080', cols: 1, items: [
    { id: 'F1', name: '01 · Simulator · single · 1920x1080', w: 1920, h: 1080, q: `${base}`, notes: ['Page padding 24; top bar 64; control panel padding 16, controls 44 high, group gap 24.', 'Canvas column 3fr / stats column 2fr (60 / 40), gap 24, canvas height clamp(440, 100vh-480, 720) = 600.', 'Stat cards 2-col grid, gap 16, padding 16; value text-stat (36/40 mono), label 11 caps muted. Worst wait spans 2 cols.', 'Charts: 4 columns, gap 24, card padding 16, plot height 132. Shared hover across all four.', 'Tokens: bg, surface, line, ink / ink-2 / muted, accent; approach colours on badges and queue lines.'] },
    { id: 'F2', name: '02 · Simulator · compare · 1920x1080', w: 1920, h: 1080, q: `${base}&mode=compare`, notes: ['Banner: 20 radius, padding 24, 1 px accent/40 border + glow shadow, headline 34/40, delta icon tile 72.', 'Two equal panels (1fr 1fr, gap 24); header 72 high; canvas clamp(320, 100vh-560, 620); stats strip of 4 cells separated by 1 px line.', 'AI panel has accent/50 border and "AI" chip; fixed panel uses muted "Baseline" chip.', 'Delta chips use success (improvement) or danger (regression), always with arrow icon and a percentage.', 'Chart lines: fixed = #8C98B8 dashed 2 px, AI = accent solid 2 px; same axes.'] },
    { id: 'F3', name: '03 · Results · 1920x1080', w: 1920, h: 1080, q: '/?frame=1&tab=results', notes: ['Content max-width 1600, padding 32. Table: rows scenario x metric (12), columns Fixed / Max-Pressure / RL.', 'Best value per row: accent/15 fill, accent text, 1 px accent/50 ring and check icon (not colour alone).', 'Bar chart: 4 groups x 3 bars, height 260, whiskers = ± 1 SD; metric segmented control switches data.', 'Note card lists how the numbers were produced; placeholder chip makes the data status explicit.'] },
  ] },
  { group: 'Laptop 1366 x 768', intro: 'Same layouts; control bar wraps to two rows, stat cards and charts compress, page scrolls.', cols: 2, items: [
    { id: 'F4', name: '04 · Single · 1366x768', w: 1366, h: 768, q: `${base}`, notes: ['Breakpoint ≥ 1280: canvas 3fr / stats 2fr persists; canvas height floor 440; charts 4 up (card ≈ 310 wide).', 'Control groups wrap; dividers hidden below 1280 where wrapping would orphan them.'] },
    { id: 'F5', name: '05 · Compare · 1366x768', w: 1366, h: 768, q: `${base}&mode=compare`, notes: ['Banner stacks to icon + headline above the bar pair when under 1024; at 1366 it stays single-row.', 'Canvas floor 320 high; badges switch to medium (128 x 52) when canvas < 640 px.'] },
  ] },
  { group: 'Mobile 390 wide', intro: 'Junction first, controls in a bottom sheet, stats as a horizontal scroller, charts stacked.', cols: 4, items: [
    { id: 'F6', name: '06 · Single', w: 390, h: 844, q: `${base}`, notes: ['Padding 16; canvas square; badges small (74 x 34).', 'Sticky bottom bar 68 high: Play, Reset, Controls.'] },
    { id: 'F7', name: '07 · Compare', w: 390, h: 844, q: `${base}&mode=compare`, notes: ['Banner first, panels stacked, each with its own 2x2 stat grid.', 'Charts one column.'] },
    { id: 'F8', name: '08 · Controls sheet', w: 390, h: 844, q: `${base}&sheet=1`, notes: ['Sheet radius 20 top, drag handle 40 x 4, max-height 85%.', 'All controls 44 px tall, full width; compare toggle at the end.'] },
    { id: 'F9', name: '09 · Results', w: 390, h: 844, q: '/?frame=1&tab=results', notes: ['Table scrolls horizontally (min-width 720); bar chart keeps four groups.'] },
  ] },
  { group: 'States (1366 x 768)', cols: 2, items: [
    { id: 'S1', name: 'S1 · Loading: "Starting simulation"', w: 1366, h: 768, q: '/?frame=1&state=loading', notes: ['Canvas replaced by skeleton cross + spinner; stat values show an en dash; charts show empty axes. Shown ~1 s after start or reset.'] },
    { id: 'S2', name: 'S2 · Paused', w: 1366, h: 768, q: `${base}&state=paused`, notes: ['"Paused · Space to resume" chip centred top of canvas; primary button reads Play. Everything freezes in place.'] },
    { id: 'S3', name: 'S3 · RL policy missing', w: 1366, h: 768, q: `${base}&state=missing`, notes: ['Muted dashed chip in the top bar, warning banner, RL option disabled with reason (open the Controller menu to see it).', 'Invalid policy variant: ?state=invalid, danger chip and banner.'] },
    { id: 'S4', name: 'S4 · Overload (peak, 150% demand, fixed timer)', w: 1366, h: 768, q: '/?frame=1&freeze=1&warm=420&state=overload', notes: ['Badge border turns warning 2 px, "QUEUE GROWING" tag below; triggers when a queue reaches 14. Red outlines on vehicles waiting over 60 s; Worst wait card turns danger.'] },
  ] },
];

function Scaled({ f }: { f: F }) {
  const box = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(0);
  useEffect(() => { const ro = new ResizeObserver(() => setCw(box.current!.getBoundingClientRect().width)); ro.observe(box.current!); return () => ro.disconnect(); }, []);
  const s = cw ? Math.min(1, cw / f.w) : 0.2;
  return (
    <figure className="flex min-w-0 flex-col gap-3">
      <figcaption className="flex items-center justify-between gap-3"><span className="text-panel font-semibold">{f.name}</span><Chip>{f.w} x {f.h}</Chip></figcaption>
      <div ref={box} className="w-full">
        <div className="overflow-hidden rounded-xl border border-line-strong shadow-panel" style={{ width: f.w * s, height: f.h * s }}>
          <iframe title={f.name} src={f.q} loading="lazy" style={{ width: f.w, height: f.h, transform: `scale(${s})`, transformOrigin: '0 0', border: 0, background: '#060A13' }} />
        </div>
      </div>
      <ul className="flex flex-col gap-1.5 text-small text-ink-2">{f.notes.map((n, i) => <li key={i} className="flex gap-2"><span className="lbl mt-0.5 text-accent">Dev</span><span>{n}</span></li>)}</ul>
    </figure>
  );
}

export function Frames() {
  return (
    <main className="mx-auto flex max-w-[1500px] flex-col gap-14 p-4 pb-24 lg:p-8">
      <div><h1 className="text-title font-semibold tracking-tight">Frames and developer notes</h1><p className="mt-1 max-w-3xl text-body text-ink-2">Each frame is the real running screen at its design size, scaled to fit. Dev notes list sizes, spacing and tokens. Snapshots are frozen after a 150 s warm-up so the junction is populated.</p></div>
      {FRAMES.map((g) => (
        <section key={g.group} className="flex flex-col gap-6">
          <div className="border-b border-line pb-3"><h2 className="text-panel font-semibold">{g.group}</h2>{g.intro && <p className="text-body text-muted">{g.intro}</p>}</div>
          <div className="grid gap-8" style={{ gridTemplateColumns: `repeat(auto-fit,minmax(${g.cols === 1 ? 900 : g.cols === 2 ? 560 : 240}px,1fr))` }}>{g.items.map((f) => <Scaled key={f.id} f={f} />)}</div>
        </section>
      ))}
    </main>
  );
}
