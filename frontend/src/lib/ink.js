/**
 * Ink geometry and drawing. No DOM or React in here, so it can be tested
 * with plain `node --test`.
 *
 * All coordinates are in page units, whatever size the page is shown at: the
 * same ink has the same numbers on a laptop and on an iPad.
 */

/** A page is A4, like the PDF, at 96 units per inch. */
export const PAGE_WIDTH = 794;
export const PAGE_HEIGHT = 1123;

/** The page's size: fixed, but stretched to show ink from before it was, which could be anywhere. */
export function pageSize(strokes) {
  const { x1, y1 } = boundingBox(strokes);
  return { width: Math.max(PAGE_WIDTH, x1), height: Math.max(PAGE_HEIGHT, y1) };
}

/** Width of a segment drawn with this pen at this pressure. A mouse reports 0.5. */
export function segmentWidth(width, pressure) {
  return width * (0.5 + Math.min(Math.max(pressure, 0), 1));
}

const WIDTH_STEP = 0.125; // page units: a smaller change of width can't be seen

const middle = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, pressure: (a.pressure + b.pressure) / 2 });
const startOfCurve = (points, i) => (i <= 1 ? points[0] : middle(points[i - 1], points[i]));

/**
 * Draw a stroke as curves, one around each point: from halfway the point
 * before it to halfway the one after, so that they join smoothly. The curve
 * around the last point is a straight end up to it.
 *
 * While writing, only the curves around points `from` up to `to` are drawn.
 * All but the last never change when more points come: see `tipPath`.
 */
export function drawStroke(ctx, stroke, from = 1, to = stroke.points.length) {
  const { points, color } = stroke;
  if (points.length === 1 && to === 1) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(points[0].x, points[0].y, segmentWidth(stroke.width, points[0].pressure) / 2, 0, 2 * Math.PI);
    ctx.fill();
    return;
  }
  if (from >= to) return;
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  let width = null;
  for (let i = from; i < to; i += 1) {
    const a = startOfCurve(points, i);
    const c = points[i];
    const b = i === points.length - 1 ? c : middle(c, points[i + 1]);
    // The point at u when v = u, and the control point of the part from u to v.
    const x = (u, v) => (1 - u) * (1 - v) * a.x + (u + v - 2 * u * v) * c.x + u * v * b.x;
    const y = (u, v) => (1 - u) * (1 - v) * a.y + (u + v - 2 * u * v) * c.y + u * v * b.y;
    const first = segmentWidth(stroke.width, a.pressure);
    const change = segmentWidth(stroke.width, b.pressure) - first;
    const parts = Math.max(1, Math.ceil(Math.abs(change) / WIDTH_STEP));
    for (let k = 0; k < parts; k += 1) {
      const u = k / parts;
      const v = (k + 1) / parts;
      const next = Math.max(1, Math.round((first + change * (u + v) / 2) / WIDTH_STEP)) * WIDTH_STEP;
      if (next !== width) { // a canvas path has one width
        if (width !== null) ctx.stroke();
        width = next;
        ctx.lineWidth = width;
        ctx.beginPath();
        ctx.moveTo(x(u, u), y(u, u));
      }
      ctx.quadraticCurveTo(x(u, v), y(u, v), x(v, v), y(v, v));
    }
  }
  ctx.stroke();
}

/** SVG path data for the end of a stroke that is being written, to fill: it is bent once the next point comes. */
export function tipPath({ points, width }) {
  const a = startOfCurve(points, points.length - 1);
  const b = points[points.length - 1];
  const along = Math.atan2(b.y - a.y, b.x - a.x);
  const edge = (p, side) => {
    const r = segmentWidth(width, p.pressure) / 2;
    const [x, y] = [p.x - side * r * Math.sin(along), p.y + side * r * Math.cos(along)];
    return { r: r.toFixed(3), at: `${x.toFixed(2)} ${y.toFixed(2)}` };
  };
  const [a1, a2, b2, b1] = [edge(a, 1), edge(a, -1), edge(b, -1), edge(b, 1)];
  return `M${a1.at}A${a1.r} ${a1.r} 0 0 1 ${a2.at}L${b2.at}A${b2.r} ${b2.r} 0 0 1 ${b1.at}Z`;
}

const boxes = new WeakMap(); // a stroke's points never change once it is finished

/** The box around a finished stroke with its thickness, worked out once. */
export function strokeBox(stroke) {
  let box = boxes.get(stroke);
  if (!box) {
    const { x0, y0, x1, y1 } = boundingBox([stroke]);
    box = { x0: x0 - stroke.width, y0: y0 - stroke.width, x1: x1 + stroke.width, y1: y1 + stroke.width };
    boxes.set(stroke, box);
  }
  return box;
}

export const overlap = (a, b) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;

/** The box around boxes. */
export function around(list) {
  return {
    x0: Math.min(...list.map((box) => box.x0)), y0: Math.min(...list.map((box) => box.y0)),
    x1: Math.max(...list.map((box) => box.x1)), y1: Math.max(...list.map((box) => box.y1)),
  };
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

/** Ids of every stroke an eraser touches on its way from one place to another. */
export function strokesAlong(strokes, from, to, radius) {
  const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / radius);
  const places = Array.from({ length: steps + 1 }, (_, i) => {
    const t = steps && i / steps;
    return { x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) };
  });
  const reach = ({ x, y }) => ({ x0: x - radius, y0: y - radius, x1: x + radius, y1: y + radius });
  const path = around([reach(from), reach(to)]);
  return strokes.filter((stroke) => {
    const box = strokeBox(stroke);
    return overlap(box, path) && places.some((at) => overlap(box, reach(at)) && strokeIsNear(stroke, at.x, at.y, radius));
  }).map((stroke) => stroke.id);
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
