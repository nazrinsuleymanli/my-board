from datetime import date, datetime

import pytest

from app import reminders, routines


@pytest.fixture()
def pushes(client, monkeypatch):
    from app import push

    sent = []
    monkeypatch.setattr(push, "webpush_send", lambda sub, payload: sent.append(payload))
    client.post("/api/push/subscribe", json={"endpoint": "https://push.example/1", "keys": {"p256dh": "k", "auth": "a"}})
    return sent


def todo(client, day="2026-11-12"):
    return client.get(f"/api/days/{day}/board").json()["lists"][0]["id"]


def utc(h, m, day=12):  # Prague is UTC+1 in November
    return datetime(2026, 11, day, h - 1, m)


ZOOM = "https://us02web.zoom.us/j/123456"


def test_link_location_validation_and_effective_reminder(client):
    t = todo(client)
    c = client.post(f"/api/lists/{t}/cards", json={"title": "Interview", "time": "14:00", "link": f" {ZOOM} "}).json()
    assert (c["link"], c["remind_minutes"]) == (ZOOM, 10)  # meetings get 10 min by default
    plain = client.post(f"/api/lists/{t}/cards", json={"title": "Call dad", "time": "18:00"}).json()
    assert plain["remind_minutes"] is None  # plain timed card: off unless asked
    assert client.patch(f"/api/cards/{plain['id']}", json={"remind_minutes": 30}).json()["remind_minutes"] == 30
    assert client.patch(f"/api/cards/{c['id']}", json={"remind_minutes": 0}).json()["remind_minutes"] is None  # off
    assert client.patch(f"/api/cards/{c['id']}", json={"remind_minutes": 7}).status_code == 422
    for bad in ("javascript:alert(1)", "zoom.us/j/1", "file:///etc/passwd", "ftp://x.com"):
        assert client.post(f"/api/lists/{t}/cards", json={"title": "x", "link": bad}).status_code == 422
    r = client.patch(f"/api/cards/{c['id']}", json={"link": "", "location": "  Václavské náměstí 1  "}).json()
    assert (r["link"], r["location"]) == (None, "Václavské náměstí 1")


def test_reminder_sent_once_in_window(client, pushes):
    c = client.post(f"/api/lists/{todo(client)}/cards", json={"title": "Interview with X", "time": "14:00", "link": ZOOM}).json()
    assert reminders.tick(utc(13, 49)) == []
    assert reminders.tick(utc(13, 50)) == [c["id"]]
    assert reminders.tick(utc(13, 55)) == []  # only once
    assert pushes == [{"title": "Interview with X in 10 min", "body": "14:00 · Join Zoom", "url": ZOOM, "tag": f"remind-{c['id']}", "ttl": 900}]
    # moving it to 16:00 re-arms it
    client.patch(f"/api/cards/{c['id']}", json={"time": "16:00"})
    assert reminders.tick(utc(15, 50)) == [c["id"]]


def test_location_reminder_opens_maps_and_skips(client, pushes):
    t = todo(client)
    client.post(f"/api/lists/{t}/cards", json={"title": "Dentist", "time": "09:00", "location": "Na Příkopě 1"})
    client.post(f"/api/lists/{t}/cards", json={"title": "Too late", "time": "08:00", "link": ZOOM})
    client.post(f"/api/lists/{t}/cards", json={"title": "Off", "time": "09:05", "link": ZOOM, "remind_minutes": 0})
    reminders.tick(utc(8, 50))
    assert [p["title"] for p in pushes] == ["Dentist in 10 min"]  # 08:00 started 50 min ago: never late spam
    assert pushes[0]["body"] == "09:00 · 📍 Na Příkopě 1"
    assert pushes[0]["url"] == "https://www.google.com/maps/search/?api=1&query=Na%20P%C5%99%C3%ADkop%C4%9B%201"


def test_done_cards_and_other_days_are_not_reminded(client, pushes):
    b = client.get("/api/days/2026-11-12/board").json()
    client.post(f"/api/lists/{b['lists'][-1]['id']}/cards", json={"title": "Done one", "time": "14:00", "link": ZOOM})
    client.post(f"/api/lists/{todo(client, '2026-11-15')}/cards", json={"title": "Sunday", "time": "14:00", "link": ZOOM})
    assert reminders.tick(utc(13, 55)) == []
    # just after midnight: a 00:10 meeting of the new day is reminded
    client.post(f"/api/lists/{todo(client, '2026-11-13')}/cards", json={"title": "Early", "time": "00:05", "link": ZOOM})
    assert len(reminders.tick(datetime(2026, 11, 12, 22, 58))) == 1  # 23:58 Prague


def test_routine_copies_link_location_reminder(client, monkeypatch):
    monkeypatch.setattr(routines, "local_today", lambda db: date(2026, 11, 12))
    teams = "https://teams.microsoft.com/l/meetup-join/abc"
    r = client.post("/api/routines", json={"title": "Daily meeting", "time": "07:30", "weekdays": [3], "link": teams, "remind_minutes": 5})
    assert (r.json()["link"], r.json()["remind_minutes"]) == (teams, 5)
    assert client.post("/api/routines", json={"title": "x", "weekdays": [1], "link": "teams"}).status_code == 422
    card = client.get("/api/days/2026-11-12/board").json()["lists"][0]["cards"][0]
    assert (card["link"], card["remind_minutes"]) == (teams, 5)
    client.patch(f"/api/routines/{r.json()['id']}", json={"location": "Office, 3rd floor"})
    assert client.get("/api/routines").json()[0]["location"] == "Office, 3rd floor"


def test_service_names():
    assert reminders.service_name(ZOOM) == "Zoom"
    assert reminders.service_name("https://teams.live.com/meet/1") == "Teams"
    assert reminders.service_name("https://meet.google.com/abc-defg-hij") == "Meet"
    assert reminders.service_name("https://example.com/invite") is None
