<script lang="ts">
  import { untrack } from 'svelte';
  import type { EffectDuration, EngineCommand } from '@lodge/core';
  import { BUILTIN_AFFLICTIONS, parseDurationSeconds, queryAfflictions, type AfflictionCatalogEntry, type AfflictionKind, type AfflictionSave } from '@lodge/data';
  import { backStack, CustomEffect, ItemIcon } from '@lodge/ui';
  import { openRulesDb, rulesDbAvailable } from '../lib/rules-db';
  import { ui } from '../lib/ui.svelte';

  /**
   * «＋ Эффект» на листе: состояния, эффекты и недуги из базы правил телефона и «Свой эффект» —
   * то же окно, что у Ведущего в Ложе. Нажатие на название — описание, «＋» — повесить на своего персонажа.
   */
  interface Props {
    actorName: string;
    skills: { slug: string; label: string; lore: boolean }[];
    initialTab?: 'condition' | 'effect' | 'affliction';
    onpick: (command: EngineCommand) => void;
    onclose: () => void;
  }
  let { actorName, skills, initialTab = 'condition', onpick, onclose }: Props = $props();

  interface Row {
    uuid: string;
    name: string;
    img: string | null;
    type: string;
    level: number | null;
  }

  let kind = $state<'condition' | 'effect' | 'affliction'>(untrack(() => initialTab));
  let affKind = $state<AfflictionKind | 'all'>('all');
  let query = $state('');
  let custom = $state(false);
  let customAff = $state(false);
  let affName = $state('');
  let affType = $state<AfflictionKind>('disease');
  let affSave = $state<AfflictionSave>('fortitude');
  let affDc = $state('15');
  let affStageText = $state('');
  let error = $state('');
  let durationUnit = $state<'default' | EffectDuration['unit']>('default');
  let durationValue = $state('1');
  const chosenDuration = (): EffectDuration | null =>
    durationUnit === 'default'
      ? null
      : { value: Math.max(1, Math.trunc(Number(durationValue)) || 1), unit: durationUnit };

  function setKind(next: 'condition' | 'effect' | 'affliction'): void {
    kind = next;
    customAff = false;
    durationUnit = 'default';
    durationValue = '1';
  }

  $effect(() => backStack.push(() => (custom ? (custom = false) : customAff ? (customAff = false) : onclose())));

  const rows = $derived.by((): Row[] => {
    if (kind === 'affliction' || !rulesDbAvailable()) return [];
    const text = query.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    try {
      const like = `%${text}%`;
      return openRulesDb()
        .prepare(
          `SELECT uuid, name, img, type, level FROM documents
           WHERE type = ? AND coalesce(slug, '') <> 'persistent-damage' AND (? = '' OR sort_name LIKE ? OR lower(name_en) LIKE ?)
           ORDER BY sort_name LIMIT 80`,
        )
        .all(kind, text, like, like) as unknown as Row[];
    } catch (problem) {
      error = (problem as Error).message;
      return [];
    }
  });

  const affRows = $derived.by((): AfflictionCatalogEntry[] => {
    if (kind !== 'affliction') return [];
    const text = query.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    if (rulesDbAvailable()) {
      try {
        return queryAfflictions(openRulesDb(), { query, kind: affKind, limit: 80 });
      } catch {
        // База может быть без таблицы afflictions до первой пересборки — откат к встроенным.
      }
    }
    return BUILTIN_AFFLICTIONS.filter((e) => {
      if (affKind !== 'all' && e.kind !== affKind) return false;
      if (!text) return true;
      const hay = `${e.name.toLocaleLowerCase('ru').replaceAll('ё', 'е')} ${e.nameEn.toLowerCase()} ${(e.sourceName ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е')}`;
      return hay.includes(text);
    });
  });

  function applyParsedAffliction(entry: AfflictionCatalogEntry): void {
    const p = entry.affliction;
    onpick({
      type: 'applyAffliction',
      affliction: {
        name: p.name,
        kind: p.kind,
        save: p.save,
        dc: p.dc ?? 15,
        virulent: p.virulent,
        revealed: true,
        onsetSeconds: p.onsetSeconds,
        onsetText: p.onsetText,
        maxDurationSeconds: p.maxDurationSeconds,
        maxDurationText: p.maxDurationText,
        stages: p.stages.length ? p.stages : [{ stage: 1, durationSeconds: 86400, durationText: '1 дн.', conditions: [], damage: null, text: 'Стадия 1' }],
        sourceUuid: p.sourceUuid,
      },
    });
  }

  function submitCustomAffliction(): void {
    const dc = Math.max(1, Math.trunc(Number(affDc) || 15));
    const dur = parseDurationSeconds(affType === 'poison' ? '1 рнд.' : '1 дн.');
    onpick({
      type: 'applyAffliction',
      affliction: {
        name: affName.trim() || 'Новый недуг',
        kind: affType,
        save: affSave,
        dc,
        virulent: false,
        revealed: true,
        onsetSeconds: null,
        onsetText: '',
        maxDurationSeconds: null,
        maxDurationText: '',
        stages: [{ stage: 1, durationSeconds: dur.seconds, durationText: dur.label, conditions: [], damage: null, text: affStageText.trim() || 'Стадия 1' }],
        sourceUuid: null,
      },
    });
  }
