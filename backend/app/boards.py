"""Boards, lists, cards, attachments, daily boards (with carry-over of unfinished cards).

Custom boards have a type (`Board.mode`):
- normal: To Do / In Progress / Done, like before.
- checklist (e.g. Shopping): tick items off with a button, no Done column. A ticked item stays visible
  (struck through) for the rest of that day and is hidden from the next day on. Open items simply stay,
  so anything not bought today is still there tomorrow. Nothing ever closes by itself, and ticked items
  are not "done tasks" (stats only count daily boards' Done columns).
- collection (e.g. New words): cards never close; each shows the day it was added.
"""
import mimetypes
import os
import uuid
from datetime import UTC, date
from typing import Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, object_session

from .db import UPLOAD_DIR, get_db
from .labels import check_label_id, label_for_color
from .reminders import clean_link, clean_remind, effective_remind
from .routines import apply_routines
from .models import Attachment, Board, BoardList, Card, utcnow
from .push import get_setting
from .video import make_poster, normalize_video

router = APIRouter(prefix="/api")

MAX_UPLOAD_MB = int(os.environ.get("MAX_UPLOAD_MB", "200"))
DEFAULT_LISTS = [("To Do", False), ("In Progress", False), ("Done", True)]  # custom boards
DAILY_LISTS = [("To Do", False), ("Done", True)]  # day boards: a simple checklist, no "In Progress"
MODE_LISTS = {"normal": DEFAULT_LISTS, "checklist": [("Items", False)], "collection": [("Items", False)]}
Mode = Literal["normal", "checklist", "collection"]


def _tz(db: Session | None) -> ZoneInfo:
    return ZoneInfo(get_setting(db, "timezone")) if db else ZoneInfo("UTC")


def local_today(db: Session | None) -> date:
    return utcnow().replace(tzinfo=UTC).astimezone(_tz(db)).date()


def visible_cards(b: Board, lst: BoardList, today: date) -> list[Card]:
    """A checklist hides items ticked off before today; every other board shows every card."""
    if b.mode != "checklist":
        return list(lst.cards)
    return [c for c in lst.cards if not c.checked_on or c.checked_on >= today]


# ---------- serialization ----------

def attachment_out(a: Attachment) -> dict:
    return {
        "id": a.id,
        "filename": a.filename,
        "content_type": a.content_type,
        "size": a.size,
        "url": f"/api/attachments/{a.id}/file",
        "poster_url": f"/api/attachments/{a.id}/poster" if a.poster_name else None,
    }


def card_out(c: Card, tz: ZoneInfo | None = None) -> dict:
    tz = tz or _tz(object_session(c))
    return {
        "id": c.id,
        "list_id": c.list_id,
        "title": c.title,
        "description": c.description,
        "time": c.time,
        "duration_minutes": c.duration_minutes,
        "routine_id": c.routine_id,
        "link": c.link,
        "location": c.location,
        "remind_minutes": effective_remind(c),  # None = no reminder
        "label": c.label_ref.color if c.label_ref else None,  # color, kept for older clients
        "label_id": c.label_id,
        "label_name": c.label_ref.name if c.label_ref else None,
        "position": c.position,
        "carried_from": c.carried_from.isoformat() if c.carried_from else None,
        "checked_on": c.checked_on.isoformat() if c.checked_on else None,
        "added_on": c.created_at.replace(tzinfo=UTC).astimezone(tz).date().isoformat() if c.created_at else None,
        "attachments": [attachment_out(a) for a in c.attachments],
    }


def board_out(b: Board) -> dict:
    db = object_session(b)
    tz, today = _tz(db), local_today(db)
    shown = {l.id: visible_cards(b, l, today) for l in b.lists}
    return {
        "id": b.id,
        "title": b.title,
        "kind": b.kind,
        "mode": b.mode or "normal",
        "flashcards": bool(b.flashcards),
        "label_id": b.label_id,
        "day": b.day.isoformat() if b.day else None,
        "hidden_checked": sum(len(l.cards) - len(shown[l.id]) for l in b.lists),  # ticked off on earlier days
        "lists": [
            {
                "id": l.id,
                "title": l.title,
                "position": l.position,
                "is_done": l.is_done,
                "cards": [card_out(c, tz) for c in shown[l.id]],
            }
            for l in b.lists
        ],
    }


