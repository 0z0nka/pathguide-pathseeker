<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BuildOption } from '@lodge/core';
  import type { BuilderDetail } from './builder-api';
  import ItemIcon from './ItemIcon.svelte';

  interface Props {
    title: string;
    mode: 'basic' | 'feat' | 'bonus' | 'equipment' | 'spell';
    kind: string;
    options: BuildOption[];
    loading: boolean;
    busy?: boolean;
    strict?: boolean;
    level?: number;
    coinsCopper?: number;
    coinsText?: string;
    attributeLabel?: (slug: string) => string;
    skillLabel?: (key: string) => string;
    showAllTradition?: boolean;
    allTradition?: boolean;
    ontogglealltradition?: (value: boolean) => void;
    onsearchbody?: (text: string) => Promise<BuildOption[]>;
    onpick: (option: BuildOption, free?: boolean) => Promise<void> | void;
    oncard?: (uuid: string, name: string) => void;
    ondetail?: (option: BuildOption, detail: BuilderDetail) => void;
    favorites?: ReadonlySet<string>;
    ontogglefavorite?: (uuid: string) => void;
    onclose: () => void;
    initialSearch?: string;
    initialTabSel?: Record<string, string>;
    onsnapshot?: (snapshot: { search: string; tabSel: Record<string, string> }) => void;
    fullscreen?: boolean;
    headerextra?: Snippet;
  }

  let {
    title,
    mode,
    kind,
    options,
    loading,
    busy = false,
    strict = true,
    level = 1,
    coinsCopper = 0,
    coinsText = '',
    attributeLabel = (slug) => slug,
    skillLabel = (key) => key,
    showAllTradition = false,
    allTradition = false,
    ontogglealltradition,
    onsearchbody,
    onpick,
    oncard,
    ondetail,
    favorites,
    ontogglefavorite,
    onclose,
    initialSearch = '',
    initialTabSel = {},
    onsnapshot,
    fullscreen = false,
    headerextra,
  }: Props = $props();

  const RARITY: Record<string, string> = { uncommon: 'необычное', rare: 'редкое', unique: 'уникальное' };
  const SIZES: Record<string, string> = { tiny: 'крошечный', sm: 'маленький', med: 'средний', lg: 'большой', huge: 'огромный', grg: 'исполинский' };
  const RARITY_BOXES: [string, string][] = [
    ['common', 'обычное'],
    ['uncommon', 'необычное'],
    ['rare', 'редкое'],
    ['unique', 'уникальное'],
  ];
  const ACTIONS: [string, string, string | null][] = [
    ['1', '1 действие', '1'],
    ['2', '2 действия', '2'],
    ['3', '3 действия', '3'],
    ['free', 'Свободное действие', 'F'],
    ['reaction', 'Реакция', 'R'],
    ['long', 'Дольше', null],
  ];
  const CORE_CLASSES = new Set(['Bard', 'Cleric', 'Druid', 'Fighter', 'Ranger', 'Rogue', 'Witch', 'Wizard', 'Alchemist', 'Barbarian', 'Champion', 'Investigator', 'Monk', 'Oracle', 'Sorcerer', 'Swashbuckler']);
  const RANK_TITLE = ['не обучен', 'обучен', 'эксперт', 'мастер', 'легенда'];

  let search = $state('');
  let onlyAvailable = $state(false);
  let tabSel = $state<Record<string, string>>({});
  let rarities = $state<Record<string, boolean>>({ common: true, uncommon: true, rare: true, unique: true });
  let remasterOnly = $state(false);
  let favoritesOnly = $state(false);
  let flagsOpen = $state(false);
  let levelCap = $state(false);
  let actionsSel = $state<string[]>([]);
  let bodyHits = $state<Set<string> | null>(null);
  let bodyFor = '';
  let shown = $state(150);
  let opened = $state<string | null>(null);
  let searchTimer: ReturnType<typeof setTimeout> | null = null;
  let searchSeq = 0;
  let prevIdentity = '';

  $effect(() => {
    const identity = `${mode}:${kind}:${title}`;
    if (identity !== prevIdentity) {
      prevIdentity = identity;
      search = initialSearch;
      tabSel = { ...initialTabSel };
      onlyAvailable = false;
      actionsSel = [];
      bodyHits = null;
      bodyFor = '';
      shown = 150;
      opened = null;
      flagsOpen = false;
      favoritesOnly = false;
    }
  });

  $effect(() => {
    onsnapshot?.({ search, tabSel: { ...tabSel } });
  });

  interface Tab {
    id: string;
    label: string;
    test?: (option: BuildOption) => boolean;
    rows?: TabRow[];
  }
  interface TabRow {
    key: string;
    tabs: Tab[];
  }

  const ALL: Tab = { id: 'all', label: 'Все' };
  const facets = (option: BuildOption): string[] => (Array.isArray(option.summary['facets']) ? (option.summary['facets'] as string[]) : []);
  const facet = (id: string, label: string, name: string, rows?: TabRow[]): Tab => ({ id, label, test: (option) => facets(option).includes(name), rows });
  const trait = (option: BuildOption, slug: string): boolean => option.traits.includes(slug);
  const RARITY_TABS: Tab[] = [
    ALL,
    { id: 'common', label: 'Обычные', test: (option) => !option.rarity || option.rarity === 'common' },
    { id: 'uncommon', label: 'Необычные', test: (option) => option.rarity === 'uncommon' },
    { id: 'rare', label: 'Редкие', test: (option) => option.rarity === 'rare' },
    { id: 'unique', label: 'Уникальные', test: (option) => option.rarity === 'unique' },
  ];

  function backgroundBook(source: string | null): 'core' | 'campaign' | 'regional' {
    const text = source ?? '';
    if (/Lost Omens/i.test(text)) return 'regional';
    if (/Player's Guide|Pathfinder #\d|Adventure Path|Adventure:|Society|Organized Play|Wake the Dead|Dead God's Hand|Blog/i.test(text)) return 'campaign';
    return 'core';
  }

  const tabRows = $derived.by((): TabRow[] => {
    if (mode === 'basic') {
      if (kind === 'ancestry' || kind === 'heritage') return [{ key: 'rarity', tabs: RARITY_TABS }];
      if (kind === 'background')
        return [{ key: 'book', tabs: [ALL, { id: 'core', label: 'Основные', test: (option) => backgroundBook(option.source) === 'core' }, { id: 'campaign', label: 'Кампании', test: (option) => backgroundBook(option.source) === 'campaign' }, { id: 'regional', label: 'Региональные', test: (option) => backgroundBook(option.source) === 'regional' }] }];
      if (kind === 'class') return [{ key: 'class', tabs: [ALL, { id: 'core', label: 'Основные', test: (option) => CORE_CLASSES.has(option.nameEn) }, { id: 'expanded', label: 'Расширенные', test: (option) => !CORE_CLASSES.has(option.nameEn) }] }];
      return [];
    }
    if (mode === 'feat' || mode === 'bonus') {
      const archetype: Tab = { id: 'archetype', label: 'Архетип', test: (option) => trait(option, 'archetype') && !trait(option, 'dedication') };
      const dedication: Tab = { id: 'dedication', label: 'Посвящение', test: (option) => trait(option, 'dedication') };
      if (kind === 'class') return [{ key: 'feat', tabs: [ALL, { id: 'class', label: 'Классовые', test: (option) => !trait(option, 'archetype') }, dedication, archetype] }];
      if (kind === 'archetype') return [{ key: 'feat', tabs: [ALL, dedication, archetype] }];
      if (kind === 'skill') return [{ key: 'feat', tabs: [ALL, { id: 'skill', label: 'Навыковые', test: (option) => !trait(option, 'archetype') }, { id: 'archetype', label: 'Архетип', test: (option) => trait(option, 'archetype') }] }];
      if (kind === 'general')
        return [{ key: 'feat', tabs: [ALL, { id: 'general', label: 'Общие', test: (option) => !trait(option, 'skill') && !trait(option, 'archetype') }, { id: 'skill', label: 'Навыковые', test: (option) => trait(option, 'skill') && !trait(option, 'archetype') }, { id: 'archetype', label: 'Архетип', test: (option) => trait(option, 'archetype') }] }];
      if (kind === 'bonus')
        return [{ key: 'feat', tabs: [ALL, { id: 'class', label: 'Класс и родословная', test: (option) => !trait(option, 'general') && !trait(option, 'archetype') }, { id: 'skill', label: 'Навыковые', test: (option) => trait(option, 'skill') }, { id: 'general', label: 'Общие', test: (option) => trait(option, 'general') && !trait(option, 'skill') }, { id: 'archetype', label: 'Архетип', test: (option) => trait(option, 'archetype') }] }];
      return [];
    }
    if (mode === 'equipment') {
      const weapon = facet('weapon', 'Оружие', 'weapon', [
        { key: 'weapon-magic', tabs: [ALL, facet('magic', 'Магическое', 'weapon:magic'), facet('plain', 'Немагическое', 'weapon:plain')] },
        { key: 'weapon-kind', tabs: [ALL, facet('simple', 'Простое', 'weapon:simple'), facet('martial', 'Воинское', 'weapon:martial'), facet('advanced', 'Продвинутое', 'weapon:advanced'), facet('unarmed', 'Безоружное', 'weapon:unarmed')] },
      ]);
      const armor = facet('armor', 'Броня', 'armor', [
        { key: 'armor-magic', tabs: [ALL, facet('magic', 'Магическая', 'armor:magic'), facet('plain', 'Немагическая', 'armor:plain')] },
        { key: 'armor-kind', tabs: [ALL, facet('light', 'Лёгкие', 'armor:light'), facet('medium', 'Средние', 'armor:medium'), facet('heavy', 'Тяжёлые', 'armor:heavy'), facet('unarmored', 'Без доспеха', 'armor:unarmored'), facet('shield', 'Щиты', 'armor:shield')] },
      ]);
      const gear = facet('gear', 'Снаряжение', 'gear', [{ key: 'gear-kind', tabs: [ALL, facet('adventuring', 'Для приключений', 'gear:adventuring'), facet('ammo', 'Боеприпасы', 'gear:ammo'), facet('misc', 'Разное', 'gear:misc'), facet('attachment', 'Обвесы', 'gear:attachment')] }]);
      const consumable = facet('consumable', 'Расходуемое', 'consumable', [
        { key: 'consumable-kind', tabs: [ALL, facet('potion', 'Зелья', 'consumable:potion'), facet('alchemical', 'Алхимическое', 'consumable:alchemical'), facet('snare', 'Ловушки-снаряды', 'consumable:snare'), facet('talisman', 'Талисманы', 'consumable:talisman'), facet('oil', 'Масла', 'consumable:oil'), facet('other', 'Прочее', 'consumable:other')] },
      ]);
      const magic = facet('magic', 'Магические', 'magic', [
        { key: 'magic-kind', tabs: [ALL, facet('held', 'Удерживаемые', 'magic:held'), facet('worn', 'Надеваемые', 'magic:worn'), facet('staff', 'Посохи', 'magic:staff'), facet('wand', 'Палочки', 'magic:wand'), facet('scroll', 'Свитки', 'magic:scroll'), facet('rune', 'Руны', 'magic:rune'), facet('artifact', 'Артефакты', 'magic:artifact'), facet('other', 'Прочее', 'magic:other')] },
      ]);
      const stuff: Tab = { id: 'stuff', label: 'Снаряжение', test: (option) => facets(option).some((item) => item === 'gear' || item === 'consumable' || item === 'magic'), rows: [{ key: 'stuff-group', tabs: [ALL, gear, consumable, magic] }] };
      return [{ key: 'equipment', tabs: [ALL, weapon, armor, stuff] }];
    }
    return [];
  });

  const activeRows = $derived.by((): { row: TabRow; tab: Tab }[] => {
    const result: { row: TabRow; tab: Tab }[] = [];
    const walk = (rows: TabRow[]): void => {
      for (const row of rows) {
        const tab = row.tabs.find((item) => item.id === tabSel[row.key]) ?? row.tabs[0]!;
        result.push({ row, tab });
        if (tab.rows) walk(tab.rows);
      }
    };
    walk(tabRows);
    return result;
  });

  function selectTab(row: TabRow, id: string): void {
    tabSel = { ...tabSel, [row.key]: id };
    shown = 150;
  }

  function spellActions(option: BuildOption): string[] {
    const time = String(option.summary['time'] ?? '').trim().toLowerCase();
    if (!time) return [];
    if (time === 'free') return ['free'];
    if (time === 'reaction') return ['reaction'];
    const range = /^(\d)(?:\s+(?:to|or)\s+(\d))?$/.exec(time);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2] ?? range[1]);
      return Array.from({ length: Math.max(1, to - from + 1) }, (_, index) => String(from + index));
    }
    if (/round|minute|hour|day|week/.test(time)) return ['long'];
    return [];
  }

  function toggleAction(id: string): void {
    actionsSel = actionsSel.includes(id) ? actionsSel.filter((item) => item !== id) : [...actionsSel, id];
    shown = 150;
  }

  const canFavorite = $derived(Boolean(favorites && ontogglefavorite && (mode === 'spell' || mode === 'equipment')));

  const flagCount = $derived(
    (canFavorite && favoritesOnly ? 1 : 0) +
      (remasterOnly ? 1 : 0) +
      (mode === 'equipment' && levelCap ? 1 : 0) +
      ((mode === 'feat' || mode === 'bonus') && onlyAvailable ? 1 : 0) +
      ((mode === 'equipment' || mode === 'spell') && RARITY_BOXES.some(([id]) => rarities[id] === false) ? 1 : 0),
  );

  const affordable = (option: BuildOption): boolean => (mode === 'equipment' ? Number(option.summary['cost'] ?? 0) <= coinsCopper : option.available);
  const normalize = (text: string): string => text.toLowerCase().replace(/ё/g, 'е');

  $effect(() => {
    const text = search.trim();
    if (searchTimer) clearTimeout(searchTimer);
    if (!onsearchbody || loading || text.length < 3) {
      bodyHits = null;
      bodyFor = '';
      return;
    }
    if (bodyFor === text) return;
    const seq = ++searchSeq;
    searchTimer = setTimeout(() => {
      void onsearchbody(text)
        .then((found) => {
          if (seq !== searchSeq || search.trim() !== text) return;
          bodyFor = text;
          bodyHits = new Set(found.map((option) => option.uuid));
        })
        .catch(() => undefined);
    }, 350);
  });

  const filtered = $derived.by(() => {
    const needle = normalize(search.trim());
    const tests = activeRows.map((item) => item.tab.test).filter((test): test is (option: BuildOption) => boolean => Boolean(test));
    const rarityFilter = mode === 'equipment' || mode === 'spell';
    const named: BuildOption[] = [];
    const byTrait: BuildOption[] = [];
    const byText: BuildOption[] = [];
    for (const option of options) {
      if (canFavorite && favoritesOnly && !favorites!.has(option.uuid)) continue;
      if (onlyAvailable && !option.available && !option.current) continue;
      if (remasterOnly && !option.remaster) continue;
      if (rarityFilter) {
        const rarity = option.rarity || 'common';
        if (rarities[rarity] === false) continue;
      }
      if (levelCap && mode === 'equipment' && (option.level ?? 0) > level) continue;
      if (actionsSel.length && mode === 'spell' && !spellActions(option).some((item) => actionsSel.includes(item))) continue;
      if (!tests.every((test) => test(option))) continue;
      if (!needle) {
        named.push(option);
        continue;
      }
      if (normalize(option.name).includes(needle) || option.nameEn.toLowerCase().includes(needle)) named.push(option);
      else if ((option.traitLabels ?? []).some((label) => normalize(label).includes(needle)) || option.traits.some((slug) => slug.includes(needle))) byTrait.push(option);
      else if (bodyHits?.has(option.uuid)) byText.push(option);
    }
    return [...named, ...byTrait, ...byText];
  });

  function onListScroll(event: Event): void {
    const list = event.currentTarget as HTMLElement;
    if (list.scrollTop + list.clientHeight > list.scrollHeight - 600 && shown < filtered.length) shown += 150;
  }

  function facts(option: BuildOption): string[] {
    const summary = option.summary as Record<string, unknown>;
    const lines: string[] = [];
    const boosts = (value: unknown): string =>
      (Array.isArray(value) ? (value as string[][]) : []).map((slot) => (slot.length >= 6 ? 'любой' : slot.map((slug) => attributeLabel(slug)).join(' или '))).join(', ');
    if (typeof summary['hp'] === 'number' && summary['hp'] > 0) lines.push(`Здоровье: ${summary['hp']}${'keyAbility' in summary ? ' за уровень' : ''}`);
    if (typeof summary['size'] === 'string') lines.push(`Размер: ${SIZES[summary['size']] ?? summary['size']}`);
    if (typeof summary['speed'] === 'number') lines.push(`Скорость: ${summary['speed']} фт`);
    if (Array.isArray(summary['keyAbility']) && summary['keyAbility'].length) lines.push(`Ключевой атрибут: ${(summary['keyAbility'] as string[]).map((slug) => attributeLabel(slug)).join(' или ')}`);
    if (boosts(summary['boosts'])) lines.push(`Повышения: ${boosts(summary['boosts'])}`);
    if (boosts(summary['flaws'])) lines.push(`Изъян: ${boosts(summary['flaws'])}`);
    if (Array.isArray(summary['skills']) && summary['skills'].length) lines.push(`Навыки: ${(summary['skills'] as string[]).map((slug) => skillLabel(slug)).join(', ')}`);
    if (typeof summary['additionalSkills'] === 'number' && summary['additionalSkills'] > 0) lines.push(`Ещё навыков на выбор: ${summary['additionalSkills']} + Интеллект`);
    if (Array.isArray(summary['lore']) && summary['lore'].length) lines.push(`Знание: ${(summary['lore'] as string[]).join(', ')}`);
    if (Array.isArray(summary['feats']) && summary['feats'].length) lines.push(`Черта: ${(summary['feats'] as string[]).join(', ')}`);
    if (summary['spellcasting'] === true) lines.push('Заклинатель');
    if (typeof summary['costText'] === 'string') lines.push(`Цена: ${summary['costText']}${Number(summary['quantity']) > 1 ? ` за ${summary['quantity']} шт.` : ''}`);
    if (summary['bulk'] !== undefined && summary['bulk'] !== null && 'cost' in summary) lines.push(`Масса: ${summary['bulk'] === 0 ? '—' : summary['bulk'] === 0.1 ? 'Л' : summary['bulk']}`);
    return lines;
  }

  function showDetail(option: BuildOption): void {
    if (!ondetail) return;
    const notes: BuilderDetail['notes'] = [
      ...facts(option).map((text) => ({ text, kind: 'fact' as const })),
      ...option.prerequisites.map((item) => ({ text: `${item.status === 'met' ? '✓' : item.status === 'unmet' ? '✗' : '?'} ${item.text}`, kind: item.status === 'met' ? ('met' as const) : item.status === 'unmet' ? ('unmet' as const) : ('unknown' as const) })),
      ...option.reasons.map((reason) => ({ text: reason, kind: reason.startsWith('Проверь сам') ? ('unknown' as const) : ('unmet' as const) })),
    ];
    if (option.source) notes.push({ text: `${option.source}${option.remaster ? '' : ' · до ремастера'}`, kind: 'fact' });
    const actions: BuilderDetail['actions'] =
      mode === 'equipment'
        ? [
            { label: 'Даром', disabled: busy, run: () => void onpick(option, true) },
            { label: 'Купить', primary: true, disabled: busy || !affordable(option), run: () => void onpick(option) },
          ]
        : [{ label: option.current ? 'Уже выбрано' : 'Выбрать', primary: true, disabled: busy || option.current || (!option.available && strict), run: () => void onpick(option) }];
    ondetail(option, { notes, actions });
  }
