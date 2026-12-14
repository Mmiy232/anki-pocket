<script lang="ts">
  import { untrack, onDestroy } from "svelte";
  import { listDeckNames, createDeck, renameDeck, deleteDecks, deckCardCount } from "../../engine/decks";
  import { listNotetypes, addNote, checkDraft, loadNote, saveNote, type NotetypeInfo } from "../../engine/notes";
  import Page from "../ui/Page.svelte";
  import { nav } from "../nav.svelte";

  let {
    noteId,
    front = "",
    back = "",
    cloze = false,
    source = "",
    picture = "",
    append = "",
    masksText = "",
    preview = "",
    table = false,
  }: {
    noteId?: bigint;
    front?: string;
    back?: string;
    cloze?: boolean;
    source?: string;
    picture?: string;
    append?: string;
    masksText?: string;
    preview?: string;
    table?: boolean;
  } = $props();
  onDestroy(() => {
    if (preview) URL.revokeObjectURL(preview);
  });
  let types = $state<NotetypeInfo[]>([]),
    decks = $state<Awaited<ReturnType<typeof listDeckNames>>>([]);
  let deck = $state(""),
    kind = $state(""),
    tags = $state(""),
    name = $state(""),
    busy = $state(false),
    error = $state(""),
    status = $state("");
  let fields = $state<string[]>([]),
    originals: string[] = [],
    initial: string[] = [];
  let type = $derived(types.find((t) => String(t.id) === kind));
  let area = $state<HTMLTextAreaElement>();
  function plain(html: string) {
    return html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }
  function encode(s: string) {
    return s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\n", "<br>");
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    error = "";
    status = "";
    try {
      await fn();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
    }
  }
  async function refresh() {
    decks = await listDeckNames();
    if (!decks.length) decks = [{ id: 1n, name: "Default" }];
    if (!decks.some((d) => String(d.id) === deck)) deck = String(decks[0]?.id ?? "");
  }
  async function init() {
    await refresh();
    if (kind) return;
    types = await listNotetypes();
    const note = noteId ? await loadNote(noteId) : undefined;
    const selected = note
      ? types.find((t) => t.id === note.notetypeId)
      : (types.find((t) => t.name === (cloze ? "Cloze" : "Basic")) ??
        types.find((t) => t.isCloze === cloze && t.fields.length === 2));
    if (!selected) throw Error("No compatible note type.");
    kind = String(selected.id);
    originals = note?.fields ?? [];
    initial = originals.map(plain);
    fields = note ? [...initial] : selected.fields.map((_, i) => [front, back][i] ?? "");
    if (append) fields[Math.min(1, fields.length - 1)] += "\n" + append;
    tags = (note?.tags ?? []).join(" ");
  }
  $effect(() => {
    if (nav.tab === "add" || noteId || source) untrack(() => void run(init));
  });
  async function manage(action: string) {
    const id = BigInt(deck);
    if (action === "delete") {
      const count = await deckCardCount(id);
      if (
        !confirm(
          "Delete " + decks.find((d) => d.id === id)?.name + " and its subdecks, including " + count + " cards?",
        )
      )
        return;
      await deleteDecks([id]);
    } else if (action === "new") deck = String(await createDeck(name.trim()));
    else await renameDeck(id, name.trim());
    name = "";
    await refresh();
  }
  function mask() {
    if (!area) return;
    const a = area.selectionStart,
      b = area.selectionEnd;
    if (a === b) {
      error = "Select words in the first field to hide.";
      return;
    }
    const n = 1 + Math.max(0, ...Array.from(fields[0].matchAll(/{{c(\d+)::/g), (m) => Number(m[1])));
    fields[0] = fields[0].slice(0, a) + "{{c" + n + "::" + fields[0].slice(a, b) + "}}" + fields[0].slice(b);
    error = "";
  }
  async function save() {
    if (!type) return;
    const values = type.fields.map((_, i) => {
      const value = fields[i] ?? "";
      if (noteId && initial[i] === value) return originals[i];
      if (noteId && append && value.startsWith(initial[i]))
        return originals[i] + encode(value.slice(initial[i].length));
      if (noteId && /<(?!br\b)[a-z]/i.test(originals[i])) return value.replaceAll("\n", "<br>");
      return encode(value);
    });
    if (table)
      values[1] =
        '<table border="1">' +
        fields[1]
          .split("\n")
          .map(
            (row) =>
              "<tr>" +
              row
                .split("\t")
                .map((c) => "<td>" + encode(c) + "</td>")
                .join("") +
              "</tr>",
          )
          .join("") +
        "</table>";
    if (picture && !masksText) values[0] += '<br><img src="' + picture + '">';
    const draft = {
      fields: values,
      deckId: BigInt(deck),
      notetypeId: type.id,
      tags: tags.trim().split(/\s+/).filter(Boolean),
    };
    if (source) draft.tags.push(source);
    if (masksText) {
      const io = types.find((t) => t.name === "Image Occlusion" && t.fields.length === 5);
      if (!io) throw Error("Image Occlusion note type missing.");
      draft.notetypeId = io.id;
      draft.fields = [masksText, '<img src="' + picture + '">', values[0], values[1], ""];
    }
    const check = await checkDraft(draft);
    if (check === "duplicate") {
      if (!noteId && !confirm("Duplicate first field. Add anyway?")) return;
    } else if (check !== "ok")
      throw Error(check === "missingCloze" ? "Select text and tap Hide selection." : check);
    if (noteId) await saveNote(noteId, values, draft.tags);
    else await addNote(draft);
    if (noteId || source || picture) {
      nav.pop();
      if (append) nav.pop();
      return;
    }
    fields = type.fields.map(() => "");
    status = "Saved to " + decks.find((d) => String(d.id) === deck)?.name;
  }
</script>

<Page title={noteId ? "Edit note" : "Add"} large={!noteId && !source}>
  <div class="work">
    {#if error}<p role="alert">{error}</p>{/if}
    {#if status}<p role="status">{status}</p>{/if}
    <fieldset disabled={busy}>
      {#if !noteId}
        <label
          >Deck<select bind:value={deck}
            >{#each decks as d}<option value={String(d.id)}>{d.name}</option>{/each}</select
          ></label
        >
        <details>
          <summary>Manage decks</summary>
          <input placeholder="Deck name" bind:value={name} />
          <div class="line">
            <button disabled={!name.trim()} onclick={() => run(() => manage("new"))}>Create</button><button
              disabled={!name.trim() || !deck}
              onclick={() => run(() => manage("rename"))}>Rename</button
            ><button class="danger" disabled={!deck || deck === "1"} onclick={() => run(() => manage("delete"))}
              >Delete</button
            >
          </div>
        </details>
      {/if}
      {#if preview}<img src={preview} alt="Card preview" />{/if}
      {#if masksText}<h2>Image Occlusion</h2>{:else}<label
          >Note type<select disabled={!!noteId || table || !!picture} bind:value={kind}
            >{#each types as t}{#if noteId || t.fields.length === 2}<option value={String(t.id)}>{t.name}</option
                >{/if}{/each}</select
          ></label
        >{/if}
      {#each type?.fields ?? [] as label, i}
        {#if i === 0}<label
            >{masksText ? "Header" : label}<textarea dir="auto" bind:this={area} bind:value={fields[i]}
            ></textarea></label
          >
          {#if type?.isCloze}<button onmousedown={(e) => e.preventDefault()} onclick={mask}>Hide selection</button
            >{/if}
        {:else}<label
            >{masksText ? "Back extra" : label}<textarea dir="auto" bind:value={fields[i]}></textarea></label
          >{/if}
      {/each}
      {#if picture}<small>Attached · {picture}</small>{/if}
      <label>Tags<input placeholder="Separate with spaces" bind:value={tags} /></label>
      <button class="primary" disabled={!type || (!deck && !noteId)} onclick={() => run(save)}
        >{busy ? "Working…" : "Save"}</button
      >
    </fieldset>
  </div>
</Page>
