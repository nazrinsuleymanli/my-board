from datetime import date, datetime

import pytest

from app import reminders, routines

TODAY = date(2026, 11, 12)  # Thursday
ZOOM = "https://us02web.zoom.us/j/1"


@pytest.fixture(autouse=True)
def fixed_today(monkeypatch):
    monkeypatch.setattr(routines, "local_today", lambda db: TODAY)


def plan(client, first="2026-11-01", last="2026-11-30"):
    r = client.get("/api/planner", params={"first": first, "last": last})
    assert r.status_code == 200
    return r.json()["days"]


def board_titles(client, day):
    b = client.get(f"/api/days/{day}/board").json()
    return {l["title"]: [c["title"] for c in l["cards"]] for l in b["lists"]}


def event(client, **kw):
    body = {"day": "2026-11-20", "title": "Interview with Acme", "time": "14:00", "duration_minutes": 45, **kw}
    r = client.post("/api/events", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def test_board_cards_never_show_in_the_calendar(client):
    client.post("/api/days/2026-11-20/cards", json={"title": "Buy flowers", "time": "09:00"})
    assert plan(client) == {}


def test_calendar_only_event(client):
    work = client.post("/api/labels", json={"name": "Work", "color": "amber"}).json()
    e = event(client, label_id=work["id"], link=ZOOM)
    assert (e["on_board"], e["card_id"], e["label_name"], e["remind_minutes"]) == (False, None, "Work", 10)
    items = plan(client)["2026-11-20"]
    assert [(i["type"], i["title"], i["time"]) for i in items] == [("event", "Interview with Acme", "14:00")]
    assert board_titles(client, "2026-11-20") == {"To Do": [], "Done": []}
    assert client.post("/api/events", json={"day": "2026-11-20", "title": "x", "link": "nope"}).status_code == 422


def test_also_add_to_board_and_the_task_follows_the_event(client):
    e = event(client, on_board=True)
    assert e["on_board"] and e["card_id"]
    assert board_titles(client, "2026-11-20")["To Do"] == ["Interview with Acme"]
    # change time, title and day in the calendar -> the task follows
    r = client.patch(f"/api/events/{e['id']}", json={"time": "15:30", "title": "Interview (Acme)", "day": "2026-11-21"}).json()
    assert (r["day"], r["time"], r["card_id"]) == ("2026-11-21", "15:30", e["card_id"])
    assert board_titles(client, "2026-11-20")["To Do"] == []
    card = client.get("/api/days/2026-11-21/board").json()["lists"][0]["cards"][0]
    assert (card["title"], card["time"], card["duration_minutes"]) == ("Interview (Acme)", "15:30", 45)
    # done on the board -> ✓ in the calendar
    b = client.get("/api/days/2026-11-21/board").json()
    client.put(f"/api/boards/{b['id']}/layout", json={"lists": [
        {"id": b["lists"][0]["id"], "card_ids": []}, {"id": b["lists"][1]["id"], "card_ids": [card["id"]]},
    ]})
    assert plan(client)["2026-11-21"][0]["done"] is True


def test_turn_board_task_off_and_on(client):
    e = event(client, on_board=True)
    r = client.patch(f"/api/events/{e['id']}", json={"on_board": False}).json()
    assert (r["on_board"], r["card_id"]) == (False, None)
    assert board_titles(client, "2026-11-20")["To Do"] == []
    r = client.patch(f"/api/events/{e['id']}", json={"on_board": True}).json()
    assert r["on_board"] and board_titles(client, "2026-11-20")["To Do"] == ["Interview with Acme"]


def test_delete_event_removes_open_task_but_keeps_done_task(client):
    open_e = event(client, title="Open one", on_board=True)
    done_e = event(client, title="Done one", on_board=True)
    b = client.get("/api/days/2026-11-20/board").json()
    open_id, done_id = open_e["card_id"], done_e["card_id"]
    client.put(f"/api/boards/{b['id']}/layout", json={"lists": [
        {"id": b["lists"][0]["id"], "card_ids": [open_id]}, {"id": b["lists"][1]["id"], "card_ids": [done_id]},
    ]})
    assert client.delete(f"/api/events/{open_e['id']}").status_code == 204
    assert client.delete(f"/api/events/{done_e['id']}").status_code == 204
    assert board_titles(client, "2026-11-20") == {"To Do": [], "Done": ["Done one"]}
    assert plan(client) == {}


def test_task_deleted_on_board_keeps_the_event(client):
    e = event(client, on_board=True)
    client.delete(f"/api/cards/{e['card_id']}")
    r = client.get(f"/api/events/{e['id']}").json()
    assert (r["on_board"], r["card_id"]) == (False, None)


def test_routines_always_in_calendar_with_done_from_board(client):
    rid = client.post("/api/routines", json={"title": "Daily meeting", "time": "07:30", "duration_minutes": 30, "weekdays": [0, 1, 2, 3, 4]}).json()["id"]
    gym = client.post("/api/routines", json={"title": "Gym", "time": "18:00", "weekdays": [3], "add_to_board": False}).json()
    assert gym["add_to_board"] is False
    days = plan(client)
    thu = days["2026-11-12"]
    assert [(i["type"], i["title"], i["on_board"]) for i in thu] == [("routine", "Daily meeting", True), ("routine", "Gym", False)]
    assert "2026-11-11" not in days and "2026-11-14" not in days  # before the routine / weekend
    # opening the board stamps only the routine that goes on the board
    assert board_titles(client, "2026-11-12")["To Do"] == ["Daily meeting"]
    b = client.get("/api/days/2026-11-12/board").json()
    cid = b["lists"][0]["cards"][0]["id"]
    client.put(f"/api/boards/{b['id']}/layout", json={"lists": [
        {"id": b["lists"][0]["id"], "card_ids": []}, {"id": b["lists"][1]["id"], "card_ids": [cid]},
    ]})
    thu = plan(client)["2026-11-12"]
    assert (thu[0]["done"], thu[0]["card_id"]) == (True, cid)
    # turning "add to board" off removes future open tasks
    board_titles(client, "2026-11-13")
    client.patch(f"/api/routines/{rid}", json={"add_to_board": False})
    assert board_titles(client, "2026-11-13")["To Do"] == []


def test_event_reminders_and_no_double_for_linked_task(client, monkeypatch):
    from app import push

    sent = []
    monkeypatch.setattr(push, "webpush_send", lambda sub, payload: sent.append(payload))
    client.post("/api/push/subscribe", json={"endpoint": "https://push.example/1", "keys": {"p256dh": "k", "auth": "a"}})
    event(client, day="2026-11-12", title="Calendar only", time="14:00", link=ZOOM)
    event(client, day="2026-11-12", title="With task", time="14:00", link=ZOOM, on_board=True)
    reminders.tick(datetime(2026, 11, 12, 12, 52))  # 13:52 Prague
    assert sorted(p["title"] for p in sent) == ["Calendar only in 10 min", "With task in 10 min"]
    assert all(p["tag"].startswith("event-") for p in sent)


def test_range_validation(client):
    assert client.get("/api/planner", params={"first": "2026-11-10", "last": "2026-11-09"}).status_code == 422
    assert client.get("/api/planner", params={"first": "2026-01-01", "last": "2026-12-31"}).status_code == 422
