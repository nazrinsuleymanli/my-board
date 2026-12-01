def daily(client, day, today=False):
    r = client.get(f"/api/days/{day}/board", params={"is_today": today})
    assert r.status_code == 200
    return r.json()


def test_daily_board_created_with_default_columns(client):
    b = daily(client, "2026-11-12", True)
    assert [l["title"] for l in b["lists"]] == ["To Do", "Done"]
    assert [l["is_done"] for l in b["lists"]] == [False, True]
    # same board on second call
    assert daily(client, "2026-11-12")["id"] == b["id"]


def test_card_crud_and_validation(client):
    b = daily(client, "2026-11-12")
    todo = b["lists"][0]["id"]
    r = client.post(f"/api/lists/{todo}/cards", json={"title": "  Call dad ", "time": "18:30", "label": "rose"})
    assert r.status_code == 201
    card = r.json()
    assert card["title"] == "Call dad" and card["time"] == "18:30"
    assert client.post(f"/api/lists/{todo}/cards", json={"title": "x", "time": "6pm"}).status_code == 422
    assert client.post(f"/api/lists/{todo}/cards", json={"title": ""}).status_code == 422
    r = client.patch(f"/api/cards/{card['id']}", json={"description": "ask about weekend", "time": ""})
    assert r.json()["description"] == "ask about weekend" and r.json()["time"] is None
    assert client.delete(f"/api/cards/{card['id']}").status_code == 204
    assert daily(client, "2026-11-12")["lists"][0]["cards"] == []


def test_layout_moves_cards_and_columns(client):
    b = daily(client, "2026-11-12")
    todo, done = (l["id"] for l in b["lists"])
    prog = client.post(f"/api/boards/{b['id']}/lists", json={"title": "Later"}).json()["id"]
    ids = [client.post(f"/api/lists/{todo}/cards", json={"title": t}).json()["id"] for t in "ABC"]
    layout = {"lists": [
        {"id": done, "card_ids": [ids[2]]},
        {"id": todo, "card_ids": [ids[1]]},
        {"id": prog, "card_ids": [ids[0]]},
    ]}
    r = client.put(f"/api/boards/{b['id']}/layout", json=layout)
    assert r.status_code == 200
    got = r.json()["lists"]
    assert [l["id"] for l in got] == [done, todo, prog]
    assert [[c["title"] for c in l["cards"]] for l in got] == [["C"], ["B"], ["A"]]
    # persisted
    again = client.get(f"/api/boards/{b['id']}").json()["lists"]
    assert [[c["title"] for c in l["cards"]] for l in again] == [["C"], ["B"], ["A"]]


def test_layout_rejects_stale_payload(client):
    b = daily(client, "2026-11-12")
    todo = b["lists"][0]["id"]
    cid = client.post(f"/api/lists/{todo}/cards", json={"title": "A"}).json()["id"]
    stale = {"lists": [{"id": l["id"], "card_ids": []} for l in b["lists"]]}  # card missing
    assert client.put(f"/api/boards/{b['id']}/layout", json=stale).status_code == 409
    foreign = {"lists": [{"id": l["id"], "card_ids": [cid, 9999] if i == 0 else []} for i, l in enumerate(b["lists"])]}
    assert client.put(f"/api/boards/{b['id']}/layout", json=foreign).status_code == 409


def test_carry_over_unfinished_cards_to_today(client):
    y = daily(client, "2026-11-10")
    todo, done = (l["id"] for l in y["lists"])
    # an old-style board that still has "In Progress": its cards must land in today's To Do
    prog = client.post(f"/api/boards/{y['id']}/lists", json={"title": "In Progress"}).json()["id"]
    client.post(f"/api/lists/{todo}/cards", json={"title": "unfinished todo"})
    client.post(f"/api/lists/{prog}/cards", json={"title": "half done"})
    client.post(f"/api/lists/{done}/cards", json={"title": "finished"})
    # looking at a future day must NOT steal cards
    assert all(not l["cards"] for l in daily(client, "2026-11-20")["lists"])
    t = daily(client, "2026-11-12", today=True)
    titles = {l["title"]: [c["title"] for c in l["cards"]] for l in t["lists"]}
    assert titles == {"To Do": ["unfinished todo", "half done"], "Done": []}
    assert t["lists"][0]["cards"][0]["carried_from"] == "2026-11-10"
    old = daily(client, "2026-11-10")
    assert [c["title"] for c in old["lists"][1]["cards"]] == ["finished"]
    assert old["lists"][0]["cards"] == []
    # only once per day
    t2 = daily(client, "2026-11-12", today=True)
    assert len(t2["lists"][0]["cards"]) == 2


