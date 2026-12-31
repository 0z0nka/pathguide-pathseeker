<script lang="ts">
  import type { ItemCastContext, SpellSummonView, SpellView } from '@lodge/core';
  import type { LibraryRow } from '@lodge/data';
  import { ItemIcon } from '@lodge/ui';

  interface Props {
    actorId: string;
    spell: Pick<SpellView, 'id' | 'name' | 'cantrip'> & { summon?: SpellSummonView | null };
    entryId: string;
    castRank: number;
    hasSlot?: boolean;
    itemCast?: ItemCastContext | null;
    onclose: () => void;
    onsummoned: (note: string) => void;
  }

  let { actorId, spell, entryId, castRank, hasSlot = true, itemCast = null, onclose, onsummoned }: Props = $props();

  let search = $state('');
  let spendSlot = $state(false);
  let rows = $state.raw<LibraryRow[]>([]);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let field = $state<HTMLInputElement | null>(null);
  let generation = 0;

  $effect(() => {
    spendSlot = hasSlot && !spell.cantrip;
  });

  const info = $derived(spell.summon);

  $effect(() => {
    if (!info) return;
    void search;
    const mine = ++generation;
    loading = true;
    const timer = setTimeout(() => {
      const traits = info.traits;
      const queries = traits.length
        ? traits.map((tr) =>
            window.lodge.libraryList({
              tab: 'creature',
              text: search.trim() || undefined,
              levelMax: info.maxLevel,
              traits: [tr],
              limit: 80,
              offset: 0,
            }),
          )
        : [
            window.lodge.libraryList({
              tab: 'creature',
              text: search.trim() || undefined,
              levelMax: info.maxLevel,
              limit: 100,
              offset: 0,
            }),
          ];
      void Promise.all(queries)
        .then((lists) => {
          if (mine !== generation) return;
          const map = new Map<string, LibraryRow>();
          for (const res of lists) {
            for (const row of res.rows) {
              if (!map.has(row.uuid)) map.set(row.uuid, row);
            }
          }
          rows = [...map.values()].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.name.localeCompare(b.name, 'ru'));
          loading = false;
        })
        .catch(() => {
          if (mine === generation) loading = false;
        });
    }, 120);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    field?.focus();
  });

  async function summon(row: LibraryRow): Promise<void> {
    if (busy) return;
    busy = true;
    error = '';
    try {
      const res = await window.lodge.actorSummonCreature(actorId, {
        spellId: spell.id,
        entryId,
        castRank,
        creatureUuid: row.uuid,
        spendSlot,
        ...(itemCast ? { itemCast } : {}),
      });
      if (!res.ok) {
        error = res.error ?? 'Не удалось призвать существо';
        busy = false;
        return;
      }
      onsummoned(res.note ?? `Призвано: ${row.name}`);
      onclose();
    } catch (err) {
      error = (err as Error).message;
      busy = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-label="Призыв существа">
    <header>
      <div>
        <h3>Призыв: {spell.name} ({castRank} круг)</h3>
        {#if info}
          <p class="dim small" style="margin:2px 0 0">
            Макс. уровень существа: <b>{info.maxLevel}</b> · Признаки: {info.traits.join(', ') || 'любые'}
          </p>
        {/if}
      </div>
      <button class="close" onclick={onclose} aria-label="Закрыть">×</button>
    </header>

    <div class="toolbar">
      <input
        bind:this={field}
        type="search"
        bind:value={search}
        placeholder="Поиск существа по названию…"
      />
      {#if hasSlot && !spell.cantrip}
        <label class="slot-check">
          <input type="checkbox" bind:checked={spendSlot} /> Потратить ячейку
        </label>
      {/if}
    </div>

    {#if error}
      <p class="err">{error}</p>
    {/if}

    <div class="list">
      {#if loading}
        <p class="dim center">Поиск существ…</p>
      {:else if !rows.length}
        <p class="dim center">Подходящих существ не найдено.</p>
      {:else}
        {#each rows as row (row.uuid)}
          <div class="row">
            <ItemIcon img={row.img} kind="creature" size={28} />
            <span class="name">{row.name}</span>
            <span class="dim small">ур. {row.level ?? 0}</span>
            <button class="mini on" disabled={busy} onclick={() => void summon(row)}>Призвать</button>
          </div>
        {/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    background: rgba(8, 10, 14, 0.72);
    display: grid;
    place-items: center;
    z-index: 60;
    padding: 18px;
  }
  .dialog {
    width: min(640px, 100%);
    max-height: 82vh;
    display: flex;
    flex-direction: column;
    background: var(--panel);
    border: 1px solid var(--edge);
    border-radius: 10px;
    overflow: hidden;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--edge);
  }
  h3 {
    margin: 0;
    font-size: 16px;
  }
  .close {
    background: none;
    border: 0;
    color: var(--muted);
    font-size: 22px;
    cursor: pointer;
    line-height: 1;
  }
  .toolbar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 16px;
    border-bottom: 1px solid var(--edge);
  }
  .toolbar input[type='search'] {
    flex: 1;
    min-width: 0;
  }
  .slot-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    white-space: nowrap;
  }
  .err {
    margin: 8px 16px 0;
    color: var(--bad);
    font-size: 13px;
  }
  .list {
    overflow: auto;
    padding: 8px 16px 14px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 8px;
    border: 1px solid var(--edge);
    border-radius: 6px;
  }
  .name {
    flex: 1;
    font-weight: 500;
  }
  .center {
    text-align: center;
    padding: 18px 0;
  }
</style>
