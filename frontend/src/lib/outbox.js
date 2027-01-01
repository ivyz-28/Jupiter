/**
 * Changes to a page that the backend hasn't confirmed as saved yet.
 *
 * Each one is its own localStorage entry, so adding one stays quick, a reload
 * doesn't lose it, and two tabs can't overwrite each other's. Changes are
 * sent oldest first and sending one twice is harmless.
 */
const PREFIX = "jupiter-unsent/";
const onlyHere = new Map(); // changes that didn't fit in the storage: lost if this tab is closed
let last = 0;

/** Keeps the change and returns it with its key (`op`) and whether it was `kept`. */
export function keep(storage, sessionId, pageId, message) {
  last = Math.max(last + 1, Date.now()); // in order even if the clock is set back
  const order = `${last}-${Math.random().toString(36).slice(2, 6)}`;
  const op = `${PREFIX}${sessionId}/${pageId}/${order}`;
  let kept = true;
  try {
    storage.setItem(op, JSON.stringify(message));
  } catch {
    kept = false; // storage is full or switched off
    onlyHere.set(op, message);
  }
  return { ...message, op, kept };
}

export function forget(storage, op) {
  storage.removeItem(op);
  onlyHere.delete(op);
}

export const anyOnlyHere = () => onlyHere.size > 0;

const CHANGES_PER_REQUEST = 50;
const pageOf = (op) => op.slice(PREFIX.length, op.lastIndexOf("/")); // "session/page"
let sending = Promise.resolve();

/**
 * Send what is waiting for pages other than the open one, which sends its own.
 * Stops at the first failure: the rest waits for the next time. One run at a
 * time, so that an erase can't overtake its undo.
 */
export function sendLeftovers(...args) {
  const run = () => sendAll(...args);
  sending = sending.then(run, run);
  return sending;
}

async function sendAll(storage, openSessionId, openPageId, send) {
  const changes = waitingUnder(storage, PREFIX).filter((change) => pageOf(change.op) !== `${openSessionId}/${openPageId}`);
  while (changes.length > 0) {
    const page = pageOf(changes[0].op);
    const batch = [changes.shift()];
    while (batch[0].type === "add" && batch.length < CHANGES_PER_REQUEST
      && changes[0]?.type === "add" && pageOf(changes[0].op) === page) batch.push(changes.shift());
    const still = batch.filter(({ op }) => storage.getItem(op) !== null || onlyHere.has(op)); // not sent by its own tab meanwhile
    if (still.length === 0) continue;
    const change = still[0].type === "add" ? { type: "add", strokes: still.flatMap(({ strokes }) => strokes) } : still[0];
    try {
      await send(...page.split("/"), change);
    } catch {
      return;
    }
    still.forEach(({ op }) => forget(storage, op));
  }
}

/** Is ink waiting for another page of this notebook? */
export function otherPagesUnsent(storage, sessionId, openPageId) {
  return waitingUnder(storage, `${PREFIX}${sessionId}/`).some(({ op }) => pageOf(op) !== `${sessionId}/${openPageId}`);
}

/** What is still waiting for this page, oldest first. */
export function unsent(storage, sessionId, pageId) {
  return waitingUnder(storage, `${PREFIX}${sessionId}/${pageId}/`);
}

function waitingUnder(storage, start) {
  const stored = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  return [...stored, ...onlyHere.keys()]
    .filter((key) => key?.startsWith(start))
    .sort()
    .map((op) => (onlyHere.has(op)
      ? { ...onlyHere.get(op), op, kept: false }
      : { ...JSON.parse(storage.getItem(op)), op, kept: true }));
}

/** The saved page with the unsent changes made to it. */
export function applyUnsent(strokes, changes) {
  let page = strokes;
  for (const change of changes) {
    const ids = new Set(change.type === "add" ? page.map((stroke) => stroke.id) : change.stroke_ids);
    page = change.type === "add"
      ? [...page, ...change.strokes.filter((stroke) => !ids.has(stroke.id))]
      : page.filter((stroke) => !ids.has(stroke.id));
  }
  return page;
}
