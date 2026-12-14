<script lang="ts">
  import { onMount } from "svelte";
  import Page from "../ui/Page.svelte";
  import { books, type Lecture } from "../../library/store";
  import { updates } from "../update.svelte";
  import { nav } from "../nav.svelte";
  let { incoming }: { incoming?: File } = $props();
  let directory = $state<HTMLInputElement>();
  let list = $state<Lecture[]>([]),
    folder = $state(""),
    progress = $state(""),
    error = $state(""),
    busy = $state(false);
  let picker: HTMLInputElement;
  async function refresh() {
    list = await books();
  }
  onMount(() => {
    if (incoming) {
      void add([incoming]);
      return;
    }
    refresh().catch((e) => (error = String(e)));
  });
  async function add(files: (File | string)[]) {
    if (busy) return;
    if (!files.length) {
      error = "No PDF files selected.";
      return;
    }
    busy = true;
    error = "";
    progress = "Reading file…";
    updates.hold("pdf", true);
    try {
      const { processLecture } = await import("../../library/pdf");
      for (const file of files) {
        try {
          await processLecture(
            file,
            typeof file === "string"
              ? folder.trim()
              : file.webkitRelativePath?.split("/").slice(0, -1).join("/") || folder.trim(),
            (m) => (progress = m),
          );
        } catch (e) {
          error += String(e) + " ";
        }
        await refresh();
      }
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
      progress = "";
      updates.hold("pdf", false);
    }
  }
</script>

<Page title="Library">
  <div class="work">
    <section>
      <h2>Lectures</h2>
      <small>PDF files stay on this device. Select one or more from Files.</small>
      <input aria-label="Folder" placeholder="Folder · optional" bind:value={folder} disabled={busy} />
      <input
        hidden
        bind:this={picker}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        onchange={(e) => {
          void add(Array.from(e.currentTarget.files ?? []));
          e.currentTarget.value = "";
        }}
      />
      {#if "webkitdirectory" in HTMLInputElement.prototype}
        <input
          hidden
          bind:this={directory}
          type="file"
          webkitdirectory
          onchange={(e) => {
            void add(Array.from(e.currentTarget.files ?? []).filter((f) => /\.pdf$/i.test(f.name)));
            e.currentTarget.value = "";
          }}
        />
        <button disabled={busy} onclick={() => directory?.click()}>Import folder</button>
      {/if}
      <button class="primary" disabled={busy} onclick={() => picker.click()}>Import PDF</button>
      {#if progress}<p role="status">{progress}</p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
    </section>
    {#each [...new Set(list.map((b) => b.folder))].sort() as group}
      <section>
        <h2>{group || "Unfiled"}</h2>
        {#each list.filter((b) => b.folder === group) as b}
          <button
            disabled={busy}
            onclick={() =>
              b.done === b.count ? nav.push({ name: "reader", props: { id: b.id, title: b.name } }) : add([b.id])}
            >{b.done === b.count ? b.name : "Resume · " + b.name} · {b.done}/{b.count}</button
          >
        {/each}
      </section>
    {/each}
  </div>
</Page>
