<script lang="ts" module>
  import type { LibraryQuery } from '@lodge/data';

  /** Фильтры библиотеки — одни на вкладку «Библиотека» и окно «Добавить…». */
  export interface Filters {
    levelMin: number | null;
    levelMax: number | null;
    rarities: string[];
    categories: string[];
    subtypes: string[];
    traditions: string[];
    traits: string[];
    sizes: string[];
    sourceId: number | null;
    remasterOnly: boolean;
    translatedOnly: boolean;
    /** Не выше уровня персонажа — только когда окно знает, кому выбираем. */
    notAboveLevel: boolean;
    priceMinGp: number | null;
    priceMaxGp: number | null;
    sort: 'name' | 'level';
  }

  export const noFilters = (): Filters => ({
    levelMin: null,
    levelMax: null,
    rarities: [],
    categories: [],
    subtypes: [],
    traditions: [],
    traits: [],
    sizes: [],
    sourceId: null,
    remasterOnly: false,
    translatedOnly: false,
    notAboveLevel: false,
    priceMinGp: null,
    priceMaxGp: null,
    sort: 'name',
  });

  /** Сколько фильтров включено (для подписи «Фильтры · 3»). */
  export function countFilters(filters: Filters): number {
    return (
      (filters.levelMin !== null ? 1 : 0) +
      (filters.levelMax !== null ? 1 : 0) +
      filters.rarities.length +
      filters.categories.length +
      filters.subtypes.length +
      filters.traditions.length +
      filters.traits.length +
      filters.sizes.length +
      (filters.sourceId !== null ? 1 : 0) +
      (filters.remasterOnly ? 1 : 0) +
      (filters.translatedOnly ? 1 : 0) +
      (filters.notAboveLevel ? 1 : 0) +
      (filters.priceMinGp !== null ? 1 : 0) +
      (filters.priceMaxGp !== null ? 1 : 0)
    );
  }

  /** Часть запроса к библиотеке из фильтров. actorLevel — уровень того, кому выбираем (для «не выше уровня»). */
  export function filtersQuery(filters: Filters, actorLevel: number | null = null): Partial<LibraryQuery> {
    const capped = filters.notAboveLevel && actorLevel !== null ? actorLevel : null;
    const levelMax = capped === null ? filters.levelMax : filters.levelMax === null ? capped : Math.min(filters.levelMax, capped);
    return {
      levelMin: filters.levelMin,
      levelMax,
      rarities: [...filters.rarities],
      categories: [...filters.categories],
      subtypes: [...filters.subtypes],
      traditions: [...filters.traditions],
      traits: [...filters.traits],
      sizes: [...filters.sizes],
      sourceId: filters.sourceId,
      remasterOnly: filters.remasterOnly,
      translatedOnly: filters.translatedOnly,
      priceMinCp: filters.priceMinGp === null ? null : Math.round(filters.priceMinGp * 100),
      priceMaxCp: filters.priceMaxGp === null ? null : Math.round(filters.priceMaxGp * 100),
      sort: filters.sort,
    };
  }
</script>

