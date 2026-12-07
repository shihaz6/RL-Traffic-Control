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
  // The visible canvas, in the same coordinates as the drawing above.
  const box = { x0: -W / 2 - view.panX, x1: W / 2 - view.panX, y0: -H / 2 - view.panY, y1: H / 2 - view.panY };
  for (let a = 0; a < 4; a++) {
    drawApproachMarker(ctx, a, snap, geo, scale, box);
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
    // The controller may end green earlier, so this is the most it can last (≤).
    return { colour: SIGNAL_COLOR.green, text: `green ≤${Math.max(0, signal.max_green_s - t).toFixed(0)} s` };
  }
  if (snap.phase === 'yellow') {
    return { colour: SIGNAL_COLOR.yellow, text: `amber ${Math.max(0, signal.yellow_s - t).toFixed(0)} s` };
  }
  return { colour: SIGNAL_COLOR.red, text: `all red ${Math.max(0, signal.all_red_s - t).toFixed(0)} s` };
}

// One marker per arm, at its own stop line on the kerb side the drivers see
// (the left, in left-hand traffic): a signal lamp, and beside it a badge with
// the arm letter, the signal state, the vehicles waiting and any held outside.
// Sized in screen pixels, so it stays readable at every zoom level.
// `box` is the visible canvas in the same coordinates (pixels from the centre).
function drawApproachMarker(ctx, a, snap, geo, scale, box) {
  const lw = geo.lane_width_m;
  const approach = snap.approaches[a];
  const state = signalState(snap, a, geo.signal);
  const [lx, ly] = armToScreen(a, STOP_LINE_M + 1.2, 2 * lw + 1.8, scale);

  ctx.save();
  ctx.fillStyle = state.colour;
  ctx.beginPath();
  ctx.arc(lx, ly, Math.max(4, 0.9 * scale), 0, 2 * Math.PI);
  ctx.fill();

  // Each line is short; the box is sized to the widest, so no text is cut.
  const lines = [
    { text: `${ARM_LETTER[a]} ${state.text}`, font: '600 13px system-ui, sans-serif', colour: state.colour, lh: 18 },
    { text: String(approach.waiting), font: '700 26px system-ui, sans-serif', colour: '#e6e9ef', lh: 30 },
    { text: 'waiting', font: '12px system-ui, sans-serif', colour: '#8a93a6', lh: 15 },
  ];
  if (approach.outside) {
    lines.push({ text: `+${approach.outside} outside`, font: '600 12px system-ui, sans-serif', colour: '#f2c94c', lh: 15 });
  }
  let textW = 0;
  for (const line of lines) {
    ctx.font = line.font;
    textW = Math.max(textW, ctx.measureText(line.text).width);
  }
  const pad = 10;
  const w = Math.ceil(textW + 2 * pad);
  const h = 8 + lines.reduce((sum, line) => sum + line.lh, 0) + 6;

  // Where the badge goes. Preferred: beside the lamp, outward along the arm,
  // on the kerb side (the corner). If that would leave the canvas, flip it to
  // the other side of the arm, then to the inner side. Last resort: clamp it.
  const [ox, oy] = armToScreen(a, 1, 0, 1); // outward along the arm
  const [kx, ky] = armToScreen(a, 0, 1, 1); // across the arm, to the kerb side
  const along = Math.abs(ox) * w + Math.abs(oy) * h;
  const across = Math.abs(kx) * w + Math.abs(ky) * h;
  const gap = 6;
  const margin = 4;
  const fits = (cx, cy) =>
    cx - w / 2 >= box.x0 + margin && cx + w / 2 <= box.x1 - margin &&
    cy - h / 2 >= box.y0 + margin && cy + h / 2 <= box.y1 - margin;
  let cx = null;
  let cy = null;
  for (const [s1, s2] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    const tx = lx + s1 * ox * (along / 2) + s2 * kx * (across / 2 + gap);
    const ty = ly + s1 * oy * (along / 2) + s2 * ky * (across / 2 + gap);
    if (fits(tx, ty)) {
      cx = tx;
      cy = ty;
      break;
    }
  }
  if (cx === null) {
    // No placement fits (the canvas is very small): keep it on the canvas.
    cx = Math.min(Math.max(lx, box.x0 + margin + w / 2), box.x1 - margin - w / 2);
    cy = Math.min(Math.max(ly, box.y0 + margin + h / 2), box.y1 - margin - h / 2);
  }

  ctx.fillStyle = 'rgba(15, 18, 24, 0.92)';
  ctx.strokeStyle = '#262d3a';
  ctx.lineWidth = 1;
  roundRect(ctx, cx - w / 2, cy - h / 2, w, h, 8);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = cy - h / 2 + 8;
  for (const line of lines) {
    ctx.font = line.font;
    ctx.fillStyle = line.colour;
    ctx.fillText(line.text, cx, y + line.lh / 2);
    y += line.lh;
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

// Pose of a vehicle along its path through the junction. Positions are metres
// from the junction centre, in screen coordinates.
//
// The path runs from the stop line of its own arm (distance s < 0 is still on
// the approach), through the box along a curve, and out onto the outbound lane
// of the arm it leaves by. Left and right turns curve through the box; straight
// vehicles follow a line. The simulator does not give turning paths, so this is
// drawing only, chosen from each vehicle's arm, lane and movement.
function vehiclePath(v, geo) {
  const lw = geo.lane_width_m;
  const a = v.approach;
  const base = v.lane === 0 ? 1.5 * lw : 0.5 * lw; // inbound lane centre (left lane is the kerb lane)
  const exitArm = v.movement === 'left' ? (a + 1) % 4 : v.movement === 'right' ? (a + 3) % 4 : (a + 2) % 4;
  const dIn = [-Math.cos(ARM_ANGLE[a]), -Math.sin(ARM_ANGLE[a])]; // driving direction into the box
  const dOut = [Math.cos(ARM_ANGLE[exitArm]), Math.sin(ARM_ANGLE[exitArm])]; // leaving direction
  const p0 = armPoint(a, STOP_LINE_M, base + v.y);
  const p2 = armPoint(exitArm, STOP_LINE_M, -base); // outbound lane, mirrored across the median
  let p1;
  const cross = dIn[0] * dOut[1] - dIn[1] * dOut[0];
  if (Math.abs(cross) < 1e-6) {
    p1 = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2]; // straight through: the points are in line
  } else {
    // Corner where the entry lane meets the exit lane: the curve bends round it.
    const t = ((p2[0] - p0[0]) * dOut[1] - (p2[1] - p0[1]) * dOut[0]) / cross;
    p1 = [p0[0] + t * dIn[0], p0[1] + t * dIn[1]];
  }
  // Sample the curve so distances along it can be looked up.
  const N = 24;
  const pts = [];
  const cum = [0];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const u = 1 - t;
    pts.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
    if (i > 0) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  const curveLength = cum[N];
  return {
    // s = metres along the path from the stop line; returns position and unit direction.
    at(s) {
      if (s <= 0) {
        const [x, y] = armPoint(a, STOP_LINE_M - s, base + v.y);
        return { x, y, dx: dIn[0], dy: dIn[1] };
      }
      if (s >= curveLength) {
        const d = s - curveLength;
        return { x: p2[0] + dOut[0] * d, y: p2[1] + dOut[1] * d, dx: dOut[0], dy: dOut[1] };
      }
      let i = 1;
      while (cum[i] < s) i++;
      const f = (s - cum[i - 1]) / (cum[i] - cum[i - 1]);
      const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * f;
      const y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * f;
      const dx = pts[i][0] - pts[i - 1][0];
      const dy = pts[i][1] - pts[i - 1][1];
      const len = Math.hypot(dx, dy) || 1;
      return { x, y, dx: dx / len, dy: dy / len };
    },
  };
}

// Point (metres, screen coordinates) given in an arm's own frame.
function armPoint(a, x, y) {
  const c = Math.cos(ARM_ANGLE[a]);
  const s = Math.sin(ARM_ANGLE[a]);
  return [x * c - y * s, x * s + y * c];
}

function drawVehicle(ctx, v, geo, scale) {
  // The front bumper is v.x metres from the start of the approach, so
  // (v.x - approach_len) metres past the stop line. The body trails behind it.
  const front = v.x - geo.approach_length_m;
  const centre = front - v.length / 2;
  const pose = vehiclePath(v, geo).at(centre);
  const angle = Math.atan2(pose.dy, pose.dx);
  const w = v.width * scale;
  const l = v.length * scale;

  ctx.save();
  ctx.translate(pose.x * scale, pose.y * scale);
  ctx.rotate(angle);
  ctx.fillStyle = KIND_COLOR[v.kind] ?? '#ffffff';
  ctx.fillRect(-l / 2, -w / 2, l, w);
  // Lighter stripe at the front, the end the vehicle is heading towards.
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(l / 2 - Math.max(1, l * 0.18), -w / 2, Math.max(1, l * 0.18), w);
  if (v.wait > LONG_WAIT_S) {
    ctx.strokeStyle = '#ef476f';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-l / 2, -w / 2, l, w);
  }
  ctx.restore();
}
