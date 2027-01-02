import assert from "node:assert/strict";
import { test } from "node:test";

import {
  anyOnlyHere, anyUnsent, applyUnsent, forget, keep, keepName, markSent, sendLeftovers, sendNames, takeBack, unsent, unsentName,
} from "./outbox.js";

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
  assert.deepEqual(sent.map(([s, p, changes]) => [s, p, changes.map(({ type }) => type)]), [["s", "page-2", ["add", "remove"]]]);
  assert.equal(unsent(storage, "s", "page-2").length, 0);
  assert.equal(unsent(storage, "s", "page-1").length, 1);
});

test("a leftover its own tab sends meanwhile is not repeated", async () => {
  const storage = fakeStorage();
  keep(storage, "s", "page-2", { type: "add", strokes: Array(50).fill(a) }); // as much as one request takes
  const erase = keep(storage, "s", "page-2", { type: "remove", stroke_ids: ["a"] });
  const sent = [];
  await sendLeftovers(storage, "s", "page-1", async (_s, _p, changes) => {
    sent.push(...changes.map(({ type }) => type));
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

test("moved ink isn't lost by a reload when only the erase of the originals would fit", () => {
  const storage = fakeStorage(1);
  const reload = () => unsent({ ...storage, length: storage.length }, "s", "page-1").filter(({ kept }) => kept);
  const old = keep(storage, "s", "page-1", { type: "add", strokes: [c] });
  const copies = keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  forget(storage, old.op); // now there is room
  const erase = keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["b"] });
  markSent(storage, erase);
  assert.deepEqual(reload(), []);
  assert.deepEqual(unsent(storage, "s", "page-1").map(({ type }) => type), ["add", "remove"]);
  assert.equal(takeBack(storage, erase.op), false); // it was sent
  forget(storage, copies.op);
  forget(storage, erase.op);
});

test("leftovers that only this tab holds are sent too, in one request for each page, with the key that stops a repeat", async () => {
  const storage = fakeStorage(1);
  keep(storage, "s", "page-2", { type: "add", strokes: [a] });
  keep(storage, "s", "page-2", { type: "add", strokes: [b] });
  keep(storage, "s", "page-2", { type: "remove", stroke_ids: ["a"] });
  keep(storage, "s", "page-3", { type: "add", strokes: [c] });
  assert.ok(anyUnsent(storage, "s"));
  const sent = [];
  await sendLeftovers(storage, "s", "page-1", async (_s, page, changes) => {
    assert.ok(changes.every(({ op }) => op.startsWith(`jupiter-unsent/s/${page}/`)));
    sent.push([page, changes.map(({ strokes, stroke_ids }) => strokes ?? stroke_ids)]);
  });
  assert.deepEqual(sent, [["page-2", [[a], [b], ["a"]]], ["page-3", [[c]]]]);
  assert.ok(!anyOnlyHere() && !anyUnsent(storage, "s"));
});

test("an erase can be taken back only while it has never been sent", async () => {
  for (const storage of [fakeStorage(), fakeStorage(0)]) { // 0: only this tab holds it
    const erase = () => keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] });
    assert.ok(takeBack(storage, erase().op));
    assert.ok(!anyUnsent(storage, "s"));
    const sent = erase();
    markSent(storage, sent);
    assert.ok(!takeBack(storage, sent.op));
    assert.equal(unsent(storage, "s", "page-1").length, 1); // and it is still waiting to be confirmed
    forget(storage, sent.op);
    assert.ok(!takeBack(storage, sent.op)); // confirmed
    const leftover = erase();
    await sendLeftovers(storage, null, null, async () => { throw new Error("the answer was lost"); });
    assert.ok(!takeBack(storage, leftover.op));
    forget(storage, leftover.op);
  }
});

test("an erase never leaves the storage while it is marked as sent: another tab may be reading it", () => {
  const storage = fakeStorage();
  const change = keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] });
  const { removeItem } = storage;
  storage.removeItem = () => assert.fail("it was gone for a moment");
  markSent(storage, change);
  storage.removeItem = removeItem;
  assert.ok(!takeBack(storage, change.op));
  forget(storage, change.op);
});

test("a new name waits until the backend has it, and the newest one wins", async () => {
  const storage = fakeStorage();
  keepName(storage, "n", "Old");
  await sendNames(storage, async () => { throw new Error("offline"); });
  assert.equal(unsentName(storage, "n"), "Old");
  assert.ok(!anyUnsent(storage, "n")); // it isn't ink
  await sendNames(storage, async () => keepName(storage, "n", "New"));
  assert.equal(unsentName(storage, "n"), "New");
  const sent = [];
  await sendNames(storage, async (...args) => sent.push(args));
  assert.deepEqual(sent, [["n", "New"]]);
  assert.equal(unsentName(storage, "n"), null);

  const full = fakeStorage();
  keepName(full, "n", "Fitted");
  const { setItem } = full;
  full.setItem = () => { throw new Error("QuotaExceededError"); };
  keepName(full, "n", "Too long");
  assert.equal(unsentName(full, "n"), "Too long");
  full.setItem = setItem;
  keepName(full, "n", "Fits again");
  const renamed = [];
  await sendNames(full, async (_id, name) => renamed.push(name));
  assert.deepEqual(renamed, ["Fits again"]);
  assert.equal(unsentName(full, "n"), null);
});

test("unsent changes are made to the saved page, never instead of it", () => {
  const add = (...strokes) => ({ type: "add", strokes });
  const remove = (...ids) => ({ type: "remove", stroke_ids: ids });
  assert.deepEqual(applyUnsent([a, b], []), [a, b]);
  assert.deepEqual(applyUnsent([a, b], [add(b, c)]), [a, b, c]); // b was saved, only its receipt was lost
  assert.deepEqual(applyUnsent([a, b], [remove("a", "gone"), add(c)]), [b, c]);
  assert.deepEqual(applyUnsent([a], [remove("a"), add(a)]), [a]); // erased, then undone
});