</script>

<div class="shade" class:fullscreen>
  <div class="window" role="dialog" aria-label={title}>
    <div class="window-head">
      <h3>{title}</h3>
      {#if headerextra}{@render headerextra()}{/if}
      <button class="plain" onclick={() => { if (searchTimer) clearTimeout(searchTimer); onclose(); }}>Закрыть</button>
    </div>
    {#if mode === 'equipment' && coinsText}<div class="coins-line">Монет: <b>{coinsText}</b></div>{/if}
    {#each activeRows as { row, tab } (row.key)}
      <div class="tab-row" role="tablist">
        {#each row.tabs as item (item.id)}
          <button role="tab" class="ptab" class:active={tab.id === item.id} aria-selected={tab.id === item.id} onclick={() => selectTab(row, item.id)}>{item.label}</button>
        {/each}
      </div>
    {/each}
    {#if mode === 'spell'}
      <div class="tab-row chips" aria-label="Действия">
        {#each ACTIONS as [id, label, glyph] (id)}
          <button class="ptab" class:active={actionsSel.includes(id)} aria-pressed={actionsSel.includes(id)} title={label} aria-label={label} onclick={() => toggleAction(id)}>
            {#if glyph}<span class="action-glyph">{glyph}</span>{:else}{label}{/if}
          </button>
        {/each}
      </div>
    {/if}
    <input class="search" type="search" placeholder="Поиск: название, признак («огонь», «яд»), слово из описания" bind:value={search} oninput={() => (shown = 150)} />
    <div class="filters">
      <span class="flags-wrap">
        <button class="small flags-button" class:on={flagCount > 0} aria-expanded={flagsOpen} onclick={() => (flagsOpen = !flagsOpen)}>Фильтр{flagCount ? ` · ${flagCount}` : ''} ▾</button>
        {#if flagsOpen}
          <span class="flags-menu">
            {#if canFavorite}<label><input type="checkbox" bind:checked={favoritesOnly} /> ★ избранное</label>{/if}
            <label title="Только записи из книг ремастера"><input type="checkbox" bind:checked={remasterOnly} /> только ремастер</label>
            {#if mode === 'equipment'}<label><input type="checkbox" bind:checked={levelCap} /> не выше {level} уровня</label>{/if}
            {#if mode === 'feat' || mode === 'bonus'}<label><input type="checkbox" bind:checked={onlyAvailable} /> только доступные</label>{/if}
            {#if mode === 'equipment' || mode === 'spell'}
              <span class="flags-sep">Редкость</span>
              {#each RARITY_BOXES as [id, label] (id)}
                <label><input type="checkbox" checked={rarities[id] !== false} onchange={(event) => (rarities = { ...rarities, [id]: event.currentTarget.checked })} /> {label}</label>
              {/each}
            {/if}
          </span>
        {/if}
      </span>
      {#if showAllTradition}
        <label class="trad-toggle" title="Показать все заклинания традиции вместо списка из книги заклинаний">
          <input type="checkbox" checked={allTradition} onchange={(e) => ontogglealltradition?.(e.currentTarget.checked)} /> Вся традиция
        </label>
      {/if}
      {#if !loading}<span class="dim count-note">{filtered.length}</span>{/if}
    </div>
    <div class="list" onscroll={onListScroll}>
      {#if loading}
        <p class="dim pad">Загружаю…</p>
      {:else}
        {#each filtered.slice(0, shown) as option (option.uuid)}
          {@const open = opened === option.uuid}
          {@const rank = typeof option.summary['rank'] === 'number' && mode === 'equipment' ? (option.summary['rank'] as number) : null}
          <div class="option" class:off={!affordable(option) && !option.current} class:current={option.current} class:open>
            <div class="option-row">
              <button class="option-main" aria-expanded={ondetail ? undefined : open} onclick={() => (ondetail ? showDetail(option) : (opened = open ? null : option.uuid))}>
                {#if rank !== null}
                  <span class="dots" title="Мастерство: {RANK_TITLE[rank]}" aria-label={RANK_TITLE[rank]}>
                    {#if rank === 0}
                      <span class="rank-dot"></span>
                    {:else}
                      {#each Array.from({ length: Math.min(4, rank) }, (_, i) => i + 1) as step (step)}
                        <span class="rank-dot on" class:gold={rank >= 2}></span>
                      {/each}
                    {/if}
                  </span>
                {/if}
                <ItemIcon img={option.img} kind={mode === 'equipment' ? 'equipment' : mode === 'basic' ? 'ancestry' : mode === 'spell' ? 'spell' : 'feat'} size={30} />
                <span class="grow">
                  <span
                    class="option-name"
                    class:rarity-uncommon={option.rarity === 'uncommon'}
                    class:rarity-rare={option.rarity === 'rare'}
                    class:rarity-unique={option.rarity === 'unique'}
                    title={option.rarity && RARITY[option.rarity] ? `Редкость: ${RARITY[option.rarity]}` : undefined}
                  >
                    {option.name}{#if option.summary['damageText']}{' '}<span class="dim nowrap">({option.summary['damageText']})</span>{/if}{#if option.current}<span class="tag">выбрано</span>{/if}
                  </span>
                  {#if option.nameEn !== option.name}<span class="dim small en">{option.nameEn}</span>{/if}
                  {#if kind === 'background' && option.source}<span class="dim small en">{option.source}</span>{/if}
                </span>
                {#if mode === 'equipment'}<span class="dim small">{option.summary['costText']}</span>{/if}
                {#if option.level !== null && mode !== 'basic'}<span class="option-level">{option.level}</span>{/if}
              </button>
              {#if canFavorite}
                {@const isFav = favorites!.has(option.uuid)}
                <button
                  type="button"
                  class="fav-btn"
                  class:on={isFav}
                  aria-pressed={isFav}
                  aria-label={isFav ? `Убрать из избранного: ${option.name}` : `В избранное: ${option.name}`}
                  title={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
                  onclick={() => ontogglefavorite?.(option.uuid)}
                >{isFav ? '★' : '☆'}</button>
              {/if}
            </div>
            {#if open}
              <div class="option-more">
                {#each facts(option) as line (line)}<div>{line}</div>{/each}
                {#each option.prerequisites as item (item.text)}
                  <div class={item.status}>{item.status === 'met' ? '✓' : item.status === 'unmet' ? '✗' : '?'} {item.text}</div>
                {/each}
                {#each option.reasons as reason (reason)}<div class={reason.startsWith('Проверь сам') ? 'unknown' : 'unmet'}>{reason}</div>{/each}
                {#if option.source}<div class="dim small">{option.source}{option.remaster ? '' : ' · до ремастера'}</div>{/if}
                <div class="line">
                  {#if oncard}<button class="small" onclick={() => oncard?.(option.uuid, option.name)}>Описание</button>{/if}
                  <span class="grow"></span>
                  {#if mode === 'equipment'}
                    <button class="small" disabled={busy} onclick={() => void onpick(option, true)}>Взять даром</button>
                    <button class="small primary" disabled={busy || !affordable(option)} onclick={() => void onpick(option)}>Купить</button>
                  {:else}
                    <button class="small primary" disabled={busy || option.current || (!option.available && strict)} onclick={() => void onpick(option)}>{option.current ? 'Уже выбрано' : 'Выбрать'}</button>
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {:else}
          <p class="dim pad">{search.trim().length >= 3 && bodyHits === null ? 'Ищу…' : 'Ничего не нашлось.'}</p>
        {/each}
      {/if}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 30;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding: calc(var(--safe-top, 0px) + clamp(10px, 5vh, 48px)) 10px calc(var(--safe-bottom, 0px) + 10px);
    background: rgba(0, 0, 0, 0.65);
  }

  .window {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(620px, 100%);
    max-height: 100%;
    padding: 12px;
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    background: var(--bg-raised);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }

  .shade.fullscreen {
    padding: 0;
    align-items: stretch;
    background: var(--bg-raised);
  }

  .shade.fullscreen .window {
    width: 100%;
    height: 100%;
    max-height: 100%;
    border: none;
    border-radius: 0;
    box-shadow: none;
    padding: calc(var(--safe-top, 0px) + 10px) 10px calc(var(--safe-bottom, 0px) + 10px);
  }

  @media (max-width: 720px) {
    .shade {
      padding: 0;
      align-items: stretch;
      background: var(--bg-raised);
    }

    .window {
      width: 100%;
      height: 100%;
      max-height: 100%;
      border: none;
      border-radius: 0;
      box-shadow: none;
      padding: calc(var(--safe-top, 0px) + 10px) 10px calc(var(--safe-bottom, 0px) + 10px);
    }
  }

  .window-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .window-head h3 {
    font-size: 17px;
    margin: 0;
  }

  .search {
    width: 100%;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 14px;
    font-size: 13px;
  }

  .filters label,
  .trad-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .flags-wrap {
    position: relative;
  }

  .flags-button.on {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .flags-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    min-width: 220px;
    background: var(--bg-panel);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.6);
    white-space: nowrap;
  }

  .flags-sep {
    padding-top: 6px;
    border-top: 1px solid var(--line);
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }

  .coins-line {
    font-size: 13px;
    color: var(--text-dim);
  }

  .coins-line b {
    color: var(--gold-bright);
  }

  .tab-row {
    display: flex;
    gap: 14px;
    overflow-x: auto;
    scrollbar-width: none;
    flex: none;
    border-bottom: 1px solid var(--line);
    padding: 0 2px;
  }

  .ptab {
    flex: none;
    padding: 6px 0 5px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    font-size: 13px;
    white-space: nowrap;
    background: transparent;
    color: var(--text-dim);
  }

  .ptab.active {
    background: transparent;
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .action-glyph {
    font-family: 'Pathfinder2eActions', var(--font-body);
    font-size: 16px;
    line-height: 1;
  }

  .count-note {
    margin-left: auto;
  }

  .nowrap {
    white-space: nowrap;
  }

  .dots {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 2.5px;
  }

  .rank-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    border: 1px solid var(--dot-off);
    box-sizing: border-box;
  }

  .rank-dot.on {
    border-color: var(--text);
    background: var(--text);
  }

  .rank-dot.on.gold {
    border-color: var(--gold);
    background: var(--gold);
  }

  .list {
    flex: 1;
    min-height: 120px;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-inset);
    -webkit-overflow-scrolling: touch;
  }

  .pad {
    padding: 10px 12px;
    margin: 0;
  }

  .option {
    border-bottom: 1px solid var(--line);
  }

  .option.off .option-name {
    color: var(--text-faint);
  }

  .option.current {
    background: var(--green-shade);
  }

  .option.open {
    background: var(--bg-panel);
  }

  .option-row {
    display: flex;
    align-items: center;
  }

  .option-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border: none;
    border-radius: 0;
    background: transparent;
    text-align: left;
  }

  .fav-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 36px;
    height: 36px;
    padding: 0 6px;
    border: none;
    background: transparent;
    font-size: 18px;
    line-height: 1;
    color: var(--text-faint);
  }

  .fav-btn.on {
    color: var(--gold-bright);
  }

  .grow {
    flex: 1 1 120px;
    min-width: 0;
  }

  .option-name {
    display: block;
    overflow-wrap: anywhere;
  }

  .option-name.rarity-uncommon {
    color: #e89b48;
  }

  .option-name.rarity-rare {
    color: #6fa3ff;
  }

  .option-name.rarity-unique {
    color: #c485f2;
  }

  .option.off .option-name.rarity-uncommon,
  .option.off .option-name.rarity-rare,
  .option.off .option-name.rarity-unique {
    opacity: 0.65;
  }

  .en {
    display: block;
  }

  .option-level {
    flex: none;
    width: 26px;
    text-align: right;
    font-family: var(--font-head);
    color: var(--gold-bright);
  }

  .tag {
    margin-left: 6px;
    padding: 0 7px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    font-size: 11px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .option-more {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 0 10px 8px 50px;
    font-size: 13px;
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 5px 0 0;
  }

  button.small {
    padding: 5px 10px;
    font-size: 13px;
  }

  button.plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .met {
    color: var(--good);
  }

  .unmet {
    color: var(--bad);
  }

  .unknown {
    color: var(--warn);
  }
</style>
