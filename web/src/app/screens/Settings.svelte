<script lang="ts">
  // Settings (Phase 2a): what this app is, the storage it uses, and its source code.
  // The theme, study and backup settings come in Phase 2c.
  import { onMount } from "svelte";
  import { storageUsage } from "../../engine/storage";
  import List from "../ui/List.svelte";
  import Page from "../ui/Page.svelte";
  import Row from "../ui/Row.svelte";

  const SOURCE_URL = "https://github.com/Mmiy232/anki-pocket";

  let storage = $state("…");

  onMount(() => {
    storageUsage().then(
      ({ usedBytes, quotaBytes }) => (storage = `${formatBytes(usedBytes)} of ${formatBytes(quotaBytes)}`),
      () => (storage = "Unknown"),
    );
  });

  /** Bytes as iOS shows them (powers of 1000): "1.2 MB". */
  function formatBytes(bytes: number): string {
    const units = ["bytes", "KB", "MB", "GB", "TB"];
    let value = bytes;
    let unit = 0;
    while (value >= 1000 && unit < units.length - 1) {
      value /= 1000;
      unit++;
    }
    const digits = unit === 0 || value >= 100 ? 0 : 1;
    return `${value.toFixed(digits)} ${units[unit]}`;
  }
</script>

<Page title="Settings" large>
  <List header="About">
    <Row label="Version" value={__APP_VERSION__} />
    <Row label="Engine" value="Anki 26.11" />
  </List>
  <List header="Storage" footer="Your collection and its media stay on this iPhone.">
    <Row label="Used">
      {#snippet detail()}<span data-testid="storage">{storage}</span>{/snippet}
    </Row>
  </List>
  <List
    footer="Anki Pocket is free software under the GNU AGPL 3.0 or later. It runs the engine of Anki (ankitects/anki). It is not made by or affiliated with Ankitects."
  >
    <Row label="Source code (AGPL-3.0)" href={SOURCE_URL} />
  </List>
</Page>
