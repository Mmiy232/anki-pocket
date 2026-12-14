import { test, expect } from "@playwright/test";
test("native image occlusion", async ({ page: p }) => {
  await p.goto("/");
  await p.locator("[data-decks-state=loaded]").waitFor();
  const result = await p.evaluate(`(async()=>{
 const n=await import('/src/engine/notes.ts')
 const d=await import('/src/engine/decks.ts')
 const types=await n.listNotetypes()
 const io=types.find(t=>t.name==='Image Occlusion')
 if(!io)return types.map(t=>t.name)
 const deckId=await d.createDeck('IO')
 const values=['{{c1::image-occlusion:rect:left=.1:top=.1:width=.2:height=.2:oi=1}}','<img src="x.png">','test','answer','']
 await n.addNote({notetypeId:io.id,deckId,fields:values,tags:[]})
 const card=await window.__pocket.nextCard(deckId)
 return [io.fields,card.questionHtml.slice(0,800),card.answerHtml.slice(0,500)]
 })()`);
  expect(result).toEqual([
    expect.arrayContaining(["Occlusion", "Image"]),
    expect.stringContaining('data-shape="rect"'),
    expect.stringContaining("cloze-highlight"),
  ]);
});
