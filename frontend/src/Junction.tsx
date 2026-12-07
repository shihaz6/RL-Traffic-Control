import { useEffect, useRef, useState } from 'react';
import { ARM, HALF, LANE, ROT, STOP, Sim, VT, pose, fmtTime } from './sim';
import { drawVehicle } from './draw';
import { APP_COLORS, APP_NAMES, C } from './tokens';
import { Icon } from './ui';

const E = ARM + STOP + 60, R = 18;
const sigCol = (s: string) => (s === 'green' ? C.sigGreen : s === 'amber' ? C.sigAmber : C.sigRed);

function rot(ap: number, x: number, y: number) { const t = ROT[ap]; return [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)]; }

function drawStatic(ctx: CanvasRenderingContext2D) {
  // corner blocks
  ctx.fillStyle = C.block; ctx.strokeStyle = '#121a2e'; ctx.lineWidth = 1;
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    ctx.save(); ctx.scale(sx, sy); ctx.beginPath(); ctx.roundRect(HALF + 28, HALF + 28, 420, 420, 14); ctx.fill(); ctx.stroke(); ctx.restore();
  }
  // asphalt + fillets
  ctx.fillStyle = C.road;
  ctx.fillRect(-HALF, -E, 2 * HALF, 2 * E); ctx.fillRect(-E, -HALF, 2 * E, 2 * HALF);
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    ctx.save(); ctx.scale(sx, sy);
    ctx.beginPath(); ctx.moveTo(HALF, HALF); ctx.lineTo(HALF + R, HALF); ctx.arc(HALF + R, HALF + R, R, 1.5 * Math.PI, Math.PI, true); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = C.roadEdge; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(HALF, E); ctx.lineTo(HALF, HALF + R); ctx.arc(HALF + R, HALF + R, R, Math.PI, 1.5 * Math.PI); ctx.lineTo(E, HALF); ctx.stroke();
    ctx.restore();
  }
  // markings per arm (local south arm, rotated)
  for (let ap = 0; ap < 4; ap++) {
    ctx.save(); ctx.rotate(ROT[ap]);
    // centre double line
    ctx.strokeStyle = C.mark; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.85;
    for (const x of [-1.8, 1.8]) { ctx.beginPath(); ctx.moveTo(x, STOP + 4); ctx.lineTo(x, E); ctx.stroke(); }
    // dashed lane dividers
    ctx.strokeStyle = '#ffffff'; ctx.globalAlpha = 0.3; ctx.lineWidth = 1.6; ctx.setLineDash([14, 12]);
    for (const x of [-LANE, LANE]) { ctx.beginPath(); ctx.moveTo(x, STOP + 40); ctx.lineTo(x, E); ctx.stroke(); }
    ctx.setLineDash([]);
    // zebra
    ctx.globalAlpha = 0.5; ctx.fillStyle = '#EAEFFA';
    for (let x = -50; x < 50; x += 14) ctx.fillRect(x, HALF + 6, 8, 24);
    // stop line (inbound lanes only)
    ctx.globalAlpha = 0.95; ctx.fillRect(-HALF + 2, STOP - 4, HALF - 4, 4);
    // lane arrows
    ctx.globalAlpha = 0.28;
    for (const x of [-42, -14]) {
      ctx.beginPath(); ctx.moveTo(x, STOP + 74); ctx.lineTo(x - 6, STOP + 84); ctx.lineTo(x - 2, STOP + 84); ctx.lineTo(x - 2, STOP + 98); ctx.lineTo(x + 2, STOP + 98); ctx.lineTo(x + 2, STOP + 84); ctx.lineTo(x + 6, STOP + 84); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

export interface JunctionProps { sim: Sim; running?: boolean; hud?: boolean; className?: string; showPolicyLabel?: boolean }

export function Junction({ sim, hud = true, className = '' }: JunctionProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const view = useRef({ z: 1, px: 0, py: 0, w: 0, h: 0, rev: 0 });
  const [zoomPct, setZoomPct] = useState(100);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const dirty = useRef(true);

  useEffect(() => {
    const el = wrap.current!;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); setSize({ w: r.width, h: r.height }); dirty.current = true; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fit = () => Math.min(size.w, size.h) / (2 * (HALF + STOP + 235) + 30);
  const set = (f: (v: typeof view.current) => void) => { f(view.current); dirty.current = true; setZoomPct(Math.round(view.current.z * 100)); };

  useEffect(() => {
    let raf = 0, last = -1;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const v = view.current;
      if (!size.w || (!dirty.current && last === sim.rev)) return;
      last = sim.rev; dirty.current = false;
      const c = cv.current!, dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) { c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr); }
      const ctx = c.getContext('2d')!;
      const base = fit(), zoom = base * v.z;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = '#080d19'; ctx.fillRect(0, 0, size.w, size.h);
      const cx = size.w / 2 + v.px, cy = size.h / 2 + v.py;
      ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * cx, dpr * cy);
      drawStatic(ctx);
      const detail = zoom > 0.55 ? 'near' : 'far';
      for (let a = 0; a < 4; a++) for (const L of sim.lanes[a]) for (const veh of L) {
        const p = pose(a, veh.lane, veh.turn, Math.max(0, veh.d - veh.len / 2));
        drawVehicle(ctx, veh.type, p.x, p.y, p.a, detail, !veh.crossed && veh.wait > 60);
      }
      // ---- overlays in screen space
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const W = Math.min(size.w, size.h);
      const bsz = W < 460 ? 'sm' : W < 640 ? 'md' : 'lg';
      const sc = Math.max(0.85, Math.min(1.7, zoom * 1.5));
      const sec = sim.secs();
      for (let a = 0; a < 4; a++) {
        const st = sim.stateOf(a), col = APP_COLORS[a];
        // signal head at the stop line, driver's (left/kerb) side
        const [hx, hy] = rot(a, -HALF - 16, STOP + 16);
        const sx = cx + hx * zoom, sy = cy + hy * zoom;
        const hw = 15 * sc, hh = 41 * sc;
        ctx.fillStyle = '#0A0F1C'; ctx.strokeStyle = C.lineStrong; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(sx - hw / 2, sy - hh / 2, hw, hh, 5 * sc); ctx.fill(); ctx.stroke();
        [['red', C.sigRed], ['amber', C.sigAmber], ['green', C.sigGreen]].forEach(([k, cl], i) => {
          const ly = sy - hh / 2 + hh / 6 + (i * hh) / 3, on = st === k;
          if (on) { ctx.fillStyle = cl + '40'; ctx.beginPath(); ctx.arc(sx, ly, 7.5 * sc, 0, 7); ctx.fill(); }
          ctx.fillStyle = on ? cl : C.sigOff; ctx.beginPath(); ctx.arc(sx, ly, 4.2 * sc, 0, 7); ctx.fill();
        });
        // approach label chip beside the head
        const lx = sx + (hx < 0 ? -1 : 1) * 0 , ly = sy + hh / 2 + 13 * sc;
        ctx.fillStyle = col; ctx.beginPath(); ctx.arc(lx, ly, 9 * sc, 0, 7); ctx.fill();
        ctx.fillStyle = '#06101f'; ctx.font = `700 ${11 * sc}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(APP_NAMES[a], lx, ly + 0.5);
        // countdown next to the active head
        if (sim.sig.ap === a && sim.sig.st !== 'R') {
          const txt = `${Math.ceil(sec.n)}s`;
          ctx.font = `700 ${12 * sc}px "JetBrains Mono"`;
          const tw = ctx.measureText(txt).width + 12;
          const px = sx, py = sy - hh / 2 - 12 * sc;
          ctx.fillStyle = '#0A0F1C'; ctx.strokeStyle = sigCol(st); ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.roundRect(px - tw / 2, py - 10 * sc, tw, 20 * sc, 6); ctx.fill(); ctx.stroke();
          ctx.fillStyle = sigCol(st); ctx.fillText(txt, px, py + 0.5);
        }
        // queue badge
        const bw = bsz === 'lg' ? 168 : bsz === 'md' ? 128 : 74, bh = bsz === 'lg' ? 68 : bsz === 'md' ? 52 : 34;
        const off = (bw / 2 + 14) / zoom;
        const [bx0, by0] = rot(a, -HALF - off, STOP + 200);
        const bx = cx + bx0 * zoom, by = cy + by0 * zoom;
        const over = sim.overload(a);
        ctx.fillStyle = 'rgba(13,19,34,0.94)'; ctx.strokeStyle = over ? C.warning : col; ctx.lineWidth = over ? 2 : 1.5;
        ctx.beginPath(); ctx.roundRect(bx - bw / 2, by - bh / 2, bw, bh, 12); ctx.fill(); ctx.stroke();
        const pad = bsz === 'sm' ? 6 : 10, ch = bh - pad * 2;
        ctx.fillStyle = col; ctx.beginPath(); ctx.roundRect(bx - bw / 2 + pad, by - ch / 2, ch, ch, 8); ctx.fill();
        ctx.fillStyle = '#06101f'; ctx.font = `700 ${bsz === 'sm' ? 13 : 18}px Inter`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(APP_NAMES[a], bx - bw / 2 + pad + ch / 2, by + 1);
        const tx = bx - bw / 2 + pad + ch + (bsz === 'sm' ? 6 : 10);
        ctx.textAlign = 'left';
        ctx.fillStyle = col; ctx.font = `700 ${bsz === 'lg' ? 30 : bsz === 'md' ? 24 : 17}px "JetBrains Mono"`;
        ctx.textBaseline = 'alphabetic';
        if (bsz === 'sm') { ctx.fillText(String(sim.q[a]), tx, by + 6); }
        else {
          ctx.fillText(String(sim.q[a]), tx, by + (bsz === 'lg' ? -2 : -1));
          const nw = ctx.measureText(String(sim.q[a])).width;
          ctx.fillStyle = C.muted; ctx.font = `500 ${bsz === 'lg' ? 12 : 11}px Inter`; ctx.fillText('waiting', tx + nw + 6, by + (bsz === 'lg' ? -3 : -2));
        }
        // state line
        const dotX = bsz === 'sm' ? bx + bw / 2 - 12 : tx + 4, dotY = bsz === 'sm' ? by : by + (bsz === 'lg' ? 17 : 14);
        ctx.fillStyle = sigCol(st); ctx.beginPath(); ctx.arc(dotX, dotY, 4, 0, 7); ctx.fill();
        if (bsz !== 'sm') {
          const s = a === sim.sig.ap && sim.sig.st !== 'R' ? `${st.toUpperCase()} ${Math.ceil(sec.n)}s` : 'RED';
          ctx.fillStyle = C.ink2; ctx.font = `600 ${bsz === 'lg' ? 12 : 11}px "JetBrains Mono"`; ctx.textBaseline = 'middle'; ctx.fillText(s, dotX + 10, dotY + 0.5);
        }
        if (over) {
          ctx.fillStyle = C.warning; ctx.font = '700 11px Inter'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          const lab = bsz === 'sm' ? '!' : 'QUEUE GROWING', lw = bsz === 'sm' ? 18 : 108;
          ctx.fillStyle = '#2a2208'; ctx.strokeStyle = C.warning; ctx.lineWidth = 1;
          ctx.beginPath(); ctx.roundRect(bx - lw / 2, by + bh / 2 + 6, lw, 18, 9); ctx.fill(); ctx.stroke();
          ctx.fillStyle = C.warning; ctx.fillText(lab, bx, by + bh / 2 + 15.5);
        }
      }
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [sim, size]);

  const active = sim.sig.ap, st = sim.sig.st, s = sim.secs();
  const hudCol = st === 'R' ? C.sigRed : sigCol(sim.stateOf(active));
  const prog = Math.min(1, sim.sig.t / sim.phaseMax());

  return (
    <div ref={wrap} className={`relative overflow-hidden ${className}`} style={{ touchAction: 'none', cursor: drag.current ? 'grabbing' : 'grab' }}
      onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY }; (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => { if (!drag.current) return; const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y; drag.current = { x: e.clientX, y: e.clientY }; set((v) => { v.px += dx; v.py += dy; }); }}
      onPointerUp={() => { drag.current = null; }}>
      <canvas ref={cv} className="absolute inset-0 size-full" role="img" aria-label="Live top-down view of the four-way junction" />
      {hud && (
        <div className="pointer-events-none absolute left-3 top-3 w-[228px] rounded-xl border border-line-strong bg-surface/95 p-3 shadow-pop sm:left-4 sm:top-4">
          <div className="flex items-center justify-between">
            <span className="lbl">Time in phase</span>
            <span className="flex items-center gap-1.5 text-small font-semibold" style={{ color: hudCol }}>
              <span className="size-2 rounded-full" style={{ background: hudCol }} />{st === 'R' ? 'ALL RED' : `${APP_NAMES[active]} ${sim.stateOf(active).toUpperCase()}`}
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="num text-[34px] font-bold leading-10 text-ink">{fmtTime(sim.sig.t)}</span>
            <span className="num text-small text-muted">{s.kind === 'left' ? `${Math.ceil(s.n)}s left` : 'elapsed'}</span>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-bg"><div className="h-full rounded-full" style={{ width: `${prog * 100}%`, background: hudCol }} /></div>
        </div>
      )}
      <div className="absolute bottom-3 right-3 flex flex-col items-end gap-2 sm:bottom-4 sm:right-4" onPointerDown={(e) => e.stopPropagation()}>
        <span className="num rounded-md bg-surface/90 px-2 py-1 text-small text-ink-2">{zoomPct}%</span>
        <div className="flex flex-col overflow-hidden rounded-xl border border-line-strong bg-surface/95 shadow-pop">
          {[['plus', 'Zoom in', () => set((v) => { v.z = Math.min(3, v.z * 1.25); })], ['minus', 'Zoom out', () => set((v) => { v.z = Math.max(0.5, v.z / 1.25); })], ['fit', 'Fit to view', () => set((v) => { v.z = 1; v.px = 0; v.py = 0; })]].map(([n, l, f]) => (
            <button key={n as string} aria-label={l as string} title={l as string} onClick={f as () => void} className="grid size-11 place-items-center text-ink-2 transition-colors hover:bg-white/10 hover:text-ink">
              <Icon name={n as string} size={18} />
            </button>
          ))}
        </div>
      </div>
      <div className="pointer-events-none absolute bottom-3 left-3 hidden items-center gap-2 text-small text-muted sm:flex sm:bottom-4 sm:left-4"><Icon name="hand" size={14} />Drag to pan</div>
    </div>
  );
}
