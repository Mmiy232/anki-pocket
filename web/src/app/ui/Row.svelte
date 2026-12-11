<script lang="ts">
  // One row of a List: a label and a value, or a tappable row (a button with a
  // chevron, or a link). At least 44 px tall.
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  let {
    label,
    value,
    href,
    onclick,
    detail,
  }: {
    label: string;
    /** Text at the right end, in secondary colour. */
    value?: string;
    /** Makes the row a link (opened outside the app if it is another site). */
    href?: string;
    /** Makes the row a button with a chevron. */
    onclick?: () => void;
    /** Custom content at the right end, instead of `value`. */
    detail?: Snippet;
  } = $props();

  const external = $derived(href !== undefined && /^https?:/.test(href));
</script>

{#snippet inner()}
  <span class="label">{label}</span>
  <span class="value">
    {#if detail}{@render detail()}{:else if value !== undefined}{value}{/if}
  </span>
  {#if href !== undefined}
    <span class="accessory"><Icon name={external ? "external" : "chevron-right"} size={external ? 17 : 15} weight={2.2} /></span>
  {:else if onclick}
    <span class="accessory"><Icon name="chevron-right" size={15} weight={2.6} /></span>
  {/if}
{/snippet}

<li class="row-item">
  {#if href !== undefined}
    <a class="row tappable link chrome" {href} target={external ? "_blank" : undefined} rel={external ? "noopener noreferrer" : undefined}>
      {@render inner()}
    </a>
  {:else if onclick}
    <button type="button" class="row tappable chrome" {onclick}>
      {@render inner()}
    </button>
  {:else}
    <div class="row">
      {@render inner()}
    </div>
  {/if}
</li>

<style>
  .row-item {
    position: relative;
  }

  /* Hairline between rows, inset like iOS. */
  .row-item:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: var(--touch);
    padding: 11px 16px;
    text-align: left;
    text-decoration: none;
    color: var(--label);
  }

  .tappable:active {
    background: var(--bg-grouped-cell-pressed);
  }

  .link .label {
    color: var(--tint);
  }

  .label {
    flex: 1;
    min-width: 0;
  }

  .value {
    color: var(--label-secondary);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .accessory {
    color: var(--label-tertiary);
    margin-right: -4px;
  }

  .link .accessory {
    color: var(--tint);
  }
</style>
