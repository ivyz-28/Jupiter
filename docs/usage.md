[← Back to README](../README.md)

# Using Jupiter

You write on the graph-paper sheet. The typeset copy appears on the yellow
sheet, past the dashed seam.

## Notebooks and pages

Jupiter opens on your list of notebooks. Type a name and press **New
notebook**, or pick one from the list. Every device sees the same notebooks. To
rename one, change **Notebook** at the top of its page. **Notebooks** goes back
to the list.

Each page is A4 shaped, as wide as the writing pane, so you scroll down it.

- **Turn pages** with the arrows beside *Page N of M*.
- **Add a page** with **Add page**.
- **Or pull past the end of a page**: keep scrolling, hold for a moment and let
  go. At the bottom this opens the next page, or adds one after the last page.
  At the top it opens the page before.

Before you have used an Apple Pencil, one finger draws and two scroll. Once you
have used one, fingers and palms no longer draw, and one finger scrolls.

## Tools

| control | what it does |
|---|---|
| **Pen** | Writes maths. Each line is read on its own; fractions, limits and superscripts stay with their line. |
| **Sketch** | Draws diagrams. They are kept as pictures and placed in the PDF in order, never read as maths. |
| **Eraser** | Removes whole strokes. |
| **Undo**, **Clear** | Undo reverses the last change, including an erase or a Clear. |
| **Recognize** | Reads the page now. It also happens by itself about a second after you stop writing. |
| **Compile PDF** | Typesets every page of the notebook. |
| **LaTeX** | Shows the LaTeX under each line. |

## Downloads

- **Original .png**: the handwriting on the open page, while Jupiter is
  connected.
- **Source .tex** and **Typeset .pdf**: the whole notebook on A4, titled with
  its name, each page starting a new sheet. Available after *Compile PDF*. They
  grey out when you change the ink or add a page, so compile again to get a
  matching copy.

If some ink hasn't reached the computer after a few seconds, *Compile PDF*
says so instead of making a PDF without it.

If a line's LaTeX can't be typeset, the PDF shows that line as boxed source
text and the rest compiles as normal.

## Where your notes are kept

**Your ink is saved on the computer running Jupiter**, in `data/pages.db`, as you
write. It comes back after you reload the tab or restart the backend. The typeset
copy is not saved: it is read again from the ink.

- **Disconnected?** What you write or erase is kept in the browser, also through
  a reload, and sent when Jupiter is back. It stays with the address you wrote it
  at, so open Jupiter at that same address to send it. Ink already saved may not
  be shown until then. A new notebook name is kept and sent the same way.
- **Keep the tab open** if Jupiter says the device has no room left to keep
  unsent ink.
- **Two tabs or two devices** can have the same page open without overwriting
  each other. Each shows the other's ink after it reconnects or opens the page
  again.
- **Clear** removes the ink you can see on this page. Ink added elsewhere that
  isn't shown stays. Undo brings the cleared ink back while the page stays open.
- **Coming from an older Jupiter?** Each saved page became a notebook called
  *Notebook 1*, *Notebook 2* and so on. Before changing the file, Jupiter copied
  it to `data/pages.db.before-notebooks` (or `.before-pages`).

Download anything you want to keep or move elsewhere. Compiled files are also
written to `data/outputs/`.

## See also

- [Getting started](getting-started.md)
- [Recognition](recognition.md), for what the model gets wrong
