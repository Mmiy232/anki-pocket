import { test, expect } from "@playwright/test";
import { library } from "./lecture";
test("select, search, zoom and reopen at last page", async ({ page: p }) => {
  await library(p);
  await p.getByText("Sample.pdf · 2/2").click();
  await p
    .locator(".overlay span")
    .first()
    .dblclick({ position: { x: 10, y: 10 } });
  await expect(p.getByText("Selection", { exact: true })).toBeVisible();
  await p.getByText("1×", { exact: true }).click();
  await p.getByLabel("Search lecture").fill("chapter");
  await p.getByRole("button", { name: "Search" }).click();
  await expect(p.locator(".overlay")).toContainText("Second chapter");
  await p.reload();
  await p.getByRole("button", { name: "Library" }).click();
  await p.getByText("Sample.pdf · 2/2").click();
  await expect(p.locator(".overlay")).toContainText("Second chapter");
});
