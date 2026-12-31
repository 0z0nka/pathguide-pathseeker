<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    title?: string;
    children: Snippet;
  }

  let { title, children }: Props = $props();
</script>

<section class="panel">
  {#if title}
    <header>{title}</header>
  {/if}
  <div class="body">
    {@render children()}
  </div>
</section>

<style>
  .panel {
    background: var(--bg-raised);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    overflow: hidden;
  }

  header {
    font-family: var(--font-head);
    color: var(--gold);
    background: var(--bg-panel);
    border-bottom: 1px solid var(--line-strong);
    padding: 7px 12px;
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
  }

  .body {
    padding: var(--gap);
  }
</style>
