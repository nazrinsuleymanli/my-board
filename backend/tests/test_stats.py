from datetime import date, datetime, timedelta

from app.db import SessionLocal
from app.models import FocusSession


def add_session(day: str, minutes: int, label_id=None, title="", kind="focus", ended=True):
    d = date.fromisoformat(day)
    start = datetime(d.year, d.month, d.day, 9)
    with SessionLocal() as db:
        db.add(FocusSession(
            kind=kind, day=d, card_title=title, label_id=label_id, planned_seconds=minutes * 60, started_at=start,
            ended_at=start + timedelta(minutes=minutes) if ended else None,
            actual_seconds=minutes * 60 if ended else None, completed=ended,
        ))
        db.commit()


def stats(client, day="2026-11-12", days=7):
    return client.get("/api/stats/focus", params={"day": day, "days": days}).json()


def test_totals_week_month_all_time(client):
    add_session("2026-10-30", 60)  # last month
    add_session("2026-11-03", 30)  # this month, last week
    add_session("2026-11-10", 50)  # Tuesday this week (12th is a Thursday)
    add_session("2026-11-12", 90)
    add_session("2026-11-12", 10, kind="break")  # breaks never count
    add_session("2026-11-12", 25, ended=False)  # still running: not yet
    add_session("2026-11-13", 45)  # after the asked day
    t = stats(client)["totals"]
    assert t == {"week": (50 + 90) * 60, "month": (30 + 50 + 90) * 60, "all_time": (60 + 30 + 50 + 90) * 60}


def test_days_series_with_goals_and_empty_days(client):
    add_session("2026-11-10", 50)
    add_session("2026-11-10", 25)
    client.put("/api/days/2026-11-10/focus", json={"goal": "Study", "goal_minutes": 240})
    s = stats(client, days=3)["days"]
    assert s == [
        {"day": "2026-11-10", "seconds": 4500, "sessions": 2, "cards": 0, "goal_minutes": 240,
         "lengths": [{"minutes": 50, "count": 1}, {"minutes": 25, "count": 1}]},
        {"day": "2026-11-11", "seconds": 0, "sessions": 0, "cards": 0, "goal_minutes": None, "lengths": []},
        {"day": "2026-11-12", "seconds": 0, "sessions": 0, "cards": 0, "goal_minutes": None, "lengths": []},
    ]
    assert len(stats(client, days=30)["days"]) == 30
    assert client.get("/api/stats/focus", params={"day": "2026-11-12", "days": 0}).status_code == 422


def test_by_label_in_range(client):
    study = client.post("/api/labels", json={"name": "Study", "color": "teal"}).json()
    add_session("2026-11-11", 120, label_id=study["id"])
    add_session("2026-11-12", 50, label_id=study["id"])
    add_session("2026-11-12", 30)
    add_session("2026-10-01", 600, label_id=study["id"])  # outside the 7 days
    assert stats(client)["labels"] == [
        {"label_id": study["id"], "name": "Study", "color": "teal", "seconds": 170 * 60},
        {"label_id": None, "name": "Label-siz", "color": None, "seconds": 30 * 60},
    ]


def test_small_wins(client):
    assert stats(client)["wins"] == {
        "best_day": None, "longest_session": None, "days_focused": 0, "sessions": 0, "first_day": None, "record": None,
    }
    add_session("2026-11-01", 200)
    add_session("2026-11-02", 30)
    add_session("2026-11-11", 90, title="Thesis")
    add_session("2026-11-11", 20)
    w = stats(client)["wins"]
    assert w["best_day"] == {"day": "2026-11-01", "seconds": 12000}
    assert w["longest_session"] == {"day": "2026-11-01", "seconds": 12000, "card_title": ""}
    assert (w["days_focused"], w["sessions"], w["first_day"]) == (3, 4, "2026-11-01")
    # 11th (110 min) is the most since the 1st (200 min), 10 days earlier
    assert w["record"] == {"day": "2026-11-11", "seconds": 6600, "best_ever": False, "since": "2026-11-01"}


