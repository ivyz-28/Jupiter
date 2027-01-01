import { useCallback, useEffect, useRef, useState } from "react";

import { getHealth, getPage, pageSocketUrl, recognizePage, sendChange } from "../lib/api";
import { anyOnlyHere, applyUnsent, forget, keep, markSent, sendLeftovers, takeBack, unsent } from "../lib/outbox";

const EMPTY = { regions: [], results: [] };
const seen = new Map(); // the ink of every page this tab has loaded, to show it again while offline
const STROKES_PER_MESSAGE = 50; // the backend's WebSocket refuses messages over 16 MB, and a full page can be more

/**
 * One page of notes: its ink, the live link to the backend, and the latest
 * recognition.
 *
 * The backend holds the page; other tabs and devices may be changing it too,
 * so this one only ever sends what was added or removed here, never the whole
 * page. Each change is kept on this device until the backend confirms it is
 * saved. Every time the link comes up, the saved page is fetched, the
 * unconfirmed changes are made to it, and those are sent again.
 *
 * Give the component a `key` made from the ids: ink and undo belong to one page.
 */
export function usePage(sessionId, pageId) {
  const key = `${sessionId}/${pageId}`;
  const [strokes, setStrokes] = useState(() => seen.get(key) ?? []);
  const [loaded, setLoaded] = useState(() => seen.has(key)); // false: there may be saved ink that isn't shown
  const [recognition, setRecognition] = useState(EMPTY);
  const [connected, setConnected] = useState(null); // null until the first try has worked or failed
  const [engine, setEngine] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState("");
  const [undoDepth, setUndoDepth] = useState(0);
  const [onlyInTab, setOnlyInTab] = useState(false); // unsent ink that a reload would lose

  const strokesRef = useRef(strokes); // always the current ink, for socket callbacks
  const socketRef = useRef(null);
  const undoStack = useRef([]);
  const waiting = useRef([]); // changes the backend hasn't confirmed, oldest first

  const commit = useCallback((next) => {
    strokesRef.current = next;
    if (seen.has(key)) seen.set(key, next);
    setStrokes(next);
  }, [key]);

  const send = useCallback((message) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    if (message.op) markSent(localStorage, message);
    socket.send(JSON.stringify(message));
    return true;
  }, []);

  const setWaiting = useCallback((changes) => {
    waiting.current = changes;
    setOnlyInTab(anyOnlyHere());
  }, []);

  /** Send everything that is waiting for this page, also what another tab left behind. */
  const sendWaiting = useCallback(() => {
    // Read again: another tab may have sent some of these, and a late repeat could undo what it did next.
    setWaiting(unsent(localStorage, sessionId, pageId));
    waiting.current.forEach(send);
  }, [send, setWaiting, sessionId, pageId]);

  /** Send a change to the ink, or hold on to it until the link is back. Returns its key. */
  const submit = useCallback((message) => {
    const change = keep(localStorage, sessionId, pageId, message);
    setWaiting([...waiting.current, change]);
    send(change);
    return change.op;
  }, [send, setWaiting, sessionId, pageId]);

  useEffect(() => {
    let disposed = false;
    let attempts = 0;
    let retryTimer;
    let socket;

    const onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "status") {
        setEngine(message.engine);
      } else if (message.type === "saved") {
        forget(localStorage, message.op);
        setWaiting(waiting.current.filter((change) => change.op !== message.op));
      } else if (message.type === "recognizing") {
        setRecognizing(true);
      } else if (message.type === "recognition") {
        setRecognition({ regions: message.regions, results: message.results });
        if (message.current) setRecognizing(false);
        setError("");
      } else if (message.type === "error") {
        setError(message.message);
        setRecognizing(false);
      }
    };

    const retry = (action) => {
      retryTimer = setTimeout(action, Math.min(500 * 2 ** attempts, 5000));
      attempts += 1;
    };

    const connect = () => {
      socket = new WebSocket(pageSocketUrl(sessionId, pageId));
      socketRef.current = socket;
      socket.onopen = () => {
        attempts = 0;
        setConnected(true);
        setError("");
        sendWaiting();
        send({ type: "recognize" });
        sendLeftovers(localStorage, sessionId, pageId, sendChange);
      };
      socket.onmessage = onMessage;
      socket.onclose = () => {
        setConnected(false);
        setRecognizing(false);
        if (disposed) return;
        retry(load);
      };
    };

    // Fetch the page as it is now, then go live.
    const load = () => getPage(sessionId, pageId).then(
      (page) => {
        if (disposed) return;
        const still = unsent(localStorage, sessionId, pageId); // another tab may have changed the page since
        const sentElsewhere = waiting.current.some(({ op }) => !still.some((change) => change.op === op));
        setWaiting(still);
        if (sentElsewhere) { // perhaps after this copy of the page was read, which then misses it
          load();
          return;
        }
        setLoaded(true);
        const ids = (strokes) => strokes.map((stroke) => stroke.id).join();
        const now = applyUnsent(page.strokes, waiting.current);
        if (ids(now) !== ids(strokesRef.current)) commit(now); // the same ink keeps its PDF links
        seen.set(key, strokesRef.current);
        setRecognition({ regions: page.regions, results: page.results });
        connect();
      },
      () => {
        if (disposed) return;
        setConnected(false);
        retry(load);
      },
    );
    setWaiting(unsent(localStorage, sessionId, pageId));
    commit(applyUnsent(strokesRef.current, waiting.current)); // shown even if the backend can't be reached
    load();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      if (socket) socket.close();
    };
  }, [sessionId, pageId, key, commit, send, sendWaiting, setWaiting]);

  // While the model is still loading, keep asking until it is ready.
  useEffect(() => {
    if (engine?.state !== "loading") return undefined;
    const timer = setInterval(() => {
      getHealth().then((health) => setEngine(health.engine)).catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [engine?.state]);

  const remember = (entry) => {
    undoStack.current.push(entry);
    if (undoStack.current.length > 200) undoStack.current.shift();
    setUndoDepth(undoStack.current.length);
  };

  const addStroke = useCallback((stroke) => {
    commit([...strokesRef.current, stroke]);
    remember({ added: [stroke] });
    submit({ type: "add", strokes: [stroke] });
  }, [commit, submit]);

  const eraseStrokes = useCallback((ids) => {
    const doomed = new Set(ids);
    const removed = strokesRef.current.filter((stroke) => doomed.has(stroke.id));
    if (removed.length === 0) return;
    commit(strokesRef.current.filter((stroke) => !doomed.has(stroke.id)));
    const op = submit({ type: "remove", stroke_ids: removed.map((stroke) => stroke.id) });
    remember({ removed, op });
  }, [commit, submit]);

  const clear = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    eraseStrokes(strokesRef.current.map((stroke) => stroke.id)); // not ink added elsewhere that isn't shown here
    setRecognition(EMPTY);
  }, [eraseStrokes]);

  const undo = useCallback(() => {
    const entry = undoStack.current.pop();
    setUndoDepth(undoStack.current.length);
    if (!entry) return;
    if (entry.added) {
      const ids = new Set(entry.added.map((stroke) => stroke.id));
      commit(strokesRef.current.filter((stroke) => !ids.has(stroke.id)));
      submit({ type: "remove", stroke_ids: [...ids] });
    } else {
      commit(applyUnsent(strokesRef.current, [{ type: "add", strokes: entry.removed }])); // another device may have put some back
      if (takeBack(localStorage, entry.op)) {
        setWaiting(waiting.current.filter((change) => change.op !== entry.op));
        return;
      }
      for (let i = 0; i < entry.removed.length; i += STROKES_PER_MESSAGE) {
        submit({ type: "add", strokes: entry.removed.slice(i, i + STROKES_PER_MESSAGE) });
      }
    }
  }, [commit, setWaiting, submit]);

  const recognizeNow = useCallback(async () => {
    if (send({ type: "recognize" })) return;
    // No live link: ask over plain HTTP instead.
    setRecognizing(true);
    try {
      const update = await recognizePage(sessionId, pageId);
      setRecognition({ regions: update.regions, results: update.results });
      setError("");
    } catch (failure) {
      setError(failure.message);
    } finally {
      setRecognizing(false);
    }
  }, [send, sessionId, pageId]);

  return {
    strokes, recognition, connected, engine, recognizing, error, onlyInTab, loaded,
    canUndo: undoDepth > 0,
    addStroke, eraseStrokes, clear, undo, recognizeNow, sendWaiting,
  };
}
