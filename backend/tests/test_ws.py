"""The live WebSocket path, end to end with the scripted recognizer."""
import sqlite3
import threading
import time

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.services import recognition, store

from .conftest import FakeRecognizer, as_json, line_of_symbols

client = TestClient(app)
URL = "/ws/session-abc/page-1"


def next_of(ws, kind):
    """Next message of the given type (skipping others)."""
    for _ in range(20):
        message = ws.receive_json()
        if message["type"] == kind:
            return message
    raise AssertionError(f"no {kind} message")


def test_status_is_sent_on_connect():
    with client.websocket_connect(URL) as ws:
        status = ws.receive_json()
        assert status["type"] == "status" and status["engine"]["engine"] == "fake"


def test_writing_triggers_recognition_after_a_pause(clean_state):
    clean_state.answers = ["$a+b$"]
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40))})
        assert next_of(ws, "recognizing")
        update = next_of(ws, "recognition")
        assert update["current"] is True
        assert [r["latex"] for r in update["results"]] == ["a+b"]
        assert "strokes" not in update                        # the client already has its ink


def test_strokes_in_quick_succession_are_recognized_once(clean_state):
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        for stroke in line_of_symbols("a", y=40, count=6):
            ws.send_json({"type": "add", "strokes": as_json([stroke])})
        update = next_of(ws, "recognition")
        assert len(update["regions"]) == 1 and len(update["regions"][0]["stroke_ids"]) == 6
    assert len(clean_state.images) == 1


def test_erase_and_clear(clean_state):
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40) + line_of_symbols("b", y=200))})
        assert len(next_of(ws, "recognition")["results"]) == 2

        ws.send_json({"type": "remove", "stroke_ids": [f"b-{i}" for i in range(4)]})
        assert len(next_of(ws, "recognition")["results"]) == 1

        ws.send_json({"type": "clear"})
        assert next_of(ws, "recognition")["results"] == []


def test_a_stale_tab_cannot_wipe_ink_written_elsewhere():
    a, b = as_json(line_of_symbols("a", y=40)), as_json(line_of_symbols("b", y=200))
    with client.websocket_connect(URL) as first, client.websocket_connect(URL) as second:
        first.send_json({"type": "add", "strokes": a, "op": "1"})
        assert next_of(first, "saved")["op"] == "1"
        second.send_json({"type": "add", "strokes": b, "op": "2"})
        assert next_of(second, "saved")["op"] == "2"
        first.send_json({"type": "add", "strokes": a, "op": "1"})             # re-sent: the receipt was lost
        assert next_of(first, "saved")["op"] == "1"
        first.send_json({"type": "sync", "strokes": a, "op": "3"})            # an older client's whole page
        next_of(first, "saved")
        first.send_json({"type": "remove", "stroke_ids": ["a-0"], "op": "4"})
        next_of(first, "saved")
    saved = client.get("/api/strokes/session-abc/page-1").json()["strokes"]
    assert [s["id"] for s in saved] == ["a-1", "a-2", "a-3", "b-0", "b-1", "b-2", "b-3"]


def test_each_change_reaches_the_other_tabs_in_order(monkeypatch):
    monkeypatch.setattr(settings, "preload_model", False)
    a = as_json(line_of_symbols("a", y=40))
    with TestClient(app) as app_, app_.websocket_connect(URL) as ipad:          # one event loop for all, as in real use
        ipad.send_json({"type": "add", "strokes": a[:2], "op": "1"})
        next_of(ipad, "saved")
        with app_.websocket_connect(URL) as laptop, app_.websocket_connect("/ws/session-abc/page-2") as other_page:
            assert laptop.receive_json()["stroke_ids"] == ["a-0", "a-1"]      # so it can tell if its copy is out of date
            assert other_page.receive_json()["stroke_ids"] == []
            laptop.send_json({"type": "load"})
            assert [s["id"] for s in next_of(laptop, "page")["strokes"]] == ["a-0", "a-1"]
            ipad.send_json({"type": "add", "strokes": a[2:3]})
            ipad.send_json({"type": "remove", "stroke_ids": ["a-0"]})
            assert next_of(laptop, "add")["strokes"] == a[2:3]
            assert next_of(laptop, "remove")["stroke_ids"] == ["a-0"]
            app_.post("/api/strokes/session-abc/page-1/remove", json={"stroke_ids": ["a-1"]})     # ink left waiting
            assert next_of(laptop, "remove")["stroke_ids"] == ["a-1"]
            app_.post("/api/strokes/ingest", json={"session_id": "session-abc", "page_id": "page-1", "strokes": a[3:]})
            assert next_of(laptop, "add")["strokes"] == a[3:]
            assert next_of(laptop, "recognition")["current"]                  # and is read without being asked
            ipad.send_json({"type": "recognize", "op": "2"})
            seen = []
            while not seen or seen[-1]["type"] != "saved":
                seen.append(ipad.receive_json())
            assert [m["stroke_ids"] for m in seen if m["type"] == "remove"] == [["a-1"]]    # not its own changes
            other_page.send_json({"type": "load"})
            assert other_page.receive_json()["type"] == "page"                # nothing from page 1 came first


@pytest.mark.parametrize("page_was_turned", [False, True])
def test_a_late_repeat_of_a_change_does_not_undo_newer_ones(page_was_turned, monkeypatch):
    monkeypatch.setattr(settings, "preload_model", False)
    a = as_json(line_of_symbols("a", y=40))
    changes = [{"type": "add", "strokes": a, "op": "1"}, {"type": "remove", "stroke_ids": ["a-0"], "op": "2"},
               {"type": "add", "strokes": a[:1], "op": "3"}]                    # the erase undone
    with TestClient(app) as app_, app_.websocket_connect(URL) as dying, app_.websocket_connect(URL) as new:
        if page_was_turned:
            assert app_.post("/api/strokes/session-abc/page-1/changes", json=changes).status_code == 204
        else:
            for change in changes:
                new.send_json(change)
                next_of(new, "saved")
        dying.send_json({"type": "remove", "stroke_ids": ["a-0"], "op": "2"})
        assert next_of(dying, "saved")["op"] == "2"
    saved = client.get("/api/strokes/session-abc/page-1").json()["strokes"]
    assert {stroke["id"] for stroke in saved} == {"a-0", "a-1", "a-2", "a-3"}


