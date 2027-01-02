import { useCallback, useEffect, useRef, useState } from "react";

import { getHealth, getPage, pageSocketUrl, recognizePage, sendChanges } from "../lib/api";
import { newStrokeId } from "../lib/ink";
import { anyOnlyHere, applyUnsent, forget, keep, markSent, sendLeftovers, takeBack, unsent } from "../lib/outbox";

const EMPTY = { regions: [], results: [] };
const seen = new Map(); // the ink of every page this tab has loaded, to show it again while offline
const STROKES_PER_MESSAGE = 50; // the backend's WebSocket refuses messages over 16 MB, and a full page can be more
const ANSWER_MS = 5000; // the backend answers in milliseconds: silence this long means the link is gone, though it may look open

/**
 * One page of notes: its ink, the live link to the backend, and the latest
 * recognition.
 *
 * The backend holds the page; other tabs and devices may be changing it too,
 * so this one only ever sends what was added or removed here, never the whole
 * page. Each change is kept on this device until the backend confirms it is
 * saved. Every time the link comes up, the saved page is fetched, the
 * unconfirmed changes are made to it, and those are sent again. While it is
 * up, the backend passes on what the others change.
 *
 * `reading`: is the typeset side shown? The backend reads the ink by itself only
 * for those who show it.
 *
 * Give the component a `key` made from the ids: ink and undo belong to one page.
 */
