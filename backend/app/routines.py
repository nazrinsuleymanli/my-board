"""🔁 Routines: repeating events (e.g. daily meeting, Mon–Fri 07:30, 30 min).

Think of a routine as a stamp: on each matching day, the day board gets a fresh, normal card
from it. That card can be moved to Done and its length counts as worked time.

Rules:
- One card per routine per day. A RoutineDay row remembers "already stamped", so deleting the
  card that day does not bring it back.
- No carry-over: an unfinished routine card stays on its own day (see boards.carry_over).
- Editing or deleting a routine only changes future days. Today and past days keep their cards.
"""
from datetime import date, datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import get_db
from .labels import check_label_id
from .reminders import clean_link, clean_remind
from .models import Board, BoardList, Card, Routine, RoutineDay
from .push import get_setting

router = APIRouter(prefix="/api")


def local_today(db: Session) -> date:
    return datetime.now(ZoneInfo(get_setting(db, "timezone"))).date()


def weekdays_of(r: Routine) -> set[int]:
    return {int(x) for x in r.weekdays.split(",") if x != ""}


def matches(r: Routine, day: date) -> bool:
    return r.start_date <= day and (r.end_date is None or day <= r.end_date) and day.weekday() in weekdays_of(r)


def _card_fields(r: Routine) -> dict:
    return {
        "title": r.title, "time": r.time, "duration_minutes": r.duration_minutes, "label_id": r.label_id,
        "link": r.link, "location": r.location, "remind_minutes": r.remind_minutes,
    }


def apply_routines(db: Session, board: Board) -> int:
    """Stamp today's routine cards onto a daily board. Returns how many were added."""
    if board.kind != "daily" or board.day is None:
        return 0
    stamped = set(db.scalars(select(RoutineDay.routine_id).where(RoutineDay.day == board.day)))
    todo = [r for r in db.scalars(select(Routine)) if r.add_to_board and r.id not in stamped and matches(r, board.day)]
    if not todo:
        return 0
    first = next((l for l in board.lists if not l.is_done), board.lists[0])
    # routine cards go on top, in time order (no time = after timed ones)
    todo.sort(key=lambda r: (r.time is None, r.time or "", r.id))
    for c in first.cards:
        c.position += len(todo)
    for i, r in enumerate(todo):
        first.cards.append(Card(**_card_fields(r), routine_id=r.id, position=i))
        db.add(RoutineDay(routine_id=r.id, day=board.day))
    first.cards.sort(key=lambda c: c.position)
    return len(todo)


def _future_cards(db: Session, routine_id: int, today: date) -> list[tuple[Card, date]]:
    """This routine's not-done cards on boards after today: the ones an edit may change."""
    return list(db.execute(
        select(Card, Board.day)
        .join(BoardList, Card.list_id == BoardList.id)
        .join(Board, BoardList.board_id == Board.id)
        .where(Card.routine_id == routine_id, Board.day > today, BoardList.is_done.is_(False))
    ).tuples())


def routine_out(r: Routine) -> dict:
    return {
        "id": r.id,
        "title": r.title,
        "time": r.time,
        "duration_minutes": r.duration_minutes,
        "label_id": r.label_id,
        "weekdays": sorted(weekdays_of(r)),
        "start_date": r.start_date.isoformat(),
        "end_date": r.end_date.isoformat() if r.end_date else None,
        "link": r.link,
        "location": r.location,
        "remind_minutes": r.remind_minutes,  # None = default, 0 = off
        "add_to_board": r.add_to_board,
    }


class RoutineIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    time: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$")
    duration_minutes: int | None = Field(None, ge=1, le=24 * 60)
    label_id: int | None = None
    weekdays: list[int] = Field(min_length=1)  # 0 = Monday … 6 = Sunday
    end_date: date | None = None
    link: str | None = Field(None, max_length=1000)
    location: str | None = Field(None, max_length=300)
    remind_minutes: int | None = None
    add_to_board: bool = True


class RoutinePatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    time: str | None = Field(None, pattern=r"^(([01]\d|2[0-3]):[0-5]\d)?$")  # "" clears
    duration_minutes: int | None = Field(None, ge=0, le=24 * 60)  # 0 clears
    label_id: int | None = None
    weekdays: list[int] | None = Field(None, min_length=1)
    end_date: date | None = None
    link: str | None = Field(None, max_length=1000)
    location: str | None = Field(None, max_length=300)
    remind_minutes: int | None = None
    add_to_board: bool | None = None


def _check_weekdays(days: list[int]) -> str:
    if any(d < 0 or d > 6 for d in days):
        raise HTTPException(422, "weekdays must be 0 (Monday) … 6 (Sunday)")
    return ",".join(str(d) for d in sorted(set(days)))


@router.get("/routines")
def list_routines(db: Session = Depends(get_db)):
    return [routine_out(r) for r in db.scalars(select(Routine).order_by(Routine.time.is_(None), Routine.time, Routine.id))]


@router.post("/routines", status_code=201)
def add_routine(body: RoutineIn, db: Session = Depends(get_db)):
    today = local_today(db)
    if body.end_date and body.end_date < today:
        raise HTTPException(422, "end_date is in the past")
    r = Routine(
        title=body.title.strip(), time=body.time, duration_minutes=body.duration_minutes,
        label_id=check_label_id(db, body.label_id), weekdays=_check_weekdays(body.weekdays),
        start_date=today, end_date=body.end_date,
        link=clean_link(body.link), location=(body.location or "").strip() or None,
        remind_minutes=clean_remind(body.remind_minutes), add_to_board=body.add_to_board,
    )
    db.add(r)
    db.commit()
    # today's board may already exist: stamp it now so the card shows up right away
    if b := db.scalar(select(Board).where(Board.day == today)):
        apply_routines(db, b)
        db.commit()
    return routine_out(r)


@router.patch("/routines/{routine_id}")
def patch_routine(routine_id: int, body: RoutinePatch, db: Session = Depends(get_db)):
    r = db.get(Routine, routine_id)
    if not r:
        raise HTTPException(404, "Routine not found")
    data = body.model_dump(exclude_unset=True)
    if "title" in data:
        r.title = data["title"].strip()
    if "time" in data:
        r.time = data["time"] or None
    if "duration_minutes" in data:
        r.duration_minutes = data["duration_minutes"] or None
    if "label_id" in data:
        r.label_id = check_label_id(db, data["label_id"])
    if "weekdays" in data:
        r.weekdays = _check_weekdays(data["weekdays"])
    if "end_date" in data:
        r.end_date = data["end_date"]
    if "link" in data:
        r.link = clean_link(data["link"])
    if "location" in data:
        r.location = (data["location"] or "").strip() or None
    if "remind_minutes" in data:
        r.remind_minutes = clean_remind(data["remind_minutes"])
    if data.get("add_to_board") is not None:
        r.add_to_board = data["add_to_board"]
    # future days that were opened early: follow the new rule (today and the past stay as they were)
    for card, day in _future_cards(db, r.id, local_today(db)):
        if r.add_to_board and matches(r, day):  # board task turned off: future tasks go away
            for k, v in _card_fields(r).items():
                setattr(card, k, v)
        else:
            db.delete(card)
            db.execute(delete(RoutineDay).where(RoutineDay.routine_id == r.id, RoutineDay.day == day))
    db.commit()
    return routine_out(r)


@router.delete("/routines/{routine_id}", status_code=204)
def delete_routine(routine_id: int, db: Session = Depends(get_db)):
    r = db.get(Routine, routine_id)
    if not r:
        raise HTTPException(404, "Routine not found")
    for card, _ in _future_cards(db, r.id, local_today(db)):
        db.delete(card)
    db.execute(delete(RoutineDay).where(RoutineDay.routine_id == r.id))
    db.delete(r)  # cards of today and earlier keep existing (routine_id becomes NULL)
    db.commit()
