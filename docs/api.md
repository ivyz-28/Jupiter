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
| GET | `/api/notebooks` | the notebooks, newest first: `[{id, name, pages}]` |
| PUT | `/api/notebooks/{id}` | create or rename a notebook: `{name}` |
| PUT | `/api/notebooks/{id}/pages` | give it at least this many pages: `{pages}` |
| POST | `/api/strokes/ingest` | add strokes: `{session_id, page_id, strokes}` |
| GET | `/api/strokes/{session}/{page}` | the page: strokes, regions and results |
| POST | `/api/strokes/{session}/{page}/remove` | remove strokes: `{stroke_ids}` |
| DELETE | `/api/strokes/{session}/{page}` | clear the page |
| POST | `/api/recognize/{session}/{page}` | read the page now |
| POST | `/api/compile` | compile pages: `{session_id, page_ids, title, author}` |
| GET | `/api/export/{session}/{page}/handwriting.png` | the handwriting |
| GET | `/api/export/{session}/pdf` | the compiled PDF |
| GET | `/api/export/{session}/tex` | the `.tex` source |

The PDF and `.tex` exist only after a compile. A notebook's id is the
`{session}` of its pages, and its pages are `page-1`, `page-2` and so on.

## WebSocket: `/ws/{session}/{page}`

Client to server:

| message | |
|---|---|
| `{"type":"add","strokes":[…]}` | new strokes; ones already on the page are ignored |
| `{"type":"remove","stroke_ids":[…]}` | erased strokes |
| `{"type":"clear"}` | remove the ink this connection sent (older tabs) |
| `{"type":"recognize"}` | read the page now, without waiting for a pause |

A change may carry an `op` string, which comes back in `saved` once it is on
disk. A refused change gets `error` and no `saved`. `sync`, which older tabs
send, now only adds.

Server to client:

| message | |
|---|---|
| `{"type":"status","engine":{…}}` | sent on connect |
| `{"type":"saved","op":"…"}` | the change with this `op` is saved |
| `{"type":"recognizing"}` | a run has started |
| `{"type":"recognition","current":true,"page_id":"…","regions":[…],"results":[…]}` | a run has finished; `current` is false if the ink changed meanwhile |
| `{"type":"error","message":"…"}` | something failed |

## See also

- [Architecture](architecture.md)
- [Configuration](configuration.md)
