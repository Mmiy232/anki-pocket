import { test, expect } from "@playwright/test";
import { lecture, library } from "./lecture";
test("stores two pages once and resumes after interruption", async ({ page: p }) => {
  p.on("pageerror", (e) => console.log(e.message));
  await library(p);
  await p.reload();
  await p.getByRole("button", { name: "Library" }).click();
  await expect(p.getByText("Medicine")).toBeVisible();
  await p.locator("[multiple][type=file]").setInputFiles(lecture());
  await expect(p.getByText("Import PDF")).toBeEnabled();
  await expect(p.getByText("Sample.pdf · 2/2")).toHaveCount(1);
  expect(
    await p.evaluate(`(async()=>{
 const s=await import('/src/library/store.ts')
 const [b]=await s.books()
 await s.remember({...b,done:1})
 const pdf=await import('/src/library/pdf.ts')
 const calls=[]
 await pdf.processLecture(b.id,'',m=>calls.push(m))
 return [calls,(await s.sheet(b.id,2)).text]
 })()`),
  ).toEqual([["Sample.pdf · 2 / 2"], "Second chapter"]);
});
test("Decks import routes PDF to library and creates a table card", async ({ page: p }) => {
  await p.goto("/");
  await p.locator('input[accept*=".apkg"]').setInputFiles(lecture(true));
  await p.getByText("Sample.pdf · 2/2").click();
  await p.getByText("Make table card").click();
  await expect(p.getByLabel("Back", { exact: true })).toHaveValue("Name\tValue\nTest\tResult");
  await p.getByLabel("Front", { exact: true }).fill("Table question");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByRole("heading", { name: "Reader" })).toBeVisible();
  await p.reload();
  await p.locator(".deck-button").first().click();
  await p.getByRole("button", { name: "Show Answer" }).click();
  await expect(p.frameLocator("[data-testid=card-frame]").locator("td")).toHaveCount(4);
});

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
test('import a folder with a nested PDF and ignore other files',async({page:p},info)=>{
 const dir=info.outputPath('Lectures')
 mkdirSync(join(dir,'Medicine'),{recursive:true})
 writeFileSync(join(dir,'Medicine','Cardiology.pdf'),lecture().buffer)
 writeFileSync(join(dir,'notes.txt'),'not a PDF')
 await p.goto('/')
 await p.getByRole('button',{name:'Library'}).click()
 await p.locator('input[webkitdirectory]').setInputFiles(dir)
 await expect(p.getByText('Cardiology.pdf · 2/2')).toBeVisible({timeout:15000})
 await expect(p.getByText('Lectures/Medicine')).toBeVisible()
 await expect(p.getByRole('alert')).toHaveCount(0)
})
