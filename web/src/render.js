// Top-down drawing of the junction on a canvas.
//
// Each approach ("arm") is drawn in its own rotated frame. In that frame:
//   x = metres outward from the junction centre (towards the arm's far end),
//   y = metres to the LEFT of a driver who is heading into the junction.
//
// Left-hand traffic. Each arm is a two-way road with the median at y = 0.
//   inbound carriageway  y in [0, 2W]   (drivers heading into the junction)
//     lane 0, the left-turn lane, is the kerb lane  at y = +1.5W
//     lane 1, the right-turn lane, is next to median at y = +0.5W
//   outbound carriageway y in [-2W, 0]  (drawn, no traffic is simulated on it)
// W is the lane width in metres.

// Distance from the junction centre to each stop line, metres.
export const STOP_LINE_M = 8;

// Metres from the centre to the edge of the default ("fit") view. The view
// is then scaled to the canvas, so it fills whatever size the panel is.
export const FIT_EXTENT_M = 60;

// Vehicle colours by type. Exported so the page can draw a legend.
export const KIND_COLOR = {
  motorcycle: '#f2c94c',
  three_wheeler: '#f2994a',
  car: '#56ccf2',
  van: '#9b8aff',
  mini_bus: '#6fcf97',
  large_bus: '#27ae60',
  light_goods: '#bb6bd9',
  medium_goods: '#d46ab6',
  heavy_goods: '#eb5757',
};

// Outward direction of each arm, in screen coordinates (y points down).
// Index 0 = North (top of the screen), 1 = East, 2 = South, 3 = West.
const ARM_ANGLE = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
const ARM_LETTER = ['N', 'E', 'S', 'W'];

const SIGNAL_COLOR = { green: '#3ddc84', yellow: '#ffd166', red: '#ef476f' };

// Vehicles waiting longer than this (seconds) get a red outline.
const LONG_WAIT_S = 60;

/**
 * Draw one frame of the junction.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} snap   parsed JSON snapshot from the simulator
 * @param {object} geo    { approach_length_m, lane_width_m, signal: { yellow_s, all_red_s, max_green_s } }
 * @param {object} [view] { zoom: 1 = fit, panX, panY: canvas pixels from the centre }
 */
export function drawJunction(ctx, snap, geo, view = { zoom: 1, panX: 0, panY: 0 }) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const extent = geo.approach_length_m + 12; // metres drawn from the centre to an arm's end
  const scale = (Math.min(W, H) / (2 * FIT_EXTENT_M)) * view.zoom; // pixels per metre
  const lw = geo.lane_width_m;
  const road = 4 * lw; // full road width in metres: two inbound and two outbound lanes

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#0f1218';
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  ctx.translate(W / 2 + view.panX, H / 2 + view.panY);

  // Arms (roads), junction box and markings.
  for (let a = 0; a < 4; a++) {
    ctx.save();
    ctx.rotate(ARM_ANGLE[a]);
    ctx.fillStyle = '#2a303c';
    ctx.fillRect(0, (-road / 2) * scale, extent * scale, road * scale);
    // Median (solid) between the two directions, from the box edge outwards.
    ctx.strokeStyle = '#8a93a6';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(STOP_LINE_M * scale, 0);
    ctx.lineTo(extent * scale, 0);
    ctx.stroke();
    // Dashed lane dividers: one between the two inbound lanes, one between the two outbound lanes.
    ctx.strokeStyle = '#596274';
    ctx.setLineDash([8, 8]);
    for (const y of [lw, -lw]) {
      ctx.beginPath();
      ctx.moveTo(STOP_LINE_M * scale, y * scale);
      ctx.lineTo(extent * scale, y * scale);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    // Kerb lines on both outer edges.
    ctx.strokeStyle = '#4a5263';
    ctx.lineWidth = 1;
    for (const y of [road / 2, -road / 2]) {
      ctx.beginPath();
      ctx.moveTo(STOP_LINE_M * scale, y * scale);
      ctx.lineTo(extent * scale, y * scale);
      ctx.stroke();
    }
    // Stop line, across the inbound carriageway only.
    ctx.strokeStyle = '#e6e9ef';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(STOP_LINE_M * scale, 0);
    ctx.lineTo(STOP_LINE_M * scale, 2 * lw * scale);
    ctx.stroke();
    ctx.restore();
  }
  // Junction box in the middle.
  ctx.fillStyle = '#2a303c';
  ctx.fillRect(-STOP_LINE_M * scale, -STOP_LINE_M * scale, 2 * STOP_LINE_M * scale, 2 * STOP_LINE_M * scale);

  // Vehicles.
  for (const v of snap.vehicles) {
    drawVehicle(ctx, v, geo, scale);
  }

  // Signal and badge last, so a vehicle never covers a signal or a count.
  for (let a = 0; a < 4; a++) {
    drawApproachMarker(ctx, a, snap, geo, scale);
  }

  ctx.restore();
}

