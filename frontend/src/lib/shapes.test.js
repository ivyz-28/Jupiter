import assert from "node:assert/strict";
import { test } from "node:test";

import { boundingBox } from "./ink.js";
import { snapShape } from "./shapes.js";

let seed = 1;
const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const turn = ([x, y], degrees) => { const a = (degrees * Math.PI) / 180; return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)]; };

/** What a hand makes of these corners: samples about 3 units apart, each a little off. */
function byHand(corners, shake) {
  const points = [];
  for (let i = 1; i < corners.length; i += 1) {
    const [[ax, ay], [bx, by]] = [corners[i - 1], corners[i]];
    const steps = Math.max(Math.round(Math.hypot(bx - ax, by - ay) / 3), 1);
    for (let k = i === 1 ? 0 : 1; k <= steps; k += 1) points.push([ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps]);
  }
  return points.map(([x, y]) => ({ x: 400 + x + (random() - 0.5) * 2 * shake, y: 500 + y + (random() - 0.5) * 2 * shake, pressure: random() }));
}

/** Once round a box or ellipse and a bit more (or less), from any corner, either way round. */
function round(outline, { start = 0, extra = 0, back = false }) {
  const way = back ? [...outline].reverse() : outline;
  const from = Math.floor(start * way.length);
  const count = Math.round(way.length * (1 + extra));
  return Array.from({ length: count + 1 }, (_, i) => way[(from + i) % way.length]);
}
const sides = (w, h) => { // 15 points to a side
  const corners = [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
  return corners.flatMap(([x, y], i) => { const [u, v] = corners[(i + 1) % 4]; return Array.from({ length: 15 }, (_, k) => [x + ((u - x) * k) / 15, y + ((v - y) * k) / 15]); });
};
const oval = (w, h) => Array.from({ length: 60 }, (_, i) => [(w / 2) * Math.cos((i * Math.PI) / 30), (h / 2) * Math.sin((i * Math.PI) / 30)]);

const size = (points) => { const b = boundingBox([{ points }]); return [b.x1 - b.x0, b.y1 - b.y0]; };
const near = (got, want, within, what) => assert.ok(Math.abs(got - want) <= within, `${what}: ${got}, not ${want}`);
const ways = [0, 0.25, 0.4, 0.75].flatMap((start) => [-0.03, 0, 0.08, 0.15].flatMap((extra) => [false, true].map((back) => ({ start, extra, back }))));

test("lines become straight, and nearly level ones level", () => {
  for (const length of [20, 60, 300, 700]) {
    for (let degrees = 0; degrees < 360; degrees += 15) {
      for (const lean of [-3, 0, 3]) {
        const shake = Math.min(length * 0.02, 2);
        const line = snapShape(byHand([[0, 0], turn([length, 0], degrees + lean)], shake));
        assert.equal(line?.length, 2, `${length} long at ${degrees + lean}`);
        near(Math.hypot(...size(line)), length, 2 * shake + 1, "length");
        if (degrees % 90 === 0 && length > 20) assert.equal(Math.min(...size(line)), 0, `${degrees + lean} is level`);
        if (degrees % 90 === 45) assert.ok(Math.min(...size(line)) > length / 2);
      }
    }
  }
});

test("boxes become upright boxes with sharp corners, from any corner and either way round", () => {
  for (const [w, h] of [[24, 24], [40, 25], [120, 120], [60, 200], [500, 300], [700, 60]]) {
    for (const way of ways) {
      for (const lean of [0, 4, -5]) {
        const shake = Math.min(Math.min(w, h) * 0.03, 3);
        const box = snapShape(byHand(round(sides(w, h), way).map((p) => turn(p, lean)), shake));
        const what = `${w}x${h} ${JSON.stringify(way)} leaning ${lean}`;
        assert.equal(box?.length, 8, what);
        assert.equal(new Set(box.map((p) => `${p.x} ${p.y}`)).size, 4, what);
        assert.equal(new Set(box.map((p) => p.x)).size, 2, `${what} is upright`);
        const [gotW, gotH] = size(box);
        near(gotW, w, w * 0.12 + h * 0.05 + 2, `${what} width`);
        near(gotH, h, h * 0.12 + w * 0.05 + 2, `${what} height`);
        if (w === h) near(gotW, gotH, 0.02, `${what} is square`);
      }
    }
  }
});

test("a box that is clearly turned keeps its angle", () => {
  for (const degrees of [20, 30, 45, -30]) {
    const box = snapShape(byHand(round(sides(200, 100), { extra: 0.05 }).map((p) => turn(p, degrees)), 2));
    assert.equal(box?.length, 8);
    const edges = box.slice(1).map((p, i) => [p.x - box[i].x, p.y - box[i].y]).filter(([x, y]) => Math.hypot(x, y) > 1);
    const [x, y] = edges.sort((a, b) => Math.hypot(...b) - Math.hypot(...a))[0];
    const off = ((Math.atan2(y, x) * 180) / Math.PI - degrees + 720) % 180;
    near(Math.min(off, 180 - off), 0, 2.5, `turned ${degrees}`);
  }
});

test("ellipses become ellipses, and nearly round ones circles", () => {
  for (const [w, h] of [[20, 20], [40, 38], [100, 95], [300, 320], [60, 30], [100, 200], [600, 250]]) {
    for (const way of ways) {
      const shape = snapShape(byHand(round(oval(w, h), way), Math.min(Math.min(w, h) * 0.03, 3)));
      const what = `${w}x${h} ${JSON.stringify(way)}`;
      assert.ok(shape?.length > 20 && shape.length < 80, what);
      const [gotW, gotH] = size(shape);
      near(gotW, w, w * 0.08 + 1, `${what} width`);
      near(gotH, h, h * 0.08 + 1, `${what} height`);
      if (Math.abs(w - h) / h < 0.08) near(gotW, gotH, 0.01 * w, `${what} is round`);
    }
  }
});

test("a clean shape has the same pressure everywhere, and stays what it is", () => {
  const box = snapShape(byHand(round(sides(100, 60), {}), 1));
  assert.deepEqual(new Set(box.map((p) => p.pressure)), new Set([0.5]));
  snapShape(box).forEach((p, i) => near(Math.hypot(p.x - box[i].x, p.y - box[i].y), 0, 0.5, "a corner"));
});

const arc = (x, y, r, from, to) => Array.from({ length: 13 }, (_, i) => { const a = ((from + ((to - from) * i) / 12) * Math.PI) / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
/** A drawing in several sizes, both ways round, upright and leaning. */
function drawn(corners, check) {
  for (const scale of [10, 20, 60, 150]) {
    for (const way of [corners, [...corners].reverse()]) {
      for (const lean of [0, 12]) {
        check(snapShape(byHand(way.map((p) => turn(p, lean).map((v) => v * scale)), scale * 0.03)), `${scale} big, leaning ${lean}`);
      }
    }
  }
}
const cornersIn = (shape) => new Set(shape?.map((p) => `${p.x} ${p.y}`)).size;

test("what a Pencil really draws is recognised too", () => {
  const hooked = [[-1, 0], [1, 0.02], [0.8, 0.08]];
  const hookedTwice = [[-0.9, 0.08], [-1, 0], [1, 0.02], [0.9, -0.08]];
  for (const line of [hooked, hookedTwice]) drawn(line, (shape, what) => assert.equal(shape?.length, 2, `a line with a hook, ${what}`));

  const overlapping = Array.from({ length: 76 }, (_, i) => { const r = 0.8 + Math.min(i, 20) / 100; const a = (i * Math.PI) / 30; return [r * Math.cos(a), r * Math.sin(a)]; });
  drawn(overlapping, (shape, what) => {
    assert.ok(shape?.length > 20, `a circle that runs on inside itself, ${what}`);
    const [w, h] = size(shape);
    near(w, h, 0.25 * h, `round, ${what}`);
  });

  const slanted = [[1, -0.95], [-1, -1], [-0.72, 1], [1.05, 0.95], [1, 0.4], [0.72, -0.85]];
  const unfinished = [[-1, -0.8], [-1, 1], [1, 1.05], [1.05, -1], [-0.7, -1]];
  const overshot = [[0.7, -1], [-1, -1], [-1.1, 1], [1, 1], [1, -1.3]];
  for (const box of [slanted, unfinished, overshot]) {
    drawn(box, (shape, what) => {
      assert.equal(cornersIn(shape), 4, `a box, ${what}`);
      const [a, b, c] = [shape[0], shape[1], shape[3]];
      near((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y), 0, 0.02 * Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y), `square corners, ${what}`);
    });
  }
});

test("other shapes with straight sides get straight sides", () => {
  const shapes = {
    triangle: [3, [[0, -1], [1, 1], [-1, 1], [0, -1]]],
    "right triangle": [3, [[-1, -1], [1, 1], [-1, 1], [-1, -1]]],
    hexagon: [6, [0, 1, 2, 3, 4, 5, 6].map((i) => [Math.cos((i * Math.PI) / 3), Math.sin((i * Math.PI) / 3)])],
    L: [3, [[-1, -1], [-1, 1], [1, 1]]],
    V: [3, [[-1, -1], [0, 1], [1, -1]]],
    Z: [4, [[-1, -1], [1, -1], [-1, 1], [1, 1]]],
    "three sides of a box": [4, [[-1, -1], [1, -1], [1, 1], [-1, 1]]],
  };
  for (const [name, [corners, points]] of Object.entries(shapes)) {
    drawn(points, (shape, what) => {
      assert.equal(cornersIn(shape), corners, `${name}, ${what}`);
      const closed = shape[0].x === shape.at(-1).x && shape[0].y === shape.at(-1).y;
      assert.equal(closed, points[0].every((v, i) => Math.abs(v - points.at(-1)[i]) < 0.01), `${name} is open or closed as drawn, ${what}`);
    });
  }
});

test("curves stay as they were drawn", () => {
  const curves = {
    s: [...arc(0, -1, 1, -30, -270), ...arc(0, 1, 1, -90, 150)],
    c: arc(0, 0, 1, -50, -310),
    6: [[1, -2], [-0.7, -0.5], ...arc(0, 1, 1, 200, -160)],
    8: [...arc(0, -1, 1, 90, 450), ...arc(0, 1, 1, -90, -450)],
    wave: Array.from({ length: 41 }, (_, i) => [i / 8 - 2.5, 0.5 * Math.sin(i / 3)]),
    bow: arc(0, 0, 2, -150, -30),
    "one wave": Array.from({ length: 41 }, (_, i) => [i / 10 - 2, Math.sin((i * Math.PI) / 20)]),
    cubic: Array.from({ length: 41 }, (_, i) => { const x = i / 15 - 4 / 3; return [x, 1.5 * (x ** 3 - x)]; }),
    u: [[-1, -2], ...arc(0, 0, 1, 180, 0), [1, -2]],
    spiral: Array.from({ length: 81 }, (_, i) => [(i / 80) * Math.cos(i / 5), (i / 80) * Math.sin(i / 5)]),
  };
  for (const [name, points] of Object.entries(curves)) {
    drawn(points, (shape, what) => assert.equal(shape, null, `${name}, ${what}`));
  }
  assert.equal(snapShape([{ x: 5, y: 5 }]), null);
  assert.equal(snapShape(byHand([[0, 0], [5, 3]], 0.2)), null);
});
