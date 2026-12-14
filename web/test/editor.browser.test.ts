import { test, expect } from "@playwright/test";
test("add a card, reopen and study", async ({ page: p }) => {
  await p.goto("/");
  await p.getByRole("tab", { name: "Add" }).click();
  await p.getByText("Manage decks").click();
  await p.getByPlaceholder("Deck name").fill("Anatomy");
  await p.getByRole("button", { name: "Create" }).click();
  await p.getByLabel("Front", { exact: true }).fill("Question 123");
  await p.getByLabel("Back", { exact: true }).fill("Answer 456");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByRole("status")).toContainText("Anatomy");
  await p.reload();
  await p.getByText("Anatomy", { exact: true }).click();
  await expect(p.getByText("Show Answer", { exact: true })).toBeVisible();
});
