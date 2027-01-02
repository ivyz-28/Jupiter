<h1 align="center">Jupiter</h1>

<p align="center"><b>Your handwritten maths, typeset in LaTeX while you write.</b><br>
For engineering, physics and maths notes. Works with an Apple Pencil or a mouse.</p>

![A notebook in Jupiter with the writing tools, handwritten equations and a sketch of a block on a slope on the left, and the typeset copy on the right](docs/screenshots/app.jpg)

<img src="docs/screenshots/notebooks.jpg" alt="Jupiter's first screen, with a name box, a New notebook button and three notebooks with their page counts" width="438">

**Contents:** [What it does](#what-it-does) · [Install](#install) · [iPad](#use-it-on-an-ipad) ·
[Downloads](#downloads) · [Problems?](#if-something-goes-wrong) · [Advanced](#advanced)

## What it does

- **Typesets as you write.** Each line appears in LaTeX about a second after you stop. Fractions,
  limits and superscripts stay with their line.
- **Keeps your diagrams.** Draw with **Sketch** and the drawing goes into your notes as a picture, in
  the right place.
- **Keeps notebooks.** Name a notebook, fill A4 pages and turn between them. Every device that opens
  Jupiter sees the same notebooks, and ink written on one shows on the others that have that page
  open.
- **Has the tools you'd expect.** Lasso to move or delete ink, shapes that tidy themselves, five
  colours and your own, undo and redo, and pinch to zoom.
- **Shows what you want.** Your notes, the typeset copy, or both side by side. One device can show the
  LaTeX while you write on another.
- **Makes a PDF.** **Compile PDF** typesets every page of the notebook, on A4. A line that can't be
  typeset is shown as boxed source text, and the rest still compiles.
- **Shows the LaTeX.** Turn on **Code** to see the source under each line.
- **Made for the Pencil.** Once you've used a Pencil, your palm and fingers no longer draw, unless you
  turn on **Write with a finger**.
- **Survives a dropped connection.** If the Wi-Fi drops, what you write is kept on your device, even
  through a reload, and sent when the link is back. Typesetting waits until then.

It isn't always right: for example, it can read ω as w, and capital X as x. Check the typeset copy
before you rely on it. [What the model gets wrong](docs/recognition.md#known-mix-ups).

## Install

Jupiter runs on your own computer, and you open it in a browser.

**You need:** Python 3.10 or later, and Node 22 or later.

1. **Download Jupiter.**

   ```bash
   git clone https://github.com/ivyz-28/Jupiter.git
   cd Jupiter
   ```

2. **Build the app's pages.**

   ```bash
   cd frontend
   npm install
   npm run build
   cd ..
   ```

3. **Get the model.** Jupiter reads handwriting with its own model,
   [jupiter-trocr on Hugging Face](https://huggingface.co/IvyZ/jupiter-trocr). It's a 2.2 GB download,
   free for non-commercial use.

   ```bash
   pip install -r backend/requirements.txt
   hf download IvyZ/jupiter-trocr --local-dir models/jupiter-trocr
   echo "JUPITER_TROCR_MODEL_NAME=jupiter-trocr" >> backend/.env
   ```

4. **Install a LaTeX engine**, which makes the PDFs. On a Mac: `brew install tectonic`.
5. **Start it.**

   ```bash
   cd backend
   uvicorn app.main:app --host 0.0.0.0 --port 8000
   ```

6. **Open it** at <http://localhost:8000>.

> **Only run Jupiter on a network you trust.** There's no login, so anyone on the same network can
> open it.

## Use it on an iPad

1. Put the iPad on the same Wi-Fi as your computer.
2. In Safari, open the **iPad** address that Jupiter prints when it starts, such as
   `http://192.168.1.23:8000`.
3. For a full-screen app, choose **Share → Add to Home Screen**.

<img src="docs/screenshots/ipad.jpg" alt="Jupiter at iPad size: the tools and writing sheet on top and the typeset copy below" width="438">

## Downloads

| Button | What you get |
|---|---|
| **Original .png**, in the **⋯** menu | The handwriting on the open page |
| **Source .tex**, on the typeset side | The LaTeX, after **Compile PDF** |
| **Typeset .pdf**, on the typeset side | The finished notes, after **Compile PDF** |

If you change the page, compile again to get a matching copy.

<img src="docs/screenshots/pdf.png" alt="The compiled PDF, with the title, typeset equations and the sketch" width="438">

> **Your notebooks are saved on your computer.** Download anything you want to keep or take elsewhere.
> [Where your notes are kept](docs/usage.md#where-your-notes-are-kept).

## If something goes wrong

| What you see | What to do |
|---|---|
| The iPad can't connect | Check it's on the same Wi-Fi, and allow incoming connections for Python in your Mac's firewall settings. |
| The printed address ends in `:5173` | The app's pages aren't built. Do install step 2, then start Jupiter again. |
| Every line is □ | The model didn't load. The reason is shown above the typeset copy. If it says *no checkpoint*, do install step 3 again. |
| *No LaTeX engine was found* | Do install step 4, then press **Compile PDF** again. |
| *Not connected to the backend* | Jupiter has stopped or the Wi-Fi dropped. What you write is kept on your device, and typesetting waits. Start Jupiter again and it reconnects, sends your ink and typesets it. |

## Advanced

| Guide | What's in it |
|---|---|
| [Getting started](docs/getting-started.md) | Each install step in more detail |
| [Using Jupiter](docs/usage.md) | Every tool, and where your notes are kept |
| [Configuration](docs/configuration.md) | Every setting |
| [Recognition](docs/recognition.md) | How the model is read, and what it gets wrong |
| [Training](docs/training.md) | Retraining the model on Colab |
| [Architecture](docs/architecture.md) | How the parts fit together, and the code layout |
| [API](docs/api.md) | The HTTP endpoints and WebSocket messages |
| [Development](docs/development.md) | The dev server and the tests |

### How it works

Jupiter has a React frontend and a Python (FastAPI) backend. The browser sends your pen strokes to the
backend, which splits them into lines and reads each one with a TrOCR model fine-tuned on handwritten
maths. The reading and the PDF are done on your own computer.
[PROJECT_HANDOFF.md](PROJECT_HANDOFF.md) records the design decisions and history as of November 2026.

## Credits

- Model training: [Math2LaTeX](https://github.com/wz-ml/Math2LaTeX), starting from Microsoft's
  [TrOCR](https://huggingface.co/microsoft/trocr-large-handwritten)
- Training data: im2latex-100k and CROHME. CROHME is for non-commercial use only, so the model is
  shared under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/)
- Live preview: [KaTeX](https://katex.org)
