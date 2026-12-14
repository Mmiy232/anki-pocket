<script lang="ts">
  // The Decks tab: every deck with today's new / learning / due counts, subdecks
  // indented under a disclosure triangle, the studied-today line, and Import (a file
  // from the Files app, imported in ImportSheet). Tapping a deck opens its Study screen.
  // The list reloads whenever the screen comes back into view.
  import { onMount, untrack } from "svelte";
  import { deckTree, setCollapsed, studiedToday, type DeckNode } from "../../engine/decks";
  import { nav } from "../nav.svelte";
  import { askPersistentStorage } from "../persist";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import List from "../ui/List.svelte";
  import Page from "../ui/Page.svelte";
  import Spinner from "../ui/Spinner.svelte";
  import ImportSheet from "./ImportSheet.svelte";

  /** What the file picker offers: Anki packages; iOS Files may label them as zip or plain data. */
  const ACCEPT = ".apkg,.colpkg,.pdf,application/pdf,application/zip,application/octet-stream";

  /** A shown row: a deck whose parents are all expanded. */
  type DeckRow = { node: DeckNode; fullName: string; parent: boolean };

  let tree = $state<DeckNode[] | undefined>();
  let studied = $state("");
  let loadError = $state<string | undefined>();
  let input = $state<HTMLInputElement>();
  let importer = $state<ReturnType<typeof ImportSheet>>();

  const rows = $derived(flatten(tree ?? []));
  const anyParent = $derived(rows.some((row) => row.parent));
  /** The Decks screen is what the user sees: its tab is selected and nothing is pushed on it. */
  const onTop = $derived(nav.tab === "decks" && nav.stack("decks").length === 1);

  function flatten(nodes: DeckNode[], prefix = "", out: DeckRow[] = []): DeckRow[] {
    for (const node of nodes) {
      const fullName = prefix + node.name;
      out.push({ node, fullName, parent: node.children.length > 0 });
      if (!node.collapsed) {
        flatten(node.children, `${fullName}::`, out);
      }
    }
    return out;
  }

  /** Loads (again) the tree and the studied-today line; a newer load wins over an older one. */
  let loads = 0;
  async function refresh(): Promise<void> {
    const load = ++loads;
    try {
      const [nextTree, nextStudied] = await Promise.all([deckTree(), studiedToday()]);
      if (load === loads) {
        tree = nextTree;
        studied = nextStudied;
        loadError = undefined;
      }
      if (nextTree.length > 0) {
        // The collection has decks to keep: ask once per launch (not only after an import).
        void askPersistentStorage();
      }
    } catch (e) {
      if (load === loads) {
        loadError = e instanceof Error ? e.message : String(e);
      }
    }
  }

  // First load, and again each time the screen comes back (back from Study, tab selected).
  $effect(() => {
    if (onTop) {
      untrack(() => void refresh());
    }
  });

  onMount(() => {
    // Back to the app from another one (or the Home Screen): the day may have rolled over.
    const onVisible = () => {
      if (document.visibilityState === "visible" && untrack(() => onTop)) {
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  });

  async function toggle(node: DeckNode): Promise<void> {
    const collapsed = !node.collapsed;
    node.collapsed = collapsed;
    try {
      await setCollapsed(node.id, collapsed);
    } catch (e) {
      console.error("could not change the deck's collapse state:", e);
      void refresh();
    }
  }

  function study(node: DeckNode): void {
    nav.push({ name: "study", props: { deckId: node.id, title: node.name } });
  }

  function pick(): void {
    input?.click();
  }

  function onpicked(): void {
    const file = input?.files?.[0];
    if (input) {
      // So that picking the same file again fires `change` again.
      input.value = "";
    }
    if (file) {
      if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
        nav.push({name:"library",props:{title:"Library",incoming:file}});
        return;
      }
      void importer?.run(file);
    }
  }
</script>

<Page title="Decks" large>
  {#snippet trailing()}
    <Button variant="plain" onclick={()=>nav.push({name:'library',props:{title:'Library'}})}>Library</Button>
    <Button variant="plain" onclick={pick}>Import</Button>
  {/snippet}

  <div class="state" data-decks-state={tree === undefined && !loadError ? "loading" : "loaded"}>
    {#if loadError}
      <div class="empty">
        <p class="message">Couldn't load your decks</p>
        <p class="detail">{loadError}</p>
        <div class="action"><Button variant="tinted" onclick={() => void refresh()}>Try again</Button></div>
      </div>
    {:else if tree === undefined}
      <div class="loading"><Spinner label="Loading decks" /></div>
    {:else if rows.length === 0}
      <div class="empty">
        <div class="glyph"><Icon name="decks" size={44} weight={1.4} /></div>
        <p class="message">No decks yet</p>
        <p class="detail">Create cards from a PDF lecture, add your own notes or import an Anki deck (.apkg).</p>
        <div class="action"><Button onclick={()=>nav.push({name:'library',props:{title:'Library'}})}>Open lectures</Button></div>
        <Button variant="plain" onclick={pick}>Import</Button>
      </div>
    {:else}
      <List>
        {#each rows as row (row.node.id)}
          {@const node = row.node}
          <li
            class="deck"
            class:with-slot={anyParent}
            data-deck={row.fullName}
            data-deck-id={String(node.id)}
            style="--level: {node.level - 1}"
          >
            {#if row.parent}
              <button
                type="button"
                class="disclosure"
                aria-expanded={!node.collapsed}
                aria-label="{node.collapsed ? 'Expand' : 'Collapse'} {node.name}"
                onclick={() => void toggle(node)}
              >
                <span class="chevron" class:expanded={!node.collapsed}>
                  <Icon name="chevron-right" size={14} weight={2.8} />
                </span>
              </button>
            {/if}
            <button type="button" class="deck-button chrome" onclick={() => study(node)}>
              <span class="name" dir="auto">{node.name}</span>
              <span class="counts">
                <span class="count new" class:zero={node.newCount === 0} data-count="new"
                  >{node.newCount}<span class="visually-hidden">{" new"}</span></span
                >
                <span class="count learn" class:zero={node.learnCount === 0} data-count="learn"
                  >{node.learnCount}<span class="visually-hidden">{" learning"}</span></span
                >
                <span class="count due" class:zero={node.reviewCount === 0} data-count="due"
                  >{node.reviewCount}<span class="visually-hidden">{" due"}</span></span
                >
              </span>
            </button>
          </li>
        {/each}
      </List>
      <p class="footer" data-testid="studied-today">{studied}</p>
    {/if}
  </div>
</Page>

<input
  bind:this={input}
  class="visually-hidden"
  type="file"
  accept={ACCEPT}
  tabindex="-1"
  aria-hidden="true"
  onchange={onpicked}
/>
<ImportSheet bind:this={importer} onimported={() => void refresh()} />

<style>
  .state {
    padding-top: 8px;
  }

  .loading {
    display: flex;
    justify-content: center;
    padding-top: 18vh;
  }

  /* --- A deck row ------------------------------------------------------------- */

  .deck {
    /* Where the name starts: 16 px, plus 20 px per level, plus the disclosure slot. */
    --indent: calc(16px + var(--level) * 20px);
    --name-x: var(--indent);
    position: relative;
    display: flex;
    align-items: stretch;
  }

  .deck.with-slot {
    --name-x: calc(var(--indent) + 28px);
  }

  /* Hairline between rows, starting under the name, as on iOS. */
  .deck:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: var(--name-x);
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .deck:has(> .deck-button:active) {
    background: var(--bg-grouped-cell-pressed);
  }

  .disclosure {
    position: absolute;
    z-index: 1;
    top: 0;
    bottom: 0;
    /* A 44 px target, centred on the triangle (which sits in the 28 px slot). */
    left: calc(var(--indent) - 8px);
    width: 44px;
    display: flex;
    align-items: center;
    padding-left: 8px;
    color: var(--label-tertiary);
  }

  .chevron {
    display: block;
    width: 14px;
    height: 14px;
    transition: transform 200ms var(--ease-ios);
  }

  .chevron.expanded {
    transform: rotate(90deg);
  }

  .deck-button {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--touch);
    padding: 11px 16px 11px var(--name-x);
    text-align: left;
    color: var(--label);
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .counts {
    display: flex;
    gap: 4px;
    font: 500 15px/20px var(--font);
    letter-spacing: -0.24px;
    font-variant-numeric: tabular-nums;
  }

  .count {
    min-width: 30px;
    text-align: right;
  }

  .new {
    color: var(--tint);
  }

  .learn {
    color: var(--red);
  }

  .due {
    color: var(--green);
  }

  .count.zero {
    font-weight: 400;
    color: var(--label-tertiary);
  }

  .footer {
    margin: -28px 32px 0;
    font: 400 13px/18px var(--font);
    letter-spacing: -0.08px;
    color: var(--label-secondary);
  }

  /* --- Empty and error states ---------------------------------------------------- */

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 14vh 32px 0;
    text-align: center;
  }

  .glyph {
    color: var(--label-tertiary);
    margin-bottom: 14px;
  }

  .message {
    margin: 0;
    font: 600 20px/25px var(--font-display);
    letter-spacing: 0.38px;
    color: var(--label-secondary);
  }

  .detail {
    margin: 8px 0 0;
    max-width: 300px;
    font-size: 15px;
    line-height: 20px;
    letter-spacing: -0.24px;
    color: var(--label-secondary);
    overflow-wrap: anywhere;
  }

  .action {
    margin-top: 24px;
  }
</style>
