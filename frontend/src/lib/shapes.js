/**
 * Snapping a roughly drawn shape to a clean one: a line, a box, a circle or ellipse, or anything
 * with a few straight sides, open or closed. Page units. Curves stay as they were drawn.
 */
import { boundingBox } from "./ink.js";

const SMALLEST = 12; // page units: less than this is a dot or a mark, not a shape
const SAMPLES = 96;
const SHORTEST_SIDE = 3; // samples
const DEGREE = Math.PI / 180;
const PRESSURE = 0.5;

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
const lengthOf = (points) => points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0);
const turned = ({ x, y }, angle) => ({
  x: x * Math.cos(angle) - y * Math.sin(angle), y: x * Math.sin(angle) + y * Math.cos(angle),
});
const hundredths = (value) => Math.round(value * 100) / 100;
/** How far an angle is from the nearest multiple of `step`. */
const beside = (angle, step) => angle - Math.round(angle / step) * step;
const diagonal = ({ x0, y0, x1, y1 }) => Math.hypot(x1 - x0, y1 - y0);

/** The clean version of a stroke that looks like a shape, or null. */
export function snapShape(points) {
  const size = diagonal(boundingBox([{ points }]));
  if (size < SMALLEST) return null;
  const path = evenly(points, SAMPLES);
  const clean = snapLine(path) ?? snapClosed(path, size) ?? snapOpen(path);
  // Something else, like an arrow or a spiral, if part of the drawing isn't on the clean shape.
  if (!clean || path.some((p) => awayFrom(clean, p) > 0.15 * size)) return null;
  return clean.map(({ x, y }) => ({ x: hundredths(x), y: hundredths(y), pressure: PRESSURE }));
}

/** How far a point is from a path. */
const awayFrom = (path, p) => Math.min(...path.slice(1).map((b, i) => {
  const a = path[i];
  const [x, y] = [b.x - a.x, b.y - a.y];
  const t = Math.min(Math.max(((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y || 1), 0), 1);
  return Math.hypot(a.x + t * x - p.x, a.y + t * y - p.y);
}));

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
  if (result.length < count) result.push(points[points.length - 1]); // left out by rounding
  return result;
}

/**
 * For a path, the straight line that fits its points from `from` up to and including `to` best:
 * its middle, its angle, and `off`, the squared distances to it added up.
 */
function lineFitter(path) {
  const sums = [[0, 0, 0, 0, 0]]; // added up so far, so that any part of the path costs the same
  for (const { x, y } of path) sums.push([x, y, x * x, x * y, y * y].map((value, i) => sums.at(-1)[i] + value));
  return (from, to) => {
    const count = to - from + 1;
    const [x, y, xx, xy, yy] = sums[to + 1].map((value, i) => (value - sums[from][i]) / count);
    const [a, b, c] = [xx - x * x, xy - x * y, yy - y * y];
    const off = Math.max((count * (a + c - Math.hypot(a - c, 2 * b))) / 2, 0);
    return { x, y, angle: Math.atan2(2 * b, a - c) / 2, off };
  };
}

/** Where a point falls on a line. */
function onLine(p, { x, y, angle }) {
  const along = (p.x - x) * Math.cos(angle) + (p.y - y) * Math.sin(angle);
  return { x: x + along * Math.cos(angle), y: y + along * Math.sin(angle) };
}

function crossing(a, b) {
  const across = Math.sin(b.angle - a.angle);
  const along = ((b.x - a.x) * Math.sin(b.angle) - (b.y - a.y) * Math.cos(b.angle)) / across;
  return { x: a.x + along * Math.cos(a.angle), y: a.y + along * Math.sin(a.angle) };
}

function snapLine(path) {
  const line = lineFitter(path)(0, path.length - 1);
  // A little hook where the Pencil lands or lifts doesn't count: the line reaches as far as the pen went.
  const reach = path.map((p) => turned({ x: p.x - line.x, y: p.y - line.y }, -line.angle).x);
  const [from, to] = [Math.min(...reach), Math.max(...reach)];
  const length = to - from;
  if (length < SMALLEST || Math.sqrt(line.off / path.length) > 0.035 * length + 0.5) return null;
  const lean = beside(line.angle, 90 * DEGREE);
  const angle = Math.abs(lean) <= 7 * DEGREE ? line.angle - lean : line.angle;
  const middle = (from + to) / 2;
  const centre = { x: line.x + middle * Math.cos(line.angle), y: line.y + middle * Math.sin(line.angle) };
  const half = turned({ x: length / 2, y: 0 }, angle);
  const ends = [{ x: centre.x - half.x, y: centre.y - half.y }, { x: centre.x + half.x, y: centre.y + half.y }];
  return distance(path[0], ends[0]) <= distance(path[0], ends[1]) ? ends : ends.reverse();
}