<script lang="ts">
  import type { LibraryFacets } from '../../shared/types';

  interface Props {
    filters: Filters;
    facets: LibraryFacets | null;
    /** Подпись уровня у раздела: «Уровень», «Ранг»; null — фильтра уровня нет. */
    levelLabel: string | null;
    /** Цена есть только у снаряжения. */
    withPrice?: boolean;
    /** Уровень того, кому выбираем: тогда в «Фильтре» есть «не выше уровня персонажа». */
    actorLevel?: number | null;
    /** Подпись строки «Вид»: у существ это размер. */
    categoryLabel?: string;
  }

  let { filters = $bindable(), facets, levelLabel, withPrice = false, actorLevel = null, categoryLabel = 'Вид' }: Props = $props();

  let traitInput = $state('');
  /** Выпадающий список признаков: свой, а не системный — в цветах программы и с прокруткой. */
  let traitOpen = $state(false);
  let traitActive = $state(0);
  let traitBox = $state({ left: 0, top: 0, width: 260, height: 300 });
  let traitField = $state<HTMLInputElement | null>(null);
  let traitMenu = $state<HTMLElement | null>(null);
  /** Окно галочек «Фильтр ▾» : все флажки одной кнопкой, а не каждый своей строкой. */
  let flagsOpen = $state(false);
  let flagsButton = $state<HTMLButtonElement | null>(null);
  let flagsBox = $state({ left: 0, top: 0 });

  const flags = $derived(
    [
      { key: 'remasterOnly' as const, label: 'только ремастер' },
      { key: 'translatedOnly' as const, label: 'только с переводом' },
      ...(actorLevel !== null ? [{ key: 'notAboveLevel' as const, label: `не выше уровня персонажа (${actorLevel})` }] : []),
    ],
  );
  const flagsOn = $derived(flags.filter((flag) => filters[flag.key]).length);

  function toggle(list: string[], value: string): string[] {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
  }

  /** Признаки, подходящие под набранное: сначала те, что начинаются с него, потом остальные. */
  const traitOptions = $derived.by(() => {
    const wanted = traitInput.trim().toLowerCase().replace(/ё/g, 'е');
    const free = (facets?.traits ?? []).filter((trait) => !filters.traits.includes(trait.value));
    if (!wanted) return free;
    const label = (trait: { label: string }): string => trait.label.toLowerCase().replace(/ё/g, 'е');
    const starts = free.filter((trait) => label(trait).startsWith(wanted) || trait.value.startsWith(wanted));
    const inside = free.filter((trait) => !starts.includes(trait) && (label(trait).includes(wanted) || trait.value.includes(wanted)));
    return [...starts, ...inside];
  });

  function openTraits(): void {
    if (!traitField) return;
    // Список рисуется поверх всего окна: панель фильтров прокручивается и обрезала бы его.
    const rect = traitField.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 12;
    traitBox = { left: rect.left, top: rect.bottom + 2, width: Math.max(260, rect.width), height: Math.max(120, Math.min(340, below)) };
    traitOpen = true;
  }

  function pickTrait(slug: string): void {
    if (!filters.traits.includes(slug)) filters.traits = [...filters.traits, slug];
    traitInput = '';
    traitActive = 0;
    traitOpen = false;
  }

  function traitKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      traitOpen = false;
      return;
    }
    if (!traitOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      openTraits();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const last = traitOptions.length - 1;
      traitActive = Math.max(0, Math.min(last, traitActive + (event.key === 'ArrowDown' ? 1 : -1)));
      requestAnimationFrame(() => traitMenu?.querySelector('.trait-option.active')?.scrollIntoView({ block: 'nearest' }));
    } else if (event.key === 'Enter') {
      const option = traitOptions[traitActive];
      if (option) pickTrait(option.value);
    }
  }

  function openFlags(): void {
    if (flagsOpen) {
      flagsOpen = false;
      return;
    }
    const rect = flagsButton?.getBoundingClientRect();
    if (rect) flagsBox = { left: rect.left, top: rect.bottom + 2 };
    flagsOpen = true;
  }

  const traitLabel = (slug: string): string => facets?.traits.find((trait) => trait.value === slug)?.label ?? slug;
  const levelText = (value: number | null): string => (value === null ? '' : value < 0 ? `−${Math.abs(value)}` : String(value));
  const numberOrNull = (value: string): number | null => (value.trim() === '' || Number.isNaN(Number(value)) ? null : Number(value));
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && (flagsOpen = false)} />

