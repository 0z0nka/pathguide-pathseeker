<script lang="ts">
  import type { EffectDuration } from '@lodge/core';
  import { LIBRARY_TABS, type LibraryRow, type SpellContainerSpec } from '@lodge/data';
  import { ItemIcon } from '@lodge/ui';
  import type { LibraryFacets } from '../../shared/types';
  import LibraryFilters, { countFilters, filtersQuery, noFilters, type Filters } from './LibraryFilters.svelte';

  /** Окно выбора записи из библиотеки: существо в кампанию, эффект или предмет в лист. */
  interface Props {
    title: string;
    /** Разделы библиотеки, из которых можно выбирать. */
    tabs: { id: string; label: string; kinds?: string[] }[];
    /** count — сколько одинаковых добавить (если показано поле «сколько»); duration — своя длительность для эффекта; spellUuid — выбранное заклинание для свитка/палочки. */
    onpick: (uuid: string, count: number, duration?: EffectDuration | null, spellUuid?: string | null, spendCoins?: boolean) => void;
    onclose: () => void;
    /** Идёт добавление: кнопки заблокированы. */
    busy?: boolean;
    /** Сообщение о последнем добавлении, когда окно остаётся открытым (существа в кампанию и встречу). */
    status?: string;
    /** Показать поле «сколько»: несколько одинаковых существ во встречу или в кампанию. */
    withCount?: boolean;
    /** Сколько можно добавить за раз (в кампанию — 10). */
    maxCount?: number;
    /** Уровень персонажа, которому выбираем: тогда в «Фильтре» есть «не выше уровня персонажа». */
    actorLevel?: number | null;
    /** Режим «Изготовить без формулы»: только обычные предметы (без наборов), выбор партии и списания монет, обязательный выбор заклинания для свитков/палочек. */
    craftMode?: boolean;
    /** Обычаи магии персонажа: поднимает подходящие заклинания в начало списка при выборе свитка/палочки. */
    preferTraditions?: string[];
    /** Открыть сразу на выборе заклинания (для изготовления по формуле свитка/палочки/колоды чар). */
    spellOnly?: { uuid: string; name: string; spec: SpellContainerSpec; count: number; spendCoins: boolean } | null;
  }

  let { title, tabs, onpick, onclose, busy = false, status = '', withCount = false, maxCount = 20, actorLevel = null, craftMode = false, preferTraditions = [], spellOnly = null }: Props = $props();
  let count = $state('1');
  const howMany = (): number => Math.max(1, Math.min(maxCount, Math.trunc(Number(count)) || 1));

  // Фильтры как в библиотеке: у каждой вкладки свои, при смене вкладки сбрасываются.
  let filters = $state<Filters>(noFilters());
  let facets = $state<LibraryFacets | null>(null);
  let showFilters = $state(false);
  const activeFilters = $derived(countFilters(filters));
  const libraryTab = $derived(LIBRARY_TABS.find((item) => item.id === (tabs[tab] ?? tabs[0])?.id) ?? null);
  let durationUnit = $state<'default' | EffectDuration['unit']>('default');
  let durationValue = $state('1');
  const chosenDuration = (): EffectDuration | null =>
    libraryTab?.id !== 'effect' || durationUnit === 'default'
      ? null
      : { value: Math.max(1, Math.trunc(Number(durationValue)) || 1), unit: durationUnit };

  let tab = $state(0);
  let text = $state('');
  let rows = $state.raw<LibraryRow[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let field = $state<HTMLInputElement | null>(null);
  let list = $state<HTMLDivElement | null>(null);
  let generation = 0;
  /** Список подгружается порциями по мере прокрутки: так в нём доступны все записи, а не первые 80. */
  const PAGE = 120;
  let loadingMore = false;

  /** Второй шаг: для свитка, палочки или колоды чар предлагаем выбрать заклинание подходящего ранга. */
  let pendingContainer = $state<{
    uuid: string;
    name: string;
    spec: SpellContainerSpec;
    count: number;
    maxBatch: number;
    spendCoins: boolean;
    duration: EffectDuration | null;
    forCraft?: boolean;
    onlySpell?: boolean;
  } | null>(null);
  let pendingCraftItem = $state<{
    uuid: string;
    name: string;
    count: number;
    maxBatch: number;
    spendCoins: boolean;
  } | null>(null);
  let spellText = $state('');
  let spellRows = $state.raw<LibraryRow[]>([]);
  let spellTotal = $state(0);
  let spellLoading = $state(false);
  let spellGeneration = 0;

  $effect(() => {
    if (!spellOnly) return;
    spellText = '';
    spellRows = [];
    pendingCraftItem = null;
    pendingContainer = {
      uuid: spellOnly.uuid,
      name: spellOnly.name,
      spec: spellOnly.spec,
      count: spellOnly.count,
      maxBatch: spellOnly.count,
      spendCoins: spellOnly.spendCoins,
      duration: null,
      forCraft: true,
      onlySpell: true,
    };
  });

  $effect(() => {
    const active = pendingContainer;
    void spellText;
    if (!active) return;
    const mine = ++spellGeneration;
    spellLoading = true;
    const timer = setTimeout(() => {
      void window.lodge
        .libraryList({
          tab: 'spell',
          text: spellText,
          categories: [active.spec.cantripOnly ? 'cantrip' : 'spell'],
          ...(active.spec.cantripOnly ? {} : { levelMax: active.spec.maxRank }),
          ...(preferTraditions.length ? { preferTraditions: [...preferTraditions] } : {}),
          sort: 'name',
          offset: 0,
          limit: 120,
        })
        .then((page) => {
          if (mine !== spellGeneration) return;
          spellRows = page.rows;
          spellTotal = page.total;
          spellLoading = false;
        });
    }, 120);
    return () => clearTimeout(timer);
  });

  function chooseRow(row: LibraryRow): void {
    if (busy) return;
    const c = howMany();
    const d = chosenDuration();
    if (craftMode) {
      const maxBatch = Math.max(1, row.maxBatchSize ?? 1);
      if (row.spellSlot) {
        spellText = '';
        spellRows = [];
        pendingContainer = {
          uuid: row.uuid,
          name: row.name,
          spec: row.spellSlot,
          count: maxBatch,
          maxBatch,
          spendCoins: true,
          duration: null,
          forCraft: true,
        };
        return;
      }
      pendingCraftItem = { uuid: row.uuid, name: row.name, count: maxBatch, maxBatch, spendCoins: true };
      return;
    }
    if (row.spellSlot) {
      spellText = '';
      spellRows = [];
      pendingContainer = { uuid: row.uuid, name: row.name, spec: row.spellSlot, count: c, maxBatch: 1, spendCoins: true, duration: d };
      return;
    }
    onpick(row.uuid, c, d, null);
  }

  function finishContainer(spellUuid: string | null): void {
    const active = pendingContainer;
    if (!active) return;
    pendingContainer = null;
    const qty = active.forCraft ? Math.max(1, Math.min(active.maxBatch, Math.trunc(Number(active.count) || 1))) : active.count;
    onpick(active.uuid, qty, active.duration, spellUuid, active.spendCoins);
  }

  function finishCraftItem(): void {
    const active = pendingCraftItem;
    if (!active) return;
    pendingCraftItem = null;
    const qty = Math.max(1, Math.min(active.maxBatch, Math.trunc(Number(active.count) || 1)));
    onpick(active.uuid, qty, null, null, active.spendCoins);
  }

  function handleDismiss(): void {
    if (pendingCraftItem) {
      pendingCraftItem = null;
      return;
    }
    if (pendingContainer) {
      if (pendingContainer.onlySpell || pendingContainer.forCraft) {
        pendingContainer = null;
        if (spellOnly) onclose();
        return;
      }
      finishContainer(null);
      return;
    }
    onclose();
  }

  function request(offset: number): Promise<{ rows: LibraryRow[]; total: number }> {
    const current = tabs[tab] ?? tabs[0]!;
    const extra = filtersQuery($state.snapshot(filters) as Filters, actorLevel);
    return window.lodge.libraryList({
      tab: current.id,
      text,
      kinds: current.kinds ?? [],
      ...(craftMode ? { rarities: ['common'], excludeTypes: ['kit'] } : {}),
      sort: 'name',
      ...extra,
      offset,
      limit: PAGE,
    });
  }

  async function loadMore(): Promise<void> {
    if (loadingMore || loading || rows.length >= total) return;
    loadingMore = true;
    const mine = generation;
    const page = await request(rows.length);
    if (mine === generation) rows = [...rows, ...page.rows];
    loadingMore = false;
  }

  function onScroll(event: Event): void {
    const list = event.currentTarget as HTMLElement;
    if (list.scrollHeight - list.scrollTop - list.clientHeight < 600) void loadMore();
  }

  $effect(() => {
    // Чтение tab и text здесь подписывает на них: при смене вкладки или запроса список собирается заново.
    void tab;
    void text;
    void JSON.stringify(filters);
    const mine = ++generation;
    loading = true;
    const timer = setTimeout(() => {
      void request(0).then((page) => {
        if (mine !== generation) return;
        rows = page.rows;
        total = page.total;
        loading = false;
        if (list) list.scrollTop = 0;
      });
    }, 150);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    field?.focus();
  });

  // Свои варианты фильтров у каждой вкладки: сменилась вкладка — фильтры сброшены, варианты загружены заново.
  $effect(() => {
    const id = libraryTab?.id;
    facets = null;
    filters = noFilters();
    durationUnit = 'default';
    durationValue = '1';
    if (!id) return;
    void window.lodge.libraryFacets(id).then((value) => {
      if (id === libraryTab?.id) facets = value;
    });
  });

  const level = (value: number | null): string => (value === null ? '' : value < 0 ? `−${Math.abs(value)}` : String(value));
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && handleDismiss()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && handleDismiss()}>
  <div class="dialog" role="dialog" aria-label={pendingContainer ? `Заклинание для «${pendingContainer.name}»` : pendingCraftItem ? `Изготовление: ${pendingCraftItem.name}` : title}>
    {#if pendingCraftItem}
      <header>
        <h3>{pendingCraftItem.name}</h3>
        <button class="close" onclick={handleDismiss} aria-label="Закрыть">×</button>
      </header>
      <div class="picker-status">
        Укажите количество в партии (до {pendingCraftItem.maxBatch} шт.) и проверьте Ремесло.
      </div>
      <div class="search" style="flex-direction:column; align-items:flex-start; gap:10px; padding:14px;">
        {#if pendingCraftItem.maxBatch > 1}
          <label class="count">Количество в партии (1–{pendingCraftItem.maxBatch}): <input class="how-many" type="number" min="1" max={pendingCraftItem.maxBatch} bind:value={pendingCraftItem.count} /></label>
        {:else}
          <div class="dim small">Партия: 1 шт. (постоянный предмет или палочка)</div>
        {/if}
        <label class="count"><input type="checkbox" bind:checked={pendingCraftItem.spendCoins} /> Списать монеты (50% стоимости сырья)</label>
        <div style="display:flex; gap:8px; margin-top:4px;">
          <button class="plain" style="color:var(--gold); border-color:var(--gold);" disabled={busy} onclick={finishCraftItem}>Проверить Ремесло</button>
          <button class="plain" onclick={handleDismiss}>Назад</button>
        </div>
      </div>
    {:else if pendingContainer}
      <header>
        <h3>Заклинание для «{pendingContainer.name}»</h3>
        {#if !pendingContainer.forCraft}<button class="plain" onclick={() => finishContainer(null)}>Без заклинания</button>{/if}
        <button class="close" onclick={handleDismiss} aria-label="Закрыть">×</button>
      </header>
      <div class="picker-status">
        {pendingContainer.forCraft
          ? pendingContainer.spec.cantripOnly
            ? 'Выберите чары для изготовления (особенные обычаи персонажа показаны первыми).'
            : `Выберите заклинание 1–${pendingContainer.spec.maxRank} ранга (обычаи персонажа показаны первыми).`
          : pendingContainer.spec.cantripOnly
            ? 'Выбери чары для привязки к предмету или закрой окно, чтобы оставить пустым.'
            : `Выбери заклинание 1–${pendingContainer.spec.maxRank} ранга или закрой окно, чтобы оставить предмет без привязанного заклинания.`}
      </div>
      {#if pendingContainer.forCraft && !pendingContainer.onlySpell}
        <div class="duration-bar">
          {#if pendingContainer.maxBatch > 1}
            <label class="count">Партия (1–{pendingContainer.maxBatch}): <input class="how-many" type="number" min="1" max={pendingContainer.maxBatch} bind:value={pendingContainer.count} /></label>
          {:else}
            <span class="dim small">Партия: 1 шт.</span>
          {/if}
          <label class="count"><input type="checkbox" bind:checked={pendingContainer.spendCoins} /> Списать монеты</label>
        </div>
      {/if}
      <div class="search">
        <input type="search" placeholder="Название заклинания по-русски или по-английски" bind:value={spellText} spellcheck="false" />
        <span class="count">{spellLoading ? '…' : `найдено ${spellTotal}`}</span>
      </div>
      <div class="list">
        {#each spellRows as srow (srow.uuid)}
          <button class="item" disabled={busy} onclick={() => finishContainer(srow.uuid)}>
            <ItemIcon img={srow.img} kind="spell" type={srow.type} size={30} />
            <span class="names">
              <span class="name">{srow.name}</span>
              {#if srow.nameEn !== srow.name}<span class="sub">{srow.nameEn}</span>{/if}
            </span>
            {#if srow.level !== null}<span class="level">{level(srow.level)}</span>{/if}
          </button>
        {:else}
          {#if !spellLoading}<p class="empty">Подходящих заклинаний не нашлось.</p>{/if}
        {/each}
      </div>
    {:else}
      <header>
        <h3>{title}</h3>
        <button class="close" onclick={handleDismiss} aria-label="Закрыть">×</button>
      </header>
      {#if tabs.length > 1}
        <nav>
          {#each tabs as item, index (item.id + index)}
            <button class="tab" class:active={tab === index} onclick={() => (tab = index)}>{item.label}</button>
          {/each}
        </nav>
      {/if}
      <div class="search">
        <input type="search" placeholder="Название по-русски или по-английски" bind:value={text} bind:this={field} spellcheck="false" />
        <button class="plain" onclick={() => (showFilters = !showFilters)}>Фильтры{activeFilters ? ` · ${activeFilters}` : ''} {showFilters ? '▴' : '▾'}</button>
        {#if activeFilters}<button class="plain" onclick={() => (filters = noFilters())}>Сбросить</button>{/if}
        <span class="count">{loading ? '…' : `найдено ${total}`}</span>
        {#if withCount}<label class="count" title="Сколько одинаковых добавить (до {maxCount}): у каждого своё здоровье и свой номер">сколько <input class="how-many" type="text" inputmode="numeric" bind:value={count} /></label>{/if}
      </div>
      {#if libraryTab?.id === 'effect'}
        <div class="duration-bar">
          <span class="dim">Длительность эффекта:</span>
          {#if durationUnit === 'rounds' || durationUnit === 'minutes' || durationUnit === 'hours'}
            <input class="how-many" type="text" inputmode="numeric" bind:value={durationValue} aria-label="Сколько" />
          {/if}
          <select bind:value={durationUnit} aria-label="Длительность эффекта">
            <option value="default">как в эффекте</option>
            <option value="rounds">раундов</option>
            <option value="minutes">минут</option>
            <option value="hours">часов</option>
            <option value="encounter">до конца боя</option>
            <option value="unlimited">пока не снимут</option>
          </select>
        </div>
      {/if}
      {#if showFilters}
        <LibraryFilters bind:filters {facets} levelLabel={libraryTab?.levelLabel ?? null} withPrice={libraryTab?.id === 'equipment'} {actorLevel} categoryLabel={libraryTab?.id === 'creature' ? 'Размер' : 'Вид'} />
      {/if}
      {#if status}<div class="picker-status">{status}</div>{/if}
      <div class="list" bind:this={list} onscroll={onScroll}>
        {#each rows as row (row.uuid)}
          <button class="item" disabled={busy} onclick={() => chooseRow(row)}>
            <ItemIcon img={row.img} kind={row.kind} type={row.type} size={30} />
            <span class="names">
              <span class="name">{row.name}</span>
              {#if row.nameEn !== row.name}<span class="sub">{row.nameEn}</span>{/if}
              {#if row.uuid.startsWith('Compendium.lodge.custom.')}<span class="sub">своё · сокровище</span>{/if}
            </span>
            {#if row.level !== null}<span class="level">{level(row.level)}</span>{/if}
          </button>
        {:else}
          {#if !loading}<p class="empty">Ничего не нашлось.</p>{/if}
        {/each}
        {#if total > rows.length}<p class="empty">Показано {rows.length} из {total} — остальные подгружаются при прокрутке.</p>{/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 3px 10px;
    font-size: 13px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .how-many {
    width: 44px;
    text-align: center;
    padding: 2px;
  }

  .shade {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(560px, 92vw);
    height: min(640px, 86vh);
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.65);
  }

  header {
    display: flex;
    align-items: center;
    padding: 10px 14px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-panel);
  }

  h3 {
    flex: 1;
    font-size: 16px;
  }

  .close {
    padding: 0;
    width: 28px;
    height: 28px;
    font-size: 18px;
    line-height: 1;
  }

  nav {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 0 14px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .tab {
    padding: 8px 10px 7px;
    font-size: 13.5px;
    font-weight: 500;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
  }

  .tab:hover:not(:disabled) {
    color: var(--text);
  }

  .tab.active {
    background: transparent;
    border-bottom-color: var(--gold);
    color: var(--text);
    font-weight: 600;
  }

  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 14px;
  }

  .search input {
    flex: 1;
    font-size: 15px;
  }

  .duration-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px 10px;
    font-size: 13px;
    flex-wrap: wrap;
  }

  .duration-bar select {
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 3px 6px;
  }

  .dim {
    color: var(--text-dim);
  }

  .picker-status {
    padding: 0 14px 8px;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .count {
    color: var(--text-faint);
    font-size: 13px;
    white-space: nowrap;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    border-top: 1px solid var(--line-strong);
    background: var(--bg);
  }

  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 5px 14px;
    text-align: left;
    background: transparent;
    border: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
  }

  .item:hover:not(:disabled) {
    background: var(--bg-panel);
  }

  .names {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }

  .name,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    color: var(--text-faint);
    font-size: 12px;
  }

  .level {
    font-family: var(--font-head);
    color: var(--gold-bright);
    min-width: 26px;
    text-align: center;
  }

  .empty {
    padding: 14px;
    color: var(--text-dim);
    font-size: 14px;
  }
</style>
