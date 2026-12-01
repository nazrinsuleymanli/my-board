export type Attachment = {
  id: number;
  filename: string;
  content_type: string;
  size: number;
  url: string;
  poster_url: string | null;
};
export type Card = {
  id: number;
  list_id: number;
  title: string;
  description: string;
  time: string | null;
  duration_minutes: number | null;
  routine_id: number | null;
  link: string | null;
  location: string | null;
  remind_minutes: number | null; // minutes before `time`; null = no reminder
  label: string | null; // color of the label
  label_id: number | null;
  label_name: string | null;
  position: number;
  carried_from: string | null;
  checked_on: string | null; // checklist boards: the day it was ticked off
  added_on: string | null; // local day it was created
  attachments: Attachment[];
};
export type List = { id: number; title: string; position: number; is_done: boolean; cards: Card[] };
/** normal: columns + Done · checklist: tick items off, open ones stay day after day · collection: never closes */
export type BoardMode = "normal" | "checklist" | "collection";
export type Board = {
  id: number;
  title: string;
  kind: "daily" | "custom";
  mode: BoardMode;
  flashcards: boolean; // collection boards: a deck on the Learn page
  label_id: number | null;
  day: string | null;
  hidden_checked: number; // checklist items ticked off on earlier days (not shown)
  lists: List[];
};
/** a checklist board as shown on the Today page: open items + the ones ticked off today */
export type TodayChecklist = { id: number; title: string; open: number; cards: Card[] };
export type BoardSummary = {
  id: number;
  title: string;
  mode: BoardMode;
  flashcards: boolean;
  label_id: number | null;
  card_count: number;
};
export type DeckLabel = { id: number; name: string; color: string };
export type DeckSummary = { id: number; title: string; label: DeckLabel | null; total: number; this_week: number };
export type DeckCard = { id: number; front: string; back: string; added_on: string };
export type Deck = {
  id: number;
  title: string;
  label: DeckLabel | null;
  total: number;
  weeks: { week_start: string; count: number; cards: DeckCard[] }[];
};
export type Mood = "motivated" | "hardday" | "cozy" | "dreamy";
export type DayState = { day: string; mood: Mood | null; mood_asked: boolean; video_shown: boolean };
export type Special = { id: number; day: string; title: string; kind: "event" | "motivation"; color: string };
export type Today = {
  state: DayState;
  special_days_today: Special[];
  upcoming: Special[];
  motivation_day: boolean;
  should_ask_mood: boolean;
  should_show_video: boolean;
  month_needs_specials: boolean;
};
export type MonthView = {
  month: string;
  days: Record<string, { total: number; done: number; mood: Mood | null; ritual: boolean }>;
  special_days: Special[];
  motivation_month: boolean;
};
export type Background = { name: string; url: string; removable: boolean };
export type Backgrounds = Record<string, Background[]>;
export type Video =
  | { source: "youtube"; id: string; title: string; embed_url: string; watch_url: string }
  | { source: "local"; id: string; title: string; video_url: string };
export type LibraryVideo = Video & { thumb_url: string | null };

export type MorningSettings = {
  enabled: boolean;
  time: string;
  evening_enabled: boolean;
  evening_time: string;
  timezone: string;
  devices: number;
};
export type Streak = { current: number; today_counted: boolean; best: number };
export type Halal = {
  yesterday: string;
  done: string[];
  moments: { card: string; url: string; video?: boolean }[];
  proud: string;
  focus_seconds: number;
  gratitude: string[];
  affirmation: string | null;
  streak: Streak;
  line: string;
};
export type Reflection = { day: string; gratitude: string[]; proud: string; tomorrow_task: string; done: boolean };
export type SessionLength = { minutes: number; count: number };
export type Win = Reflection & { finished: string[]; focus_seconds: number; sessions: number; session_lengths: SessionLength[] };
export type FocusStats = {
  day: string;
  totals: { week: number; month: number; all_time: number };
  days: { day: string; seconds: number; sessions: number; lengths: SessionLength[]; goal_minutes: number | null }[];
  labels: { label_id: number | null; name: string; color: string | null; seconds: number }[];
  wins: {
    best_day: { day: string; seconds: number } | null;
    longest_session: { day: string; seconds: number; card_title: string } | null;
    days_focused: number;
    sessions: number;
    first_day: string | null;
    record: { day: string; seconds: number; best_ever: boolean; since: string | null } | null;
  };
};

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  const isForm = body instanceof FormData;
  const res = await fetch(url, {
    method,
    cache: "no-store", // never reuse an old API answer (e.g. the same "next video" again)
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
  });
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const j = await res.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg);
  }
  return res.status === 204 ? (undefined as T) : res.json();
}

