import { test, expect } from "@playwright/test";
test("statistics and per-deck daily limits persist", async ({ page: p }) => {
  await p.goto("/");
  await p.locator("[data-decks-state=loaded]").waitFor();
  await p.evaluate(`import('/src/engine/decks.ts').then(d=>d.createDeck('Lecture'))`);
  await p.getByRole("tab", { name: "Settings" }).click();
  await p.getByLabel("New cards per day").fill("13");
  await p.getByText("Save limits").click();
  await expect(p.getByText("Limits saved")).toBeVisible();
  await p.reload();
  await p.getByRole("tab", { name: "Stats" }).click();
  await expect(p.getByText("Total cards")).toBeVisible();
  await p.getByRole("tab", { name: "Settings" }).click();
  await expect(p.getByLabel("New cards per day")).toHaveValue("13");
});
