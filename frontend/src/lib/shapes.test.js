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
  assert.deepEqual(snapShape(box), box);
});

test("handwriting and other drawings stay as they were drawn", () => {
  const arc = (x, y, r, from, to) => Array.from({ length: 13 }, (_, i) => { const a = ((from + ((to - from) * i) / 12) * Math.PI) / 180; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
  const drawings = {
    s: [...arc(0, -1, 1, -30, -270), ...arc(0, 1, 1, -90, 150)],
    z: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    2: [...arc(0, -1, 1, -160, 40), [-1, 1.5], [1, 1.5]],
    u: [[-1, -1], [-1, 0], ...arc(0, 0, 1, 180, 0), [1, -1], [1, 1]],
    c: arc(0, 0, 1, -50, -310),
    v: [[-1, -1], [0, 1], [1, -1]],
    L: [[-1, -1], [-1, 1], [1, 1]],
    6: [[1, -2], [-0.7, -0.5], ...arc(0, 1, 1, 200, -160)],
    8: [...arc(0, -1, 1, 90, 450), ...arc(0, 1, 1, -90, -450)],
    alpha: [[1.5, -1], ...arc(0, 0, 1, 30, 330), [1.5, 1]],
    triangle: [[0, -1], [1, 1], [-1, 1], [0, -1]],
    "right triangle": [[-1, -1], [1, 1], [-1, 1], [-1, -1]],
    wave: Array.from({ length: 41 }, (_, i) => [i / 8 - 2.5, 0.5 * Math.sin(i / 3)]),
    bow: arc(0, 0, 2, -150, -30),
    star: [[-0.6, 0.8], [0, -1], [0.6, 0.8], [-1, -0.3], [1, -0.3], [-0.6, 0.8]],
    "twice round": arc(0, 0, 1, 0, 360).concat(arc(0, 0, 1, 0, 360)),
    "back and forth": [[-2, 0], [2, 0], [-2, 0.05]],
  };
  for (const [name, corners] of Object.entries(drawings)) {
    for (const scale of [10, 20, 60, 150]) {
      for (const way of [corners, [...corners].reverse()]) {
        for (const lean of [0, 12]) {
          const got = snapShape(byHand(way.map((p) => turn(p, lean).map((v) => v * scale)), scale * 0.03));
          assert.equal(got, null, `${name}, ${scale} big, leaning ${lean}`);
        }
      }
    }
  }
  assert.equal(snapShape([{ x: 5, y: 5 }]), null);
  assert.equal(snapShape(byHand([[0, 0], [5, 3]], 0.2)), null);
});