def test_record_best_ever_and_quiet_when_recent(client):
    add_session("2026-11-05", 30)
    add_session("2026-11-12", 60)
    assert stats(client)["wins"]["record"] == {"day": "2026-11-12", "seconds": 3600, "best_ever": True, "since": None}
    add_session("2026-11-10", 120)  # a bigger day only 2 days ago: nothing to brag about
    add_session("2026-11-12", 0)
    assert stats(client)["wins"]["record"] is None


def test_wins_list_includes_focus_days_without_ritual(client):
    add_session("2026-11-09", 200)
    add_session("2026-11-09", 40)
    client.put("/api/reflections/2026-11-10", json={"gratitude": ["dostlar"], "proud": "Kod yazdım"})
    add_session("2026-11-11", 0)  # under a minute: not a win day
    w = client.get("/api/wins").json()
    assert [x["day"] for x in w] == ["2026-11-10", "2026-11-09"]
    assert (w[1]["focus_seconds"], w[1]["sessions"], w[1]["proud"]) == (14400, 2, "")
    assert w[0]["focus_seconds"] == 0


def test_halal_shows_yesterdays_focus(client):
    add_session("2026-11-11", 200)
    h = client.get("/api/halal", params={"day": "2026-11-12"}).json()
    assert h["focus_seconds"] == 12000
    assert h["line"] == "Halaldır sənə 💛 · ⏱ 3 saat 20 dəq fokus"


def done_card(client, day, title, minutes, label_id=None):
    b = client.get(f"/api/days/{day}/board").json()
    done = b["lists"][-1]["id"]
    return client.post(f"/api/lists/{done}/cards", json={"title": title, "duration_minutes": minutes, "label_id": label_id}).json()


def test_done_cards_with_length_count_once(client):
    work = client.post("/api/labels", json={"name": "Work", "color": "amber"}).json()
    done_card(client, "2026-11-12", "Daily meeting", 30, work["id"])
    focused = done_card(client, "2026-11-12", "Thesis", 120)  # has a real session: its length is NOT added
    add_session("2026-11-12", 50)
    with SessionLocal() as db:
        s = db.query(FocusSession).one()
        s.card_id = focused["id"]
        db.commit()
    todo = client.get("/api/days/2026-11-12/board").json()["lists"][0]["id"]
    client.post(f"/api/lists/{todo}/cards", json={"title": "not done yet", "duration_minutes": 60})
    st = stats(client)
    assert st["days"][-1] == {"day": "2026-11-12", "seconds": (30 + 50) * 60, "sessions": 1, "cards": 1, "goal_minutes": None,
                              "lengths": [{"minutes": 50, "count": 1}]}  # a Done card's length is not a session
    assert {l["name"]: l["seconds"] for l in st["labels"]} == {"Label-siz": 3000, "Work": 1800}


def test_sessions_grouped_by_length_per_day(client):
    """#47: not only the total, also what the sessions were: 3 x 50 min, 2 x 20 min."""
    for m in (50, 20, 50, 20, 50):
        add_session("2026-11-12", m)
    add_session("2026-11-12", 10, kind="break")  # breaks are not sessions
    with SessionLocal() as db:  # a stopped-early 49.6-min session rounds to 50
        s = db.query(FocusSession).filter_by(day=date(2026, 11, 12), planned_seconds=50 * 60).first()
        s.actual_seconds = 2976
        db.commit()
    day = stats(client)["days"][-1]
    assert day["sessions"] == 5
    assert day["lengths"] == [{"minutes": 50, "count": 3}, {"minutes": 20, "count": 2}]

    win = client.get("/api/wins").json()[0]
    assert win["session_lengths"] == [{"minutes": 50, "count": 3}, {"minutes": 20, "count": 2}]
