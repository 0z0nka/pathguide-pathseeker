<script lang="ts">
  import type { AfflictionInput } from '@lodge/core';
  import { parseDurationSeconds, type AfflictionKind, type AfflictionSave, type ParsedAffliction } from '@lodge/data';

  /**
   * Окно подтверждения наложения яда, болезни или проклятия из карточки/библиотеки .
   * Поля уже предзаполнены авторазбором описания; Ведущий проверяет КС, стадии и видимость игроку.
   */
  interface Props {
    actorName: string;
    parsed: ParsedAffliction;
    targets?: { id: string; name: string; line?: string }[];
    initialTargetId?: string | null;
    onsubmit: (affliction: AfflictionInput, targetId?: string) => void;
    oncancel: () => void;
  }

  let { actorName, parsed, targets, initialTargetId = null, onsubmit, oncancel }: Props = $props();

  let selectedTargetId = $state('');
  let name = $state('');
  let kind = $state<AfflictionKind>('disease');
  let save = $state<AfflictionSave>('fortitude');
  let dc = $state(15);
  let virulent = $state(false);
  let revealed = $state(false);
  let onsetText = $state('');
  let maxDurationText = $state('');
  let stages = $state<ParsedAffliction['stages']>([]);

  $effect(() => {
    selectedTargetId = targets?.length
      ? (initialTargetId && targets.some((t) => t.id === initialTargetId) ? initialTargetId : targets[0]!.id)
      : '';
    name = parsed.name;
    kind = parsed.kind;
    save = parsed.save;
    dc = parsed.dc ?? 15;
    virulent = parsed.virulent;
    revealed = false;
    onsetText = parsed.onsetText;
    maxDurationText = parsed.maxDurationText;
    stages = parsed.stages.length
      ? parsed.stages.map((s) => ({ ...s, conditions: s.conditions.map((c) => ({ ...c })) }))
      : [{ stage: 1, durationSeconds: 86400, durationText: '1 дн.', conditions: [], damage: null, text: 'Стадия 1' }];
  });

  function addStage(): void {
    stages = [...stages, { stage: stages.length + 1, durationSeconds: 86400, durationText: '1 дн.', conditions: [], damage: null, text: '' }];
  }

  function removeStage(index: number): void {
    if (stages.length <= 1) return;
    stages = stages.filter((_, i) => i !== index).map((s, i) => ({ ...s, stage: i + 1 }));
  }

  function submit(): void {
    const onset = onsetText.trim() ? parseDurationSeconds(onsetText) : { seconds: null, label: '' };
    const maxDur = maxDurationText.trim() ? parseDurationSeconds(maxDurationText) : { seconds: null, label: '' };
    const plainStages = $state.snapshot(stages).map((s, i) => {
      const dur = s.durationText.trim() ? parseDurationSeconds(s.durationText) : { seconds: s.durationSeconds, label: s.durationText };
      const conditions = (s.conditions ?? []).map((c) => (c.value !== undefined ? { slug: String(c.slug), value: Number(c.value) } : { slug: String(c.slug) }));
      const speedPenalty = s.speedPenalty ? { value: Number(s.speedPenalty.value), type: s.speedPenalty.type } : null;
      return {
        stage: i + 1,
        durationSeconds: dur.seconds ?? null,
        durationText: dur.label || String(s.durationText ?? ''),
        conditions,
        damage: s.damage ? String(s.damage) : null,
        ...(speedPenalty ? { speedPenalty } : {}),
        text: String(s.text ?? ''),
      };
    });
    onsubmit({
      name: name.trim() || 'Недуг',
      kind,
      save,
      dc: Math.max(1, Math.trunc(Number(dc) || 15)),
      virulent,
      revealed,
      onsetSeconds: onset.seconds,
      onsetText: onset.label,
      maxDurationSeconds: maxDur.seconds,
      maxDurationText: maxDur.label,
      stages: plainStages,
      sourceUuid: parsed.sourceUuid,
    }, selectedTargetId || undefined);
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && oncancel()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Наложить недуг">
    <h3>Наложить недуг{targets?.length ? '' : ` — ${actorName}`}</h3>

    {#if targets && targets.length > 0}
      <div class="line">
        <label class="grow">
          Цель
          <select bind:value={selectedTargetId}>
            {#each targets as target (target.id)}
              <option value={target.id}>{target.name}{target.line ? ` · ${target.line}` : ''}</option>
            {/each}
          </select>
        </label>
      </div>
    {/if}

    <div class="line">
      <label class="grow">Название <input type="text" maxlength="80" bind:value={name} /></label>
      <label>
        Вид
        <select bind:value={kind}>
          <option value="disease">Болезнь</option>
          <option value="poison">Яд</option>
          <option value="curse">Проклятие</option>
          <option value="drug">Препарат</option>
        </select>
      </label>
    </div>

    <div class="line">
      <label>
        Спасбросок
        <select bind:value={save}>
          <option value="fortitude">Стойкость</option>
          <option value="reflex">Рефлекс</option>
          <option value="will">Воля</option>
        </select>
      </label>
      <label>КС <input class="short" type="number" min="1" max="80" bind:value={dc} /></label>
      <label>Начало <input class="med" type="text" placeholder="напр. 1 день" bind:value={onsetText} /></label>
      <label>Макс. срок <input class="med" type="text" placeholder="напр. 6 раундов" bind:value={maxDurationText} /></label>
    </div>

    <div class="line checks">
      <label class="check"><input type="checkbox" bind:checked={virulent} /> Заразный / Вирулентный (нужно 2 успеха)</label>
      <label class="check"><input type="checkbox" bind:checked={revealed} /> Сразу раскрыть игроку на телефоне</label>
    </div>

    <div class="stages">
      <div class="stages-head">
        <span>Стадии</span>
        <span style="display:flex;gap:8px;">
          {#if !onsetText.trim()}
            <button type="button" class="plain" onclick={() => (onsetText = '1 дн.')}>+ инкубация</button>
          {/if}
          <button type="button" class="plain" onclick={addStage}>+ стадия</button>
        </span>
      </div>
      {#if onsetText.trim()}
        <div class="stage-row">
          <span class="stage-num" title="Стадия 0 — инкубационный период">Инкуб.</span>
          <input type="text" class="stage-dur" bind:value={onsetText} placeholder="1 дн." />
          <input type="text" class="stage-text" value="Инкубационный период — без эффектов недуга" readonly style="opacity:0.8;" />
          <button type="button" class="del" onclick={() => (onsetText = '')} title="Убрать инкубацию">×</button>
        </div>
      {/if}
      {#each stages as stage, i (i)}
        <div class="stage-row">
          <span class="stage-num">#{i + 1}</span>
          <input class="grow" type="text" bind:value={stage.text} placeholder="Эффект стадии…" />
          <input class="med" type="text" bind:value={stage.durationText} placeholder="срок (1 дн., 1 раунд)" title="Интервал до следующей проверки: 1 раунд, 10 мин, 1 час, 1 дн." />
          {#if stages.length > 1}<button class="plain" aria-label="Удалить стадию" onclick={() => removeStage(i)}>×</button>{/if}
        </div>
      {/each}
    </div>

    <div class="end">
      <button class="plain" onclick={oncancel}>Отмена</button>
      <button class="primary" onclick={submit}>Наложить</button>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.58);
  }

  .dialog {
    width: min(560px, 94vw);
    max-height: 90vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
  }

  h3 {
    margin: 0;
    color: var(--gold-bright);
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px;
  }

  .line label {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .line label.check {
    flex-direction: row;
    align-items: center;
    gap: 6px;
    color: var(--text);
    font-size: 13px;
  }

  .grow {
    flex: 1;
    min-width: 140px;
  }

  .short {
    width: 64px;
  }

  .med {
    width: 110px;
  }

  .stages {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 4px;
    border-top: 1px solid var(--line);
  }

  .stages-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 13px;
    color: var(--text-dim);
  }

  .stage-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .stage-num {
    min-width: 62px;
    width: auto;
    padding: 0 4px;
    white-space: nowrap;
    color: var(--gold);
    font-weight: 600;
    flex-shrink: 0;
  }

  .stage-dur {
    width: 96px;
    flex-shrink: 0;
  }

  .stage-text {
    flex: 1;
    min-width: 120px;
  }

  .del {
    padding: 2px 8px;
    min-width: 28px;
    flex-shrink: 0;
  }

  .end {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }
</style>
