import { useCallback, useEffect, useRef, useState } from "react";

import { getHealth, getPage, pageSocketUrl, recognizePage } from "../lib/api";
import { mergeStrokes } from "../lib/ink";

const EMPTY = { regions: [], results: [] };

/**
 * One page of notes: its ink, the live link to the backend, and the latest
 * recognition.
 *
 * The browser holds the ink. Every change is sent over the WebSocket as it
 * happens; whenever the socket (re)connects the whole page is sent again, so
 * a backend restart or a dropped Wi-Fi connection never loses what is on
 * screen. On first load the saved ink is fetched from the backend, and nothing
 * is sent until that has worked: a sync makes the saved page match the screen,
 * so syncing a page that never loaded would erase it.
 */
export function usePage(sessionId, pageId) {
  const [strokes, setStrokes] = useState([]);
  const [recognition, setRecognition] = useState(EMPTY);
  const [connected, setConnected] = useState(false);
  const [engine, setEngine] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState("");
  const [undoDepth, setUndoDepth] = useState(0);

  const strokesRef = useRef(strokes); // always the current ink, for socket callbacks
  const socketRef = useRef(null);
  const undoStack = useRef([]);

  const commit = useCallback((next) => {
    strokesRef.current = next;
    setStrokes(next);
  }, []);

  const send = useCallback((message) => {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false; // re-synced on reconnect
    socket.send(JSON.stringify(message));
    return true;
  }, []);

  useEffect(() => {
    let disposed = false;
    let attempts = 0;
    let retryTimer;
    let socket;

    const onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.type === "status") {
        setEngine(message.engine);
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
        socket.send(JSON.stringify({ type: "sync", strokes: strokesRef.current }));
      };
      socket.onmessage = onMessage;
      socket.onclose = () => {
        setConnected(false);
        setRecognizing(false);
        if (disposed) return;
        retry(connect);
      };
    };

    // Bring back the page's ink (tab reload, backend restart), then go live.
    const load = () => getPage(sessionId, pageId).then(
      (page) => {
        if (disposed) return;
        commit(mergeStrokes(page.strokes, strokesRef.current));
        setRecognition({ regions: page.regions, results: page.results });
        connect();
      },
      () => {
        if (!disposed) retry(load);
      },
    );
    load();

    return () => {
      disposed = true;
      clearTimeout(retryTimer);
      if (socket) socket.close();
    };
  }, [sessionId, pageId, commit]);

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
    send({ type: "add", strokes: [stroke] });
  }, [commit, send]);

  const eraseStrokes = useCallback((ids) => {
    const doomed = new Set(ids);
    const removed = strokesRef.current.filter((stroke) => doomed.has(stroke.id));
    if (removed.length === 0) return;
    commit(strokesRef.current.filter((stroke) => !doomed.has(stroke.id)));
    remember({ removed });
    send({ type: "remove", stroke_ids: removed.map((stroke) => stroke.id) });
  }, [commit, send]);

  const clear = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    remember({ removed: strokesRef.current });
    commit([]);
    setRecognition(EMPTY);
    send({ type: "clear" });
  }, [commit, send]);

  const undo = useCallback(() => {
    const entry = undoStack.current.pop();
    setUndoDepth(undoStack.current.length);
    if (!entry) return;
    if (entry.added) {
      const ids = new Set(entry.added.map((stroke) => stroke.id));
      commit(strokesRef.current.filter((stroke) => !ids.has(stroke.id)));
      send({ type: "remove", stroke_ids: [...ids] });
    } else {
      commit([...strokesRef.current, ...entry.removed]);
      send({ type: "add", strokes: entry.removed });
    }
  }, [commit, send]);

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
    strokes, recognition, connected, engine, recognizing, error,
    canUndo: undoDepth > 0,
    addStroke, eraseStrokes, clear, undo, recognizeNow,
  };
}
