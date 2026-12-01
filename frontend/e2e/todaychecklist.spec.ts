import { expect, test } from "@playwright/test";
import { quietMorning } from "./helpers";

test("#54 checklist boards show on Today and can be ticked there", async ({ page, request }) => {
  await quietMorning(request);
  const b = await (await request.post("/api/boards", { data: { title: "Groceries", mode: "checklist" } })).json();
  for (const t of ["Eggs", "Tea"]) await request.post(`/api/lists/${b.lists[0].id}/cards`, { data: { title: t } });

  await page.goto("/");
  const box = page.getByTestId("today-checklist-Groceries");
  await expect(box).toContainText("2 left");
  await box.getByRole("checkbox", { name: "Tick off Eggs" }).click();
  await expect(box).toContainText("1 left");
  await expect(box.locator("li.checked")).toHaveText("✓Eggs"); // struck through, still there today
  await expect(page.getByTestId("card-Eggs")).toHaveCount(0); // not a task on the day board

  await box.getByRole("link", { name: "☑ Groceries" }).click();
  await expect(page.getByRole("checkbox", { name: "Untick Eggs" })).toHaveAttribute("aria-checked", "true");
});
