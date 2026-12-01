import { expect, test } from "@playwright/test";
import { quietMorning } from "./helpers";

test("#43 board types: create a checklist, tick an item off (struck through), switch type", async ({ page, request }) => {
  await quietMorning(request);
  await page.goto("/boards");
  await page.getByPlaceholder("New board name").fill("Shopping");
  await page.getByRole("radio", { name: "☑ Checklist" }).click();
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/boards\/\d+$/);
  await expect(page.getByRole("radio", { name: "☑ Checklist" })).toHaveAttribute("aria-checked", "true");

  const items = page.getByTestId("column-Items");
  await items.getByRole("button", { name: "+ Add a card" }).click(); // the form stays open for the next one
  for (const t of ["Milk", "Sticky notes"]) {
    await items.getByPlaceholder("What needs doing?").fill(t);
    await items.getByRole("button", { name: "Add card" }).click();
    await expect(page.getByTestId(`card-${t}`)).toBeVisible();
  }
  await page.getByRole("checkbox", { name: "Tick off Milk" }).click();
  await expect(page.getByTestId("card-Milk")).toHaveClass(/is-done/); // struck through, stays today
  await expect(page.getByRole("checkbox", { name: "Untick Milk" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("card-Sticky notes")).not.toHaveClass(/is-done/);
  await expect(page.getByRole("dialog")).toHaveCount(0); // ticking doesn't open the card
  await expect(page.locator(".card-focus")).toHaveCount(0); // no focus timer on shopping items

  // turn it into a collection: no ticks, cards show the day they were added
  await page.getByRole("radio", { name: "📚 Collection" }).click();
  await expect(page.getByRole("checkbox")).toHaveCount(0);
  await expect(page.getByTestId("card-Sticky notes").locator(".added")).toBeVisible();

  await page.goto("/boards");
  await expect(page.locator(".board-tile", { hasText: "Shopping" })).toContainText("📚 2 cards");
});
