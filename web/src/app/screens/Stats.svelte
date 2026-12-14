<script lang="ts">
  import { studiedToday, countCards, deckTree, type DeckNode } from "../../engine/decks";
  import { nav } from "../nav.svelte";
  import Page from "../ui/Page.svelte";
  import { untrack } from "svelte";
  let today = $state(""),
    decks = $state<DeckNode[]>([]),
    error = $state(""),
    totals = $state<number[]>([]);
  async function refresh() {
    try {
      today = await studiedToday();
      decks = await deckTree();
      const counts = [];
      for (const q of ["", "is:new", "is:learn", "is:review", "is:suspended"]) counts.push(await countCards(q));
      totals = counts;
    } catch (e) {
      error = String(e);
    }
  }
  $effect(() => {
    if (nav.tab === "stats") untrack(() => void refresh());
  });
</script>

<Page title="Stats" large
  ><div class="work">
    <section>
      <h2>Today</h2>
      <p>{today}</p>
    </section>
    {#if error}<p role="alert">{error}</p>{/if}
    <section>
      <h2>Collection</h2>
      {#each totals as count, i}<div class="row">
          <span>{["Total cards", "New", "Learning", "Review", "Suspended"][i]}</span><strong>{count}</strong>
        </div>
        <progress value={count} max={totals[0] || 1}></progress>{/each}
    </section>
    <section>
      <h2>Remaining today</h2>
      {#each decks as d}<div class="row">
          <strong>{d.name}</strong><span>{d.newCount + d.learnCount + d.reviewCount}</span>
        </div>
        <small>{d.newCount} new · {d.learnCount} learning · {d.reviewCount} review</small>{:else}<small
          >Nothing scheduled</small
        >{/each}
    </section>
  </div></Page
>

<style>
  .row {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  progress {
    width: 100%;
    height: 7px;
    accent-color: var(--tint);
  }
</style>
