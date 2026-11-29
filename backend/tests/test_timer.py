from datetime import datetime, timedelta

import pytest

from app import timer

T0 = datetime(2026, 11, 12, 9, 0, 0)  # 10:00 in Prague


@pytest.fixture()
def clock(monkeypatch):
    now = {"t": T0}
    monkeypatch.setattr(timer, "utcnow", lambda: now["t"])

    def advance(**kw):
        now["t"] += timedelta(**kw)

    return advance


def card(client, title="Read ch. 3", label_id=None):
    todo = client.get("/api/days/2026-11-12/board").json()["lists"][0]["id"]
    return client.post(f"/api/lists/{todo}/cards", json={"title": title, "label_id": label_id}).json()


def test_start_uses_default_50_minutes_and_links_card(client, clock):
    study = client.post("/api/labels", json={"name": "Study", "color": "teal"}).json()
    c = card(client, label_id=study["id"])
    st = client.post("/api/timer/start", json={"card_id": c["id"]}).json()
    a = st["active"]
    assert (a["kind"], a["card_title"], a["label_id"], a["planned_seconds"]) == ("focus", "Read ch. 3", study["id"], 3000)
    assert a["remaining_seconds"] == 3000 and a["ends_at"] == "2026-11-12T09:50:00Z"
    assert st["server_now"] == "2026-11-12T09:00:00Z"
    clock(minutes=20)
    assert client.get("/api/timer").json()["active"]["remaining_seconds"] == 1800


def test_one_off_length_and_settings(client, clock):
    assert client.get("/api/timer/settings").json()["focus_minutes"] == 50
    assert client.put("/api/timer/settings", json={"focus_minutes": 0}).status_code == 422
    s = client.put("/api/timer/settings", json={"focus_minutes": 90, "sounds": False}).json()
    assert s["focus_minutes"] == 90 and s["sounds"] is False and s["short_break_minutes"] == 10
    assert client.post("/api/timer/start", json={}).json()["active"]["planned_seconds"] == 90 * 60
    assert client.post("/api/timer/start", json={"minutes": 25}).json()["active"]["planned_seconds"] == 25 * 60


def test_pause_resume_does_not_count_paused_time(client, clock):
    client.post("/api/timer/start", json={"minutes": 50})
    clock(minutes=10)
    assert client.post("/api/timer/pause").json()["active"]["ends_at"] is None
    clock(minutes=30)  # coffee
    a = client.post("/api/timer/resume").json()["active"]
    assert a["remaining_seconds"] == 40 * 60 and a["ends_at"] == "2026-11-12T10:20:00Z"


def test_session_finishes_on_time_and_counts_for_today(client, clock):
    client.post("/api/timer/start", json={"minutes": 50})
    clock(minutes=51)
    st = client.get("/api/timer").json()
    assert st["active"] is None
    assert st["today"] == {"day": "2026-11-12", "focus_seconds": 3000, "sessions": 1}


def test_stop_early_saves_real_minutes_but_forgets_mis_taps(client, clock):
    client.post("/api/timer/start", json={"minutes": 50})
    clock(seconds=30)
    assert client.post("/api/timer/stop").json()["today"]["sessions"] == 0  # < 1 min: a mis-tap
    client.post("/api/timer/start", json={"minutes": 50})
    clock(minutes=20)
    st = client.post("/api/timer/stop").json()
    assert st["active"] is None and st["today"]["focus_seconds"] == 1200
    assert client.post("/api/timer/stop").status_code == 409


def test_starting_new_session_ends_the_running_one(client, clock):
    client.post("/api/timer/start", json={"minutes": 50})
    clock(minutes=15)
    st = client.post("/api/timer/start", json={"minutes": 25}).json()
    assert st["active"]["planned_seconds"] == 1500 and st["today"]["focus_seconds"] == 900


def test_breaks_short_then_long_and_not_counted_as_focus(client, clock):
    client.put("/api/timer/settings", json={"long_break_every": 2})
    for expected in (10, 20):  # after 1 session: short break; after 2: long break
        client.post("/api/timer/start", json={"minutes": 50})
        clock(minutes=50)
        b = client.post("/api/timer/start", json={"kind": "break"}).json()
        assert b["active"]["planned_seconds"] == expected * 60
        clock(minutes=expected)
    assert client.get("/api/timer").json()["today"] == {"day": "2026-11-12", "focus_seconds": 6000, "sessions": 2}


def test_deleted_card_keeps_its_session(client, clock):
    c = card(client)
    client.post("/api/timer/start", json={"card_id": c["id"], "minutes": 30})
    client.delete(f"/api/cards/{c['id']}")
    a = client.get("/api/timer").json()["active"]
    assert a["card_id"] is None and a["card_title"] == "Read ch. 3"
    assert client.post("/api/timer/start", json={"card_id": 999}).status_code == 404


@pytest.fixture()
def pushes(client, monkeypatch):
    from app import push

    sent = []
    monkeypatch.setattr(push, "webpush_send", lambda sub, payload: sent.append(payload))
    client.post("/api/push/subscribe", json={"endpoint": "https://push.example/1", "keys": {"p256dh": "k", "auth": "a"}})
    return sent


def test_notification_once_when_session_ends(client, clock, pushes):
    study = client.post("/api/labels", json={"name": "Study", "color": "teal"}).json()
    c = card(client, label_id=study["id"])
    client.post("/api/timer/start", json={"card_id": c["id"], "minutes": 50})
    assert timer.tick(T0 + timedelta(minutes=49)) == []
    assert len(timer.tick(T0 + timedelta(minutes=50, seconds=3))) == 1
    assert timer.tick(T0 + timedelta(minutes=51)) == []  # only once
    p = pushes[0]
    assert p["title"] == "50 min of Study done ✓"
    assert p["body"] == "Read ch. 3 · time for a 10 min break. Today: 50 min"
    assert p["ttl"] == 600


def test_break_end_notifies_and_stop_does_not(client, clock, pushes):
    client.post("/api/timer/start", json={"minutes": 30})
    clock(minutes=5)
    client.post("/api/timer/stop")
    assert timer.tick(T0 + timedelta(hours=1)) == []
    clock(minutes=1)
    client.post("/api/timer/start", json={"kind": "break", "minutes": 10})
    timer.tick(T0 + timedelta(minutes=16, seconds=2))
    assert [p["title"] for p in pushes] == ["Break is over ☕"]


def test_no_notification_when_disabled_or_stale(client, clock, pushes):
    client.put("/api/timer/settings", json={"notifications": False})
    client.post("/api/timer/start", json={"minutes": 25})
    timer.tick(T0 + timedelta(minutes=26))
    client.put("/api/timer/settings", json={"notifications": True})
    clock(minutes=30)
    client.post("/api/timer/start", json={"minutes": 25})
    timer.tick(T0 + timedelta(hours=3))  # server was down: ended 2h ago, too late to say "done"
    assert pushes == []
