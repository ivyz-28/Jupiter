/**
 * Changes to a page that the backend hasn't confirmed as saved yet.
 *
 * Each one is its own localStorage entry, so adding one stays quick, a reload
 * doesn't lose it, and two tabs can't overwrite each other's. Changes are
 * sent oldest first and sending one twice is harmless.
 */
const PREFIX = "jupiter-unsent/";
let counter = 0;

/** Keeps the change and returns it with its key (`op`) and whether it was `kept`. */
export function keep(storage, sessionId, pageId, message) {
  counter += 1;
  const order = `${Date.now()}-${String(counter).padStart(6, "0")}-${Math.random().toString(36).slice(2, 6)}`;
  const op = `${PREFIX}${sessionId}/${pageId}/${order}`;
  let kept = true;
  try {
    storage.setItem(op, JSON.stringify(message));
  } catch {
    kept = false; // storage is full or switched off: it is only in this tab
  }
  return { ...message, op, kept };
}

export function forget(storage, op) {
  storage.removeItem(op);
}

/**
 * Send what is waiting for pages other than the open one, which sends its own.
 * Stops at the first failure: the rest waits for the next time.
 */
export async function sendLeftovers(storage, openSessionId, openPageId, send) {
  for (const change of waitingUnder(storage, PREFIX)) {
    const [, sessionId, pageId] = change.op.split("/");
    if (sessionId === openSessionId && pageId === openPageId) continue;
    if (storage.getItem(change.op) === null) continue; // its own tab has sent it meanwhile
    try {
      await send(sessionId, pageId, change);
    } catch {
      return;
    }
    forget(storage, change.op);
  }
}

/** What is still waiting for this page, oldest first. */
export function unsent(storage, sessionId, pageId) {
  return waitingUnder(storage, `${PREFIX}${sessionId}/${pageId}/`);
}

function waitingUnder(storage, start) {
  return Array.from({ length: storage.length }, (_, i) => storage.key(i))
    .filter((key) => key?.startsWith(start))
    .sort()
    .map((op) => ({ ...JSON.parse(storage.getItem(op)), op, kept: true, found: true }));
}

/** Leaves out changes found here at the start that another tab has sent since: a
 *  late repeat could undo what that tab did next (an erase, then its undo). */
export function stillUnsent(storage, changes) {
  return changes.filter((change) => !change.found || storage.getItem(change.op) !== null);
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
