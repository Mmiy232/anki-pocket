<script lang="ts">
  // The update banner: a new version of the app is installed and waits (update.svelte.ts).
  // A tap lets it take over and reloads. App.svelte hides it while Study is open or an import
  // runs.
  // License: GNU AGPL, version 3 or later.
  import { fly } from "svelte/transition";

  let { onapply }: { onapply: () => void } = $props();
</script>

<button type="button" class="update-banner chrome" data-testid="update-banner" onclick={onapply} transition:fly={{ y: 16, duration: 200 }}>
  Update available — tap to reload
</button>

<style>
  .update-banner {
    position: fixed;
    left: 50%;
    bottom: calc(var(--tab-height) + var(--safe-bottom) + 12px);
    z-index: 40;
    transform: translateX(-50%);
    max-width: calc(100% - 32px);
    min-height: var(--touch);
    padding: 0 20px;
    border: 0;
    border-radius: 22px;
    font: 600 15px/20px var(--font);
    color: #ffffff;
    background: var(--tint);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .update-banner:active {
    background: var(--tint-pressed);
  }
</style>