{#if facets}
  <div class="filters" onscroll={() => ((traitOpen = false), (flagsOpen = false))}>
    <div class="row">
      {#if levelLabel && facets.levelMin !== null}
        <span class="name">{levelLabel}</span>
        <input class="num" type="number" placeholder="от {levelText(facets.levelMin)}" min={facets.levelMin} max={facets.levelMax} value={filters.levelMin ?? ''} oninput={(event) => (filters.levelMin = numberOrNull(event.currentTarget.value))} />
        <span class="dim">—</span>
        <input class="num" type="number" placeholder="до {levelText(facets.levelMax)}" min={facets.levelMin} max={facets.levelMax} value={filters.levelMax ?? ''} oninput={(event) => (filters.levelMax = numberOrNull(event.currentTarget.value))} />
      {/if}
      <span class="name gap">Порядок</span>
      <select bind:value={filters.sort}>
        <option value="name">по названию</option>
        <option value="level">по уровню</option>
      </select>
      <button class="flags-button" class:on={flagsOn > 0} bind:this={flagsButton} aria-expanded={flagsOpen} onclick={openFlags}>Фильтр{flagsOn ? ` · ${flagsOn}` : ''} ▾</button>
    </div>
    {#if facets.traditions.length > 0}
      <div class="row">
        <span class="name">Обычай</span>
        {#each facets.traditions as option (option.value)}
          <button class="chip" class:on={filters.traditions.includes(option.value)} onclick={() => (filters.traditions = toggle(filters.traditions, option.value))}>{option.label}</button>
        {/each}
      </div>
    {/if}
    {#if facets.categories.length > 1}
      <div class="row">
        <span class="name">{categoryLabel}</span>
        {#each facets.categories as option (option.value)}
          <button
            class="chip"
            class:on={filters.categories.includes(option.value)}
            title="{option.count} записей"
            onclick={() => {
              const next = toggle(filters.categories, option.value);
              filters.categories = next;
              if (next.length > 0 && !next.includes('weapon')) filters.subtypes = [];
            }}
          >{option.label}</button>
        {/each}
      </div>
    {/if}
    {#if (facets.weaponCategories ?? []).length > 0 && (filters.categories.includes('weapon') || filters.subtypes.length > 0)}
      <div class="row">
        <span class="name">Оружие</span>
        {#each facets.weaponCategories ?? [] as option (option.value)}
          <button class="chip" class:on={filters.subtypes.includes(option.value)} title="{option.count} записей" onclick={() => (filters.subtypes = toggle(filters.subtypes, option.value))}>{option.label}</button>
        {/each}
      </div>
    {/if}
    {#if facets.rarities.length > 1}
      <div class="row">
        <span class="name">Редкость</span>
        {#each facets.rarities as option (option.value)}
          <button class="chip rarity-{option.value}" class:on={filters.rarities.includes(option.value)} title="{option.count} записей" onclick={() => (filters.rarities = toggle(filters.rarities, option.value))}>{option.label}</button>
        {/each}
      </div>
    {/if}
    {#if (facets.sizes ?? []).length > 1}
      <div class="row">
        <span class="name">Размер</span>
        {#each facets.sizes ?? [] as option (option.value)}
          <button class="chip" class:on={filters.sizes.includes(option.value)} title="{option.count} записей" onclick={() => (filters.sizes = toggle(filters.sizes, option.value))}>{option.label}</button>
        {/each}
      </div>
    {/if}
    {#if facets.traits.length > 0}
      <div class="row">
        <span class="name">Признаки</span>
        <input
          class="trait-input"
          placeholder="начни печатать…"
          spellcheck="false"
          bind:this={traitField}
          bind:value={traitInput}
          onfocus={openTraits}
          onclick={openTraits}
          oninput={() => ((traitActive = 0), openTraits())}
          onkeydown={traitKey}
          onblur={() => (traitOpen = false)}
        />
        {#if traitOpen}
          <div class="trait-menu" bind:this={traitMenu} style="left: {traitBox.left}px; top: {traitBox.top}px; width: {traitBox.width}px; max-height: {traitBox.height}px;">
            {#each traitOptions as option, index (option.value)}
              <!-- mousedown, а не click: иначе поле успеет потерять фокус и список закроется раньше выбора -->
              <button class="trait-option" class:active={index === traitActive} tabindex="-1" onmousedown={(event) => (event.preventDefault(), pickTrait(option.value))}>
                <span>{option.label}</span><span class="n">{option.count}</span>
              </button>
            {:else}
              <div class="trait-none">Такого признака в этом разделе нет</div>
            {/each}
          </div>
        {/if}
        {#each filters.traits as slug (slug)}
          <button class="chip on" title="Убрать" onclick={() => (filters.traits = filters.traits.filter((item) => item !== slug))}>{traitLabel(slug)} ×</button>
        {/each}
      </div>
    {/if}
    <div class="row">
      <span class="name">Источник</span>
      <select class="source" value={filters.sourceId ?? ''} onchange={(event) => (filters.sourceId = numberOrNull(event.currentTarget.value))}>
        <option value="">все книги</option>
        {#each facets.sources as source (source.id)}
          <option value={source.id}>{source.title} ({source.count})</option>
        {/each}
      </select>
    </div>
    {#if withPrice}
      <div class="row">
        <span class="name">Цена, зм</span>
        <input class="num" type="number" min="0" step="any" placeholder="от" value={filters.priceMinGp ?? ''} oninput={(event) => (filters.priceMinGp = numberOrNull(event.currentTarget.value))} />
        <span class="dim">—</span>
        <input class="num" type="number" min="0" step="any" placeholder="до" value={filters.priceMaxGp ?? ''} oninput={(event) => (filters.priceMaxGp = numberOrNull(event.currentTarget.value))} />
      </div>
    {/if}
  </div>
  {#if flagsOpen}
    <div class="flags-menu" style="left: {flagsBox.left}px; top: {flagsBox.top}px;">
      {#each flags as flag (flag.key)}
        <label class="check"><input type="checkbox" bind:checked={filters[flag.key]} /> {flag.label}</label>
      {/each}
    </div>
  {/if}
{/if}

<style>
  .filters {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px 10px;
    border-top: 1px solid var(--line);
    background: var(--bg);
    max-height: 46%;
    overflow-y: auto;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }

  .name {
    width: 76px;
    flex: none;
    color: var(--text-dim);
    font-size: 13px;
  }

  .name.gap {
    width: auto;
    margin-left: 12px;
  }

  .num {
    width: 76px;
    padding: 4px 6px;
    font-size: 14px;
  }

  .dim {
    color: var(--text-dim);
  }

  select {
    font: inherit;
    font-size: 14px;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 4px 6px;
  }

  .source {
    flex: 1;
    min-width: 0;
  }

  .flags-button {
    margin-left: auto;
    padding: 3px 10px;
    font-size: 13px;
    background: var(--bg-panel);
    border-color: var(--line-strong);
    color: var(--text-dim);
  }

  .flags-button.on {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .flags-menu {
    position: fixed;
    z-index: 60;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 12px;
    background: var(--bg-panel);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    font-size: 14px;
    white-space: nowrap;
    cursor: pointer;
  }

  .check input {
    accent-color: var(--green-bright);
  }

  .trait-input {
    width: 150px;
    padding: 4px 8px;
    font-size: 14px;
  }

  .trait-menu {
    position: fixed;
    z-index: 50;
    overflow-y: auto;
    background: var(--bg-panel);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
  }

  .trait-option {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    padding: 5px 10px;
    text-align: left;
    font-size: 14px;
    background: transparent;
    border: none;
    border-radius: 0;
    color: var(--text);
  }

  .trait-option:hover:not(:disabled),
  .trait-option.active {
    background: var(--green-deep);
    color: var(--gold-bright);
  }

  .trait-option .n {
    color: var(--text-faint);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }

  .trait-none {
    padding: 8px 10px;
    color: var(--text-dim);
    font-size: 14px;
  }

  .chip {
    padding: 2px 9px;
    font-size: 13px;
    border-radius: 12px;
    background: var(--bg-panel);
    border-color: var(--line-strong);
    color: var(--text-dim);
  }

  .chip.on {
    background: rgba(209, 176, 102, 0.16);
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }
</style>
