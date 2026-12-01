"""#44 Learn page: flashcard decks from Collection boards, words grouped by week."""
from datetime import datetime

import app.boards as boards
import app.models as models


def _at(monkeypatch, iso: str):
    monkeypatch.setattr(boards, "utcnow", lambda: datetime.fromisoformat(iso))
    monkeypatch.setattr(models, "utcnow", lambda: datetime.fromisoformat(iso))


def _word(client, lid, front, back="", at=None):
    c = client.post(f"/api/lists/{lid}/cards", json={"title": front, "description": back}).json()
    if at:  # pretend it was added then (UTC)
        from app.db import SessionLocal
        with SessionLocal() as db:
            db.get(models.Card, c["id"]).created_at = datetime.fromisoformat(at)
            db.commit()
    return c


def test_only_collection_boards_with_flashcards_on_are_decks(client):
    words = client.post("/api/boards", json={"title": "English words", "mode": "collection"}).json()
    shop = client.post("/api/boards", json={"title": "Shopping", "mode": "checklist"}).json()
    assert client.get("/api/learn/decks").json() == []  # off by default
    assert client.patch(f"/api/boards/{shop['id']}", json={"flashcards": True}).status_code == 400

    label = client.post("/api/labels", json={"name": "Learning", "color": "teal"}).json()
    b = client.patch(f"/api/boards/{words['id']}", json={"flashcards": True, "label_id": label["id"]}).json()
    assert b["flashcards"] is True and b["label_id"] == label["id"]
    decks = client.get("/api/learn/decks").json()
    assert decks == [{"id": words["id"], "title": "English words", "label": {"id": label["id"], "name": "Learning", "color": "teal"},
                      "total": 0, "this_week": 0}]
    assert client.get(f"/api/learn/decks/{shop['id']}").status_code == 404

    assert client.patch(f"/api/boards/{words['id']}", json={"label_id": None}).json()["label_id"] is None
    client.patch(f"/api/boards/{words['id']}", json={"mode": "normal"})  # no longer a collection: not a deck
    assert client.get("/api/learn/decks").json() == []


def test_words_grouped_by_week_newest_first(client, monkeypatch):
    words = client.post("/api/boards", json={"title": "Technical terms", "mode": "collection"}).json()
    client.patch(f"/api/boards/{words['id']}", json={"flashcards": True})
    lid = words["lists"][0]["id"]
    _word(client, lid, "idempotent", "same result if repeated", at="2026-11-20T10:00:00")  # Friday, week of Mon 16 Nov
    _word(client, lid, "latency", "delay", at="2026-11-29T22:30:00")  # Sunday 23:30 in Prague: still week of 23 Nov
    _word(client, lid, "throughput", "work per time", at="2026-11-30T23:30:00")  # Tue 00:30 in Prague: week of 30 Nov
    _word(client, lid, "sharding", at="2026-12-02T09:00:00")
    _at(monkeypatch, "2026-12-02T10:00:00")  # "today" for the this-week count

    deck = client.get(f"/api/learn/decks/{words['id']}").json()
    assert deck["total"] == 4
    assert [(w["week_start"], w["count"]) for w in deck["weeks"]] == [("2026-11-30", 2), ("2026-11-23", 1), ("2026-11-16", 1)]
    first = deck["weeks"][0]["cards"]
    assert [c["front"] for c in first] == ["sharding", "throughput"]
    assert first[1] == {"id": first[1]["id"], "front": "throughput", "back": "work per time", "added_on": "2026-12-01"}
    assert client.get("/api/learn/decks").json()[0]["this_week"] == 2