// Screen offset (pixels from the junction centre) of a point given in an arm's frame.
function armToScreen(a, x, y, scale) {
  const c = Math.cos(ARM_ANGLE[a]);
  const s = Math.sin(ARM_ANGLE[a]);
  return [(x * c - y * s) * scale, (x * s + y * c) * scale];
}

// What an approach's signal shows, and how long is left in that phase.
// The core keeps `green` on the old approach through amber and all-red, so only
// the approach named by snap.green can show anything other than red.
function signalState(snap, a, signal) {
  if (snap.green !== a) return { colour: SIGNAL_COLOR.red, text: 'red' };
  const t = snap.time_in_phase;
  if (snap.phase === 'green') {
    // The controller may end green earlier, so this is the most it can last.
    return { colour: SIGNAL_COLOR.green, text: `green: up to ${Math.max(0, signal.max_green_s - t).toFixed(0)} s left` };
  }
  if (snap.phase === 'yellow') {
    return { colour: SIGNAL_COLOR.yellow, text: `amber: ${Math.max(0, signal.yellow_s - t).toFixed(0)} s left` };
  }
  return { colour: SIGNAL_COLOR.red, text: `all red: ${Math.max(0, signal.all_red_s - t).toFixed(0)} s left` };
}

// One marker per arm, at its own stop line on the kerb side the drivers see
// (the left, in left-hand traffic): a signal lamp, and beside it a badge with
// the arm letter, the signal state, the vehicles waiting and any held outside.
// Sized in screen pixels, so it stays readable at every zoom level.
function drawApproachMarker(ctx, a, snap, geo, scale) {
  const lw = geo.lane_width_m;
  const approach = snap.approaches[a];
  const state = signalState(snap, a, geo.signal);
  const [lx, ly] = armToScreen(a, STOP_LINE_M + 1.2, 2 * lw + 1.8, scale);

  ctx.save();
  ctx.fillStyle = state.colour;
  ctx.beginPath();
  ctx.arc(lx, ly, Math.max(4, 0.9 * scale), 0, 2 * Math.PI);
  ctx.fill();

  // Badge in the corner beside the arm: it starts at the lamp, runs outward
  // along the arm and sits just outside the kerb, so it never covers a road.
  const [ox, oy] = armToScreen(a, 1, 0, 1); // outward along the arm
  const [kx, ky] = armToScreen(a, 0, 1, 1); // across the arm, to the kerb side
  ctx.font = '11px system-ui, sans-serif';
  const top = `${ARM_LETTER[a]} · ${state.text}`;
  const w = Math.max(96, ctx.measureText(top).width + 16);
  const h = approach.outside ? 60 : 44;
  const alongExtent = Math.abs(ox) * w + Math.abs(oy) * h;
  const kerbExtent = Math.abs(kx) * w + Math.abs(ky) * h;
  const cx = lx + ox * (alongExtent / 2) + kx * (kerbExtent / 2 + 6);
  const cy = ly + oy * (alongExtent / 2) + ky * (kerbExtent / 2 + 6);

  ctx.fillStyle = 'rgba(15, 18, 24, 0.92)';
  ctx.strokeStyle = '#262d3a';
  ctx.lineWidth = 1;
  roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 8);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = state.colour;
  ctx.fillText(top, cx, cy - h / 2 + 12);
  ctx.fillStyle = '#e6e9ef';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.fillText(String(approach.waiting), cx - 14, cy + 2);
  ctx.fillStyle = '#8a93a6';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('waiting', cx + 22, cy + 2);
  if (approach.outside) {
    ctx.fillStyle = '#f2c94c';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(`+${approach.outside} outside`, cx, cy + h / 2 - 10);
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawVehicle(ctx, v, geo, scale) {
  const lw = geo.lane_width_m;
  // Front bumper is `q_front` metres outward from the centre. Negative inside the box.
  const qFront = STOP_LINE_M + (geo.approach_length_m - v.x);
  const qCentre = qFront + v.length / 2;
  // Inbound lanes: lane 0 (kerb, left) at +1.5 W, lane 1 (median side) at +0.5 W.
  const lateral = (v.lane === 0 ? 1.5 * lw : 0.5 * lw) + v.y;

  ctx.save();
  ctx.rotate(ARM_ANGLE[v.approach]);
  const cx = qCentre * scale;
  const cy = lateral * scale;
  const w = v.width * scale;
  const l = v.length * scale;
  ctx.fillStyle = KIND_COLOR[v.kind] ?? '#ffffff';
  ctx.fillRect(cx - l / 2, cy - w / 2, l, w);
  // Lighter stripe at the front (the end nearest the centre).
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(cx - l / 2, cy - w / 2, Math.max(1, l * 0.18), w);
  if (v.wait > LONG_WAIT_S) {
    ctx.strokeStyle = '#ef476f';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(cx - l / 2, cy - w / 2, l, w);
  }
  ctx.restore();
}
