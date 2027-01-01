import assert from "node:assert/strict";
import { test } from "node:test";

import { applyUnsent, forget, keep, sendLeftovers, stillUnsent, unsent } from "./outbox.js";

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
  await sendLeftovers(storage, "s", "page-1", async () => { throw new Error("offline"); });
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

test("a change another tab has sent since is not sent again, but this tab's own always are", () => {
  const storage = fakeStorage();
  const erase = keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] }); // in the first tab
  const second = unsent(storage, "s", "page-1");
  assert.equal(stillUnsent(storage, second).length, 1);
  forget(storage, erase.op);
  assert.deepEqual(stillUnsent(storage, second), []);
  assert.deepEqual(stillUnsent(storage, [erase]), [erase]);
});

test("a full storage is reported, not thrown", () => {
  const change = keep(fakeStorage(0), "s", "page-1", { type: "add", strokes: [a] });
  assert.equal(change.kept, false);
  assert.deepEqual(change.strokes, [a]);
});

test("unsent changes are made to the saved page, never instead of it", () => {
  const add = (...strokes) => ({ type: "add", strokes });
  const remove = (...ids) => ({ type: "remove", stroke_ids: ids });
  assert.deepEqual(applyUnsent([a, b], []), [a, b]);
  assert.deepEqual(applyUnsent([a, b], [add(b, c)]), [a, b, c]); // b was saved, only its receipt was lost
  assert.deepEqual(applyUnsent([a, b], [remove("a", "gone"), add(c)]), [b, c]);
  assert.deepEqual(applyUnsent([a], [remove("a"), add(a)]), [a]); // erased, then undone
});
