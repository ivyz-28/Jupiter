/**
 * Changes to a page that the backend hasn't confirmed as saved yet.
 *
 * Each one is its own localStorage entry, so adding one stays quick, a reload
 * doesn't lose it, and two tabs can't overwrite each other's. Changes are
 * sent oldest first and sending one twice is harmless.
 */
const PREFIX = "jupiter-unsent/";
const NAME_PREFIX = "jupiter-unsent-name/"; // the same for a notebook's name
const onlyHere = new Map(); // whatever didn't fit in the storage: lost if this tab is closed
let last = 0;

/** Keeps the change and returns it with its key (`op`) and whether it was `kept`. */
export function keep(storage, sessionId, pageId, message) {
  last = Math.max(last + 1, Date.now()); // in order even if the clock is set back
  const order = `${last}-${Math.random().toString(36).slice(2, 6)}`;
  const op = `${PREFIX}${sessionId}/${pageId}/${order}`;
  // Moving ink adds copies and erases the originals. If the copies didn't fit, a reload must not leave only the erase.
  const withAdds = message.type === "remove" && [...onlyHere.values()].some(({ type }) => type === "add");
  if (withAdds) onlyHere.set(op, message);
  return { ...message, op, kept: !withAdds && put(storage, op, message) };
}

function put(storage, key, value) {
  try {
    storage.setItem(key, JSON.stringify(value));
    onlyHere.delete(key); // an older value
    return true;
  } catch {
    onlyHere.set(key, value); // storage is full or switched off
    return false;
  }
}

const read = (storage, key) => onlyHere.get(key) ?? JSON.parse(storage.getItem(key));

/** Mark an erase as on its way: once it may have reached the backend, only adding the ink again undoes it. */
export function markSent(storage, { op, type }) {
  if (type !== "remove") return;
  const change = read(storage, op);
  if (!change || change.sent) return;
  const marked = { ...change, sent: true };
  if (onlyHere.has(op)) {
    onlyHere.set(op, marked);
    return;
  }
  if (put(storage, op, marked)) return; // in one step: another tab may be reading it
  forget(storage, op); // makes room
  put(storage, op, marked);
}

/**
 * Undo an erase that never left this device, as if it was never made: putting the
 * ink back could bring back what another tab has erased since. False if it was sent.
 */
export function takeBack(storage, op) {
  const change = read(storage, op);
  if (!change || change.sent) return false;
  forget(storage, op);
  return true;
}

export function forget(storage, op) {
  storage.removeItem(op);
  onlyHere.delete(op);
}

export const anyOnlyHere = () => onlyHere.size > 0;

const PER_REQUEST = 50; // changes, and about as many strokes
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
    const batch = [];
    let strokes = 0;
    while (changes.length > 0 && pageOf(changes[0].op) === page && batch.length < PER_REQUEST && strokes < PER_REQUEST) {
      strokes += changes[0].strokes?.length ?? 0;
      batch.push(changes.shift());
    }
    const still = batch.filter(({ op }) => storage.getItem(op) !== null || onlyHere.has(op)); // not sent by its own tab meanwhile
    if (still.length === 0) continue;
    still.forEach((change) => markSent(storage, change));
    try {
      await send(...page.split("/"), still);
    } catch {
      return;
    }
    still.forEach(({ op }) => forget(storage, op));
  }
}

/** Is a change to any page of this notebook still waiting? */
export function anyUnsent(storage, sessionId) {
  return waitingUnder(storage, `${PREFIX}${sessionId}/`).length > 0;
}

export const keepName = (storage, notebookId, name) => put(storage, NAME_PREFIX + notebookId, name);

/** The notebook's new name if the backend doesn't have it yet, otherwise null. */
export const unsentName = (storage, notebookId) => read(storage, NAME_PREFIX + notebookId);

/** Send the names that are waiting, of any notebook. Those that fail are kept for the next time. */
export async function sendNames(storage, save) {
  for (const key of keysUnder(storage, NAME_PREFIX)) {
    const name = read(storage, key);
    try {
      await save(key.slice(NAME_PREFIX.length), name);
      if (read(storage, key) === name) forget(storage, key); // not if it was changed again meanwhile
    } catch {
      /* still waiting */
    }
  }
}

/** What is still waiting for this page, oldest first. */
export function unsent(storage, sessionId, pageId) {
  return waitingUnder(storage, `${PREFIX}${sessionId}/${pageId}/`);
}

function keysUnder(storage, start) {
  const stored = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  return [...new Set([...stored, ...onlyHere.keys()])].filter((key) => key?.startsWith(start)).sort();
}

function waitingUnder(storage, start) {
  return keysUnder(storage, start)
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
