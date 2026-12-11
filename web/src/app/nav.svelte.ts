// Navigation state of the app: the selected tab and one push stack per tab, as in an
// iOS tab bar app. App.svelte renders it; screens are registered there by name.
// License: GNU AGPL, version 3 or later.

export type Tab = "decks" | "browse" | "add" | "stats" | "settings";

export const TABS: readonly Tab[] = ["decks", "browse", "add", "stats", "settings"];

/** A screen to show: its name in App.svelte's registry and the props it gets. */
export type Screen = { name: string; props?: Record<string, unknown> };

/** A screen in a stack, with the key the shell renders it by (unique for the app's life). */
export type StackEntry = { key: number; screen: Screen };

/**
 * What changed last: decides how screens move (slide in, slide out, or not at all).
 * "replace": a new screen slides in over the top one, which then goes.
 */
export type NavChange = "push" | "pop" | "replace" | "tab";

export class Nav {
  /** The selected tab. */
  tab = $state<Tab>("decks");
  /** What changed last (see NavChange). */
  last = $state<NavChange>("tab");
  #nextKey = 0;
  // Each tab's first screen is named after the tab.
  #stacks = $state(
    Object.fromEntries(TABS.map((tab) => [tab, [{ key: this.#nextKey++, screen: { name: tab } }]])) as Record<
      Tab,
      StackEntry[]
    >,
  );

  /** The screens of a tab (default: the selected one), its first screen first. */
  stack(tab: Tab = this.tab): StackEntry[] {
    return this.#stacks[tab];
  }

  /** The screen on top of the selected tab's stack. */
  get current(): Screen {
    const stack = this.#stacks[this.tab];
    return $state.snapshot(stack[stack.length - 1].screen) as Screen;
  }

  /** How many screens are pushed on the selected tab's first screen. */
  get depth(): number {
    return this.#stacks[this.tab].length - 1;
  }

  /** A screen of this name is on any tab's stack, on top or covered. */
  isOpen(name: string): boolean {
    return TABS.some((tab) => this.#stacks[tab].some((entry) => entry.screen.name === name));
  }

  /** Shows a new screen on top of the selected tab's stack (it slides in). */
  push(screen: Screen): void {
    this.last = "push";
    this.#stacks[this.tab].push({ key: this.#nextKey++, screen });
  }

  /**
   * Puts a new screen in place of the top one of the selected tab (it slides in over
   * it), so Back goes to the screen below both. A tab's first screen stays.
   */
  replace(screen: Screen): void {
    const stack = this.#stacks[this.tab];
    if (stack.length > 1) {
      this.last = "replace";
      stack[stack.length - 1] = { key: this.#nextKey++, screen };
    }
  }

  /** Goes back one screen in the selected tab (it slides out); the first screen stays. */
  pop(): void {
    const stack = this.#stacks[this.tab];
    if (stack.length > 1) {
      this.last = "pop";
      stack.pop();
    }
  }

  /** Taps a tab: selects it, or if it is already selected goes back to its first screen. */
  select(tab: Tab): void {
    if (tab === this.tab) {
      const stack = this.#stacks[tab];
      if (stack.length > 1) {
        this.last = "pop";
        stack.splice(1);
      }
      return;
    }
    this.last = "tab";
    this.tab = tab;
  }
}

/** The app's navigation. */
export const nav = new Nav();
