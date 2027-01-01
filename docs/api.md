[← Back to README](../README.md)

# API

The frontend uses the WebSocket for live work and HTTP for the rest. There is
no login. With the backend running, `/docs` on port 8000 has an interactive
version of the HTTP endpoints.

`{session}` and `{page}` may contain letters, digits, `-` and `_`, up to 64
characters. The data types are in `backend/app/models/schemas.py`.

## HTTP

| method | path | |
|---|---|---|
| GET | `/api/health` | engine status and the LaTeX engine found |
| POST | `/api/strokes/ingest` | add strokes: `{session_id, page_id, strokes}` |
| GET | `/api/strokes/{session}/{page}` | the page: strokes, regions and results |
| POST | `/api/strokes/{session}/{page}/remove` | remove strokes: `{stroke_ids}` |
| DELETE | `/api/strokes/{session}/{page}` | clear the page |
| POST | `/api/recognize/{session}/{page}` | read the page now |
| POST | `/api/compile` | compile pages: `{session_id, page_ids, title, author}` |
| GET | `/api/export/{session}/{page}/handwriting.png` | the handwriting |
| GET | `/api/export/{session}/pdf` | the compiled PDF |
| GET | `/api/export/{session}/tex` | the `.tex` source |

The PDF and `.tex` exist only after a compile.

## WebSocket: `/ws/{session}/{page}`

Client to server:

| message | |
|---|---|
| `{"type":"sync","strokes":[…]}` | make the page exactly this; sent on every connect |
| `{"type":"add","strokes":[…]}` | new strokes |
| `{"type":"remove","stroke_ids":[…]}` | erased strokes |
| `{"type":"clear"}` | empty the page |
| `{"type":"recognize"}` | read the page now, without waiting for a pause |

Server to client:

| message | |
|---|---|
| `{"type":"status","engine":{…}}` | sent on connect |
| `{"type":"recognizing"}` | a run has started |
| `{"type":"recognition","current":true,"page_id":"…","regions":[…],"results":[…]}` | a run has finished; `current` is false if the ink changed meanwhile |
| `{"type":"error","message":"…"}` | something failed |

## See also

- [Architecture](architecture.md)
- [Configuration](configuration.md)
