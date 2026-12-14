<script lang="ts">
  // The app shell: makes the page cross-origin isolated, takes and opens the engine
  // (session.ts), then shows the tabs, each with its own push stack (nav.svelte.ts).
  // Screens are registered by name in `screens` below. In the built app it follows the
  // service worker (sw.js: offline cache) for new versions and shows the update banner
  // (update.svelte.ts), but not while Study is open or an import runs: nothing reloads then.
  import { onMount, type Component } from "svelte";
  import { fade } from "svelte/transition";
  import { ensureIsolation, registerServiceWorker } from "../coi";
  import { onEngineRestart, startSession } from "../engine/session";
  import { closeCollection } from "../engine/storage";
  import { nav, TABS, type Screen } from "./nav.svelte";
  import { applyTheme, settings } from "./settings.svelte";
  import Boot from "./screens/Boot.svelte";
  import CardInfo from "./screens/CardInfo.svelte";
  import Congrats from "./screens/Congrats.svelte";
  import "./work.css";
  import Stats from "./screens/Stats.svelte";
  import Browse from "./screens/Browse.svelte";
  import Reader from "./screens/Reader.svelte";
  import Library from "./screens/Library.svelte";
  import Editor from "./screens/Editor.svelte";
  import Decks from "./screens/Decks.svelte";
  import Placeholder from "./screens/Placeholder.svelte";
  import Settings from "./screens/Settings.svelte";
  import Study from "./screens/Study.svelte";
  import ScreenHost from "./ui/ScreenHost.svelte";
  import TabBar from "./ui/TabBar.svelte";
  import UpdateBanner from "./ui/UpdateBanner.svelte";
  import { updates } from "./update.svelte";

  type Registered = {
    component: Component<any>;
    props?: Record<string, unknown>;
    /** The tab bar slides away while this screen is on top (iOS's hidesBottomBarWhenPushed). */
    hidesTabBar?: boolean;
  };

  /** Every screen the app can show, by name. A tab's first screen is named after the tab. */
  const screens: Record<string, Registered> = {
    decks: { component: Decks },
    /** A deck's study screen: `{ deckId: bigint, title: deck name }`. */
    study: { component: Study, hidesTabBar: true },
    /** A finished deck: `{ title: deck name }`. Study replaces itself with it (nav.replace). */
    congrats: { component: Congrats, hidesTabBar: true },
    /** A card's info, from the Study screen's menu: `{ cardId: bigint, title: "Card Info" }`. */
    "card-info": { component: CardInfo, hidesTabBar: true },
    browse: {component:Browse},
    choose:{component:Browse},
    add: {component:Editor},
    editor: {component:Editor},
    library: {component:Library},
    reader:{component:Reader},
    stats:{component:Stats},
    settings: { component: Settings },
    /** Any screen to come: `nav.push({ name: "placeholder", props: { title } })`. */
    placeholder: { component: Placeholder },
  };

  function resolve(screen: Screen): { component: Component<any>; props: Record<string, unknown> } {
    const registered = screens[screen.name];
    if (!registered) {
      console.error(`no screen named "${screen.name}"`);
      return { component: Placeholder, props: { title: screen.name, message: "This screen is missing" } };
    }
    return { component: registered.component, props: { ...registered.props, ...screen.props } };
  }

  // --- Start-up -----------------------------------------------------------------

  /** Another tab owns the engine: check again every 2 s, for this long, then offer "Try again". */
  const OTHER_TAB_CHECK_MS = 10_000;
  const OTHER_TAB_EVERY_MS = 2_000;

  type Boot =
    | { kind: "starting" }
    | { kind: "ready" }
    | { kind: "other-tab"; checking: boolean }
    | { kind: "failed"; title: string; message: string; retry: () => void };

  let boot = $state<Boot>({ kind: "starting" });

  /** After this long on "Opening your collection…" the screen says it is still opening. */
  const SLOW_OPEN_MS = 10_000;
  let slowOpen = $state(false);
  $effect(() => {
    if (boot.kind !== "starting") {
      return;
    }
    slowOpen = false;
    const timer = setTimeout(() => (slowOpen = true), SLOW_OPEN_MS);
    return () => clearTimeout(timer);
  });

  // The theme of Settings: <html data-theme> (theme.css; the card frame follows it too).
  $effect(() => applyTheme(settings.theme));
  let restarting = $state(false);

  /** The Study screen is open (on top or under another screen): no update banner, no reload. */
  const studying = $derived(nav.isOpen("study"));
  $effect(() => updates.hold("study", studying));
  // The update's reload closes the collection first (SQLite writes everything to the file).
  updates.beforeReload(() => closeCollection());

  async function begin(): Promise<void> {
    boot = { kind: "starting" };
    const isolated = await ensureIsolation();
    if (isolated && import.meta.env.PROD && "serviceWorker" in navigator) {
      // Registered on every launch: it moves a phone still on the legacy coi-sw.js to sw.js.
      registerServiceWorker().then(
        (registration) => updates.watch(registration),
        (e: unknown) => console.warn("service worker registration failed:", e),
      );
    }
    if (!isolated) {
      boot = {
        kind: "failed",
        title: "Anki Pocket can't start here",
        message: "This browser did not allow the page to run the Anki engine (no cross-origin isolation).",
        retry: () => location.reload(),
      };
      return;
    }
    await connect();
  }

  /** startSession(), checking again for a while if another tab has the engine. */
  async function connect(): Promise<void> {
    const until = Date.now() + OTHER_TAB_CHECK_MS;
    for (;;) {
      const state = await startSession();
      if (state.kind === "ready") {
        boot = { kind: "ready" };
        return;
      }
      if (state.kind === "failed") {
        boot = {
          kind: "failed",
          title: "Couldn't open your collection",
          message: state.message,
          retry: () => {
            boot = { kind: "starting" };
            void connect();
          },
        };
        return;
      }
      const checking = Date.now() < until;
      boot = { kind: "other-tab", checking };
      if (!checking) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, OTHER_TAB_EVERY_MS));
    }
  }

  onMount(() => {
    void begin();
    return onEngineRestart((event) => {
      restarting = event.kind === "restarting";
      if (event.kind === "failed") {
        boot = {
          kind: "failed",
          title: "The engine stopped",
          message: event.message,
          retry: () => {
            boot = { kind: "starting" };
            void connect();
          },
        };
      }
    });
  });

  // --- Push and pop ---------------------------------------------------------------

  const tabBarHidden = $derived(screens[nav.stack().at(-1)!.screen.name]?.hidesTabBar === true);

  const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  /** Fast start, long soft landing, like an iOS push. */
  const easeIos = (t: number) => 1 - Math.pow(1 - t, 4);

  /**
   * The top screen slides in from the right on push and out to the right on pop; nothing
   * else moves. On replace the new screen slides in over the old one, which goes after.
   */
  function slide(_node: Element, { when }: { when: "push" | "pop" }) {
    const replacing = nav.last === "replace";
    if (reducedMotion() || (nav.last !== when && !replacing)) {
      return { duration: 0 };
    }
    if (replacing && when === "pop") {
      // The old screen stays where it is, under the new one, until that has slid in.
      return { duration: 380 };
    }
    return {
      duration: 380,
      easing: easeIos,
      css: (_t: number, u: number) =>
        `transform: translate3d(${u * 100}%, 0, 0); box-shadow: var(--push-shadow);${replacing ? " z-index: 1;" : ""}`,
    };
  }
