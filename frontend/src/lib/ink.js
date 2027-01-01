/**
 * Ink geometry and drawing. No DOM or React in here, so it can be tested
 * with plain `node --test`.
 *
 * All coordinates are in page units, whatever size the page is shown at: the
 * same ink has the same numbers on a laptop and on an iPad.
 */

/** A page is US Letter, like the PDF, at 96 units per inch. */
export const PAGE_WIDTH = 816;
export const PAGE_HEIGHT = 1056;

/** The page's size: fixed, but stretched to show ink from before it was, which could be anywhere. */
export function pageSize(strokes) {
  const { x1, y1 } = boundingBox(strokes);
  return { width: Math.max(PAGE_WIDTH, x1), height: Math.max(PAGE_HEIGHT, y1) };
}

/** Width of a segment drawn with this pen at this pressure. A mouse reports 0.5. */
export function segmentWidth(width, pressure) {
  return width * (0.5 + Math.min(Math.max(pressure, 0), 1));
}

export function drawSegment(ctx, stroke, from, to) {
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = segmentWidth(stroke.width, to.pressure);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

export function drawStroke(ctx, stroke) {
  const { points } = stroke;
  if (points.length === 1) {
    ctx.fillStyle = stroke.color;
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, segmentWidth(stroke.width, points[0].pressure) / 2, 0, 2 * Math.PI);
    ctx.fill();
    return;
  }
  for (let i = 1; i < points.length; i += 1) drawSegment(ctx, stroke, points[i - 1], points[i]);
}

function distanceToSegment(px, py, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.min(1, Math.max(0, ((px - a.x) * dx + (py - a.y) * dy) / lengthSquared));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/** Does the stroke pass within `radius` of the point? */
export function strokeIsNear(stroke, x, y, radius) {
  const reach = radius + stroke.width;
  const { points } = stroke;
  if (points.length === 1) return Math.hypot(x - points[0].x, y - points[0].y) <= reach;
  for (let i = 1; i < points.length; i += 1) {
    if (distanceToSegment(x, y, points[i - 1], points[i]) <= reach) return true;
  }
  return false;
}

/** Ids of every stroke the eraser touches at (x, y). */
export function strokesAt(strokes, x, y, radius) {
  return strokes.filter((stroke) => strokeIsNear(stroke, x, y, radius)).map((stroke) => stroke.id);
}

export function boundingBox(strokes) {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const stroke of strokes) {
    for (const p of stroke.points) {
      if (p.x < x0) x0 = p.x;
      if (p.y < y0) y0 = p.y;
      if (p.x > x1) x1 = p.x;
      if (p.y > y1) y1 = p.y;
    }
  }
  return strokes.length ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: 0, y1: 0 };
}

/** SVG path data for a stroke (used to preview sketches in the typeset pane). */
export function strokePath(stroke) {
  return stroke.points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("");
}

let counter = 0;
export function newStrokeId() {
  counter += 1;
  return `s-${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 6)}`;
}
