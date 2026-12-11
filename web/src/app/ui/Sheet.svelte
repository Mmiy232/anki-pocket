<script lang="ts">
  // A bottom sheet for pickers, menus and progress: slides up over a dimmed screen;
  // tapping the dimmed part, the Done button or Escape closes it (onclose), unless it
  // is not `closable` (work in progress). It is modal: focus moves into it, Tab stays
  // inside it, and when it closes focus goes back where it was.
  import type { Snippet } from "svelte";
  import { fade, fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";

  let {
    open,
    title,
    closable = true,
    onclose,
    children,
  }: {
    open: boolean;
    title?: string;
    /** False while the sheet must stay (Done disabled, Escape and the dimmed part do nothing). */
    closable?: boolean;
    onclose: () => void;
    children: Snippet;
  } = $props();

  const motion = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1);

  function close(): void {
    if (closable) {
      onclose();
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (open && event.key === "Escape") {
      close();
    }
  }

  const FOCUSABLE =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Keeps keyboard focus in `dialog` while it is shown: focuses its first control (or
   * the dialog itself), wraps Tab and Shift+Tab around its controls, pulls focus back
   * if it gets outside, and on close gives focus back to what had it before.
   */
  function trapFocus(dialog: HTMLElement) {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const controls = () =>
      [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);
    (controls()[0] ?? dialog).focus({ preventScroll: true });

    function onTab(event: KeyboardEvent): void {
      if (event.key !== "Tab") {
        return;
      }
      const list = controls();
      const active = document.activeElement;
      if (list.length === 0) {
        event.preventDefault();
        dialog.focus({ preventScroll: true });
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const inside = active instanceof Node && dialog.contains(active);
      if (event.shiftKey && (!inside || active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (!inside || active === last)) {
        event.preventDefault();
        first.focus();
      }
    }

    function onFocusIn(event: FocusEvent): void {
      if (event.target instanceof Node && !dialog.contains(event.target)) {
        (controls()[0] ?? dialog).focus({ preventScroll: true });
      }
    }

    document.addEventListener("keydown", onTab, true);
    document.addEventListener("focusin", onFocusIn);
    return {
      destroy() {
        document.removeEventListener("keydown", onTab, true);
        document.removeEventListener("focusin", onFocusIn);
        if (before?.isConnected) {
          before.focus({ preventScroll: true });
        }
      },
    };
  }
</script>

<svelte:window {onkeydown} />

{#if open}
  <div class="backdrop" role="presentation" onclick={close} transition:fade={{ duration: 200 * motion() }}></div>
  <div
    class="sheet"
    role="dialog"
    aria-modal="true"
    aria-label={title}
    tabindex="-1"
    use:trapFocus
    transition:fly={{ y: 600, duration: 380 * motion(), easing: cubicOut, opacity: 1 }}
  >
    <div class="grabber chrome" aria-hidden="true"></div>
    {#if title}
      <header class="head chrome">
        <h2>{title}</h2>
        <button type="button" class="done" disabled={!closable} onclick={close}>Done</button>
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

  .done:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .sheet:focus {
    outline: none;
  }

  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-top: 8px;
  }
</style>
