import { expect, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

test("🗓 month planner: add a timed item to a day, see it in the cell, panel and on that day's board", async ({ page, request }) => {
  await quietMorning(request);
  const [y, m] = todayPrague().split("-").map(Number);
  const next = new Date(Date.UTC(y, m, 10)); // the 10th of next month
  const day = next.toISOString().slice(0, 10);
  const weekday = (next.getUTCDay() + 6) % 7;
  await request.post("/api/routines", { data: { title: "Standup planned", time: "07:30", weekdays: [weekday] } });

  await page.goto("/calendar");
  await page.getByRole("button", { name: "Next month" }).click();
  const cell = page.getByTestId(`cell-${day}`);
  await expect(cell).toContainText("07:30"); // routine shows as planned, no board needed
  await cell.click();
  const panel = page.getByTestId("day-plan");
  await expect(panel.getByTestId("day-plan-items")).toContainText("Standup planned");

  await panel.getByTestId("plan-add").click();
  const form = panel.getByTestId("plan-form");
  await form.getByLabel("Item title").fill("Interview with Acme");
  await form.getByLabel("Item time").fill("14:00");
  await form.getByLabel("Item length").fill("45");
  await form.getByLabel("Item link").fill("https://us02web.zoom.us/j/1");
  await form.getByRole("button", { name: /^Add to/ }).click();

  const items = panel.getByTestId("day-plan-items").locator("li");
  await expect(items).toHaveCount(2);
  await expect(items.nth(1)).toContainText("14:00");
  await expect(items.nth(1)).toContainText("Interview with Acme");
  await expect(items.nth(1)).toContainText("45m");
  await expect(items.nth(1).getByRole("link", { name: "▶ Join Zoom" })).toBeVisible();
  await expect(cell).toContainText("14:00");

  await panel.getByTestId("open-board").click();
  await expect(page.getByTestId("card-Interview with Acme")).toContainText("◷ 14:00 · 45m");
  await expect(page.getByTestId("card-Standup planned")).toBeVisible(); // opening the board stamped the routine
});
