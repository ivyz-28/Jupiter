/**
 * Snapping a roughly drawn shape to a clean line, box or ellipse. Page units.
 * Anything else is left as it was drawn.
 */
import { boundingBox } from "./ink.js";

const SMALLEST = 12; // page units: less than this is a dot or a mark, not a shape
const SAMPLES = 64;
const DEGREE = Math.PI / 180;
const PRESSURE = 0.5;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const lengthOf = (points) => points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);
const turned = ({ x, y }, angle) => ({
  x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle),
});
const hundredths = (value) => Math.round(value * 100) / 100;

/** The clean version of a stroke that looks like a line, a box or an ellipse, or null. */
export function snapShape(points) {
  const box = boundingBox([{ points }]);
  if (Math.hypot(box.x1 - box.x0, box.y1 - box.y0) < SMALLEST) return null;
  const path = smoothed(evenly(points, SAMPLES));
  const clean = snapLine(path) ?? snapClosed(path);
  return clean && clean.map(({ x, y }) => ({ x: hundredths(x), y: hundredths(y), pressure: PRESSURE }));
}

/** As many points at equal distances along the stroke: where the pen was slow there are more of them. */
function evenly(points, count) {
  const step = lengthOf(points) / (count - 1);
  const result = [points[0]];
  let walked = 0;
  for (let i = 1; i < points.length; i += 1) {
    const [a, b] = [points[i - 1], points[i]];
    const length = distance(a, b);
    while (walked + length >= result.length * step && result.length < count) {
      const t = length === 0 ? 0 : (result.length * step - walked) / length;
      result.push({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) });
    }
    walked += length;
  }
  return result;
}

/** Without the shaking of the hand. */
function smoothed(path) {
  return path.map((p, i) => {
    if (i === 0 || i === path.length - 1) return p;
    return { x: (path[i - 1].x + p.x + path[i + 1].x) / 3, y: (path[i - 1].y + p.y + path[i + 1].y) / 3 };
  });
}

function snapLine(path) {
  const [a, b] = [path[0], path[path.length - 1]];
  const length = distance(a, b);
  if (length < SMALLEST || length < 0.85 * lengthOf(path)) return null;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const level = path.map((p) => turned(p, -angle)); // the line lies flat
  const height = mean(level.map((p) => p.y));
  if (level.some((p) => Math.abs(p.y - height) > 0.08 * length + 1)) return null;
  const straight = Math.round(angle / (90 * DEGREE)) * 90 * DEGREE;
  const middle = turned({ x: (level[0].x + level[level.length - 1].x) / 2, y: height }, angle);
  const along = turned({ x: length / 2, y: 0 }, Math.abs(angle - straight) <= 5 * DEGREE ? straight : angle);
  return [{ x: middle.x - along.x, y: middle.y - along.y }, { x: middle.x + along.x, y: middle.y + along.y }];
}

function snapClosed(path) {
  const loop = closedPart(path);
  if (!loop) return null;
  const angle = leanOf(loop);
  const upright = (p) => turned(p, -angle);
  const flat = loop.map(upright);
  const { x0, y0, x1, y1 } = boundingBox([{ points: flat }]);
  const reach = [(x1 - x0) / 2, (y1 - y0) / 2];
  if (Math.min(...reach) < Math.max(2, 0.05 * Math.max(...reach))) return null; // a line drawn back and forth
  const [shape] = [fitBox(flat, { x0, y0, x1, y1 }), fitEllipse(flat, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, ...reach)]
    .map((fit) => ({ ...fit, off: mean(flat.map(fit.error)) }))
    .filter(({ off, error, around }) => off < 0.1 && Math.abs(lengthOf(flat) / around - 1) < 0.2
      && path.every((p) => error(upright(p)) < 0.25)) // the ends outside the loop too
    .sort((a, b) => a.off - b.off);
  if (!shape) return null;
  const centre = turned(shape.centre, angle);
  const level = Math.abs(angle) <= 8 * DEGREE ? 0 : angle;
  return shape.points.map((p) => turned(p, level)).map(({ x, y }) => ({ x: x + centre.x, y: y + centre.y }));
}

