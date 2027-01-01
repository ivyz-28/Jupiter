import { useCallback, useEffect, useRef, useState } from "react";

import { extendNotebook, getNotebooks, saveNotebook } from "../lib/api";
import Sheet from "./Sheet";
import TitleBlock from "./TitleBlock";

export const DEFAULT_NAME = "Untitled Notes";

/**
 * An open notebook, showing one of its pages. Its id is the session id of its
 * pages. What is kept here outlives turning the page; the rest is in Sheet.
 */
export default function Notebook({ sessionId, pageNumber }) {
  const [title, setTitle] = useState(DEFAULT_NAME);
  const savedTitle = useRef(title);
  const [titleError, setTitleError] = useState("");
  const [count, setCount] = useState(null); // null until the backend has said: adding a page then could open one that exists
  const pageCount = Math.max(count ?? 1, pageNumber);
  const [link, setLink] = useState({ connected: false, engine: null });
  const [pen, setPen] = useState({ tool: "pen", color: "#20242B", width: 2.5 });
  const [showSource, setShowSource] = useState(false);

  // The name and pages as they are now, which another device may have changed.
  useEffect(() => {
    if (!link.connected) return;
    getNotebooks()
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
  }, [link.connected, sessionId, pageNumber, count]);

  const saveTitle = async () => {
    const name = title.trim() || DEFAULT_NAME;
    setTitle(name);
    setTitleError("");
    if (name === savedTitle.current) return;
    try {
      await saveNotebook(sessionId, name);
      savedTitle.current = name;
    } catch (failure) {
      setTitleError(`The notebook's name wasn't saved. ${failure.message}`);
    }
  };

  // A name that couldn't be saved is tried again when the link is back.
  useEffect(() => {
    if (link.connected && titleError) saveTitle();
  }, [link.connected]);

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
        pullUp={last ? count !== null && { label: "to add a page", onTurn: addPage } : { label: `for page ${pageNumber + 1}`, onTurn: () => goTo(pageNumber + 1) }}
        pullDown={pageNumber > 1 ? { label: `for page ${pageNumber - 1}`, onTurn: () => goTo(pageNumber - 1) } : null} />
    </div>
  );
}