export function usePage(sessionId, pageId, reading) {
  const key = `${sessionId}/${pageId}`;
  const [strokes, setStrokes] = useState(() => seen.get(key) ?? []);
  const [loaded, setLoaded] = useState(() => seen.has(key)); // false: there may be saved ink that isn't shown
  const [recognition, setRecognition] = useState(EMPTY);
  const [connected, setConnected] = useState(null); // null until the first try has worked or failed
  const [engine, setEngine] = useState(null);
  const [recognizing, setRecognizing] = useState(false);
  const [error, setError] = useState("");
  const [depth, setDepth] = useState({ undo: 0, redo: 0 });
  const [onlyInTab, setOnlyInTab] = useState(false); // unsent ink that a reload would lose

  const strokesRef = useRef(strokes); // always the current ink, for socket callbacks
  const socketRef = useRef(null);
  const history = useRef({ undo: [], redo: [] }); // changes to make: { added, removed, op }. If there are both, each added stroke takes the place of one removed
  const waiting = useRef([]); // changes the backend hasn't confirmed, oldest first
  const readingRef = useRef(reading);
  const answers = useRef({ due: 0, timer: 0, onSilence: null }); // what the open link still has to answer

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
    if (message.op || message.type === "load") {
      const link = answers.current;
      if (link.due === 0) link.timer = setTimeout(link.onSilence, ANSWER_MS);
      link.due += 1;
    }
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

  /** Say whether this device shows what the ink is read as, and ask for it if so. */
  const sendReading = useCallback(() => {
    send({ type: "reading", on: readingRef.current });
    if (readingRef.current) send({ type: "recognize" });
  }, [send]);
  useEffect(() => {
    if (readingRef.current === reading) return;
    readingRef.current = reading;
    sendReading();
  }, [reading, sendReading]);

  useEffect(() => {
    let disposed = false;
    let attempts = 0;
    let retryTimer;
    let socket;
    let fetched = ""; // the ids of the ink in the last copy of the page
    let canLoad = false; // an older backend can't
    const link = answers.current;

    const idsOf = (strokes) => strokes.map((stroke) => stroke.id).join();
    /** Show this ink with the unconfirmed changes made to it. */
    const show = (ink) => {
      const now = applyUnsent(ink, waiting.current);
      if (idsOf(now) !== idsOf(strokesRef.current)) commit(now); // the same ink keeps its PDF links
    };

    const onMessage = (event) => {
      const message = JSON.parse(event.data);
      if (["saved", "page", "error"].includes(message.type)) {
        clearTimeout(link.timer);
        link.due = Math.max(link.due - 1, 0);
        if (link.due > 0) link.timer = setTimeout(link.onSilence, ANSWER_MS);
      }
      if (message.type === "status") {
        setEngine(message.engine);
        canLoad = message.stroke_ids !== undefined;
        if (canLoad && message.stroke_ids.join() !== fetched) send({ type: "load" }); // changed between the copy and the link
      } else if (message.type === "add" || message.type === "remove") {
        show(applyUnsent(strokesRef.current, [message]));
      } else if (message.type === "page") {
        show(message.strokes);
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
      link.timer = setTimeout(link.onSilence, ANSWER_MS);
      socket.onopen = () => {
        clearTimeout(link.timer);
        attempts = 0;
        setConnected(true);
        setError("");
        sendWaiting();
        sendReading();
        sendLeftovers(localStorage, sessionId, pageId, sendChanges);
      };
      socket.onmessage = onMessage;
      socket.onclose = onClose;
    };

    const onClose = () => {
      clearTimeout(link.timer);
      link.due = 0;
      setConnected(false);
      setRecognizing(false);
      if (disposed) return;
      retry(load);
    };
    link.onSilence = () => {
      socket.onmessage = null;
      socket.onclose = null; // on a dead link it can take a minute to come
      socket.close();
      onClose();
    };
    // A device that was asleep may have missed changes, or its link may be gone.
    const onWake = () => {
      if (canLoad && document.visibilityState === "visible") send({ type: "load" });
    };
    document.addEventListener("visibilitychange", onWake);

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
        fetched = idsOf(page.strokes);
        show(page.strokes);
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
      document.removeEventListener("visibilitychange", onWake);
      clearTimeout(retryTimer);
      clearTimeout(link.timer);
      if (socket) socket.close();
    };
  }, [sessionId, pageId, key, commit, send, sendReading, sendWaiting, setWaiting]);

  // While the model is still loading, keep asking until it is ready.
  useEffect(() => {
    if (engine?.state !== "loading") return undefined;
    const timer = setInterval(() => {
      getHealth().then((health) => setEngine(health.engine)).catch(() => {});
    }, 1500);
    return () => clearInterval(timer);
  }, [engine?.state]);

  /**
   * Change the ink here and send the change. `op` is the erase it undoes, if it
   * undoes one. Returns the opposite change, which undoes it.
   */
  const make = useCallback((wanted) => {
    const { op } = wanted;
    const here = new Set(strokesRef.current.map((stroke) => stroke.id)); // another device may have erased some already
    const removed = wanted.removed.filter((stroke) => here.has(stroke.id));
    // Moved ink comes in the place of what is removed: what was erased elsewhere stays away.
    const added = wanted.removed.length ? wanted.added.filter((_, i) => here.has(wanted.removed[i].id)) : wanted.added;
    const doomed = new Set(removed.map((stroke) => stroke.id));
    const left = strokesRef.current.filter((stroke) => !doomed.has(stroke.id));
    commit(applyUnsent(left, [{ type: "add", strokes: added }])); // or have put some back
    if (op && takeBack(localStorage, op)) setWaiting(waiting.current.filter((change) => change.op !== op));
    else {
      for (let i = 0; i < added.length; i += STROKES_PER_MESSAGE) submit({ type: "add", strokes: added.slice(i, i + STROKES_PER_MESSAGE) });
    }
    return { added: removed, removed: added, op: removed.length > 0 ? submit({ type: "remove", stroke_ids: [...doomed] }) : undefined };
  }, [commit, setWaiting, submit]);

  const showDepth = () => setDepth({ undo: history.current.undo.length, redo: history.current.redo.length });

  /** Make a change of one undo step. */
  const change = useCallback((added, removed) => {
    const { undo: undone } = history.current;
    undone.push(make({ added, removed }));
    if (undone.length > 200) undone.shift();
    history.current.redo = [];
    showDepth();
  }, [make]);

  const step = useCallback((from, to) => {
    const entry = history.current[from].pop();
    if (!entry) return;
    history.current[to].push(make(entry));
    showDepth();
  }, [make]);
  const undo = useCallback(() => step("undo", "redo"), [step]);
  const redo = useCallback(() => step("redo", "undo"), [step]);

  const withIds = (ids) => {
    const wanted = new Set(ids);
    return strokesRef.current.filter((stroke) => wanted.has(stroke.id));
  };

  const addStroke = useCallback((stroke) => change([stroke], []), [change]);

  const eraseStrokes = useCallback((ids) => {
    const removed = withIds(ids);
    if (removed.length > 0) change([], removed);
  }, [change]);

  /** Move ink. The moved strokes are new ones, so that a late copy of an older change can't touch them. Returns their ids. */
  const moveStrokes = useCallback((ids, dx, dy) => {
    const removed = withIds(ids);
    if (removed.length === 0) return [];
    const to = (value) => Math.round(value * 100) / 100;
    const added = removed.map((stroke) => ({
      ...stroke, id: newStrokeId(), points: stroke.points.map((point) => ({ ...point, x: to(point.x + dx), y: to(point.y + dy) })),
    }));
    change(added, removed);
    return added.map((stroke) => stroke.id);
  }, [change]);

  const clear = useCallback(() => {
    eraseStrokes(strokesRef.current.map((stroke) => stroke.id)); // not ink added elsewhere that isn't shown here
    setRecognition(EMPTY);
  }, [eraseStrokes]);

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
    canUndo: depth.undo > 0, canRedo: depth.redo > 0,
    addStroke, eraseStrokes, moveStrokes, clear, undo, redo, recognizeNow, sendWaiting,
  };
}
