import { useEffect, useState } from "react";

import { getNotebooks, saveNotebook, sendChange } from "../lib/api";
import { sendLeftovers, sendNames } from "../lib/outbox";
import { DEFAULT_NAME } from "./Notebook";

const REFRESH_MS = 3000; // also picks up notebooks made on another device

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

  useEffect(() => {
    let disposed = false;
    let timer;
    const load = async () => {
      try {
        await sendLeftovers(localStorage, null, null, sendChange);
        await sendNames(localStorage, saveNotebook);
        const found = await carryOverTitle(await getNotebooks());
        if (!disposed) {
          setNotebooks(found);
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

  return (
    <div className="app">
      <header className="title-block">
        <div className="brand">
          <div className="wordmark">Jupiter</div>
          <div className="tagline">handwritten → LaTeX, live</div>
        </div>
      </header>
      {error && <div className="notice is-bad" role="alert">{error}</div>}
      <main className="notebooks">
        <h1>Notebooks</h1>
        <form onSubmit={create}>
          <input className="title-input" value={name} maxLength={120} placeholder="Name" aria-label="Name of the new notebook"
            onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="btn is-primary" disabled={creating}>New notebook</button>
        </form>
        {notebooks?.length === 0 && <p>No notebooks yet. Name one and start writing.</p>}
        <ul>
          {notebooks?.map((notebook) => (
            <li key={notebook.id}><a href={`#${notebook.id}`}>{notebook.name}</a></li>
          ))}
        </ul>
      </main>
    </div>
  );
}