</script>

{#if boot.kind === "ready"}
  <div class="app">
    {#each TABS as tab (tab)}
      {@const stack = nav.stack(tab)}
      <div class="panel" id="panel-{tab}" role="tabpanel" aria-labelledby="tab-{tab}" hidden={nav.tab !== tab}>
        {#each stack as entry, i (entry.key)}
          {@const { component, props } = resolve(entry.screen)}
          {@const covered = i < stack.length - 1}
          <div
            class="screen"
            class:covered
            data-screen={entry.screen.name}
            inert={covered}
            in:slide={{ when: "push" }}
            out:slide={{ when: "pop" }}
          >
            <ScreenHost {component} {props} below={i > 0 ? stack[i - 1].screen : undefined} />
          </div>
        {/each}
      </div>
    {/each}
    <TabBar hidden={tabBarHidden} />
  </div>
{:else if boot.kind === "starting"}
  <Boot title="Anki Pocket" busy message={slowOpen ? "Still opening…" : "Opening your collection…"} />
{:else if boot.kind === "other-tab"}
  <Boot
    icon="tabs"
    title="Anki Pocket is open in another tab"
    message={boot.checking
      ? "Close it there to use Anki Pocket here. Checking again…"
      : "Close it there to use Anki Pocket here."}
    busy={boot.checking}
    action={boot.checking ? undefined : "Try again"}
    onaction={() => void connect()}
  />
{:else}
  <Boot title={boot.title} message={boot.message} action="Try again" onaction={boot.retry} />
{/if}

{#if updates.ready && !updates.held}
  <UpdateBanner onapply={() => updates.applyUpdate()} />
{/if}

{#if restarting}
  <div class="toast chrome" role="status" transition:fade={{ duration: 160 }}>
    <span class="dot" aria-hidden="true"></span>
    Restarting…
  </div>
{/if}

<style>
  .app {
    position: fixed;
    inset: 0;
    overflow: hidden;
  }

  .panel {
    position: absolute;
    inset: 0;
  }

  .panel[hidden] {
    display: none;
  }

  .screen {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--bg-grouped);
    transition:
      transform var(--push-ms) var(--ease-ios),
      visibility 0s;
  }

  /* The screen under the top one moves a little to the left and dims, as on iOS. */
  .screen::after {
    content: "";
    position: absolute;
    inset: 0;
    z-index: 30;
    background: rgba(0, 0, 0, 0.12);
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--push-ms) var(--ease-ios);
  }

  .screen.covered {
    transform: translate3d(-30%, 0, 0);
    visibility: hidden;
    transition:
      transform var(--push-ms) var(--ease-ios),
      visibility 0s linear var(--push-ms);
  }

  .screen.covered::after {
    opacity: 1;
  }

  .toast {
    position: fixed;
    top: calc(var(--safe-top) + 8px);
    left: 50%;
    z-index: 50;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 36px;
    padding: 0 16px;
    border-radius: 18px;
    font: 600 15px/20px var(--font);
    background: var(--toast);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--orange);
    animation: pulse 1s ease-in-out infinite alternate;
  }

  @keyframes pulse {
    to {
      opacity: 0.3;
    }
  }
</style>
