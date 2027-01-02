import shutil

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import recognition, store

from .conftest import as_json, line_of_symbols, make_stroke, needs_latex

client = TestClient(app)
S, P = "session-abc", "page-1"


def ingest(strokes, session=S, page=P):
    return client.post("/api/strokes/ingest", json={"session_id": session, "page_id": page, "strokes": as_json(strokes)})


def test_health_reports_the_engine():
    body = client.get("/api/health").json()
    assert body["status"] == "ok"
    assert body["engine"]["engine"] == "fake" and body["engine"]["state"] == "ready"
    assert "latex_engine" in body


def test_ink_round_trip_and_duplicate_ids_are_ignored():
    line = line_of_symbols("a", y=40)
    assert len(ingest(line).json()["strokes"]) == 4
    assert len(ingest(line[:2]).json()["strokes"]) == 4                     # re-sent strokes are not doubled
    assert len(client.get(f"/api/strokes/{S}/{P}").json()["strokes"]) == 4


def test_erasing_and_clearing():
    ingest(line_of_symbols("a", y=40))
    page = client.post(f"/api/strokes/{S}/{P}/remove", json={"stroke_ids": ["a-0", "a-3", "nope"]}).json()
    assert [s["id"] for s in page["strokes"]] == ["a-1", "a-2"]
    assert client.delete(f"/api/strokes/{S}/{P}").json()["strokes"] == []


def test_recognition_returns_one_result_per_line_in_reading_order(clean_state):
    clean_state.answers = ["$1+1=2$", r" \frac { 8 } { 3 "]
    ingest(line_of_symbols("b", y=200) + line_of_symbols("a", y=40))
    body = client.post(f"/api/recognize/{S}/{P}").json()
    assert [r["order"] for r in body["regions"]] == [0, 1]
    assert [r["latex"] for r in body["results"]] == ["1+1=2", r"\frac { 8 } { 3}"]       # cleaned up
    assert body["results"][1]["raw_model_output"] == r" \frac { 8 } { 3 "                   # raw kept
    assert all(r["engine"] == "fake" and r["confidence"] == 0.9 for r in body["results"])
    stored = client.get(f"/api/strokes/{S}/{P}").json()
    assert [r["latex"] for r in stored["results"]] == ["1+1=2", r"\frac { 8 } { 3}"]


def test_unchanged_lines_are_not_sent_to_the_model_again(clean_state):
    ingest(line_of_symbols("a", y=40))
    client.post(f"/api/recognize/{S}/{P}")
    assert len(clean_state.images) == 1
    client.post(f"/api/recognize/{S}/{P}")
    assert len(clean_state.images) == 1                                     # nothing changed: all cached
    ingest(line_of_symbols("b", y=200))
    body = client.post(f"/api/recognize/{S}/{P}").json()
    assert len(clean_state.images) == 2 and len(body["results"]) == 2       # only the new line
    ingest([make_stroke("a-extra", [(300, 45), (320, 70)])])
    client.post(f"/api/recognize/{S}/{P}")
    assert len(clean_state.images) == 3                                     # the edited line again


def test_results_from_the_stub_are_redone_once_the_real_model_is_there(clean_state):
    recognition.set_recognizer(recognition.StubRecognizer("not loaded"))
    ingest(line_of_symbols("a", y=40))
    assert client.post(f"/api/recognize/{S}/{P}").json()["results"][0]["engine"] == "stub"
    recognition.set_recognizer(clean_state)
    assert client.post(f"/api/recognize/{S}/{P}").json()["results"][0]["engine"] == "fake"


def test_sketches_are_never_sent_to_the_recognizer(clean_state):
    ingest(line_of_symbols("d", y=300, tool="sketch") + line_of_symbols("a", y=40))
    body = client.post(f"/api/recognize/{S}/{P}").json()
    assert [r["kind"] for r in body["results"]] == ["math", "diagram"]
    assert len(clean_state.images) == 1
    assert body["results"][1]["latex"] == ""


def test_recognizing_an_empty_page_is_not_an_error():
    body = client.post(f"/api/recognize/{S}/{P}").json()
    assert body["regions"] == [] and body["results"] == []


@pytest.mark.parametrize("bad", ["..", "a b", "x" * 65, "a;b", "sess%2F..%2Fx"])
def test_ids_that_could_escape_the_output_folder_are_rejected(bad):
    assert client.get(f"/api/strokes/{bad}/{P}").status_code in (404, 422)
    assert client.get(f"/api/export/{bad}/pdf").status_code in (404, 422)
    response = client.post("/api/compile", json={"session_id": bad, "page_ids": [P]})
    assert response.status_code == 422


def test_bad_strokes_are_rejected():
    stroke = as_json([make_stroke("a", [(0, 0)])])[0]
    for change in ({"points": []}, {"color": "red"}, {"tool": "eraser"}, {"id": "../x"}):
        response = client.post("/api/strokes/ingest", json={"session_id": S, "page_id": P, "strokes": [{**stroke, **change}]})
        assert response.status_code == 422, change


def test_exports_before_there_is_anything_to_export():
    assert client.get(f"/api/export/{S}/{P}/handwriting.png").status_code == 404
    assert client.get(f"/api/export/{S}/pdf").status_code == 404
    assert client.get(f"/api/export/{S}/tex").status_code == 404
    assert client.post("/api/compile", json={"session_id": S, "page_ids": [P]}).status_code == 400


def test_handwriting_export_is_a_png():
    ingest(line_of_symbols("a", y=40))
    response = client.get(f"/api/export/{S}/{P}/handwriting.png")
    assert response.status_code == 200 and response.headers["content-type"] == "image/png"
    assert response.content.startswith(b"\x89PNG")
    assert "attachment" in response.headers["content-disposition"]


