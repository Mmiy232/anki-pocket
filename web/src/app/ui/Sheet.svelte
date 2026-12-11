<script lang="ts">
  // A bottom sheet for pickers and menus: slides up over a dimmed screen; tapping the
  // dimmed part, the Done button or Escape closes it (onclose).
  import type { Snippet } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";

  let {
    open,
    title,
    onclose,
    children,
  }: { open: boolean; title?: string; onclose: () => void; children: Snippet } = $props();

  const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1);

  function onkeydown(event: KeyboardEvent): void {
    if (open && event.key === "Escape") {
      onclose();
    }
  }
</script>

<svelte:window {onkeydown} />

{#if open}
  <div class="backdrop" role="presentation" onclick={onclose} transition:fade={{ duration: 200 * motion() }}></div>
  <div
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    transition:fly={{ y: 600, duration: 380 * motion(), easing: cubicOut, opacity: 1 }}
  >
    <div class="grabber chrome" aria-hidden="true"></div>
    {#if title}
      <header class="head chrome">
        <h2>{title}</h2>
        <button type="button" class="done" onclick={onclose}>Done</button>
      </header>
    {/if}
    <div class="body">
      {@render children()}
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 40;
    background: var(--dim);
  }

  .sheet {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 41;
    max-height: calc(100% - var(--safe-top) - 40px);
    display: flex;
    flex-direction: column;
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    border-radius: 12px 12px 0 0;
    background: var(--bg-grouped);
    box-shadow: var(--sheet-shadow);
  }

  .grabber {
    width: 36px;
    height: 5px;
    margin: 5px auto 0;
    border-radius: 3px;
    background: var(--fill);
  }

  .head {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    min-height: 52px;
    padding: 0 16px;
  }

  .head h2 {
    grid-column: 2;
    margin: 0;
    font: 600 17px/22px var(--font);
  }

  .done {
    grid-column: 3;
    justify-self: end;
    min-height: var(--touch);
    font-weight: 600;
    color: var(--tint);
  }

  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-top: 8px;
  }
</style>
