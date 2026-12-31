<script lang="ts">
  import type { PhoneCharacterDecision, PhoneCharacterNotice } from '../../shared/types';

  /**
   * Окно оповещений: копии персонажей в Ложе и на телефонах разошлись за время разрыва.
   * Сверху — вкладки, по одной на оповещение; Ведущий сам выбирает, какое смотреть. Оповещения не теряются
   * и не перекрывают друг друга: решённое уходит, остальные остаются.
   */
  interface Props {
    notices: PhoneCharacterNotice[];
    busy?: boolean;
    ondecide: (key: string, decision: PhoneCharacterDecision) => void;
    onopen: (actorId: string) => void;
    onclose: () => void;
  }

  let { notices, busy = false, ondecide, onopen, onclose }: Props = $props();
  let current = $state<string | null>(null);
  const active = $derived(notices.find((item) => item.key === current) ?? notices[0] ?? null);
  const time = (at: number): string => new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-label="Оповещения">
    <header>
      <h3>Персонажи разошлись: {notices.length}</h3>
      <button class="close" onclick={onclose} aria-label="Закрыть">×</button>
    </header>
    {#if notices.length > 1}
      <nav class="tabs">
        {#each notices as item, index (item.key)}
          <button class="tab" class:active={active?.key === item.key} onclick={() => (current = item.key)}>{index + 1}. {item.actorName}</button>
        {/each}
      </nav>
    {/if}
    {#if active}
      <div class="body">
        <p><b>«{active.actorName}»</b> в Ложе и на телефоне «{active.deviceName}» различается{active.online ? '' : ' (телефон сейчас не на связи)'}. Выбери, какую версию оставить: она станет общей и у тебя, и у игрока. Вторая не сохраняется.</p>
        <p class="dim small">Заметили расхождение в {time(active.at)}.</p>
        {#if active.ready}
          <ul class="changes">
            {#each active.changes as line, index (index)}<li>{line}</li>{/each}
          </ul>
        {:else}
          <p class="dim">Версия телефона ещё не пришла{active.online ? ' — жду её' : ': телефон должен быть на связи'}. Версию Ложи можно оставить и сейчас.</p>
        {/if}
        <div class="actions">
          <button class="primary" disabled={busy} title="В кампании остаётся как есть; телефон получит эту версию" onclick={() => ondecide(active.key, 'lodge')}>Оставить версию Ложи</button>
          <button disabled={busy || !active.ready} title="Персонаж кампании станет таким, как на телефоне" onclick={() => ondecide(active.key, 'phone')}>Взять версию телефона</button>
          <span class="spacer"></span>
          <button class="plain" onclick={() => onopen(active.actorId)}>Открыть лист</button>
        </div>
      </div>
    {/if}
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(620px, 92vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
  }

  header h3 {
    flex: 1;
  }

  .close {
    padding: 0 10px;
    font-size: 18px;
    background: transparent;
    border: none;
    color: var(--text-dim);
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line-strong);
  }

  .tab {
    padding: 8px 0 6px;
    font-size: 13px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
  }

  .tab.active {
    background: transparent;
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .body {
    padding: 12px 14px 14px;
    overflow-y: auto;
  }

  .body p {
    margin: 0 0 8px;
  }

  .changes {
    margin: 4px 0 12px;
    padding-left: 18px;
    font-size: 14px;
    line-height: 1.45;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }

  .spacer {
    flex: 1;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
