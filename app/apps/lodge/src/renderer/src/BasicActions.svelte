<script lang="ts">
  import type { BasicActionView } from '../../shared/types';

  /**
   * Окно базовых действий (как на снимках 19–21): «В бою», «Исследование», «Отдых».
   * У каждого действия — навык и бонус; у атакующих («Захватить», «Сбить с ног») — кнопки со штрафом −5 и −10.
   * Действия, для которых нужна обученность, а её нет, — серые (их всё равно можно нажать).
   */
  interface Props {
    actorName: string;
    actions: BasicActionView[];
    targetName: string | null;
    onrun: (key: string, map: 0 | 1 | 2) => void;
    onopencard?: (action: BasicActionView) => void;
    onclose: () => void;
  }

  let { actorName, actions, targetName, onrun, onopencard, onclose }: Props = $props();

  let section = $state<'encounter' | 'exploration' | 'downtime'>('encounter');
  let query = $state('');
  const SECTIONS: { id: 'encounter' | 'exploration' | 'downtime'; label: string }[] = [
    { id: 'encounter', label: 'В бою' },
    { id: 'exploration', label: 'Исследование' },
    { id: 'downtime', label: 'Отдых и время' },
  ];
  const shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions.filter((action) => action.section === section);
    return actions.filter(
      (action) =>
        action.name.toLowerCase().includes(q) ||
        (action.skillShort ?? '').toLowerCase().includes(q) ||
        (action.skill ?? '').toLowerCase().includes(q),
    );
  });
  const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-label="Действия: {actorName}">
    <header>
      <h3>Действия — {actorName}</h3>
      <span class="dim small">{targetName ? `цель: ${targetName}` : 'цель не выбрана: сложность — по выбору в окне броска'}</span>
      <button class="plain" onclick={onclose}>Закрыть</button>
    </header>
    <nav class="tabs">
      {#each SECTIONS as item (item.id)}
        <button class="tab" class:active={section === item.id} onclick={() => (section = item.id)}>{item.label} · {actions.filter((action) => action.section === item.id).length}</button>
      {/each}
    </nav>
    <input class="search" type="search" placeholder="Поиск по всем действиям и навыкам…" bind:value={query} />
    <div class="grid">
      {#each shown as action (action.key)}
        <div class="action" class:untrained={action.untrained} title={action.untrained ? 'Нужна обученность в этом навыке' : ''}>
          {#if action.uuid && onopencard}
            <button
              class="card-link-btn"
              type="button"
              title="Открыть карточку правила"
              onclick={() => onopencard?.(action)}
            >ℹ</button>
          {/if}
          <button class="main" onclick={() => onrun(action.key, 0)}>
            {#if action.skillShort}<span class="skill">{action.skillShort}</span>{/if}
            <span class="name">{action.name}</span>
            {#if action.glyph}<span class="glyph">{action.glyph}</span>{/if}
            {#if action.modifier !== null}<span class="mod">{signed(action.modifier)}</span>{/if}
          </button>
          {#if action.attack}
            <button class="map" title="Вторая атака за ход: штраф −5" onclick={() => onrun(action.key, 1)}>−5</button>
            <button class="map" title="Третья атака за ход: штраф −10" onclick={() => onrun(action.key, 2)}>−10</button>
          {/if}
        </div>
      {:else}
        <p class="dim">Здесь пусто.</p>
      {/each}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(1100px, 96vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 16px 16px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  header {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }

  header h3 {
    flex: 1;
  }

  .tabs {
    display: flex;
    gap: 4px;
    border-bottom: 1px solid var(--line-strong);
  }

  .tab {
    border: none;
    border-radius: 0;
    background: transparent;
    padding: 6px 14px;
    font-family: var(--font-head);
    font-size: 17px;
    color: var(--text-dim);
  }

  .tab.active {
    color: var(--gold-bright);
    box-shadow: inset 0 -2px 0 var(--gold);
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
    gap: 5px;
    overflow-y: auto;
    min-height: 0;
    padding: 4px 0;
  }

  .action {
    display: flex;
    align-items: stretch;
    gap: 3px;
  }

  .card-link-btn {
    padding: 0 7px;
    border-radius: var(--radius) 0 0 var(--radius);
    border-right: none;
    background: var(--bg-soft);
    color: var(--gold);
    font-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
  }

  .card-link-btn:hover {
    background: var(--chip);
    color: var(--gold-bright);
  }

  .main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    padding: 5px 10px;
  }

  .action.untrained .main {
    opacity: 0.5;
  }

  .skill {
    font-size: 11px;
    color: var(--gold-bright);
    min-width: 30px;
  }

  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .search {
    width: 100%;
    padding: 6px 10px;
    border-radius: 6px;
    border: 1px solid var(--line);
    background: var(--bg-soft);
    color: var(--text);
    font-size: 13px;
  }

  .glyph {
    font-family: 'Pathfinder2eActions', var(--font-head);
    font-size: 12px;
    color: var(--text-dim);
    border: 1px solid var(--line);
    border-radius: 3px;
    padding: 0 4px;
    line-height: 1.2;
  }

  .mod {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--text-dim);
  }

  .map {
    padding: 0 8px;
    font-size: 13px;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 3px 10px;
    font-size: 13px;
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
