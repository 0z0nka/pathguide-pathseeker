<script lang="ts">
  import { game } from '../lib/game.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';

  const hasAnyOptions = $derived(
    game.targetOptions.enemies.length > 0 || game.targetOptions.allies.length > 0 || game.targets.length > 0,
  );
</script>

{#if hasAnyOptions}
  <div class="target-bar">
    <button type="button" class="pick-btn" onclick={() => (rollFlow.targetPickerOpen = true)}>
      <span class="ico">◎</span>
      {#if game.targets.length === 0}
        <span class="dim">Выбрать цель…</span>
      {:else}
        <span class="chips">
          {#each game.targets as tid, idx (tid)}
            <span class="tchip" class:primary={idx === 0} class:extra={idx > 0}>
              {game.targetName(tid)}
            </span>
          {/each}
        </span>
      {/if}
    </button>
    {#if game.targets.length > 0}
      <button type="button" class="clear-btn" aria-label="Сбросить цели" onclick={() => game.clearTargets()}>✕</button>
    {/if}
  </div>
{/if}

<style>
  .target-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .pick-btn {
    flex: 1;
    min-width: 0;
    min-height: 36px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
    text-align: left;
  }

  .ico {
    color: var(--gold);
    font-size: 16px;
    flex: none;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    min-width: 0;
  }

  .tchip {
    display: inline-block;
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
  }

  .tchip.primary {
    background: color-mix(in srgb, #e05246 22%, var(--bg));
    border: 1px solid #e05246;
    color: #ffb8b1;
  }

  .tchip.extra {
    background: color-mix(in srgb, var(--gold) 22%, var(--bg));
    border: 1px solid var(--gold);
    color: var(--gold-bright);
  }

  .clear-btn {
    min-width: 34px;
    min-height: 34px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text-dim);
  }
</style>
