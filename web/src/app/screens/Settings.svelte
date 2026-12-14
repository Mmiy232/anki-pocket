<script lang="ts">
  // Settings: the app's look (theme, card text size), study (tap zones, intervals on the
  // answer buttons), what this app is, the storage it uses, and its source code. The
  // look and study settings belong to this device (settings.svelte.ts, localStorage).
  // "Available Offline" says whether the app opens without a network (offline.ts).
  // Backup settings come in Phase 2c.
  import { onMount } from "svelte";
  import { storageUsage } from "../../engine/storage";
  import { formatBytes } from "../format";
  import { nav } from "../nav.svelte";
  import { availableOffline } from "../offline";
  import { FONT_SCALES, settings, type Theme } from "../settings.svelte";
  import Icon from "../ui/Icon.svelte";
  import List from "../ui/List.svelte";
  import Limits from "./Limits.svelte";
  import Backups from "./Backups.svelte";
  import Page from "../ui/Page.svelte";
  import Row from "../ui/Row.svelte";
  import SwitchRow from "../ui/SwitchRow.svelte";

  const SOURCE_URL = "https://github.com/Mmiy232/anki-pocket";

  const THEMES: { theme: Theme; label: string }[] = [
    { theme: "auto", label: "Automatic" },
    { theme: "light", label: "Light" },
    { theme: "dark", label: "Dark" },
  ];

  let storage = $state("…");
  /** "Yes" when the app opens without a network (sw.js and its full cache: offline.ts). */
  let offline = $state("…");

  // Checked again each time the Settings tab is selected (the cache may have been
  // filled, or evicted, meanwhile).
  $effect(() => {
    if (nav.tab === "settings") {
      availableOffline().then(
        (yes) => (offline = yes ? "Yes" : "No"),
        () => (offline = "No"),
      );
    }
  });

  const scaleIndex = $derived((FONT_SCALES as readonly number[]).indexOf(settings.fontScale));

  function step(by: -1 | 1): void {
    const next = FONT_SCALES[scaleIndex + by];
    if (next !== undefined) {
      settings.fontScale = next;
    }
  }

  onMount(() => {
    storageUsage().then(
      ({ usedBytes, quotaBytes }) => (storage = `${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)}`),
      () => (storage = "Unknown"),
    );
  });
</script>

<Page title="Settings" large>
  <List header="Appearance" footer="Automatic follows the iPhone's light or dark appearance.">
    <li class="choices">
      <div role="radiogroup" aria-label="Theme">
      {#each THEMES as { theme, label } (theme)}
        <button
          type="button"
          class="choice chrome"
          role="radio"
          aria-checked={settings.theme === theme}
          onclick={() => (settings.theme = theme)}
        >
          <span class="choice-label">{label}</span>
          {#if settings.theme === theme}
            <span class="check"><Icon name="check" size={20} weight={2.4} /></span>
          {/if}
        </button>
      {/each}
      </div>
    </li>
  </List>
  <List header="Cards">
    <Row label="Card Text Size">
      {#snippet detail()}
        <span class="stepper">
          <button
            type="button"
            class="step chrome"
            aria-label="Smaller card text"
            disabled={scaleIndex <= 0}
            onclick={() => step(-1)}>−</button
          >
          <span class="scale" data-testid="font-scale">{Math.round(settings.fontScale * 100)}%</span>
          <button
            type="button"
            class="step chrome"
            aria-label="Larger card text"
            disabled={scaleIndex >= FONT_SCALES.length - 1}
            onclick={() => step(1)}>+</button
          >
        </span>
      {/snippet}
    </Row>
  </List>
  <List
    header="Study"
    footer="On the question, a tap anywhere on the card shows the answer. With tap zones on, a tap on the answer answers it: the left third Again, anywhere else Good."
  >
    <SwitchRow label="Tap Zones" checked={settings.tapZones} onchange={(on) => (settings.tapZones = on)} />
    <SwitchRow label="Show Intervals" checked={settings.showIntervals} onchange={(on) => (settings.showIntervals = on)} />
  </List>
  <List header="About">
    <Row label="Version" value={__APP_VERSION__} />
    <Row label="Engine" value="Anki 26.11" />
  </List>
  <List header="Storage" footer="Your collection and its media stay on this iPhone.">
    <Row label="Used">
      {#snippet detail()}<span data-testid="storage">{storage}</span>{/snippet}
    </Row>
    <Row label="Available Offline">
      {#snippet detail()}<span data-testid="offline">{offline}</span>{/snippet}
    </Row>
  </List>
  <List
    footer="Anki Pocket is free software under the GNU AGPL 3.0 or later. It runs the engine of Anki (ankitects/anki). It is not made by or affiliated with Ankitects."
  >
    <Row label="Source code (AGPL-3.0)" href={SOURCE_URL} />
  </List>
<Limits/>
  <Backups/>
</Page>

<style>
  .choices {
    display: block;
  }

  .choice {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    min-height: var(--touch);
    padding: 11px 16px;
    text-align: left;
    color: var(--label);
  }

  .choice:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .choice:active {
    background: var(--bg-grouped-cell-pressed);
  }

  .choice-label {
    flex: 1;
  }

  .check {
    color: var(--tint);
  }

  .stepper {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    color: var(--label);
  }

  .scale {
    min-width: 52px;
    text-align: center;
    color: var(--label-secondary);
  }

  .step {
    display: grid;
    place-items: center;
    width: 44px;
    height: 32px;
    border-radius: 8px;
    background: var(--fill-tertiary);
    font: 500 20px/1 var(--font);
    color: var(--tint);
  }

  .step:disabled {
    color: var(--label-tertiary);
    cursor: default;
  }
</style>
