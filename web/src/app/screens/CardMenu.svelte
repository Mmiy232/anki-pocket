<script lang="ts" module>
  import type { Flag } from "../../engine/card-actions";

  /** Anki's seven flags (1–7), in iOS colours. */
  export const FLAGS: readonly { flag: Exclude<Flag, 0>; name: string; colour: string }[] = [
    { flag: 1, name: "Red", colour: "#ff3b30" },
    { flag: 2, name: "Orange", colour: "#ff9500" },
    { flag: 3, name: "Green", colour: "#34c759" },
    { flag: 4, name: "Blue", colour: "#007aff" },
    { flag: 5, name: "Pink", colour: "#ff2d92" },
    { flag: 6, name: "Turquoise", colour: "#30b0c7" },
    { flag: 7, name: "Purple", colour: "#af52de" },
  ];
</script>

<script lang="ts">
  // The Study screen's card menu (More): flag the card, mark its note, bury or suspend
  // the card or its note, or open the card's info. A choice closes the menu; Study does
  // the work (and shows an error there if it fails).
  import type { Scope } from "../../engine/card-actions";
  import Sheet from "../ui/Sheet.svelte";

  let {
    open,
    flag,
    marked,
    onclose,
    onflag,
    onmark,
    onbury,
    onsuspend,
    onsource,
    oninfo,
  }: {
    open: boolean;
    /** The card's flag now. */
    flag: Flag;
    /** Its note is marked now. */
    marked: boolean;
    onclose: () => void;
    onflag: (flag: Flag) => void;
    onmark: () => void;
    onbury: (scope: Scope) => void;
    onsuspend: (scope: Scope) => void;
    onsource?: () => void;
    oninfo: () => void;
  } = $props();

  /** Closes the menu, then does `action`. */
  function choose(action: () => void): () => void {
    return () => {
      onclose();
      action();
    };
  }
</script>

<Sheet {open} title="Card" {onclose}>
  <section class="group" aria-label="Flag">
    <h3 class="header chrome">Flag</h3>
    <div class="flags">
      <button
        type="button"
        class="flag none"
        aria-label="No Flag"
        aria-pressed={flag === 0}
        onclick={choose(() => onflag(0))}
      ></button>
      {#each FLAGS as { flag: value, name, colour } (value)}
        <button
          type="button"
          class="flag"
          style:--flag={colour}
          aria-label="{name} Flag"
          aria-pressed={flag === value}
          onclick={choose(() => onflag(value))}
        ></button>
      {/each}
    </div>
  </section>

  <ul class="actions">
    <li>
      <button type="button" class="action chrome" onclick={choose(onmark)}>
        <span class="star" class:on={marked} aria-hidden="true">★</span>
        {marked ? "Unmark Note" : "Mark Note"}
      </button>
    </li>
  </ul>
  <ul class="actions">
    <li><button type="button" class="action chrome" onclick={choose(() => onbury("card"))}>Bury Card</button></li>
    <li><button type="button" class="action chrome" onclick={choose(() => onbury("note"))}>Bury Note</button></li>
    <li><button type="button" class="action chrome" onclick={choose(() => onsuspend("card"))}>Suspend Card</button></li>
    <li><button type="button" class="action chrome" onclick={choose(() => onsuspend("note"))}>Suspend Note</button></li>
  </ul>
  <ul class="actions">
    {#if onsource}<li><button type="button" class="action chrome" onclick={choose(onsource)}>Go to source</button></li>{/if}
    <li><button type="button" class="action chrome" onclick={choose(oninfo)}>Card Info</button></li>
  </ul>
</Sheet>

<style>
  .group {
    margin: 0 16px 20px;
  }

  .header {
    margin: 0 16px 7px;
    font: 400 13px/18px var(--font);
    letter-spacing: -0.08px;
    text-transform: uppercase;
    color: var(--label-secondary);
  }

  .flags {
    display: flex;
    justify-content: space-between;
    gap: 6px;
    padding: 10px 12px;
    border-radius: var(--radius-group);
    background: var(--bg-grouped-cell);
  }

  .flag {
    flex: none;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    background: var(--flag);
    box-shadow: inset 0 0 0 0.5px rgba(0, 0, 0, 0.15);
  }

  /* The chosen one: a ring in its own colour. */
  .flag[aria-pressed="true"] {
    box-shadow:
      0 0 0 2px var(--bg-grouped-cell),
      0 0 0 4px var(--flag, var(--label-secondary));
  }

  /* No flag: an empty, struck-through circle. */
  .flag.none {
    background:
      linear-gradient(
        135deg,
        transparent calc(50% - 1px),
        var(--label-secondary) calc(50% - 1px),
        var(--label-secondary) calc(50% + 1px),
        transparent calc(50% + 1px)
      ),
      var(--fill-tertiary);
  }

  .actions {
    list-style: none;
    margin: 0 16px 20px;
    padding: 0;
    border-radius: var(--radius-group);
    overflow: hidden;
    background: var(--bg-grouped-cell);
  }

  .actions li {
    position: relative;
  }

  .actions li:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .action {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: var(--touch);
    padding: 11px 16px;
    text-align: left;
    color: var(--tint);
  }

  .action:active {
    background: var(--bg-grouped-cell-pressed);
  }

  .star {
    width: 22px;
    font-size: 20px;
    line-height: 1;
    text-align: center;
    color: var(--label-tertiary);
  }

  .star.on {
    color: #ffcc00;
  }
</style>
