<script lang="ts">
  import type { WaitingRollsState } from '../../shared/types';

  interface Props {
    state: WaitingRollsState;
    onoverride: (askId: string) => void;
    onoverrideall: () => void;
    onresend?: (askId: string) => void;
    onskip?: (askId: string) => void;
    oncancel?: () => void;
    onconfirm?: () => void;
    onreroll?: (actorId: string, opts?: { heroPoint?: boolean }) => void;
  }

  let { state: waiting, onoverride, onoverrideall, onresend, onskip, oncancel, onconfirm, onreroll }: Props = $props();

  const isSaveConfirm = $derived(waiting.mode === 'save-confirm');
  const hasPending = $derived(waiting.items.some((item) => item.status === 'waiting' || item.status === 'cancelled'));
  const isReady = $derived(!hasPending && waiting.phase !== 'rolling');

  const OUTCOME_CLASS: Record<string, string> = {
    criticalSuccess: 'crit',
    success: 'good',
    failure: 'bad',
    criticalFailure: 'fumble',
  };
  const signed = (v: number): string => (v < 0 ? `−${Math.abs(v)}` : `+${v}`);
</script>

<div class="shade" role="dialog" aria-label={waiting.title}>
  <div class="dialog" class:wide={isSaveConfirm}>
    <header>
      <div class="head-text">
        <h3>{waiting.title}</h3>
        {#if isSaveConfirm && waiting.saveSummary}
          <span class="dim small">
            {waiting.saveSummary.basic ? 'Простой спасбросок' : 'Спасбросок'}: {waiting.saveSummary.label}, КС {waiting.saveSummary.dc}{#if waiting.saveSummary.damageTotal !== null} · урон {waiting.saveSummary.damageTotal}{/if}
          </span>
        {/if}
      </div>
      <span class="dim small">
        {#if isSaveConfirm}
          {isReady ? 'Проверь и подтверди' : 'Ждём броски игроков'}
        {:else}
          Ожидание ответов с телефонов
        {/if}
      </span>
    </header>

    <div class="items">
      {#each waiting.items as item (item.askId)}
        <div
          class="row"
          class:save-card={isSaveConfirm}
          class:done={item.status === 'done'}
          class:over={item.status === 'overridden'}
          class:cancelled={item.status === 'cancelled'}
        >
          <div class="row-top">
            <div class="who">
              <span class="who-name">
                <b>{item.actorName}</b>
                {#if item.heroRerolled}<span class="hero-badge" title="Переброшено очком героизма">★ героизм</span>{/if}
              </span>
              {#if !isSaveConfirm}<span class="dim small">{item.label}</span>{/if}
            </div>

            {#if isSaveConfirm && item.status === 'done' && item.total !== null && item.total !== undefined}
              <div class="roll-box">
                <span class="roll-total tabular" title={item.die !== null && item.die !== undefined && item.modifier !== null && item.modifier !== undefined ? `кубик ${item.die} ${signed(item.modifier)}` : ''}>{item.total}</span>
                {#if item.die === 20}
                  <span class="nat-badge nat20" title="Натуральная 20 на d20 повышает степень успеха на 1">нат. 20</span>
                {:else if item.die === 1}
                  <span class="nat-badge nat1" title="Натуральная 1 на d20 понижает степень успеха на 1">нат. 1</span>
                {/if}
                {#if item.outcomeLabel}
                  <span class="outcome {OUTCOME_CLASS[item.outcome ?? ''] ?? ''}">{item.outcomeLabel}</span>
                {/if}
                {#if item.canGmReroll && onreroll}
                  <button class="mini reroll-btn" title="Перебросить за эту цель" onclick={() => onreroll?.(item.actorId)}>↻</button>
                {/if}
              </div>
            {:else}
              <span class="status">
                {#if item.status === 'waiting'}
                  ⏳ ждём игрока…
                {:else if item.status === 'cancelled'}
                  ✕ {item.summary ?? 'отмена на телефоне'}
                {:else if item.status === 'done'}
                  ✓ {item.summary ?? 'готово'}
                {:else}
                  🎲 {item.summary ?? 'бросает Ведущий'}
                {/if}
              </span>
            {/if}

            {#if item.status === 'waiting'}
              <button class="small" onclick={() => onoverride(item.askId)}>Бросить за игрока</button>
            {:else if item.status === 'cancelled'}
              <div class="cancel-actions">
                {#if onresend}<button class="small" onclick={() => onresend(item.askId)}>Отправить ещё раз</button>{/if}
                <button class="small" onclick={() => onoverride(item.askId)}>Бросить за игрока</button>
                {#if onskip}<button class="small plain" onclick={() => onskip(item.askId)}>Пропустить</button>{/if}
              </div>
            {/if}
          </div>

          {#if isSaveConfirm && item.status === 'done' && (item.projectedDamage || (item.projectedEffects?.length ?? 0) > 0)}
            <div class="projection">
              {#if item.projectedDamage}
                <span class="proj-chip dmg">{item.projectedDamage}</span>
              {/if}
              {#each item.projectedEffects ?? [] as eff, idx (idx)}
                <span class="proj-chip eff">{eff}</span>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>

    {#if isSaveConfirm && isReady && waiting.items.some((it) => it.source === 'phone')}
      <div class="hint dim small">Пока окно открыто, игрок может перебросить спасбросок очком героизма на телефоне — строка обновится сама.</div>
    {/if}

    <div class="actions">
      {#if oncancel}<button class="plain" onclick={oncancel}>Отменить</button>{/if}
      {#if isSaveConfirm}
        {#if hasPending}
          <button onclick={onoverrideall}>Бросить за всех</button>
        {/if}
        <button class="primary" disabled={!isReady} onclick={() => onconfirm?.()}>Применить всё</button>
      {:else}
        <button class="primary" disabled={!hasPending} onclick={onoverrideall}>Бросить за всех</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 82;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.55);
  }

  .dialog {
    width: min(500px, 92vw);
    max-height: 85vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  .dialog.wide {
    width: min(600px, 94vw);
  }

  header {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
  }

  .head-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  h3 {
    font-size: 16px;
    margin: 0;
  }

  .items {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
  }

  .row {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px 10px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg);
    font-size: 13px;
  }

  .row-top {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .row.done {
    border-color: var(--green-bright);
  }

  .row.cancelled {
    border-color: var(--warn);
  }

  .cancel-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    justify-content: flex-end;
  }

  .who {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .who-name {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .hero-badge {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 999px;
    background: rgba(212, 168, 79, 0.16);
    color: var(--gold-bright);
    border: 1px solid var(--gold-dim);
  }

  .roll-box {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .roll-total {
    font-weight: 700;
    font-size: 15px;
    min-width: 24px;
    text-align: right;
  }

  .nat-badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    font-weight: 700;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }

  .nat-badge.nat20 {
    background: rgba(212, 168, 79, 0.22);
    color: var(--gold-bright);
    border: 1px solid var(--gold);
  }

  .nat-badge.nat1 {
    background: rgba(224, 92, 92, 0.24);
    color: #f38888;
    border: 1px solid #d45d5d;
  }

  .outcome {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    font-weight: 600;
  }

  .outcome.crit {
    background: rgba(74, 194, 107, 0.2);
    color: var(--green-bright, #59d67a);
  }

  .outcome.good {
    background: rgba(74, 194, 107, 0.12);
    color: #9be0ab;
  }

  .outcome.bad {
    background: rgba(235, 137, 52, 0.18);
    color: #f3ae6a;
  }

  .outcome.fumble {
    background: rgba(224, 92, 92, 0.22);
    color: #f38888;
  }

  .projection {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    padding-top: 2px;
  }

  .proj-chip {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 4px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-soft);
  }

  .proj-chip.dmg {
    border-color: rgba(224, 92, 92, 0.45);
    color: #f4a4a4;
  }

  .proj-chip.eff {
    border-color: rgba(212, 168, 79, 0.4);
    color: var(--gold-bright);
  }

  .reroll-btn {
    padding: 1px 6px;
    font-size: 12px;
  }

  .status {
    font-size: 12px;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .hint {
    text-align: center;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
