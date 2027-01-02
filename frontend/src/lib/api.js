/**
 * Talking to the backend.
 *
 * No address is hard-coded. In development the page is served by Vite on
 * port 5173 and the backend is on the same host, port 8000 -- so whatever
 * host the browser used (localhost on the laptop, the laptop's LAN address
 * on the iPad) also reaches the backend. In a production build the backend
 * serves the page itself, so the API is simply the page's own origin.
 */
const DEV_BACKEND_PORT = 8000;
const { protocol, hostname, host } = window.location;

export const API_BASE = import.meta.env.DEV ? `${protocol}//${hostname}:${DEV_BACKEND_PORT}` : `${protocol}//${host}`;
export const WS_BASE = API_BASE.replace(/^http/, "ws");

const UNREACHABLE = "Can't reach the backend. Is it running?";

/** On a link that has died a request can wait for ever: give up `patience` ms after the last sign of life. */
async function request(path, { patience = 10000, ...options } = {}) {
  const giveUp = new AbortController();
  let timer = setTimeout(() => giveUp.abort(), patience);
  try {
    const response = await fetch(`${API_BASE}${path}`, { ...options, signal: giveUp.signal });
    clearTimeout(timer);
    timer = setTimeout(() => giveUp.abort(), 60000); // a full page is many megabytes
    return await answer(response);
  } catch (failure) {
    throw failure instanceof BackendError ? failure : new Error(UNREACHABLE);
  } finally {
    clearTimeout(timer);
  }
}

class BackendError extends Error {}

async function answer(response) {
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* not JSON: keep the status text */
    }
    throw new BackendError(detail);
  }
  return response.status === 204 ? null : response.json();
}

const WORKING = 600000; // the model and LaTeX can take minutes
const json = (body) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const postJson = (path, body, patience) => request(path, { method: "POST", patience, ...json(body) });

export const getHealth = () => request("/api/health");
export const getPage = (sessionId, pageId) => request(`/api/strokes/${sessionId}/${pageId}`);
export const recognizePage = (sessionId, pageId) => request(`/api/recognize/${sessionId}/${pageId}`, { method: "POST", patience: WORKING });
/** An older backend, until it is restarted, says nothing about deleted pages. */
export const getNotebooks = async () => (await request("/api/notebooks")).map((found) => ({ deleted_pages: [], ...found }));
export const saveNotebook = (id, name) => request(`/api/notebooks/${id}`, { method: "PUT", ...json({ name }) });
export const extendNotebook = (id, pages) => request(`/api/notebooks/${id}/pages`, { method: "PUT", ...json({ pages }) });
/** Deleting only hides it on every device: false takes it back. */
export const setNotebookDeleted = (id, deleted) => request(`/api/notebooks/${id}/deleted`, { method: "PUT", ...json({ deleted }) });
export const setPageDeleted = (id, number, deleted) =>
  request(`/api/notebooks/${id}/pages/${number}/deleted`, { method: "PUT", ...json({ deleted }) });
/** The same changes the WebSocket takes, for a page that isn't open. */
export const sendChanges = (sessionId, pageId, changes) => postJson(`/api/strokes/${sessionId}/${pageId}/changes`, changes, 30000);
export const compileNotes = (sessionId, pageIds, title, author = "") =>
  postJson("/api/compile", { session_id: sessionId, page_ids: pageIds, title, author }, WORKING);

export const pageSocketUrl = (sessionId, pageId) => `${WS_BASE}/ws/${sessionId}/${pageId}`;
export const handwritingPngUrl = (sessionId, pageId) => `${API_BASE}/api/export/${sessionId}/${pageId}/handwriting.png`;
export const compiledPdfUrl = (sessionId) => `${API_BASE}/api/export/${sessionId}/pdf`;
export const texSourceUrl = (sessionId) => `${API_BASE}/api/export/${sessionId}/tex`;
