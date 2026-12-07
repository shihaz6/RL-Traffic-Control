// Top-down drawing of the junction on a canvas.
//
// Each approach ("arm") is drawn in its own rotated frame. In that frame:
//   x = metres outward from the junction centre (towards the arm's far end),
//   y = metres to the LEFT of a driver who is heading into the junction.
// So lane 0 (left-turn lane) sits on the left (+y) and lane 1 on the right (-y),
// as in left-hand traffic.

// Distance from the junction centre to each stop line, metres.
export const STOP_LINE_M = 8;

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
 */
export function drawJunction(ctx, snap, geo) {
  const W = ctx.canvas.width;
  const H = ctx.canvas.height;
  const extent = Math.min(geo.approach_length_m + 12, 75); // zoomed-in view around the junction
  const scale = Math.min(W, H) / (2 * extent); // pixels per metre
  const road = 2 * geo.lane_width_m; // road width in metres (two lanes)

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, W, H);
  // Subtle night-city grid.
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.04)';
  ctx.lineWidth = 1;
  const gridStep = 32;
  ctx.beginPath();
  for (let gx = 0; gx < W; gx += gridStep) {
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
  }
  for (let gy = 0; gy < H; gy += gridStep) {
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
  }
  ctx.stroke();

  ctx.save();
  ctx.translate(W / 2, H / 2);

  // Corner city blocks (4 quadrants) for a rich top-down urban look.
  const blockStart = (STOP_LINE_M + 5) * scale;
  const blockSize = (extent - STOP_LINE_M - 8) * scale;
  const corners = [
    [-blockStart - blockSize, -blockStart - blockSize],
    [blockStart, -blockStart - blockSize],
    [blockStart, blockStart],
    [-blockStart - blockSize, blockStart],
  ];
  for (const [bx, by] of corners) {
    ctx.fillStyle = 'rgba(20, 27, 40, 0.85)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.fillRect(bx, by, blockSize, blockSize);
    ctx.strokeRect(bx, by, blockSize, blockSize);
    // Inner building footprint.
    const pad = blockSize * 0.18;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.7)';
    ctx.fillRect(bx + pad, by + pad, blockSize - 2 * pad, blockSize - 2 * pad);
  }

  // Arms (roads), junction box and markings.
  for (let a = 0; a < 4; a++) {
    ctx.save();
    ctx.rotate(ARM_ANGLE[a]);
    ctx.fillStyle = '#2a303c';
    ctx.fillRect(0, (-road / 2) * scale, extent * scale, road * scale);
    // Centre line (dashed), from the box edge outwards.
    ctx.strokeStyle = '#596274';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(STOP_LINE_M * scale, 0);
    ctx.lineTo(extent * scale, 0);
    ctx.stroke();
    ctx.setLineDash([]);
    // Road edge curbs.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(STOP_LINE_M * scale, (-road / 2) * scale);
    ctx.lineTo(extent * scale, (-road / 2) * scale);
    ctx.moveTo(STOP_LINE_M * scale, (road / 2) * scale);
    ctx.lineTo(extent * scale, (road / 2) * scale);
    ctx.stroke();
    // Crosswalk stripes just before the stop line.
    ctx.fillStyle = 'rgba(230, 233, 239, 0.35)';
    const stripeCount = 5;
    const stripeStep = (road * scale) / stripeCount;
    for (let s = 0; s < stripeCount; s++) {
      ctx.fillRect((STOP_LINE_M - 1.6) * scale, (-road / 2) * scale + s * stripeStep + 2, 1.1 * scale, stripeStep - 4);
    }
    // Stop line.
    ctx.strokeStyle = '#e6e9ef';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(STOP_LINE_M * scale, (-road / 2) * scale);
    ctx.lineTo(STOP_LINE_M * scale, (road / 2) * scale);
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
    ctx.shadowColor = colour;
    ctx.shadowBlur = 18;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(4.5, 1.2 * scale), 0, 2 * Math.PI);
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

  // Vehicles.
  for (const v of snap.vehicles) {
    drawVehicle(ctx, v, geo, scale);
  }

  ctx.restore();
}

function drawVehicle(ctx, v, geo, scale) {
  const road = geo.lane_width_m;
  // Front bumper is `q_front` metres outward from the centre. Negative inside the box.
  const qFront = STOP_LINE_M + (geo.approach_length_m - v.x);
  const qCentre = qFront + v.length / 2;
  // Lane 0 is on the left (+y), lane 1 on the right (-y).
  const lateral = (v.lane === 0 ? road / 2 : -road / 2) + v.y;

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
