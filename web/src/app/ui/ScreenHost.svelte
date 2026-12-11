<script lang="ts">
  // Hosts one screen of a stack: tells it (through context) about the back button.
  import type { Component } from "svelte";
  import { nav, type Screen } from "../nav.svelte";
  import { titleOf } from "../titles";
  import { setScreenContext } from "./screen-context";

  let {
    component: Comp,
    props,
    below,
  }: {
    component: Component<Record<string, unknown>>;
    props: Record<string, unknown>;
    /** The screen under this one in the stack, if any. */
    below: Screen | undefined;
  } = $props();

  setScreenContext({
    get backLabel() {
      return below ? titleOf(below) : undefined;
    },
    back: () => nav.pop(),
  });
</script>

<Comp {...props} />
