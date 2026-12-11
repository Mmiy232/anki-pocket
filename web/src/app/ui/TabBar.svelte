<script lang="ts">
  // The bottom tab bar: translucent, above the home indicator. Tapping the selected
  // tab again goes back to its first screen (nav.select).
  import { nav, TABS, type Tab } from "../nav.svelte";
  import { TAB_TITLES } from "../titles";
  import Icon from "./Icon.svelte";

  function onkeydown(event: KeyboardEvent, tab: Tab): void {
    // Arrow keys move between tabs (the ARIA tabs pattern).
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) {
      const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
      nav.select(next);
      document.getElementById(`tab-${next}`)?.focus();
      event.preventDefault();
    }
  }
</script>

<div class="tab-bar chrome" role="tablist" aria-label="Tabs">
  {#each TABS as tab (tab)}
    {@const selected = nav.tab === tab}
    <button
      type="button"
      role="tab"
      id="tab-{tab}"
      aria-selected={selected}
      aria-controls="panel-{tab}"
      tabindex={selected ? 0 : -1}
      class:selected
      onclick={() => nav.select(tab)}
      onkeydown={(event) => onkeydown(event, tab)}
    >
      <span class="glyph"><Icon name={tab} size={tab === "add" ? 27 : 25} weight={selected ? 2.1 : 1.7} /></span>
      <span class="label">{TAB_TITLES[tab]}</span>
    </button>
  {/each}
</div>

<style>
  .tab-bar {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 20;
    display: flex;
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    background: var(--bar);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
    box-shadow: 0 -0.5px 0 var(--bar-hairline);
  }

  button {
    flex: 1;
    min-width: 0;
    height: var(--tab-height);
    min-height: var(--touch);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding-top: 2px;
    color: var(--gray);
    transition: color 120ms;
  }

  button.selected {
    color: var(--tint);
  }

  button:active {
    opacity: 0.6;
  }

  /* A fixed box, so every label sits on the same line whatever the icon's size. */
  .glyph {
    display: grid;
    place-items: center;
    height: 28px;
  }

  .label {
    font-size: 10px;
    line-height: 12px;
    font-weight: 500;
    letter-spacing: 0.1px;
  }
</style>
