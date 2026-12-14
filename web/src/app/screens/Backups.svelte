<script lang="ts">
  import { backupNow, backups, restore } from "../../engine/backup";
  import { updates } from "../update.svelte";
  import { onMount } from "svelte";
  let files = $state<File[]>([]),
    error = $state(""),
    busy = $state(false);
  let dialog: HTMLDialogElement;
  async function run(fn: () => Promise<unknown>) {
    if (busy) return;
    busy = true;
    error = "";
    updates.hold("backup", true);
    dialog.showModal();
    try {
      await fn();
      files = await backups();
    } catch (e) {
      error = String(e);
    } finally {
      busy = false;
      updates.hold("backup", false);
      dialog.close();
    }
  }
  onMount(() => {
    backups()
      .then((f) => (files = f))
      .catch((e) => (error = String(e)));
  });
  async function download(file: File) {
    if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
</script>

<div class="work">
  <section>
    <h2>Collection backups</h2>
    <small>Cards, reviews and media. PDFs are stored separately. Tap a backup to save it to Files.</small>
    <button onclick={() => run(() => backupNow())}>Back up now</button>
    {#each files as f}<button onclick={() => download(f).catch((e) => (error = String(e)))}>{f.name}</button
      >{/each}
    <label
      >Restore collection<input
        type="file"
        accept=".colpkg"
        onchange={(e) => {
          const file = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (file && confirm("Replace all cards and review history? A local backup will be made first."))
            void run(async () => {
              await restore(file);
              location.reload();
            });
        }}
      /></label
    >
    {#if error}<p role="alert">{error}</p>{/if}
    <dialog bind:this={dialog} oncancel={(e) => e.preventDefault()}>Working… Keep this page open.</dialog>
  </section>
</div>
