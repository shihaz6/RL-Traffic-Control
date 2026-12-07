// Small line charts drawn directly on a canvas (no charting library).

const PAD = { left: 56, right: 14, top: 30, bottom: 26 };

// Minutes the time axis may step by. The axis grows with the run, and always
// shows at most six labels.
const MINUTE_STEPS = [1, 2, 5, 10, 15, 20, 30, 60];

/**
 * Draw a line chart.
 * @param {HTMLCanvasElement} canvas
 * @param {object} opts
 *   title:    text at the top
 *   series:   [{ label, color, points: [[t_seconds, value], ...] }]
 *   minTop:   the value axis always reaches at least this (for example 5 counts, 10 s)
 *   integers: label and show whole numbers only (counts of vehicles)
 */
export function drawChart(canvas, { title, series, minTop = 5, integers = false }) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#171c26';
  ctx.fillRect(0, 0, W, H);

  let tLatest = 0;
  let vMax = 0;
  for (const s of series) {
    for (const [t, v] of s.points) {
      if (t > tLatest) tLatest = t;
      if (v > vMax) vMax = v;
    }
  }

  // Value axis: a round step, from 0 to a round top that is never below minTop.
  const top = Math.max(vMax, minTop);
  let step = niceStep(top, 4);
  if (integers && step < 1) step = 1;
  const vTop = Math.ceil(top / step - 1e-9) * step;
  const decimals = step >= 1 ? 0 : Math.ceil(-Math.log10(step));
  const format = (v) => (integers ? String(Math.round(v)) : v.toFixed(decimals));
  const ticks = [];
  for (let k = 0; k * step <= vTop + 1e-9; k++) ticks.push(Number((k * step).toFixed(10)));

  // Time axis: whole minutes, at least 5, growing with the run to 60 min and beyond.
  const minutesNeeded = Math.max(5, Math.ceil(tLatest / 60));
  const minuteStep = MINUTE_STEPS.find((s) => Math.ceil(minutesNeeded / s) <= 6) ?? 60;
  const tMinutes = Math.ceil(minutesNeeded / minuteStep) * minuteStep;
  const tMax = tMinutes * 60;

  const x = (t) => PAD.left + (t / tMax) * plotW;
  const y = (v) => PAD.top + plotH - (v / vTop) * plotH;

  // Title.
  ctx.fillStyle = '#e6e9ef';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, PAD.left, 14);

  // Grid and value labels: one label per tick, each value shown once.
  ctx.font = '13px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (const v of ticks) {
    const py = y(v);
    ctx.strokeStyle = '#262d3a';
    ctx.beginPath();
    ctx.moveTo(PAD.left, py);
    ctx.lineTo(W - PAD.right, py);
    ctx.stroke();
    ctx.fillStyle = '#8a93a6';
    ctx.fillText(format(v), PAD.left - 6, py);
  }
  // Time labels along the bottom, in whole minutes.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let m = 0; m <= tMinutes; m += minuteStep) {
    // The last label sits on the right edge: right-align it so it is not cut off.
    ctx.textAlign = m === tMinutes ? 'right' : 'center';
    ctx.fillText(`${m} min`, x(m * 60), PAD.top + plotH + 6);
  }

  // Lines and legend.
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let legendX = W - PAD.right;
  const legendItems = [];
  for (const s of series) {
    if (s.points.length === 0) continue;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    s.points.forEach(([t, v], i) => {
      if (i === 0) ctx.moveTo(x(t), y(v));
      else ctx.lineTo(x(t), y(v));
    });
    ctx.stroke();
    const last = s.points[s.points.length - 1][1];
    legendItems.push(`${s.label}: ${format(last)}`);
    legendItems.push(s.color);
  }
  // Legend along the top right, one entry per series. Walk backwards so the
  // first series ends up leftmost.
  ctx.font = '13px system-ui, sans-serif';
  for (let i = legendItems.length - 2; i >= 0; i -= 2) {
    const text = legendItems[i];
    const color = legendItems[i + 1];
    const width = ctx.measureText(text).width;
    legendX -= width + 22;
    ctx.fillStyle = color;
    ctx.fillRect(legendX, 9, 10, 10);
    ctx.fillStyle = '#e6e9ef';
    ctx.fillText(text, legendX + 14, 14);
  }
}

// A round step (1, 2 or 5 times a power of ten) giving about `count` intervals over `range`.
function niceStep(range, count) {
  const raw = range / count;
  const base = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) {
    if (m * base >= raw - 1e-12) return m * base;
  }
  return 10 * base;
}
