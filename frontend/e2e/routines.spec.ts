import { expect, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

test("🔁 routine: create in settings, card lands on today with time + length, counts as work when done", async ({ page, request }) => {
  await quietMorning(request);
  const day = todayPrague();
  const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7; // 0 = Monday

  await page.goto("/settings");
  const panel = page.getByTestId("routines-panel");
  await panel.getByRole("button", { name: "+ Add routine" }).click();
  const form = panel.getByTestId("routine-form");
  await form.getByLabel("Routine title").fill("Standup");
  await form.getByLabel("Routine time").fill("07:30");
  await form.getByLabel("Routine length").fill("30");
  // make sure today is selected, whatever day the test runs
  const chip = form.getByRole("group", { name: "Weekdays" }).getByRole("button").nth(weekday);
  if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
  await form.getByRole("button", { name: "Save" }).click();
  await expect(panel.getByTestId("routine-Standup")).toContainText("07:30");
  await expect(panel.getByTestId("routine-Standup")).toContainText("30m");

  await page.goto("/");
  const card = page.getByTestId("card-Standup");
  await expect(card).toContainText("◷ 07:30 · 30m");
  await expect(card).toContainText("🔁");

  // move it to Done (via API: drag-and-drop is covered elsewhere) -> 30 min of work today
  const b = await (await request.get(`/api/days/${day}/board`)).json();
  const id = b.lists[0].cards.find((c: { title: string }) => c.title === "Standup").id;
  await request.put(`/api/boards/${b.id}/layout`, {
    data: {
      lists: b.lists.map((l: { id: number; cards: { id: number }[] }, i: number) => ({
        id: l.id,
        card_ids: i === 0 ? l.cards.map((c) => c.id).filter((x) => x !== id) : i === b.lists.length - 1 ? [...l.cards.map((c) => c.id), id] : l.cards.map((c) => c.id),
      })),
    },
  });
  const t = await (await request.get("/api/timer")).json();
  expect(t.today.focus_seconds).toBeGreaterThanOrEqual(30 * 60);
});

test("⌛ card length can be set in card details", async ({ page, request }) => {
  await quietMorning(request);
  const b = await (await request.get(`/api/days/${todayPrague()}/board`)).json();
  await request.post(`/api/lists/${b.lists[0].id}/cards`, { data: { title: "Interview prep", time: "14:00" } });
  await page.goto("/");
  await page.getByTestId("card-Interview prep").click();
  const dlg = page.getByRole("dialog", { name: "Card details" });
  await dlg.getByLabel("Length in minutes").fill("45");
  await dlg.getByLabel("Length in minutes").press("Enter");
  await dlg.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("card-Interview prep")).toContainText("◷ 14:00 · 45m");
});