const files = (list: File[] | FileList, field = "files") => {
  const fd = new FormData();
  Array.from(list).forEach((f) => fd.append(field, f));
  return fd;
};

type FocusFields = { day: string; goal: string; goal_minutes: number | null; avoid: string[] };
export type DayFocus = FocusFields & { previous: FocusFields | null };

export type FocusSettings = {
  focus_minutes: number;
  short_break_minutes: number;
  long_break_minutes: number;
  long_break_every: number;
  sounds: boolean;
  notifications: boolean;
};
export type FocusSession = {
  id: number;
  kind: "focus" | "break";
  card_id: number | null;
  card_title: string;
  label_id: number | null;
  planned_seconds: number;
  started_at: string;
  paused: boolean;
  remaining_seconds: number;
  ends_at: string | null;
  ended_at: string | null;
  completed: boolean;
  actual_seconds: number | null;
};
export type TimerState = {
  active: FocusSession | null;
  settings: FocusSettings;
  today: { day: string; focus_seconds: number; sessions: number };
  server_now: string;
};

export type Routine = {
  id: number;
  title: string;
  time: string | null;
  duration_minutes: number | null;
  label_id: number | null;
  weekdays: number[]; // 0 = Monday
  start_date: string;
  end_date: string | null;
  link: string | null;
  location: string | null;
  remind_minutes: number | null; // null = default (10 min if link/location), 0 = off
  add_to_board: boolean; // stamp a task on each matching day's board
};
export type RoutineIn = Omit<Routine, "id" | "start_date">;

/** A calendar event (#39). Board cards never become events; an event may have a linked board task. */
export type CalendarEvent = {
  id: number;
  day: string;
  title: string;
  time: string | null;
  duration_minutes: number | null;
  label_id: number | null;
  label_name: string | null;
  color: string | null;
  link: string | null;
  location: string | null;
  remind_minutes: number | null; // effective: null = no reminder
  remind_minutes_raw: number | null; // chosen: null = default, 0 = off
  card_id: number | null;
  on_board: boolean; // "also add to my board as a task"
  done: boolean; // the linked task is done
};
export type EventIn = {
  day: string;
  title: string;
  time: string | null;
  duration_minutes: number | null;
  label_id: number | null;
  link: string | null;
  location: string | null;
  remind_minutes: number | null;
  on_board: boolean;
};
/** One item in the Month / Week calendar: an event, or a routine on a matching day. */
export type PlannerItem = Omit<CalendarEvent, "id"> & {
  type: "event" | "routine";
  id: number | null; // event id (routines: null)
  routine_id: number | null;
};
export type DayCardIn = Partial<Pick<Card, "time" | "duration_minutes" | "label_id" | "link" | "location">> & { title: string };

export type Label = { id: number; name: string; color: string; position: number };

