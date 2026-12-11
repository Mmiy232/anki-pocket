<script lang="ts">
  // The iOS activity indicator: 8 fading spokes.
  let { label = "Working" }: { label?: string } = $props();
</script>

<div class="spinner" role="progressbar" aria-label={label}>
  {#each { length: 8 }, i}
    <span style="transform: rotate({i * 45}deg); animation-delay: {(i - 8) * 0.1}s"></span>
  {/each}
</div>

<style>
  .spinner {
    position: relative;
    width: 24px;
    height: 24px;
    flex: none;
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