# ---------- helpers ----------

def _get(db: Session, model, id_: int):
    obj = db.get(model, id_)
    if not obj:
        raise HTTPException(404, f"{model.__name__} {id_} not found")
    return obj


def _new_board(db: Session, title: str, kind: str, day: date | None = None, mode: str = "normal") -> Board:
    b = Board(title=title, kind=kind, day=day, mode=mode)
    for i, (t, done) in enumerate(DAILY_LISTS if kind == "daily" else MODE_LISTS[mode]):
        b.lists.append(BoardList(title=t, position=i, is_done=done))
    db.add(b)
    db.flush()
    return b


def carry_over(db: Session, target: Board) -> int:
    """Move unfinished cards from earlier daily boards into `target`. Returns count moved."""
    rows = db.execute(
        select(Card, BoardList, Board)
        .join(BoardList, Card.list_id == BoardList.id)
        .join(Board, BoardList.board_id == Board.id)
        .where(Board.kind == "daily", Board.day < target.day, BoardList.is_done.is_(False),
               Card.routine_id.is_(None))  # routine cards belong to their own day: never carried
        .order_by(Board.day, BoardList.position, Card.position)
    ).all()
    by_title = {l.title.lower(): l for l in target.lists if not l.is_done}
    first = next((l for l in target.lists if not l.is_done), target.lists[0])
    for card, lst, board in rows:
        dest = by_title.get(lst.title.lower(), first)
        card.carried_from = card.carried_from or board.day
        card.list_id = dest.id
        card.position = len(dest.cards)
        dest.cards.append(card)
    target.carry_done = True
    return len(rows)


def get_or_create_daily(db: Session, day: date, is_today: bool) -> Board:
    b = db.scalar(select(Board).where(Board.day == day))
    if not b:
        try:
            b = _new_board(db, day.strftime("%A, %d %B"), "daily", day)
        except IntegrityError:
            # another request (e.g. the phone) created this day's board at the same moment: use that one
            db.rollback()
            b = db.scalar(select(Board).where(Board.day == day))
    if is_today:  # every open of today's board pulls in anything left unfinished on earlier days
        carry_over(db, b)
    apply_routines(db, b)
    db.commit()
    db.refresh(b)
    return b


# ---------- schemas ----------

class TitleIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)


class BoardIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    mode: Mode = "normal"


class BoardPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    mode: Mode | None = None
    flashcards: bool | None = None  # collection boards only: show it on the Learn page
    label_id: int | None = None  # the board's own label, e.g. Learning or Research


class CheckIn(BaseModel):
    checked: bool


class ListPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=200)
    is_done: bool | None = None


class CardIn(BaseModel):
    title: str = Field(min_length=1, max_length=500)
    description: str = ""
    time: str | None = Field(None, pattern=r"^\d{2}:\d{2}$")
    duration_minutes: int | None = Field(None, ge=1, le=24 * 60)
    link: str | None = Field(None, max_length=1000)
    location: str | None = Field(None, max_length=300)
    remind_minutes: int | None = None  # 0 = off; omitted = default
    label_id: int | None = None
    label: str | None = None  # legacy: a color key; mapped to a label


class CardPatch(BaseModel):
    title: str | None = Field(None, min_length=1, max_length=500)
    description: str | None = None
    time: str | None = Field(None, pattern=r"^(\d{2}:\d{2})?$")
    duration_minutes: int | None = Field(None, ge=0, le=24 * 60)  # 0 clears
    link: str | None = Field(None, max_length=1000)  # "" clears
    location: str | None = Field(None, max_length=300)  # "" clears
    remind_minutes: int | None = None  # 0 = off
    label_id: int | None = None
    label: str | None = None  # legacy: a color key; mapped to a label


class LayoutList(BaseModel):
    id: int
    card_ids: list[int]


class LayoutIn(BaseModel):
    lists: list[LayoutList]


class MoveToDayIn(BaseModel):
    day: date


# ---------- routes: boards ----------

@router.get("/days/{day}/board")
def daily_board(day: date, is_today: bool = False, db: Session = Depends(get_db)):
    return board_out(get_or_create_daily(db, day, is_today))


