import { expect, test } from "@playwright/test";
import { quietMorning } from "./helpers";

test("📊 focus hours: empty state, then a real session shows in totals, chart and wins list", async ({ page, request }) => {
  test.slow(); // needs one real minute of focus (shorter sessions are dropped as mis-taps)
  await quietMorning(request);
  await request.post("/api/timer/stop");
  await page.goto("/wins");
  const stats = page.getByTestId("focus-stats");
  await expect(stats).toContainText("Hələ fokus sessiyası yoxdur");

  await request.post("/api/timer/start", { data: { minutes: 25 } });
  await page.waitForTimeout(61_000);
  await request.post("/api/timer/stop");

  await page.reload();
  await expect(page.getByTestId("total-week")).toContainText("1 dəq");
  await expect(page.getByTestId("total-all")).toContainText("1 dəq");
  await expect(page.getByTestId("small-wins")).toContainText("1 gün, 1 sessiya");
  await expect(page.locator(".win-focus").first()).toContainText("1 dəq fokus · 1 sessiya");
  await expect(page.locator(".win-lengths").first()).toHaveText("1 × 1 dəq"); // #47: sessions by length
  await expect(page.locator(".db-col").last()).toHaveAttribute("aria-label", /\(1 × 1 dəq\)/);
  await stats.getByRole("button", { name: "Son 30 gün" }).click();
  await expect(page.locator(".db-col")).toHaveCount(30);
});
