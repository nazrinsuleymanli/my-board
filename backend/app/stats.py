"""📊 Focus hours for Uğurlar dəftəri.

Idea (same as the ritual): feelings of "not enough" listen to evidence, so show real numbers
from her own data. Only what was done is shown, never what was missing.

`worked_by_day` is the single place that decides "how much did I work on day X":
- finished (or stopped-early) focus sessions, and
- Done cards with a length (e.g. a 30-min meeting), unless that card had focus sessions:
  then the real session minutes already count, so the length is not added again.
"""
from collections import Counter, defaultdict
from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query
from sqlalchemy import exists, func, select
from sqlalchemy.orm import Session

from .db import get_db
from .models import Board, BoardList, Card, DayFocus, FocusSession, Label

router = APIRouter(prefix="/api")

RECORD_MIN_GAP = 7  # "most since …" is only worth saying if the last bigger day was a week+ ago


def _focus_filter(first: date | None, last: date) -> list:
    """Finished (or stopped-early) focus sessions between first and last; breaks never count."""
    f = [FocusSession.kind == "focus", FocusSession.ended_at.is_not(None), FocusSession.day <= last]
    return f + [FocusSession.day >= first] if first else f


def _done_card_time(db: Session, first: date | None, last: date) -> list[tuple[date, int | None, int]]:
    """(day, label_id, seconds) for Done cards with a length and no focus sessions of their own."""
    had_focus = exists().where(FocusSession.card_id == Card.id, FocusSession.kind == "focus", FocusSession.ended_at.is_not(None))
    where = [Board.kind == "daily", Board.day <= last, BoardList.is_done.is_(True), Card.duration_minutes.is_not(None), ~had_focus]
    if first:
        where.append(Board.day >= first)
    rows = db.execute(
        select(Board.day, Card.label_id, Card.duration_minutes)
        .join(BoardList, Card.list_id == BoardList.id)
        .join(Board, BoardList.board_id == Board.id)
        .where(*where)
    )
    return [(d, label_id, minutes * 60) for d, label_id, minutes in rows]


def session_lengths(seconds: list[int]) -> list[dict]:
    """[3000, 3000, 1200] -> [{"minutes": 50, "count": 2}, {"minutes": 20, "count": 1}] (longest first)."""
    counts = Counter(round(s / 60) for s in seconds)
    return [{"minutes": m, "count": n} for m, n in sorted(counts.items(), reverse=True)]


def worked_by_day(db: Session, first: date | None, last: date) -> dict[date, dict]:
    """{day: {"seconds", "sessions", "cards", "lengths"}} for days with any worked time (first=None: from the beginning).
    "lengths" groups that day's focus sessions by length, e.g. 3 x 50 min, 2 x 20 min."""
    per_day: dict[date, list[int]] = defaultdict(list)
    for d, s in db.execute(select(FocusSession.day, FocusSession.actual_seconds).where(*_focus_filter(first, last))):
        per_day[d].append(int(s or 0))
    out: dict[date, dict] = {
        d: {"seconds": sum(secs), "sessions": len(secs), "cards": 0, "lengths": session_lengths(secs)}
        for d, secs in per_day.items()
    }
    for d, _, secs in _done_card_time(db, first, last):
        e = out.setdefault(d, {"seconds": 0, "sessions": 0, "cards": 0, "lengths": []})
        e["seconds"] += secs
        e["cards"] += 1
    return out


def fmt_az(seconds: int) -> str:
    """3 saat 20 dəq"""
    m = seconds // 60
    h, r = divmod(m, 60)
    return f"{h} saat {r} dəq" if h and r else f"{h} saat" if h else f"{m} dəq"


def by_label(db: Session, first: date, last: date) -> list[dict]:
    totals: dict[int | None, int] = {}
    for label_id, secs in db.execute(
        select(FocusSession.label_id, func.sum(FocusSession.actual_seconds))
        .where(*_focus_filter(first, last))
        .group_by(FocusSession.label_id)
    ):
        totals[label_id] = totals.get(label_id, 0) + int(secs or 0)
    for _, label_id, secs in _done_card_time(db, first, last):
        totals[label_id] = totals.get(label_id, 0) + secs
    out = []
    for label_id, secs in totals.items():
        l = db.get(Label, label_id) if label_id else None
        out.append({
            "label_id": l.id if l else None,
            "name": l.name if l else "Label-siz",
            "color": l.color if l else None,
            "seconds": int(secs or 0),
        })
    return sorted(out, key=lambda x: -x["seconds"])


def _record(per_day: dict[date, dict], day: date) -> dict | None:
    """For the latest focused day up to `day`: best ever, or "most since <date>"."""
    focused = sorted(d for d in per_day if d <= day)
    if not focused:
        return None
    last = focused[-1]
    secs = per_day[last]["seconds"]
    bigger = [d for d in focused[:-1] if per_day[d]["seconds"] >= secs]
    if not bigger:
        return {"day": last.isoformat(), "seconds": secs, "best_ever": len(focused) > 1, "since": None}
    since = bigger[-1]
    if (last - since).days < RECORD_MIN_GAP:
        return None
    return {"day": last.isoformat(), "seconds": secs, "best_ever": False, "since": since.isoformat()}


@router.get("/stats/focus")
def focus_stats(day: date, days: int = Query(7, ge=1, le=92), db: Session = Depends(get_db)):
    everything = worked_by_day(db, None, day)
    total = lambda first: sum(v["seconds"] for d, v in everything.items() if d >= first)  # noqa: E731

    first = day - timedelta(days=days - 1)
    goals = {f.day: f.goal_minutes for f in db.scalars(select(DayFocus).where(DayFocus.day >= first, DayFocus.day <= day))}
    series = []
    for i in range(days):
        d = first + timedelta(days=i)
        v = everything.get(d, {"seconds": 0, "sessions": 0, "cards": 0, "lengths": []})
        series.append({"day": d.isoformat(), **v, "goal_minutes": goals.get(d)})

    longest = db.scalar(
        select(FocusSession).where(*_focus_filter(None, day)).order_by(FocusSession.actual_seconds.desc(), FocusSession.id).limit(1)
    )
    best = max(everything.items(), key=lambda kv: (kv[1]["seconds"], kv[0]), default=None)
    return {
        "day": day.isoformat(),
        "totals": {
            "week": total(day - timedelta(days=day.weekday())),  # since Monday
            "month": total(day.replace(day=1)),
            "all_time": total(date.min),
        },
        "days": series,
        "labels": by_label(db, first, day),
        "wins": {
            "best_day": {"day": best[0].isoformat(), "seconds": best[1]["seconds"]} if best else None,
            "longest_session": (
                {"day": longest.day.isoformat(), "seconds": longest.actual_seconds, "card_title": longest.card_title}
                if longest else None
            ),
            "days_focused": len(everything),
            "sessions": sum(v["sessions"] for v in everything.values()),
            "first_day": min(everything).isoformat() if everything else None,
            "record": _record(everything, day),
        },
    }
