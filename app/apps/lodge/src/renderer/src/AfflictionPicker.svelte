<script lang="ts">
  import type { AfflictionCatalogEntry, AfflictionKind, ParsedAffliction } from '@lodge/data';

  interface Props {
    actorName?: string;
    onpick: (parsed: ParsedAffliction) => void;
    oncustom: () => void;
    oncard?: (uuid: string) => void;
    onclose: () => void;
  }

  let { actorName = '', onpick, oncustom, oncard, onclose }: Props = $props();

  let kind = $state<AfflictionKind | 'all'>('all');
  let text = $state('');
  let rows = $state.raw<AfflictionCatalogEntry[]>([]);
  let loading = $state(false);
  let field = $state<HTMLInputElement | null>(null);
  let generation = 0;

  const KIND_LABEL: Record<AfflictionKind, string> = { disease: 'болезнь', poison: 'яд', curse: 'проклятие', drug: 'препарат' };
  const SAVE_SHORT: Record<string, string> = { fortitude: 'Стойк.', reflex: 'Реакц.', will: 'Воля' };

  $effect(() => {
    void kind;
    void text;
    const mine = ++generation;
    loading = true;
    const timer = setTimeout(() => {
      void window.lodge.libraryAfflictions({ text, kind, limit: 150 }).then((list) => {
        if (mine !== generation) return;
        rows = list;
        loading = false;
      });
    }, 120);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    field?.focus();
  });
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-label="Выбор болезни или недуга">
    <header>
      <h3>Болезни, яды и проклятия{actorName ? ` — ${actorName}` : ''}</h3>
      <button class="custom-btn" onclick={oncustom}>Свой недуг вручную…</button>
      <button class="close" onclick={onclose} aria-label="Закрыть">×</button>
    </header>
    <div class="toolbar">
      <div class="kinds">
        <button class="chip" class:active={kind === 'all'} onclick={() => (kind = 'all')}>Все</button>
        <button class="chip" class:active={kind === 'disease'} onclick={() => (kind = 'disease')}>Болезни</button>
        <button class="chip" class:active={kind === 'poison'} onclick={() => (kind = 'poison')}>Яды</button>
        <button class="chip" class:active={kind === 'curse'} onclick={() => (kind = 'curse')}>Проклятия</button>
      </div>
      <input type="search" placeholder="Поиск по названию или источнику" bind:value={text} bind:this={field} spellcheck="false" />
      <span class="dim small">{loading ? '…' : `найдено ${rows.length}`}</span>
    </div>

    <div class="list">
      {#each rows as entry (entry.id)}
        <div class="row">
          <button class="pick" onclick={() => onpick(entry.affliction)}>
            <span class="title">
              <b>{entry.name}</b>
              <span class="tag kind-{entry.kind}">{KIND_LABEL[entry.kind]}</span>
              {#if entry.level !== null}<span class="dim small">ур. {entry.level}</span>{/if}
              {#if entry.dc !== null}<span class="dim small">· {SAVE_SHORT[entry.save] ?? entry.save} КС {entry.dc}</span>{/if}
            </span>
            <span class="sub">
              {#if entry.nameEn && entry.nameEn !== entry.name}{entry.nameEn} · {/if}
              {#if entry.sourceName}{entry.sourceName} · {/if}
              {entry.affliction.stages.length} стад.
            </span>
          </button>
          {#if entry.uuid && oncard}
            <button class="plain" title="Открыть источник в библиотеке" onclick={() => oncard(entry.uuid!)}>Описание</button>
          {/if}
          <button class="apply" onclick={() => onpick(entry.affliction)}>Наложить…</button>
        </div>
      {:else}
        {#if !loading}<p class="empty">Ничего не нашлось. Попробуй изменить поиск или нажми «Свой недуг вручную…».</p>{/if}
      {/each}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 62;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .dialog {
    width: min(760px, 94vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 16px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 18px 50px rgba(0, 0, 0, 0.72);
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  header h3 {
    flex: 1;
    margin: 0;
    color: var(--gold-bright);
    font-size: 17px;
  }

  .custom-btn {
    padding: 4px 10px;
    font-size: 13px;
  }

  .close {
    border: none;
    background: transparent;
    color: var(--text-dim);
    font-size: 20px;
    line-height: 1;
    padding: 2px 6px;
  }

  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .kinds {
    display: flex;
    gap: 4px;
  }

  .chip {
    padding: 4px 9px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: transparent;
    color: var(--text-dim);
    font-size: 13px;
  }

  .chip.active {
    border-color: var(--gold);
    background: var(--green-deep);
    color: var(--gold-bright);
  }

  input[type='search'] {
    flex: 1;
    min-width: 180px;
  }

  .list {
    flex: 1;
    min-height: 220px;
    overflow-y: auto;
    border-top: 1px solid var(--line);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 4px 2px;
    border-bottom: 1px solid var(--line);
  }

  .pick {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 6px;
    border: none;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .pick:hover {
    background: var(--bg-soft);
  }

  .title {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }

  .sub {
    font-size: 12px;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tag {
    padding: 0 6px;
    border-radius: 8px;
    font-size: 11px;
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }

  .tag.kind-disease {
    border-color: var(--warn);
    color: var(--warn);
  }

  .tag.kind-poison {
    border-color: #7cc068;
    color: #9be084;
  }

  .tag.kind-curse {
    border-color: #b48ce0;
    color: #cfb0f5;
  }

  .plain,
  .apply {
    flex: none;
    padding: 4px 9px;
    font-size: 12px;
  }

  .apply {
    border-color: var(--gold-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .empty {
    padding: 20px;
    text-align: center;
    color: var(--text-dim);
  }
</style>
