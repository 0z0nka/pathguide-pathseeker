<script lang="ts">
  import { backStack, ItemIcon } from '@lodge/ui';
  import { game } from '../lib/game.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';

  const open = $derived(rollFlow.targetPickerOpen);
  $effect(() => {
    if (!open) return;
    return backStack.push(() => (rollFlow.targetPickerOpen = false));
  });

  const options = $derived(game.targetOptions);
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(e) => e.target === e.currentTarget && (rollFlow.targetPickerOpen = false)}>
    <div class="modal" role="dialog" aria-modal="true" aria-label="Выбор целей">
      <header>
        <h3>Выбор целей</h3>
        {#if game.targets.length > 0}
          <button type="button" class="mini" onclick={() => game.clearTargets()}>Сбросить ({game.targets.length})</button>
        {/if}
        <button type="button" class="close" onclick={() => (rollFlow.targetPickerOpen = false)}>Готово</button>
      </header>

      <div class="list">
        {#if options.enemies.length > 0}
          <div class="sec">Враги ({options.enemies.length})</div>
          {#each options.enemies as item (item.id)}
            {@const idx = game.targets.indexOf(item.id)}
            <div class="row" class:picked={idx >= 0} class:primary={idx === 0} class:dead={item.dead}>
              <button type="button" class="main" onclick={() => game.toggleTarget(item.id)}>
                <ItemIcon img={item.img} kind="creature" size={30} />
                <span class="name">{item.name}{#if item.dead} <span class="dim">(повержен)</span>{/if}</span>
                <span class="badge">
                  {#if idx === 0}Основная{:else if idx > 0}Доп. #{idx}{/if}
                </span>
              </button>
              {#if idx > 0}
                <button type="button" class="make-primary" onclick={() => game.setPrimaryTarget(item.id)}>Основной</button>
              {/if}
            </div>
          {/each}
        {/if}

        {#if options.allies.length > 0}
          <div class="sec">Союзники и группа ({options.allies.length})</div>
          {#each options.allies as item (item.id)}
            {@const idx = game.targets.indexOf(item.id)}
            <div class="row" class:picked={idx >= 0} class:primary={idx === 0} class:dead={item.dead}>
              <button type="button" class="main" onclick={() => game.toggleTarget(item.id)}>
                <ItemIcon img={item.img} kind="character" size={30} />
                <span class="name">{item.name}{#if item.dead} <span class="dim">(0 ОЗ)</span>{/if}</span>
                <span class="badge">
                  {#if idx === 0}Основная{:else if idx > 0}Доп. #{idx}{/if}
                </span>
              </button>
              {#if idx > 0}
                <button type="button" class="make-primary" onclick={() => game.setPrimaryTarget(item.id)}>Основной</button>
              {/if}
            </div>
          {/each}
        {/if}

        {#if options.enemies.length === 0 && options.allies.length === 0}
          <p class="dim empty">Нет доступных целей (подключитесь к Ложе или начните бой).</p>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .modal {
    width: min(540px, 100%);
    max-height: 82vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    border-radius: 14px 14px 0 0;
    padding: 12px 14px 20px;
    gap: 10px;
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  h3 {
    flex: 1;
    margin: 0;
    font-size: 17px;
  }

  .close {
    min-height: 36px;
    padding: 6px 14px;
    border-radius: 8px;
    background: var(--gold);
    color: #16120c;
    font-weight: 700;
    border: none;
  }

  .mini {
    min-height: 32px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text-soft);
  }

  .list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .sec {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-dim);
    margin-top: 6px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    border: 1px solid var(--line);
    border-radius: 10px;
    background: var(--bg);
    overflow: hidden;
  }

  .row.primary {
    border-color: #e05246;
    background: color-mix(in srgb, #e05246 12%, var(--bg));
  }

  .row.picked:not(.primary) {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 12%, var(--bg));
  }

  .row.dead {
    opacity: 0.65;
  }

  .main {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    background: transparent;
    border: none;
    color: var(--text);
    text-align: left;
    min-height: 46px;
  }

  .name {
    flex: 1;
    font-size: 15px;
    font-weight: 500;
  }

  .badge {
    font-size: 12px;
    color: var(--gold-bright);
    font-weight: 600;
  }

  .make-primary {
    margin-right: 8px;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text-soft);
    font-size: 12px;
  }

  .empty {
    padding: 16px 4px;
    text-align: center;
  }
</style>
