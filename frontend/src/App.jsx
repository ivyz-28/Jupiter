import { useEffect, useState } from "react";

import Notebook from "./components/Notebook";
import NotebookList from "./components/NotebookList";

/** The open notebook and page are in the address (#id/2), so a reload and the back button work. */
function openInAddress() {
  const found = window.location.hash.match(/^#([A-Za-z0-9_-]{1,64})(?:\/([1-9]\d{0,3}))?$/);
  return found && { id: found[1], pageNumber: Number(found[2] ?? 1) };
}

export default function App() {
  const [open, setOpen] = useState(openInAddress);
  useEffect(() => {
    const follow = () => setOpen(openInAddress());
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  return open ? <Notebook key={open.id} sessionId={open.id} pageNumber={open.pageNumber} /> : <NotebookList />;
}
