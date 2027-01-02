import { useCallback, useEffect, useRef, useState } from "react";

import { useSetting } from "../hooks/useSetting";
import { extendNotebook, getNotebooks, saveNotebook, setPageDeleted } from "../lib/api";
import { anyUnsent, keepName, sendNames, unsent, unsentName } from "../lib/outbox";
import { neighbour, nextPage, pageId, pagesLeft, positionOf, previousPage } from "../lib/pages";
import DeletedPages from "./DeletedPages";
import Sheet from "./Sheet";
import TitleBlock from "./TitleBlock";

export const DEFAULT_NAME = "Untitled Notes";
export const REFRESH_MS = 3000; // how soon a name or page from another device shows
export const NOTICE_MS = 10000; // how long a deletion can be undone from its notice
const RESULT_MS = 10000; // how long there is to download a PDF before the LaTeX view follows the writing again
const DRAWS = ["pen", "sketch", "shape"];
export const lastKnown = new Map(); // the pages of every notebook this tab has listed or opened, to use until the backend answers

/**
 * An open notebook, showing one of its pages. Its id is the session id of its
 * pages. What is kept here outlives turning the page; the rest is in Sheet.
 */
export default function Notebook({ sessionId, pageNumber }) {
  const [title, setTitle] = useState(() => unsentName(localStorage, sessionId) ?? DEFAULT_NAME);
  const savedTitle = useRef(DEFAULT_NAME);
  const [titleError, setTitleError] = useState("");
  // Null until the backend has said: adding a page then could open one that exists. With the deleted pages.
  const [count, setCount] = useState(() => lastKnown.get(sessionId)?.count ?? null);
  const [deleted, setDeleted] = useState(() => lastKnown.get(sessionId)?.deleted ?? []);
  useEffect(() => { lastKnown.set(sessionId, { count, deleted }); }, [sessionId, count, deleted]);
  const pageCount = Math.max(count ?? 1, pageNumber);
  const pages = pagesLeft(pageCount, deleted.filter((number) => number !== pageNumber)); // the open page is one until it is left
  const [connected, setConnected] = useState(false);
  const [pen, setPen] = useState({ tool: "pen", drawing: "pen", color: "#20242B", width: 2.5 });
  const [view, setView] = useSetting("jupiter-view", "both");
  const [fingerDraws, setFingerDraws] = useSetting("jupiter-finger-draws", "0");
  const [showSource, setShowSource] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [note, setNote] = useState(null); // { tone, text, at?: the page it is for, undo? }
  const [menuSlot, setMenuSlot] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const polls = useRef({ asked: 0, newest: 0 }); // a late answer must not undo a newer one, or a change made here
  // { page: whose ink changed last, on any device; writes: how often any did; left: that page, if the LaTeX view was turned away from it by hand;
  // stay: until when the LaTeX view doesn't follow, for the sake of a PDF }
  const written = useRef({});
  const [compiling, setCompiling] = useState(false);
  const onCompiling = useCallback((on) => {
    setCompiling(on);
    written.current.stay = on ? Infinity : Date.now() + RESULT_MS;
  }, []);

  /** Send the name if it is waiting. It stays on this device until the backend has it. */
  const sendName = useCallback(async () => {
    await sendNames(localStorage, saveNotebook);
    setTitleError(unsentName(localStorage, sessionId) === null ? ""
      : "The notebook's new name hasn't reached the backend yet. It is kept on this device and sent when Jupiter is back at this address.");
  }, [sessionId]);

  useEffect(() => {
    if (!connected) return undefined;
    const timer = setInterval(() => setRefresh((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [connected]);

  // Replaces the address, so the back button leaves the notebook instead of turning back every page.
  const goTo = useCallback((number) => {
    const open = window.location.hash.slice(1).split("/")[0] === sessionId; // or left, while the backend was asked
    if (open) window.location.replace(number ? `#${sessionId}/${number}` : "#");
  }, [sessionId]);

  // The name and pages as they are now, which another device may have changed.
  useEffect(() => {
    if (!connected) return;
    const turn = (polls.current.asked += 1);
    sendName().then(getNotebooks)
      .then((notebooks) => {
        if (turn <= polls.current.newest) return undefined;
        polls.current.newest = turn;
        const found = notebooks.find(({ id }) => id === sessionId);
        if (!found) {
          setCount((known) => known ?? 1);
          return undefined;
        }
        if (found.deleted && !anyUnsent(localStorage, sessionId)) { // unsent ink takes it back
          goTo(null); // the list
          return undefined;
        }
        const before = savedTitle.current;
        savedTitle.current = found.name;
        setTitle((shown) => (shown === before ? found.name : shown)); // not while it is being changed here
        setCount((known) => Math.max(known ?? 1, found.pages));
        setDeleted(found.deleted_pages);
        const { writes, left, stay = 0 } = written.current;
        written.current = { stay, page: found.writing, writes: found.writes, left: left === found.writing ? left : undefined };
        if (view === "latex" && Date.now() > stay && writes !== undefined && found.writes !== writes && found.writing !== left
          && pagesLeft(found.pages, found.deleted_pages).includes(found.writing)) goTo(found.writing);
        return count > found.pages ? extendNotebook(sessionId, count) : undefined; // pages added while offline
      })
      .catch(() => {});
  }, [connected, sessionId, pageNumber, count, view, sendName, goTo, refresh]);

  // A deleted page is left, whoever deleted it. Not before its unsent ink is sent, which takes it back.
  useEffect(() => {
    if (!deleted.includes(pageNumber) || unsent(localStorage, sessionId, pageId(pageNumber)).length > 0) return;
    const to = neighbour(pagesLeft(pageCount, deleted), pageNumber);
    if (!to) return;
    goTo(to);
    setNote((old) => (old?.at === to ? old
      : { at: to, tone: "info", text: "That page was deleted. To take it back, open Deleted pages in the ⋯ menu." }));
  }, [deleted, pageNumber, pageCount, sessionId, goTo]);

  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  const saveTitle = async () => {
    const name = title.trim() || DEFAULT_NAME;
    setTitle(name);
    if (name === savedTitle.current && unsentName(localStorage, sessionId) === null) return;
    keepName(localStorage, sessionId, name);
    await sendName();
    if (unsentName(localStorage, sessionId) === null) savedTitle.current = name;
  };

  const addPage = () => {
    setCount(pageCount + 1); // saved by the effect above
    goTo(pageCount + 1);
  };

  /** Show what the backend has just done. */
  const markDeleted = (number, gone) => {
    polls.current.newest = polls.current.asked;
    setDeleted((old) => (gone ? [...old, number].sort((a, b) => a - b) : old.filter((other) => other !== number)));
  };
  const restorePage = async (number) => {
    setShowDeleted(false);
    try {
      await setPageDeleted(sessionId, number, false);
      markDeleted(number, false);
      setNote(null);
      goTo(number);
    } catch (failure) {
      setNote({ tone: "bad", text: failure.message });
    }
  };
  const deletePage = async (sendInk) => {
    try {
      if (!(await sendInk())) throw new Error("Some ink hasn't reached the backend yet, and would bring the page back. Try again in a moment.");
      await extendNotebook(sessionId, pageCount); // it may not know a page added just now
      await setPageDeleted(sessionId, pageNumber, true);
      markDeleted(pageNumber, true); // the effect above leaves it
      setNote({ at: neighbour(pages, pageNumber), tone: "info", text: "Page deleted.", undo: () => restorePage(pageNumber) });
    } catch (failure) {
      setNote({ tone: "bad", text: failure.message });
    }
  };

  const changePen = (change) => setPen((old) => {
    const next = { ...old, tool: old.drawing, ...change }; // a colour or width is for drawing
    return DRAWS.includes(next.tool) ? { ...next, drawing: next.tool } : next;
  });

  const turnByHand = (number) => {
    if (view === "latex") written.current.left = written.current.page; // stay there until another page is written on
    goTo(number);
  };
  const changeView = (next) => {
    written.current.left = undefined;
    setView(next);
  };
  const next = nextPage(pages, pageNumber);
  const previous = previousPage(pages, pageNumber);
  const turnTo = (number, icon) => ({ label: `for page ${positionOf(pages, number)}`, icon, onTurn: () => goTo(number) });

  return (
    <div className="app">
      <TitleBlock title={title} onTitleChange={setTitle} onTitleDone={saveTitle}
        pages={pages} pageNumber={pageNumber} countKnown={count !== null} onGoTo={turnByHand} onAddPage={addPage}
        view={view} onViewChange={changeView} connected={connected} menuRef={setMenuSlot} />
      <Sheet key={`${sessionId}/${pageNumber}`} sessionId={sessionId} pageNumber={pageNumber} pages={pages} countKnown={count !== null}
        title={title.trim() || DEFAULT_NAME} titleError={titleError} note={note && (note.at ?? pageNumber) === pageNumber ? note : null}
        onConnected={setConnected} view={view} menuSlot={menuSlot} compiling={compiling} onCompiling={onCompiling}
        pen={pen} onPenChange={changePen} fingerDraws={fingerDraws === "1"} onFingerDrawsChange={(on) => setFingerDraws(on ? "1" : "0")}
        showSource={showSource} onToggleSource={() => setShowSource((value) => !value)}
        onDelete={deletePage} deletedCount={deleted.length} onShowDeleted={() => setShowDeleted(true)}
        pullUp={next ? turnTo(next, "↓") : count !== null && { label: "to add a page", icon: "+", onTurn: addPage }}
        pullDown={previous ? turnTo(previous, "↑") : null} />
      {showDeleted && (
        <DeletedPages sessionId={sessionId} pageCount={pageCount} deleted={deleted} onRestore={restorePage} onClose={() => setShowDeleted(false)} />
      )}
    </div>
  );
}
