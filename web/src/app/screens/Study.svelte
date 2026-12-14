<script lang="ts">
  // The Study screen of a deck, as in AnkiMobile: the deck's counts (the current card's
  // kind underlined), the card in a sandboxed frame (card-frame.ts) filling the screen,
  // and at the bottom "Show Answer" (tapping the card does it too), then the four answer
  // buttons, each with the interval it promises above it.
  // No answer is ever lost: the card stays on screen until answer() has saved it; if
  // saving fails the error shows with "Try again" and the card stays. When the deck
  // has nothing left, the Congrats screen takes this one's place.
  // The frame stays on the card (card-frame.ts): its page's messages count only with
  // the token of the page rendered last, and if the frame loads another page anyway
  // the card is rendered again.
  //
  // Extras (Task 6): Undo undoes the last thing done on this screen (an answer, a flag,
  // a mark, a bury or suspend) and shows its card again; it never reaches further back
  // (the import before, say: study-undo.ts keeps the count and checks the engine's next
  // undo is the screen's own). More opens the card menu (CardMenu.svelte): the flag shows
  // as a coloured strip along the card's top, a marked note as a star. Sounds play in
  // the app (sound.ts): the question's when the card shows, the answer's on reveal, and
  // the card's play buttons replay one. With tap zones on (Settings), a tap on the card's
  // left third answers Again, anywhere else Good (on the question side a tap shows the
  // answer, as without them).
  import { onMount } from "svelte";
  import {
    bury,
    canUndo,
    isMarked,
    setFlag,
    setMarked,
    suspend,
    undo,
    type Flag,
    type Scope,
  } from "../../engine/card-actions";
  import { answer, nextCard, type AvTag, type Rating, type ReviewCard } from "../../engine/review";
  import { QueuedCards_Queue } from "../../engine/proto/anki/scheduler_pb";
  import { cardAssets, cardDocument, frameMedia, type CardAssets } from "../card-frame";
  import { nav } from "../nav.svelte";
  import { settings } from "../settings.svelte";
  import { sound } from "../sound";
  import { StudyUndo } from "../study-undo";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import NavBar from "../ui/NavBar.svelte";
  import Spinner from "../ui/Spinner.svelte";
  import {loadNote} from "../../engine/notes";
  import {sourceOf,openSource} from "../../library/source";
  let pdfSource=$state<string>();
  import CardMenu, { FLAGS } from "./CardMenu.svelte";

  let { deckId, title }: { deckId: bigint; title: string } = $props();

  const RATINGS = [
    { rating: 0, name: "Again" },
    { rating: 1, name: "Hard" },
    { rating: 2, name: "Good" },
    { rating: 3, name: "Easy" },
  ] as const satisfies readonly { rating: Rating; name: string }[];

  /** The card on screen. Raw: answer() knows a card by its QueuedCard object. */
  let current = $state.raw<ReviewCard | undefined>();
  /** Its answer side is shown. */
  let revealed = $state(false);
  /**
   * Waiting for the engine: a card is loading (the first, or the next once the answer
   * is saved: the answered card stays on screen meanwhile) or answer() is saving.
   */
  let busy = $state(true);
  /** What went wrong, with the way to try again; shown in place of the buttons. */
  let failure = $state<{ title: string; message: string; retry: () => void } | undefined>();
  let night = $state(false);
  /** Anki's files for the card frame (card-frame.ts), read before the first card shows. */
  let assets = $state.raw<CardAssets | undefined>();
  let frame = $state<HTMLIFrameElement>();
  /** The frame's scripts have run for the page shown (MathJax typeset). */
  let ready = $state(false);
  /** Bumped to render the card's page again: the frame loaded something else. */
  let renders = $state(0);
  /** Pages the frame loaded since the card's page was set (more than one: it went elsewhere). */
  let loads = 0;
  /** Times the current card's frame went elsewhere; past MAX_STRAYS it is no longer shown. */
  let strays = $state(0);
  const MAX_STRAYS = 3;
  /** The screen is gone: late results are dropped (and their media freed). */
  let gone = false;

  /** The current card's flag and its note's mark (read from the engine with the card). */
  let flag = $state<Flag>(0);
  let marked = $state(false);
  let menuOpen = $state(false);
  /**
   * Changes made on this screen that Undo may take back, one engine undo step each. Undo
   * goes no further: what was done before (an import...) is not this screen's to undo.
   */
  const history = new StudyUndo();
  /** What Undo would undo (the engine's name for it), or null: Undo is disabled. */
  let undoable = $state<string | null>(null);
  /**
   * When the answer side's page was ready: taps on it count from TAP_GRACE_MS later, so
   * that a double tap on the question shows the answer without answering it unseen.
   */
  let answerReadyAt: number | undefined;
  const TAP_GRACE_MS = 300;

  /**
   * The card page in the frame: the side shown (its media as tokens), the Blobs the
   * frame asks for by them, and the page's own random token.
   */
  const page = $derived.by(() => {
    if (!current || !assets) {
      return undefined;
    }
    void renders;
    const side = frameMedia(revealed ? current.answerHtml : current.questionHtml, current.media);
    const token = crypto.randomUUID();
    const doc = cardDocument({
      html: side.html,
      css: current.css,
      ord: current.ord,
      night,
      fontScale: settings.fontScale,
      assets,
      token,
    });
    return { doc, token, blobs: side.blobs };
  });
  const counts = $derived(current?.counts);
  const queue = $derived(current?.card.queue);

  $effect(() => {
    void page;
    ready = false;
    loads = 0;
  });

  /** The frame loaded a page: the card's (the first after it was set), or another one. */
  function onframeload(): void {
    loads++;
    if (loads > 1) {
      console.warn("the card frame left the card; showing it again");
      strays++;
      if (strays <= MAX_STRAYS) {
        renders++;
      }
    }
  }

  /** Puts `next` on screen (frees the card shown before), or the Congrats screen if null. */
  function show(next: ReviewCard | null): void {
    const before = current;
    sound.stop();
    current = next ?? undefined;
    revealed = false;
    answerReadyAt = undefined;
    strays = 0;
    busy = false;
    before?.release();
    if (!next) {
      nav.replace({ name: "congrats", props: { title, deckId } });
      return;
    }
    flag = ((next.card.card?.flags ?? 0) & 7) as Flag;
    marked = false;
    const noteId = next.card.card?.noteId;
    pdfSource=undefined;
    if(noteId)void loadNote(noteId).then(note=>{if(current===next)pdfSource=sourceOf(note.tags)}).catch(()=>{});
    if (noteId !== undefined) {
      isMarked(noteId).then(
        (on) => {
          if (current === next) {
            marked = on;
          }
        },
        (e) => console.warn("could not read whether the note is marked:", e),
      );
    }
    playAll(next.questionAv);
  }

  /** Plays a side's sounds, in order (sound.ts). */
  function playAll(tags: AvTag[]): void {
    sound.play(tags.flatMap((tag) => (tag.kind === "sound" && tag.url ? [tag.url] : [])));
  }

  /** The engine's next undo (null: nothing), or undefined if it could not be read. */
  async function engineUndo(): Promise<string | null | undefined> {
    try {
      return await canUndo();
    } catch (e) {
      console.warn("could not read the undo status:", e);
      return undefined;
    }
  }

  /** A change of this screen was saved, changing `changed` cards or notes: Undo may take it back. */
  async function record(changed: number): Promise<void> {
    history.record(changed, changed > 0 ? ((await engineUndo()) ?? null) : null);
  }

  /** Reads whether Undo has something of this screen's to undo. */
  async function refreshUndo(): Promise<void> {
    const name = history.count > 0 ? await engineUndo() : null;
    if (!gone) {
      undoable = name === undefined ? null : history.offer(name);
    }
  }

  /** Loads the deck's next card (the first one, or again after a failure). */
  async function load(): Promise<void> {
    failure = undefined;
    busy = true;
    try {
      // Read once (from the service worker's cache: offline too); a failure offers "Try again".
      assets ??= await cardAssets();
      const next = await nextCard(deckId);
      if (gone) {
        next?.release();
        return;
      }
      show(next);
    } catch (e) {
      if (!gone) {
        failure = { title: "Couldn't load the next card", message: messageOf(e), retry: () => void load() };
      }
    }
    void refreshUndo();
  }

  function reveal(): void {
    if (current && !revealed && !busy && !failure) {
      revealed = true;
      answerReadyAt = undefined;
      playAll(current.answerAv);
    }
  }

  /**
   * Saves the answer, then shows the next card. The card stays until the answer is
   * saved; if that fails, "Try again" (`retry`) saves the same answer again.
   */
  async function rate(rating: Rating, retry = false): Promise<void> {
    const card = current;
    if (!card || !revealed || busy || (failure && !retry)) {
      return;
    }
    failure = undefined;
    busy = true;
    try {
      await answer(card.card, rating);
    } catch (e) {
      if (!gone) {
        busy = false;
        failure = { title: "Couldn't save your answer", message: messageOf(e), retry: () => void rate(rating, true) };
      }
      return;
    }
    await record(1);
    if (!gone) {
      await load();
    }
  }

  /**
   * Undoes the last change made on this screen; its card shows again (on its question
   * side). The engine's next undo is checked again first. If the undo fails, it may still
   * have happened (a timeout): the status is read again (study-undo.ts), and Try again
   * only shows where the collection is, without undoing anything more.
   */
  async function undoLast(): Promise<void> {
    if (busy || failure || undoable === null) {
      return;
    }
    busy = true;
    const next = await engineUndo();
    if (gone) {
      return;
    }
    if (next === undefined || history.offer(next) === null) {
      undoable = null;
      busy = false;
      return;
    }
    sound.stop();
    try {
      const undone = await undo();
      if (undone === null) {
        history.failed(null);
      } else {
        history.undone();
      }
    } catch (e) {
      history.failed(await engineUndo());
      if (!gone) {
        undoable = null;
        busy = false;
        failure = { title: "Couldn't undo", message: messageOf(e), retry: retryAfter(() => void load()) };
      }
      return;
    }
    if (!gone) {
      await load();
    }
  }

  /** A failure's Try again: clears the failure, then runs `action`. */
  function retryAfter(action: () => void): () => void {
    return () => {
      failure = undefined;
      action();
    };
  }

  /**
   * Runs a change of the card menu on the card shown (`what` names it in an error). Each
   * change is set, not toggled, so Try again after a change that was saved changes nothing.
   * `leaves`: the card goes (bury, suspend): the next card loads.
   */
  async function change(what: string, run: (card: ReviewCard) => Promise<number>, leaves = false): Promise<void> {
    const card = current;
    if (!card || busy || failure) {
      return;
    }
    busy = true;
    let changed: number;
    try {
      changed = await run(card);
    } catch (e) {
      if (!gone) {
        busy = false;
        failure = {
          title: `Couldn't ${what}`,
          message: messageOf(e),
          retry: retryAfter(() => void change(what, run, leaves)),
        };
      }
      return;
    }
    await record(changed);
    if (gone) {
      return;
    }
    if (leaves) {
      await load();
    } else {
      busy = false;
      void refreshUndo();
    }
  }

  function chooseFlag(next: Flag): void {
    if (next === flag) {
      // The card has that flag already: nothing to change (and nothing for Undo).
      return;
    }
    void change("flag the card", async (card) => {
      const changed = await setFlag(card.card.card!.id, next);
      if (current === card) {
        flag = next;
      }
      return changed;
    });
  }

  function toggleMark(): void {
    const want = !marked;
    void change(want ? "mark the note" : "unmark the note", async (card) => {
      const changed = await setMarked(card.card.card!.noteId, want);
      if (current === card) {
        marked = want;
      }
      return changed;
    });
  }

  function hide(kind: "bury" | "suspend", scope: Scope): void {
    void change(
      `${kind} the ${scope}`,
      async (card) => {
        sound.stop();
        const ids = [scope === "card" ? card.card.card!.id : card.card.card!.noteId];
        return kind === "bury" ? bury(ids, scope) : suspend(ids, scope);
      },
      true,
    );
  }

  function showInfo(): void {
    if (current?.card.card) {
      nav.push({ name: "card-info", props: { title: "Card Info", cardId: current.card.card.id } });
    }
  }

  /**
   * A tap on the card: shows the answer; with tap zones on, a tap on the answer side
   * answers, Again on the left third and Good elsewhere. `x`: where across the card (0–1).
   * The answer side takes taps only from TAP_GRACE_MS after its page is ready.
   */
  function tapped(x: unknown): void {
    if (!revealed) {
      reveal();
      return;
    }
    if (!settings.tapZones || answerReadyAt === undefined || performance.now() - answerReadyAt < TAP_GRACE_MS) {
      return;
    }
    const at = typeof x === "number" && x >= 0 && x <= 1 ? x : 0.5;
    void rate(at < 1 / 3 ? 0 : 2);
  }

  /** A play button of the card ("q:0": the question's first sound) plays that sound. */
  function replay(ref: unknown): void {
    const match = typeof ref === "string" ? /^([qa]):(\d+)$/.exec(ref) : null;
    if (!current || !match) {
      return;
    }
    const tag = (match[1] === "q" ? current.questionAv : current.answerAv)[Number(match[2])];
    if (tag?.kind === "sound" && tag.url) {
      sound.play([tag.url]);
    }
  }

  function messageOf(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  /** Anki's night mode follows the app's theme (Settings, else the system). */
  function nightMode(): boolean {
    const theme = document.documentElement.dataset.theme;
    return theme === "dark" || (theme !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
  }

  /**
   * Messages of the card page (public/anki/pocket-card.js): only from our frame, with
   * the token of the page rendered last (a page the frame went to has none).
   */
  function onmessage(event: MessageEvent): void {
    const data = event.data as { pocketCard?: unknown; token?: unknown; href?: unknown; x?: unknown; sound?: unknown } | null;
    if (!frame || event.source !== frame.contentWindow || !page || data?.token !== page.token) {
      return;
    }
    const type = data.pocketCard;
    if (type === "media") {
      // An opaque origin: "*" is the only target that reaches it (the token says it is our page).
      frame.contentWindow?.postMessage({ pocketMedia: page.blobs }, "*");
    } else if (type === "mathjax" && assets) {
      frame.contentWindow?.postMessage({ pocketMathJax: assets.mathJax }, "*");
    } else if (type === "tap") {
      tapped(data.x);
    } else if (type === "play") {
      replay(data.sound);
    } else if (type === "link") {
      openLink(data.href);
    } else if (type === "ready") {
      ready = true;
      if (revealed) {
        answerReadyAt = performance.now();
      }
    }
  }

  /** A link of the card opens outside the app (Safari), if it is a web link to another site. */
  function openLink(href: unknown): void {
    let url: URL;
    try {
      url = new URL(String(href));
    } catch {
      return;
    }
    if ((url.protocol === "https:" || url.protocol === "http:") && url.origin !== location.origin) {
      window.open(url.href, "_blank", "noopener,noreferrer");
    }
  }

  /** A hardware keyboard: space or Enter shows the answer, 1–4 answer. */
  function onkeydown(event: KeyboardEvent): void {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      menuOpen ||
      nav.current.name !== "study"
    ) {
      return;
    }
    if ((event.key === " " || event.key === "Enter") && !revealed && !(event.target instanceof HTMLButtonElement)) {
      event.preventDefault();
      reveal();
    } else if (revealed && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      void rate((Number(event.key) - 1) as Rating);
    }
  }

  onMount(() => {
    night = nightMode();
    const scheme = matchMedia("(prefers-color-scheme: dark)");
    const update = () => (night = nightMode());
    scheme.addEventListener("change", update);
    const themes = new MutationObserver(update);
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    void load();
    return () => {
      gone = true;
      scheme.removeEventListener("change", update);
      themes.disconnect();
      sound.stop();
      current?.release();
    };
  });
</script>

<svelte:window {onmessage} {onkeydown} />

<div
  class="study"
  class:night
  data-card-id={current?.card.card ? String(current.card.card.id) : undefined}
  data-note-id={current?.card.card ? String(current.card.card.noteId) : undefined}
>
  <NavBar {title}>
    {#snippet trailing()}
      <button
        type="button"
        class="bar-button"
        aria-label="Undo"
        title={undoable ? `Undo ${undoable}` : undefined}
        disabled={undoable === null || busy || !!failure}
        onclick={() => void undoLast()}
      >
        <Icon name="undo" size={24} weight={2} />
      </button>
      <button
        type="button"
        class="bar-button"
        aria-label="More"
        aria-haspopup="dialog"
        disabled={!current || busy || !!failure}
        onclick={() => (menuOpen = true)}
      >
        <Icon name="more" size={24} weight={1.8} />
      </button>
    {/snippet}
  </NavBar>

  <div class="counts chrome" data-testid="study-counts" role="group" aria-label="Cards left">
    {#if counts}
      <span class="count new" data-count="new" aria-current={queue === QueuedCards_Queue.NEW}>{counts.newCount}</span>
      <span class="count learn" data-count="learn" aria-current={queue === QueuedCards_Queue.LEARNING}
        >{counts.learnCount}</span
      >
      <span class="count due" data-count="due" aria-current={queue === QueuedCards_Queue.REVIEW}>{counts.reviewCount}</span>
    {/if}
  </div>

  <div class="card-area">
    {#if current && flag !== 0}
      <div
        class="flag-strip"
        data-testid="card-flag"
        data-flag={flag}
        style:background={FLAGS[flag - 1].colour}
        role="img"
        aria-label="{FLAGS[flag - 1].name} flag"
      ></div>
    {/if}
    {#if current && marked}
      <span class="marked" data-testid="card-marked" role="img" aria-label="Marked">★</span>
    {/if}
    {#if page && strays > MAX_STRAYS}
      <p class="stray">This card keeps opening another page, so it can't be shown.</p>
    {:else if page}
      <iframe
        bind:this={frame}
        data-testid="card-frame"
        data-ready={ready ? "" : undefined}
        title="Card"
        sandbox="allow-scripts"
        srcdoc={page.doc}
        onload={onframeload}
      ></iframe>
    {:else if !failure}
      <div class="loading"><Spinner label="Loading the card" /></div>
    {/if}
  </div>

  <div class="bottom chrome">
    {#if failure}
      <div class="failure" role="alert">
        <p class="failure-title">{failure.title}</p>
        <p class="failure-message">{failure.message}</p>
        <Button variant="tinted" wide onclick={failure.retry}>Try again</Button>
      </div>
    {:else if revealed}
      <div class="answers">
        {#each RATINGS as { rating, name } (rating)}
          <button
            type="button"
            class="answer {name.toLowerCase()}"
            data-answer={name}
            disabled={busy}
            onclick={() => void rate(rating)}
          >
            {#if settings.showIntervals}
              <span class="interval" data-interval>{current?.intervals[rating]}</span>
            {/if}
            <span class="label" data-label>{name}</span>
          </button>
        {/each}
      </div>
    {:else}
      <Button variant="tinted" wide disabled={busy || !current} onclick={reveal}>Show Answer</Button>
    {/if}
  </div>
</div>

<CardMenu
  open={menuOpen}
  {flag}
  {marked}
  onclose={() => (menuOpen = false)}
  onflag={chooseFlag}
  onmark={toggleMark}
  onbury={(scope) => hide("bury", scope)}
  onsuspend={(scope) => hide("suspend", scope)}
  oninfo={showInfo}
  onsource={pdfSource?()=>openSource(pdfSource!):undefined}
/>

<style>
  .study {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    /* Anki's card background (Basic: white; night mode: Anki's --canvas). */
    background: #ffffff;
  }

  .study.night {
    background: #2c2c2c;
  }

  .bar-button {
    display: grid;
    place-items: center;
    width: var(--touch);
    height: var(--touch);
    color: var(--tint);
  }

  .bar-button:disabled {
    color: var(--label-tertiary);
    cursor: default;
  }

  .counts {
    display: flex;
    justify-content: center;
    gap: 14px;
    min-height: 28px;
    padding: 4px calc(var(--safe-right) + 16px) 6px calc(var(--safe-left) + 16px);
    font: 600 15px/18px var(--font);
    letter-spacing: -0.24px;
    font-variant-numeric: tabular-nums;
    background: var(--bar);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
    box-shadow: 0 0.5px 0 var(--bar-hairline);
  }

  .count {
    min-width: 20px;
    text-align: center;
    text-underline-offset: 3px;
    text-decoration-thickness: 2px;
  }

  .count[aria-current="true"] {
    text-decoration-line: underline;
  }

  .new {
    color: var(--tint);
  }

  .learn {
    color: var(--red);
  }

  .due {
    color: var(--green);
  }

  .card-area {
    position: relative;
    flex: 1;
    min-height: 0;
  }

  /* The card's flag: a strip of its colour along the card's top (over the frame). */
  .flag-strip {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    z-index: 1;
    height: 5px;
    pointer-events: none;
  }

  /* A marked note: a yellow star in the card's top corner, as in Anki. */
  .marked {
    position: absolute;
    top: 8px;
    right: calc(var(--safe-right) + 10px);
    z-index: 1;
    font-size: 26px;
    line-height: 1;
    color: #ffcc00;
    -webkit-text-stroke: 1px rgba(0, 0, 0, 0.45);
    pointer-events: none;
  }

  iframe {
    display: block;
    width: 100%;
    height: 100%;
    border: 0;
    background: transparent;
    color-scheme: normal;
  }

  .stray {
    margin: 0;
    padding: 22vh 32px 0;
    text-align: center;
    font: 400 15px/20px var(--font);
    color: var(--label-secondary);
  }

  .loading {
    display: flex;
    justify-content: center;
    padding-top: 22vh;
  }

  .bottom {
    display: flex;
    justify-content: center;
    min-height: 74px;
    padding: 12px calc(var(--safe-right) + 12px) calc(var(--safe-bottom) + 12px) calc(var(--safe-left) + 12px);
    background: var(--bar);
    -webkit-backdrop-filter: saturate(180%) blur(20px);
    backdrop-filter: saturate(180%) blur(20px);
    box-shadow: 0 -0.5px 0 var(--bar-hairline);
  }

  .bottom :global(.button.wide) {
    max-width: none;
  }

  .answers {
    flex: 1;
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  .answer {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    min-height: 54px;
    padding: 6px 2px;
    border-radius: 12px;
    background: var(--fill-tertiary);
    transition:
      opacity 120ms,
      background-color 120ms;
  }

  .answer:active:not(:disabled) {
    background: var(--fill);
  }

  .answer:disabled {
    opacity: 0.45;
    cursor: default;
  }

  .interval {
    font: 400 13px/16px var(--font);
    letter-spacing: -0.08px;
    color: var(--label-secondary);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .label {
    font: 600 17px/22px var(--font);
    letter-spacing: -0.41px;
  }

  .again .label {
    color: var(--red);
  }

  .hard .label {
    color: var(--orange);
  }

  .good .label {
    color: var(--green);
  }

  .easy .label {
    color: var(--tint);
  }

  .failure {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    text-align: center;
  }

  .failure-title {
    margin: 0;
    font: 600 17px/22px var(--font);
    color: var(--red);
  }

  .failure-message {
    margin: 0 0 8px;
    max-width: 340px;
    font: 400 15px/20px var(--font);
    letter-spacing: -0.24px;
    color: var(--label-secondary);
    overflow-wrap: anywhere;
  }
</style>
