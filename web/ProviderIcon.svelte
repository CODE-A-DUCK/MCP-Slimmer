<script lang="ts">
  let { src }: { src?: string } = $props();
  let failedSrc = $state("");
</script>

{#if !src || failedSrc === src}
  <i class="ri-global-line" aria-hidden="true"></i>
{:else}
  <img {src} alt="" onerror={() => (failedSrc = src)} />
{/if}
