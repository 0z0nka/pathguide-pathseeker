<script lang="ts">
  import { backStack, ItemIcon } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';

  const dlg = $derived(rollFlow.summonDialog);

  let query = $state('');
  let spendSlot = $state(true);
  let loading = $state(false);
  let busy = $state(false);
  let error = $state('');
  let items = $state<{ uuid: string; name: string; level: number; traits: string[]; img: string | null }[]>([]);

  async function search(): Promise<void> {
    if (!dlg) return;
    loading = true;
    error = '';
    const res = await connection.summonSearch(dlg.actorId, dlg.spell.id, dlg.castRank, query, dlg.itemCast ?? null);
    loading = false;
    if (!res.ok) {
      error = res.error ?? 'Поиск не удался';
      items = [];
      return;
    }
    items = res.items ?? [];
  }

  $effect(() => {
    if (!dlg) return;
    query = '';
    spendSlot = dlg.hasSlot && !dlg.spell.cantrip;
    void search();
    return backStack.push(() => (rollFlow.summonDialog = null));
  });

  async function summon(uuid: string): Promise<void> {
    if (!dlg || busy) return;
    busy = true;
    error = '';
    const res = await connection.summonCreate(dlg.actorId, {
      spellId: dlg.spell.id,
      entryId: dlg.entryId,
      castRank: dlg.castRank,
      slot: dlg.slot,
      creatureUuid: uuid,
      spendSlot,
      ...(dlg.itemCast ? { itemCast: dlg.itemCast } : {}),
    });
    busy = false;
    if (!res.ok) {
      error = res.error ?? 'Призыв не удался';
      return;
    }
    rollFlow.summonDialog = null;
    rollFlow.notify(res.note ?? 'Существо призвано');
  }
</script>

{#if dlg}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(e) => e.target === e.currentTarget && !busy && (rollFlow.summonDialog = null)}>
    <div class="modal" role="dialog" aria-modal="true" aria-label="Призвать существо">
      <header>
        <h3>{dlg.spell.name}</h3>
        <button type="button" class="close" disabled={busy} onclick={() => (rollFlow.summonDialog = null)}>✕</button>
      </header>

      <div class="search-row">
        <input type="search" placeholder="Имя существа…" bind:value={query} onkeydown={(e) => e.key === 'Enter' && void search()} />
        <button type="button" onclick={() => void search()}>Найти</button>
      </div>

      {#if !dlg.spell.cantrip}
        <label class="spend">
          <input type="checkbox" bind:checked={spendSlot} />
          <span>Потратить ячейку / очко фокусировки</span>
        </label>
      {/if}

      {#if error}<div class="err">{error}</div>{/if}

      <div class="list">
        {#if loading}
          <p class="dim">Загрузка бестиария…</p>
        {:else}
          {#each items as item (item.uuid)}
            <button type="button" class="row" disabled={busy} onclick={() => void summon(item.uuid)}>
              <ItemIcon img={item.img} kind="creature" size={32} />
              <span class="name">{item.name}</span>
              <span class="dim small">ур. {item.level}</span>
            </button>
          {:else}
            <p class="dim">Подходящих существ не найдено.</p>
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
    z-index: 95;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0;
    background: rgba(0, 0, 0, 0.7);
  }

  .modal {
    width: min(560px, 100%);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    border-radius: 16px 16px 0 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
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

  h3 {
    margin: 0;
    font-size: 17px;
  }

  .search-row {
    display: flex;
    gap: 6px;
  }

  .search-row input {
    flex: 1;
    padding: 7px 10px;
  }

  .spend {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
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
    gap: 10px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--line);
    background: var(--bg);
    color: var(--text);
    text-align: left;
  }

  .name {
    flex: 1;
    font-size: 14px;
  }

  .err {
    color: #ff6b6b;
    font-size: 13px;
  }
</style>
