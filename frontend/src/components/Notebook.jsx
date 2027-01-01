import { useCallback, useEffect, useRef, useState } from "react";

import { extendNotebook, getNotebooks, saveNotebook } from "../lib/api";
import { keepName, sendNames, unsentName } from "../lib/outbox";
import Sheet from "./Sheet";
import TitleBlock from "./TitleBlock";

export const DEFAULT_NAME = "Untitled Notes";
export const REFRESH_MS = 3000; // how soon a name or page from another device shows

/**
 * An open notebook, showing one of its pages. Its id is the session id of its
 * pages. What is kept here outlives turning the page; the rest is in Sheet.
 */
export default function Notebook({ sessionId, pageNumber }) {
  const [title, setTitle] = useState(() => unsentName(localStorage, sessionId) ?? DEFAULT_NAME);
  const savedTitle = useRef(DEFAULT_NAME);
  const [titleError, setTitleError] = useState("");
  const [count, setCount] = useState(null); // null until the backend has said: adding a page then could open one that exists
  const pageCount = Math.max(count ?? 1, pageNumber);
  const [link, setLink] = useState({ connected: false, engine: null });
  const [pen, setPen] = useState({ tool: "pen", color: "#20242B", width: 2.5 });
  const [showSource, setShowSource] = useState(false);
  const [refresh, setRefresh] = useState(0);

  /** Send the name if it is waiting. It stays on this device until the backend has it. */
  const sendName = useCallback(async () => {
    await sendNames(localStorage, saveNotebook);
    setTitleError(unsentName(localStorage, sessionId) === null ? ""
      : "The notebook's new name hasn't reached the backend yet. It is kept on this device and sent when Jupiter is back at this address.");
  }, [sessionId]);

  useEffect(() => {
    if (!link.connected) return undefined;
    const timer = setInterval(() => setRefresh((n) => n + 1), REFRESH_MS);
    return () => clearInterval(timer);
  }, [link.connected]);

  // The name and pages as they are now, which another device may have changed.
  useEffect(() => {
    if (!link.connected) return;
    sendName().then(getNotebooks)
      .then((notebooks) => {
        const found = notebooks.find(({ id }) => id === sessionId);
        if (!found) {
          setCount((known) => known ?? 1);
          return undefined;
        }
        const before = savedTitle.current;
        savedTitle.current = found.name;
        setTitle((shown) => (shown === before ? found.name : shown)); // not while it is being changed here
        setCount((known) => Math.max(known ?? 1, found.pages));
        return count > found.pages ? extendNotebook(sessionId, count) : undefined; // pages added while offline
      })
      .catch(() => {});
  }, [link.connected, sessionId, pageNumber, count, sendName, refresh]);

  const saveTitle = async () => {
    const name = title.trim() || DEFAULT_NAME;
    setTitle(name);
    if (name === savedTitle.current && unsentName(localStorage, sessionId) === null) return;
    keepName(localStorage, sessionId, name);
    await sendName();
    if (unsentName(localStorage, sessionId) === null) savedTitle.current = name;
  };

  // Replaces the address, so the back button leaves the notebook instead of turning back every page.
  const goTo = (number) => window.location.replace(`#${sessionId}/${number}`);
  const addPage = () => {
    setCount(pageCount + 1); // saved by the effect above
    goTo(pageCount + 1);
  };
  const last = pageNumber === pageCount;

  const showLink = useCallback(({ connected, engine }) => {
    setLink((old) => ({ connected, engine: engine ?? old.engine }));
  }, []);

  return (
    <div className="app">
      <TitleBlock title={title} onTitleChange={setTitle} onTitleDone={saveTitle}
        pageNumber={pageNumber} pageCount={pageCount} countKnown={count !== null} onGoTo={goTo} onAddPage={addPage}
        connected={link.connected} engine={link.engine} />
      <Sheet key={`${sessionId}/${pageNumber}`} sessionId={sessionId} pageNumber={pageNumber} pageCount={pageCount} countKnown={count !== null}
        title={title.trim() || DEFAULT_NAME} titleError={titleError} onLink={showLink}
        pen={pen} onPenChange={(change) => setPen((old) => ({ ...old, ...change }))}
        showSource={showSource} onToggleSource={() => setShowSource((value) => !value)}
        pullUp={last ? count !== null && { label: "to add a page", icon: "+", onTurn: addPage } : { label: `for page ${pageNumber + 1}`, icon: "↓", onTurn: () => goTo(pageNumber + 1) }}
        pullDown={pageNumber > 1 ? { label: `for page ${pageNumber - 1}`, icon: "↑", onTurn: () => goTo(pageNumber - 1) } : null} />
    </div>
  );
}
