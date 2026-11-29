import { expect, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

async function addCard(request: import("@playwright/test").APIRequestContext, title: string) {
  const b = await (await request.get(`/api/days/${todayPrague()}/board`)).json();
  return (await (await request.post(`/api/lists/${b.lists[0].id}/cards`, { data: { title } })).json()) as { id: number };
}

test.beforeEach(async ({ request }) => {
  await quietMorning(request);
  await request.post("/api/timer/stop"); // nothing left running from another test
  await request.put("/api/timer/settings", { data: { focus_minutes: 50 } });
});

test("🍅 settings length is the default, ▶ on a card can pick a one-off length; pause / stop", async ({ page, request }) => {
  await addCard(request, "Pomodoro reading");
  await page.goto("/settings");
  const panel = page.getByTestId("timer-panel");
  await panel.getByRole("button", { name: "1h 30m" }).click();
  await expect(panel.getByRole("button", { name: "1h 30m" })).toHaveAttribute("aria-pressed", "true");
  expect((await (await request.get("/api/timer/settings")).json()).focus_minutes).toBe(90);

  await page.goto("/");
  await page.getByTestId("card-Pomodoro reading").hover();
  await page.getByRole("button", { name: "Focus on Pomodoro reading", exact: true }).click();
  const chooser = page.getByTestId("focus-chooser");
  await expect(chooser.getByRole("button", { name: "▶ Start 1h 30m" })).toBeVisible();
  await chooser.getByRole("button", { name: "25m", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0); // the card did not open

  const pill = page.getByTestId("timer-pill");
  await expect(pill).toContainText("Pomodoro reading");
  await expect(page.getByTestId("timer-time")).toHaveText(/^2[45]:\d\d$/);
  await expect(page.getByRole("button", { name: "Focus on Pomodoro reading", exact: true })).toHaveText("🍅");
  await expect(page).toHaveTitle(/🍅 2[45]:\d\d/);

  await pill.getByRole("button", { name: "Pause" }).click();
  await expect(pill.getByRole("button", { name: "Resume" })).toBeVisible();
  const a = (await (await request.get("/api/timer")).json()).active;
  expect(a.paused).toBe(true);
  expect(a.planned_seconds).toBe(25 * 60);

  await pill.getByRole("button", { name: "Stop" }).click();
  await expect(pill).toHaveCount(0);
});

test("🍅 a session started on another device shows up here", async ({ page, request }) => {
  const c = await addCard(request, "Thesis intro");
  await page.goto("/");
  await expect(page.getByTestId("timer-pill")).toHaveCount(0);
  await request.post("/api/timer/start", { data: { card_id: c.id, minutes: 50 } }); // e.g. from the phone
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // app comes back to the front
  await expect(page.getByTestId("timer-pill")).toContainText("Thesis intro");
  await expect(page.getByTestId("timer-time")).toHaveText(/^(50:00|49:5\d)$/);
});

test("🍅 start without a card from the focus strip; goal shows progress", async ({ page, request }) => {
  await request.put(`/api/days/${todayPrague()}/focus`, { data: { goal: "Study", goal_minutes: 240 } });
  await page.goto("/");
  await expect(page.getByTestId("focus-progress")).toContainText("/ 4h");
  await page.getByTestId("focus-start").click();
  await expect(page.getByTestId("timer-pill")).toContainText("Focus");
  await expect(page.getByTestId("focus-start")).toHaveCount(0);
});
