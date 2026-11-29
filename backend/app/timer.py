"""🍅 Focus timer (Pomodoro style).

The timer lives on the server, not in the browser: one row per session with its start time,
planned length and paused time. Any device can ask "what is running now?" and draw the same
countdown, and closing a tab never loses a session.

Times are stored as naive UTC. `day` is the local day the session started (for daily totals).
"""
import asyncio
import json
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import push
from .db import SessionLocal, get_db
from .models import AppSetting, Card, FocusSession, Label
from .push import get_setting

router = APIRouter(prefix="/api")

SETTINGS_KEY = "focus_settings"
DEFAULT_SETTINGS = {
    "focus_minutes": 50,
    "short_break_minutes": 10,
    "long_break_minutes": 20,
    "long_break_every": 4,  # a long break after every N finished focus sessions in a day
    "sounds": True,
    "notifications": True,
}
MIN_SAVED_SECONDS = 60  # a session stopped in the first minute was a mis-tap: forget it
NOTIFY_WINDOW = timedelta(minutes=10)  # server was down longer than this: don't send a stale "done"


def utcnow() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


def local_day(db: Session, at: datetime) -> date:
    return at.replace(tzinfo=UTC).astimezone(ZoneInfo(get_setting(db, "timezone"))).date()


def iso(dt: datetime | None) -> str | None:
    return dt.isoformat() + "Z" if dt else None


# ---------- settings ----------

def load_settings(db: Session) -> dict:
    s = db.get(AppSetting, SETTINGS_KEY)
    return {**DEFAULT_SETTINGS, **(json.loads(s.value) if s else {})}


class SettingsIn(BaseModel):
    focus_minutes: int | None = Field(None, ge=1, le=240)
    short_break_minutes: int | None = Field(None, ge=1, le=120)
    long_break_minutes: int | None = Field(None, ge=1, le=120)
    long_break_every: int | None = Field(None, ge=1, le=12)
    sounds: bool | None = None
    notifications: bool | None = None


# ---------- session math ----------

def elapsed_seconds(s: FocusSession, now: datetime) -> int:
    until = s.paused_at or s.ended_at or now
    return max(0, int((until - s.started_at).total_seconds()) - s.paused_seconds)


def remaining_seconds(s: FocusSession, now: datetime) -> int:
    return max(0, s.planned_seconds - elapsed_seconds(s, now))


def finish_due(db: Session, now: datetime | None = None) -> list[FocusSession]:
    """Close sessions whose time is up (not paused). Returns the ones just finished."""
    now = now or utcnow()
    done = []
    for s in db.scalars(select(FocusSession).where(FocusSession.ended_at.is_(None), FocusSession.paused_at.is_(None))):
        if remaining_seconds(s, now) == 0:
            s.ended_at = s.started_at + timedelta(seconds=s.planned_seconds + s.paused_seconds)
            s.actual_seconds = s.planned_seconds
            s.completed = True
            done.append(s)
    if done:
        db.commit()
    return done


def active_session(db: Session) -> FocusSession | None:
    finish_due(db)
    return db.scalar(select(FocusSession).where(FocusSession.ended_at.is_(None)).order_by(FocusSession.id.desc()))


def session_out(s: FocusSession, now: datetime) -> dict:
    left = remaining_seconds(s, now)
    return {
        "id": s.id,
        "kind": s.kind,
        "card_id": s.card_id,
        "card_title": s.card_title,
        "label_id": s.label_id,
        "planned_seconds": s.planned_seconds,
        "started_at": iso(s.started_at),
        "paused": s.paused_at is not None,
        "remaining_seconds": left,
        "ends_at": iso(now + timedelta(seconds=left)) if s.ended_at is None and s.paused_at is None else None,
        "ended_at": iso(s.ended_at),
        "completed": s.completed,
        "actual_seconds": s.actual_seconds,
    }


def day_total(db: Session, day: date) -> dict:
    """Focus time saved for a day (finished + stopped-early sessions, breaks not counted)."""
    secs, n = db.execute(
        select(func.coalesce(func.sum(FocusSession.actual_seconds), 0), func.count(FocusSession.id)).where(
            FocusSession.day == day, FocusSession.kind == "focus", FocusSession.ended_at.is_not(None)
        )
    ).one()
    return {"day": day.isoformat(), "focus_seconds": int(secs), "sessions": int(n)}


def _stop(s: FocusSession, now: datetime, db: Session) -> FocusSession | None:
    s.actual_seconds = elapsed_seconds(s, now)
    s.ended_at = now
    s.paused_at = None
    s.notified = True  # stopped by hand: no "session done" message
    if s.actual_seconds < MIN_SAVED_SECONDS:
        db.delete(s)
        return None
    return s


