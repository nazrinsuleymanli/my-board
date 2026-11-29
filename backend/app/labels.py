"""Named labels for cards (e.g. Study = teal, Work = amber).

Cards used to store only a color key in `cards.label`. Now a card points to a Label row
(`cards.label_id`), which has a name and a color. The old color column stays as a legacy field.
"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .db import get_db
from .models import AppSetting, Card, Label

router = APIRouter(prefix="/api")

COLORS = ["rose", "moss", "teal", "amber", "lilac", "sky"]
SEEDED_KEY = "labels_seeded"


def ensure_labels(db: Session) -> None:
    """First run only: one label per color, named after the color, and old color-only cards linked to them.
    A flag makes sure labels deleted by the user are not re-created later."""
    if db.get(AppSetting, SEEDED_KEY):
        return
    for i, color in enumerate(COLORS):
        label = Label(name=color.capitalize(), color=color, position=i)
        db.add(label)
        db.flush()
        db.execute(update(Card).where(Card.label == color, Card.label_id.is_(None)).values(label_id=label.id))
    db.add(AppSetting(key=SEEDED_KEY, value="1"))
    db.commit()


def label_for_color(db: Session, color: str | None, create: bool = True) -> int | None:
    """Legacy support: a request that still sends a color gets the first label with that color."""
    if color is None:
        return None
    if color not in COLORS:
        raise HTTPException(422, "Unknown label")
    ensure_labels(db)
    label = db.scalar(select(Label).where(Label.color == color).order_by(Label.position))
    if not label and not create:
        return None
    if not label:
        label = Label(name=color.capitalize(), color=color, position=_next_position(db))
        db.add(label)
        db.flush()
    return label.id


def check_label_id(db: Session, label_id: int | None) -> int | None:
    if label_id is not None and not db.get(Label, label_id):
        raise HTTPException(422, "Unknown label")
    return label_id


def label_out(l: Label) -> dict:
    return {"id": l.id, "name": l.name, "color": l.color, "position": l.position}


def _next_position(db: Session) -> int:
    return (db.scalar(select(func.max(Label.position))) or 0) + 1


def _check_name_free(db: Session, name: str, except_id: int | None = None) -> None:
    clash = db.scalar(select(Label).where(func.lower(Label.name) == name.lower()))
    if clash and clash.id != except_id:
        raise HTTPException(409, f"Label “{name}” already exists")


class LabelIn(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    color: str


class LabelPatch(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=30)
    color: str | None = None
    position: int | None = None


@router.get("/labels")
def list_labels(db: Session = Depends(get_db)):
    ensure_labels(db)
    return [label_out(l) for l in db.scalars(select(Label).order_by(Label.position, Label.id))]


@router.post("/labels", status_code=201)
def add_label(body: LabelIn, db: Session = Depends(get_db)):
    ensure_labels(db)
    name = body.name.strip()
    if not name or body.color not in COLORS:
        raise HTTPException(422, "Name and a known color are required")
    _check_name_free(db, name)
    l = Label(name=name, color=body.color, position=_next_position(db))
    db.add(l)
    db.commit()
    return label_out(l)


@router.patch("/labels/{label_id}")
def patch_label(label_id: int, body: LabelPatch, db: Session = Depends(get_db)):
    l = db.get(Label, label_id)
    if not l:
        raise HTTPException(404, "Label not found")
    if body.name is not None:
        name = body.name.strip()
        if not name:
            raise HTTPException(422, "Name is required")
        _check_name_free(db, name, except_id=l.id)
        l.name = name
    if body.color is not None:
        if body.color not in COLORS:
            raise HTTPException(422, "Unknown color")
        l.color = body.color
    if body.position is not None:
        l.position = body.position
    db.commit()
    return label_out(l)


@router.delete("/labels/{label_id}", status_code=204)
def delete_label(label_id: int, db: Session = Depends(get_db)):
    l = db.get(Label, label_id)
    if not l:
        raise HTTPException(404, "Label not found")
    # cards keep existing, they just lose the label
    db.execute(update(Card).where(Card.label_id == l.id).values(label_id=None, label=None))
    db.delete(l)
    db.commit()
