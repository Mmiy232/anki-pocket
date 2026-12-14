<script lang="ts">
  import { untrack } from "svelte";
  import { loadNote, searchNotes, type LoadedNote } from "../../engine/notes";
  import { sourceOf, openSource } from "../../library/source";
  import { nav } from "../nav.svelte";
  import Page from "../ui/Page.svelte";
  let { append = "", source = "" }: { append?: string; source?: string } = $props();
  let query = $state(""),
    ids = $state<bigint[]>([]),
    notes = $state<LoadedNote[]>([]),
    error = $state(""),
    offset = $state(0);
  let version = 0;
  async function search(start = 0) {
    const token = ++version;
    error = "";
    try {
      const found = await searchNotes(query);
      const rows = await Promise.all(found.slice(start, start + 25).map(loadNote));
      if (token === version) {
        ids = found;
        notes = rows;
        offset = start;
      }
    } catch (e) {
      error = String(e);
    }
  }
  $effect(() => {
    if (nav.current.name === (append ? "choose" : "browse")) untrack(() => void search(offset));
  });
</script>

<Page title={append ? "Choose note" : "Browse"} large={!append}>
  <div class="work">
    <form
      class="line"
      onsubmit={(e) => {
        e.preventDefault();
        void search();
      }}
    >
      <input type="search" placeholder="Search notes or tag:…" bind:value={query} /><button>Search</button>
    </form>
    {#if error}<p role="alert">{error}</p>{/if}
    <small>{ids.length} notes</small>
    {#each notes as note}
      {@const tag = sourceOf(note.tags)}
      <section>
        <p dir="auto">{note.fields[0].replace(/<[^>]+>/g, " ").slice(0, 180) || "Image"}</p>
        <div class="line">
          <button
            onclick={() =>
              nav.push({ name: "editor", props: { title: "Edit", noteId: note.noteId, append, source } })}
            >{append ? "Append to answer" : "Edit"}</button
          >
          {#if tag}<button onclick={() => openSource(tag)}>Go to source</button>{/if}
        </div>
      </section>
    {/each}
    {#if ids.length > 25}<div class="line">
        <button disabled={!offset} onclick={() => search(offset - 25)}>Previous</button><button
          disabled={offset + 25 >= ids.length}
          onclick={() => search(offset + 25)}>Next</button
        >
      </div>{/if}
  </div></Page
>
