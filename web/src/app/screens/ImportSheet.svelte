<script lang="ts" module>
  /** Persistent storage is asked for once, after the first import that worked. */
  let persistAsked = false;

  /**
   * Asks the browser to keep the collection when space runs low (iOS may otherwise
   * evict a site's storage). Failure changes nothing: the import already worked.
   */
  async function askPersistentStorage(): Promise<void> {
    if (persistAsked) {
      return;
    }
    persistAsked = true;
    try {
      if (navigator.storage?.persist && !(await navigator.storage.persisted?.())) {
        await navigator.storage.persist();
      }
    } catch (e) {
      console.warn("could not ask for persistent storage:", e);
    }
  }
</script>

<script lang="ts">
  // The import sheet: copies the picked file into the engine (progress in bytes), then
  // shows "Importing…" while the engine imports it, then the result or the error.
  // It cannot be closed while the import runs, and no update reloads the page meanwhile.
  // The parent starts it with `run(file)`.
  import { importPackage, type ImportProgress, type ImportResult } from "../../engine/importer";
  import { formatBytes, plural } from "../format";
  import Icon from "../ui/Icon.svelte";
  import Sheet from "../ui/Sheet.svelte";
  import Spinner from "../ui/Spinner.svelte";
  import { updates } from "../update.svelte";

  let { onimported }: { /** Called after a successful import (the deck list reloads). */ onimported: (result: ImportResult) => void } =
    $props();

  type Status =
    | { kind: "copy"; done: number; total: number }
    | { kind: "import" }
    | { kind: "done"; result: ImportResult }
    | { kind: "failed"; message: string };

  let open = $state(false);
  let fileName = $state("");
  let status = $state<Status>({ kind: "copy", done: 0, total: 0 });
  const busy = $derived(status.kind === "copy" || status.kind === "import");

  // While the import runs no update may reload the page (it would stop the engine in
  // the middle of it): the update banner hides.
  $effect(() => {
    updates.hold("import", open && busy);
    return () => updates.hold("import", false);
  });

  /** Opens the sheet and imports `file`. Resolves when the import has ended, either way. */
  export async function run(file: File): Promise<void> {
    fileName = file.name;
    status = { kind: "copy", done: 0, total: file.size };
    open = true;
    try {
      const result = await importPackage(file, onProgress);
      status = { kind: "done", result };
      onimported(result);
      void askPersistentStorage();
    } catch (e) {
      // NotAnkiPackageError's message is written for the user; engine errors are shown as they are.
      status = { kind: "failed", message: e instanceof Error ? e.message : String(e) };
    }
  }

  function onProgress(p: ImportProgress): void {
    if (p.phase === "copy") {
      status = { kind: "copy", done: p.done, total: p.total };
    } else if (p.done < p.total) {
      status = { kind: "import" };
    }
  }
</script>

<Sheet {open} title="Import" closable={!busy} onclose={() => (open = false)}>
  <div class="content">
    <p class="file" dir="auto">{fileName}</p>
    <div class="status" data-testid="import-status" role="status">
      {#if status.kind === "copy"}
        <div
          class="bar"
          role="progressbar"
          aria-label="Copying"
          aria-valuemin={0}
          aria-valuemax={status.total}
          aria-valuenow={status.done}
          aria-valuetext="{formatBytes(status.done)} of {formatBytes(status.total)}"
        >
          <div class="fill" style="width: {status.total ? (100 * status.done) / status.total : 0}%"></div>
        </div>
        <p class="line">Copying… {formatBytes(status.done)} of {formatBytes(status.total)}</p>
      {:else if status.kind === "import"}
        <Spinner label="Importing" />
        <p class="line">Importing…</p>
      {:else if status.kind === "done"}
        <span class="mark ok"><Icon name="check" size={30} weight={2.4} /></span>
        <p class="headline">Imported</p>
        <p class="line">
          {plural(status.result.notesAdded, "note")} added, {status.result.notesUpdated} updated
        </p>
      {:else}
        <span class="mark failed"><Icon name="alert" size={30} weight={2} /></span>
        <p class="headline">Couldn't import</p>
        <p class="line">{status.message}</p>
      {/if}
    </div>
  </div>
</Sheet>

<style>
  .content {
    padding: 4px 24px 32px;
    text-align: center;
  }

  .file {
    margin: 0 0 20px;
    font: 400 15px/20px var(--font);
    letter-spacing: -0.24px;
    color: var(--label-secondary);
    overflow-wrap: anywhere;
  }

  .status {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    min-height: 96px;
  }

  .bar {
    width: 100%;
    max-width: 320px;
    height: 4px;
    margin-top: 10px;
    border-radius: 2px;
    overflow: hidden;
    background: var(--fill);
  }

  .fill {
    height: 100%;
    border-radius: 2px;
    background: var(--tint);
    transition: width 120ms linear;
  }

  .headline {
    margin: 0;
    font: 600 20px/25px var(--font-display);
    letter-spacing: 0.38px;
  }

  .line {
    margin: 0;
    max-width: 320px;
    font: 400 15px/20px var(--font);
    letter-spacing: -0.24px;
    color: var(--label-secondary);
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
  }

  .mark {
    display: grid;
    place-items: center;
    width: 52px;
    height: 52px;
    border-radius: 50%;
  }

  .ok {
    color: var(--green);
    background: color-mix(in srgb, var(--green) 15%, transparent);
  }

  .failed {
    color: var(--red);
    background: color-mix(in srgb, var(--red) 15%, transparent);
  }
</style>