/** How far one line turns from another, either way along. */
const between = (a, b) => beside(b.angle - a.angle, 180 * DEGREE);

/** The best way to cut a path into each number of straight sides up to `most`: { lines, off }. `bend` is how far a side turns halfway. */
function straightSides(path, most, closed) {
  const n = path.length;
  const fit = lineFitter(closed ? [...path, ...path] : path);
  const last = closed ? n : n - 1;
  const starts = closed ? n / 2 : 1; // no side is longer than half the way round, so one of the corners is in here
  const offs = Array.from({ length: closed ? 2 * n : n }, (_, from) => (
    Array.from({ length: last + 1 }, (__, more) => (from + more < (closed ? 2 * n : n) ? fit(from, from + more).off : Infinity))));
  const best = [];
  for (let start = 0; start < starts; start += 1) {
    let reached = Array.from({ length: last + 1 }, (_, i) => (i === 0 ? { off: 0, to: 0 } : null));
    for (let count = 1; count <= most; count += 1) {
      reached = reached.map((_, to) => {
        let found = null;
        for (let from = 0; from <= to - SHORTEST_SIDE; from += 1) {
          if (!reached[from] || (found && reached[from].off >= found.off)) continue;
          const off = reached[from].off + offs[start + from][to - from];
          if (!found || off < found.off) found = { off, before: reached[from], to };
        }
        return found;
      });
      const all = reached[last];
      if (all && (!best[count] || all.off < best[count].off)) best[count] = { ...all, start };
    }
  }
  return best.map(({ off, start, ...end }) => {
    const cuts = [];
    for (let at = end; at; at = at.before) cuts.unshift(at.to);
    const lines = cuts.slice(1).map((to, i) => {
      const [from, until, middle] = [start + cuts[i], start + to, start + ((cuts[i] + to) >> 1)];
      return { ...fit(from, until), bend: Math.abs(between(fit(from, middle), fit(middle, until))) };
    });
    return { off, lines };
  });
}

/** The corners where the sides meet, or null if two sides hardly turn: that is a curve, not a corner. */
function cornersOf(lines, closed, sharpest) {
  const corners = [];
  for (let i = closed ? 0 : 1; i < lines.length; i += 1) {
    const [a, b] = [lines.at(i - 1), lines[i]];
    if (Math.abs(between(a, b)) < sharpest) return null;
    corners.push(crossing(a, b));
  }
  return corners;
}

/** Points through the corners. A corner that is there twice stays sharp when curves are drawn through the points. */
const sharp = (corners) => corners.flatMap((p, i) => (i === 0 || i === corners.length - 1 ? [p] : [p, p]));

/** An open drawing of two or three straight sides, like an L, or three sides of a box. */
function snapOpen(path) {
  // A little hook where the Pencil lands or lifts doesn't count.
  const hook = Math.round(0.06 * path.length);
  const drawn = path.slice(hook, path.length - hook);
  const sides = straightSides(drawn, 3, false);
  for (const count of [2, 3]) {
    const { lines, off } = sides[count] ?? {};
    const corners = lines && cornersOf(lines, false, 35 * DEGREE);
    if (!corners) continue;
    // A curve turns along its sides as much as from side to side.
    const turns = lines.slice(1).reduce((sum, line, i) => sum + Math.abs(between(lines[i], line)), 0);
    if (lines.reduce((sum, line) => sum + line.bend, 0) > 0.45 * turns) continue;
    const ends = [path[0], path[path.length - 1]].map((p, i) => onLine(p, lines[i && count - 1]));
    const points = [ends[0], ...corners, ends[1]];
    const side = lengthOf(points) / count;
    // The pen goes through a corner, but cuts across where a curve only comes close to one.
    if (corners.some((corner) => awayFrom(drawn, corner) > 0.07 * side)) continue;
    if (Math.sqrt(off / drawn.length) < 0.03 * side + 0.5 && lengthOf(points) < 1.25 * lengthOf(path)) return sharp(level(points, false));
  }
  return null;
}

/** Sides that are nearly level or upright become so: both ends move to the height, or the place, in between. */
function level(points, closed) {
  const result = points.map((p) => ({ ...p }));
  for (let i = closed ? 0 : 1; i < points.length; i += 1) {
    const [a, b] = [points.at(i - 1), points[i]];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    if (Math.abs(beside(angle, 90 * DEGREE)) > 10 * DEGREE) continue;
    const across = Math.abs(beside(angle, 180 * DEGREE)) < 45 * DEGREE ? "y" : "x";
    result.at(i - 1)[across] = result[i][across] = (a[across] + b[across]) / 2;
  }
  return result;
}

