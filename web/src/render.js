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

const SIGNAL_COLOR = { green: '#3ddc84', yellow: '#ffd166', all_red: '#ef476f' };

// Vehicles waiting longer than this (seconds) get a red outline.
const LONG_WAIT_S = 60;

/**
 * Draw one frame of the junction.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} snap   parsed JSON snapshot from the simulator
 * @param {object} geo    { approach_length_m, lane_width_m }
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

  // Signal lights, on the right-hand side of each arm (as seen by drivers).
  for (let a = 0; a < 4; a++) {
    const approachGreen = snap.green === a;
    const colour = !approachGreen
      ? SIGNAL_COLOR.all_red
      : SIGNAL_COLOR[snap.phase] ?? SIGNAL_COLOR.all_red;
    ctx.save();
    ctx.rotate(ARM_ANGLE[a]);
    const x = (STOP_LINE_M + 3) * scale;
    const y = (-road / 2 - 2.5) * scale;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(4, 1.1 * scale), 0, 2 * Math.PI);
    ctx.fill();
    ctx.restore();
  }

  // Arm labels.
  ctx.fillStyle = '#8a93a6';
  ctx.font = '13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const labelAt = [
    [0, -(extent - 4) * scale],
    [(extent - 4) * scale, 0],
    [0, (extent - 4) * scale],
    [-(extent - 4) * scale, 0],
  ];
  ['N', 'E', 'S', 'W'].forEach((text, a) => ctx.fillText(text, labelAt[a][0], labelAt[a][1]));

  // Queue badge beside each arm, on the kerb side of its inbound lanes.
  for (let a = 0; a < 4; a++) {
    const approach = snap.approaches[a];
    const [x, y] = armToScreen(a, STOP_LINE_M + 6, 2 * lw + 5, scale);
    drawQueueBadge(ctx, x, y, approach.waiting, approach.outside);
  }

  // Vehicles.
  for (const v of snap.vehicles) {
    drawVehicle(ctx, v, geo, scale);
  }

  ctx.restore();
}

// Screen offset (pixels from the junction centre) of a point given in an arm's frame.
function armToScreen(a, x, y, scale) {
  const c = Math.cos(ARM_ANGLE[a]);
  const s = Math.sin(ARM_ANGLE[a]);
  return [(x * c - y * s) * scale, (x * s + y * c) * scale];
}

// A large, upright number of vehicles waiting, with the count held outside.
// Sized in screen pixels so it stays readable at every zoom level.
function drawQueueBadge(ctx, x, y, waiting, outside) {
  const w = 74;
  const h = outside ? 60 : 46;
  ctx.save();
  ctx.fillStyle = 'rgba(15, 18, 24, 0.9)';
  ctx.strokeStyle = '#262d3a';
  ctx.lineWidth = 1;
  roundRect(ctx, x - w / 2, y - h / 2, w, h, 8);
  ctx.fill();
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6e9ef';
  ctx.font = '700 24px system-ui, sans-serif';
  ctx.fillText(String(waiting), x, y - (outside ? 11 : 8));
  ctx.fillStyle = '#8a93a6';
  ctx.font = '11px system-ui, sans-serif';
  ctx.fillText('waiting', x, y + (outside ? 4 : 8));
  if (outside) {
    ctx.fillStyle = '#f2c94c';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(`+${outside} outside`, x, y + 19);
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
