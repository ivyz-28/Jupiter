# Jupiter

Jupiter turns handwritten notes into LaTeX and PDF notes while you write, for
engineering, physics and maths. Write with an Apple Pencil or a mouse: each
line is typeset below the page about a second after you stop, and you can
download the handwriting, the PDF and the `.tex` source.

## Quick start

You need Python 3.10+ and Node 22+.

```bash
cd frontend
npm install
npm run build          # makes frontend/dist, which the backend serves

cd ../backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Open <http://localhost:8000>, or the iPad address the backend prints.

Two things are not in this repository: the recognition model, without which
every line reads as a placeholder (□), and a LaTeX engine, which *Compile PDF*
needs. [Getting started](docs/getting-started.md) covers both.

## Documentation

- [Getting started](docs/getting-started.md): install, connect an iPad, fix common problems
- [Using Jupiter](docs/usage.md): the tools, the downloads, and where your notes are kept
- [Configuration](docs/configuration.md): every setting
- [Recognition](docs/recognition.md): the model, how it is read, and what it gets wrong
- [Training](docs/training.md): retraining the model on Colab
- [Architecture](docs/architecture.md): how the parts fit together, and the code layout
- [API](docs/api.md): the HTTP endpoints and the WebSocket messages
- [Development](docs/development.md): the dev server and the tests

[PROJECT_HANDOFF.md](PROJECT_HANDOFF.md) records the design decisions and
history as of November 2026.
