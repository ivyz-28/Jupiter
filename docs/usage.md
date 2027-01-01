[← Back to README](../README.md)

# Using Jupiter

You write on the graph-paper sheet. The typeset copy appears on the yellow
sheet, past the dashed seam.

## Tools

| control | what it does |
|---|---|
| **Pen** | Writes maths. Each line is read on its own; fractions, limits and superscripts stay with their line. |
| **Sketch** | Draws diagrams. They are kept as pictures and placed in the PDF in order, never read as maths. |
| **Eraser** | Removes whole strokes. |
| **Undo**, **Clear** | Undo reverses the last change, including an erase or a Clear. |
| **Recognize** | Reads the page now. It also happens by itself about a second after you stop writing. |
| **Compile PDF** | Typesets the whole page. |
| **LaTeX** | Shows the LaTeX under each line. |

Once you have used a Pencil, fingers and palms no longer draw.

## Downloads

- **Original .png**: the handwriting as drawn.
- **Source .tex** and **Typeset .pdf**: available after *Compile PDF*. They
  grey out when you change the page, so compile again to get a matching copy.

If a line's LaTeX can't be typeset, the PDF shows that line as boxed source
text and the rest compiles as normal.

## Where your notes are kept

**Your ink is saved on the computer running Jupiter**, in `data/pages.db`, as you
write. It comes back after you reload the tab or restart the backend. The typeset
copy is not saved: it is read again from the ink.

- **Disconnected?** Ink you draw then is only in the tab until Jupiter is back, so
  don't reload or close it.
- **A page belongs to one browser at one address.** Another browser or device, or
  a changed address (such as a new IP for your computer), opens a blank page. The
  old ink is still in `data/pages.db`.
- **Don't open the same page in two tabs.** One can overwrite the other and lose ink.
- **Clear** empties the saved page too. Undo brings it back while the tab is open.

Download anything you want to keep or move elsewhere. Compiled files are also written to
`data/outputs/`. There is one page per session for now.

## See also

- [Getting started](getting-started.md)
- [Recognition](recognition.md), for what the model gets wrong
