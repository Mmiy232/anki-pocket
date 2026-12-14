<script lang="ts">
  import { nav } from "../nav.svelte";
  let { rows, source }: { rows: string[][]; source: string } = $props();
  let skipRows = $state<number[]>([]),
    skipCols = $state<number[]>([]);
  const toggle = (a: number[], i: number) => (a.includes(i) ? a.filter((j) => j !== i) : [...a, i]);
  function make() {
    const back = rows
      .filter((_, i) => !skipRows.includes(i))
      .map((row) => row.filter((_, j) => !skipCols.includes(j)).join("\t"))
      .join("\n");
    nav.push({ name: "editor", props: { title: "Table", back, source, table: true } });
  }
</script>

<section>
  <h2>Table</h2>
  <small>Tap a row or column number to exclude it.</small>
  <div style="overflow:auto">
    <table>
      <thead
        ><tr
          ><th></th>{#each rows[0] as _, j}<th
              ><button class:off={skipCols.includes(j)} onclick={() => (skipCols = toggle(skipCols, j))}
                >{j + 1}</button
              ></th
            >{/each}</tr
        ></thead
      >
      <tbody
        >{#each rows as row, i}<tr class:off={skipRows.includes(i)}
            ><th><button onclick={() => (skipRows = toggle(skipRows, i))}>{i + 1}</button></th
            >{#each row as cell, j}<td class:off={skipCols.includes(j)}>{cell}</td>{/each}</tr
          >{/each}</tbody
      >
    </table>
  </div>
  <button disabled={skipRows.length === rows.length || skipCols.length === rows[0].length} onclick={make}
    >Make table card</button
  >
</section>

<style>
  .off {
    opacity: 0.35;
  }
  td {
    padding: 6px;
    border-bottom: 1px solid var(--separator);
  }
</style>
