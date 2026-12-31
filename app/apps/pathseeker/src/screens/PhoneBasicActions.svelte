<script lang="ts">
  import type { BasicActionView } from '@lodge/core';
  import { backStack, longpress } from '@lodge/ui';
  import { rollFlow } from '../lib/roll-flow.svelte';
  import { ui } from '../lib/ui.svelte';

  const st = $derived(rollFlow.basicActionsState);
  let section = $state<'encounter' | 'exploration' | 'downtime'>('encounter');
  let query = $state('');

  $effect(() => {
    if (!st) return;
    query = '';
    return backStack.push(() => (rollFlow.basicActionsState = null));
  });

  const filtered = $derived.by((): BasicActionView[] => {
    if (!st) return [];
    const q = query.trim().toLowerCase();
    return st.actions.filter((a) => (q ? a.name.toLowerCase().includes(q) || (a.skillShort ?? '').toLowerCase().includes(q) : a.section === section));
  });

  const signed = (v: number): string => (v < 0 ? `−${Math.abs(v)}` : `+${v}`);
</script>

{#if st}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(e) => e.target === e.currentTarget && (rollFlow.basicActionsState = null)}>
    <div class="modal" role="dialog" aria-modal="true" aria-label="Базовые действия">
      <header>
        <h3>Базовые действия</h3>
        <button type="button" class="close" onclick={() => (rollFlow.basicActionsState = null)}>✕</button>
      </header>

      <div class="tabs">
        <button type="button" class:on={section === 'encounter'} onclick={() => (section = 'encounter')}>Бой</button>
        <button type="button" class:on={section === 'exploration'} onclick={() => (section = 'exploration')}>Исследование</button>
        <button type="button" class:on={section === 'downtime'} onclick={() => (section = 'downtime')}>Простой</button>
      </div>

      <input class="search" type="search" placeholder="Поиск действия или навыка…" bind:value={query} />

      <div class="list">
        {#if st.loading}
          <p class="dim">Загрузка действий…</p>
        {:else}
          {#each filtered as action (action.key)}
            <div class="row" class:untrained={action.untrained}>
              <div class="info">
                <div class="name">
                  {#if action.glyph}<span class="glyph">{action.glyph}</span>{/if}
                  {#if action.uuid}
                    <button
                      type="button"
                      class="name-link"
                      onclick={() => void ui.openCard(action.name, { uuid: action.uuid! }, null, { label: action.name, map: Boolean(action.attack), onRun: (map) => void rollFlow.runBasicAction(action.key, map) })}
                    >{action.name}</button>
                  {:else}
                    <span>{action.name}</span>
                  {/if}
                  {#if action.secret}<span title="Скрытая проверка">🔒</span>{/if}
                </div>
                {#if action.skillShort}
                  <div class="dim small">{action.skillShort}{#if action.modifier !== null} {signed(action.modifier)}{/if}{#if action.untrained} · без обуч.{/if}</div>
                {/if}
              </div>
              {#if action.attack}
                <div class="map-btns">
                  <button type="button" class="mini" use:longpress={() => void rollFlow.runBasicAction(action.key, 0, true)} onclick={() => void rollFlow.runBasicAction(action.key, 0)}>0</button>
                  <button type="button" class="mini" use:longpress={() => void rollFlow.runBasicAction(action.key, 1, true)} onclick={() => void rollFlow.runBasicAction(action.key, 1)}>−5</button>
                  <button type="button" class="mini" use:longpress={() => void rollFlow.runBasicAction(action.key, 2, true)} onclick={() => void rollFlow.runBasicAction(action.key, 2)}>−10</button>
                </div>
              {:else}
                <button type="button" class="go" use:longpress={() => void rollFlow.runBasicAction(action.key, 0, true)} onclick={() => void rollFlow.runBasicAction(action.key, 0)}>
                  {action.skill ? 'Бросить' : 'Сделать'}
                </button>
              {/if}
            </div>
          {:else}
            <p class="dim">Ничего не найдено.</p>
          {/each}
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
    width: min(560px, 100%);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px calc(16px + var(--safe-bottom));
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    border-radius: 16px 16px 0 0;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h3 {
    margin: 0;
    font-size: 17px;
  }

  .close {
    width: 34px;
    height: 34px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
  }

  .tabs {
    display: flex;
    gap: 6px;
  }

  .tabs button {
    flex: 1;
    min-height: 34px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text-dim);
  }

  .tabs button.on {
    border-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .search {
    padding: 8px 10px;
    border-radius: 8px;
  }

  .list {
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .row.untrained {
    opacity: 0.6;
  }

  .info {
    flex: 1;
    min-width: 0;
  }

  .name {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 14px;
    font-weight: 500;
  }

  .name-link {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--gold-bright);
    text-decoration: underline;
    font: inherit;
    text-align: left;
  }

  .glyph {
    font-family: 'Pathfinder2eActions', var(--font-body);
    font-size: 13px;
    color: var(--gold);
    font-weight: 700;
    line-height: 1;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .map-btns {
    display: flex;
    gap: 4px;
  }

  .mini,
  .go {
    min-height: 34px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text);
    font-size: 13px;
  }
</style>
