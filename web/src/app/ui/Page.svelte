<script lang="ts">
  // A screen's scrolling page: its NavBar, then the content, which scrolls under the
  // translucent nav bar and tab bar. Each page scrolls by itself, so every screen in a
  // stack (and every tab) keeps its scroll position.
  import type { Snippet } from "svelte";
  import NavBar from "./NavBar.svelte";

  let {
    title,
    large = false,
    trailing,
    children,
  }: { title: string; large?: boolean; trailing?: Snippet; children?: Snippet } = $props();

  let scrolled = $state(false);

  function onscroll(event: Event): void {
    // The large title (41 px tall) has gone under the bar.
    scrolled = (event.currentTarget as HTMLElement).scrollTop > (large ? 44 : 0);
  }
</script>

<div class="page" {onscroll}>
  <NavBar {title} {large} {scrolled} {trailing} />
  <div class="content">
    {@render children?.()}
  </div>
</div>

<style>
  .page {
    position: absolute;
    inset: 0;
    overflow-x: hidden;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    overscroll-behavior-y: contain;
    background: var(--bg-grouped);
  }

  .content {
    padding: 0 var(--safe-right) calc(var(--tab-height) + var(--safe-bottom) + 24px) var(--safe-left);
  }
</style>
