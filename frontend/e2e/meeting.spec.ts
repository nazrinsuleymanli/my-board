import { expect, test } from "@playwright/test";
import { quietMorning, todayPrague } from "./helpers";

test("🔗 meeting link + location on a card: Join button, Maps link, reminder", async ({ page, request }) => {
  await quietMorning(request);
  const b = await (await request.get(`/api/days/${todayPrague()}/board`)).json();
  await request.post(`/api/lists/${b.lists[0].id}/cards`, { data: { title: "Interview with Acme", time: "14:00" } });
  await page.goto("/");
  await page.getByTestId("card-Interview with Acme").click();
  const dlg = page.getByRole("dialog", { name: "Card details" });

  await dlg.getByLabel("Meeting link").fill("zoom.us/j/1");
  await dlg.getByLabel("Meeting link").press("Enter");
  await expect(dlg).toContainText("must start with http");
  await dlg.getByLabel("Meeting link").fill("https://us02web.zoom.us/j/123456");
  await dlg.getByLabel("Meeting link").press("Enter");
  await expect(dlg.getByLabel("Reminder")).toHaveValue("10"); // meetings get 10 min by default
  await dlg.getByLabel("Reminder").selectOption("15");
  await dlg.getByLabel("Location").fill("Václavské náměstí 1");
  await dlg.getByLabel("Location").press("Enter");
  await dlg.getByRole("button", { name: "Done" }).click();

  const card = page.getByTestId("card-Interview with Acme");
  const join = card.getByRole("link", { name: "▶ Join Zoom" });
  await expect(join).toHaveAttribute("href", "https://us02web.zoom.us/j/123456");
  await expect(join).toHaveAttribute("target", "_blank");
  await expect(card.getByRole("link", { name: "📍 Václavské náměstí 1" })).toHaveAttribute("href", /maps/);
  // clicking Join must not open the card (the external site itself is blocked in tests)
  await page.context().route("https://us02web.zoom.us/**", (r) => r.abort());
  const popup = page.waitForEvent("popup");
  await join.click();
  await (await popup).close();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const saved = (await (await request.get(`/api/days/${todayPrague()}/board`)).json()).lists[0].cards.find(
    (c: { title: string }) => c.title === "Interview with Acme",
  );
  expect(saved.remind_minutes).toBe(15);
});
