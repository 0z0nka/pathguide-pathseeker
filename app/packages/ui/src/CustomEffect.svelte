<script lang="ts">
  import type { EngineCommand } from '@lodge/core';

  /**
   * Эффект «на лету»: своё название, бонусы и штрафы, длительность. Как модуль extempore-effects в Foundry:
   * быстро описать заклинание или способность, которой нет готовым эффектом.
   */
  type CustomEffect = Extract<EngineCommand, { type: 'customEffect' }>;

  interface Props {
    actorName: string;
    /** Навыки и знания персонажа — для «навык…»: служебное имя и название. */
    skills?: { slug: string; label: string; lore: boolean }[];
    onsubmit: (command: CustomEffect) => void;
    oncancel: () => void;
  }

  let { actorName, skills = [], onsubmit, oncancel }: Props = $props();
  /** Пункт «навык…»: выбор конкретного навыка или знания во втором списке. */
  const ONE_SKILL = 'one-skill';

  const SELECTORS: [string, string][] = [
    ['all', 'все проверки и КС'],
    ['attack-roll', 'броски атаки'],
    ['damage', 'урон'],
    ['ac', 'КБ'],
    ['saving-throw', 'все спасброски'],
    ['fortitude', 'Стойкость'],
    ['reflex', 'Рефлекс'],
    ['will', 'Воля'],
    ['perception', 'Восприятие'],
    ['skill-check', 'все навыки'],
    [ONE_SKILL, 'навык…'],
    ['spell-attack-roll', 'атака заклинаниями'],
    ['spell-dc', 'КС заклинаний'],
    ['class', 'КС класса'],
    ['initiative', 'инициатива'],
    ['all-speeds', 'скорость'],
  ];
  const skillList = $derived(skills.filter((skill) => !skill.lore));
  const loreList = $derived(skills.filter((skill) => skill.lore));
  const TYPES: [string, string][] = [
    ['status', 'состояния'],
    ['circumstance', 'обстоятельства'],
    ['item', 'предмета'],
    ['untyped', 'без типа'],
  ];

  let name = $state('');
  let rows = $state<{ selector: string; skill: string; value: string; type: 'status' | 'circumstance' | 'item' | 'untyped' }[]>([{ selector: 'all', skill: '', value: '+1', type: 'status' }]);
  let durationValue = $state('1');
  let unit = $state<'rounds' | 'minutes' | 'hours' | 'days' | 'encounter' | 'unlimited'>('rounds');

  function submit(): void {
    const modifiers = rows
      .map((row) => ({ selector: row.selector === ONE_SKILL ? row.skill : row.selector, value: Math.trunc(Number(row.value.replace('−', '-').replace(',', '.'))), type: row.type }))
      .filter((row) => row.selector && Number.isFinite(row.value) && row.value !== 0);
    const value = Math.max(1, Math.trunc(Number(durationValue)) || 1);
    onsubmit({ type: 'customEffect', name: name.trim() || 'Эффект', modifiers, duration: { value, unit } });
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && oncancel()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Свой эффект">
    <h3>Свой эффект — {actorName}</h3>
    <input type="text" placeholder="Название: «Благословение», «Под обстрелом»…" maxlength="60" bind:value={name} />
    {#each rows as row, index (index)}
      <div class="line">
        <input class="short" type="text" inputmode="numeric" bind:value={row.value} aria-label="Бонус или штраф" />
        <select bind:value={row.type} aria-label="Вид">
          {#each TYPES as [value, label] (value)}<option {value}>{label}</option>{/each}
        </select>
        <span class="dim">к</span>
        <select bind:value={row.selector} aria-label="К чему" onchange={() => row.selector === ONE_SKILL && !row.skill && (row.skill = skillList[0]?.slug ?? '')}>
          {#each SELECTORS as [value, label] (value)}<option {value}>{label}</option>{/each}
        </select>
        {#if row.selector === ONE_SKILL}
          <select bind:value={row.skill} aria-label="Какой навык">
            <optgroup label="Навыки">
              {#each skillList as skill (skill.slug)}<option value={skill.slug}>{skill.label}</option>{/each}
            </optgroup>
            {#if loreList.length}
              <optgroup label="Знания">
                {#each loreList as skill (skill.slug)}<option value={skill.slug}>{skill.label}</option>{/each}
              </optgroup>
            {/if}
          </select>
        {/if}
        {#if rows.length > 1}<button class="plain" aria-label="Убрать строку" onclick={() => (rows = rows.filter((_, position) => position !== index))}>×</button>{/if}
      </div>
    {/each}
    <button class="plain add" onclick={() => (rows = [...rows, { selector: 'all', skill: '', value: '-1', type: 'status' }])}>+ ещё поправка</button>
    <div class="line">
      <span class="dim">Длительность:</span>
      {#if unit === 'rounds' || unit === 'minutes' || unit === 'hours' || unit === 'days'}<input class="short" type="text" inputmode="numeric" bind:value={durationValue} aria-label="Сколько" />{/if}
      <select bind:value={unit} aria-label="Единица">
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
      <button class="primary" onclick={submit}>Повесить</button>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 75;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(520px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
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

  .add {
    align-self: flex-start;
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
</style>
