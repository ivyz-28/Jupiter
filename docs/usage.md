[← Back to README](../README.md)

# Using Jupiter

You write on the graph-paper sheet. The typeset copy appears on the yellow
sheet, past the dashed seam.

## Notebooks and pages

Jupiter opens on your list of notebooks, each with its page count. Type a name
and press **New notebook**, or pick one from the list. Every device sees the
same notebooks. To rename one, change its name at the top of its page. The
arrow beside the name goes back to the list.

Each page is A4 shaped, as wide as the writing pane, so you scroll down it.

- **Turn pages** with the arrows beside *Page N of M*.
- **Add a page** with the button after them.
- **Or pull past the end of a page**: keep scrolling, wait for the ring to fill
  and let go. At the bottom this opens the next page, or adds one after the
  last page. At the top it opens the end of the page before.

### Deleting

- **A page:** **Delete this page** in the **⋯** menu. The other pages move up.
  The last page can't be deleted.
- **A notebook:** **Delete** beside it in the list.

**Undo** on the message that follows takes it back for a few seconds. Later, use
**Deleted pages** in the **⋯** menu, or **Deleted notebooks** under the list.
Deleted pages and notebooks stay in `data/pages.db`. Writing that arrives on one,
say from a device that was offline, brings it back.

## Tools

| control | what it does |
|---|---|
| **Undo**, **Redo** | Step back and forward through what you did on this page, also with Cmd or Ctrl+Z, and with Shift for redo. |
| **Lasso** | Draw around ink to select it. Drag it to move it. **Delete** (or the Delete key) removes it. Escape or a tap elsewhere lets go. |
| **Pen** | Writes maths. Each line is read on its own; fractions, limits and superscripts stay with their line. |
| **Sketch** | Draws diagrams. They are kept as pictures and placed in the PDF in order, never read as maths. |
| **Eraser** | Removes the strokes you touch. |
| **Shapes** | A rough line, box, circle, triangle or other shape with a few straight sides becomes a clean one. Curves and waves stay as drawn. Shapes are kept like sketches. |
| **Fine**, **Medium**, **Bold** | Pen width. |
| Colours | Black, blue, red, green, orange, or your own. |

The **⋯** menu has **Write with a finger**, **Original .png**, **Clear page**,
**Delete this page** and **Deleted pages**.

## Touch, Pencil and zoom

Before you have used an Apple Pencil, one finger draws and two scroll. Once you
have used one, fingers and palms no longer draw, and one finger scrolls. With
**Lasso**, a finger or the Pencil on the selected ink drags it. Turn on **Write
with a finger** to draw with a finger again; two fingers then scroll. A touch
while you are writing, or within half a second after, doesn't press buttons.

Pinch with two fingers to zoom in up to four times, or out to see the whole page.
On a trackpad or mouse, pinch or hold Ctrl while scrolling. The **100%** button
goes back. Ink looks softer when zoomed in far.

On a touch screen only text boxes can be selected, so that a resting hand
doesn't highlight things. To copy the LaTeX there, download **Source .tex**.

## Notes, Both or LaTeX

The switch at the top chooses what this device shows: only your handwriting,
both, or only the typeset copy. Each device remembers its own choice.

The typeset side has **Compile PDF**, **Read again** (reads the page now; it
also happens by itself about a second after you stop writing), **Code** (shows
the LaTeX under each line), **Source .tex** and **Typeset .pdf**. While every
device with a page open shows **Notes**, Jupiter doesn't read it by itself.

## On more than one device

Open the same notebook and page on two devices, or in two tabs, and each stroke,
erase and undo shows on the other when it ends. Neither overwrites the other's
ink. A new page or notebook name shows within a few seconds.

Turning the page on one doesn't turn it on the other, with one exception: a
device showing **LaTeX** only goes to the page being written on. Turn its page by
hand and it stays there until another page is written on. After **Compile PDF**
it waits a few seconds, so you have time to download.

## Downloads

- **Original .png** (in the **⋯** menu): the handwriting on the open page, while
  Jupiter is connected.
- **Source .tex** and **Typeset .pdf**: the whole notebook on A4, titled with
  its name, each page with ink starting a new sheet. Blank and deleted pages are
  left out. Available after *Compile PDF*. They grey out when you change the ink
  or add a page, so compile again to get a matching copy.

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
  Typesetting waits, because your handwriting is read on the computer running
  Jupiter. New lines appear once it can be reached again.
- **Keep the tab open** if Jupiter says the device has no room left to keep
  unsent ink.
- **Clear page** removes the ink you can see on this page. Ink added elsewhere that
  isn't shown stays. Undo brings it back while the page stays open.
- **Coming from an older Jupiter?** Each saved page became a notebook called
  *Notebook 1*, *Notebook 2* and so on. Before changing the file, Jupiter copied
  it to `data/pages.db.before-notebooks` (or `.before-pages`).

Download anything you want to keep or move elsewhere. Compiled files are also
written to `data/outputs/`.

## See also

- [Getting started](getting-started.md)
- [Recognition](recognition.md), for what the model gets wrong
