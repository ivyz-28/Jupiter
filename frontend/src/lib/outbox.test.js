import assert from "node:assert/strict";
import { test } from "node:test";

import { anyOnlyHere, applyUnsent, forget, keep, otherPagesUnsent, sendLeftovers, unsent } from "./outbox.js";

function fakeStorage(limit = Infinity) {
  const items = new Map();
  return {
    get length() { return items.size; },
    key: (i) => [...items.keys()][i],
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => items.delete(key),
    setItem: (key, value) => {
      if (items.size >= limit) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
}
const [a, b, c] = ["a", "b", "c"].map((id) => ({ id }));

test("unsent changes survive a reload, in order, for their own page only", () => {
  const storage = fakeStorage();
  storage.setItem("jupiter-title", "Notes");
  const first = keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] });
  keep(storage, "s", "page-10", { type: "add", strokes: [b] });
  assert.deepEqual(unsent(storage, "s", "page-1").map((change) => change.type), ["add", "remove"]);
  forget(storage, first.op);
  assert.deepEqual(unsent(storage, "s", "page-1").map((change) => change.type), ["remove"]);
});

test("leftovers of pages that aren't open are sent in order, and kept if that fails", async () => {
  const storage = fakeStorage();
  keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  keep(storage, "s", "page-2", { type: "add", strokes: [b] });
  keep(storage, "s", "page-2", { type: "remove", stroke_ids: ["b"] });
  let tries = 0;
  await sendLeftovers(storage, "s", "page-1", async () => { tries += 1; throw new Error("offline"); });
  assert.equal(tries, 1); // the erase must not arrive before the ink it erases
  assert.equal(unsent(storage, "s", "page-2").length, 2);
  const sent = [];
  await sendLeftovers(storage, "s", "page-1", async (...args) => sent.push(args));
  assert.deepEqual(sent.map(([s, p, change]) => [s, p, change.type]), [["s", "page-2", "add"], ["s", "page-2", "remove"]]);
  assert.equal(unsent(storage, "s", "page-2").length, 0);
  assert.equal(unsent(storage, "s", "page-1").length, 1);
});

test("a leftover its own tab sends meanwhile is not repeated", async () => {
  const storage = fakeStorage();
  keep(storage, "s", "page-2", { type: "add", strokes: [a] });
  const erase = keep(storage, "s", "page-2", { type: "remove", stroke_ids: ["a"] });
  const sent = [];
  await sendLeftovers(storage, "s", "page-1", async (_s, _p, change) => {
    sent.push(change.type);
    forget(storage, erase.op);
  });
  assert.deepEqual(sent, ["add"]);
});

test("changes keep their order when the clock is set back, however the storage lists them", (t) => {
  const storage = fakeStorage();
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 60_000 });
  keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] });
  t.mock.timers.setTime(0);
  keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  const backwards = { ...storage, length: storage.length, key: (i) => storage.key(storage.length - 1 - i) };
  assert.deepEqual(unsent(backwards, "s", "page-1").map((change) => change.type), ["remove", "add"]);
});

test("a change that doesn't fit in the storage is still there when its page is opened again", () => {
  const storage = fakeStorage(1);
  keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  const change = keep(storage, "s", "page-1", { type: "add", strokes: [b] });
  assert.equal(change.kept, false);
  assert.ok(anyOnlyHere());
  const waiting = unsent(storage, "s", "page-1");
  assert.deepEqual(waiting.map(({ strokes, kept }) => [strokes[0].id, kept]), [["a", true], ["b", false]]);
  forget(storage, change.op);
  assert.ok(!anyOnlyHere());
});

test("leftovers that only this tab holds are sent too, adds together, and an erase after its add", async () => {
  const storage = fakeStorage(1);
  keep(storage, "s", "page-2", { type: "add", strokes: [a] });
  keep(storage, "s", "page-2", { type: "add", strokes: [b] });
  keep(storage, "s", "page-2", { type: "remove", stroke_ids: ["a"] });
  keep(storage, "s", "page-3", { type: "add", strokes: [c] });
  assert.ok(otherPagesUnsent(storage, "s", "page-1"));
  const sent = [];
  await sendLeftovers(storage, "s", "page-1", async (_s, page, { strokes, stroke_ids }) => sent.push([page, strokes ?? stroke_ids]));
  assert.deepEqual(sent, [["page-2", [a, b]], ["page-2", ["a"]], ["page-3", [c]]]);
  assert.ok(!anyOnlyHere() && !otherPagesUnsent(storage, "s", "page-1"));
});

test("unsent changes are made to the saved page, never instead of it", () => {
  const add = (...strokes) => ({ type: "add", strokes });
  const remove = (...ids) => ({ type: "remove", stroke_ids: ids });
  assert.deepEqual(applyUnsent([a, b], []), [a, b]);
  assert.deepEqual(applyUnsent([a, b], [add(b, c)]), [a, b, c]); // b was saved, only its receipt was lost
  assert.deepEqual(applyUnsent([a, b], [remove("a", "gone"), add(c)]), [b, c]);
  assert.deepEqual(applyUnsent([a], [remove("a"), add(a)]), [a]); // erased, then undone
});