@router.get("/boards")
def list_boards(db: Session = Depends(get_db)):
    boards = db.scalars(select(Board).where(Board.kind == "custom").order_by(Board.created_at)).all()
    today = local_today(db)
    return [
        {"id": b.id, "title": b.title, "mode": b.mode or "normal", "flashcards": bool(b.flashcards), "label_id": b.label_id,
         "card_count": sum(len(visible_cards(b, l, today)) for l in b.lists)}
        for b in boards
    ]


@router.post("/boards", status_code=201)
def create_board(body: BoardIn, db: Session = Depends(get_db)):
    b = _new_board(db, body.title.strip(), "custom", mode=body.mode)
    db.commit()
    db.refresh(b)
    return board_out(b)


@router.get("/checklists/today")
def checklists_today(db: Session = Depends(get_db)):
    """Today page (#54): every checklist board with what is still open, plus what was ticked off today.
    Not tasks: they stay on their own board and never touch a day board's To Do / Done or the stats."""
    today, tz = local_today(db), _tz(db)
    out = []
    for b in db.scalars(select(Board).where(Board.kind == "custom", Board.mode == "checklist").order_by(Board.created_at)):
        cards = [c for l in b.lists for c in visible_cards(b, l, today)]
        if cards:
            out.append({
                "id": b.id,
                "title": b.title,
                "open": sum(1 for c in cards if not c.checked_on),
                "cards": [card_out(c, tz) for c in cards],
            })
    return out


@router.get("/boards/{board_id}")
def get_board(board_id: int, db: Session = Depends(get_db)):
    return board_out(_get(db, Board, board_id))


@router.patch("/boards/{board_id}")
def patch_board(board_id: int, body: BoardPatch, db: Session = Depends(get_db)):
    """Rename, or change the type (e.g. turn an existing Shopping board into a checklist)."""
    b = _get(db, Board, board_id)
    if body.title is not None:
        b.title = body.title.strip()
    if body.mode is not None and body.mode != b.mode:
        if b.kind == "daily":
            raise HTTPException(400, "Day boards have no type")
        b.mode = body.mode
    if body.flashcards is not None:
        if body.flashcards and b.mode != "collection":
            raise HTTPException(400, "Only Collection boards can be flashcard decks")
        b.flashcards = body.flashcards
    if "label_id" in body.model_fields_set:
        b.label_id = check_label_id(db, body.label_id) if body.label_id is not None else None
    db.commit()
    return board_out(b)


@router.delete("/boards/{board_id}", status_code=204)
def delete_board(board_id: int, db: Session = Depends(get_db)):
    b = _get(db, Board, board_id)
    if b.kind == "daily":
        raise HTTPException(400, "Daily boards can't be deleted")
    _delete_files_for_board(b)
    db.delete(b)
    db.commit()


@router.put("/boards/{board_id}/layout")
def set_layout(board_id: int, body: LayoutIn, db: Session = Depends(get_db)):
    """Atomic re-order after a drag & drop: full list order + card order per list."""
    b = _get(db, Board, board_id)
    lists = {l.id: l for l in b.lists}
    today = local_today(db)
    cards = {c.id: c for l in b.lists for c in visible_cards(b, l, today)}
    sent_lists = [x.id for x in body.lists]
    sent_cards = [cid for x in body.lists for cid in x.card_ids]
    if sorted(sent_lists) != sorted(lists) or sorted(sent_cards) != sorted(cards):
        raise HTTPException(409, "Layout out of date — reload the board")
    for li, item in enumerate(body.lists):
        lists[item.id].position = li
        for ci, cid in enumerate(item.card_ids):
            cards[cid].list_id = item.id
            cards[cid].position = ci
    db.commit()
    db.expire_all()
    return board_out(db.get(Board, board_id))


# ---------- routes: lists ----------

@router.post("/boards/{board_id}/lists", status_code=201)
def add_list(board_id: int, body: TitleIn, db: Session = Depends(get_db)):
    b = _get(db, Board, board_id)
    l = BoardList(title=body.title.strip(), position=len(b.lists))
    b.lists.append(l)
    db.commit()
    return {"id": l.id, "title": l.title, "position": l.position, "is_done": l.is_done, "cards": []}


@router.patch("/lists/{list_id}")
def patch_list(list_id: int, body: ListPatch, db: Session = Depends(get_db)):
    l = _get(db, BoardList, list_id)
    if body.title is not None:
        l.title = body.title.strip()
    if body.is_done is not None:
        l.is_done = body.is_done
    db.commit()
    return {"id": l.id, "title": l.title, "position": l.position, "is_done": l.is_done}