def test_board_viewed_earlier_still_gets_carry_over_when_it_becomes_today(client):
    daily(client, "2026-11-13")  # opened from the calendar a day early
    y = daily(client, "2026-11-12")
    client.post(f"/api/lists/{y['lists'][0]['id']}/cards", json={"title": "late task"})
    t = daily(client, "2026-11-13", today=True)
    assert [c["title"] for c in t["lists"][0]["cards"]] == ["late task"]


def test_move_card_to_tomorrow(client):
    b = daily(client, "2026-11-12")
    cid = client.post(f"/api/lists/{b['lists'][1]['id']}/cards", json={"title": "later"}).json()["id"]
    r = client.post(f"/api/cards/{cid}/move-to-day", json={"day": "2026-11-13"})
    assert r.status_code == 200
    tm = daily(client, "2026-11-13")
    assert [c["title"] for c in tm["lists"][1]["cards"]] == ["later"]
    assert daily(client, "2026-11-12")["lists"][1]["cards"] == []


def test_custom_boards_and_lists(client):
    r = client.post("/api/boards", json={"title": "Thesis"})
    assert r.status_code == 201
    bid = r.json()["id"]
    l = client.post(f"/api/boards/{bid}/lists", json={"title": "Ideas"}).json()
    assert l["position"] == 3
    assert client.patch(f"/api/lists/{l['id']}", json={"title": "Reading"}).json()["title"] == "Reading"
    assert client.delete(f"/api/lists/{l['id']}").status_code == 204
    assert [b["title"] for b in client.get("/api/boards").json()] == ["Thesis"]
    daily_id = daily(client, "2026-11-12")["id"]
    assert client.delete(f"/api/boards/{daily_id}").status_code == 400
    assert client.delete(f"/api/boards/{bid}").status_code == 204
    assert client.get("/api/boards").json() == []


def test_attachments_any_type(client):
    b = daily(client, "2026-11-12")
    cid = client.post(f"/api/lists/{b['lists'][0]['id']}/cards", json={"title": "docs"}).json()["id"]
    files = [
        ("files", ("notes.pdf", b"%PDF-1.4 fake", "application/pdf")),
        ("files", ("voice.m4a", b"\x00\x01audio", "audio/mp4")),
        ("files", ("weird.xyz", b"whatever", "")),
    ]
    r = client.post(f"/api/cards/{cid}/attachments", files=files)
    assert r.status_code == 201, r.text
    atts = r.json()
    assert [a["filename"] for a in atts] == ["notes.pdf", "voice.m4a", "weird.xyz"]
    f = client.get(atts[0]["url"])
    assert f.status_code == 200 and f.content == b"%PDF-1.4 fake"
    assert f.headers["content-type"].startswith("application/pdf")
    assert client.delete(f"/api/attachments/{atts[1]['id']}").status_code == 204
    card = client.get(f"/api/boards/{b['id']}").json()["lists"][0]["cards"][0]
    assert len(card["attachments"]) == 2


