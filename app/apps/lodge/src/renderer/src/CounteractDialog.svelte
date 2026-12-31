<script lang="ts">
  import type { ActorSummary, CounteractRequest, CounteractTargetEntry } from '../../shared/types';

  interface Props {
    casterId: string;
    casterName: string;
    actors: ActorSummary[];
    initialTargetId: string | null;
    request: CounteractRequest;
    onclose: () => void;
    ondone?: (note?: string) => void;
  }

  let { casterId, casterName, actors, initialTargetId, request, onclose, ondone }: Props = $props();

  let targetActorId = $state<string>('');
  let targets = $state<CounteractTargetEntry[]>([]);
  let selectedEffectKey = $state<string>('__manual__');
  let manualDcText = $state<string>('');
  let dieText = $state<string>('');
  let bonusText = $state<string>('0');
  let rollTwice = $state<false | 'keep-higher' | 'keep-lower'>(false);
  let spendSlot = $state<boolean>(true);
  let preview = $state<Awaited<ReturnType<typeof window.lodge.counteractPreview>> | null>(null);
  let busy = $state(false);
  let error = $state('');

  $effect(() => {
    targetActorId = initialTargetId || actors.find((a) => a.id !== casterId)?.id || casterId;
    spendSlot = request.spendSlot ?? Boolean(request.spellId);
  });

  const selectedEntry = $derived.by(() => {
    if (selectedEffectKey === '__manual__') return null;
    const [kind, id] = selectedEffectKey.split('::');
    return targets.find((t) => t.kind === kind && t.id === id) ?? null;
  });

  const effectiveRequest = $derived.by((): CounteractRequest => {
    const manualParsed = Number(manualDcText.trim());
    const manualDc = selectedEntry ? null : manualDcText.trim() !== '' && Number.isFinite(manualParsed) && manualParsed > 0 ? Math.trunc(manualParsed) : null;
    return {
      ...request,
      spendSlot: Boolean(preview?.canSpendSlot && spendSlot),
      targetActorId: targetActorId || null,
      targetEffect: selectedEntry ? { kind: selectedEntry.kind, id: selectedEntry.id } : null,
      manualDc,
    };
  });

  $effect(() => {
    const aid = targetActorId;
    if (!aid) {
      targets = [];
      selectedEffectKey = '__manual__';
      return;
    }
    let cancelled = false;
    void window.lodge.counteractTargets(aid).then((list) => {
      if (cancelled) return;
      targets = list;
      if (list.length > 0) {
        selectedEffectKey = `${list[0]!.kind}::${list[0]!.id}`;
      } else {
        selectedEffectKey = '__manual__';
      }
    });
    return () => {
      cancelled = true;
    };
  });

  $effect(() => {
    const req = $state.snapshot(effectiveRequest);
    let cancelled = false;
    void window.lodge.counteractPreview(casterId, req).then((res) => {
      if (!cancelled) preview = res;
    });
    return () => {
      cancelled = true;
    };
  });

  async function submitRoll(physical: boolean): Promise<void> {
    if (busy) return;
    error = '';
    const dieVal = Number(dieText.trim());
    if (physical && (!Number.isInteger(dieVal) || dieVal < 1 || dieVal > 20)) {
      error = 'Введи значение d20 от 1 до 20 или нажми «Бросить в программе»';
      return;
    }
    const extraBonus = Number(bonusText.trim()) || 0;
    busy = true;
    const res = await window.lodge.counteractRun(casterId, $state.snapshot(effectiveRequest), {
      interactive: false,
      input: {
        dice: physical ? [dieVal] : [],
        ...(extraBonus !== 0 ? { extra: [{ label: 'Поправка Ведущего', value: Math.trunc(extraBonus) }] } : {}),
        ...(rollTwice ? { rollTwice } : {}),
      },
    });
    busy = false;
    if (!res.ok) {
      if (!res.canceled) error = res.error ?? 'Противодействие не состоялось';
      return;
    }
    ondone?.(res.note);
    onclose();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="modal counteract-modal" role="dialog" aria-modal="true" aria-label="Противодействие">
    <div class="head">
      <h3>Противодействие: {request.title}</h3>
      <button class="plain" onclick={onclose}>✕</button>
    </div>
    <p class="dim small">Заклинатель: <b>{casterName}</b></p>

    {#if preview}
      <div class="preview-box">
        <span>{preview.statisticLabel}: <b>{preview.modifier >= 0 ? `+${preview.modifier}` : `−${Math.abs(preview.modifier)}`}</b></span>
        <span>Ранг противодействия: <b>{preview.counteractRank}</b></span>
      </div>
    {/if}

    <label class="field">
      <span>Цель</span>
      <select bind:value={targetActorId}>
        {#each actors as a (a.id)}
          <option value={a.id}>{a.name} ({a.line})</option>
        {/each}
      </select>
    </label>

    <div class="field">
      <span>Активный эффект или недуг цели</span>
      {#if targets.length > 0}
        <div class="target-list">
          {#each targets as item (`${item.kind}:${item.id}`)}
            {@const key = `${item.kind}::${item.id}`}
            <label class="target-opt" class:picked={selectedEffectKey === key}>
              <input type="radio" name="counteract-target" value={key} bind:group={selectedEffectKey} />
              <span class="t-name">{item.name}</span>
              <span class="t-meta dim small">
                {item.kind === 'affliction' ? 'недуг' : 'эффект'}{item.revealed ? '' : ' 🔒'} · ранг {item.rank} · КС {item.dc ?? '—'}
              </span>
            </label>
          {/each}
          <label class="target-opt" class:picked={selectedEffectKey === '__manual__'}>
            <input type="radio" name="counteract-target" value="__manual__" bind:group={selectedEffectKey} />
            <span>Другое (указать КС вручную или без КС)</span>
          </label>
        </div>
      {:else}
        <p class="dim small">У выбранной цели нет активных эффектов или недугов — можно задать КС вручную или бросить без КС (покажет максимальный рассеиваемый ранг).</p>
      {/if}
    </div>

    {#if selectedEffectKey === '__manual__'}
      <label class="field inline-field">
        <span>КС вручную (пусто — без КС)</span>
        <input type="number" min="1" max="99" placeholder="—" bind:value={manualDcText} />
      </label>
    {:else if selectedEntry}
      <div class="dc-banner">
        Авто-КС цели: <b>{preview?.dc ?? selectedEntry.dc ?? '—'}</b> · ранг цели: <b>{preview?.targetRank ?? selectedEntry.rank}</b> (при успехе снимется автоматически)
      </div>
    {/if}

    <div class="row-opts">
      <label class="field inline-field">
        <span>Поправка</span>
        <input type="number" bind:value={bonusText} />
      </label>
      <label class="field inline-field">
        <span>Режим</span>
        <select bind:value={rollTwice}>
          <option value={false}>Обычный (1d20)</option>
          <option value="keep-higher">Удача (2d20↑)</option>
          <option value="keep-lower">Неудача (2d20↓)</option>
        </select>
      </label>
      <label class="field inline-field">
        <span>Свой d20</span>
        <input type="number" min="1" max="20" placeholder="авто" bind:value={dieText} />
      </label>
    </div>

    {#if preview?.canSpendSlot}
      <label class="check-row">
        <input type="checkbox" bind:checked={spendSlot} />
        <span>Потратить ячейку / очко фокуса</span>
      </label>
    {/if}

    {#if error}<div class="err">{error}</div>{/if}

    <div class="foot">
      <button class="plain" onclick={onclose} disabled={busy}>Отмена</button>
      {#if dieText.trim() !== ''}
        <button class="primary" onclick={() => void submitRoll(true)} disabled={busy}>Подтвердить d20={dieText}</button>
      {:else}
        <button class="primary" onclick={() => void submitRoll(false)} disabled={busy}>Бросить противодействие</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .counteract-modal {
    width: min(500px, 94vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .head h3 {
    margin: 0;
  }
  .preview-box {
    display: flex;
    gap: 14px;
    padding: 6px 10px;
    border-radius: 6px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    font-size: 13px;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
  }
  .target-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 180px;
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
    cursor: pointer;
  }
  .target-opt.picked {
    background: var(--bg-panel);
    outline: 1px solid var(--gold-dim);
  }
  .t-name {
    font-weight: 500;
  }
  .t-meta {
    margin-left: auto;
  }
  .dc-banner {
    padding: 6px 10px;
    border-radius: 6px;
    background: rgba(190, 150, 70, 0.12);
    border: 1px solid var(--gold-dim);
    font-size: 12.5px;
  }
  .row-opts {
    display: grid;
    grid-template-columns: 1fr 1.2fr 1fr;
    gap: 8px;
  }
  .inline-field input,
  .inline-field select,
  .field select {
    padding: 5px 8px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
  }
  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .err {
    color: var(--bad);
    font-size: 12.5px;
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
