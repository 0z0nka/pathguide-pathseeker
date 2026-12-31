<script lang="ts">
  import type { AfflictionInput } from '@lodge/core';
  import { LIBRARY_TABS, cardTexts, parseAfflictionFromHtml, type AfflictionCatalogEntry, type AfflictionKind, type LibraryQuery, type LibraryRow, type ParsedAffliction } from '@lodge/data';
  import { Card, ItemIcon, RichText, VirtualList, type RichContext } from '@lodge/ui';
  import type { CardResult, CustomTreasureRecord, LibraryFacets, LibraryLabels, LibraryStatus } from '../../shared/types';
  import AfflictionDialog from './AfflictionDialog.svelte';
  import LibraryFilters, { countFilters, filtersQuery, noFilters, type Filters } from './LibraryFilters.svelte';

  /** Сколько строк списка запрашивается за раз. */
  const PAGE = 100;

  const KIND_NAMES: Record<string, string> = {
    spell: 'заклинание',
    feat: 'черта',
    equipment: 'предмет',
    creature: 'существо',
    hazard: 'ловушка',
    action: 'действие',
    ancestry: 'родословная',
    heritage: 'наследие',
    background: 'предыстория',
    class: 'класс',
    deity: 'божество',
    condition: 'состояние',
    effect: 'эффект',
    vehicle: 'транспорт',
    character: 'персонаж',
    familiar: 'фамильяр',
    journal: 'журнал',
    table: 'таблица',
  };


  let status = $state<LibraryStatus | null>(null);
  let labels = $state<LibraryLabels | null>(null);

  const ALL_TABS = [...LIBRARY_TABS, { id: 'afflictions', label: 'Недуги', levelLabel: null }, { id: 'custom', label: 'Своё', levelLabel: null }];
  let tab = $state('spell');
  /** Искать по всей библиотеке, а не только в открытом разделе. */
  let everywhere = $state(false);
  let text = $state('');
  let filters = $state<Filters>(noFilters());
  let showFilters = $state(true);
  let facets = $state<LibraryFacets | null>(null);
  let affKind = $state<AfflictionKind | 'all'>('all');
  let affRows = $state.raw<AfflictionCatalogEntry[]>([]);
  let affLoading = $state(false);
  let selectedAffliction = $state<AfflictionCatalogEntry | null>(null);
  let customList = $state<CustomTreasureRecord[]>([]);
  let customEditing = $state<{
    id: string | null;
    name: string;
    pp: string;
    gp: string;
    sp: string;
    cp: string;
    bulkMode: '0' | 'L' | 'num';
    bulkNum: string;
    description: string;
  } | null>(null);
  let customSaving = $state(false);
  let customError = $state('');
  let customConfirmDelete = $state<string | null>(null);
  const customUuid = (id: string): string => `Compendium.lodge.custom.Item.${id}`;
  const customPriceText = (p: CustomTreasureRecord['price']): string => {
    const parts: string[] = [];
    if (p.pp > 0) parts.push(`${p.pp} пм`);
    if (p.gp > 0) parts.push(`${p.gp} зм`);
    if (p.sp > 0) parts.push(`${p.sp} см`);
    if (p.cp > 0) parts.push(`${p.cp} мм`);
    return parts.join(' ') || '0 зм';
  };
  const customFiltered = $derived.by(() => {
    const words = text.toLowerCase().replace(/ё/g, 'е').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return customList;
    return customList.filter((item) => {
      const hay = `${item.name} ${item.description}`.toLowerCase().replace(/ё/g, 'е');
      return words.every((w) => hay.includes(w));
    });
  });
  const openedCustom = $derived.by(() => {
    const uuid = result?.card.uuid;
    if (!uuid || !uuid.startsWith('Compendium.lodge.custom.Item.')) return null;
    const id = uuid.slice('Compendium.lodge.custom.Item.'.length);
    return customList.find((item) => item.id === id) ?? null;
  });

  async function loadCustomTreasures(): Promise<void> {
    customList = await window.lodge.customTreasuresList();
  }

  function startCustomForm(record: CustomTreasureRecord | null = null): void {
    customError = '';
    customConfirmDelete = null;
    const bulk = record?.bulk ?? '0';
    const bulkMode: '0' | 'L' | 'num' = bulk === 'L' ? 'L' : Number(bulk) > 0 ? 'num' : '0';
    customEditing = {
      id: record?.id ?? null,
      name: record?.name ?? '',
      pp: record?.price.pp ? String(record.price.pp) : '',
      gp: record?.price.gp ? String(record.price.gp) : '',
      sp: record?.price.sp ? String(record.price.sp) : '',
      cp: record?.price.cp ? String(record.price.cp) : '',
      bulkMode,
      bulkNum: bulkMode === 'num' ? bulk : '1',
      description: record?.description ?? '',
    };
  }

  async function saveCustomForm(): Promise<void> {
    if (!customEditing || customSaving) return;
    const intOrZero = (raw: string): number => Math.max(0, Math.trunc(Number(raw)) || 0);
    customSaving = true;
    customError = '';
    try {
      const bulk = customEditing.bulkMode === '0' ? '0' : customEditing.bulkMode === 'L' ? 'L' : String(Math.max(1, intOrZero(customEditing.bulkNum) || 1));
      const res = await window.lodge.customTreasureSave({
        id: customEditing.id,
        name: customEditing.name,
        price: {
          pp: intOrZero(customEditing.pp),
          gp: intOrZero(customEditing.gp),
          sp: intOrZero(customEditing.sp),
          cp: intOrZero(customEditing.cp),
        },
        bulk,
        description: customEditing.description,
      });
      if (!res.ok || !res.treasure) {
        customError = res.error ?? 'Не получилось сохранить';
        return;
      }
      await loadCustomTreasures();
      customEditing = null;
      await open(customUuid(res.treasure.id), false);
    } finally {
      customSaving = false;
    }
  }

  async function deleteCustomTreasure(id: string): Promise<void> {
    const res = await window.lodge.customTreasureDelete(id);
    if (res.ok) {
      customConfirmDelete = null;
      if (result?.card.uuid === customUuid(id)) result = null;
      await loadCustomTreasures();
    }
  }

  let total = $state(0);
  let rows = $state.raw<(LibraryRow | undefined)[]>([]);
  let listKey = $state(0);
  let searchMs = $state<number | null>(null);
  let generation = 0;
  const pending = new Set<number>();

  let result = $state<CardResult | null>(null);
  let history = $state<string[]>([]);
  let missing = $state('');
  /** Что получилось при нажатии «Добавить в кампанию» или наложении недуга. */
  let added = $state('');
  let adding = $state(false);
  let rollToast = $state('');
  let afflictionDraft = $state<{ parsed: ParsedAffliction; targets: { id: string; name: string; line?: string }[]; initialTargetId: string } | null>(null);
  const canAdd = $derived(result !== null && ['creature', 'hazard', 'character'].includes(result.card.kind) && result.card.uuid.startsWith('Compendium.'));
  const cardAffliction = $derived<ParsedAffliction | null>(
    result
      ? parseAfflictionFromHtml(
          result.card.name,
          result.card.kind,
          cardTexts(result.card),
          result.card.traits.map((t) => t.slug),
          result.card.uuid,
        )
      : selectedAffliction?.affliction ?? null,
  );
  const effectiveAffliction = $derived<ParsedAffliction | null>(selectedAffliction?.affliction ?? cardAffliction);

  async function openAfflictionModal(parsed: ParsedAffliction): Promise<void> {
    const state = await window.lodge.campaignState();
    if (!state.campaign || state.actors.length === 0) {
      added = 'Открой кампанию с участниками, чтобы наложить недуг.';
      return;
    }
    const targets = [...state.actors]
      .sort((a, b) => (a.type === 'character' ? 0 : 1) - (b.type === 'character' ? 0 : 1) || a.name.localeCompare(b.name, 'ru'))
      .map((a) => ({ id: a.id, name: a.name, line: a.line }));
    afflictionDraft = { parsed, targets, initialTargetId: targets[0]!.id };
  }

  async function inlineDamage(damage: { formula: string; types: string[]; label: string }, plain = false): Promise<void> {
    const prefix = result?.card.name ? `${result.card.name}: ` : selectedAffliction ? `${selectedAffliction.name}: ` : '';
    const response = await window.lodge.rollInlineDamage(null, {
      formula: damage.formula,
      types: damage.types,
      title: `${prefix}${damage.label}`,
      ...(plain ? { plain: true } : {}),
    });
    if (response.ok && response.result) {
      const r = response.result;
      rollToast = `${r.title}: ${r.total}`;
    } else if (!response.cancelled && response.error) {
      rollToast = response.error;
    }
  }

  function placeInlineTemplate(tmpl: { shape: string; distance: number | null; width: number | null; label: string }): void {
    if (!tmpl.distance) return;
    if (tmpl.shape !== 'burst' && tmpl.shape !== 'cone' && tmpl.shape !== 'line' && tmpl.shape !== 'emanation') return;
    const prefix = result?.card.name ? `${result.card.name}: ` : '';
    window.lodge.placeTemplate({
      type: tmpl.shape,
      size: tmpl.distance,
      label: `${prefix}${tmpl.label}`.trim(),
      origin: null,
      save: false,
      effect: false,
      range: null,
    });
    rollToast = 'Область передана на карту в главном окне';
  }

  /** Добавляет открытое существо, ловушку или готового персонажа в открытую кампанию отдельной копией. */
  async function addToCampaign(): Promise<void> {
    if (!result || adding) return;
    adding = true;
    const name = result.card.name;
    const outcome = await window.lodge.actorAdd(result.card.uuid);
    if (outcome.ok) {
      const campaign = (await window.lodge.campaignState()).campaign;
      added = `«${name}» добавлен в кампанию${campaign ? ` «${campaign.name}»` : ''}. Можно добавить ещё одного такого же.`;
    } else {
      added = outcome.error ?? 'Не получилось добавить';
    }
    adding = false;
  }

  // Открыли другую карточку — сообщение о добавлении больше не к месту.
  $effect(() => {
    void result?.card.uuid;
    added = '';
  });

  const currentTab = $derived(LIBRARY_TABS.find((item) => item.id === tab) ?? LIBRARY_TABS[0]!);
  const scope = $derived(everywhere && text.trim() !== '' ? 'all' : tab);
  const activeFilters = $derived(countFilters(filters));
  const context = $derived<RichContext>({
    links: result?.links ?? {},
    labels: labels ?? { checks: {}, damage: {}, shapes: {}, traits: {} },
    actions: {
      damage: (damage) => void inlineDamage(damage, false),
      plainRoll: (r) => void inlineDamage({ formula: r.formula, types: [], label: r.label }, true),
      template: (tmpl) => placeInlineTemplate(tmpl),
      affliction: (parsed) => void openAfflictionModal(parsed),
    },
  });

  /** Запрос без номера страницы: когда он меняется, список загружается заново. */
  const query = $derived<Omit<LibraryQuery, 'offset' | 'limit'>>(
    scope === 'all'
      ? { tab: 'all', text }
      : {
          tab,
          text,
          ...filtersQuery(filters),
        },
  );

  $effect(() => {
    void window.lodge.libraryStatus().then((value) => (status = value));
    void window.lodge.libraryLabels().then((value) => (labels = value));
    void loadCustomTreasures();
  });

  $effect(() => {
    const id = tab;
    facets = null;
    if (id === 'afflictions' || id === 'custom') return;
    void window.lodge.libraryFacets(id).then((value) => {
      if (id === tab) facets = value;
    });
  });

  $effect(() => {
    const snapshot = $state.snapshot(query) as Omit<LibraryQuery, 'offset' | 'limit'>;
    const isAff = scope === 'afflictions';
    const isCustom = scope === 'custom';
    const currentKind = affKind;
    if (isCustom) {
      void loadCustomTreasures();
      return;
    }
    // Пока человек печатает, не дёргаем базу на каждую букву.
    const timer = setTimeout(() => {
      if (isAff) {
        const mine = ++generation;
        affLoading = true;
        const started = performance.now();
        void window.lodge.libraryAfflictions({ text: snapshot.text, kind: currentKind, limit: 250 }).then((list) => {
          if (mine !== generation) return;
          affRows = list;
          affLoading = false;
          searchMs = Math.round(performance.now() - started);
        });
      } else {
        void reload(snapshot);
      }
    }, 120);
    return () => clearTimeout(timer);
  });

  async function reload(base: Omit<LibraryQuery, 'offset' | 'limit'>): Promise<void> {
    const mine = ++generation;
    pending.clear();
    const started = performance.now();
    const page = await window.lodge.libraryList({ ...base, offset: 0, limit: PAGE });
    if (mine !== generation) return;
    searchMs = Math.round(performance.now() - started);
    const next = new Array<LibraryRow | undefined>(page.total);
    page.rows.forEach((row, index) => (next[index] = row));
    total = page.total;
    rows = next;
    listKey = mine;
  }

  /** Список просит строки, которые видны на экране: догружаем нужные страницы. */
  function need(first: number, last: number): void {
    const mine = generation;
    const base = $state.snapshot(query) as Omit<LibraryQuery, 'offset' | 'limit'>;
    for (let page = Math.floor(first / PAGE); page <= Math.floor(last / PAGE); page++) {
      if (pending.has(page) || rows[page * PAGE] !== undefined) continue;
      pending.add(page);
      void window.lodge.libraryList({ ...base, offset: page * PAGE, limit: PAGE }).then((loaded) => {
        if (mine !== generation) return;
        const next = rows.slice();
        loaded.rows.forEach((row, index) => (next[page * PAGE + index] = row));
        rows = next;
      });
    }
  }

  const levelText = (value: number | null): string => (value === null ? '' : value < 0 ? `−${Math.abs(value)}` : String(value));

  function selectTab(id: string): void {
    // Нажатие на вкладку всегда означает «ищи здесь»: режим «везде» выключается.
    everywhere = false;
    if (id !== 'custom') customEditing = null;
    if (id === tab) return;
    tab = id;
    filters = noFilters();
  }

  async function openAfflictionEntry(entry: AfflictionCatalogEntry): Promise<void> {
    selectedAffliction = entry;
    history = [];
    missing = '';
    if (entry.uuid) {
      await open(entry.uuid, false, true);
    } else {
      result = null;
    }
  }

  async function open(reference: string, remember = true, keepAff = false): Promise<void> {
    if (!keepAff) selectedAffliction = null;
    customEditing = null;
    customConfirmDelete = null;
    const loaded = await window.lodge.libraryCard(reference);
    if (!loaded) {
      missing = 'Этой записи нет в библиотеке.';
      return;
    }
    missing = '';
    if (remember && result && result.card.uuid !== loaded.card.uuid) history = [...history, result.card.uuid];
    result = loaded;
  }

  function back(): void {
    const previous = history[history.length - 1];
    if (!previous) return;
    history = history.slice(0, -1);
    void open(previous, false);
  }

