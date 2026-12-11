<script lang="ts">
  // A screen that is not built yet: its title and a short note.
  import Icon, { type IconName } from "../ui/Icon.svelte";
  import Page from "../ui/Page.svelte";

  let {
    title,
    icon,
    message = "Coming in the next update",
    detail,
    large = false,
  }: { title: string; icon?: IconName; message?: string; detail?: string; large?: boolean } = $props();
</script>

<Page {title} {large}>
  <div class="empty">
    {#if icon}
      <div class="glyph"><Icon name={icon} size={44} weight={1.4} /></div>
    {/if}
    <p class="message">{message}</p>
    {#if detail}
      <p class="detail">{detail}</p>
    {/if}
  </div>
</Page>

<style>
  .empty {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 18vh 32px 0;
    text-align: center;
  }

  .glyph {
    color: var(--label-tertiary);
    margin-bottom: 14px;
  }

  .message {
    margin: 0;
    font: 600 20px/25px var(--font-display);
    letter-spacing: 0.38px;
    color: var(--label-secondary);
  }

  .detail {
    margin: 8px 0 0;
    max-width: 300px;
    font-size: 15px;
    line-height: 20px;
    letter-spacing: -0.24px;
    color: var(--label-secondary);
  }
</style>
