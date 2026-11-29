"""🗓 Planner: what is on each day, for the month (and later the week) view.

Items are the day's cards (any column), plus routine events that are planned but not stamped yet
(future days, or today before its board was opened). Planned routine items are computed from the
routine rule, so looking ahead never creates boards early.
"""
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .labels import ensure_labels
from .models import Board, BoardList, Card, Label, Routine, RoutineDay
from .reminders import effective_remind
from . import routines as routine_rules

router = APIRouter(prefix="/api")

MAX_DAYS = 62


def _sort_key(item: dict):
    # timed first in time order; then anytime items in board order
    return (item["time"] is None, item["time"] or "", item["order"])


def planner_items(db: Session, first: date, last: date) -> dict[str, list[dict]]:
    ensure_labels(db)
    labels = {l.id: l for l in db.scalars(select(Label))}

    def label_fields(label_id):
        l = labels.get(label_id)
        return {"label_id": l.id if l else None, "label_name": l.name if l else None, "color": l.color if l else None}

    days: dict[str, list[dict]] = {}
    rows = db.execute(
        select(Card, BoardList.is_done, BoardList.position, Board.day)
        .join(BoardList, Card.list_id == BoardList.id)
        .join(Board, BoardList.board_id == Board.id)
        .where(Board.kind == "daily", Board.day >= first, Board.day <= last)
    ).tuples()
    for c, is_done, list_pos, day in rows:
        days.setdefault(day.isoformat(), []).append({
            "type": "card",
            "id": c.id,
            "routine_id": c.routine_id,
            "title": c.title,
            "time": c.time,
            "duration_minutes": c.duration_minutes,
            **label_fields(c.label_id),
            "done": is_done,
            "link": c.link,
            "location": c.location,
            "remind_minutes": effective_remind(c),
            "order": list_pos * 10_000 + c.position,
        })

    today = routine_rules.local_today(db)
    stamped = {(rd.routine_id, rd.day) for rd in db.scalars(select(RoutineDay).where(RoutineDay.day >= first, RoutineDay.day <= last))}
    routines = list(db.scalars(select(Routine)))
    d = max(first, today)
    while d <= last:
        for r in routines:
            if (r.id, d) not in stamped and routine_rules.matches(r, d):
                days.setdefault(d.isoformat(), []).append({
                    "type": "routine",  # planned: becomes a real card when that day's board opens
                    "id": None,
                    "routine_id": r.id,
                    "title": r.title,
                    "time": r.time,
                    "duration_minutes": r.duration_minutes,
                    **label_fields(r.label_id),
                    "done": False,
                    "link": r.link,
                    "location": r.location,
                    "remind_minutes": effective_remind(r),
                    "order": -1,
                })
        d += timedelta(days=1)

    for items in days.values():
        items.sort(key=_sort_key)
        for it in items:
            del it["order"]
    return days


@router.get("/planner")
def planner(first: date, last: date, db: Session = Depends(get_db)):
    if last < first or (last - first).days >= MAX_DAYS:
        raise HTTPException(422, f"first..last must be 1–{MAX_DAYS} days")
    return {"first": first.isoformat(), "last": last.isoformat(), "days": planner_items(db, first, last)}
