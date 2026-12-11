// Titles of the tabs and of screens, for the tab bar and the back button.
// License: GNU AGPL, version 3 or later.
import type { Screen, Tab } from "./nav.svelte";

export const TAB_TITLES: Record<Tab, string> = {
  decks: "Decks",
  browse: "Browse",
  add: "Add",
  stats: "Stats",
  settings: "Settings",
};

/** A screen's title: its `title` prop, else its tab's title if it is a tab's first screen. */
export function titleOf(screen: Screen): string {
  const title = screen.props?.title;
  if (typeof title === "string") {
    return title;
  }
  return (TAB_TITLES as Record<string, string>)[screen.name] ?? "Back";
}
