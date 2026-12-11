// What the shell tells each screen it hosts: the back button (if any screen is below).
// License: GNU AGPL, version 3 or later.
import { getContext, setContext } from "svelte";

export interface ScreenContext {
  /** Title of the screen below, shown on the back button; undefined on a tab's first screen. */
  readonly backLabel: string | undefined;
  /** Goes back to the screen below. */
  back(): void;
}

const KEY = Symbol("screen");

export function setScreenContext(context: ScreenContext): void {
  setContext(KEY, context);
}

export function getScreenContext(): ScreenContext | undefined {
  return getContext<ScreenContext | undefined>(KEY);
}
