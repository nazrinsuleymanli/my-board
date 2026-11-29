from datetime import date

import pytest

from app import routines

TODAY = date(2026, 11, 12)  # Thursday


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(routines, "local_today", lambda db: TODAY)


def plan(client, first="2026-11-01", last="2026-11-30"):
    r = client.get("/api/planner", params={"first": first, "last": last})
    assert r.status_code == 200
    return r.json()["days"]


def test_add_card_to_any_day_and_items_in_time_order(client):
    work = client.post("/api/labels", json={"name": "Work", "color": "amber"}).json()
    r = client.post("/api/days/2026-11-20/cards", json={
        "title": "Interview with Acme", "time": "14:00", "duration_minutes": 45, "label_id": work["id"],
        "link": "https://us02web.zoom.us/j/1",
    })
    assert r.status_code == 201
    client.post("/api/days/2026-11-20/cards", json={"title": "Buy flowers"})
    client.post("/api/days/2026-11-20/cards", json={"title": "Dentist", "time": "09:00", "location": "Na Příkopě 1"})
    items = plan(client)["2026-11-20"]
    assert [(i["title"], i["time"]) for i in items] == [("Dentist", "09:00"), ("Interview with Acme", "14:00"), ("Buy flowers", None)]
    iv = items[1]
    assert (iv["type"], iv["label_name"], iv["color"], iv["duration_minutes"], iv["done"], iv["remind_minutes"]) == ("card", "Work", "amber", 45, False, 10)
    # it really is on that day's board
    board = client.get("/api/days/2026-11-20/board").json()
    assert [c["title"] for c in board["lists"][0]["cards"]] == ["Interview with Acme", "Buy flowers", "Dentist"]
    assert client.post("/api/days/2026-11-20/cards", json={"title": "x", "link": "nope"}).status_code == 422


def test_done_cards_and_planned_routines(client):
    b = client.get("/api/days/2026-11-10/board").json()
    client.post(f"/api/lists/{b['lists'][-1]['id']}/cards", json={"title": "Report", "time": "10:00"})
    client.post("/api/routines", json={"title": "Daily meeting", "time": "07:30", "duration_minutes": 30, "weekdays": [0, 1, 2, 3, 4]})
    days = plan(client)
    assert days["2026-11-10"] == [{**days["2026-11-10"][0], "title": "Report", "done": True, "type": "card"}]
    # future weekdays show the routine as planned, without creating boards
    fri = days["2026-11-13"][0]
    assert (fri["type"], fri["id"], fri["title"], fri["time"]) == ("routine", None, "Daily meeting", "07:30")
    assert "2026-11-14" not in days and "2026-11-11" not in days  # weekend / before the routine
    assert "2026-11-27" in days
    from app.db import SessionLocal
    from app.models import Board
    with SessionLocal() as db:
        assert db.query(Board).filter(Board.day > TODAY).count() == 0
    # once the day's board is opened, the routine is a real card (no duplicate planned item)
    client.get("/api/days/2026-11-13/board")
    fri_items = plan(client)["2026-11-13"]
    assert [(i["type"], i["title"]) for i in fri_items] == [("card", "Daily meeting")]


def test_range_validation(client):
    assert client.get("/api/planner", params={"first": "2026-11-10", "last": "2026-11-09"}).status_code == 422
    assert client.get("/api/planner", params={"first": "2026-01-01", "last": "2026-12-31"}).status_code == 422
    assert plan(client, "2026-11-01", "2026-11-07") == {}
