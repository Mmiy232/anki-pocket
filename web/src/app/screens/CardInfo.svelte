<script lang="ts">
  // Card Info (from the Study screen's card menu): Anki's card stats — when the card was
  // added and studied, its interval, ease or memory state, its reviews and lapses — and
  // its review log, newest first.
  import { onMount } from "svelte";
  import { cardInfo } from "../../engine/card-actions";
  import type { CardStatsResponse } from "../../engine/proto/anki/stats_pb";
  import { RevlogEntry_ReviewKind } from "../../engine/proto/anki/stats_pb";
  import { formatSeconds, formatSpan, plural } from "../format";
  import Button from "../ui/Button.svelte";
  import List from "../ui/List.svelte";
  import Page from "../ui/Page.svelte";
  import Row from "../ui/Row.svelte";
  import Spinner from "../ui/Spinner.svelte";

  let { cardId, title = "Card Info" }: { cardId: bigint; title?: string } = $props();

  let stats = $state.raw<CardStatsResponse | undefined>();
  let error = $state<string | undefined>();

  const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
  const moment = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });

  /** A Unix time (seconds) as a date. */
  const date = (seconds: bigint) => day.format(new Date(Number(seconds) * 1000));

  const KINDS: Record<RevlogEntry_ReviewKind, string> = {
    [RevlogEntry_ReviewKind.LEARNING]: "Learning",
    [RevlogEntry_ReviewKind.REVIEW]: "Review",
    [RevlogEntry_ReviewKind.RELEARNING]: "Relearning",
    [RevlogEntry_ReviewKind.FILTERED]: "Filtered",
    [RevlogEntry_ReviewKind.MANUAL]: "Manual",
    [RevlogEntry_ReviewKind.RESCHEDULED]: "Rescheduled",
  };
  const RATINGS = ["", "Again", "Hard", "Good", "Easy"];

  /** The rows shown, label and value, in Anki's order; rows without a value are left out. */
  const rows = $derived.by(() => {
    const s = stats;
    if (!s) {
      return [];
    }
    const list: [string, string | undefined][] = [
      ["Added", date(s.added)],
      ["First Review", s.firstReview !== undefined ? date(s.firstReview) : undefined],
      ["Latest Review", s.latestReview !== undefined ? date(s.latestReview) : undefined],
      [
        "Due",
        s.dueDate !== undefined ? date(s.dueDate) : s.duePosition !== undefined ? `New #${s.duePosition}` : undefined,
      ],
      ["Interval", s.interval > 0 ? formatSpan(s.interval * 86_400) : undefined],
      ["Ease", s.ease > 0 ? `${Math.round(s.ease / 10)}%` : undefined],
      ["Stability", s.memoryState ? formatSpan(s.memoryState.stability * 86_400) : undefined],
      ["Difficulty", s.memoryState ? `${Math.round(((s.memoryState.difficulty - 1) / 9) * 100)}%` : undefined],
      ["Retrievability", s.fsrsRetrievability !== undefined ? `${Math.round(s.fsrsRetrievability * 100)}%` : undefined],
      ["Reviews", String(s.reviews)],
      ["Lapses", String(s.lapses)],
      ["Average Time", s.reviews > 0 ? formatSeconds(s.averageSecs) : undefined],
      ["Total Time", s.reviews > 0 ? formatSeconds(s.totalSecs) : undefined],
      ["Card Type", s.cardType],
      ["Note Type", s.notetype],
      ["Deck", s.originalDeck ? `${s.deck} (from ${s.originalDeck})` : s.deck],
      ["Card ID", String(s.cardId)],
      ["Note ID", String(s.noteId)],
    ];
    return list.filter((row): row is [string, string] => row[1] !== undefined);
  });

  /** A review's interval, ease and time taken: "3d · 250% · 4.2s". */
  function numbers(entry: CardStatsResponse["revlog"][number]): string {
    return [
      entry.interval > 0 ? formatSpan(entry.interval) : "—",
      entry.ease > 0 ? `${Math.round(entry.ease / 10)}%` : undefined,
      entry.takenSecs > 0 ? formatSeconds(entry.takenSecs) : undefined,
    ]
      .filter((part) => part !== undefined)
      .join(" · ");
  }

  async function load(): Promise<void> {
    error = undefined;
    try {
      stats = await cardInfo(cardId);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  onMount(() => void load());
</script>

<Page {title}>
  <div class="info">
    {#if error}
      <div class="empty" role="alert">
        <p class="message">Couldn't load the card's info</p>
        <p class="detail">{error}</p>
        <Button variant="tinted" onclick={() => void load()}>Try again</Button>
      </div>
    {:else if !stats}
      <div class="loading"><Spinner label="Loading the card's info" /></div>
    {:else}
      <List>
        {#each rows as [label, value] (label)}
          <Row {label}>
            {#snippet detail()}<span data-info={label}>{value}</span>{/snippet}
          </Row>
        {/each}
      </List>
      <List header="Reviews" footer={stats.revlog.length === 0 ? "No reviews yet." : plural(stats.revlog.length, "entry", "entries")}>
        {#if stats.revlog.length > 0}
          <li class="log-item">
            <ol class="log" data-testid="review-log">
              {#each stats.revlog as entry, i (i)}
                <li class="entry">
                  <span class="when">{moment.format(new Date(Number(entry.time) * 1000))}</span>
                  <span class="what"
                    >{KINDS[entry.reviewKind] ?? "Review"}{#if RATINGS[entry.buttonChosen]}{" · "}<span
                        class="rating rating-{entry.buttonChosen}">{RATINGS[entry.buttonChosen]}</span
                      >{/if}</span
                  >
                  <span class="numbers">{numbers(entry)}</span>
                </li>
              {/each}
            </ol>
          </li>
        {/if}
      </List>
    {/if}
  </div>
</Page>

<style>
  .info {
    padding-top: 16px;
  }

  .loading {
    display: flex;
    justify-content: center;
    padding-top: 22vh;
  }

  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4px;
    padding: 22vh 32px 0;
    text-align: center;
  }

  .message {
    margin: 0;
    font: 600 17px/22px var(--font);
  }

  .detail {
    margin: 0 0 12px;
    font: 400 15px/20px var(--font);
    color: var(--label-secondary);
    overflow-wrap: anywhere;
  }

  .log-item {
    list-style: none;
  }

  .log {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .entry {
    position: relative;
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 2px 12px;
    padding: 10px 16px;
  }

  .entry:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .when {
    grid-column: 1 / -1;
    font: 400 13px/18px var(--font);
    color: var(--label-secondary);
  }

  .what {
    font: 400 15px/20px var(--font);
  }

  .numbers {
    font: 400 15px/20px var(--font);
    color: var(--label-secondary);
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .rating-1 {
    color: var(--red);
  }

  .rating-2 {
    color: var(--orange);
  }

  .rating-3 {
    color: var(--green);
  }

  .rating-4 {
    color: var(--tint);
  }
</style>
