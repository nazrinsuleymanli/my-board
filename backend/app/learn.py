"""📚 Learn: flashcard decks made from Collection boards (#44).

A deck is any Collection board with "Use for flashcards" on, e.g. "English words" or "Technical terms".
A card's title is the front (the word), its description is the back (the meaning). Words are grouped by
the week they were added (Monday to Sunday, in the app's timezone), newest week first.
"""
from collections import defaultdict
from datetime import UTC, date, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from .boards import _tz, local_today
from .db import get_db
from .models import Board, Card

router = APIRouter(prefix="/api/learn")


def _is_deck(b: Board | None) -> bool:
    return bool(b and b.kind == "custom" and b.mode == "collection" and b.flashcards)


def _label(b: Board) -> dict | None:
    return {"id": b.label_ref.id, "name": b.label_ref.name, "color": b.label_ref.color} if b.label_ref else None


def _words(db: Session, b: Board) -> list[tuple[date, Card]]:
    """(day added, card) for every card on the board, newest first."""
    tz = _tz(db)
    cards = [c for l in b.lists for c in l.cards]
    out = [(c.created_at.replace(tzinfo=UTC).astimezone(tz).date(), c) for c in cards]
    return sorted(out, key=lambda x: (x[1].created_at, x[1].id), reverse=True)


def week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


@router.get("/decks")
def decks(db: Session = Depends(get_db)):
    this_week = week_start(local_today(db))
    out = []
    for b in db.scalars(select(Board).where(Board.kind == "custom", Board.mode == "collection").order_by(Board.created_at)):
        if not b.flashcards:
            continue
        words = _words(db, b)
        out.append({
            "id": b.id,
            "title": b.title,
            "label": _label(b),
            "total": len(words),
            "this_week": sum(1 for d, _ in words if d >= this_week),
        })
    return out


@router.get("/decks/{board_id}")
def deck(board_id: int, db: Session = Depends(get_db)):
    b = db.get(Board, board_id)
    if not _is_deck(b):
        raise HTTPException(404, "Not a flashcard deck")
    weeks: dict[date, list[dict]] = defaultdict(list)
    for d, c in _words(db, b):
        weeks[week_start(d)].append({"id": c.id, "front": c.title, "back": c.description, "added_on": d.isoformat()})
    return {
        "id": b.id,
        "title": b.title,
        "label": _label(b),
        "total": sum(len(v) for v in weeks.values()),
        "weeks": [{"week_start": w.isoformat(), "count": len(v), "cards": v} for w, v in sorted(weeks.items(), reverse=True)],
    }
