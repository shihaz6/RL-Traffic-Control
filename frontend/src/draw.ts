import { VT, VType } from './sim';
import { C } from './tokens';

/*
 * Top-down vehicle artwork. Every vehicle is centred on the origin and faces +x.
 * Flat fills only (no gradients or blur), so 150+ vehicles redraw cheaply at 20x.
 * Layers: ground shadow, tyres, body, roof / canopy, glass, then small details.
 * 'far' draws shadow, body, roof and windscreen; 'near' adds mirrors, lamps, ribs and rider detail.
 */

type Pal = { base: string; roof: string; shade: string; edge: string };
const palCache = new Map<string, Pal>();
function mix(hex: string, to: number, t: number) {
  const n = parseInt(hex.slice(1), 16);
  const f = (v: number) => Math.round(v + (to - v) * t);
  return `rgb(${f(n >> 16)},${f((n >> 8) & 255)},${f(n & 255)})`;
}
function pal(hex: string): Pal {
  let p = palCache.get(hex);
  if (!p) {
    p = { base: hex, roof: mix(hex, 255, 0.16), shade: mix(hex, 0, 0.32), edge: mix(hex, 0, 0.62) };
    palCache.set(hex, p);
  }
  return p;
}

const TYRE = '#03060C';
const GLASS = '#0A1220';
const GLINT = 'rgba(214,228,255,0.22)';
const HEAD = '#F5F1DC';
const SHADOW = 'rgba(0,0,0,0.42)';
const OUTLINE = 'rgba(3,6,12,0.85)';

