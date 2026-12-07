// Small line charts drawn directly on a canvas (no charting library).

const PAD = { left: 56, right: 14, top: 30, bottom: 26 };

/**
 * Draw a line chart.
 * @param {HTMLCanvasElement} canvas
 * @param {object} opts
 *   title:  text at the top
 *   series: [{ label, color, points: [[t, value], ...] }]
 */
export function drawChart(canvas, { title, series }) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#171c26';
  ctx.fillRect(0, 0, W, H);

  // Scales: time from 0 to the latest point, value from 0 to a round maximum.
  let tMax = 60;
  let vMax = 0;
  for (const s of series) {
    for (const [t, v] of s.points) {
      if (t > tMax) tMax = t;
      if (v > vMax) vMax = v;
    }
  }
  const vTop = niceCeil(vMax);
  // Counts (vehicles) are shown without decimals; other values with one.
  const integers = series.every((s) => s.points.every(([, v]) => Number.isInteger(v)));
  const format = (v) => (integers ? v.toFixed(0) : formatValue(v));
  const x = (t) => PAD.left + (t / tMax) * plotW;
  const y = (v) => PAD.top + plotH - (v / vTop) * plotH;

  // Title.
  ctx.fillStyle = '#e6e9ef';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, PAD.left, 14);

  // Grid and value labels.
  ctx.font = '13px system-ui, sans-serif';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 4; i++) {
    const v = (vTop * i) / 4;
    const py = y(v);
    ctx.strokeStyle = '#262d3a';
    ctx.beginPath();
    ctx.moveTo(PAD.left, py);
    ctx.lineTo(W - PAD.right, py);
    ctx.stroke();
    ctx.fillStyle = '#8a93a6';
    ctx.fillText(format(v), PAD.left - 6, py);
  }
  // Time labels along the bottom (in minutes).
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const minutes = tMax / 60;
  const step = minutes > 30 ? 10 : minutes > 10 ? 5 : minutes > 4 ? 2 : 1;
  for (let m = 0; m <= minutes + 1e-9; m += step) {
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

// Round a value up to a "nice" axis maximum (1, 2, 2.5, 5 times a power of ten).
function niceCeil(v) {
  if (v <= 0) return 1;
  const exp = Math.floor(Math.log10(v));
  const base = 10 ** exp;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * base >= v) return m * base;
  }
  return 10 * base;
}

function formatValue(v) {
  if (Math.abs(v) >= 100) return v.toFixed(0);
  if (Math.abs(v) >= 10) return v.toFixed(1);
  return v.toFixed(1);
}
