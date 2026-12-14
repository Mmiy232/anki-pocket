<script lang="ts">
  import { untrack } from "svelte";
  import { getNormalDeck, listDeckNames, saveLimits } from "../../engine/decks";
  import { nav } from "../nav.svelte";
  let list = $state<Awaited<ReturnType<typeof listDeckNames>>>([]),
    id = $state(""),
    fresh = $state<number>(),
    review = $state<number>(),
    busy = $state(false),
    message = $state("");
  async function load(value: string) {
    busy = true;
    message = "";
    try {
      list = await listDeckNames();
      id = value || String(list[0]?.id ?? "");
      if (!id) return;
      const { options } = await getNormalDeck(BigInt(id));
      fresh = options.newLimit;
      review = options.reviewLimit;
    } catch (e) {
      message = String(e);
      id = "";
    } finally {
      busy = false;
    }
  }
  async function save() {
    busy = true;
    try {
      await saveLimits(BigInt(id), fresh, review);
      message = "Limits saved";
    } catch (e) {
      message = String(e);
    } finally {
      busy = false;
    }
  }
  $effect(() => {
    if (nav.tab === "settings") untrack(() => void load(""));
  });
</script>

{#if list.length}<div class="work">
    <fieldset disabled={busy}>
      <h2>Deck options</h2>
      <select aria-label="Deck options" value={id} onchange={(e) => load(e.currentTarget.value)}
        >{#each list as d}<option value={String(d.id)}>{d.name}</option>{/each}</select
      >
      <label
        >New cards per day<input
          type="number"
          inputmode="numeric"
          min="0"
          max="9999"
          placeholder="Use preset"
          bind:value={fresh}
        /></label
      >
      <label
        >Maximum reviews per day<input
          type="number"
          inputmode="numeric"
          min="0"
          max="9999"
          placeholder="Use preset"
          bind:value={review}
        /></label
      >
      <button disabled={!id} onclick={save}>Save limits</button>
      {#if message}<p role="status">{message}</p>{/if}
    </fieldset>
  </div>{/if}