@router.delete("/lists/{list_id}", status_code=204)
def delete_list(list_id: int, db: Session = Depends(get_db)):
    l = _get(db, BoardList, list_id)
    for c in l.cards:
        _delete_files_for_card(c)
    board = l.board
    db.delete(l)
    db.flush()
    for i, other in enumerate(sorted((x for x in board.lists if x.id != list_id), key=lambda x: x.position)):
        other.position = i
    db.commit()


# ---------- routes: cards ----------

def _create_card(db: Session, l: BoardList, body: "CardIn") -> dict:
    label_id = check_label_id(db, body.label_id) if body.label_id is not None else label_for_color(db, body.label)
    c = Card(title=body.title.strip(), description=body.description, time=body.time or None,
             duration_minutes=body.duration_minutes, label_id=label_id, position=len(l.cards),
             link=clean_link(body.link), location=(body.location or "").strip() or None,
             remind_minutes=clean_remind(body.remind_minutes))
    l.cards.append(c)
    db.commit()
    db.refresh(c)
    return card_out(c)


@router.post("/lists/{list_id}/cards", status_code=201)
def add_card(list_id: int, body: CardIn, db: Session = Depends(get_db)):
    return _create_card(db, _get(db, BoardList, list_id), body)


@router.post("/days/{day}/cards", status_code=201)
def add_day_card(day: date, body: CardIn, db: Session = Depends(get_db)):
    """Planner: add a card to any day's To Do (creates that day's board if needed)."""
    b = get_or_create_daily(db, day, False)
    return _create_card(db, next((l for l in b.lists if not l.is_done), b.lists[0]), body)


@router.patch("/cards/{card_id}")
def patch_card(card_id: int, body: CardPatch, db: Session = Depends(get_db)):
    c = _get(db, Card, card_id)
    data = body.model_dump(exclude_unset=True)
    if "label_id" in data:
        data["label_id"] = check_label_id(db, data["label_id"])
    elif "label" in data:
        data["label_id"] = label_for_color(db, data["label"])
    data.pop("label", None)
    for k, v in data.items():
        if k == "title":
            v = v.strip()
        if k in ("time", "duration_minutes"):
            v = v or None
        if k == "link":
            v = clean_link(v)
        if k == "location":
            v = (v or "").strip() or None
        if k == "remind_minutes":
            v = clean_remind(v)
        setattr(c, k, v)
    db.commit()
    db.refresh(c)
    return card_out(c)


@router.post("/cards/{card_id}/check")
def check_card(card_id: int, body: CheckIn, db: Session = Depends(get_db)):
    """Checklist boards: tick an item off (struck through today, hidden from tomorrow) or untick it."""
    c = _get(db, Card, card_id)
    if c.board_list.board.mode != "checklist":
        raise HTTPException(400, "Only checklist boards have ticks")
    c.checked_on = local_today(db) if body.checked else None
    db.commit()
    db.refresh(c)
    return card_out(c)


@router.delete("/cards/{card_id}", status_code=204)
def delete_card(card_id: int, db: Session = Depends(get_db)):
    c = _get(db, Card, card_id)
    _delete_files_for_card(c)
    l = c.board_list
    db.delete(c)
    db.flush()
    for i, other in enumerate(x for x in l.cards if x.id != card_id):
        other.position = i
    db.commit()


@router.post("/cards/{card_id}/move-to-day")
def move_card_to_day(card_id: int, body: MoveToDayIn, db: Session = Depends(get_db)):
    """e.g. 'move to tomorrow' — goes to the same-named column of that day's board."""
    _get(db, Card, card_id)  # 404 before creating anything
    target_board = get_or_create_daily(db, body.day, False)
    c = db.get(Card, card_id)  # re-load: creating the board may have committed or rolled back
    src = c.board_list
    dest = next((l for l in target_board.lists if l.title.lower() == src.title.lower()), target_board.lists[0])
    for i, other in enumerate(x for x in src.cards if x.id != c.id):
        other.position = i
    c.position = len(dest.cards)
    c.routine_id = None  # moved by hand: now an ordinary card of that day
    c.board_list = dest  # re-parent (not remove(), which would delete the orphan)
    db.commit()
    db.refresh(c)
    return card_out(c)


