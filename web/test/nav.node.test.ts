// Node tests for the app's navigation state (src/app/nav.svelte.ts): one push stack per
// tab, like an iOS tab bar app. The shell's rendering is covered by app-shell.browser.test.ts.
import { describe, expect, it } from "vitest";
import { Nav } from "../src/app/nav.svelte";

describe("nav (node)", () => {
  it("starts on Decks at its first screen", () => {
    const nav = new Nav();
    expect(nav.tab).toBe("decks");
    expect(nav.current).toEqual({ name: "decks" });
    expect(nav.depth).toBe(0);
  });

  it("push and pop change the current screen of the tab", () => {
    const nav = new Nav();
    nav.push({ name: "deck", props: { id: "1" } });
    expect(nav.current).toEqual({ name: "deck", props: { id: "1" } });
    expect(nav.depth).toBe(1);
    expect(nav.last).toBe("push");
    nav.pop();
    expect(nav.current).toEqual({ name: "decks" });
    expect(nav.last).toBe("pop");
    nav.pop(); // nothing below the first screen: stays
    expect(nav.current).toEqual({ name: "decks" });
  });

  it("replace puts a new screen in the top one's place", () => {
    const nav = new Nav();
    nav.push({ name: "study", props: { title: "Deck" } });
    const before = nav.stack().at(-1)!.key;
    nav.replace({ name: "congrats", props: { title: "Deck" } });
    expect(nav.current).toEqual({ name: "congrats", props: { title: "Deck" } });
    expect(nav.depth).toBe(1);
    expect(nav.last).toBe("replace");
    expect(nav.stack().at(-1)!.key).not.toBe(before);
    nav.pop();
    expect(nav.current).toEqual({ name: "decks" });
    // A tab's first screen is not replaced.
    nav.replace({ name: "other" });
    expect(nav.current).toEqual({ name: "decks" });
  });

  it("each tab keeps its own stack", () => {
    const nav = new Nav();
    nav.push({ name: "deck" });
    nav.tab = "settings";
    expect(nav.current).toEqual({ name: "settings" });
    nav.push({ name: "about" });
    nav.tab = "decks";
    expect(nav.current).toEqual({ name: "deck" });
    expect(nav.stack("settings").map((entry) => entry.screen.name)).toEqual(["settings", "about"]);
  });

  it("selecting the current tab again goes back to its first screen", () => {
    const nav = new Nav();
    nav.push({ name: "a" });
    nav.push({ name: "b" });
    nav.select("decks");
    expect(nav.current).toEqual({ name: "decks" });
    nav.select("stats");
    expect(nav.tab).toBe("stats");
    expect(nav.last).toBe("tab");
  });

  it("gives every pushed screen its own key", () => {
    // The shell keys its screens by it: a screen pushed again after a pop is a new one.
    const nav = new Nav();
    nav.push({ name: "a" });
    const first = nav.stack("decks")[1].key;
    nav.pop();
    nav.push({ name: "a" });
    const keys = nav.stack("decks").map((entry) => entry.key);
    expect(new Set(keys).size).toBe(2);
    expect(keys[1]).not.toBe(first);
  });

  it("knows whether a screen is open on any tab, covered or not", () => {
    const nav = new Nav();
    expect(nav.isOpen("study")).toBe(false);
    nav.push({ name: "study", props: { title: "Deck" } });
    expect(nav.isOpen("study")).toBe(true);
    nav.push({ name: "card-info" }); // over Study: Study is still open
    expect(nav.isOpen("study")).toBe(true);
    nav.select("settings");
    expect(nav.isOpen("study")).toBe(true); // on another tab's stack
    nav.select("decks");
    nav.pop();
    nav.replace({ name: "congrats" });
    expect(nav.isOpen("study")).toBe(false);
  });
});