type Ctx = CanvasRenderingContext2D;
type Radii = number | number[];
function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: Radii) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}
function fillRR(ctx: Ctx, x: number, y: number, w: number, h: number, r: Radii, fill: string) {
  rr(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}
function poly(ctx: Ctx, pts: number[], fill: string) {
  ctx.beginPath();
  ctx.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}
/** Tyres poke slightly past the body sides at the given axle x positions. */
function tyres(ctx: Ctx, axles: number[], halfW: number, len = 6, depth = 2.2) {
  ctx.fillStyle = TYRE;
  for (const x of axles) {
    ctx.fillRect(x - len / 2, -halfW - 0.7, len, depth);
    ctx.fillRect(x - len / 2, halfW + 0.7 - depth, len, depth);
  }
}
function mirrors(ctx: Ctx, x: number, halfW: number, fill: string) {
  ctx.fillStyle = fill;
  ctx.fillRect(x, -halfW - 1.8, 2.2, 1.8);
  ctx.fillRect(x, halfW, 2.2, 1.8);
}
function headlights(ctx: Ctx, x: number, halfW: number, inset = 1.4, h = 2.6) {
  ctx.fillStyle = HEAD;
  ctx.fillRect(x - 1.4, -halfW + inset, 1.4, h);
  ctx.fillRect(x - 1.4, halfW - inset - h, 1.4, h);
}
function bodyOutline(ctx: Ctx) {
  ctx.strokeStyle = OUTLINE;
  ctx.lineWidth = 0.9;
  ctx.stroke();
}

/**
 * Draws one vehicle at the origin, facing +x.
 * `sx, sy` is the ground-shadow offset in the vehicle's local frame, so the shadow falls the same way on screen whatever the heading.
 */
export function drawVehicleShape(ctx: Ctx, type: VType, detail: 'far' | 'near', color?: string, sx = 1.2, sy = 1.8) {
  const { len: L, wid: W } = VT[type];
  const p = pal(color ?? VT[type].color);
  const near = detail === 'near';
  const hw = W / 2, x0 = -L / 2;

  switch (type) {
    case 'moto': {
      // shadow, wheels, frame and tank, rider (shoulders + helmet), handlebar
      fillRR(ctx, x0 + sx, -2.6 + sy, L, 5.2, 2.6, SHADOW);
      ctx.fillStyle = TYRE;
      ctx.fillRect(3.6, -1, 4.6, 2);
      ctx.fillRect(-8, -1.1, 4.8, 2.2);
      fillRR(ctx, -6, -2.1, 11, 4.2, 2.1, p.base);
      bodyOutline(ctx);
      ctx.beginPath(); ctx.ellipse(-1.6, 0, 2.6, 3.7, 0, 0, Math.PI * 2); ctx.fillStyle = p.shade; ctx.fill(); bodyOutline(ctx);
      ctx.beginPath(); ctx.arc(-0.6, 0, 2.2, 0, Math.PI * 2); ctx.fillStyle = p.base; ctx.fill(); bodyOutline(ctx);
      if (near) {
        ctx.fillStyle = GLASS; ctx.fillRect(0.6, -1, 0.9, 2); // visor
        ctx.strokeStyle = '#C9D2E3'; ctx.lineWidth = 1.1; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(4.2, -3.4); ctx.lineTo(4.2, 3.4); ctx.stroke(); ctx.lineCap = 'butt';
        ctx.beginPath(); ctx.arc(7.4, 0, 0.9, 0, Math.PI * 2); ctx.fillStyle = HEAD; ctx.fill();
      }
      break;
    }

    case 'tuk': {
      // rounded rear cab, tapered nose with a single front wheel, fabric canopy
      const body = (dx: number, dy: number) => {
        ctx.beginPath();
        ctx.moveTo(-8.4 + dx, -6 + dy);
        ctx.lineTo(2.4 + dx, -6 + dy);
        ctx.quadraticCurveTo(10.5 + dx, -5 + dy, 10.5 + dx, 0 + dy);
        ctx.quadraticCurveTo(10.5 + dx, 5 + dy, 2.4 + dx, 6 + dy);
        ctx.lineTo(-8.4 + dx, 6 + dy);
        ctx.quadraticCurveTo(-10.5 + dx, 6 + dy, -10.5 + dx, 4 + dy);
        ctx.lineTo(-10.5 + dx, -4 + dy);
        ctx.quadraticCurveTo(-10.5 + dx, -6 + dy, -8.4 + dx, -6 + dy);
        ctx.closePath();
      };
      body(sx, sy); ctx.fillStyle = SHADOW; ctx.fill();
      tyres(ctx, [-6.6], hw, 5, 2);
      ctx.fillStyle = TYRE; ctx.fillRect(8.4, -1, 3.4, 2);
      body(0, 0); ctx.fillStyle = p.base; ctx.fill(); bodyOutline(ctx);
      fillRR(ctx, -9.6, -5.2, 12.4, 10.4, [2.4, 3.6, 3.6, 2.4], p.roof);
      poly(ctx, [2.8, -4.9, 6.6, -4, 6.6, 4, 2.8, 4.9], GLASS);
      if (near) {
        ctx.strokeStyle = p.shade; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(-5.2, -5.2); ctx.lineTo(-5.2, 5.2); ctx.moveTo(-1, -5.2); ctx.lineTo(-1, 5.2); ctx.stroke();
        ctx.fillStyle = GLINT; ctx.fillRect(3.4, -3.8, 0.8, 7.6);
        mirrors(ctx, 5, 4.6, p.shade);
        ctx.beginPath(); ctx.arc(9.6, 0, 1.1, 0, Math.PI * 2); ctx.fillStyle = HEAD; ctx.fill();
      }
      break;
    }

    case 'car': {
      const R = [4, 7, 7, 4];
      fillRR(ctx, x0 + sx, -hw + sy, L, W, R, SHADOW);
      tyres(ctx, [-10.5, 9.5], hw);
      fillRR(ctx, x0, -hw, L, W, R, p.base); bodyOutline(ctx);
      // windscreen, rear window, roof
      poly(ctx, [4, -4.9, 9.4, -6.2, 9.4, 6.2, 4, 4.9], GLASS);
      poly(ctx, [-9.2, -4.9, -12.6, -5.8, -12.6, 5.8, -9.2, 4.9], GLASS);
      fillRR(ctx, -9.6, -4.9, 14, 9.8, 2.6, p.roof);
      if (near) {
        ctx.fillStyle = GLASS; ctx.fillRect(-9, -6.2, 12.4, 1.1); ctx.fillRect(-9, 5.1, 12.4, 1.1); // side windows
        ctx.fillStyle = GLINT; ctx.fillRect(5, -4, 0.9, 8);
        ctx.strokeStyle = p.shade; ctx.lineWidth = 0.7;
        ctx.beginPath(); ctx.moveTo(10.8, -4.6); ctx.lineTo(15.6, -3.6); ctx.moveTo(10.8, 4.6); ctx.lineTo(15.6, 3.6); ctx.stroke(); // bonnet creases
        mirrors(ctx, 4.6, hw, p.shade);
        headlights(ctx, L / 2 - 0.4, hw, 1.6, 2.6);
        ctx.fillStyle = p.edge; ctx.fillRect(x0 + 0.4, -hw + 1.8, 1.2, 2.6); ctx.fillRect(x0 + 0.4, hw - 4.4, 1.2, 2.6);
      }
      break;
    }

    case 'van': {
      const R = [3, 5.5, 5.5, 3];
      fillRR(ctx, x0 + sx, -hw + sy, L, W, R, SHADOW);
      tyres(ctx, [-14, 11.5], hw, 6.4, 2.4);
      fillRR(ctx, x0, -hw, L, W, R, p.base); bodyOutline(ctx);
      poly(ctx, [10.4, -6.6, 15.4, -7.6, 15.4, 7.6, 10.4, 6.6], GLASS);
      fillRR(ctx, -18.6, -6.6, 29, 13.2, 2.2, p.roof);
      if (near) {
        ctx.strokeStyle = p.base; ctx.lineWidth = 0.9;
        ctx.beginPath();
        for (const x of [-12, -6, 0, 6]) { ctx.moveTo(x, -5.6); ctx.lineTo(x, 5.6); }
        ctx.stroke(); // roof ribs
        ctx.fillStyle = GLASS; ctx.fillRect(4, -8.4, 6, 1.2); ctx.fillRect(4, 7.2, 6, 1.2); // cab side windows
        ctx.fillStyle = GLINT; ctx.fillRect(11.4, -5.6, 0.9, 11.2);
        ctx.strokeStyle = p.shade; ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(x0 + 0.8, 0); ctx.lineTo(x0 + 1.8, 0); ctx.stroke(); // rear door split
        mirrors(ctx, 10.6, hw, p.shade);
        headlights(ctx, L / 2 - 0.4, hw, 1.6, 3);
      }
      break;
    }

    case 'bus': {
      const R = [3, 4.5, 4.5, 3];
      fillRR(ctx, x0 + sx * 1.3, -hw + sy * 1.3, L, W, R, SHADOW);
      tyres(ctx, [-27, 29], hw, 8, 2.6);
      fillRR(ctx, x0, -hw, L, W, R, p.base); bodyOutline(ctx);
      fillRR(ctx, -41.5, -7.6, 80, 15.2, 2.6, p.roof);
      // front windscreen and rear window
      fillRR(ctx, 39.6, -8.8, 3.4, 17.6, [0.8, 2, 2, 0.8], GLASS);
      ctx.fillStyle = GLASS; ctx.fillRect(x0 + 0.8, -6.4, 1.4, 12.8);
      if (near) {
        // side window strips with pillars
        ctx.fillStyle = GLASS;
        ctx.fillRect(-40, -9.6, 76, 1.6); ctx.fillRect(-40, 8, 76, 1.6);
        ctx.fillStyle = p.base;
        for (let x = -31; x < 36; x += 9) { ctx.fillRect(x, -9.6, 1.4, 1.6); ctx.fillRect(x, 8, 1.4, 1.6); }
        // roof hatches and AC unit
        fillRR(ctx, -32, -3.4, 8, 6.8, 1.2, p.shade);
        fillRR(ctx, 20, -3.4, 8, 6.8, 1.2, p.shade);
        fillRR(ctx, -12, -4.6, 18, 9.2, 2, mix(p.base, 255, 0.55));
        ctx.strokeStyle = p.shade; ctx.lineWidth = 0.7;
        ctx.beginPath(); for (const x of [-7, -3, 1]) { ctx.moveTo(x, -3.4); ctx.lineTo(x, 3.4); } ctx.stroke();
        ctx.fillStyle = GLINT; ctx.fillRect(40.4, -7, 0.9, 14);
        mirrors(ctx, 38, hw, p.edge);
        headlights(ctx, L / 2 - 0.3, hw, 1.4, 3);
      }
      break;
    }

    case 'goods': {
      // cargo box, coupling gap, then a lighter cab with its own windscreen
      fillRR(ctx, x0 + sx * 1.2, -hw + sy * 1.2, L, W, 3, SHADOW);
      tyres(ctx, [-22, -14.5, 21], hw, 6.4, 2.6);
      fillRR(ctx, -30, -10, 42, 20, 2.4, p.base); bodyOutline(ctx);
      ctx.fillStyle = TYRE; ctx.fillRect(12, -3.4, 2.4, 6.8);
      fillRR(ctx, 14, -9.2, 16, 18.4, [2.4, 5, 5, 2.4], p.roof); bodyOutline(ctx);
      fillRR(ctx, 24.6, -7.8, 3.4, 15.6, [0.8, 2, 2, 0.8], GLASS);
      if (near) {
        // tarpaulin ribs and tie-down edge
        ctx.strokeStyle = p.shade; ctx.lineWidth = 1;
        ctx.beginPath(); for (let x = -24; x <= 6; x += 7.5) { ctx.moveTo(x, -9); ctx.lineTo(x, 9); } ctx.stroke();
        ctx.strokeStyle = p.edge; ctx.lineWidth = 0.8;
        rr(ctx, -29, -9, 40, 18, 1.8); ctx.stroke();
        fillRR(ctx, 15.6, -6.8, 8, 13.6, 1.6, p.base); // cab roof panel
        ctx.fillStyle = GLINT; ctx.fillRect(25.4, -6, 0.9, 12);
        mirrors(ctx, 22.6, 9.2, p.edge);
        headlights(ctx, L / 2 - 0.4, 9.2, 1.4, 3);
      }
      break;
    }
  }
}

export function drawVehicle(ctx: Ctx, type: VType, x: number, y: number, a: number, detail: 'far' | 'near', over60 = false) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  // keep the light source fixed on screen: rotate the world shadow offset (1.2, 1.8) into the local frame
  const c = Math.cos(a), s = Math.sin(a);
  drawVehicleShape(ctx, type, detail, undefined, 1.2 * c + 1.8 * s, -1.2 * s + 1.8 * c);
  if (over60) {
    const { len, wid } = VT[type];
    rr(ctx, -len / 2 - 2.6, -wid / 2 - 2.6, len + 5.2, wid + 5.2, 5);
    ctx.strokeStyle = C.danger;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  ctx.restore();
}