def test_a_refused_change_is_not_reported_as_saved():
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "add", "strokes": [{"id": "x", "points": []}], "op": "1"})
        ws.send_json({"type": "dance", "op": "2"})
        assert [ws.receive_json()["type"] for _ in range(2)] == ["error", "error"]


def test_a_failed_save_gets_no_receipt(monkeypatch):
    def full_disk(*args):
        raise sqlite3.OperationalError("disk full")
    with pytest.raises(sqlite3.OperationalError):
        with client.websocket_connect(URL) as ws:
            ws.receive_json()
            monkeypatch.setattr(store, "_insert", full_disk)
            ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40)), "op": "1"})
            assert ws.receive_json() is None                                   # the link closes instead


def test_clear_in_an_older_tab_keeps_ink_written_elsewhere():
    with client.websocket_connect(URL) as old, client.websocket_connect(URL) as other:
        old.send_json({"type": "sync", "strokes": as_json(line_of_symbols("a", y=40)), "op": "1"})
        next_of(old, "saved")
        other.send_json({"type": "add", "strokes": as_json(line_of_symbols("b", y=200)), "op": "2"})
        next_of(other, "saved")
        old.send_json({"type": "clear", "op": "3"})
        next_of(old, "saved")
    saved = client.get("/api/strokes/session-abc/page-1").json()["strokes"]
    assert [stroke["id"] for stroke in saved] == ["b-0", "b-1", "b-2", "b-3"]


def test_recognize_now_and_legacy_message_name(clean_state):
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "strokes", "strokes": as_json(line_of_symbols("a", y=40))})     # old client
        next_of(ws, "recognition")
        ws.send_json({"type": "recognize"})
        assert len(next_of(ws, "recognition")["results"]) == 1
    assert len(clean_state.images) == 1                       # the second run came from the cache


def test_bad_messages_get_an_error_and_the_socket_stays_open():
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "dance"})
        assert "Unknown message type" in next_of(ws, "error")["message"]
        ws.send_json({"type": "add", "strokes": [{"id": "x", "points": []}]})
        assert "Invalid add message" in next_of(ws, "error")["message"]
        ws.send_text("not json")
        assert "JSON" in next_of(ws, "error")["message"]
        ws.send_json({"type": "recognize"})
        assert next_of(ws, "recognition")["results"] == []


def test_a_recognizer_crash_is_reported_not_fatal(clean_state):
    class Exploding(FakeRecognizer):
        def recognize_image(self, image):
            raise RuntimeError("out of memory")
    recognition.set_recognizer(Exploding())
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40))})
        assert "out of memory" in next_of(ws, "error")["message"]
        recognition.set_recognizer(clean_state)
        ws.send_json({"type": "recognize"})
        assert len(next_of(ws, "recognition")["results"]) == 1


def test_ink_written_while_the_model_is_busy_is_received_and_then_recognized(clean_state):
    """The model must not block the server: strokes sent during a run are
    accepted at once, the stale run is flagged, and a fresh run follows."""
    release = threading.Event()
    started = threading.Event()

    class Slow(FakeRecognizer):
        def recognize_image(self, image):
            started.set()
            release.wait(timeout=5)
            return super().recognize_image(image)

    recognition.set_recognizer(Slow())
    with client.websocket_connect(URL) as ws:
        ws.receive_json()
        ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40))})
        assert started.wait(timeout=5)                         # the model is now busy with line a
        ws.send_json({"type": "add", "strokes": as_json(line_of_symbols("b", y=200))})
        ws.send_json({"type": "dance"})                        # proves the socket is still being read
        assert "Unknown" in next_of(ws, "error")["message"]
        release.set()
        first = next_of(ws, "recognition")
        assert first["current"] is False and len(first["results"]) == 1
        second = next_of(ws, "recognition")
        assert second["current"] is True and len(second["results"]) == 2


def test_invalid_ids_are_refused():
    import pytest
    from starlette.websockets import WebSocketDisconnect
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/ws/bad id/page-1"):
            pass


def test_nothing_is_read_while_every_device_shows_the_handwriting_only(clean_state, monkeypatch):
    monkeypatch.setattr(settings, "preload_model", False)
    with TestClient(app) as app_, app_.websocket_connect(URL) as ipad:
        ipad.send_json({"type": "reading", "on": False})
        ipad.send_json({"type": "add", "strokes": as_json(line_of_symbols("a", y=40)), "op": "1"})
        next_of(ipad, "saved")
        time.sleep(0.3)                                                         # the pause after writing is 0.05 s
        assert clean_state.images == []
        with app_.websocket_connect(URL) as laptop:                             # shows the LaTeX
            next_of(laptop, "status")
            ipad.send_json({"type": "add", "strokes": as_json(line_of_symbols("b", y=200)), "op": "2"})
            assert len(next_of(laptop, "recognition")["results"]) == 2
        read = len(clean_state.images)
        ipad.send_json({"type": "reading", "on": True})
        ipad.send_json({"type": "add", "strokes": as_json(line_of_symbols("c", y=400)), "op": "3"})
        next_of(ipad, "saved")
        time.sleep(0.3)
        assert len(clean_state.images) == read + 1
