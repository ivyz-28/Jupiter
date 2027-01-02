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
| GET | `/api/notebooks` | the notebooks, newest first, deleted ones included (fields below) |
| PUT | `/api/notebooks/{id}` | create or rename a notebook: `{name}` |
| PUT | `/api/notebooks/{id}/pages` | give it at least this many pages: `{pages}` |
| PUT | `/api/notebooks/{id}/deleted` | delete the notebook or take it back: `{deleted}` |
| PUT | `/api/notebooks/{id}/pages/{number}/deleted` | delete a page or take it back: `{deleted}`; 409 for the last page left |
| POST | `/api/strokes/ingest` | add strokes: `{session_id, page_id, strokes}` |
| GET | `/api/strokes/{session}/{page}` | the page: strokes, regions and results |
| POST | `/api/strokes/{session}/{page}/remove` | remove strokes: `{stroke_ids}` |
| DELETE | `/api/strokes/{session}/{page}` | clear the page |
| POST | `/api/strokes/{notebook}/{page}/changes` | make a list of `add` and `remove` changes, oldest first, each with an `op` (the WebSocket messages below) |
| POST | `/api/recognize/{session}/{page}` | read the page now |
| POST | `/api/compile` | compile pages: `{session_id, page_ids, title, author}` |
| GET | `/api/export/{session}/{page}/handwriting.png` | the handwriting |
| GET | `/api/export/{session}/pdf` | the compiled PDF |
| GET | `/api/export/{session}/tex` | the `.tex` source |

A notebook is `{id, name, pages, deleted, deleted_pages, writing, writes}`.
`pages` counts the deleted pages too, as pages keep their numbers. `writing` is
the page whose ink changed last and `writes` how often its ink changed, both
since the backend started. Deleting only marks: nothing is erased, and new ink
takes it back.

Changes made over HTTP also show on open tabs. The PDF and `.tex` exist only
after a compile. A notebook's id is the
`{session}` of its pages, and its pages are `page-1`, `page-2` and so on.

## WebSocket: `/ws/{session}/{page}`

Client to server:

| message | |
|---|---|
| `{"type":"add","strokes":[…]}` | new strokes; ones already on the page are ignored |
| `{"type":"remove","stroke_ids":[…]}` | erased strokes |
| `{"type":"clear"}` | remove the ink this connection sent (older tabs) |
| `{"type":"recognize"}` | read the page now, without waiting for a pause |
| `{"type":"reading","on":false}` | this client shows the handwriting only; the page isn't read by itself unless another client shows it |
| `{"type":"load"}` | send the page's ink |

A change may carry an `op` string, which comes back in `saved` once it is on
disk. A repeated `op` is answered with `saved` but not made again (while the
backend keeps running). A refused change gets `error` and no `saved`. `sync`, which older tabs
send, now only adds.

Server to client:

| message | |
|---|---|
| `{"type":"status","engine":{…},"stroke_ids":[…]}` | sent on connect, with the ids of the ink on the page |
| `{"type":"add","strokes":[…]}` | another tab or device wrote this |
| `{"type":"remove","stroke_ids":[…]}` | another tab or device erased this |
| `{"type":"page","strokes":[…]}` | the answer to `load` |
| `{"type":"saved","op":"…"}` | the change with this `op` is saved |
| `{"type":"recognizing"}` | a run has started |
| `{"type":"recognition","current":true,"page_id":"…","regions":[…],"results":[…]}` | a run has finished; `current` is false if the ink changed meanwhile |
| `{"type":"error","message":"…"}` | something failed |

## See also

- [Architecture](architecture.md)
- [Configuration](configuration.md)
