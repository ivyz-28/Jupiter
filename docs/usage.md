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

**Pages are not saved to disk.** The ink is held by the open browser tab and by
the running backend, and each can restore the other:

- Reload the tab while the backend is running: your page comes back.
- Restart the backend while the tab is open: the tab sends the page again.
- Lose both, for example by restarting the backend and then reloading the tab:
  the page is gone.

Download anything you want to keep. Compiled files are also written to
`data/outputs/`. There is one page per session for now.

## See also

- [Getting started](getting-started.md)
- [Recognition](recognition.md), for what the model gets wrong
