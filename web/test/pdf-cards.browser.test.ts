import { test, expect } from "@playwright/test";
import { library } from "./lecture";
for (const mode of ["Basic", "Cloze", "Image Occlusion", "Crop image"]) {
  test("PDF to " + mode, async ({ page: p }) => {
    p.on("pageerror", (e) => console.log(e.message));
    p.on("console", (m) => {
      if (m.type() === "error") console.log(m.text().slice(0, 170));
    });
    await library(p);
    await p.getByText("Sample.pdf · 2/2").click();
    if (mode === "Basic" || mode === "Cloze") {
      await p
        .locator(".overlay span")
        .first()
        .dblclick({ position: { x: 10, y: 10 } });
      await p.getByText(mode === "Basic" ? "Basic · Back" : "Cloze", { exact: true }).click();
      if (mode === "Basic") {
        await expect(p.getByLabel("Back", { exact: true })).toHaveValue("Clinical");
        await p.getByLabel("Front", { exact: true }).fill("Which word?");
      } else {
        const text = p.getByLabel("Text", { exact: true });
        await text.selectText();
        await p.getByText("Hide selection").click();
      }
    } else {
      await p.getByText("Select area", { exact: false }).click();
      const box = (await p.locator(".draw").boundingBox())!;
      await p.mouse.move(box.x + 15, box.y + 35);
      await p.mouse.down();
      await p.mouse.move(box.x + 170, box.y + 110);
      await p.mouse.up();
      await p.getByRole("button", { name: new RegExp(mode) }).click();
      if (mode === "Crop image") await p.getByLabel("Back", { exact: true }).fill("Clinical");
    }
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await expect(p.getByRole("heading", { name: "Reader" })).toBeVisible();
    await p.reload();
    await p.locator(".deck-button").first().click();
    const frame = p.frameLocator("[data-testid=card-frame]");

    if (mode === "Image Occlusion")
      await expect(frame.locator("#image-occlusion-canvas")).toHaveJSProperty("width", 1200);
    await p.getByRole("button", { name: "Show Answer" }).click();
    await p.getByRole("button", { name: "More" }).click();
    await p.getByText("Go to source", { exact: true }).click();
    await expect(p.locator(".overlay")).toContainText("Clinical lecture");
  });
}
test("append a selection to a saved answer", async ({ page: p }) => {
  await library(p);
  await p.getByText("Sample.pdf · 2/2").click();
  await p
    .locator(".overlay span")
    .first()
    .dblclick({ position: { x: 10, y: 10 } });
  await p.getByText("Basic · Back").click();
  await p.getByLabel("Front", { exact: true }).fill("First");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.getByRole("button", { name: "Next page" }).click();
  await expect(p.locator(".overlay")).toContainText("Second chapter");
  await p
    .locator(".overlay span")
    .first()
    .dblclick({ position: { x: 10, y: 10 } });
  await p.getByText("Add to existing note").click();
  await p.getByText("Append to answer").click();
  await expect(p.getByLabel("Back", { exact: true })).toHaveValue("Clinical\nSecond");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByRole("heading", { name: "Reader" })).toBeVisible();
  await p.getByRole("tab", { name: "Browse" }).click();
  await p.getByText("Edit", { exact: true }).click();
  await expect(p.getByLabel("Back", { exact: true })).toHaveValue("Clinical\nSecond");
});
