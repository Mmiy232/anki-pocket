import { test, expect } from "@playwright/test";
test("backup, restore, reopen and search real notes", async ({ page }) => {
  await page.goto("/");
  await page.locator("[data-decks-state=loaded]").waitFor();
  expect(
    await page.evaluate(`(async()=>{
 const b=await import('/src/engine/backup.ts')
 const n=await import('/src/engine/notes.ts')
 const d=await import('/src/engine/decks.ts')
 const deckId=await d.createDeck('Study')
 const draft={notetypeId:(await n.listNotetypes()).find(t=>t.name==='Basic').id,deckId,fields:['Alpha','One'],tags:[]}
 await n.addNote(draft)
 const review=await import('/src/engine/review.ts')
 const card=await review.nextCard(deckId)
 await review.answer(card.card,2)
 card.release()
 const file=await b.backupNow()
 await n.addNote({...draft,fields:['Beta','Two']})
 if(await d.deckCardCount(deckId)!==2) throw Error('count')
 await b.restore(file)
 return [await d.deckCardCount(deckId),(await b.backups()).length,(await n.searchNotes('Alpha rated:1')).length]
 })()`),
  ).toEqual([1, 2, 1]);
});