# ---------- routes: attachments ----------

@router.post("/cards/{card_id}/attachments", status_code=201)
async def upload_attachments(card_id: int, files: list[UploadFile] = File(...), db: Session = Depends(get_db)):
    c = _get(db, Card, card_id)
    out = []
    for f in files:
        stored = uuid.uuid4().hex + os.path.splitext(f.filename or "")[1][:10]
        path = UPLOAD_DIR / stored
        size = 0
        with open(path, "wb") as fh:
            while chunk := await f.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_MB * 1024 * 1024:
                    fh.close()
                    path.unlink(missing_ok=True)
                    raise HTTPException(413, f"{f.filename} is larger than {MAX_UPLOAD_MB} MB")
                fh.write(chunk)
        name = f.filename or stored
        ctype = f.content_type or mimetypes.guess_type(name)[0] or "application/octet-stream"
        poster = None
        if ctype.startswith("video/") or path.suffix.lower() in {".mov", ".m4v", ".hevc"}:
            path = await run_in_threadpool(normalize_video, path)
            if path.suffix.lower() == ".mp4":
                ctype = "video/mp4"
                name = os.path.splitext(name)[0] + ".mp4"
                stored = path.name
                size = path.stat().st_size
            p = await run_in_threadpool(make_poster, path)
            poster = p.name if p else None
        a = Attachment(filename=name, stored_name=stored, content_type=ctype, size=size, poster_name=poster)
        c.attachments.append(a)
        db.flush()
        out.append(a)
    db.commit()
    return [attachment_out(a) for a in out]


@router.get("/attachments/{att_id}/file")
def get_attachment(att_id: int, download: bool = False, db: Session = Depends(get_db)):
    a = _get(db, Attachment, att_id)
    path = UPLOAD_DIR / a.stored_name
    if not path.exists():
        raise HTTPException(404, "File missing on disk")
    # The content type comes from the uploader. An uploaded .html/.svg shown inline would run its
    # scripts inside the app, so only harmless types open in the browser; everything else downloads.
    inline = not download and _safe_inline(a.content_type)
    return FileResponse(path, media_type=a.content_type, filename=a.filename,
                        content_disposition_type="inline" if inline else "attachment",
                        headers=_attachment_headers(a.content_type))


SAFE_INLINE_PREFIXES = ("image/", "video/", "audio/")
SAFE_INLINE_TYPES = {"application/pdf", "text/plain"}


def _attachment_headers(content_type: str | None) -> dict[str, str]:
    # nosniff: the browser must trust our content type, not guess "this looks like HTML".
    headers = {"X-Content-Type-Options": "nosniff"}
    # CSP sandbox: even if something renders, it can't run scripts or call the app's API.
    # Not for PDFs: Chrome refuses to show a PDF in a sandboxed page (its viewer is isolated anyway).
    if (content_type or "").split(";")[0].strip().lower() != "application/pdf":
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
    return headers


def _safe_inline(content_type: str | None) -> bool:
    t = (content_type or "").split(";")[0].strip().lower()
    if "svg" in t or "xml" in t:  # SVG is an image but can carry scripts
        return False
    return t in SAFE_INLINE_TYPES or t.startswith(SAFE_INLINE_PREFIXES)


@router.get("/attachments/{att_id}/poster")
def get_poster(att_id: int, db: Session = Depends(get_db)):
    a = _get(db, Attachment, att_id)
    if not a.poster_name or not (UPLOAD_DIR / a.poster_name).exists():
        raise HTTPException(404, "No poster")
    return FileResponse(UPLOAD_DIR / a.poster_name, media_type="image/jpeg")


@router.delete("/attachments/{att_id}", status_code=204)
def delete_attachment(att_id: int, db: Session = Depends(get_db)):
    a = _get(db, Attachment, att_id)
    _delete_attachment_files(a)
    db.delete(a)
    db.commit()


def _delete_attachment_files(a: Attachment):
    (UPLOAD_DIR / a.stored_name).unlink(missing_ok=True)
    if a.poster_name:
        (UPLOAD_DIR / a.poster_name).unlink(missing_ok=True)


def _delete_files_for_card(c: Card):
    for a in c.attachments:
        _delete_attachment_files(a)


def _delete_files_for_board(b: Board):
    for l in b.lists:
        for c in l.cards:
            _delete_files_for_card(c)