def test_risky_attachments_download_instead_of_running(client):
    b = daily(client, "2026-11-12")
    cid = client.post(f"/api/lists/{b['lists'][0]['id']}/cards", json={"title": "files"}).json()["id"]
    files = [
        ("files", ("page.html", b"<script>alert(1)</script>", "text/html")),
        ("files", ("logo.svg", b"<svg onload='alert(1)'/>", "image/svg+xml")),
        ("files", ("photo.png", b"\x89PNG fake", "image/png")),
        ("files", ("notes.pdf", b"%PDF-1.4 fake", "application/pdf")),
    ]
    atts = client.post(f"/api/cards/{cid}/attachments", files=files).json()
    html, svg, png, pdf = (client.get(a["url"]) for a in atts)
    for r in (html, svg):
        assert r.headers["content-disposition"].startswith("attachment")
        assert "sandbox" in r.headers["content-security-policy"]
    assert png.headers["content-disposition"].startswith("inline")
    assert "sandbox" in png.headers["content-security-policy"]
    assert pdf.headers["content-disposition"].startswith("inline")
    assert "content-security-policy" not in pdf.headers
    assert all(r.headers["x-content-type-options"] == "nosniff" for r in (html, svg, png, pdf))


def test_late_additions_to_yesterday_still_carry_over(client):
    daily(client, "2026-11-12", today=True)
    y = daily(client, "2026-11-11")
    client.post(f"/api/lists/{y['lists'][0]['id']}/cards", json={"title": "added late"})
    t = daily(client, "2026-11-12", today=True)
    assert [c["title"] for c in t["lists"][0]["cards"]] == ["added late"]


def test_daily_board_created_by_two_requests_at_once(client, monkeypatch):
    """The phone and the computer open the same new day at the same moment: no crash, one board."""
    from app import boards
    from app.db import SessionLocal

    original = boards._new_board

    def racing(db, title, kind, day=None):
        if kind == "daily":
            with SessionLocal() as other:  # the "other device" wins the race
                original(other, title, kind, day)
                other.commit()
        return original(db, title, kind, day)

    monkeypatch.setattr(boards, "_new_board", racing)
    b = daily(client, "2026-11-20")
    monkeypatch.setattr(boards, "_new_board", original)
    assert daily(client, "2026-11-20")["id"] == b["id"]


# ---------- #43 board types ----------

def _at(monkeypatch, iso: str):
    """Pretend 'now' is this UTC time (default timezone Europe/Prague)."""
    from datetime import datetime
    import app.boards as boards
    import app.models as models
    monkeypatch.setattr(boards, "utcnow", lambda: datetime.fromisoformat(iso))
    monkeypatch.setattr(models, "utcnow", lambda: datetime.fromisoformat(iso))


def test_board_types_on_create_and_existing_boards_stay_normal(client):
    normal = client.post("/api/boards", json={"title": "Thesis"}).json()
    assert normal["mode"] == "normal" and [l["title"] for l in normal["lists"]] == ["To Do", "In Progress", "Done"]
    shop = client.post("/api/boards", json={"title": "Shopping", "mode": "checklist"}).json()
    assert shop["mode"] == "checklist" and [(l["title"], l["is_done"]) for l in shop["lists"]] == [("Items", False)]
    words = client.post("/api/boards", json={"title": "New words", "mode": "collection"}).json()
    assert words["mode"] == "collection" and [l["title"] for l in words["lists"]] == ["Items"]
    assert client.post("/api/boards", json={"title": "x", "mode": "weird"}).status_code == 422
    assert {b["title"]: b["mode"] for b in client.get("/api/boards").json()} == {
        "Thesis": "normal", "Shopping": "checklist", "New words": "collection"}


