import { useEffect, useRef, useState } from 'react';
import { C } from './tokens';
import { fmtTime } from './sim';

export interface Series { key: string; label: string; color: string; dash?: boolean; values: number[] }
const nice = (m: number) => { if (m <= 4) return 4; const p = Math.pow(10, Math.floor(Math.log10(m))); const f = m / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p; };

export function nearest(t: number[], x: number) {
  let b = 0, bd = Infinity;
  for (let i = 0; i < t.length; i++) { const d = Math.abs(t[i] - x); if (d < bd) { bd = d; b = i; } }
  return b;
}

export function LineChart({ t, series, tMax, hoverT, setHoverT, fmt = (n) => n.toFixed(0), height = 132, area }: { t: number[]; series: Series[]; tMax: number; hoverT: number | null; setHoverT: (v: number | null) => void; fmt?: (n: number) => string; height?: number; area?: boolean }) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [w, setW] = useState(0);
  const PL = 34, PR = 8, PT = 8, PB = 20;

  useEffect(() => {
    const ro = new ResizeObserver(() => setW(wrap.current!.getBoundingClientRect().width));
    ro.observe(wrap.current!);
    return () => ro.disconnect();
  }, []);

  const yMax = nice(Math.max(1, ...series.flatMap((s) => s.values)) * 1.08);
  const X = (tt: number) => PL + (tt / tMax) * (w - PL - PR);
  const Y = (v: number) => PT + (1 - v / yMax) * (height - PT - PB);

  useEffect(() => {
    if (!w) return;
    const c = cv.current!, dpr = window.devicePixelRatio || 1;
    c.width = w * dpr; c.height = height * dpr;
    const ctx = c.getContext('2d')!; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, height);
    ctx.font = '500 10px "JetBrains Mono"'; ctx.textBaseline = 'middle';
    // grid
    for (let i = 0; i <= 2; i++) {
      const v = (yMax / 2) * i, y = Y(v);
      ctx.strokeStyle = i === 0 ? C.lineStrong : C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(PL, y + 0.5); ctx.lineTo(w - PR, y + 0.5); ctx.stroke();
      ctx.fillStyle = C.muted; ctx.textAlign = 'right'; ctx.fillText(fmt(v), PL - 6, y);
    }
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    [0, 0.5, 1].forEach((f, i) => { ctx.textAlign = i === 0 ? 'left' : i === 2 ? 'right' : 'center'; ctx.fillStyle = C.muted; ctx.fillText(fmtTime(tMax * f), i === 0 ? PL : i === 2 ? w - PR : X(tMax * f), height - 5); });
    // series
    series.forEach((s) => {
      if (s.values.length < 1) return;
      ctx.beginPath();
      s.values.forEach((v, i) => (i ? ctx.lineTo(X(t[i]), Y(v)) : ctx.moveTo(X(t[i]), Y(v))));
      if (area && series.length === 1) { const p = new Path2D(); ctx.save(); ctx.lineTo(X(t[s.values.length - 1]), Y(0)); ctx.lineTo(X(t[0]), Y(0)); ctx.closePath(); ctx.fillStyle = s.color + '1f'; ctx.fill(); ctx.restore(); void p; ctx.beginPath(); s.values.forEach((v, i) => (i ? ctx.lineTo(X(t[i]), Y(v)) : ctx.moveTo(X(t[i]), Y(v)))); }
      ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.setLineDash(s.dash ? [5, 4] : []); ctx.stroke(); ctx.setLineDash([]);
    });
    if (hoverT !== null && t.length) {
      const i = nearest(t, hoverT), x = X(t[i]);
      ctx.strokeStyle = C.ink2; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(x + 0.5, PT); ctx.lineTo(x + 0.5, height - PB); ctx.stroke(); ctx.globalAlpha = 1;
      series.forEach((s) => { if (s.values[i] === undefined) return; ctx.fillStyle = C.surface; ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, Y(s.values[i]), 4, 0, 7); ctx.fill(); ctx.stroke(); });
    }
  }, [w, t, series, tMax, hoverT, height]);

  const hi = hoverT !== null && t.length ? nearest(t, hoverT) : -1;
  const tipX = hi >= 0 ? X(t[hi]) : 0;
  return (
    <div ref={wrap} className="relative" style={{ height }}
      onPointerMove={(e) => { const r = wrap.current!.getBoundingClientRect(); const f = (e.clientX - r.left - PL) / (r.width - PL - PR); setHoverT(Math.max(0, Math.min(1, f)) * tMax); }}
      onPointerLeave={() => setHoverT(null)}>
      <canvas ref={cv} className="absolute inset-0" style={{ width: w, height }} />
      {hi >= 0 && (
        <div className="pointer-events-none absolute top-2 z-10 min-w-[132px] rounded-lg border border-line-strong bg-surface-3 p-2.5 shadow-pop" style={{ left: tipX > w / 2 ? tipX - 144 : tipX + 12 }}>
          <div className="num mb-1 text-small font-semibold text-ink">{fmtTime(t[hi])}</div>
          {series.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-3 text-small">
              <span className="flex items-center gap-1.5 text-ink-2"><span className="size-2 rounded-full" style={{ background: s.color }} />{s.label}</span>
              <span className="num font-semibold text-ink">{s.values[hi] !== undefined ? fmt(s.values[hi]) : '–'}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
