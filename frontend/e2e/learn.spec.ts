import { expect, test } from "@playwright/test";
import { quietMorning } from "./helpers";

test("#44 Learn: a Collection board becomes a deck, words by week, flashcards flip", async ({ page, request }) => {
  await quietMorning(request);
  const b = await (await request.post("/api/boards", { data: { title: "English words", mode: "collection" } })).json();
  const lid = b.lists[0].id;
  for (const [front, back] of [["serendipity", "a happy accident"], ["ubiquitous", "found everywhere"]])
    await request.post(`/api/lists/${lid}/cards`, { data: { title: front, description: back } });

  await page.goto("/");
  await page.locator(".nav").getByRole("link", { name: /Learn/ }).click();
  await expect(page).toHaveURL(/\/learn$/);
  await page.locator(".learn-add li", { hasText: "English words" }).getByRole("button", { name: "🃏 Use for flashcards" }).click();
  const tile = page.getByTestId("deck-English words");
  await expect(tile).toContainText("2 new this week · 2 in total");
  await tile.click();

  const week = page.locator(".week").first();
  await expect(week).toContainText("2 words");
  await week.getByRole("button", { name: /Week of/ }).click();
  await expect(week.locator("dt")).toHaveText(["ubiquitous", "serendipity"]); // newest first
  await expect(week.locator("dd").first()).toHaveText("found everywhere");

  await page.getByRole("button", { name: "🃏 Flashcards (2)" }).click();
  const dialog = page.getByRole("dialog", { name: /Flashcards/ });
  await expect(dialog).toContainText("1 / 2");
  const card = dialog.getByTestId("flashcard");
  await expect(card).not.toHaveClass(/flipped/);
  await card.click();
  await expect(card).toHaveClass(/flipped/);
  await expect(card).toContainText("found everywhere");
  await dialog.getByRole("button", { name: "Next →" }).click();
  await expect(dialog).toContainText("2 / 2");
  await expect(card).not.toHaveClass(/flipped/); // a new card starts on its front
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);

  // the board page: deck switch + label
  await page.getByRole("link", { name: "Edit words" }).click();
  const settings = page.getByTestId("deck-settings");
  await expect(settings.getByRole("checkbox", { name: "🃏 Use for flashcards" })).toBeChecked();
});
