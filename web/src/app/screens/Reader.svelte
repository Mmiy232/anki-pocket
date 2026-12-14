<script lang="ts">
  import { onMount } from "svelte";
  import { nav } from "../nav.svelte";
  import { sourceTag } from "../../library/source";
  import TableCard from "./TableCard.svelte";
  import { tables } from "../../library/tables";
  import Region from "./Region.svelte";
  import Page from "../ui/Page.svelte";
  import { book, sheet, find, remember, type Lecture, type Sheet, type Run } from "../../library/store";
  let { id, title, start }: { id: string; title: string; start?: number } = $props();
  let info = $state<Lecture>(),
    data = $state.raw<Sheet>(),
    url = $state(""),
    n = $state(1),
    zoom = $state(1);
  let query = $state(""),
    hits = $state<number[]>([]),
    error = $state(""),
    selected = $state(""),
    reading = $state(false),
    loading = $state(false);
  let region = $state(false);
  const detected = $derived(data ? tables(data.runs) : []);
  const source = $derived(sourceTag(id, n));
  function make(mode: string) {
    if (mode === "append") {
      nav.push({ name: "choose", props: { title: "Choose note", append: selected, source } });
      return;
    }
    const front = mode === "cloze" || mode === "front" ? selected : "";
    nav.push({
      name: "editor",
      props: { title: "New card", front, back: front ? "" : selected, cloze: mode === "cloze", source },
    });
  }
  let layer = $state<HTMLDivElement>(),
    scroller = $state<HTMLDivElement>();
  const ctx = document.createElement("canvas").getContext("2d")!;
  function style(r: Run, w: number) {
    ctx.font = r.size + "px Arial";
    const scale = r.width / (ctx.measureText(r.text).width || 1);
    return (
      "left:" +
      (r.x / w) * 100 +
      "%;top:" +
      (r.y / data!.height) * 100 +
      "%;font-size:" +
      (r.size / w) * 100 +
      "cqw;transform:rotate(" +
      r.angle +
      "rad) translateY(-82%) scaleX(" +
      scale +
      ")"
    );
  }
  async function show(page: number) {
    if (!info || loading || page < 1 || page > info.count) return;
    region = false;
    loading = true;
    selected = "";
    error = "";
    try {
      const item = await sheet(id, page);
      if (!item) throw Error("Page unavailable");
      if (url) URL.revokeObjectURL(url);
      data = item;
      url = URL.createObjectURL(item.preview);
      n = page;
      scroller?.scrollTo(0, 0);
      info.last = n;
      await remember(info);
    } catch (e) {
      error = String(e);
    } finally {
      loading = false;
    }
  }
  onMount(() => {
    book(id)
      .then((b) => {
        if (!b) throw Error("Import the original PDF to open this source.");
        info = b;
        return show(start ?? b.last);
      })
      .catch((e) => (error = String(e)));
    return () => URL.revokeObjectURL(url);
  });
  function capture() {
    const s = document.getSelection();
    if (s && !s.isCollapsed && layer?.contains(s.anchorNode) && layer.contains(s.focusNode))
      selected = s.toString().trim();
  }
  async function search() {
    try {
      hits = query.trim() && info ? await find(info, query.trim()) : [];
      if (hits.length) await show(hits[0]);
      else error = "No matches";
    } catch (e) {
      error = String(e);
    }
  }
</script>

<svelte:document onselectionchange={capture} />
<Page title="Reader">
  <div class="work reader">
    <small>{title}</small>
    <form
      class="line"
      onsubmit={(e) => {
        e.preventDefault();
        void search();
      }}
    >
      <input aria-label="Search lecture" type="search" placeholder="Search lecture" bind:value={query} /><button
        >Search</button
      >
    </form>
    {#if hits.length}<div class="line">
        {#each hits as hit}<button onclick={() => show(hit)}>{hit}</button>{/each}
      </div>{/if}
    {#if info}
      <div class="line">
        <button aria-label="Previous page" disabled={n <= 1 || loading} onclick={() => show(n - 1)}>‹</button>
        <select aria-label="Page" value={n} onchange={(e) => show(Number(e.currentTarget.value))}
          >{#each Array(info.count) as _, i}<option value={i + 1}>{i + 1} / {info.count}</option>{/each}</select
        >
        <button aria-label="Next page" disabled={n === info.count || loading} onclick={() => show(n + 1)}>›</button
        >
        <button onclick={() => (zoom = zoom === 1 ? 1.5 : zoom === 1.5 ? 2 : 1)}>{zoom}×</button>
        <button
          onclick={() => {
            reading = !reading;
            selected = "";
          }}>{reading ? "Page view" : "Text"}</button
        >
      </div>
    {/if}
    {#if error}<p role="alert">{error}</p>{/if}
    {#if data}
      {#if region}
        <Region {url} {source} close={() => (region = false)} />
      {:else}
        <div class="scroll" bind:this={scroller}>
          <div class="paper" style:width={zoom * 100 + "%"}>
            {#if !reading}<img src={url} alt={"Page " + n} draggable="false" />{/if}
            <div class:overlay={!reading} class="selectable" bind:this={layer}>
              {#if reading}{data.text}{:else}
                {#each data.runs as run}<span
                    dir={run.dir === "rtl" ? "rtl" : "ltr"}
                    style={style(run, data.width)}>{run.text}{run.eol ? "\n" : ""}</span
                  >{/each}
              {/if}
            </div>
          </div>
        </div>
        {#if !data.text.trim()}<small>Image-only page. No selectable text.</small>{/if}
        {#if selected}<section class="selection">
            <small>Selection</small>
            <p dir="auto">{selected}</p>
            <div class="line">
              <button class="primary" onclick={() => make("back")}>Basic · Back</button><button
                onclick={() => make("front")}>Basic · Front</button
              ><button onclick={() => make("cloze")}>Cloze</button>
            </div>
            <button onclick={() => make("append")}>Add to existing note</button>
          </section>{/if}
        {#key n}{#each detected as rows}<TableCard {rows} {source} />{/each}{/key}
        <button onclick={() => (region = true)}>Select area · Image / Table</button>
      {/if}
    {/if}
  </div>
</Page>

<style>
  .selection p {
    max-height: 6em;
    overflow: auto;
  }
  .reader {
    padding: 8px;
    gap: 9px;
  }
  .reader .line {
    flex-wrap: nowrap;
    gap: 5px;
  }
  .reader .line:has(> button:nth-child(6)) {
    flex-wrap: wrap;
  }
  .reader select {
    width: 86px;
    padding: 8px;
  }
  .scroll {
    overflow: auto;
    max-height: 60dvh;
    border-radius: 9px;
    box-shadow: 0 2px 12px #0001;
  }
  .paper {
    container-type: inline-size;
    position: relative;
    background: white;
    color: #16181c;
  }
  .paper img {
    width: 100%;
    display: block;
    pointer-events: none;
  }
  .selectable,
  .selectable span {
    user-select: text;
    -webkit-user-select: text;
    cursor: text;
  }
  .selectable {
    white-space: pre-wrap;
    line-height: 1.65;
    padding: 18px;
    overflow-wrap: anywhere;
  }
  .overlay {
    position: absolute;
    inset: 0;
    padding: 0;
    overflow: hidden;
  }
  .overlay span {
    position: absolute;
    white-space: pre;
    line-height: 1;
    font-family: Arial, sans-serif;
    transform-origin: 0 0;
    color: transparent;
  }
  .overlay span::selection {
    background: #1579ff50;
    color: transparent;
  }
</style>
