<script lang="ts">
  // Full-screen states before the app can show: starting, open in another tab, failed.
  import Button from "../ui/Button.svelte";
  import Icon, { type IconName } from "../ui/Icon.svelte";

  let {
    title,
    message,
    icon,
    busy = false,
    action,
    onaction,
  }: {
    title: string;
    message?: string;
    icon?: IconName;
    /** Shows the activity indicator (with `message` under it). */
    busy?: boolean;
    /** Label of the button (e.g. "Try again"); none if undefined. */
    action?: string;
    onaction?: () => void;
  } = $props();
</script>

<main class="boot">
  <div class="mark" aria-hidden="true">
    {#if icon}
      <Icon name={icon} size={40} weight={1.6} />
    {:else}
      <img src="{import.meta.env.BASE_URL}icons/icon-192.png" alt="" width="76" height="76" />
    {/if}
  </div>
  <h1>{title}</h1>
  {#if busy}
    <div class="spinner" role="progressbar" aria-label="Working">
      {#each { length: 8 }, i}
        <span style="transform: rotate({i * 45}deg); animation-delay: {(i - 8) * 0.1}s"></span>
      {/each}
    </div>
  {/if}
  {#if message}
    <p class="message">{message}</p>
  {/if}
  {#if action}
    <div class="action">
      <Button wide onclick={onaction}>{action}</Button>
    </div>
  {/if}
</main>

<style>
  .boot {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding: calc(var(--safe-top) + 24px) calc(var(--safe-right) + 32px) calc(var(--safe-bottom) + 24px)
      calc(var(--safe-left) + 32px);
    text-align: center;
    background: var(--bg-grouped);
  }

  .mark {
    display: grid;
    place-items: center;
    width: 76px;
    height: 76px;
    margin-bottom: 20px;
    border-radius: 18px;
    overflow: hidden;
    color: var(--tint);
    background: var(--bg-grouped-cell);
  }

  .mark img {
    display: block;
  }

  h1 {
    margin: 0;
    max-width: 320px;
    font: 700 22px/28px var(--font-display);
    letter-spacing: 0.35px;
  }

  .message {
    margin: 10px 0 0;
    max-width: 320px;
    font-size: 15px;
    line-height: 20px;
    letter-spacing: -0.24px;
    color: var(--label-secondary);
    overflow-wrap: anywhere;
  }

  .action {
    width: 100%;
    display: flex;
    justify-content: center;
    margin-top: 28px;
  }

  /* The iOS activity indicator: 8 fading spokes. */
  .spinner {
    position: relative;
    width: 24px;
    height: 24px;
    margin-top: 18px;
  }

  .spinner span {
    position: absolute;
    left: 10.5px;
    top: 0;
    width: 3px;
    height: 7px;
    border-radius: 1.5px;
    background: var(--gray);
    transform-origin: 1.5px 12px;
    animation: spoke 0.8s linear infinite;
  }

  @keyframes spoke {
    from {
      opacity: 1;
    }
    to {
      opacity: 0.2;
    }
  }
</style>
