import { expect, test } from "@playwright/test";
import { quietMorning } from "./helpers";

test("#43 board types: create a checklist, tick an item off (struck through), switch type", async ({ page, request }) => {
  await quietMorning(request);
  await page.goto("/settings");
  const form = page.locator(".board-add");
  await form.getByPlaceholder("New board name").fill("Shopping");
  await form.getByRole("radio", { name: "☑ Checklist" }).click();
  await form.getByRole("button", { name: "Create" }).click();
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
  await expect(page.locator(".card").getByRole("checkbox")).toHaveCount(0); // no ticks on cards
  await expect(page.getByTestId("card-Sticky notes").locator(".added")).toBeVisible();

  await page.getByRole("link", { name: "All boards" }).click();
  const row = page.getByTestId("board-row-Shopping");
  await expect(row).toContainText("2 cards");
  await expect(row.getByRole("radio", { name: "📚 Collection" })).toHaveAttribute("aria-checked", "true");
});

test("#46 boards live in Settings: no Boards tab, /boards redirects, rename / retype / delete there", async ({ page, request }) => {
  await quietMorning(request);
  await request.post("/api/boards", { data: { title: "Thesis plan" } });
  await page.goto("/");
  await expect(page.locator(".nav").getByRole("link", { name: /Boards/ })).toHaveCount(0);

  await page.goto("/boards"); // old links still work
  await expect(page).toHaveURL(/\/settings#boards$/);
  const row = page.getByTestId("board-row-Thesis plan");
  await expect(row).toBeVisible();

  await row.getByLabel("Board name Thesis plan").fill("Thesis");
  await row.getByLabel("Board name Thesis plan").press("Enter");
  const renamed = page.getByTestId("board-row-Thesis");
  await expect(renamed).toBeVisible();
  await renamed.getByRole("radio", { name: "☑ Checklist" }).click();
  await expect(renamed.getByRole("radio", { name: "☑ Checklist" })).toHaveAttribute("aria-checked", "true");

  await renamed.getByRole("link", { name: "Open →" }).click();
  await expect(page.getByLabel("Board title")).toHaveValue("Thesis");
  await page.getByRole("link", { name: "All boards" }).click();

  page.once("dialog", (d) => d.accept());
  await page.getByTestId("board-row-Thesis").getByRole("button", { name: "Delete board Thesis" }).click();
  await expect(page.getByTestId("board-row-Thesis")).toHaveCount(0);
});