def test_checklist_tick_strikes_today_hides_tomorrow_open_items_stay(client, monkeypatch):
    _at(monkeypatch, "2026-12-01T09:00:00")
    shop = client.post("/api/boards", json={"title": "Shopping", "mode": "checklist"}).json()
    lid = shop["lists"][0]["id"]
    milk = client.post(f"/api/lists/{lid}/cards", json={"title": "Milk"}).json()
    notes = client.post(f"/api/lists/{lid}/cards", json={"title": "Sticky notes"}).json()
    from datetime import datetime
    from app.db import SessionLocal
    from app.models import Card
    with SessionLocal() as db:  # created_at's default can't be faked with _at: set it, so the test works on any date
        for cid in (milk["id"], notes["id"]):
            db.get(Card, cid).created_at = datetime(2026, 12, 1, 9)
        db.commit()

    ticked = client.post(f"/api/cards/{milk['id']}/check", json={"checked": True}).json()
    assert ticked["checked_on"] == "2026-12-01"
    b = client.get(f"/api/boards/{shop['id']}").json()
    assert [c["title"] for c in b["lists"][0]["cards"]] == ["Milk", "Sticky notes"]  # still visible today
    assert b["hidden_checked"] == 0

    _at(monkeypatch, "2026-12-02T07:00:00")  # next morning: milk is gone, sticky notes still to buy
    b = client.get(f"/api/boards/{shop['id']}").json()
    cards = b["lists"][0]["cards"]
    assert [c["title"] for c in cards] == ["Sticky notes"] and cards[0]["checked_on"] is None
    assert cards[0]["added_on"] == "2026-12-01"  # shown as "since Tue"
    assert b["hidden_checked"] == 1
    assert client.get("/api/boards").json()[0]["card_count"] == 1

    # drag & drop still works with the hidden item on the board
    r = client.put(f"/api/boards/{shop['id']}/layout", json={"lists": [{"id": lid, "card_ids": [notes["id"]]}]})
    assert r.status_code == 200

    # untick works the same day; ticks don't touch any Done column / day stats
    client.post(f"/api/cards/{notes['id']}/check", json={"checked": True})
    assert client.post(f"/api/cards/{notes['id']}/check", json={"checked": False}).json()["checked_on"] is None


def test_ticks_only_on_checklists_and_type_can_change(client):
    words = client.post("/api/boards", json={"title": "Words", "mode": "collection"}).json()
    c = client.post(f"/api/lists/{words['lists'][0]['id']}/cards", json={"title": "serendipity"}).json()
    assert c["added_on"] and c["checked_on"] is None
    assert client.post(f"/api/cards/{c['id']}/check", json={"checked": True}).status_code == 400

    old = client.post("/api/boards", json={"title": "Old shopping"}).json()  # made before board types
    r = client.patch(f"/api/boards/{old['id']}", json={"mode": "checklist"}).json()
    assert r["mode"] == "checklist" and r["title"] == "Old shopping"
    assert client.patch(f"/api/boards/{old['id']}", json={"title": "Shopping"}).json()["mode"] == "checklist"
    day = client.get("/api/days/2026-12-01/board").json()
    assert day["mode"] == "normal"
    assert client.patch(f"/api/boards/{day['id']}", json={"mode": "checklist"}).status_code == 400


def test_checklists_on_today_open_and_ticked_today_not_tasks(client, monkeypatch):
    """#54: Today shows each checklist board's open items + today's ticks; nothing lands on the day board."""
    _at(monkeypatch, "2026-12-01T09:00:00")
    shop = client.post("/api/boards", json={"title": "Shopping", "mode": "checklist"}).json()
    lid = shop["lists"][0]["id"]
    milk = client.post(f"/api/lists/{lid}/cards", json={"title": "Milk"}).json()
    client.post(f"/api/lists/{lid}/cards", json={"title": "Sticky notes"})
    client.post("/api/boards", json={"title": "Words", "mode": "collection"})  # not shown on Today
    empty = client.post("/api/boards", json={"title": "Empty list", "mode": "checklist"}).json()  # nothing to show
    client.post(f"/api/cards/{milk['id']}/check", json={"checked": True})

    today = client.get("/api/checklists/today").json()
    assert [(b["title"], b["open"], [c["title"] for c in b["cards"]]) for b in today] == [("Shopping", 1, ["Milk", "Sticky notes"])]
    assert empty["id"] not in [b["id"] for b in today]
    day = client.get("/api/days/2026-12-01/board").json()
    assert sum(len(l["cards"]) for l in day["lists"]) == 0  # not tasks

    _at(monkeypatch, "2026-12-02T07:00:00")
    assert [c["title"] for c in client.get("/api/checklists/today").json()[0]["cards"]] == ["Sticky notes"]
