from datetime import date

import pytest

from app import routines

TODAY = date(2026, 11, 12)  # a Thursday


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(routines, "local_today", lambda db: TODAY)


def board(client, day, today=False):
    return client.get(f"/api/days/{day}/board", params={"is_today": today}).json()


def todo_titles(client, day, today=False):
    return [(c["title"], c["time"], c["duration_minutes"]) for c in board(client, day, today)["lists"][0]["cards"]]


def meeting(client, **kw):
    body = {"title": "Daily meeting", "time": "07:30", "duration_minutes": 30, "weekdays": [0, 1, 2, 3, 4], **kw}
    return client.post("/api/routines", json=body)


def test_routine_stamps_matching_days_on_top_in_time_order(client):
    todo = board(client, "2026-11-13")["lists"][0]["id"]
    client.post(f"/api/lists/{todo}/cards", json={"title": "Write intro"})
    work = client.post("/api/labels", json={"name": "Work", "color": "amber"}).json()
    r = meeting(client, label_id=work["id"])
    assert r.status_code == 201 and r.json()["weekdays"] == [0, 1, 2, 3, 4] and r.json()["start_date"] == "2026-11-12"
    client.post("/api/routines", json={"title": "Gym", "time": "18:00", "weekdays": [1, 3]})
    fri = board(client, "2026-11-13")["lists"][0]["cards"]  # Friday
    assert [c["title"] for c in fri] == ["Daily meeting", "Write intro"]
    assert (fri[0]["label_name"], fri[0]["duration_minutes"], fri[0]["routine_id"]) == ("Work", 30, r.json()["id"])
    assert todo_titles(client, "2026-11-12") == [("Daily meeting", "07:30", 30), ("Gym", "18:00", None)]  # Thu
    assert todo_titles(client, "2026-11-14") == []  # Saturday
    assert todo_titles(client, "2026-11-11") == []  # before the routine existed
    assert len(todo_titles(client, "2026-11-13")) == 2  # opening again: no duplicates


def test_deleted_card_does_not_come_back_and_no_carry_over(client):
    meeting(client)
    card = board(client, "2026-11-12")["lists"][0]["cards"][0]
    client.delete(f"/api/cards/{card['id']}")
    assert todo_titles(client, "2026-11-12") == []
    # a missed meeting on the 13th stays there; the 16th (Monday) gets only its own
    board(client, "2026-11-13")
    assert todo_titles(client, "2026-11-16", today=True) == [("Daily meeting", "07:30", 30)]
    assert todo_titles(client, "2026-11-13") == [("Daily meeting", "07:30", 30)]


def test_edit_changes_future_days_only(client):
    rid = meeting(client).json()["id"]
    board(client, "2026-11-12")  # today
    board(client, "2026-11-13")  # Friday, opened early
    board(client, "2026-11-16")  # Monday, opened early
    r = client.patch(f"/api/routines/{rid}", json={"time": "08:00", "weekdays": [0, 2]})
    assert r.json()["time"] == "08:00"
    assert todo_titles(client, "2026-11-12") == [("Daily meeting", "07:30", 30)]  # today: unchanged
    assert todo_titles(client, "2026-11-13") == []  # Friday no longer matches
    assert todo_titles(client, "2026-11-16") == [("Daily meeting", "08:00", 30)]
    client.patch(f"/api/routines/{rid}", json={"weekdays": [0, 4]})
    assert todo_titles(client, "2026-11-13") == [("Daily meeting", "08:00", 30)]  # back again
    assert client.patch(f"/api/routines/{rid}", json={"duration_minutes": 0}).json()["duration_minutes"] is None


def test_done_future_card_and_delete_routine(client):
    rid = meeting(client).json()["id"]
    today_card = board(client, "2026-11-12")["lists"][0]["cards"][0]
    mon = board(client, "2026-11-16")
    assert client.delete(f"/api/routines/{rid}").status_code == 204
    assert client.get("/api/routines").json() == []
    t = board(client, "2026-11-12")["lists"][0]["cards"]
    assert [c["id"] for c in t] == [today_card["id"]] and t[0]["routine_id"] is None  # kept as a normal card
    assert board(client, "2026-11-16")["lists"][0]["cards"] == []
    assert mon["id"] == board(client, "2026-11-16")["id"]


def test_end_date_and_validation(client):
    assert meeting(client, weekdays=[]).status_code == 422
    assert meeting(client, weekdays=[7]).status_code == 422
    assert meeting(client, time="7:30").status_code == 422
    assert meeting(client, end_date="2026-11-01").status_code == 422
    assert meeting(client, label_id=999).status_code == 422
    meeting(client, end_date="2026-11-13")
    assert len(todo_titles(client, "2026-11-13")) == 1
    assert todo_titles(client, "2026-11-16") == []


def test_card_length_field(client):
    todo = board(client, "2026-11-12")["lists"][0]["id"]
    c = client.post(f"/api/lists/{todo}/cards", json={"title": "Interview", "time": "14:00", "duration_minutes": 45}).json()
    assert c["duration_minutes"] == 45
    assert client.patch(f"/api/cards/{c['id']}", json={"duration_minutes": 0}).json()["duration_minutes"] is None
    assert client.post(f"/api/lists/{todo}/cards", json={"title": "x", "duration_minutes": 0}).status_code == 422
    # moving a routine card to another day by hand makes it a normal card
    meeting(client)
    rc = board(client, "2026-11-12")["lists"][0]["cards"][0]
    moved = client.post(f"/api/cards/{rc['id']}/move-to-day", json={"day": "2026-11-14"}).json()
    assert moved["routine_id"] is None
