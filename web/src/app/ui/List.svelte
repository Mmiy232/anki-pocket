<script lang="ts">
  // An inset grouped list (iOS Settings style): optional header and footer text around
  // a rounded group of Rows.
  import type { Snippet } from "svelte";

  let { header, footer, children }: { header?: string; footer?: string; children: Snippet } = $props();
</script>

<section class="group">
  {#if header}
    <h2 class="header chrome">{header}</h2>
  {/if}
  <ul class="rows">
    {@render children()}
  </ul>
  {#if footer}
    <p class="footer">{footer}</p>
  {/if}
</section>

<style>
  .group {
    margin: 0 16px 35px;
  }

  .header {
    margin: 0 16px 7px;
    font: 400 13px/18px var(--font);
    letter-spacing: -0.08px;
    text-transform: uppercase;
    color: var(--label-secondary);
  }

  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    border-radius: var(--radius-group);
    overflow: hidden;
    background: var(--bg-grouped-cell);
  }

  .footer {
    margin: 7px 16px 0;
    font: 400 13px/18px var(--font);
    letter-spacing: -0.08px;
    color: var(--label-secondary);
  }
</style>
