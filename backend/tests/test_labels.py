from app.db import SessionLocal
from app.models import Card


def board(client, day="2026-11-12"):
    return client.get(f"/api/days/{day}/board").json()


def labels(client):
    return client.get("/api/labels").json()


def test_default_labels_one_per_color(client):
    got = labels(client)
    assert [(l["name"], l["color"]) for l in got] == [
        ("Rose", "rose"), ("Moss", "moss"), ("Teal", "teal"), ("Amber", "amber"), ("Lilac", "lilac"), ("Sky", "sky"),
    ]


def test_create_rename_and_validate(client):
    labels(client)
    r = client.post("/api/labels", json={"name": " Study ", "color": "teal"})
    assert r.status_code == 201 and r.json()["name"] == "Study"
    lid = r.json()["id"]
    assert client.post("/api/labels", json={"name": "study", "color": "rose"}).status_code == 409
    assert client.post("/api/labels", json={"name": "Gym", "color": "pink"}).status_code == 422
    assert client.patch(f"/api/labels/{lid}", json={"name": "Deep study", "color": "sky"}).json() == {
        "id": lid, "name": "Deep study", "color": "sky", "position": 6,
    }
    assert client.patch(f"/api/labels/{lid}", json={"name": "Rose"}).status_code == 409


def test_card_gets_named_label(client):
    study = client.post("/api/labels", json={"name": "Study", "color": "teal"}).json()
    todo = board(client)["lists"][0]["id"]
    card = client.post(f"/api/lists/{todo}/cards", json={"title": "Read ch. 3", "label_id": study["id"]}).json()
    assert (card["label_id"], card["label_name"], card["label"]) == (study["id"], "Study", "teal")
    assert client.post(f"/api/lists/{todo}/cards", json={"title": "x", "label_id": 999}).status_code == 422
    r = client.patch(f"/api/cards/{card['id']}", json={"label_id": None})
    assert r.json()["label_id"] is None and r.json()["label_name"] is None


def test_legacy_color_maps_to_first_label_with_that_color(client):
    todo = board(client)["lists"][0]["id"]
    card = client.post(f"/api/lists/{todo}/cards", json={"title": "old client", "label": "amber"}).json()
    assert (card["label_name"], card["label"]) == ("Amber", "amber")
    assert client.patch(f"/api/cards/{card['id']}", json={"label": "pink"}).status_code == 422


def test_delete_label_keeps_card_and_is_not_reseeded(client):
    rose = labels(client)[0]
    todo = board(client)["lists"][0]["id"]
    cid = client.post(f"/api/lists/{todo}/cards", json={"title": "a", "label_id": rose["id"]}).json()["id"]
    assert client.delete(f"/api/labels/{rose['id']}").status_code == 204
    card = board(client)["lists"][0]["cards"][0]
    assert card["id"] == cid and card["label_id"] is None
    assert "Rose" not in [l["name"] for l in labels(client)]


def test_existing_color_cards_are_linked_on_first_run(client):
    todo = board(client)["lists"][0]["id"]
    with SessionLocal() as db:  # a card saved before named labels existed
        db.add(Card(title="from v1", label="teal", list_id=todo, position=0))
        db.commit()
    labels(client)
    card = board(client)["lists"][0]["cards"][0]
    assert (card["label_name"], card["label"]) == ("Teal", "teal")
