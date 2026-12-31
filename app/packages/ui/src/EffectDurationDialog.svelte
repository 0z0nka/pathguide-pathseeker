<script lang="ts">
  import type { EffectDuration } from '@lodge/core';

  /**
   * Диалог выбора длительности при наложении эффекта из библиотеки или из описания.
   */
  interface Props {
    effectName: string;
    targetName: string;
    onsubmit: (duration: EffectDuration | null) => void;
    oncancel: () => void;
  }

  let { effectName, targetName, onsubmit, oncancel }: Props = $props();

  let unit = $state<'default' | EffectDuration['unit']>('default');
  let durationValue = $state('1');

  function submit(): void {
    if (unit === 'default') {
      onsubmit(null);
      return;
    }
    const value = Math.max(1, Math.trunc(Number(durationValue)) || 1);
    onsubmit({ value, unit });
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && oncancel()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && oncancel()}>
  <div class="dialog" role="dialog" aria-label="Повесить эффект">
    <h3>Повесить эффект</h3>
    <div class="summary">
      <b>{effectName}</b>
      {#if targetName}<span class="dim small">Цель: {targetName}</span>{/if}
    </div>
    <div class="line">
      <span class="dim">Длительность:</span>
      {#if unit === 'rounds' || unit === 'minutes' || unit === 'hours' || unit === 'days'}
        <input class="short" type="text" inputmode="numeric" bind:value={durationValue} onkeydown={(event) => event.key === 'Enter' && submit()} aria-label="Сколько" />
      {/if}
      <select bind:value={unit} aria-label="Единица">
        <option value="default">как в эффекте</option>
        <option value="rounds">раундов</option>
        <option value="minutes">минут</option>
        <option value="hours">часов</option>
        <option value="days">дней</option>
        <option value="encounter">до конца боя</option>
        <option value="unlimited">пока не снимут</option>
      </select>
    </div>
    <div class="actions">
      <button class="plain" onclick={oncancel}>Отмена</button>
      <!-- svelte-ignore a11y_autofocus -->
      <button class="primary" autofocus onclick={submit}>Повесить</button>
    </div>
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
    width: min(440px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  .summary {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .line {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  select {
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 3px 6px;
  }

  .short {
    width: 60px;
    text-align: center;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 2px 8px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 13px;
  }
</style>