</script>

{#if status && !status.ok}
  <div class="unavailable">
    <h2>Библиотека недоступна</h2>
    <p>{status.error}</p>
    <p class="dim">Файл: {status.file}</p>
  </div>
{:else}
  <div class="library">
    <nav class="tabs">
      {#each ALL_TABS as item (item.id)}
        <button class="tab" class:active={tab === item.id && scope !== 'all'} onclick={() => selectTab(item.id)}>{item.label}</button>
      {/each}
    </nav>

    <div class="panes">
      <section class="browser">
        <div class="search">
          <input type="search" placeholder="Поиск по-русски или по-английски" bind:value={text} spellcheck="false" />
          <label class="check" title="Искать во всех разделах сразу">
            <input type="checkbox" bind:checked={everywhere} /> везде
          </label>
        </div>

        {#if scope === 'custom'}
          <div class="filter-bar">
            <button class="plain add" onclick={() => startCustomForm(null)}>＋ Создать сокровище</button>
            <span class="count">{customFiltered.length} из {customList.length}</span>
          </div>
          <div class="list aff-list">
            {#each customFiltered as entry (entry.id)}
              <button class="item aff-row" class:selected={result?.card.uuid === customUuid(entry.id)} onclick={() => ((history = []), void open(customUuid(entry.id), false))}>
                <ItemIcon img={null} kind="equipment" type="treasure" size={32} />
                <span class="names">
                  <span class="title">{entry.name}</span>
                  <span class="sub">
                    {customPriceText(entry.price)}{entry.bulk && entry.bulk !== '0' ? ` · нагрузка ${entry.bulk === 'L' ? 'Л' : entry.bulk}` : ''}
                    <span class="tag">сокровище</span>
                  </span>
                </span>
                <span class="level">0</span>
              </button>
            {:else}
              <p class="empty">{customList.length ? 'Ничего не нашлось.' : 'Своих сокровищ пока нет. Нажми «＋ Создать сокровище».'}</p>
            {/each}
          </div>
        {:else if scope === 'afflictions'}
          <div class="filter-bar">
            {#each [['all', 'Все'], ['disease', 'Болезни'], ['poison', 'Яды'], ['curse', 'Проклятия']] as [k, label] (k)}
              <button class="chip" class:on={affKind === k} onclick={() => (affKind = k as AfflictionKind | 'all')}>{label}</button>
            {/each}
            <span class="count">{affLoading ? '…' : affRows.length}{searchMs !== null ? ` · ${searchMs} мс` : ''}</span>
          </div>
          <div class="list aff-list">
            {#each affRows as entry (entry.id)}
              <button class="item aff-row" class:selected={selectedAffliction?.id === entry.id} onclick={() => void openAfflictionEntry(entry)}>
                <span class="names">
                  <span class="title">{entry.name}</span>
                  <span class="sub">
                    <span class="tag">{entry.kind === 'disease' ? 'болезнь' : entry.kind === 'poison' ? 'яд' : 'проклятие'}</span>
                    {#if entry.dc !== null}<span class="tag">КС {entry.dc}</span>{/if}
                    {#if entry.sourceName}{entry.sourceName}{:else if entry.nameEn && entry.nameEn !== entry.name}{entry.nameEn}{/if}
                  </span>
                </span>
                {#if entry.level !== null}<span class="level">{levelText(entry.level)}</span>{/if}
              </button>
            {:else}
              {#if !affLoading}<p class="empty">Болезни и недуги не нашлись.</p>{/if}
            {/each}
          </div>
        {:else if scope !== 'all'}
          <div class="filter-bar">
            <button class="plain" onclick={() => (showFilters = !showFilters)}>
              Фильтры{activeFilters > 0 ? ` · ${activeFilters}` : ''} {showFilters ? '▴' : '▾'}
            </button>
            {#if activeFilters > 0}
              <button class="plain" onclick={() => (filters = noFilters())}>Сбросить</button>
            {/if}
            <span class="count">{total} из {facets?.total ?? '…'}{searchMs !== null ? ` · ${searchMs} мс` : ''}</span>
          </div>

          {#if showFilters}
            <LibraryFilters bind:filters {facets} levelLabel={currentTab.levelLabel ?? null} withPrice={tab === 'equipment'} categoryLabel={tab === 'creature' ? 'Размер' : 'Вид'} />
          {/if}
        {:else}
          <div class="filter-bar"><span class="count">Найдено во всей библиотеке: {total}{searchMs !== null ? ` · ${searchMs} мс` : ''}</span></div>
        {/if}

        {#if scope !== 'afflictions' && scope !== 'custom'}
        <div class="list">
          {#if total === 0 && searchMs !== null}
            <p class="empty">Ничего не нашлось. Попробуй убрать часть фильтров или написать слово иначе.</p>
          {:else}
            <VirtualList {total} rowAt={(index) => rows[index]} onneed={need} resetKey={listKey}>
              {#snippet row(item: LibraryRow)}
                <button class="item" class:selected={result?.card.uuid === item.uuid} onclick={() => ((history = []), void open(item.uuid, false))}>
                  <ItemIcon img={item.img} kind={item.kind} type={item.type} size={32} />
                  <span class="names">
                    <span class="title">
                      {#if item.rarity && item.rarity !== 'common'}<i class="dot rarity-{item.rarity}"></i>{/if}{item.name}
                    </span>
                    <span class="sub">
                      {#if item.nameEn !== item.name}{item.nameEn}{/if}
                      {#if scope === 'all'}<span class="tag">{KIND_NAMES[item.kind] ?? item.kind}</span>{/if}
                      {#if item.uuid.startsWith('Compendium.lodge.custom.')}<span class="tag">своё</span><span class="tag">сокровище</span>{/if}
                      {#if item.kind === 'class' && item.category === 'companion'}<span class="tag">класс спутника</span>{/if}
                      {#if item.kind === 'class' && item.category === 'follower'}<span class="tag">класс последователя</span>{/if}
                      {#if item.translated === 0}<span class="tag">без перевода</span>{/if}
                      {#if item.legacy}<span class="tag">до ремастера</span>{/if}
                    </span>
                  </span>
                  {#if item.level !== null}<span class="level">{levelText(item.level)}</span>{/if}
                </button>
              {/snippet}
            </VirtualList>
          {/if}
        </div>
        {/if}
      </section>

      <section class="viewer">
        {#if rollToast}
          <div class="roll-toast">
            <span>🎲 {rollToast}</span>
            <button class="plain" onclick={() => (rollToast = '')}>×</button>
          </div>
        {/if}
        {#if customEditing}
          <div class="custom-form">
            <h2>{customEditing.id ? 'Изменить сокровище' : 'Новое сокровище'}</h2>
            {#if customError}<p class="warn">{customError}</p>{/if}
            <label class="field">
              <span>Название</span>
              <input type="text" maxlength="120" placeholder="Например: Золотой кубок с рубином" bind:value={customEditing.name} />
            </label>
            <div class="field">
              <span>Цена</span>
              <div class="coin-row">
                <label><input type="number" min="0" placeholder="0" bind:value={customEditing.pp} /> пм</label>
                <label><input type="number" min="0" placeholder="0" bind:value={customEditing.gp} /> зм</label>
                <label><input type="number" min="0" placeholder="0" bind:value={customEditing.sp} /> см</label>
                <label><input type="number" min="0" placeholder="0" bind:value={customEditing.cp} /> мм</label>
              </div>
            </div>
            <div class="field">
              <span>Нагрузка</span>
              <div class="bulk-row">
                <select bind:value={customEditing.bulkMode}>
                  <option value="0">— (незначительная)</option>
                  <option value="L">Л (лёгкая)</option>
                  <option value="num">Число…</option>
                </select>
                {#if customEditing.bulkMode === 'num'}
                  <input class="bulk-num" type="number" min="1" max="100" bind:value={customEditing.bulkNum} />
                {/if}
              </div>
            </div>
            <label class="field">
              <span>Описание</span>
              <textarea rows="6" placeholder="Внешний вид, происхождение, заметки…" bind:value={customEditing.description}></textarea>
            </label>
            <div class="custom-actions">
              <button class="primary" disabled={customSaving || !customEditing.name.trim()} onclick={() => void saveCustomForm()}>{customSaving ? 'Сохраняю…' : 'Сохранить'}</button>
              <button class="plain" disabled={customSaving} onclick={() => (customEditing = null)}>Отмена</button>
            </div>
          </div>
        {:else if result}
          {#if history.length > 0 || missing || canAdd || effectiveAffliction || added || openedCustom}
            <div class="viewer-bar">
              {#if history.length > 0}<button class="plain" onclick={back}>← Назад</button>{/if}
              {#if missing}<span class="warn">{missing}</span>{/if}
              {#if canAdd}
                <button class="plain add" disabled={adding} title="Добавить отдельной копией в открытую кампанию" onclick={() => void addToCampaign()}>+ В кампанию</button>
              {/if}
              {#if effectiveAffliction}
                <button class="plain add" onclick={() => void openAfflictionModal(effectiveAffliction!)}>☠ Наложить недуг…</button>
              {/if}
              {#if openedCustom}
                <button class="plain add" onclick={() => startCustomForm(openedCustom)}>Изменить</button>
                {#if customConfirmDelete === openedCustom.id}
                  <button class="plain danger" onclick={() => void deleteCustomTreasure(openedCustom.id)}>Точно удалить?</button>
                  <button class="plain" onclick={() => (customConfirmDelete = null)}>Отмена</button>
                {:else}
                  <button class="plain danger" onclick={() => (customConfirmDelete = openedCustom.id)}>Удалить</button>
                {/if}
              {/if}
              {#if added}<span class="dim">{added}</span>{/if}
            </div>
          {/if}
          <div class="card-host">
            <Card card={result.card} {context} page={result.page} onlink={(uuid) => void open(uuid)} />
          </div>
        {:else if selectedAffliction}
          <div class="viewer-bar">
            <button class="plain add" onclick={() => void openAfflictionModal(selectedAffliction!.affliction)}>☠ Наложить недуг…</button>
            {#if added}<span class="dim">{added}</span>{/if}
          </div>
          <div class="card-host aff-preview">
            <h2>{selectedAffliction.name}{#if selectedAffliction.level !== null} <span class="dim">Уровень {selectedAffliction.level}</span>{/if}</h2>
            {#if selectedAffliction.nameEn && selectedAffliction.nameEn !== selectedAffliction.name}
              <p class="dim">{selectedAffliction.nameEn}</p>
            {/if}
            <p>
              <b>Спасбросок:</b>
              {selectedAffliction.save === 'fortitude' ? 'Стойкость' : selectedAffliction.save === 'reflex' ? 'Рефлекс' : 'Воля'}
              {selectedAffliction.dc !== null ? ` КС ${selectedAffliction.dc}` : ''}
              {#if selectedAffliction.affliction.virulent} · <b>Заразный</b>{/if}
            </p>
            {#if selectedAffliction.affliction.onsetText}<p><b>Задержка:</b> {selectedAffliction.affliction.onsetText}</p>{/if}
            {#if selectedAffliction.affliction.maxDurationText}<p><b>Макс. длительность:</b> {selectedAffliction.affliction.maxDurationText}</p>{/if}
            {#each selectedAffliction.affliction.stages as stage (stage.stage)}
              <p>
                <b>Стадия {stage.stage}:</b>
                <RichText html={stage.text} {context} onlink={(uuid) => void open(uuid)} />
                {#if stage.durationText} <span class="dim">({stage.durationText})</span>{/if}
              </p>
            {/each}
          </div>
        {:else}
          <div class="hint">
            <p>Выбери запись в списке слева — здесь откроется её карточка.</p>
            {#if status?.ok}
              <p class="dim">В библиотеке {status.documents} записей. Правила PF2e {status.pf2eVersion}, перевод {status.translationVersion}.</p>
            {/if}
          </div>
        {/if}
      </section>
    </div>
  </div>
{/if}

{#if afflictionDraft}
  <AfflictionDialog
    actorName={afflictionDraft.targets[0]?.name ?? ''}
    parsed={afflictionDraft.parsed}
    targets={afflictionDraft.targets}
    initialTargetId={afflictionDraft.initialTargetId}
    onsubmit={(affliction: AfflictionInput, chosenTargetId?: string) => {
      const targetId = chosenTargetId || afflictionDraft!.initialTargetId;
      const targetName = afflictionDraft!.targets.find((t) => t.id === targetId)?.name ?? '';
      const plainAffliction = $state.snapshot(affliction);
      afflictionDraft = null;
      void window.lodge
        .actorCommand(targetId, { type: 'applyAffliction', affliction: plainAffliction })
        .then((res) => {
          added = res.ok ? `Недуг «${plainAffliction.name}» наложен на ${targetName}.` : (res.error ?? 'Не получилось наложить недуг');
        })
        .catch((err) => {
          added = err instanceof Error ? err.message : 'Не получилось наложить недуг';
        });
    }}
    oncancel={() => (afflictionDraft = null)}
  />
{/if}

<style>
  .library {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 2px;
    padding: 0 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .tab {
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
    padding: 8px 11px 7px;
    font-size: 13.5px;
    font-weight: 500;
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

  .panes {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(400px, 480px) 1fr;
  }

  .browser {
    display: flex;
    flex-direction: column;
    min-height: 0;
    border-right: 1px solid var(--line-strong);
    background: var(--bg-raised);
  }

  .search {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 10px 12px 6px;
  }

  .search input[type='search'] {
    flex: 1;
    font-size: 16px;
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--text-dim);
    font-size: 14px;
    white-space: nowrap;
    cursor: pointer;
  }

  .check input {
    accent-color: var(--green-bright);
  }

  .filter-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 12px 6px;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 3px 10px;
    font-size: 14px;
    color: var(--text-dim);
  }

  .plain.add {
    border-color: var(--green);
    color: var(--gold-bright);
  }

  .count {
    margin-left: auto;
    color: var(--text-faint);
    font-size: 13px;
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

  .list {
    flex: 1;
    min-height: 0;
    border-top: 1px solid var(--line-strong);
    background: var(--bg);
  }

  .aff-list {
    overflow-y: auto;
  }

  .aff-row {
    height: auto;
    padding: 8px 12px;
  }

  .roll-toast {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 14px;
    background: var(--green-deep);
    border-bottom: 1px solid var(--gold);
    color: var(--gold-bright);
    font-size: 13px;
  }

  .aff-preview {
    padding: 14px 20px;
    line-height: 1.5;
  }

  .empty {
    padding: 20px 16px;
    color: var(--text-dim);
  }

  .item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 100%;
    padding: 0 12px;
    text-align: left;
    background: transparent;
    border: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
  }

  .item:hover:not(:disabled) {
    background: var(--bg-raised);
  }

  .item.selected {
    background: var(--bg-panel);
    box-shadow: inset 3px 0 0 var(--gold);
  }

  .names {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.2;
  }

  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub {
    color: var(--text-faint);
    font-size: 12px;
    min-height: 14px;
  }

  .tag {
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 0 6px;
    margin-left: 4px;
    font-size: 11px;
    color: var(--text-dim);
  }

  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-right: 6px;
  }

  .rarity-uncommon.dot,
  .chip.on.rarity-uncommon {
    background: #b3641c;
  }

  .rarity-rare.dot,
  .chip.on.rarity-rare {
    background: #2b5bbd;
  }

  .rarity-unique.dot,
  .chip.on.rarity-unique {
    background: #7b2ca3;
  }

  .level {
    flex: none;
    min-width: 30px;
    text-align: center;
    font-family: var(--font-head);
    font-size: 16px;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .viewer {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }

  .viewer-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 14px;
    border-bottom: 1px solid var(--line);
  }

  .card-host {
    flex: 1;
    min-height: 0;
    max-width: 860px;
  }

  .hint,
  .unavailable {
    padding: 28px 24px;
    max-width: 640px;
  }

  .unavailable h2 {
    margin-bottom: 10px;
  }

  .dim {
    color: var(--text-dim);
  }

  .warn {
    color: var(--warn);
  }

  .danger {
    border-color: var(--bad);
    color: var(--bad);
  }

  .custom-form {
    padding: 20px 24px;
    max-width: 560px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    overflow-y: auto;
  }

  .custom-form h2 {
    margin: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 14px;
  }

  .field > span {
    color: var(--text-dim);
  }

  .coin-row,
  .bulk-row,
  .custom-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
  }

  .coin-row label {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .coin-row input,
  .bulk-num {
    width: 76px;
  }

  .custom-form select,
  .custom-form textarea {
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 6px 8px;
  }
</style>
