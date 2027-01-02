import { useEffect, useRef, useState } from "react";

import { getNotebooks, saveNotebook, sendChanges, setNotebookDeleted } from "../lib/api";
import { anyUnsent, sendLeftovers, sendNames } from "../lib/outbox";
import { pagesLeft } from "../lib/pages";
import { DEFAULT_NAME, lastKnown, NOTICE_MS, REFRESH_MS } from "./Notebook";
import Notice from "./Notice";

/** A value this browser saved before there were notebooks, or when the app was called InkTeX. */
const old = (key) => localStorage.getItem(`jupiter-${key}`) ?? localStorage.getItem(`inktex-${key}`);

/** This browser's page became a notebook called "Notebook 1" or so. Give it the title it had here. */
async function carryOverTitle(notebooks) {
  const title = old("title")?.trim();
  const mine = notebooks.find(({ id }) => id === old("session-id"));
  if (!title || title === DEFAULT_NAME || !mine || !/^Notebook \d+$/.test(mine.name)) return notebooks;
  try {
    await saveNotebook(mine.id, title);
  } catch {
    return notebooks; // the list matters more than the name
  }
  localStorage.removeItem("jupiter-title");
  localStorage.removeItem("inktex-title");
  return notebooks.map((notebook) => (notebook === mine ? { ...mine, name: title } : notebook));
}

/** The first screen: pick a notebook or start one. */
export default function NotebookList() {
  const [notebooks, setNotebooks] = useState(null);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [note, setNote] = useState(null); // what was just deleted, or why not
  const changes = useRef(0); // made here: a list asked for before one is out of date
  useEffect(() => {
    if (!note) return undefined;
    const timer = setTimeout(() => setNote(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [note]);

  useEffect(() => {
    let disposed = false;
    let timer;
    const load = async () => {
      try {
        await sendLeftovers(localStorage, null, null, sendChanges);
        await sendNames(localStorage, saveNotebook);
        const before = changes.current;
        const found = await carryOverTitle(await getNotebooks());
        if (!disposed) {
          if (changes.current === before) setNotebooks(found);
          for (const { id, pages, deleted_pages: deleted } of found) lastKnown.set(id, { count: pages, deleted });
          setError("");
        }
      } catch (failure) {
        if (!disposed) setError(failure.message);
      }
      if (!disposed) timer = setTimeout(load, REFRESH_MS);
    };
    load();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, []);

  const create = async (event) => {
    event.preventDefault();
    setCreating(true);
    const id = `notebook-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    try {
      await saveNotebook(id, name.trim() || DEFAULT_NAME);
      window.location.hash = id;
    } catch (failure) {
      setError(failure.message);
      setCreating(false);
    }
  };

  const setDeleted = async ({ id, name: title }, deleted) => {
    try {
      // New ink takes a notebook back, so what was written here goes first.
      if (deleted) await sendLeftovers(localStorage, null, null, sendChanges);
      if (deleted && anyUnsent(localStorage, id))
        throw new Error(`Some ink in “${title}” hasn't reached the backend yet. Try again in a moment.`);
      await setNotebookDeleted(id, deleted);
      changes.current += 1;
      setNotebooks((old) => old.map((notebook) => (notebook.id === id ? { ...notebook, deleted } : notebook)));
      setNote(deleted ? { tone: "info", text: `“${title}” deleted.`, undo: () => setDeleted({ id, name: title }, false) } : null);
    } catch (failure) {
      setNote({ tone: "bad", text: failure.message });
    }
  };

  const listed = notebooks?.filter(({ deleted }) => !deleted);
  const deletedOnes = notebooks?.filter(({ deleted }) => deleted) ?? [];
  return (
    <div className="app">
      <header className="title-block">
        <div className="brand">
          <div className="wordmark">Jupiter</div>
          <div className="tagline">handwritten → LaTeX, live</div>
        </div>
      </header>
      {(error || note) && <Notice {...(note ?? { tone: "bad", text: error })} />}
      <main className="notebooks">
        <h1>Notebooks</h1>
        <form onSubmit={create}>
          <input className="title-input" value={name} maxLength={120} placeholder="Name" aria-label="Name of the new notebook"
            onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="btn is-primary" disabled={creating}>New notebook</button>
        </form>
        {listed?.length === 0 && <p>No notebooks yet. Name one and start writing.</p>}
        <ul>
          {listed?.map((notebook) => {
            const pages = pagesLeft(notebook.pages, notebook.deleted_pages);
            return (
              <li key={notebook.id}>
                <a href={`#${notebook.id}${pages[0] > 1 ? `/${pages[0]}` : ""}`}>{notebook.name}</a>
                <small>{pages.length} {pages.length === 1 ? "page" : "pages"}</small>
                <button type="button" className="btn" aria-label={`Delete ${notebook.name}`}
                  onClick={() => setDeleted(notebook, true)}>Delete</button>
              </li>
            );
          })}
        </ul>
        {deletedOnes.length > 0 && (
          <details>
            <summary>Deleted notebooks ({deletedOnes.length})</summary>
            <ul>
              {deletedOnes.map((notebook) => (
                <li key={notebook.id}>
                  <span>{notebook.name}</span>
                  <button type="button" className="btn" aria-label={`Restore ${notebook.name}`}
                    onClick={() => setDeleted(notebook, false)}>Restore</button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </main>
    </div>
  );
}
