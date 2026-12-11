<script lang="ts">
  // A List row with an iOS switch: the label names it (role="switch").
  let {
    label,
    checked,
    onchange,
  }: {
    label: string;
    checked: boolean;
    onchange: (on: boolean) => void;
  } = $props();
</script>

<li class="row-item">
  <label class="row">
    <span class="label">{label}</span>
    <input
      type="checkbox"
      role="switch"
      class="switch"
      {checked}
      onchange={(event) => onchange(event.currentTarget.checked)}
    />
  </label>
</li>

<style>
  .row-item {
    position: relative;
  }

  .row-item:not(:first-child)::before {
    content: "";
    position: absolute;
    top: 0;
    left: 16px;
    right: 0;
    height: 0.5px;
    background: var(--separator);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: var(--touch);
    padding: 6px 16px;
    color: var(--label);
  }

  .label {
    flex: 1;
    min-width: 0;
  }

  /* iOS switch: 51×31, green when on. */
  .switch {
    -webkit-appearance: none;
    appearance: none;
    position: relative;
    flex: none;
    width: 51px;
    height: 31px;
    margin: 0;
    border-radius: 16px;
    background: var(--fill);
    cursor: pointer;
    transition: background-color 200ms;
  }

  .switch::after {
    content: "";
    position: absolute;
    top: 2px;
    left: 2px;
    width: 27px;
    height: 27px;
    border-radius: 50%;
    background: #ffffff;
    box-shadow:
      0 3px 8px rgba(0, 0, 0, 0.15),
      0 3px 1px rgba(0, 0, 0, 0.06);
    transition: transform 200ms var(--ease-ios);
  }

  .switch:checked {
    background: var(--green);
  }

  .switch:checked::after {
    transform: translateX(20px);
  }

  .switch:focus-visible {
    outline: 2px solid var(--tint);
    outline-offset: 2px;
  }
</style>