/** The stroke without the ends that run past each other, or null if the ends don't meet. */
function closedPart(path) {
  const { x0, y0, x1, y1 } = boundingBox([{ points: path }]);
  const near = 0.2 * Math.hypot(x1 - x0, y1 - y0);
  const quarter = path.length / 4;
  const step = lengthOf(path) / path.length;
  let best = null;
  for (let i = 0; i < quarter; i += 1) {
    for (let j = path.length - 1; j > path.length - 1 - quarter; j -= 1) {
      const gap = distance(path[i], path[j]);
      const cost = gap + (step * (i + path.length - 1 - j)) / 2; // rather keep what was drawn
      if (gap <= near && (!best || cost < best.cost)) best = { cost, loop: path.slice(i, j + 1) };
    }
  }
  return best?.loop ?? null;
}

/** How far the shape is turned: the angle at which the box around it is smallest. */
function leanOf(loop) {
  const area = (degrees) => {
    const { x0, y0, x1, y1 } = boundingBox([{ points: loop.map((p) => turned(p, -degrees * DEGREE)) }]);
    return (x1 - x0) * (y1 - y0);
  };
  let best = 0;
  for (let degrees = -44; degrees <= 45; degrees += 1) if (area(degrees) < area(best)) best = degrees;
  return area(best) > 0.95 * area(0) ? 0 : best * DEGREE; // nearly round: any angle will do
}

/** Two sizes that are nearly the same become the same. */
const evened = (a, b) => (Math.max(a, b) < 1.12 * Math.min(a, b) ? [(a + b) / 2, (a + b) / 2] : [a, b]);

// A fit is { points around the centre, centre, around: its length, error: how far off a point is, as a part of its size }.

function fitBox(flat, outer) {
  // Each side goes through the middle of the points along it, not through the outermost one.
  const sides = { x0: [], y0: [], x1: [], y1: [] };
  for (const p of flat) {
    const gaps = { x0: p.x - outer.x0, y0: p.y - outer.y0, x1: outer.x1 - p.x, y1: outer.y1 - p.y };
    const side = Object.keys(gaps).reduce((a, b) => (gaps[b] < gaps[a] ? b : a));
    sides[side].push(side[0] === "x" ? p.x : p.y);
  }
  const place = (side) => (sides[side].length ? sides[side].sort((a, b) => a - b)[sides[side].length >> 1] : outer[side]);
  const [x0, y0, x1, y1] = Object.keys(sides).map(place);
  const centre = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const [w, h] = evened(x1 - x0, y1 - y0).map((side) => side / 2);
  const error = (p) => {
    const dx = Math.abs(p.x - centre.x) - w;
    const dy = Math.abs(p.y - centre.y) - h;
    return (dx > 0 && dy > 0 ? Math.hypot(dx, dy) : Math.abs(Math.max(dx, dy))) / Math.sqrt(w * h);
  };
  // A corner that is there twice stays sharp when curves are drawn through the points.
  const points = [[-w, -h], [w, -h], [w, -h], [w, h], [w, h], [-w, h], [-w, h], [-w, -h]].map(([x, y]) => ({ x, y }));
  return { points, centre, around: 4 * (w + h), error };
}

function fitEllipse(flat, centre, halfWidth, halfHeight) {
  const far = (p, a, b) => Math.hypot((p.x - centre.x) / a, (p.y - centre.y) / b);
  const fit = mean(flat.map((p) => far(p, halfWidth, halfHeight)));
  const [a, b] = evened(halfWidth * fit, halfHeight * fit);
  // along the line to the centre
  const error = (p) => (Math.abs(1 - 1 / far(p, a, b)) * distance(p, centre)) / Math.sqrt(a * b);
  const around = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  const count = Math.round(Math.min(Math.max(around / 8, 24), 72));
  const points = Array.from({ length: count + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / count;
    return { x: a * Math.cos(t), y: b * Math.sin(t) };
  });
  return { points, centre, around, error };
}
