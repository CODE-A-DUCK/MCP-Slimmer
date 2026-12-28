<script lang="ts">
  import { onDestroy } from "svelte";
  let {
    id,
    button,
    label,
    value,
  }: {
    id: string;
    button: string;
    label: string;
    value: string;
  } = $props();
  let input = $state<HTMLInputElement>();
  let message = $state("");
  let timer: ReturnType<typeof setTimeout>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      message = "Copied";
    } catch {
      input?.select();
      message = "Press Ctrl+C";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (message = ""), 1800);
  }
  onDestroy(() => clearTimeout(timer));
</script>

<div class="copy-field">
  <div class="copy-field-head">
    <label for={id}>{label}</label>
  </div>
  <div class="copy-field-control">
    <input readonly {id} aria-label={label} {value} bind:this={input} />
    <button
      class="copy-action server-action"
      id={button}
      type="button"
      aria-label={`Copy ${label}`}
      onclick={copy}
    >
      {#if message === "Copied"}
        <i class="ri-check-line" aria-hidden="true"></i>Copied
      {:else if message}
        {message}
      {:else}
        <i class="ri-file-copy-line" aria-hidden="true"></i>Copy
      {/if}
    </button>
  </div>
</div>