@needs_latex
def test_compile_recognizes_first_and_embeds_diagrams(clean_state):
    clean_state.answers = [r"\int_0^2 x^2 dx", r"\ox broken ^^"]
    ingest(line_of_symbols("a", y=40) + line_of_symbols("b", y=200) + line_of_symbols("d", y=400, tool="sketch"))
    # No explicit /recognize call: compiling must bring the page up to date itself.
    result = client.post("/api/compile", json={"session_id": S, "page_ids": [P], "title": "Week 5"}).json()
    assert result["success"] and result["pdf_available"] and result["fallback_regions"] == 1
    assert "pdf_path" not in result                                         # no server paths leak out

    tex = client.get(f"/api/export/{S}/tex").text
    assert r"\int_0^2 x^2 dx" in tex and r"\includegraphics" in tex and r"\title{Week 5}" in tex
    pdf = client.get(f"/api/export/{S}/pdf")
    assert pdf.status_code == 200 and pdf.content.startswith(b"%PDF")


def test_compile_without_latex_reports_how_to_fix_it(monkeypatch):
    monkeypatch.setattr(shutil, "which", lambda name: None)
    ingest(line_of_symbols("a", y=40))
    result = client.post("/api/compile", json={"session_id": S, "page_ids": [P]}).json()
    assert not result["success"] and result["tex_available"] and "brew install tectonic" in result["message"]
    assert client.get(f"/api/export/{S}/tex").status_code == 200
    assert client.get(f"/api/export/{S}/pdf").status_code == 404



def test_notebooks_are_created_renamed_and_listed():
    assert client.get("/api/notebooks").json() == []
    assert client.put("/api/notebooks/nb-1", json={"name": "Mechanics"}).status_code == 204
    assert client.get("/api/notebooks").json() == [
        {"id": "nb-1", "name": "Mechanics", "pages": 1, "deleted": False, "deleted_pages": [], "writing": None, "writes": 0}]
    client.put("/api/notebooks/nb-2", json={"name": "Maths"})
    client.put("/api/notebooks/nb-1", json={"name": "Mechanics II"})
    assert [n["name"] for n in client.get("/api/notebooks").json()] == ["Maths", "Mechanics II"]
    assert client.put("/api/notebooks/nb 1", json={"name": "x"}).status_code == 422
    assert client.put("/api/notebooks/nb-1", json={"name": ""}).status_code == 422


def test_adding_a_page_twice_adds_one():
    client.put("/api/notebooks/nb-1", json={"name": "Mechanics"})
    for pages in (2, 2, 3, 1):                                                 # two devices, one of them behind
        assert client.put("/api/notebooks/nb-1/pages", json={"pages": pages}).status_code == 204
    client.put("/api/notebooks/nb-1", json={"name": "Renamed"})
    assert [(n["name"], n["pages"]) for n in client.get("/api/notebooks").json()] == [("Renamed", 3)]
    assert client.put("/api/notebooks/nb-1/pages", json={"pages": 0}).status_code == 422


def test_cors_allows_lan_origins_only():
    def allowed(origin):
        response = client.get("/api/health", headers={"Origin": origin})
        return response.headers.get("access-control-allow-origin") == origin
    assert allowed("http://localhost:5173") and allowed("http://192.168.1.23:5173") and allowed("http://ivans-mac.local:5173")
    assert not allowed("https://evil.example.com") and not allowed("http://192.168.1.23.evil.com:5173")


def test_a_recognition_that_was_overtaken_does_not_overwrite_newer_ink():
    ingest(line_of_symbols("a", y=40))
    strokes, revision = store.snapshot(S, P)
    ingest(line_of_symbols("b", y=200))                       # ink changes while "the model is running"
    assert store.save_recognition(S, P, revision, [], []) is False
    assert store.save_recognition(S, P, store.revision(S, P), [], []) is True


def test_deleted_pages_and_notebooks_can_be_taken_back():
    def notebook():
        return client.get("/api/notebooks").json()[0]
    client.put("/api/notebooks/nb-1", json={"name": "Mechanics"})
    client.put("/api/notebooks/nb-1/pages", json={"pages": 3})
    client.post("/api/strokes/ingest", json={"session_id": "nb-1", "page_id": "page-2", "strokes": as_json(line_of_symbols("a", y=40))})
    assert (notebook()["writing"], notebook()["writes"]) == (2, 1)
    for number in (2, 2, 1):
        assert client.put(f"/api/notebooks/nb-1/pages/{number}/deleted", json={"deleted": True}).status_code == 204
    assert (notebook()["pages"], notebook()["deleted_pages"]) == (3, [1, 2])
    for number in (3, 4):                                                       # the last one left, and one there isn't
        assert client.put(f"/api/notebooks/nb-1/pages/{number}/deleted", json={"deleted": True}).status_code == 409
    assert client.put("/api/notebooks/nb-1/pages/0/deleted", json={"deleted": True}).status_code == 422
    client.put("/api/notebooks/nb-1/pages/2/deleted", json={"deleted": False})
    assert notebook()["deleted_pages"] == [1]
    assert len(client.get("/api/strokes/nb-1/page-2").json()["strokes"]) == 4

    client.put("/api/notebooks/nb-1/deleted", json={"deleted": True})
    assert notebook()["deleted"] is True
    client.put("/api/notebooks/nb-1/deleted", json={"deleted": False})
    assert (notebook()["deleted"], notebook()["deleted_pages"]) == (False, [1])
    assert client.put("/api/notebooks/other/deleted", json={"deleted": True}).status_code == 409
