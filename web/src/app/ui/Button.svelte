<script lang="ts">
  // A button in iOS styles: filled (the main action), tinted, or plain (text only).
  import type { Snippet } from "svelte";

  let {
    variant = "filled",
    wide = false,
    disabled = false,
    onclick,
    children,
  }: {
    variant?: "filled" | "tinted" | "plain";
    /** Takes the whole width (up to 340 px). */
    wide?: boolean;
    disabled?: boolean;
    onclick?: () => void;
    children: Snippet;
  } = $props();
</script>

<button type="button" class="button {variant}" class:wide {disabled} {onclick}>
  {@render children()}
</button>

<style>
  .button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-height: 50px;
    min-width: var(--touch);
    padding: 0 20px;
    border-radius: 12px;
    font-weight: 600;
    transition:
      opacity 120ms,
      background-color 120ms;
  }

  .wide {
    width: 100%;
    max-width: 340px;
  }

  .filled {
    background: var(--tint);
    color: #fff;
  }

  .tinted {
    background: var(--tint-soft);
    color: var(--tint);
  }

  .plain {
    min-height: var(--touch);
    padding: 0 8px;
    font-weight: 400;
    color: var(--tint);
  }

  .button:active:not(:disabled) {
    opacity: 0.7;
  }

  .button:disabled {
    opacity: 0.35;
    cursor: default;
  }
</style>
