import { useEffect, useState } from "react";

import Notebook from "./components/Notebook";
import NotebookList from "./components/NotebookList";

/** The open notebook is in the address (#id), so a reload and the back button work. */
function notebookInAddress() {
  const id = window.location.hash.slice(1);
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

export default function App() {
  const [id, setId] = useState(notebookInAddress);
  useEffect(() => {
    const follow = () => setId(notebookInAddress());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  return id ? <Notebook key={id} sessionId={id} /> : <NotebookList />;
}