export const api = {
  dailyBoard: (day: string, isToday: boolean) => req<Board>("GET", `/api/days/${day}/board?is_today=${isToday}`),
  board: (id: number) => req<Board>("GET", `/api/boards/${id}`),
  boards: () => req<BoardSummary[]>("GET", "/api/boards"),
  createBoard: (title: string, mode: BoardMode = "normal") => req<Board>("POST", "/api/boards", { title, mode }),
  renameBoard: (id: number, title: string) => req<Board>("PATCH", `/api/boards/${id}`, { title }),
  setBoardMode: (id: number, mode: BoardMode) => req<Board>("PATCH", `/api/boards/${id}`, { mode }),
  patchBoard: (id: number, patch: { flashcards?: boolean; label_id?: number | null }) =>
    req<Board>("PATCH", `/api/boards/${id}`, patch),
  decks: () => req<DeckSummary[]>("GET", "/api/learn/decks"),
  deck: (id: number) => req<Deck>("GET", `/api/learn/decks/${id}`),
  checkCard: (id: number, checked: boolean) => req<Card>("POST", `/api/cards/${id}/check`, { checked }),
  checklistsToday: () => req<TodayChecklist[]>("GET", "/api/checklists/today"),
  deleteBoard: (id: number) => req<void>("DELETE", `/api/boards/${id}`),
  layout: (boardId: number, lists: { id: number; card_ids: number[] }[]) =>
    req<Board>("PUT", `/api/boards/${boardId}/layout`, { lists }),

  addList: (boardId: number, title: string) => req<List>("POST", `/api/boards/${boardId}/lists`, { title }),
  patchList: (id: number, patch: Partial<Pick<List, "title" | "is_done">>) => req<List>("PATCH", `/api/lists/${id}`, patch),
  deleteList: (id: number) => req<void>("DELETE", `/api/lists/${id}`),

  addCard: (listId: number, title: string, extra: Partial<Pick<Card, "time" | "duration_minutes" | "label_id" | "description" | "link" | "location" | "remind_minutes">> = {}) =>
    req<Card>("POST", `/api/lists/${listId}/cards`, { title, ...extra }),
  patchCard: (id: number, patch: Partial<Pick<Card, "title" | "description" | "time" | "duration_minutes" | "label_id" | "link" | "location" | "remind_minutes">>) =>
    req<Card>("PATCH", `/api/cards/${id}`, patch),
  focus: (day: string) => req<DayFocus>("GET", `/api/days/${day}/focus`),
  putFocus: (day: string, f: Omit<FocusFields, "day">) => req<FocusFields>("PUT", `/api/days/${day}/focus`, f),
  copyFocus: (day: string) => req<FocusFields>("POST", `/api/days/${day}/focus/copy-previous`),
  timer: () => req<TimerState>("GET", "/api/timer"),
  timerStart: (body: { kind?: "focus" | "break"; card_id?: number | null; minutes?: number | null }) =>
    req<TimerState>("POST", "/api/timer/start", body),
  timerPause: () => req<TimerState>("POST", "/api/timer/pause"),
  timerResume: () => req<TimerState>("POST", "/api/timer/resume"),
  timerStop: () => req<TimerState>("POST", "/api/timer/stop"),
  timerSettings: (patch: Partial<FocusSettings>) => req<FocusSettings>("PUT", "/api/timer/settings", patch),
  planner: (first: string, last: string) => req<{ days: Record<string, PlannerItem[]> }>("GET", `/api/planner?first=${first}&last=${last}`),
  addDayCard: (day: string, card: DayCardIn) => req<Card>("POST", `/api/days/${day}/cards`, card),
  event: (id: number) => req<CalendarEvent>("GET", `/api/events/${id}`),
  addEvent: (e: EventIn) => req<CalendarEvent>("POST", "/api/events", e),
  patchEvent: (id: number, patch: Partial<EventIn>) => req<CalendarEvent>("PATCH", `/api/events/${id}`, patch),
  deleteEvent: (id: number) => req<void>("DELETE", `/api/events/${id}`),
  routines: () => req<Routine[]>("GET", "/api/routines"),
  addRoutine: (r: RoutineIn) => req<Routine>("POST", "/api/routines", r),
  patchRoutine: (id: number, r: Partial<RoutineIn>) => req<Routine>("PATCH", `/api/routines/${id}`, r),
  deleteRoutine: (id: number) => req<void>("DELETE", `/api/routines/${id}`),
  labels: () => req<Label[]>("GET", "/api/labels"),
  addLabel: (name: string, color: string) => req<Label>("POST", "/api/labels", { name, color }),
  patchLabel: (id: number, patch: Partial<Pick<Label, "name" | "color">>) => req<Label>("PATCH", `/api/labels/${id}`, patch),
  deleteLabel: (id: number) => req<void>("DELETE", `/api/labels/${id}`),
  deleteCard: (id: number) => req<void>("DELETE", `/api/cards/${id}`),
  moveCardToDay: (id: number, day: string) => req<Card>("POST", `/api/cards/${id}/move-to-day`, { day }),
  upload: (cardId: number, list: File[] | FileList) => req<Attachment[]>("POST", `/api/cards/${cardId}/attachments`, files(list)),
  deleteAttachment: (id: number) => req<void>("DELETE", `/api/attachments/${id}`),

  today: (day: string) => req<Today>("GET", `/api/today?day=${day}`),
  setState: (day: string, patch: Partial<Omit<DayState, "day">>) => req<DayState>("PUT", `/api/days/${day}/state`, patch),
  month: (ym: string) => req<MonthView>("GET", `/api/calendar/${ym}`),
  setMonth: (ym: string, motivation_month: boolean) => req("PUT", `/api/months/${ym}`, { motivation_month }),
  addSpecial: (s: Omit<Special, "id">) => req<Special>("POST", "/api/special-days", s),
  deleteSpecial: (id: number) => req<void>("DELETE", `/api/special-days/${id}`),

  backgrounds: () => req<Backgrounds>("GET", "/api/backgrounds"),
  uploadBackground: (key: string, file: File) => req<Backgrounds>("POST", `/api/backgrounds/${key}`, files([file], "file")),
  deleteBackground: (name: string) => req<void>("DELETE", `/api/backgrounds/${name}`),
  videos: () => req<{ id: string; url: string }[]>("GET", "/api/videos"),
  uploadVideo: (file: File) => req("POST", "/api/videos", files([file], "file")),

  nextVideo: (exclude?: string) =>
    req<Video>("GET", `/api/motivation/next${exclude ? `?exclude=${encodeURIComponent(exclude)}` : ""}`),
  videoLibrary: () => req<LibraryVideo[]>("GET", "/api/motivation/library"),
  playVideo: (video_id: string) => req<Video>("POST", "/api/motivation/play", { video_id }),
  feedback: (video_id: string, liked: boolean) => req("POST", "/api/motivation/feedback", { video_id, liked }),
  seeds: () => req<{ id: string; watch_url: string }[]>("GET", "/api/motivation/seeds"),
  addSeed: (url: string) => req<{ id: string; watch_url: string }[]>("POST", "/api/motivation/seeds", { url }),
  removeSeed: (id: string) => req<void>("DELETE", `/api/motivation/seeds/${id}`),
  morning: (day: string) =>
    req<{ day: string; greeting: string; quote: string; pisces: string }>("GET", `/api/morning?day=${day}&hour=${new Date().getHours()}`),
  pushKey: () => req<{ public_key: string }>("GET", "/api/push/key"),
  pushSubscribe: (sub: PushSubscriptionJSON) => req("POST", "/api/push/subscribe", sub),
  pushTest: (day: string) => req<{ sent: number; removed: number; failed: number }>("POST", `/api/push/test?day=${day}`),
  morningSettings: () => req<MorningSettings>("GET", "/api/settings/morning"),
  setMorningSettings: (s: Partial<MorningSettings> & { enabled: boolean; time: string }) =>
    req<MorningSettings>("PUT", "/api/settings/morning", s),
  pushTestKind: (day: string, kind: "morning" | "evening") =>
    req<{ sent: number; removed: number; failed: number }>("POST", `/api/push/test?day=${day}&kind=${kind}`),

  halal: (day: string) => req<Halal>("GET", `/api/halal?day=${day}`),
  streak: (day: string) => req<Streak>("GET", `/api/streak?day=${day}`),
  reflection: (day: string) => req<Reflection>("GET", `/api/reflections/${day}`),
  saveReflection: (day: string, r: Pick<Reflection, "gratitude" | "proud" | "tomorrow_task">) =>
    req<Reflection>("PUT", `/api/reflections/${day}`, r),
  wins: () => req<Win[]>("GET", "/api/wins"),
  focusStats: (day: string, days: number) => req<FocusStats>("GET", `/api/stats/focus?day=${day}&days=${days}`),
  affirmations: () => req<{ id: number; text: string }[]>("GET", "/api/affirmations"),
  addAffirmation: (text: string) => req<{ id: number; text: string }[]>("POST", "/api/affirmations", { text }),
  deleteAffirmation: (id: number) => req<void>("DELETE", `/api/affirmations/${id}`),
  dua: () => req<{ text: string; is_default: boolean }>("GET", "/api/dua"),
  saveDua: (text: string) => req<{ text: string; is_default: boolean }>("PUT", "/api/dua", { text }),
  motivationStatus: () => req<{ youtube_enabled: boolean; local_videos: number }>("GET", "/api/motivation/status"),
};

// ---- dates (always the phone's local date, never UTC) ----
export const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export const todayIso = () => iso(new Date());
export const parseIso = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
};
export const addDays = (s: string, n: number) => {
  const d = parseIso(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