def _default_minutes(db: Session, kind: str, settings: dict) -> int:
    if kind == "focus":
        return settings["focus_minutes"]
    finished_today = db.scalar(
        select(func.count(FocusSession.id)).where(
            FocusSession.day == local_day(db, utcnow()), FocusSession.kind == "focus", FocusSession.completed.is_(True)
        )
    )
    long_due = finished_today and finished_today % settings["long_break_every"] == 0
    return settings["long_break_minutes"] if long_due else settings["short_break_minutes"]


# ---------- routes ----------

def timer_state(db: Session) -> dict:
    now = utcnow()
    s = active_session(db)
    return {
        "active": session_out(s, now) if s else None,
        "settings": load_settings(db),
        "today": day_total(db, local_day(db, now)),
        "server_now": iso(now),  # lets each device correct its own clock
    }


class StartIn(BaseModel):
    kind: str = "focus"  # "focus" | "break"
    card_id: int | None = None
    minutes: int | None = Field(None, ge=1, le=240)  # one-off length; default comes from settings


@router.get("/timer")
def get_timer(db: Session = Depends(get_db)):
    return timer_state(db)


@router.post("/timer/start")
def start(body: StartIn, db: Session = Depends(get_db)):
    if body.kind not in {"focus", "break"}:
        raise HTTPException(422, "kind must be focus or break")
    card = db.get(Card, body.card_id) if body.card_id else None
    if body.card_id and not card:
        raise HTTPException(404, "Card not found")
    now = utcnow()
    current = active_session(db)
    if current:  # starting something new ends what was running (its real time is kept)
        _stop(current, now, db)
    minutes = body.minutes or _default_minutes(db, body.kind, load_settings(db))
    db.add(FocusSession(
        kind=body.kind,
        card_id=card.id if card else None,
        card_title=card.title if card else "",
        label_id=card.label_id if card else None,
        planned_seconds=minutes * 60,
        started_at=now,
        day=local_day(db, now),
    ))
    db.commit()
    return timer_state(db)


def _require_active(db: Session) -> FocusSession:
    s = active_session(db)
    if not s:
        raise HTTPException(409, "No session is running")
    return s


@router.post("/timer/pause")
def pause(db: Session = Depends(get_db)):
    s = _require_active(db)
    if s.paused_at is None:
        s.paused_at = utcnow()
        db.commit()
    return timer_state(db)


@router.post("/timer/resume")
def resume(db: Session = Depends(get_db)):
    s = _require_active(db)
    if s.paused_at is not None:
        s.paused_seconds += int((utcnow() - s.paused_at).total_seconds())
        s.paused_at = None
        db.commit()
    return timer_state(db)


@router.post("/timer/stop")
def stop(db: Session = Depends(get_db)):
    _stop(_require_active(db), utcnow(), db)
    db.commit()
    return timer_state(db)


@router.get("/timer/settings")
def get_settings(db: Session = Depends(get_db)):
    return load_settings(db)


@router.put("/timer/settings")
def put_settings(body: SettingsIn, db: Session = Depends(get_db)):
    merged = {**load_settings(db), **body.model_dump(exclude_none=True)}
    s = db.get(AppSetting, SETTINGS_KEY) or AppSetting(key=SETTINGS_KEY, value="")
    s.value = json.dumps(merged)
    db.add(s)
    db.commit()
    return merged


# ---------- end of session: notification ----------

def _fmt(seconds: int) -> str:
    m = round(seconds / 60)
    h, r = divmod(m, 60)
    return f"{h}h {r}m" if h and r else f"{h}h" if h else f"{m} min"


def end_payload(db: Session, s: FocusSession) -> dict:
    if s.kind == "break":
        return {"title": "Break is over ☕", "body": "Ready for the next session?", "url": "/", "tag": "timer", "ttl": 600}
    label = db.get(Label, s.label_id) if s.label_id else None
    what = f" of {label.name}" if label else ""
    settings = load_settings(db)
    nxt = _default_minutes(db, "break", settings)
    today = day_total(db, s.day)
    body = (f"{s.card_title} · " if s.card_title else "") + f"time for a {nxt} min break. Today: {_fmt(today['focus_seconds'])}"
    return {"title": f"{_fmt(s.planned_seconds)}{what} done ✓", "body": body, "url": "/", "tag": "timer", "ttl": 600}


def tick(now: datetime | None = None) -> list[int]:
    """Finish due sessions and send one notification per finished session. Returns notified ids (for tests)."""
    now = now or utcnow()
    sent = []
    with SessionLocal() as db:
        finish_due(db, now)
        pending = db.scalars(select(FocusSession).where(FocusSession.completed.is_(True), FocusSession.notified.is_(False))).all()
        enabled = load_settings(db)["notifications"]
        for s in pending:
            s.notified = True
            db.commit()  # mark first: a crash must never cause the same message twice
            if enabled and now - s.ended_at <= NOTIFY_WINDOW:
                push.send_all(db, end_payload(db, s))
                sent.append(s.id)
    return sent


async def timer_loop():
    while True:
        try:
            await asyncio.to_thread(tick)
        except Exception as e:  # never let the loop die
            print(f"[timer] error: {e}")
        await asyncio.sleep(5)
