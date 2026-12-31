<script lang="ts">
  import { untrack } from 'svelte';
  import type { CounteractRequest, CounteractResult, RollResult } from '@lodge/core';
  import type { PhoneCounteractPreview, PhoneCounteractTarget } from '@lodge/sync';
  import { backStack } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { game } from '../lib/game.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';

  const dlg = $derived(rollFlow.counteractDialog);

  let targetActorId = $state('');
  let targets = $state<PhoneCounteractTarget[]>([]);
  let loadingTargets = $state(false);
  let selectedEffectKey = $state('__manual__');
  let manualDcText = $state('');
  let dieText = $state('');
  let spendSlot = $state(true);
  let preview = $state<PhoneCounteractPreview | null>(null);
  let busy = $state(false);
  let error = $state('');
  let doneResult = $state<{
    result?: RollResult;
    counteract?: CounteractResult;
    removedTarget?: string | null;
    note?: string;
  } | null>(null);

  const actorOptions = $derived.by(() => {
    const opts = game.targetOptions;
    const list: { id: string; name: string; group: string }[] = [];
    for (const e of opts.enemies) list.push({ id: e.id, name: e.name, group: 'Враги' });
    for (const a of opts.allies) list.push({ id: a.id, name: a.name, group: 'Союзники' });
    if (dlg && !list.some((x) => x.id === dlg.actorId)) {
      list.push({ id: dlg.actorId, name: game.sheet?.name ?? 'Персонаж', group: 'Союзники' });
    }
    return list;
  });

  const selectedEntry = $derived.by(() => {
    if (selectedEffectKey === '__manual__') return null;
    const [kind, id] = selectedEffectKey.split('::');
    return targets.find((t) => t.kind === kind && t.id === id) ?? null;
  });

  const effectiveRequest = $derived.by((): CounteractRequest | null => {
    if (!dlg) return null;
    const parsedDc = Number(manualDcText.trim());
    const manualDc =
      !selectedEntry && manualDcText.trim() !== '' && Number.isFinite(parsedDc) && parsedDc > 0
        ? Math.trunc(parsedDc)
        : null;
    return {
      ...dlg.request,
      spendSlot: Boolean(preview?.canSpendSlot && spendSlot),
      targetActorId: targetActorId || null,
      targetEffect: selectedEntry ? { kind: selectedEntry.kind, id: selectedEntry.id } : null,
      manualDc,
    };
  });

  $effect(() => {
    if (!dlg) return;
    untrack(() => {
      targetActorId = game.targets[0] || actorOptions[0]?.id || dlg.actorId;
      spendSlot = dlg.request.spendSlot ?? Boolean(dlg.request.spellId);
      manualDcText = '';
      dieText = '';
      error = '';
      doneResult = null;
      preview = null;
    });
    return backStack.push(() => (rollFlow.counteractDialog = null));
  });

  $effect(() => {
    const cur = dlg;
    const tid = targetActorId;
    if (!cur || !tid) {
      targets = [];
      selectedEffectKey = '__manual__';
      return;
    }
    let cancelled = false;
    loadingTargets = true;
    void connection.counteractTargets(cur.actorId, tid).then((res) => {
      if (cancelled) return;
      loadingTargets = false;
      targets = res.targets ?? [];
      selectedEffectKey = targets.length ? `${targets[0]!.kind}::${targets[0]!.id}` : '__manual__';
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const cur = dlg;
    const req = effectiveRequest;
    if (!cur || !req) return;
    let cancelled = false;
    void connection.counteractPreview(cur.actorId, req).then((res) => {
      if (!cancelled && res.ok && res.preview) preview = res.preview;
    });
    return () => {
      cancelled = true;
    };
  });

  async function submitRoll(physical: boolean): Promise<void> {
    const cur = dlg;
    const req = effectiveRequest;
    if (!cur || !req || busy) return;
    error = '';
    const dieVal = Number(dieText.trim());
    if (physical && (!Number.isInteger(dieVal) || dieVal < 1 || dieVal > 20)) {
      error = 'Введи значение d20 от 1 до 20';
      return;
    }
    busy = true;
    const res = await connection.counteract(cur.actorId, req, { dice: physical ? [dieVal] : [] });
    busy = false;
    if (!res.ok) {
      error = res.error ?? 'Противодействие не состоялось';
      return;
    }
    doneResult = {
      result: res.result,
      counteract: res.counteract,
      removedTarget: res.removedTarget,
      note: res.note,
    };
  }
</script>

{#if dlg}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(e) => e.target === e.currentTarget && (rollFlow.counteractDialog = null)}>
    <div class="dialog" role="dialog" aria-modal="true" aria-label="Противодействие">
      <div class="head">
        <h3>Противодействие: {dlg.request.title}</h3>
        <button type="button" class="plain" onclick={() => (rollFlow.counteractDialog = null)}>✕</button>
      </div>

      {#if doneResult}
        <div class="result-box">
          {#if doneResult.result?.kind === 'check'}
            <div class="big-total">
              <b>{doneResult.result.total}</b>
              <span class="dim small">
                (d20={doneResult.result.die ?? '?'}, {doneResult.result.totalModifier >= 0 ? `+${doneResult.result.totalModifier}` : `−${Math.abs(doneResult.result.totalModifier)}`})
              </span>
              {#if doneResult.result.outcomeLabel}
                <span class="outcome-pill">{doneResult.result.outcomeLabel}</span>
              {/if}
            </div>
          {/if}
          {#if doneResult.counteract}
            <p class="summary">{doneResult.counteract.summary}</p>
          {/if}
          {#if doneResult.removedTarget}
            <p class="removed">Снято: <b>{doneResult.removedTarget}</b></p>
          {/if}
        </div>
        <div class="actions">
          <button type="button" class="primary" onclick={() => (rollFlow.counteractDialog = null)}>Готово</button>
        </div>
      {:else}
        {#if preview}
          <div class="meta-box">
            <span>{preview.statisticLabel}: <b>{preview.modifier >= 0 ? `+${preview.modifier}` : `−${Math.abs(preview.modifier)}`}</b></span>
            <span>Ранг: <b>{preview.counteractRank}</b></span>
          </div>
        {/if}

        <label class="field">
          <span>Цель</span>
          <select bind:value={targetActorId}>
            {#each actorOptions as opt (opt.id)}
              <option value={opt.id}>{opt.name} ({opt.group})</option>
            {/each}
          </select>
        </label>

        <div class="field">
          <span>Эффект или недуг цели</span>
          {#if loadingTargets}
            <span class="dim small">Загружаю список эффектов…</span>
          {:else if targets.length > 0}
            <div class="target-list">
              {#each targets as t (`${t.kind}:${t.id}`)}
                {@const key = `${t.kind}::${t.id}`}
                <label class="target-opt" class:picked={selectedEffectKey === key}>
                  <input type="radio" name="phone-ct-target" value={key} bind:group={selectedEffectKey} />
                  <span>{t.name}</span>
                  <span class="dim small kind-tag">{t.kind === 'affliction' ? 'недуг' : 'эффект'}</span>
                </label>
              {/each}
              <label class="target-opt" class:picked={selectedEffectKey === '__manual__'}>
                <input type="radio" name="phone-ct-target" value="__manual__" bind:group={selectedEffectKey} />
                <span>Другое (без выбранного эффекта)</span>
              </label>
            </div>
          {:else}
            <p class="dim small">На выбранной цели нет видимых активных эффектов — можно бросить без эффекта.</p>
          {/if}
        </div>

        {#if selectedEffectKey === '__manual__'}
          <label class="field">
            <span>КС (если знаешь, иначе оставь пустым)</span>
            <input type="number" min="1" max="99" placeholder="—" bind:value={manualDcText} />
          </label>
        {/if}

        {#if preview?.canSpendSlot}
          <label class="check-row">
            <input type="checkbox" bind:checked={spendSlot} />
            <span>Потратить ячейку / очко фокуса</span>
          </label>
        {/if}

        <label class="field">
          <span>Свой d20 (необязательно)</span>
          <input type="number" min="1" max="20" placeholder="Бросит программа" bind:value={dieText} />
        </label>

        {#if error}<div class="err">{error}</div>{/if}

        <div class="actions">
          <button type="button" class="plain" onclick={() => (rollFlow.counteractDialog = null)} disabled={busy}>Отмена</button>
          {#if dieText.trim() !== ''}
            <button type="button" class="primary" onclick={() => void submitRoll(true)} disabled={busy}>Подтвердить d20={dieText}</button>
          {:else}
            <button type="button" class="primary" onclick={() => void submitRoll(false)} disabled={busy}>Бросить противодействие</button>
          {/if}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .shade {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.72);
    z-index: 95;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 14px;
  }
  .dialog {
    width: min(440px, 100%);
    max-height: 90vh;
    overflow-y: auto;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .head h3 {
    margin: 0;
    font-size: 16px;
  }
  .meta-box {
    display: flex;
    gap: 14px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--bg-inset);
    font-size: 13px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
  }
  .field input,
  .field select {
    padding: 6px 8px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
  }
  .target-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 170px;
    overflow-y: auto;
    padding: 4px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg-inset);
  }
  .target-opt {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 5px 8px;
    border-radius: 5px;
  }
  .target-opt.picked {
    background: var(--bg-panel);
    outline: 1px solid var(--gold-dim);
  }
  .kind-tag {
    margin-left: auto;
  }
  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .result-box {
    padding: 10px;
    border-radius: 8px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .big-total {
    display: flex;
    align-items: baseline;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 16px;
  }
  .outcome-pill {
    padding: 2px 8px;
    border-radius: 6px;
    background: var(--bg-panel);
    border: 1px solid var(--gold-dim);
    font-size: 12px;
  }
  .summary,
  .removed {
    margin: 0;
    font-size: 13px;
  }
  .removed {
    color: var(--good);
  }
  .err {
    color: var(--bad);
    font-size: 12.5px;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
