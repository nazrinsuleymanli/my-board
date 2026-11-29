"""📅 Calendar events: the agenda, separate from the board (#39).

An event can be linked to a task on that day's board ("also add to my board"). The event is the source:
changing its day, time, title, length, label, link or location updates the task. The task's Done
state shows back as ✓ on the event. Board cards never become events.

- Deleting an event deletes its task too, unless the task is already done (done tasks are history).
- Turning "on board" off deletes the task the same way. If the task is deleted on the board, the event
  stays (card_id becomes NULL).
"""
from datetime import date

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import boards
from .db import get_db
from .labels import check_label_id
from .models import Card, Event, Label
from .reminders import clean_link, clean_remind, effective_remind

router = APIRouter(prefix="/api")

SYNCED = ("title", "time", "duration_minutes", "label_id", "link", "location", "remind_minutes")


def _card(db: Session, e: Event) -> Card | None:
    return db.get(Card, e.card_id) if e.card_id else None


def _is_done(c: Card | None) -> bool:
    return bool(c and c.board_list.is_done)


def event_out(db: Session, e: Event) -> dict:
    c = _card(db, e)
    l = db.get(Label, e.label_id) if e.label_id else None
    return {
        "id": e.id,
        "day": e.day.isoformat(),
        "title": e.title,
        "time": e.time,
        "duration_minutes": e.duration_minutes,
        "label_id": e.label_id,
        "label_name": l.name if l else None,
        "color": l.color if l else None,
        "link": e.link,
        "location": e.location,
        "remind_minutes": effective_remind(e),  # what will happen (None = no reminder)
        "remind_minutes_raw": e.remind_minutes,  # what was chosen (None = default, 0 = off)
        "card_id": c.id if c else None,
        "on_board": c is not None,
        "done": _is_done(c),
    }


def _add_task(db: Session, e: Event) -> None:
    """Create the linked task in To Do of the event's day."""
    b = boards.get_or_create_daily(db, e.day, False)
    first = next((l for l in b.lists if not l.is_done), b.lists[0])
    c = Card(**{k: getattr(e, k) for k in SYNCED}, position=len(first.cards))
    first.cards.append(c)
    db.flush()
    e.card_id = c.id


def _drop_task(db: Session, e: Event) -> None:
    """Remove the linked task, unless it's done (then it just stops being linked)."""
    c = _card(db, e)
    e.card_id = None
    if c and not _is_done(c):
        boards._delete_files_for_card(c)
        lst = c.board_list
        db.delete(c)
        db.flush()
        for i, other in enumerate(x for x in lst.cards if x.id != c.id):
            other.position = i


def _sync_task(db: Session, e: Event) -> None:
    """Copy the event's fields onto its task, and move the task if the day changed."""
    c = _card(db, e)
    if not c:
        return
    for k in SYNCED:
        setattr(c, k, getattr(e, k))
    if c.board_list.board.day != e.day:
        target = boards.get_or_create_daily(db, e.day, False)  # commits; re-load the card after
        c = db.get(Card, e.card_id)
        src = c.board_list
        dest = next((l for l in target.lists if l.title.lower() == src.title.lower()), target.lists[0])
        for i, other in enumerate(x for x in src.cards if x.id != c.id):
            other.position = i
        c.position = len(dest.cards)
        c.board_list = dest


class EventIn(BaseModel):
    day: date
    title: str = Field(min_length=1, max_length=500)
    time: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    duration_minutes: int | None = Field(None, ge=1, le=24 * 60)
    label_id: int | None = None
    link: str | None = Field(None, max_length=1000)
    location: str | None = Field(None, max_length=300)
    remind_minutes: int | None = None
    on_board: bool = False  # "Also add to my board as a task"


class EventPatch(BaseModel):
    day: date | None = None
    title: str | None = Field(None, min_length=1, max_length=500)
    time: str | None = Field(None, pattern=r"^(([01]\d|2[0-3]):[0-5]\d)?$")  # "" clears
    duration_minutes: int | None = Field(None, ge=0, le=24 * 60)  # 0 clears
    label_id: int | None = None
    link: str | None = Field(None, max_length=1000)  # "" clears
    location: str | None = Field(None, max_length=300)  # "" clears
    remind_minutes: int | None = None
    on_board: bool | None = None


def _get(db: Session, event_id: int) -> Event:
    e = db.get(Event, event_id)
    if not e:
        raise HTTPException(404, "Event not found")
    return e


@router.get("/events/{event_id}")
def get_event(event_id: int, db: Session = Depends(get_db)):
    return event_out(db, _get(db, event_id))


@router.post("/events", status_code=201)
def add_event(body: EventIn, db: Session = Depends(get_db)):
    e = Event(
        day=body.day, title=body.title.strip(), time=body.time, duration_minutes=body.duration_minutes,
        label_id=check_label_id(db, body.label_id), link=clean_link(body.link),
        location=(body.location or "").strip() or None, remind_minutes=clean_remind(body.remind_minutes),
    )
    db.add(e)
    db.flush()
    if body.on_board:
        _add_task(db, e)
    db.commit()
    return event_out(db, e)


@router.patch("/events/{event_id}")
def patch_event(event_id: int, body: EventPatch, db: Session = Depends(get_db)):
    e = _get(db, event_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("day") is not None:
        e.day = data["day"]
    if data.get("title") is not None:
        e.title = data["title"].strip()
    if "time" in data:
        e.time = data["time"] or None
    if "duration_minutes" in data:
        e.duration_minutes = data["duration_minutes"] or None
    if "label_id" in data:
        e.label_id = check_label_id(db, data["label_id"])
    if "link" in data:
        e.link = clean_link(data["link"])
    if "location" in data:
        e.location = (data["location"] or "").strip() or None
    if "remind_minutes" in data:
        e.remind_minutes = clean_remind(data["remind_minutes"])
    on_board = data.get("on_board")
    if on_board is True and not _card(db, e):
        _add_task(db, e)
    elif on_board is False:
        _drop_task(db, e)
    else:
        _sync_task(db, e)
    db.commit()
    return event_out(db, e)


@router.delete("/events/{event_id}", status_code=204)
def delete_event(event_id: int, db: Session = Depends(get_db)):
    e = _get(db, event_id)
    _drop_task(db, e)
    db.delete(e)
    db.commit()


def events_between(db: Session, first: date, last: date) -> list[Event]:
    return list(db.scalars(select(Event).where(Event.day >= first, Event.day <= last).order_by(Event.day, Event.id)))
