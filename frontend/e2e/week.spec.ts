import { expect, Page, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

const HOUR_PX = 48;

function nextMonday() {
  const [y, m, d] = todayPrague().split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  t.setUTCDate(t.getUTCDate() + ((8 - t.getUTCDay()) % 7 || 7));
  return t.toISOString().slice(0, 10);
}
const plusDays = (day: string, n: number) => {
  const t = new Date(`${day}T12:00:00Z`);
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};

async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  for (let i = 1; i <= 6; i++) await page.mouse.move(from.x + (dx * i) / 6, from.y + (dy * i) / 6);
  await page.mouse.up();
}

async function card(request: import("@playwright/test").APIRequestContext, day: string, title: string) {
  const b = await (await request.get(`/api/days/${day}/board`)).json();
  return b.lists.flatMap((l: { cards: unknown[] }) => l.cards).find((c: { title: string }) => c.title === title);
}

test("🗓 week planner: blocks, routine hint, move, resize, move to another day, add by slot, open", async ({ page, request }) => {
  await quietMorning(request);
  // routines from other tests would also land on this week: start clean
  for (const r of await (await request.get("/api/routines")).json()) await request.delete(`/api/routines/${r.id}`);
  const mon = nextMonday();
  const tue = plusDays(mon, 1);
  await request.post(`/api/days/${mon}/cards`, { data: { title: "Deep work", time: "09:00", duration_minutes: 60 } });
  await request.post("/api/routines", { data: { title: "Standup wk", time: "08:00", duration_minutes: 15, weekdays: [0] } });

  await page.goto(`/week/${mon}`);
  const block = page.getByTestId("wk-block-Deep work");
  await expect(block).toContainText("09:00–10:00");
  await expect(page.getByTestId("wk-block-Standup wk")).toContainText("🔁");
  await expect(page.getByTestId(`wk-total-${mon}`)).toContainText("1h 15m planned");
  // a planned routine (Monday's board not opened yet) only explains where it comes from
  await page.getByTestId("wk-block-Standup wk").click();
  await expect(page.locator(".wk-hint")).toContainText("planned from a routine");

  // move down one hour
  let box = (await block.boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + 10 }, 0, HOUR_PX);
  await expect.poll(async () => (await card(request, mon, "Deep work")).time).toBe("10:00");

  // stretch by 30 min from the bottom edge
  box = (await block.boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + box.height - 3 }, 0, HOUR_PX / 2);
  await expect.poll(async () => (await card(request, mon, "Deep work")).duration_minutes).toBe(90);

  // move to Tuesday
  box = (await block.boundingBox())!;
  const col = (await page.getByTestId(`wk-col-${mon}`).boundingBox())!;
  await drag(page, { x: box.x + box.width / 2, y: box.y + 10 }, col.width, 0);
  await expect.poll(async () => (await card(request, tue, "Deep work"))?.time).toBe("10:00");

  // click an empty slot to add
  await page.getByTestId(`wk-col-${mon}`).click({ position: { x: 30, y: (14 - 6) * HOUR_PX + 10 } });
  const form = page.getByTestId("slot-form");
  await expect(form.getByLabel("Slot time")).toHaveValue("14:00");
  await form.getByLabel("Slot title").fill("Interview");
  await form.getByLabel("Slot length").selectOption("45");
  await form.getByRole("button", { name: "Add" }).click();
  await expect(page.getByTestId("wk-block-Interview")).toContainText("14:00–14:45");

  // click a block -> card details; a planned routine -> hint
  await page.getByTestId("wk-block-Interview").click();
  await expect(page.getByRole("dialog", { name: "Card details" })).toBeVisible();
  await page.keyboard.press("Escape");
  // opening Monday's board (to show the card) stamped the routine: now it's a real card
  await page.getByTestId("wk-block-Standup wk").click();
  await expect(page.getByRole("dialog", { name: "Card details" })).toBeVisible();
  await page.keyboard.press("Escape");

  // switch to month and back
  await page.getByRole("link", { name: "Month", exact: true }).first().click();
  await expect(page.getByTestId("calendar")).toBeVisible();
});
