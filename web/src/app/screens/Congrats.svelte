<script lang="ts">
  // A finished deck: Anki's congratulations, today's studied line and the way back to
  // the deck list. Study puts it in its own place (nav.replace), so Back goes to Decks.
  import { onMount } from "svelte";
  import { studiedToday } from "../../engine/decks";
  import { nav } from "../nav.svelte";
  import Button from "../ui/Button.svelte";
  import Icon from "../ui/Icon.svelte";
  import Page from "../ui/Page.svelte";

  let { title }: { title: string; deckId?: bigint } = $props();

  let studied = $state("");

  onMount(() => {
    studiedToday().then(
      (line) => (studied = line),
      (e) => console.error("could not read today's studies:", e),
    );
  });
</script>

<Page {title}>
  <div class="done">
    <div class="glyph"><Icon name="done" size={56} weight={1.4} /></div>
    <p class="message">Congratulations! You have finished this deck for now.</p>
    <p class="studied" data-testid="congrats-studied">{studied}</p>
    <div class="action">
      <Button variant="tinted" onclick={() => nav.pop()}>Back to Decks</Button>
    </div>
  </div>
</Page>

<style>
  .done {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 16vh 32px 0;
    text-align: center;
  }

  .glyph {
    color: var(--green);
    margin-bottom: 16px;
  }

  .message {
    margin: 0;
    max-width: 320px;
    font: 600 20px/25px var(--font-display);
    letter-spacing: 0.38px;
  }

  .studied {
    margin: 10px 0 0;
    min-height: 20px;
    max-width: 320px;
    font-size: 15px;
    line-height: 20px;
    letter-spacing: -0.24px;
    color: var(--label-secondary);
  }

  .action {
    margin-top: 28px;
  }
</style>
