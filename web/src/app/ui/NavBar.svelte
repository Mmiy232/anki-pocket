<script lang="ts">
  // The navigation bar of a screen, iOS style: a back button labelled with the screen
  // below, and either a large title under the bar (that the small bar title replaces
  // once the content scrolls under it) or a small title in the bar.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { getScreenContext } from "./screen-context";

  let {
    title,
    large = false,
    scrolled = false,
    trailing,
  }: {
    title: string;
    /** Large title (a tab's first screen) instead of a small one in the bar. */
    large?: boolean;
    /** The content is scrolled under the bar: show the bar's background and small title. */
    scrolled?: boolean;
    /** Buttons at the right end of the bar. */
    trailing?: Snippet;
  } = $props();

  const screen = getScreenContext();
</script>

<header class="nav-bar chrome" class:scrolled class:large>
  <div class="row">
    <div class="leading">
      {#if screen?.backLabel !== undefined}
        <button type="button" class="back" onclick={() => screen.back()}>
          <Icon name="chevron-left" size={23} weight={2.4} />
          <span class="back-label">{screen.backLabel}</span>
        </button>
      {/if}
    </div>
    {#if large}
      <div class="title" aria-hidden="true">{title}</div>
    {:else}
      <h1 class="title">{title}</h1>
    {/if}
    <div class="trailing">{@render trailing?.()}</div>
  </div>
</header>
{#if large}
  <h1 class="large-title chrome">{title}</h1>
{/if}

<style>
  .nav-bar {
    position: sticky;
    top: 0;
    z-index: 10;
    padding: var(--safe-top) calc(var(--safe-right) + 8px) 0 calc(var(--safe-left) + 8px);
    background: transparent;
    box-shadow: 0 0.5px 0 transparent;
    transition:
      background-color 160ms,
      box-shadow 160ms;
  }

  .nav-bar.scrolled,
  .nav-bar:not(.large) {
    background: var(--bar);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
  }

  .nav-bar.scrolled {
    box-shadow: 0 0.5px 0 var(--bar-hairline);
  }

  .row {
    height: var(--nav-height);
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
  }

  .title {
    margin: 0;
    max-width: 60vw;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font: 600 17px/22px var(--font);
    letter-spacing: -0.41px;
    text-align: center;
  }

  .large .title {
    opacity: 0;
    transition: opacity 160ms;
  }

  .large.scrolled .title {
    opacity: 1;
  }

  .leading {
    justify-self: start;
    min-width: 0;
  }

  .trailing {
    justify-self: end;
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .back {
    display: flex;
    align-items: center;
    gap: 1px;
    min-height: var(--touch);
    max-width: 38vw;
    margin-left: -4px;
    padding-right: 8px;
    color: var(--tint);
  }

  .back:active {
    opacity: 0.4;
  }

  .back-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .large-title {
    margin: 0;
    padding: 2px calc(var(--safe-right) + 16px) 8px calc(var(--safe-left) + 16px);
    font: 700 34px/41px var(--font-display);
    letter-spacing: 0.37px;
  }
</style>