</script>

{#if custom}
  <CustomEffect
    {actorName}
    {skills}
    onsubmit={(command) => {
      custom = false;
      onpick(command);
    }}
    oncancel={() => (custom = false)}
  />
{:else}
  <div class="picker" role="dialog" aria-label="Повесить эффект">
    <header>
      <button class="close" aria-label="Закрыть" onclick={onclose}>←</button>
      <b>{kind === 'affliction' ? `Недуг на ${actorName}` : `Эффект на ${actorName}`}</b>
    </header>
    <div class="tools">
      <span class="seg">
        <button class:active={kind === 'condition'} onclick={() => setKind('condition')}>Состояния</button>
        <button class:active={kind === 'effect'} onclick={() => setKind('effect')}>Эффекты</button>
        <button class:active={kind === 'affliction'} onclick={() => setKind('affliction')}>Недуги</button>
      </span>
      {#if kind === 'affliction'}
        <button class="own" onclick={() => (customAff = !customAff)}>{customAff ? 'К списку' : 'Свой недуг…'}</button>
      {:else}
        <button class="own" onclick={() => (custom = true)}>Свой эффект…</button>
      {/if}
    </div>
    {#if kind === 'affliction' && customAff}
      <div class="custom-aff">
        <label>Название <input type="text" maxlength="80" placeholder="Болотная лихорадка" bind:value={affName} /></label>
        <div class="aff-grid">
          <label>Вид
            <select bind:value={affType}>
              <option value="disease">Болезнь</option>
              <option value="poison">Яд</option>
              <option value="curse">Проклятие</option>
            </select>
          </label>
          <label>Спасбросок
            <select bind:value={affSave}>
              <option value="fortitude">Стойкость</option>
              <option value="reflex">Рефлекс</option>
              <option value="will">Воля</option>
            </select>
          </label>
          <label>КС <input type="number" min="1" bind:value={affDc} /></label>
        </div>
        <label>Описание стадии 1 <input type="text" placeholder="Утомление 1 и 1d6 урона" bind:value={affStageText} /></label>
        <button class="primary" onclick={submitCustomAffliction}>Наложить недуг</button>
      </div>
    {:else}
      <input type="search" placeholder="Поиск по названию" bind:value={query} />
      {#if kind === 'affliction'}
        <div class="aff-kinds">
          {#each [['all', 'Все'], ['disease', 'Болезни'], ['poison', 'Яды'], ['curse', 'Проклятия']] as [k, label] (k)}
            <button class="chip-btn" class:active={affKind === k} onclick={() => (affKind = k as AfflictionKind | 'all')}>{label}</button>
          {/each}
        </div>
      {:else}
        <div class="duration-bar">
          <span class="dim">Длительность:</span>
          {#if durationUnit === 'rounds' || durationUnit === 'minutes' || durationUnit === 'hours' || durationUnit === 'days'}
            <input class="dur-num" type="text" inputmode="numeric" bind:value={durationValue} aria-label="Сколько" />
          {/if}
          <select bind:value={durationUnit} aria-label="Длительность">
            {#if kind === 'condition'}
              <option value="default">пока не снимут</option>
              <option value="rounds">раундов</option>
              <option value="minutes">минут</option>
              <option value="hours">часов</option>
              <option value="days">дней</option>
              <option value="encounter">до конца боя</option>
            {:else}
              <option value="default">как в эффекте</option>
              <option value="rounds">раундов</option>
              <option value="minutes">минут</option>
              <option value="hours">часов</option>
              <option value="days">дней</option>
              <option value="encounter">до конца боя</option>
              <option value="unlimited">пока не снимут</option>
            {/if}
          </select>
        </div>
      {/if}
      {#if error}<p class="warn">{error}</p>{/if}
      {#if !rulesDbAvailable()}<p class="warn">База правил телефона недоступна — показаны базовые записи.</p>{/if}
      <div class="list">
        {#if kind === 'affliction'}
          {#each affRows as entry (entry.id)}
            <div class="row">
              <button class="name aff-name" onclick={() => entry.uuid && void ui.openCard(entry.name, { uuid: entry.uuid })}>
                <span class="aff-title">{entry.name}</span>
                <span class="dim small">{entry.kind === 'disease' ? 'болезнь' : entry.kind === 'poison' ? 'яд' : 'проклятие'}{entry.dc ? ` · КС ${entry.dc}` : ''}{entry.sourceName ? ` · ${entry.sourceName}` : ''}</span>
              </button>
              <button class="add" aria-label="Наложить: {entry.name}" onclick={() => applyParsedAffliction(entry)}>＋</button>
            </div>
          {:else}
            <p class="dim">Ничего не нашлось.</p>
          {/each}
        {:else}
          {#each rows as row (row.uuid)}
            <div class="row">
              <button class="name" onclick={() => void ui.openCard(row.name, { uuid: row.uuid })}>
                <ItemIcon img={row.img} kind={row.type === 'condition' ? 'condition' : 'effect'} size={26} />
                <span>{row.name}</span>
              </button>
              <button
                class="add"
                aria-label="Повесить: {row.name}"
                onclick={() => {
                  const duration = chosenDuration();
                  onpick({ type: 'applyEffect', uuid: row.uuid, ...(duration ? { duration } : {}) });
                }}>＋</button
              >
            </div>
          {:else}
            <p class="dim">Ничего не нашлось.</p>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .picker {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: calc(var(--safe-top, 0px) + 8px) 12px calc(var(--safe-bottom, 0px) + 8px);
    background: var(--bg);
  }

  header {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .close {
    padding: 4px 12px;
  }

  .tools {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }

  .seg {
    display: flex;
  }

  .seg button {
    border-radius: 0;
    padding: 6px 10px;
  }

  .seg button.active {
    background: var(--green-shade);
    color: var(--gold-bright);
  }

  input[type='search'] {
    padding: 8px 10px;
  }

  .duration-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
  }

  .dur-num {
    width: 56px;
    text-align: center;
    padding: 4px 6px;
  }

  .duration-bar select {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
  }

  .list {
    flex: 1;
    overflow-y: auto;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    border-bottom: 1px solid var(--line);
  }

  .name {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    padding: 8px 4px;
    border: none;
    background: transparent;
    color: var(--text);
  }

  .add {
    padding: 4px 12px;
    font-size: 18px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .aff-kinds {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip-btn {
    padding: 4px 8px;
    font-size: 12px;
    border-radius: 10px;
  }

  .chip-btn.active {
    background: var(--green-deep);
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .aff-name {
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
  }

  .custom-aff {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 8px 0;
  }

  .custom-aff label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 13px;
  }

  .aff-grid {
    display: grid;
    grid-template-columns: 1fr 1fr 72px;
    gap: 8px;
  }

  .warn {
    color: var(--warn, #e0a040);
    font-size: 13px;
  }
</style>
