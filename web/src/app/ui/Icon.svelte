<script lang="ts" module>
  /** The app's line icons (original drawings, 24×24, in the current text colour). */
  export type IconName = "decks" | "browse" | "add" | "stats" | "settings" | "chevron-left" | "chevron-right" | "external" | "tabs" | "check" | "alert" | "undo" | "more" | "done";
</script>

<script lang="ts">
  let { name, size = 24, weight = 1.8 }: { name: IconName; size?: number; weight?: number } = $props();
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width={weight}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
>
  {#if name === "decks"}
    <!-- Two cards, one behind the other. -->
    <rect x="7.5" y="3" width="12.5" height="15.5" rx="2.5" />
    <path d="M4 7.5v10.75A2.75 2.75 0 0 0 6.75 21h8.75" />
  {:else if name === "browse"}
    <circle cx="10.5" cy="10.5" r="6.5" />
    <path d="M15.4 15.4 20.5 20.5" />
  {:else if name === "add"}
    <circle cx="12" cy="12" r="9" />
    <path d="M12 8v8M8 12h8" />
  {:else if name === "stats"}
    <rect x="3.5" y="12" width="4" height="8.5" rx="1.2" />
    <rect x="10" y="7" width="4" height="13.5" rx="1.2" />
    <rect x="16.5" y="3.5" width="4" height="17" rx="1.2" />
  {:else if name === "settings"}
    <!-- A gear: dashed thick ring for the teeth, a ring and a hub. -->
    <circle cx="12" cy="12" r="8.4" stroke-width="2.8" stroke-dasharray="3.1 3.5" stroke-linecap="butt" />
    <circle cx="12" cy="12" r="6.4" />
    <circle cx="12" cy="12" r="2.4" />
  {:else if name === "chevron-left"}
    <path d="M15 4.5 7.5 12l7.5 7.5" />
  {:else if name === "chevron-right"}
    <path d="m9 5 7 7-7 7" />
  {:else if name === "external"}
    <path d="M14 4h6v6M20 4l-9 9M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
  {:else if name === "tabs"}
    <!-- Two windows: "open in another tab". -->
    <rect x="3" y="7" width="13" height="13" rx="2.5" />
    <path d="M8 4h10.5A2.5 2.5 0 0 1 21 6.5V17" />
  {:else if name === "check"}
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  {:else if name === "alert"}
    <path d="M12 7.5v6M12 17h.01" />
  {:else if name === "undo"}
    <!-- An arrow turning back. -->
    <path d="M9 14 4.5 9.5 9 5" />
    <path d="M4.5 9.5h10a5 5 0 0 1 0 10H11" />
  {:else if name === "more"}
    <!-- Three dots in a circle. -->
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12h.01M12 12h.01M16 12h.01" stroke-width="2.6" />
  {:else if name === "done"}
    <!-- A finished deck: a check in a circle. -->
    <circle cx="12" cy="12" r="9" />
    <path d="m7.8 12.3 2.9 2.9 5.5-5.9" />
  {/if}
</svg>

<style>
  .icon {
    display: block;
    flex: none;
  }
</style>
