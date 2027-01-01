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

async function request(path, options) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, options);
  } catch {
    throw new Error("Can't reach the backend. Is it running?");
  }
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const body = await response.json();
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* not JSON: keep the status text */
    }
    throw new Error(detail);
  }
  return response.status === 204 ? null : response.json();
}

const json = (body) => ({ headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const postJson = (path, body) => request(path, { method: "POST", ...json(body) });

export const getHealth = () => request("/api/health");
export const getPage = (sessionId, pageId) => request(`/api/strokes/${sessionId}/${pageId}`);
export const recognizePage = (sessionId, pageId) => request(`/api/recognize/${sessionId}/${pageId}`, { method: "POST" });
export const getNotebooks = () => request("/api/notebooks");
export const saveNotebook = (id, name) => request(`/api/notebooks/${id}`, { method: "PUT", ...json({ name }) });
export const extendNotebook = (id, pages) => request(`/api/notebooks/${id}/pages`, { method: "PUT", ...json({ pages }) });
/** The same changes the WebSocket takes, for a page that isn't open. */
export const sendChange = (sessionId, pageId, { type, strokes, stroke_ids }) =>
  type === "add"
    ? postJson("/api/strokes/ingest", { session_id: sessionId, page_id: pageId, strokes })
    : postJson(`/api/strokes/${sessionId}/${pageId}/remove`, { stroke_ids });
export const compileNotes = (sessionId, pageIds, title, author = "") =>
  postJson("/api/compile", { session_id: sessionId, page_ids: pageIds, title, author });

export const pageSocketUrl = (sessionId, pageId) => `${WS_BASE}/ws/${sessionId}/${pageId}`;
export const handwritingPngUrl = (sessionId, pageId) => `${API_BASE}/api/export/${sessionId}/${pageId}/handwriting.png`;
export const compiledPdfUrl = (sessionId) => `${API_BASE}/api/export/${sessionId}/pdf`;
export const texSourceUrl = (sessionId) => `${API_BASE}/api/export/${sessionId}/tex`;
