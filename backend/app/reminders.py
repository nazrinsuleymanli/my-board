"""⏰ Reminders before timed cards, e.g. "Interview with Company X in 10 min", with the meeting link.

Default: cards with a link or location get a reminder 10 min before their time (meetings).
Any timed card can have its own minutes, or 0 = off (see Card.remind_minutes).
"""
import asyncio
from datetime import date, datetime, timedelta
from urllib.parse import quote, urlparse
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import exists, select

from . import push
from .db import SessionLocal
from .models import Board, BoardList, Card, Event

DEFAULT_REMIND = 10
LATE_LIMIT = timedelta(minutes=5)  # server was down: still remind until 5 min after the start, never later
REMIND_CHOICES = (0, 5, 10, 15, 30, 60, 120)


def clean_link(link: str | None) -> str | None:
    """Only http(s) links: no javascript:, file:, etc."""
    link = (link or "").strip()
    if not link:
        return None
    u = urlparse(link)
    if u.scheme.lower() not in ("http", "https") or not u.netloc:
        raise HTTPException(422, "The link must start with http:// or https://")
    return link


def clean_remind(minutes: int | None) -> int | None:
    if minutes is not None and minutes not in REMIND_CHOICES:
        raise HTTPException(422, f"remind_minutes must be one of {REMIND_CHOICES}")
    return minutes


def effective_remind(c) -> int | None:
    """Minutes before the start, or None when off. Works for cards and routines."""
    if c.remind_minutes is not None:
        return c.remind_minutes or None
    return DEFAULT_REMIND if (c.link or c.location) else None


def maps_url(location: str) -> str:
    return "https://www.google.com/maps/search/?api=1&query=" + quote(location)


def service_name(link: str) -> str | None:
    host = urlparse(link).netloc.lower()
    for key, name in (("zoom.us", "Zoom"), ("teams.microsoft", "Teams"), ("teams.live", "Teams"), ("meet.google", "Meet"), ("webex", "Webex")):
        if key in host:
            return name
    return None


def payload(c, minutes: int, tag: str | None = None) -> dict:
    where = f"Join {service_name(c.link) or 'link'}" if c.link else f"📍 {c.location}" if c.location else ""
    return {
        "title": f"{c.title} in {minutes} min",
        "body": " · ".join(x for x in (c.time, where) if x),
        "url": c.link or (maps_url(c.location) if c.location else "/"),
        "tag": tag or f"remind-{c.id}",
        "ttl": 15 * 60,
    }


def tick(now_utc: datetime | None = None) -> list[int]:
    """Send reminders that are due. Returns card ids reminded (for tests)."""
    sent = []
    with SessionLocal() as db:
        tz = ZoneInfo(push.get_setting(db, "timezone"))
        now_utc = now_utc or datetime.now(ZoneInfo("UTC"))
        if now_utc.tzinfo is None:  # naive = UTC, like the rest of the app
            now_utc = now_utc.replace(tzinfo=ZoneInfo("UTC"))
        now = now_utc.astimezone(tz).replace(tzinfo=None)
        days = [now.date(), now.date() + timedelta(days=1)]  # a 00:10 meeting is reminded at 00:00
        rows = db.execute(
            select(Card, Board.day)
            .join(BoardList, Card.list_id == BoardList.id)
            .join(Board, BoardList.board_id == Board.id)
            .where(Board.kind == "daily", Board.day.in_(days), BoardList.is_done.is_(False), Card.time.is_not(None),
                   ~exists().where(Event.card_id == Card.id))  # a task linked to an event: the event reminds
        ).tuples()
        due = [(card, day, None) for card, day in rows]
        for e in db.scalars(select(Event).where(Event.day.in_(days), Event.time.is_not(None))):
            c = db.get(Card, e.card_id) if e.card_id else None
            if c and c.board_list.is_done:
                continue  # already done on the board: no need to remind
            due.append((e, e.day, f"event-{e.id}"))
        for card, day, tag in due:
            minutes = effective_remind(card)
            if not minutes:
                continue
            start = _start(day, card.time)
            key = f"{day.isoformat()}T{card.time}"
            if card.reminded_for == key or not (start - timedelta(minutes=minutes) <= now <= start + LATE_LIMIT):
                continue
            card.reminded_for = key  # mark first: never the same reminder twice
            db.commit()
            push.send_all(db, payload(card, minutes, tag))
            sent.append(card.id)
    return sent


def _start(day: date, hhmm: str) -> datetime:
    h, m = (int(x) for x in hhmm.split(":"))
    return datetime(day.year, day.month, day.day, h, m)


async def reminder_loop():
    while True:
        try:
            await asyncio.to_thread(tick)
        except Exception as e:  # never let the loop die
            print(f"[reminders] error: {e}")
        await asyncio.sleep(20)

