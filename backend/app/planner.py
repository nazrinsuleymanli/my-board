"""🗓 Calendar items for the Month and Week views (#39).

The calendar is the agenda, not a copy of the board:
- calendar events (events.py), each maybe linked to a board task, and
- routines on every matching day (from their start), computed from the rule, so looking ahead
  never creates boards. If a routine's task was stamped on a board, its Done state shows as ✓.
Board cards that were not created from an event or routine never appear here.
"""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import routines as routine_rules
from .db import get_db
from .events import event_out, events_between
from .labels import ensure_labels
from .models import Board, BoardList, Card, Label, Routine
from .reminders import effective_remind

router = APIRouter(prefix="/api")

MAX_DAYS = 62


def calendar_items(db: Session, first: date, last: date) -> dict[str, list[dict]]:
    ensure_labels(db)
    labels = {l.id: l for l in db.scalars(select(Label))}
    days: dict[str, list[dict]] = {}

    for e in events_between(db, first, last):
        days.setdefault(e.day.isoformat(), []).append({"type": "event", "routine_id": None, **event_out(db, e)})

    # routine tasks already stamped on boards in this range: (routine_id, day) -> (card_id, done)
    stamped = {
        (rid, d): (cid, done)
        for rid, d, cid, done in db.execute(
            select(Card.routine_id, Board.day, Card.id, BoardList.is_done)
            .join(BoardList, Card.list_id == BoardList.id)
            .join(Board, BoardList.board_id == Board.id)
            .where(Card.routine_id.is_not(None), Board.day >= first, Board.day <= last)
        )
    }
    for r in db.scalars(select(Routine)):
        l = labels.get(r.label_id)
        d = max(first, r.start_date)
        while d <= last:
            if routine_rules.matches(r, d):
                cid, done = stamped.get((r.id, d), (None, False))
                days.setdefault(d.isoformat(), []).append({
                    "type": "routine",
                    "id": None,
                    "routine_id": r.id,
                    "day": d.isoformat(),
                    "title": r.title,
                    "time": r.time,
                    "duration_minutes": r.duration_minutes,
                    "label_id": r.label_id,
                    "label_name": l.name if l else None,
                    "color": l.color if l else None,
                    "link": r.link,
                    "location": r.location,
                    "remind_minutes": effective_remind(r),
                    "remind_minutes_raw": r.remind_minutes,
                    "card_id": cid,
                    "on_board": r.add_to_board,
                    "done": done,
                })
            d += timedelta(days=1)

    for items in days.values():
        items.sort(key=lambda it: (it["time"] is None, it["time"] or "", it["type"] != "routine", it["id"] or 0))
    return days


@router.get("/planner")
def planner(first: date, last: date, db: Session = Depends(get_db)):
    if last < first or (last - first).days >= MAX_DAYS:
        raise HTTPException(422, f"first..last must be 1–{MAX_DAYS} days")
    return {"first": first.isoformat(), "last": last.isoformat(), "days": calendar_items(db, first, last)}
