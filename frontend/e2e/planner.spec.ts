import { expect, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

test("🗓 month planner: calendar events are separate; 'also add to my board' makes a task (#39)", async ({ page, request }) => {
  await quietMorning(request);
  const [y, m] = todayPrague().split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 10)); // the 10th of next month
  const day = next.toISOString().slice(0, 10);
  const weekday = (next.getUTCDay() + 6) % 7;
  await request.post("/api/routines", { data: { title: "Standup planned", time: "07:30", weekdays: [weekday] } });
  await request.post(`/api/days/${day}/cards`, { data: { title: "Board only task", time: "09:00" } }); // never in the calendar

  await page.goto("/calendar");
  await page.getByRole("button", { name: "Next month" }).click();
  const cell = page.getByTestId(`cell-${day}`);
  await expect(cell).toContainText("07:30");
  await expect(cell).not.toContainText("Board only task");
  await cell.click();
  const panel = page.getByTestId("day-plan");
  await expect(panel.getByTestId("day-plan-items")).toContainText("Standup planned");

  // calendar-only event
  await panel.getByTestId("plan-add").click();
  let form = panel.getByTestId("event-form");
  await form.getByLabel("Event title").fill("Dentist");
  await form.getByLabel("Event time").fill("11:00");
  await form.getByLabel("Event location").fill("Na Příkopě 1");
  await form.getByRole("button", { name: /^Add to/ }).click();
  // event that also goes on the board
  await panel.getByTestId("plan-add").click();
  form = panel.getByTestId("event-form");
  await form.getByLabel("Event title").fill("Interview with Acme");
  await form.getByLabel("Event time").fill("14:00");
  await form.getByLabel("Event length").selectOption("45");
  await form.getByLabel("Event link").fill("https://us02web.zoom.us/j/1");
  await form.getByLabel("Also add to my board as a task").check();
  await form.getByRole("button", { name: /^Add to/ }).click();

  const items = panel.getByTestId("day-plan-items").locator("li");
  await expect(items).toHaveCount(3);
  await expect(items.nth(2)).toContainText("Interview with Acme");
  await expect(items.nth(2)).toContainText("on board");
  await expect(items.nth(2).getByRole("link", { name: "▶ Join Zoom" })).toBeVisible();

  // edit the event: the board task follows
  await items.nth(2).click();
  const dlg = page.getByRole("dialog", { name: "Event" });
  await dlg.getByLabel("Event time").fill("15:00");
  await dlg.getByRole("button", { name: "Save" }).click();
  await expect(items.nth(2)).toContainText("15:00");

  await panel.getByTestId("open-board").click();
  await expect(page.getByTestId("card-Interview with Acme")).toContainText("◷ 15:00 · 45m");
  await expect(page.getByTestId("card-Board only task")).toBeVisible();
  await expect(page.getByTestId("card-Dentist")).toHaveCount(0); // calendar only
});