function snapClosed(path, size) {
  const loop = closedPart(path, size);
  // Ends that run on inside or along the shape are fine, a tail like the one of a 6 isn't.
  if (loop && path.some((p) => loop.every((q) => distance(p, q) > 0.25 * size))) return null;
  const ellipse = fitEllipse(loop ?? path);
  const scale = Math.sqrt(ellipse.a * ellipse.b);
  const round = ellipse.off / scale;
  // Five or six sides come close to any round shape, so they have to fit much better than an ellipse does.
  const fits = (count, away) => (count < 5 ? away < 0.065 && away < 0.6 * round : away < 0.035 && away < 0.4 * round);
  const shapes = (loop ? straightSides(loop, 6, true) : []).map(({ lines, off }, count) => {
    const corners = count >= 3 && cornersOf(lines, true, 25 * DEGREE);
    const away = Math.sqrt(off / loop.length) / scale;
    // More sides always fit better: one more has to be worth it.
    return { corners, away, cost: (away + 0.005) * 1.5 ** count };
  }).filter(({ corners, away }) => corners && fits(corners.length, away)
    && Math.abs(lengthOf([...corners, corners[0]]) / lengthOf(loop) - 1) < 0.25);
  const straight = (shapes.some(({ corners }) => corners.length < 5) ? shapes.filter(({ corners }) => corners.length < 5) : shapes)
    .sort((a, b) => a.cost - b.cost)[0];
  if (straight) {
    const corners = squared(straight.corners) ?? level(straight.corners, true);
    return sharp([...corners, corners[0]]);
  }
  return round < 0.14 && ellipse.sweep > 300 * DEGREE ? drawEllipse(ellipse) : null;
}

/** Four corners that are nearly square become a real box, or null. */
function squared(corners) {
  const angles = corners.map((p, i) => { const from = corners.at(i - 1); return Math.atan2(p.y - from.y, p.x - from.x); });
  if (corners.length !== 4
    || angles.some((angle, i) => Math.abs(beside(angle - angles.at(i - 1), 180 * DEGREE)) < 60 * DEGREE)) return null;
  const lean = angles[0] + mean(angles.map((angle) => beside(angle - angles[0], 90 * DEGREE)));
  const off = beside(lean, 90 * DEGREE);
  const turn = Math.abs(off) <= 10 * DEGREE ? 0 : off;
  const centre = { x: mean(corners.map((p) => p.x)), y: mean(corners.map((p) => p.y)) };
  const flat = corners.map((p) => turned({ x: p.x - centre.x, y: p.y - centre.y }, -off));
  const [w, h] = evened(mean(flat.map((p) => Math.abs(p.x))), mean(flat.map((p) => Math.abs(p.y))));
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => turned({ x, y }, turn))
    .map(({ x, y }) => ({ x: x + centre.x, y: y + centre.y }));
}

/** The stroke without the ends that run past each other, or null if the ends don't come near each other. */
function closedPart(path, size) {
  const ends = 0.35 * path.length;
  const step = lengthOf(path) / path.length;
  let best = null;
  for (let i = 0; i < ends; i += 1) {
    for (let j = path.length - 1; j > path.length - 1 - ends; j -= 1) {
      const gap = distance(path[i], path[j]);
      const cost = gap + (step * (i + path.length - 1 - j)) / 2; // rather keep what was drawn
      if (gap <= 0.3 * size && (!best || cost < best.cost)) best = { cost, loop: path.slice(i, j + 1) };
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

/** The ellipse through a stroke: { centre, a, b, lean, off: how far off the points are, sweep: how far round it goes }. */
function fitEllipse(path) {
  const lean = leanOf(path);
  const flat = path.map((p) => turned(p, -lean));
  const { x0, y0, x1, y1 } = boundingBox([{ points: flat }]);
  const centre = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  const [w, h] = [(x1 - x0) / 2, (y1 - y0) / 2];
  const far = (p, a, b) => Math.hypot((p.x - centre.x) / a, (p.y - centre.y) / b);
  const fit = mean(flat.map((p) => far(p, w, h)));
  const [a, b] = evened(w * fit, h * fit);
  // along the line to the centre
  const off = Math.sqrt(mean(flat.map((p) => ((1 - 1 / far(p, a, b)) * distance(p, centre)) ** 2)));
  const at = flat.map((p) => Math.atan2((p.y - centre.y) / b, (p.x - centre.x) / a));
  const sweep = Math.abs(at.slice(1).reduce((sum, t, i) => sum + beside(t - at[i], 2 * Math.PI), 0));
  return { centre: turned(centre, lean), a, b, lean, off, sweep };
}

function drawEllipse({ centre, a, b, lean }) {
  const around = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  const count = Math.round(Math.min(Math.max(around / 8, 24), 72));
  const turn = Math.abs(lean) <= 10 * DEGREE ? 0 : lean;
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = (2 * Math.PI * i) / count;
    const p = turned({ x: a * Math.cos(t), y: b * Math.sin(t) }, turn);
    return { x: p.x + centre.x, y: p.y + centre.y };
  });
}
