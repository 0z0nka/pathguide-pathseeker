<script lang="ts">
  import type { BasicKind, BoostGroupView, BuildCommand, BuildOption, BuildOptionsRequest, BuildView, CompanionStage, CustomEquipment, CustomWeapon, FeatSlotBuildView, ItemCustomizeInput, SpellEntryBuildView, TodoView } from '@lodge/core';
  import { backStack } from './back';
  import type { BuilderApi, BuilderDetail, BuilderQuestion } from './builder-api';
  import BuilderPicker from './BuilderPicker.svelte';
  import ItemCustomize from './ItemCustomize.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import { swipeTabs } from './swipe';

  /**
   * Конструктор персонажа: один экран для Ложи и Путеискателя.
   * Всё, что здесь показано, считает движок правил; экран только спрашивает его и передаёт выборы.
   */
  interface Props {
    api: BuilderApi;
    /** Меняется, когда персонаж изменился снаружи (отмена в журнале, правка в листе): конструктор перечитывает его. */
    stamp?: number | string;
    /** Переключатель строгого режима ; не задан — переключателя нет. */
    onstrict?: (value: boolean) => void;
    /** У персонажа своя галочка «свободный архетип» (на телефоне; в Ложе это настройка кампании). */
    ownFreeArchetype?: boolean;
    /** Описание записи библиотеки. */
    oncard?: (uuid: string, name: string) => void;
    /** Описание того, что уже есть у персонажа (черта, предмет). */
    onitem?: (itemId: string, name: string) => void;
    /**
     * Телефон: нажатие на строку в окне выбора сразу открывает описание на весь экран,
     * а «Выбрать» («Купить», «Даром») — вверху справа. Не задано (Ложа) — строка разворачивается, как раньше.
     */
    ondetail?: (option: BuildOption, detail: BuilderDetail) => void;
    /** Вопрос правил, если на него отвечают здесь (телефон). */
    question?: BuilderQuestion | null;
    onanswer?: (index: number | null) => void;
    favorites?: ReadonlySet<string>;
    ontogglefavorite?: (uuid: string) => void;
    initialView?: BuildView | null;
    initialSection?: Section;
    fullscreenPicker?: boolean;
    /** Встроенный режим (под шапкой листа в Путеискателе): без дубликата имени и ОЗ. */
    embedded?: boolean;
    onclose?: () => void;
  }

  let { api, stamp = 0, onstrict, ownFreeArchetype = false, oncard, onitem, ondetail, question = null, onanswer, favorites, ontogglefavorite, initialView = null, initialSection = 'basics', fullscreenPicker = false, embedded = false, onclose }: Props = $props();

  type Section = 'basics' | 'attributes' | 'skills' | 'feats' | 'spells' | 'languages' | 'equipment' | 'companions' | 'plan';
  const SECTIONS: { id: Section; label: string; kinds: string[] }[] = [
    { id: 'basics', label: 'Основа', kinds: ['basic', 'choice'] },
    { id: 'equipment', label: 'Снаряжение', kinds: [] },
    { id: 'attributes', label: 'Атрибуты', kinds: ['boost'] },
    { id: 'skills', label: 'Навыки', kinds: ['skill', 'increase'] },
    { id: 'feats', label: 'Черты', kinds: ['feat'] },
    { id: 'spells', label: 'Заклинания', kinds: ['spell'] },
    { id: 'languages', label: 'Языки', kinds: ['language'] },
    { id: 'companions', label: 'Спутники', kinds: [] },
    { id: 'plan', label: 'Уровни', kinds: [] },
  ];
  const BASICS: { what: BasicKind; label: string; pick: string }[] = [
    { what: 'ancestry', label: 'Родословная', pick: 'Выбери родословную' },
    { what: 'heritage', label: 'Наследие', pick: 'Выбери наследие' },
    { what: 'background', label: 'Предыстория', pick: 'Выбери предысторию' },
    { what: 'class', label: 'Класс', pick: 'Выбери класс' },
    { what: 'deity', label: 'Божество', pick: 'Выбери божество' },
  ];
  const RARITY: Record<string, string> = { uncommon: 'необычное', rare: 'редкое', unique: 'уникальное' };
  const CLEAR_HINT: Record<BasicKind, string> = {
    ancestry: 'Убрать родословную вместе с наследием и чертами родословной',
    heritage: 'Убрать наследие',
    background: 'Убрать предысторию вместе с её чертой и знанием',
    class: 'Убрать класс вместе с особенностями, чертами класса и колдовством',
    deity: 'Убрать божество',
  };
  const SIZES: Record<string, string> = { tiny: 'крошечный', sm: 'маленький', med: 'средний', lg: 'большой', huge: 'огромный', grg: 'исполинский' };

  let view = $state<BuildView | null>(null);
  let openBooks = $state<Record<string, boolean>>({});
  let section = $state<Section>('basics');
  let appliedInitialSection: Section | undefined = undefined;
  $effect(() => {
    const next = initialSection ?? 'basics';
    if (next !== appliedInitialSection) {
      appliedInitialSection = next;
      section = next;
    }
  });
  let appliedInitial = false;
  let lastStamp: number | string | undefined = undefined;
  let lastApi: BuilderApi | undefined = undefined;
  let tabsNav = $state<HTMLElement | null>(null);
  function stepSection(delta: -1 | 1): void {
    const index = SECTIONS.findIndex((entry) => entry.id === section);
    const next = SECTIONS[index + delta];
    if (next) section = next.id;
  }
  $effect(() => {
    void section;
    tabsNav?.querySelector('.tab.active')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });
  let busy = $state(false);
  let error = $state('');
  let showTodo = $state(false);
  let modeMenuOpen = $state(false);
  let nameDraft = $state('');
  let loreDraft = $state('');
  let languageDraft = $state('');
  /** Монеты по достоинствам: четыре поля вместо одного числа золотых. */
  let coinsDraft = $state<{ pp: number; gp: number; sp: number; cp: number }>({ pp: 0, gp: 0, sp: 0, cp: 0 });
  const keyAttribute = $derived(view?.attributes.groups.find((g) => g.id === 'class')?.slots.find((s) => s.selected)?.selected ?? null);

  interface Picker {
    title: string;
    mode: 'basic' | 'feat' | 'bonus' | 'equipment' | 'spell';
    /** Что выбирается: вид основы (ancestry…), группа черт (class, skill…) — от этого зависят вкладки. */
    kind: string;
    request: BuildOptionsRequest | null;
    /** Номер открытия окна: ответ на старый запрос в новое окно не попадает. */
    token: number;
    options: BuildOption[];
    loading: boolean;
    showAllTradition?: boolean;
    allTradition?: boolean;
    snapshot?: { search: string; tabSel: Record<string, string> };
    pick: (option: BuildOption, free?: boolean) => Promise<void>;
  }
  let picker = $state<Picker | null>(null);
  let allTraditionFlag = $state(false);
  /** Окно снаряжения на время выбора заклинания для свитка: после выбора оно возвращается как было. */
  let stashed: { picker: Picker; snapshot: { search: string; tabSel: Record<string, string> }; fallbackBuy?: { uuid: string; free: boolean } } | null = null;
  let pickerToken = 0;
  let choiceSearch = $state('');

  let entryTradition = $state('divine');
  let entryAbility = $state('cha');
  const CATEGORY: Record<string, string> = { prepared: 'подготовленное', spontaneous: 'спонтанное', innate: 'врождённое', focus: 'фокус' };

  let weaponOpen = $state(false);
  let equipOpen = $state(false);
  let customEquip = $state<CustomEquipment>({ name: '', bulk: '', price: '', description: '' });
  /** Признаки своего оружия: список с поиском и галочками, выбранные — плашками сверху. */
  let traitSearch = $state('');
  let weapon = $state<CustomWeapon>({ name: '', die: 'd6', damageType: 'piercing', category: 'simple', group: null, range: null, traits: [] });
  /** Окно «Настроить» руны и материал для оружия, доспеха или щита. */
  let customizingId = $state<string | null>(null);
  const customizingItem = $derived(
    customizingId && view ? (view.equipment.items.find((item) => item.itemId === customizingId && item.customize) ?? null) : null,
  );

  async function saveCustomize(itemId: string, customize: ItemCustomizeInput): Promise<string | null> {
    const ok = await run({ type: 'customizeItem', itemId, customize });
    return ok ? null : (error || 'Не удалось сохранить настройки');
  }

  async function refresh(): Promise<void> {
    try {
      const next = await api.view();
      view = next;
      nameDraft = next.name;
      coinsDraft = { ...(next.equipment.coins ?? { pp: 0, gp: 0, sp: 0, cp: 0 }) };
    } catch (problem) {
      error = (problem as Error).message;
    }
  }

  const nextFrame = (): Promise<void> =>
    new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => setTimeout(resolve, 0)) : setTimeout(resolve, 0)));

  $effect(() => {
    const s = stamp;
    const a = api;
    if (!appliedInitial && initialView && lastApi === undefined) {
      appliedInitial = true;
      lastStamp = s;
      lastApi = a;
      view = initialView;
      nameDraft = initialView.name;
      coinsDraft = { ...(initialView.equipment.coins ?? { pp: 0, gp: 0, sp: 0, cp: 0 }) };
      return;
    }
    if (s === lastStamp && a === lastApi) return;
    lastStamp = s;
    lastApi = a;
    void refresh();
  });

  $effect(() => {
    void question;
    choiceSearch = '';
  });

  // «Назад» телефона закрывает только верхнее окно: окно выбора и вопрос правил — в общей стопке.
  const pickerOpen = $derived(picker !== null);
  const questionOpen = $derived(question !== null);
  $effect(() => {
    if (!pickerOpen) return;
    return backStack.push(() => closePicker());
  });
  $effect(() => {
    if (!questionOpen) return;
    return backStack.push(() => onanswer?.(null));
  });

  async function run(command: BuildCommand): Promise<boolean> {
    if (busy) return false;
    busy = true;
    error = '';
    try {
      const result = await api.command(command);
      if (!result.ok) error = result.error ?? 'Не получилось';
      await refresh();
      return result.ok;
    } catch (problem) {
      error = (problem as Error).message;
      return false;
    } finally {
      busy = false;
    }
  }

  /**
   * Галочка: браузер ставит её сразу, а движок может отказать («свободных навыков больше нет») или
   * экран занят. После ответа галочка всегда показывает то, что на самом деле записано.
   */
  async function toggle(input: HTMLInputElement, command: BuildCommand, actual: () => boolean): Promise<void> {
    await run(command);
    input.checked = actual();
  }

  const attributeLabel = (slug: string): string => view?.attributes.list.find((item) => item.slug === slug)?.label ?? slug;
  /** Подписи кружков, как в Pathbuilder: СИЛ ЛВК ТЕЛ ИНТ МДР ХАР. */
  const SHORT: Record<string, string> = { str: 'СИЛ', dex: 'ЛВК', con: 'ТЕЛ', int: 'ИНТ', wis: 'МДР', cha: 'ХАР' };
  const ORDER = ['str', 'dex', 'con', 'int', 'wis', 'cha'];

  /** Строки экрана атрибутов: у каждого повышения своя строка с шестью кружками. */
  interface BoostRow {
    key: string;
    group: string;
    slot: string | null;
    label: string;
    flaw: boolean;
    /** Какие кружки живые. */
    allowed: string[];
    /** Какие отмечены. */
    on: string[];
    /** Отмечено заранее — не снимается. */
    fixed: boolean;
    /** Отмеченные в соседних строках того же источника: дважды не повышаются. */
    taken: string[];
  }

  function boostRows(group: BoostGroupView): BoostRow[] {
    if (group.kind === 'free') {
      const word = group.allowed === 1 ? 'одно' : group.allowed === 2 ? 'два' : group.allowed === 3 ? 'три' : group.allowed === 4 ? 'четыре' : String(group.allowed);
      return [{ key: group.id, group: group.id, slot: null, label: `Любые ${word}`, flaw: false, allowed: ORDER, on: group.selected, fixed: false, taken: [] }];
    }
    // Сначала заданное, потом «одно из двух», потом «любое» — как в Pathbuilder.
    const slots = [...group.slots].sort((a, b) => Number(!a.locked) - Number(!b.locked) || a.options.length - b.options.length);
    const rows: BoostRow[] = [];
    // Заданное заранее — одной строкой «Задано», как «Preset» в Pathbuilder.
    const preset = group.id !== 'class' && !group.flaw ? slots.filter((slot) => slot.locked) : [];
    if (preset.length) rows.push({ key: `${group.id}:preset`, group: group.id, slot: null, label: 'Задано', flaw: false, allowed: [], on: preset.map((slot) => slot.selected!).filter(Boolean), fixed: true, taken: [] });
    return rows.concat(slots.filter((slot) => !preset.includes(slot)).map((slot) => {
      const label = group.flaw ? 'Изъян' : group.id === 'class' ? (slot.locked ? 'Ключевой' : 'Ключевой: одно') : slot.locked ? 'Задано' : slot.options.length >= 6 ? 'Любое' : slot.options.length === 2 ? 'Одно из двух' : 'Выбери одно';
      const taken = group.id === 'class' ? [] : group.slots.filter((other) => other.key !== slot.key && other.selected).map((other) => other.selected!);
      return { key: `${group.id}:${slot.key}`, group: group.id, slot: group.id === 'class' ? null : slot.key, label, flaw: group.flaw, allowed: slot.options, on: slot.selected ? [slot.selected] : [], fixed: slot.locked, taken };
    }));
  }

  /** Блоки по источникам: родословная (с изъяном), предыстория, класс, повышения уровней. */
  const boostBlocks = $derived.by(() => {
    if (!view) return [];
    const blocks: { id: string; title: string; remaining: number; rows: BoostRow[] }[] = [];
    for (const group of view.attributes.groups) {
      if (group.id === 'ancestry-flaws') {
        const ancestry = blocks.find((block) => block.id === 'ancestry');
        if (ancestry) {
          ancestry.rows.push(...boostRows(group));
          continue;
        }
      }
      const title = group.id === 'ancestry' ? 'Родословная' : group.id === 'background' ? 'Предыстория' : group.id === 'class' ? 'Класс' : group.level === 1 ? '1 уровень' : `${group.level} уровень`;
      const name = group.label.includes(': ') ? group.label.split(': ').slice(1).join(': ').replace(/ — два любых$/, '') : '';
      blocks.push({ id: group.id, title: name && !group.id.startsWith('level') ? `${title}: ${name}` : title, remaining: group.flaw ? 0 : group.remaining, rows: boostRows(group) });
    }
    return blocks;
  });
  const skillLabel = (key: string): string => view?.skills.list.find((item) => item.key === key)?.label ?? key;
  const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);
  const todoCount = (kinds: string[]): number => view?.todo.filter((item) => kinds.includes(item.kind)).length ?? 0;

  // --- Окно выбора ---

  async function openPicker(
    title: string,
    mode: Picker['mode'],
    request: BuildOptionsRequest | null,
    pick: Picker['pick'],
    kind = '',
    extra: { showAllTradition?: boolean; allTradition?: boolean } = {},
  ): Promise<void> {
    const token = ++pickerToken;
    allTraditionFlag = Boolean(extra.allTradition);
    picker = { title, mode, kind, request, token, options: [], loading: request !== null, showAllTradition: extra.showAllTradition, allTradition: allTraditionFlag, pick };
    if (!request) return;
    try {
      await nextFrame();
      const options = await api.options(request);
      if (picker && picker.token === token) picker = { ...picker, options, loading: false };
    } catch (problem) {
      error = (problem as Error).message;
      picker = null;
    }
  }

  async function toggleAllTradition(value: boolean): Promise<void> {
    if (!picker?.request || picker.request.what !== 'spell') return;
    allTraditionFlag = value;
    const token = ++pickerToken;
    const nextRequest = { ...$state.snapshot(picker.request), allTradition: value } as BuildOptionsRequest;
    picker = { ...picker, token, request: nextRequest, allTradition: value, loading: true };
    try {
      await nextFrame();
      const options = await api.options(nextRequest);
      if (picker && picker.token === token) picker = { ...picker, options, loading: false };
    } catch (problem) {
      error = (problem as Error).message;
      picker = null;
    }
  }

  function closePicker(skipFallback = false): void {
    // Закрыли выбор заклинания для свитка — предмет всё равно добавляется без привязанного заклинания, затем возвращается окно снаряжения.
    if (stashed && picker?.kind === 'scroll-spell') {
      const back = stashed;
      stashed = null;
      if (!skipFallback && back.fallbackBuy) {
        void run({ type: 'buy', uuid: back.fallbackBuy.uuid, free: back.fallbackBuy.free });
      }
      picker = { ...back.picker, snapshot: back.snapshot };
      return;
    }
    stashed = null;
    picker = null;
  }

  function pickBasic(what: BasicKind): void {
    const entry = BASICS.find((item) => item.what === what)!;
    void openPicker(
      entry.pick,
      'basic',
      { what },
      async (option) => {
        closePicker();
        await run({ type: 'pick', what, uuid: option.uuid });
      },
      what,
    );
  }

  function pickFeat(slot: FeatSlotBuildView, groupLabel: string): void {
    if (!slot.slotId) return;
    const slotId = slot.slotId;
    void openPicker(
      `${groupLabel}${slot.level ? ` · ${slot.level} уровень` : ''}`,
      'feat',
      { what: 'feat', groupId: slot.groupId, slotId },
      async (option) => {
        closePicker();
        await run({ type: 'feat', groupId: slot.groupId, slotId, uuid: option.uuid });
      },
      slot.groupId,
    );
  }

  function pickBonusFeat(): void {
    void openPicker(
      'Черта вне ячеек — выдал Ведущий',
      'bonus',
      { what: 'bonus-feat' },
      async (option) => {
        closePicker();
        await run({ type: 'bonusFeat', uuid: option.uuid });
      },
      'bonus',
    );
  }

  function pickAnimalCompanion(): void {
    void openPicker('Зверь-компаньон: вид', 'basic', { what: 'companion-animal' }, async (option) => {
      closePicker();
      await run({ type: 'addCompanion', kind: 'animal', name: option.name, subtypeUuid: option.uuid });
    });
  }

  function pickEidolon(): void {
    void openPicker('Эйдолон: вид', 'basic', { what: 'companion-eidolon' }, async (option) => {
      closePicker();
      await run({ type: 'addCompanion', kind: 'eidolon', name: option.name, subtypeUuid: option.uuid });
    });
  }

  function pickSpecificFamiliar(): void {
    void openPicker('Особый фамильяр', 'basic', { what: 'specific-familiar' }, async (option) => {
      closePicker();
      await run({ type: 'addCompanion', kind: 'familiar', name: option.name, specificUuid: option.uuid });
    });
  }

  function pickCompanionAbility(companionId: string, kind: 'animal' | 'construct' | 'eidolon' | 'familiar'): void {
    const what = kind === 'familiar' ? 'familiar-ability' : 'companion-feat';
    void openPicker(kind === 'familiar' ? 'Способность фамильяра' : 'Черта / улучшение спутника', 'basic', { what }, async (option) => {
      closePicker();
      await run({ type: 'companionAbility', companionId, uuid: option.uuid, enabled: true });
    });
  }

  /** Заклинание в запись: подготовить в ячейку (slot) или выучить (репертуар, книга, фокус, врождённые). */
  function pickSpell(entry: SpellEntryBuildView, rank: number, slot: number | null): void {
    const title = `${entry.name}: ${rank === 0 ? 'чары' : entry.category === 'focus' || entry.category === 'innate' ? 'заклинание' : `${rank} ранг`}${slot !== null ? ` · ячейка ${slot + 1}` : ''}`;
    const hasBook = entry.category === 'prepared' && Boolean(entry.book) && slot !== null;
    void openPicker(
      title,
      'spell',
      { what: 'spell', entryId: entry.id, rank, slot },
      async (option) => {
        const useTrad = allTraditionFlag;
        closePicker();
        if (entry.category === 'prepared' && slot !== null) await run({ type: 'prepareSpell', entryId: entry.id, rank, slot, uuid: option.uuid, ...(useTrad ? { fromTradition: true } : {}) });
        else await run({ type: 'learnSpell', entryId: entry.id, uuid: option.uuid, rank: entry.category === 'spontaneous' ? rank : null });
      },
      'spell',
      hasBook ? { showAllTradition: true, allTradition: false } : {},
    );
  }

  /** Книга заклинаний: записать по правилам, из программы школы или «Выучить» сверх счёта. */
  function pickBook(entry: SpellEntryBuildView, rank: number, mode: 'write' | 'curriculum' | 'extra'): void {
    const label = entry.book?.label ?? 'Книга заклинаний';
    const title = mode === 'extra' ? `${label}: выучить сверх счёта (найдено, куплено)` : mode === 'curriculum' ? `${label}: из учебной программы` : `${label}: ${rank === 0 ? 'чары' : `до ${rank} ранга`}`;
    void openPicker(title, 'spell', { what: 'spell', entryId: entry.id, rank, book: mode }, async (option) => {
      closePicker();
      await run({ type: 'learnSpell', entryId: entry.id, uuid: option.uuid, extra: mode === 'extra' });
    });
  }

  /** Записанное в книге по рангам: чары первыми. */
  function bookRanks(spells: NonNullable<SpellEntryBuildView['book']>['spells']): [number, NonNullable<SpellEntryBuildView['book']>['spells']][] {
    const byRank = new Map<number, NonNullable<SpellEntryBuildView['book']>['spells']>();
    for (const spell of spells) {
      const rank = spell.cantrip ? 0 : spell.baseRank;
      byRank.set(rank, [...(byRank.get(rank) ?? []), spell]);
    }
    return [...byRank].sort((a, b) => a[0] - b[0]);
  }

  function pickRitual(): void {
    void openPicker(
      'Ритуал',
      'spell',
      { what: 'ritual' },
      async (option) => {
        closePicker();
        await run({ type: 'learnRitual', uuid: option.uuid });
      },
      'ritual',
    );
  }

  const castRank = $derived(Math.max(1, Math.ceil((view?.level ?? 1) / 2)));

  /** Окно «Купить снаряжение» (пакет 4): всё снаряжение сразу, вкладки Оружие / Броня / Снаряжение. */
  function pickEquipment(): void {
    const buy = async (option: BuildOption, free?: boolean): Promise<void> => {
      const spellSlot = option.summary['spellSlot'];
      if (typeof spellSlot === 'number' && Number.isFinite(spellSlot)) {
        // «Свиток 2 ранга», «Палочка (1 ранг)», «Колода чар»: открывается выбор заклинания; отмена оставит чистый предмет.
        if (picker) stashed = { picker, snapshot: picker.snapshot ?? { search: '', tabSel: {} }, fallbackBuy: { uuid: option.uuid, free: free === true } };
        void openPicker(
          `${option.name}: какое заклинание`,
          'spell',
          { what: 'scroll-spell', rank: spellSlot },
          async (spell) => {
            if (stashed) stashed.fallbackBuy = undefined;
            closePicker(true);
            await run({ type: 'buy', uuid: option.uuid, free: free === true, spellUuid: spell.uuid });
          },
          'scroll-spell',
        );
        return;
      }
      // Окно остаётся открытым: покупают обычно несколько вещей подряд; «по карману» окно считает само.
      await run({ type: 'buy', uuid: option.uuid, free: free === true });
    };
    void openPicker('Купить снаряжение', 'equipment', { what: 'equipment' }, buy, 'equipment');
  }

  // --- Поиск по описанию для окна выбора ---

  const searchBodyForPicker = (text: string): Promise<BuildOption[]> => {
    if (!picker?.request) return Promise.resolve([]);
    const req = { ...$state.snapshot(picker.request), search: text } as BuildOptionsRequest;
    return api.options(req);
  };

  // --- Мелкие действия ---

  async function rename(): Promise<void> {
    if (!view || nameDraft.trim() === view.name || !nameDraft.trim()) {
      if (view) nameDraft = view.name;
      return;
    }
    await run({ type: 'rename', name: nameDraft });
  }

  let renaming = $state<string | null>(null);
  let renameDraft = $state('');
  async function renameLore(key: string): Promise<void> {
    if (!renameDraft.trim()) return;
    if (await run({ type: 'renameLore', key, name: renameDraft })) renaming = null;
  }

  async function addLore(): Promise<void> {
    if (!loreDraft.trim()) return;
    if (await run({ type: 'trainLore', name: loreDraft })) loreDraft = '';
  }

  async function addLanguage(): Promise<void> {
    if (!languageDraft) return;
    if (await run({ type: 'language', slug: languageDraft, value: true })) languageDraft = '';
  }

  const COIN_FIELDS: { key: 'pp' | 'gp' | 'sp' | 'cp'; short: string; title: string }[] = [
    { key: 'pp', short: 'пм', title: 'Платиновые монеты' },
    { key: 'gp', short: 'зм', title: 'Золотые монеты' },
    { key: 'sp', short: 'см', title: 'Серебряные монеты' },
    { key: 'cp', short: 'мм', title: 'Медные монеты' },
  ];

  async function setCoins(): Promise<void> {
    const coins = { pp: 0, gp: 0, sp: 0, cp: 0 };
    for (const key of ['pp', 'gp', 'sp', 'cp'] as const) {
      const value = Number(coinsDraft[key]);
      if (!Number.isInteger(value) || value < 0) {
        error = 'Монеты — целые числа: сколько платиновых, золотых, серебряных и медных';
        return;
      }
      coins[key] = value;
    }
    await run({ type: 'setCoins', coins });
  }

  async function addWeapon(): Promise<void> {
    const ok = await run({ type: 'customWeapon', weapon: $state.snapshot(weapon) as CustomWeapon });
    if (ok) {
      weaponOpen = false;
      weapon = { name: '', die: 'd6', damageType: 'piercing', category: 'simple', group: null, range: null, traits: [] };
    }
  }

  async function addCustomEquip(): Promise<void> {
    const ok = await run({ type: 'customEquipment', item: $state.snapshot(customEquip) as CustomEquipment });
    if (ok) {
      equipOpen = false;
      customEquip = { name: '', bulk: '', price: '', description: '' };
    }
  }

  function toggleTrait(slug: string): void {
    const traits = weapon.traits ?? [];
    weapon.traits = traits.includes(slug) ? traits.filter((item) => item !== slug) : [...traits, slug];
  }

  /** «Что осталось выбрать»: ведёт к месту выбора. */
  function go(item: TodoView): void {
    showTodo = false;
    const found = SECTIONS.find((entry) => entry.kinds.includes(item.kind));
    if (found) section = found.id;
    if (item.kind === 'basic' && item.target.what) pickBasic(item.target.what as BasicKind);
    if (item.kind === 'choice' && item.target.itemId) {
      void run({ type: 'pickChoice', itemId: item.target.itemId, ...(item.target.ruleIndex !== undefined ? { ruleIndex: item.target.ruleIndex } : {}) });
    }
    if (item.kind === 'feat' && view) {
      const group = view.feats.find((entry) => entry.id === item.target.groupId);
      const slot = group?.slots.find((entry) => entry.slotId === item.target.slotId);
      if (group && slot) pickFeat(slot, group.label);
    }
    if (item.kind === 'spell' && view) {
      const entry = view.spells.entries.find((candidate) => candidate.id === item.target.groupId);
      if (entry?.book && item.target.level === -1) {
        pickBook(entry, entry.book.buckets.some((bucket) => bucket.id === 'cantrips' && bucket.used < bucket.total) ? 0 : entry.book.maxRank, 'write');
        return;
      }
      const rank = entry?.ranks.find((candidate) => candidate.rank === item.target.level);
      if (entry && rank) pickSpell(entry, rank.rank, rank.prepared ? (rank.prepared.find((slot) => !slot.spell)?.index ?? null) : null);
    }
  }

  const choiceList = $derived.by(() => {
    if (!question) return [];
    const needle = choiceSearch.trim().toLowerCase().replace(/ё/g, 'е');
    // По алфавиту: номер варианта остаётся прежним — ответ уходит по нему.
    return question.choices
      .map((choice, index) => ({ ...choice, index }))
      .filter((choice) => !needle || choice.label.toLowerCase().replace(/ё/g, 'е').includes(needle))
      .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  });
</script>

<div class="builder" class:embedded>
  {#if !view}
    <div class="empty">{error || 'Конструктор открывается…'}</div>
  {:else}
    {#if embedded}
      <div class="k1-bar">
        <input class="name k1-name" type="text" maxlength="60" aria-label="Имя персонажа" bind:value={nameDraft} onblur={() => void rename()} onkeydown={(event) => event.key === 'Enter' && event.currentTarget.blur()} />
        <div class="level compact" title="Уровень персонажа: новые особенности и ячейки появляются сами">
          <span class="dim small">Ур.</span>
          <button class="step" aria-label="Уровень ниже" disabled={busy || view.level <= 1} onclick={() => void run({ type: 'level', value: view!.level - 1 })}>−</button>
          <b class="tabular">{view.level}</b>
          <button class="step" aria-label="Уровень выше" disabled={busy || view.level >= 20} onclick={() => void run({ type: 'level', value: view!.level + 1 })}>+</button>
        </div>
      </div>
    {:else}
      <header class="head">
        <input class="name" type="text" maxlength="60" aria-label="Имя персонажа" bind:value={nameDraft} onblur={() => void rename()} onkeydown={(event) => event.key === 'Enter' && event.currentTarget.blur()} />
        <div class="level" title="Уровень персонажа: новые особенности и ячейки появляются сами">
          <button class="step" aria-label="Уровень ниже" disabled={busy || view.level <= 1} onclick={() => void run({ type: 'level', value: view!.level - 1 })}>−</button>
          <span class="tabular">Уровень <b>{view.level}</b></span>
          <button class="step" aria-label="Уровень выше" disabled={busy || view.level >= 20} onclick={() => void run({ type: 'level', value: view!.level + 1 })}>+</button>
        </div>
        <span class="hp tabular" title="Очки здоровья">ОЗ {view.hp}</span>
        {#if onclose}<button class="small primary close" onclick={onclose}>Готово → Лист</button>{/if}
      </header>
    {/if}

    <div class="options">
      <button class="todo-toggle" class:done={view.todo.length === 0} onclick={() => (showTodo = !showTodo)}>
        <span class="status-dot" class:done={view.todo.length === 0}></span>
        {view.todo.length === 0 ? 'Всё выбрано' : `Осталось выбрать: ${view.todo.length}`}
        {#if view.todo.length > 0}<span class="caret">{showTodo ? '▴' : '▾'}</span>{/if}
      </button>
      {#if onstrict || ownFreeArchetype || view.freeArchetype}
        <div class="mode-wrap">
          <button type="button" class="mode-btn" class:open={modeMenuOpen} aria-expanded={modeMenuOpen} onclick={() => (modeMenuOpen = !modeMenuOpen)}>
            ⚙ Режим{#if !view.strict || view.freeArchetype} · {[!view.strict ? 'свободный' : '', view.freeArchetype ? 'архетип' : ''].filter(Boolean).join(', ')}{/if}
          </button>
          {#if modeMenuOpen}
            <div class="mode-pop">
              {#if onstrict}
                <label title="Строгий конструктор: недоступное взять нельзя. Выключишь — можно всё, а в листе будет видно, какие предпосылки нарушены">
                  <input type="checkbox" checked={view.strict} onchange={(event) => onstrict?.(event.currentTarget.checked)} />
                  <span>Строгий режим</span>
                </label>
              {/if}
              {#if ownFreeArchetype}
                <label title="Вариантное правило: дополнительные черты архетипа на чётных уровнях">
                  <input type="checkbox" checked={view.freeArchetype} disabled={busy} onchange={(event) => void toggle(event.currentTarget, { type: 'freeArchetype', value: event.currentTarget.checked }, () => view?.freeArchetype === true)} />
                  <span>Свободный архетип</span>
                </label>
              {:else if view.freeArchetype}
                <span class="dim small">Свободный архетип включён в кампании</span>
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>

    {#if showTodo && view.todo.length}
      <div class="todo">
        {#each view.todo as item, index (index)}
          <button class="todo-item" onclick={() => go(item)}><span class="dim tabular">{item.level} ур.</span> {item.label}</button>
        {/each}
      </div>
    {/if}

    {#if error}<div class="error" role="alert">{error} <button class="plain" onclick={() => (error = '')}>скрыть</button></div>{/if}
    {#if view.problems.length}
      <details class="problems">
        <summary>Нарушения правил: {view.problems.length}</summary>
        {#each view.problems as problem (problem)}<p>{problem}</p>{/each}
      </details>
    {/if}

    <div class="tabs" role="tablist" bind:this={tabsNav}>
      {#each SECTIONS as entry (entry.id)}
        {@const count = todoCount(entry.kinds)}
        <button role="tab" class="tab" class:active={section === entry.id} aria-selected={section === entry.id} onclick={() => (section = entry.id)}>
          {entry.label}{#if count}<span class="count tabular"> · {count}</span>{/if}
        </button>
      {/each}
    </div>

    <div class="body" class:busy use:swipeTabs={{ onprev: () => stepSection(-1), onnext: () => stepSection(1) }}>
      {#if section === 'basics'}
        {#if view.importReport.length}
          <details class="problems" open>
            <summary>Отчёт импорта из Pathbuilder: {view.importReport.length}</summary>
            {#each view.importReport as item, index (index)}<p><b>{item.name}</b>: {item.note}</p>{/each}
          </details>
        {/if}
        {#each BASICS as entry (entry.what)}
          {@const pick = view.basics[entry.what]}
          {#if entry.what !== 'heritage' || view.basics.ancestry}
            <div class="line basic-line">
              <span class="line-label">{entry.label}</span>
              {#if pick}
                <button class="link" onclick={() => (pick.uuid ? oncard?.(pick.uuid, pick.name) : onitem?.(pick.itemId, pick.name))}>
                  <ItemIcon img={pick.img} kind={entry.what} size={26} /><span>{pick.name}</span>
                </button>
              {:else}
                <span class="dim grow">{entry.what === 'deity' ? 'не выбрано (не обязательно)' : 'не выбрано'}</span>
              {/if}
              <button class="small" class:primary={!pick && entry.what !== 'deity'} disabled={busy} onclick={() => pickBasic(entry.what)}>{pick ? 'Сменить' : 'Выбрать'}</button>
              {#if pick}<button class="small plain x-clear" disabled={busy} aria-label="Убрать: {entry.label.toLowerCase()}" title={CLEAR_HINT[entry.what]} onclick={() => void run({ type: 'unpick', what: entry.what })}>×</button>{/if}
            </div>
          {/if}
        {/each}

        {#if (view.availableClassArchetypes?.length ?? 0) > 0 || view.classArchetype}
          <div class="line basic-line">
            <span class="line-label">Классовый архетип</span>
            <select
              class="grow small"
              aria-label="Классовый архетип 1-го уровня"
              disabled={busy}
              value={view.classArchetype?.uuid ?? ''}
              onchange={(e) => void run({ type: 'classArchetype', uuid: e.currentTarget.value || null })}
            >
              <option value="">— без классового архетипа —</option>
              {#each view.availableClassArchetypes ?? [] as arch (arch.uuid)}
                <option value={arch.uuid} title={arch.note}>{arch.name}</option>
              {/each}
            </select>
            {#if view.classArchetype}
              <button class="small plain x-clear" disabled={busy} aria-label="Убрать классовый архетип" onclick={() => void run({ type: 'classArchetype', uuid: null })}>×</button>
            {/if}
          </div>
        {/if}

        {#if view.choices.length}
          <h4>Выборы</h4>
          {#each view.choices as row (row.itemId)}
            <div class="choice-card" class:missing={row.hasMissing}>
              <button class="link choice-head" onclick={() => onitem?.(row.itemId, row.name)}>
                <ItemIcon img={row.img} kind={row.kind === 'background' || row.kind === 'heritage' || row.kind === 'ancestry' ? row.kind : 'feat'} size={24} />
                <span>{row.name} <span class="dim small">· {row.kindLabel}</span></span>
              </button>
              <div class="choice-entries">
                {#each row.choices as entry (`${entry.itemId}:${entry.ruleIndex}`)}
                  <div class="choice-entry" class:unfilled={entry.mandatory && !entry.selected}>
                    <div class="choice-entry-text">
                      {#if entry.prompt}<span class="dim small">{entry.prompt}:</span>{' '}{/if}
                      {#if entry.selected}
                        <b>{entry.value}</b>
                      {:else}
                        <span class="choice-missing">{entry.mandatory ? 'Не выбрано (обязательно)' : 'Не выбрано'}</span>
                      {/if}
                    </div>
                    <div class="choice-entry-actions">
                      {#if entry.selected}
                        <button class="small" disabled={busy} title="Выбрать другой вариант (при «Отмене» прежний сохранится)" onclick={() => void run({ type: 'pickChoice', itemId: entry.itemId, ruleIndex: entry.ruleIndex })}>Изменить</button>
                        <button class="small plain" disabled={busy} title="Очистить выбор, оставив особенность в списке" onclick={() => void run({ type: 'clearChoice', itemId: entry.itemId, ruleIndex: entry.ruleIndex })}>Сбросить</button>
                      {:else}
                        <button class="small primary" disabled={busy} onclick={() => void run({ type: 'pickChoice', itemId: entry.itemId, ruleIndex: entry.ruleIndex })}>Выбрать</button>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>
            </div>
          {/each}
        {/if}

        {#if view.features.length}
          <details class="features">
            <summary>Особенности родословной и класса: {view.features.length}</summary>
            {#each view.features as feature (feature.itemId)}
              <button class="feature" onclick={() => onitem?.(feature.itemId, feature.name)}>
                <span class="dim">{feature.level ?? ''}</span> {feature.name}{#if feature.grants.length}<span class="dim"> → {feature.grants.join(', ')}</span>{/if}
              </button>
            {/each}
          </details>
        {/if}
      {:else if section === 'attributes'}
        {#if view.attributes.manual}
          <p class="dim">Атрибуты у этого персонажа введены вручную (так бывает после импорта) — повышения не считаются.</p>
        {:else}
          <!-- Один компактный экран, как в Pathbuilder: строка на каждое повышение, шесть кружков. -->
          {#each boostBlocks as block (block.id)}
            <div class="boost-block">
              <div class="boost-title">
                <span>{block.title}</span>
                {#if block.remaining > 0}<span class="left">осталось {block.remaining}</span>{:else}<span class="ok">✓</span>{/if}
              </div>
              {#each block.rows as row (row.key)}
                <div class="boost-row" class:flaw={row.flaw}>
                  <span class="boost-label">{row.label}</span>
                  {#each ORDER as slug (slug)}
                    {@const on = row.on.includes(slug)}
                    {@const live = row.allowed.includes(slug) && !row.fixed && !(row.taken.includes(slug) && !on) && !(row.flaw && !on)}
                    <button
                      class="pip-cell"
                      class:on
                      class:live
                      disabled={busy || !live}
                      aria-pressed={on}
                      aria-label="{block.title}, {row.label}: {attributeLabel(slug)}"
                      title={row.fixed ? 'Задано заранее' : row.taken.includes(slug) && !on ? 'Уже повышен в соседней строке' : ''}
                      onclick={() => void run({ type: 'boost', group: row.group, attribute: slug, slot: row.slot })}
                    >
                      <span class="pip-name">{SHORT[slug]}</span>
                      <span class="pip">{#if on}{row.flaw ? '−' : '✓'}{/if}</span>
                    </button>
                  {/each}
                </div>
              {/each}
            </div>
          {:else}
            <p class="dim">Сначала выбери родословную, предысторию и класс — от них зависят повышения.</p>
          {/each}
        {/if}
        <div class="boost-total">
          {#each ORDER as slug (slug)}
            {@const attribute = view.attributes.list.find((item) => item.slug === slug)}
            <div class="total-cell" class:key={keyAttribute === slug} title={keyAttribute === slug ? `${attributeLabel(slug)} — ключевой атрибут` : attributeLabel(slug)}>
              <span class="total-name">{SHORT[slug]}</span>
              <b class="tabular">{signed(attribute?.mod ?? 0)}{#if attribute?.partial}<span class="partial-up" title="Половинчатое повышение">↑</span>{/if}</b>
            </div>
          {/each}
        </div>
        {#if view.basics.ancestry && !view.attributes.manual}
          <label class="check alt">
            <input type="checkbox" checked={view.attributes.alternateAncestryBoosts} disabled={busy} onchange={(event) => void toggle(event.currentTarget, { type: 'alternateBoosts', value: event.currentTarget.checked }, () => view?.attributes.alternateAncestryBoosts === true)} />
            два любых вместо повышений родословной
          </label>
        {/if}
      {:else if section === 'skills'}
        <div class="group-head">
          <span>Навыки 1 уровня по выбору</span>
          {#if view.skills.trained.remaining > 0}<span class="left">осталось {view.skills.trained.remaining}</span>{:else}<span class="ok">✓</span>{/if}
        </div>
        <div class="skills">
          {#each view.skills.list as skill (skill.key)}
            {#if renaming === skill.key}
              <!-- Переименовать знание : заготовку «Дополнительных знаний» и любое другое. -->
              <div class="skill trained rename">
                <input class="grow" type="text" maxlength="60" bind:value={renameDraft} aria-label="Новое название знания" onkeydown={(event) => { if (event.key === 'Enter') void renameLore(skill.key); if (event.key === 'Escape') renaming = null; }} />
                <button class="small" disabled={busy || !renameDraft.trim()} onclick={() => void renameLore(skill.key)}>✓</button>
                <button class="small" onclick={() => (renaming = null)}>×</button>
              </div>
            {:else}
            <label class="skill" class:trained={skill.rank > 0}>
              <input type="checkbox" checked={skill.rank > 0} disabled={busy || skill.fixed || (skill.auto > 0 && !skill.picked) || (skill.rank > 0 && !skill.picked)} onchange={(event) => void toggle(event.currentTarget, { type: 'trainSkill', key: skill.key, value: event.currentTarget.checked }, () => (view?.skills.list.find((item) => item.key === skill.key)?.rank ?? 0) > 0)} />
              <span class="grow">{skill.label}</span>
              {#if skill.lore && !skill.fixed}<button class="pencil" title="Переименовать знание" aria-label="Переименовать {skill.label}" disabled={busy} onclick={(event) => { event.preventDefault(); renaming = skill.key; renameDraft = skill.label; }}>✎</button>{/if}
              <span class="dots" title={skill.rankLabel} aria-label={skill.rankLabel}>
                {#each [1, 2, 3, 4] as step (step)}<span class="rank-dot" class:on={step <= skill.rank} class:gold={skill.rank >= 2}></span>{/each}
              </span>
            </label>
            {/if}
          {/each}
        </div>
        <div class="line">
          <input class="grow" type="text" maxlength="60" placeholder="Своё знание: например, «Знание кузнечного дела»" bind:value={loreDraft} onkeydown={(event) => event.key === 'Enter' && void addLore()} />
          <button class="small" disabled={busy || !loreDraft.trim()} onclick={() => void addLore()}>Добавить знание</button>
        </div>

        {#if view.skills.increases.length}
          <h4>Повышения навыков</h4>
          {#each view.skills.increases as increase (increase.level)}
            <div class="line">
              <span class="line-label">{increase.level} уровень</span>
              {#if increase.adopted}
                <span class="dim grow">уже учтено в навыках персонажа</span>
              {:else}
                <select class="grow" class:need={!increase.key} value={increase.key ?? ''} disabled={busy} onchange={(event) => {
                    const select = event.currentTarget;
                    void run({ type: 'increaseSkill', level: increase.level, key: select.value || null }).then(() => {
                      select.value = view?.skills.increases.find((item) => item.level === increase.level)?.key ?? '';
                    });
                  }}>
                  <option value="">— не выбрано —</option>
                  {#each view.skills.list.filter((skill) => !skill.fixed && (skill.rank < 4 || skill.key === increase.key)) as skill (skill.key)}
                    <option value={skill.key}>{skill.label} ({skill.rankLabel.toLowerCase()})</option>
                  {/each}
                </select>
              {/if}
            </div>
          {/each}
        {:else}
          <p class="dim">Повышения навыков появятся с уровнем.</p>
        {/if}
      {:else if section === 'feats'}
        {#each view.feats as group (group.id)}
          <h4>{group.label}</h4>
          {#each group.slots as slot, index (slot.slotId ?? `${group.id}-${index}`)}
            <div class="line" class:invalid={slot.feat?.invalid}>
              {#if slot.label}<span class="line-label narrow">{slot.label}</span>{/if}
              {#if slot.feat}
                <button class="link" onclick={() => onitem?.(slot.feat!.itemId, slot.feat!.name)}>
                  <ItemIcon img={slot.feat.img} kind="feat" size={26} />
                  <span>{slot.feat.name}{#if slot.feat.grants.length}<span class="dim"> → {slot.feat.grants.join(', ')}</span>{/if}</span>
                </button>
              {:else}
                <span class="dim grow">свободно</span>
              {/if}
              {#if !slot.locked}
                {#if slot.slotId}
                  <button class="small" class:primary={!slot.feat} disabled={busy} onclick={() => pickFeat(slot, group.label)}>{slot.feat ? 'Сменить' : 'Выбрать'}</button>
                {/if}
                {#if slot.feat}<button class="small plain" disabled={busy} aria-label="Убрать черту" title="Убрать черту" onclick={() => void run({ type: 'removeFeat', itemId: slot.feat!.itemId })}>×</button>{/if}
              {/if}
            </div>
            {#if slot.feat?.invalid}
              <p class="bad small">Не выполнено: {slot.feat.prerequisites.filter((item) => item.status === 'unmet').map((item) => item.text).join('; ')}</p>
            {/if}
          {/each}
        {:else}
          <p class="dim">Ячейки черт появятся, когда выберешь родословную и класс.</p>
        {/each}
        <div class="line">
          <span class="grow dim small">Черта сверх ячеек — её выдал Ведущий; предпосылки не проверяются.</span>
          <button class="small" disabled={busy} onclick={pickBonusFeat}>＋ Черта вне ячеек</button>
        </div>
      {:else if section === 'spells'}
        {#if !view.spells.entries.length}
          <p class="dim">{view.spells.caster ? 'Запись колдовства появится сама, когда выбран класс.' : 'Этот класс не колдует. Врождённые заклинания и фокус дают родословная и черты — запись можно добавить ниже.'}</p>
        {/if}
        {#each view.spells.entries as entry (entry.id)}
          <div class="group">
            <div class="group-head">
              <span>{entry.name}</span>
              <span class="dim small">{entry.traditionLabel ?? 'обычай не выбран'} · {CATEGORY[entry.category] ?? entry.category}{#if entry.abilityLabel} · {entry.abilityLabel}{/if}{#if entry.fromArchetype} · архетип{/if}</span>
              {#if entry.traditionChoice || !entry.tradition}
                <select class="small" aria-label="Обычай магии" value={entry.tradition ?? ''} disabled={busy} onchange={(event) => void run({ type: 'spellTradition', entryId: entry.id, tradition: event.currentTarget.value })}>
                  {#if !entry.tradition}<option value="">обычай…</option>{/if}
                  {#each view.spells.traditions as tradition (tradition.slug)}<option value={tradition.slug}>{tradition.label}</option>{/each}
                </select>
              {/if}
              {#if !entry.fromClass && !entry.fromArchetype}<button class="small plain" disabled={busy} title="Убрать эту запись вместе с её заклинаниями" onclick={() => void run({ type: 'removeSpellEntry', entryId: entry.id })}>×</button>{/if}
            </div>
            {#if entry.manual && (entry.category === 'prepared' || entry.category === 'spontaneous')}
              <div class="line small wrap" style="margin: 4px 0 6px;">
                <span class="dim">Ячейки вручную:</span>
                {#each entry.ranks as r (r.rank)}
                  <span class="chip" style="display:inline-flex;align-items:center;gap:4px;">
                    {r.rank === 0 ? 'Чары' : `${r.rank}р`}
                    <button class="small plain" disabled={busy || r.slots <= 0} aria-label="Убавить ячейку" onclick={() => void run({ type: 'setEntrySlots', entryId: entry.id, rank: r.rank, max: Math.max(0, r.slots - 1) })}>−</button>
                    <b>{r.slots}</b>
                    <button class="small plain" disabled={busy || r.slots >= 10} aria-label="Добавить ячейку" onclick={() => void run({ type: 'setEntrySlots', entryId: entry.id, rank: r.rank, max: Math.min(10, r.slots + 1) })}>+</button>
                  </span>
                {/each}
                {#if Math.max(-1, ...entry.ranks.map((r) => r.rank)) < 10}
                  {@const nextRank = Math.max(0, ...entry.ranks.map((r) => r.rank)) + 1}
                  <button class="small" disabled={busy} onclick={() => void run({ type: 'setEntrySlots', entryId: entry.id, rank: nextRank, max: 1 })}>＋ {nextRank} ранг</button>
                {/if}
              </div>
            {/if}
            {#if entry.font}
              <p class="dim small">{entry.versatileFont ? 'Ячейки «Божественного источника» — «Исцеление» или «Нанесение ран» (Разносторонняя сила): число и ранг растут с уровнем.' : 'Ячейки «Божественного источника» сами готовятся заклинанием источника: их число растёт с уровнем.'}</p>
            {/if}
            {#if entry.category === 'prepared' && entry.book}
              {@const book = entry.book}
              {@const bookExpanded = Boolean(openBooks[entry.id])}
              <!-- Сначала книга — сворачиваемая; что записано и сколько ещё можно; готовят только из неё. -->
              <div class="book">
                <button type="button" class="book-toggle" aria-expanded={bookExpanded} onclick={() => (openBooks = { ...openBooks, [entry.id]: !bookExpanded })}>
                  <b>{book.label}</b>
                  <span class="dim small">записано {book.spells.length - book.extra}{book.extra ? ` + ${book.extra} сверх счёта` : ''}</span>
                  {#if book.remaining > 0}<span class="left">ещё {book.remaining}</span>{:else}<span class="ok">✓</span>{/if}
                  <span class="grow"></span>
                  <span class="book-arrow">{bookExpanded ? '▾' : '▸'}</span>
                </button>
                {#if bookExpanded}
                  <div class="line dim small book-buckets">
                    {#each book.buckets as bucket (bucket.id)}<span class:full={bucket.used >= bucket.total}>{bucket.label}: {bucket.used} из {bucket.total}</span>{/each}
                  </div>
                  <div class="line book-actions">
                    <button class="small" class:primary={book.buckets.some((bucket) => bucket.id === 'cantrips' && bucket.used < bucket.total)} disabled={busy} onclick={() => pickBook(entry, 0, 'write')}>＋ Чары</button>
                    <button class="small" class:primary={book.remaining > 0} disabled={busy} onclick={() => pickBook(entry, book.maxRank, 'write')}>＋ Заклинание</button>
                    {#if book.school}<button class="small" disabled={busy} title="Заклинания учебной программы школы: {book.school.name}" onclick={() => pickBook(entry, book.maxRank, 'curriculum')}>＋ Из программы</button>{/if}
                    <button class="small" disabled={busy} title="«Выучить заклинание»: найденное, купленное, от черты — сверх счёта класса" onclick={() => pickBook(entry, book.maxRank, 'extra')}>＋ Выучить сверх счёта</button>
                  </div>
                  {#each bookRanks(book.spells) as [bookRank, spells] (bookRank)}
                    <div class="line small book-line">
                      <span class="dim">{bookRank === 0 ? 'Чары' : `${bookRank} ранг`}:</span>
                      {#each spells as spell, index (spell.itemId)}{index ? ', ' : ''}<span class="book-spell"><button class="link inline" onclick={() => onitem?.(spell.itemId, spell.name)}>{spell.name}</button>{#if spell.curriculum}<span class="mini-tag">программа</span>{/if}{#if spell.studious}<span class="mini-tag">прилежное</span>{/if}{#if spell.extra}<span class="mini-tag extra">сверх счёта</span>{/if}<button class="small plain" disabled={busy} aria-label="Стереть из книги" title="Стереть из книги" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button></span>{/each}
                    </div>
                  {:else}
                    <p class="dim small">В книге пока пусто: запиши чары и заклинания, потом готовь их в ячейки.</p>
                  {/each}
                  {#if book.school}<p class="dim small">{book.school.name}: дополнительная ячейка каждого ранга (отмечена «школа») — только для заклинаний учебной программы.</p>{/if}
                {/if}
              </div>
            {/if}
            {#if entry.category === 'prepared'}
              {#each entry.ranks as rank (rank.rank)}
                <div class="rank-row">
                  <b>{rank.rank === 0 ? 'Чары' : `${rank.rank} ранг`}</b>
                  <span class="dim small">ячеек {rank.slots}</span>
                  {#if rank.remaining > 0 && !entry.font}<span class="left">пусто {rank.remaining}</span>{/if}
                </div>
                {#each rank.prepared ?? [] as slot (slot.index)}
                  <div class="line spell-line">
                    <span class="dim">{slot.index + 1}.</span>
                    {#if slot.curriculum}<span class="mini-tag" title="Ячейка школы: только заклинания учебной программы">школа</span>{/if}
                    {#if slot.spell}
                      <button class="link" onclick={() => onitem?.(slot.spell!.itemId, slot.spell!.name)}><span>{slot.spell.name}</span></button>
                      {#if rank.rank > 0 && slot.spell.baseRank < rank.rank}<span class="dim small">усилено с {slot.spell.baseRank}</span>{/if}
                                            {#if !entry.font}<button class="small plain" disabled={busy} aria-label="Освободить ячейку" onclick={() => void run({ type: 'prepareSpell', entryId: entry.id, rank: rank.rank, slot: slot.index, itemId: null })}>×</button>{/if}
                    {:else}
                      <span class="dim grow">пусто</span>
                    {/if}
                    {#if !entry.font || entry.versatileFont}<button class="small" class:primary={!slot.spell} disabled={busy} onclick={() => pickSpell(entry, rank.rank, slot.index)}>{slot.spell ? 'Сменить' : 'Подготовить'}</button>{/if}
                  </div>
                {/each}
                {@const loose = entry.book ? [] : rank.known.filter((spell) => !(rank.prepared ?? []).some((slot) => slot.spell?.itemId === spell.itemId))}
                {#if loose.length}
                  <div class="line dim small">
                    Записано, но не подготовлено: {#each loose as spell, index (spell.itemId)}{index ? ', ' : ''}<button class="link inline" onclick={() => onitem?.(spell.itemId, spell.name)}>{spell.name}</button> <button class="small plain" disabled={busy} aria-label="Убрать заклинание" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button>{/each}
                  </div>
                {/if}
              {/each}
            {:else if entry.category === 'spontaneous'}
              {#each entry.ranks as rank (rank.rank)}
                <div class="rank-row">
                  <b>{rank.rank === 0 ? 'Чары' : `${rank.rank} ранг`}</b>
                  <span class="dim small">{rank.rank === 0 ? '' : `ячеек ${rank.slots} · `}в репертуаре {rank.known.length}</span>
                  {#if rank.remaining > 0}<span class="left">ещё {rank.remaining}</span>{/if}
                                    <button class="small" class:primary={rank.remaining > 0} disabled={busy} onclick={() => pickSpell(entry, rank.rank, null)}>＋ Заклинание</button>
                </div>
                {#each rank.known as spell (spell.itemId)}
                  <div class="line spell-line">
                    <button class="link" onclick={() => onitem?.(spell.itemId, spell.name)}><span>{spell.name}</span></button>
                    {#if rank.rank > 0 && spell.baseRank < rank.rank}<span class="dim small">усилено с {spell.baseRank}</span>{/if}
                                        {#if rank.rank > 0}
                      <label class="dim small" title="Коронное заклинание: его можно сотворить на любом ранге, где есть ячейка">
                        <input type="checkbox" checked={spell.signature} disabled={busy} onchange={(event) => void toggle(event.currentTarget, { type: 'signatureSpell', itemId: spell.itemId, value: event.currentTarget.checked }, () => spell.signature)} /> коронное
                      </label>
                    {/if}
                    <button class="small plain" disabled={busy} aria-label="Убрать из репертуара" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button>
                  </div>
                {/each}
              {/each}
            {:else}
              {#each entry.spells as spell (spell.itemId)}
                <div class="line spell-line">
                  <button class="link" onclick={() => onitem?.(spell.itemId, spell.name)}><span>{spell.name}</span></button>
                  <span class="dim small">{spell.cantrip ? 'чары' : `${spell.baseRank} ранг`}</span>
                                    <button class="small plain" disabled={busy} aria-label="Убрать заклинание" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button>
                </div>
              {:else}
                <p class="dim small">Заклинаний пока нет.</p>
              {/each}
              <div class="line spell-line"><span class="grow"></span><button class="small" disabled={busy} onclick={() => pickSpell(entry, castRank, null)}>＋ Заклинание</button></div>
            {/if}
          </div>
        {/each}
        {#if view.spells.focus}<p class="dim">Очков фокуса: {view.spells.focus.max}.</p>{/if}
        {#if view.spells.orphans.length}
          <div class="group">
            <div class="group-head"><span>Заклинания без записи колдовства</span></div>
            {#each view.spells.orphans as spell (spell.itemId)}
              <div class="line spell-line">
                <button class="link" onclick={() => onitem?.(spell.itemId, spell.name)}><span>{spell.name}</span></button>
                                <button class="small plain" disabled={busy} aria-label="Убрать заклинание" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button>
              </div>
            {/each}
          </div>
        {/if}
        <h4>Ритуалы</h4>
        {#each view.spells.rituals as spell (spell.itemId)}
          <div class="line spell-line">
            <button class="link" onclick={() => onitem?.(spell.itemId, spell.name)}><span>{spell.name}</span></button>
            <span class="dim small">{spell.baseRank} ранг</span>
                        <button class="small plain" disabled={busy} aria-label="Убрать ритуал" onclick={() => void run({ type: 'forgetSpell', itemId: spell.itemId })}>×</button>
          </div>
        {:else}
          <p class="dim small">Ритуалов нет.</p>
        {/each}
        <div class="line spell-line"><span class="grow"></span><button class="small" disabled={busy} onclick={pickRitual}>＋ Ритуал</button></div>
        <h4>Своя запись колдовства</h4>
        <div class="line wrap">
          <select class="small" aria-label="Обычай магии" bind:value={entryTradition}>
            {#each view.spells.traditions as tradition (tradition.slug)}<option value={tradition.slug}>{tradition.label}</option>{/each}
          </select>
          <select class="small" aria-label="Атрибут колдовства" bind:value={entryAbility}>
            <option value="cha">Харизма</option>
            <option value="int">Интеллект</option>
            <option value="wis">Мудрость</option>
          </select>
          <button class="small" disabled={busy} title="Спонтанное колдовство от архетипа или Ведущего" onclick={() => void run({ type: 'addSpellEntry', kind: 'spontaneous', tradition: entryTradition, ability: entryAbility })}>＋ Спонтанное</button>
          <button class="small" disabled={busy} title="Подготовленное колдовство от архетипа или Ведущего" onclick={() => void run({ type: 'addSpellEntry', kind: 'prepared', tradition: entryTradition, ability: entryAbility })}>＋ Подготовленное</button>
          <button class="small" disabled={busy} title="Врождённые заклинания: дала родословная, наследие или черта" onclick={() => void run({ type: 'addSpellEntry', kind: 'innate', tradition: entryTradition, ability: entryAbility })}>＋ Врождённые</button>
          <button class="small" disabled={busy} title="Фокусные заклинания: обычно запись появляется сама вместе с особенностью" onclick={() => void run({ type: 'addSpellEntry', kind: 'focus', tradition: entryTradition, ability: entryAbility })}>＋ Фокус</button>
        </div>
      {:else if section === 'languages'}
        <div class="group-head">
          <span>Языки по выбору</span>
          {#if view.languages.remaining > 0}<span class="left">осталось {view.languages.remaining}</span>{:else}<span class="ok">✓</span>{/if}
        </div>
        <div class="chips">
          {#each view.languages.granted as language (language.slug)}<span class="chip fixed" title="Даёт родословная, класс или черта">{language.label}</span>{/each}
          {#each view.languages.selected as language (language.slug)}
            <span class="chip">{language.label}<button class="plain x" aria-label="Убрать язык {language.label}" disabled={busy} onclick={() => void run({ type: 'language', slug: language.slug, value: false })}>×</button></span>
          {/each}
        </div>
        <div class="line">
          <select class="grow" bind:value={languageDraft}>
            <option value="">— выбери язык —</option>
            {#each [['ancestry', 'Языки родословной'], ['common', 'Обычные'], ['uncommon', 'Необычные'], ['rare', 'Редкие']] as [groupId, groupLabel] (groupId)}
              {@const items = view.languages.options.filter((option) => option.group === groupId && !view!.languages.selected.some((item) => item.slug === option.slug))}
              {#if items.length}
                <optgroup label={groupLabel}>
                  {#each items as option (option.slug)}<option value={option.slug}>{option.label}</option>{/each}
                </optgroup>
              {/if}
            {/each}
          </select>
          <button class="small" disabled={busy || !languageDraft} onclick={() => void addLanguage()}>Добавить</button>
        </div>
      {:else if section === 'equipment'}
        <div class="line">
          <span class="line-label">Монеты</span>
          <span class="wallet grow">
            {#each COIN_FIELDS as coin (coin.key)}
              <label class="coin" title={coin.title}><input class="coins" type="number" min="0" step="1" inputmode="numeric" aria-label={coin.title} bind:value={coinsDraft[coin.key]} onchange={() => void setCoins()} onkeydown={(event) => event.key === 'Enter' && void setCoins()} />{coin.short}</label>
            {/each}
            <span class="dim small">всего {view.equipment.coinsText}</span>
          </span>
        </div>
        <div class="line">
          <button class="primary" disabled={busy} onclick={pickEquipment}>Купить снаряжение…</button>
          <button disabled={busy} onclick={() => (weaponOpen = !weaponOpen)}>＋ Своё оружие или атака</button>
          <button disabled={busy} onclick={() => (equipOpen = !equipOpen)}>＋ Своя вещь</button>
        </div>

        {#if equipOpen}
          <div class="weapon">
            <p class="dim small">Свой предмет «для памяти»: то, чего нет в библиотеке (амулет, письмо, инструмент).</p>
            <label>Название <input type="text" maxlength="60" bind:value={customEquip.name} placeholder="Мамин медальон" /></label>
            <label>Масса <input type="text" maxlength="20" bind:value={customEquip.bulk} placeholder="Л, 1 или —" /></label>
            <label>Цена <input type="text" maxlength="30" bind:value={customEquip.price} placeholder="5 зм, 2 см или пусто" /></label>
            <label>Описание <textarea rows="2" maxlength="500" bind:value={customEquip.description} placeholder="Зачем нужна вещь или что делает"></textarea></label>
            <div class="line">
              <button class="primary" disabled={busy || !customEquip.name.trim()} onclick={() => void addCustomEquip()}>Добавить</button>
              <button class="plain" onclick={() => (equipOpen = false)}>Отмена</button>
            </div>
          </div>
        {/if}

        {#if weaponOpen}
          <div class="weapon">
            <p class="dim small">Для того, чего нет в библиотеке: клюв, когти, самодельный посох. «Без оружия» — атака всегда готова и в руки не берётся.</p>
            <label>Название <input type="text" maxlength="50" bind:value={weapon.name} placeholder="Клюв" /></label>
            <label>
              Владение
              <select bind:value={weapon.category}>
                <option value="unarmed">без оружия (клюв, когти)</option>
                <option value="simple">простое</option>
                <option value="martial">воинское</option>
                <option value="advanced">особое</option>
              </select>
            </label>
            <label>
              Кость урона
              <select bind:value={weapon.die}>{#each ['d4', 'd6', 'd8', 'd10', 'd12'] as die (die)}<option value={die}>1{die}</option>{/each}</select>
            </label>
            <label>
              Тип урона
              <select bind:value={weapon.damageType}>{#each view.equipment.lists.damageTypes as type (type.slug)}<option value={type.slug}>{type.label}</option>{/each}</select>
            </label>
            <label>
              Группа
              <select value={weapon.group ?? ''} onchange={(event) => (weapon.group = event.currentTarget.value || null)}>
                <option value="">— нет —</option>
                {#each view.equipment.lists.weaponGroups as group (group.slug)}<option value={group.slug}>{group.label}</option>{/each}
              </select>
            </label>
            <label>Шаг дистанции, фт (пусто — ближний бой) <input type="number" min="0" step="5" placeholder="ближний бой" value={weapon.range ?? ''} onchange={(event) => (weapon.range = Number(event.currentTarget.value) || null)} /></label>
            <div class="trait-picker">
              <span class="dim small">Признаки</span>
              {#if weapon.traits?.length}
                <div class="chips">
                  {#each weapon.traits as slug (slug)}
                    <span class="chip">{view.equipment.lists.weaponTraits.find((trait) => trait.slug === slug)?.label ?? slug}<button class="plain x" aria-label="Убрать признак" onclick={() => toggleTrait(slug)}>×</button></span>
                  {/each}
                </div>
              {/if}
              <input type="search" placeholder="Найти признак: точное, быстрое, смертельное…" bind:value={traitSearch} />
              <div class="trait-list">
                {#each view.equipment.lists.weaponTraits.filter((trait) => !traitSearch.trim() || trait.label.toLowerCase().replace(/ё/g, 'е').includes(traitSearch.trim().toLowerCase().replace(/ё/g, 'е')) || trait.slug.includes(traitSearch.trim().toLowerCase())) as trait (trait.slug)}
                  <label class="trait-check"><input type="checkbox" checked={weapon.traits?.includes(trait.slug) ?? false} onchange={() => toggleTrait(trait.slug)} /> {trait.label}</label>
                {/each}
              </div>
            </div>
            <div class="line">
              <button class="primary" disabled={busy || !weapon.name.trim()} onclick={() => void addWeapon()}>Добавить</button>
              <button class="plain" onclick={() => (weaponOpen = false)}>Отмена</button>
            </div>
          </div>
        {/if}

        {#each view.equipment.attacks as attack (attack.itemId)}
          <div class="line">
            <span class="grow">{attack.name} <span class="dim">· {attack.text}</span></span>
            <button class="small plain" disabled={busy} aria-label="Убрать атаку" onclick={() => void run({ type: 'removeFeat', itemId: attack.itemId })}>×</button>
          </div>
        {/each}
        {#each view.equipment.items as item (item.itemId)}
          <div class="line" class:invalid={Boolean(item.customize?.violations.length)}>
            <button class="link" onclick={() => onitem?.(item.itemId, item.name)}>
              <ItemIcon img={item.img} kind="equipment" type={item.type} size={26} />
              <span>
                {item.name}{#if item.quantity > 1} × {item.quantity}{/if}{#if item.custom}<span class="dim"> · своё</span>{/if}
                {#if item.customize?.violations.length}<span class="warn-mark" title={item.customize.violations.join('\n')}> ⚠</span>{/if}
              </span>
            </button>
            <span class="dim small">{item.priceText}</span>
            {#if item.customizable && item.customize}
              <button class="small" disabled={busy} title="Настроить руны, драгоценный материал и название" onclick={() => (customizingId = item.itemId)}>Настроить</button>
            {/if}
            {#if item.refundable}<button class="small" disabled={busy} title="Убрать и вернуть монеты по полной цене" onclick={() => void run({ type: 'sell', itemId: item.itemId, refund: true })}>Вернуть</button>{/if}
            <button class="small plain" disabled={busy} aria-label="Убрать предмет" title="Убрать без возврата монет" onclick={() => void run({ type: 'sell', itemId: item.itemId })}>×</button>
          </div>
        {:else}
          <p class="dim">Снаряжения пока нет. У нового персонажа 15 золотых — на них покупается стартовое снаряжение.</p>
        {/each}
      {:else if section === 'companions'}
        {#if view.suggestedCompanions && view.suggestedCompanions.length > 0}
          <div class="group" style="border-color: var(--gold-dim); margin-bottom: 10px;">
            <div class="group-head"><span>Спутники от взятых архетипов</span></div>
            <div class="line wrap">
              {#each view.suggestedCompanions as sug (`${sug.kind}:${sug.sourceName}`)}
                <button
                  class="small primary"
                  disabled={busy}
                  onclick={() => {
                    if (sug.kind === 'animal') pickAnimalCompanion();
                    else if (sug.kind === 'eidolon') pickEidolon();
                    else if (sug.kind === 'construct') void run({ type: 'addCompanion', kind: 'construct', name: 'Конструкт-компаньон' });
                    else void run({ type: 'addCompanion', kind: 'familiar', name: 'Фамильяр' });
                  }}
                >
                  ＋ Создать: {sug.label} ({sug.sourceName})
                </button>
              {/each}
            </div>
          </div>
        {/if}
        <div class="line">
          <button class="small primary" disabled={busy} onclick={pickAnimalCompanion}>＋ Зверь</button>
          <button class="small" disabled={busy} onclick={() => void run({ type: 'addCompanion', kind: 'construct', name: 'Конструкт-компаньон' })}>＋ Конструкт</button>
          <button class="small" disabled={busy} onclick={pickEidolon}>＋ Эйдолон</button>
          <button class="small" disabled={busy} onclick={() => void run({ type: 'addCompanion', kind: 'familiar', name: 'Фамильяр' })}>＋ Фамильяр</button>
          <button class="small" disabled={busy} onclick={pickSpecificFamiliar}>＋ Особый фамильяр</button>
        </div>
        {#each view.companions as comp (comp.id)}
          <div class="group comp-card">
            <div class="group-head">
              <span><b>{comp.name}</b> <span class="dim small">· {comp.kindLabel} · {comp.level} ур.{comp.hp ? ` · ОЗ ${comp.hp.value}/${comp.hp.max}` : ''}{comp.ac !== null ? ` · КБ ${comp.ac}` : ''}</span></span>
              <button class="small plain" disabled={busy} aria-label="Удалить спутника" onclick={() => void run({ type: 'removeCompanion', companionId: comp.id })}>×</button>
            </div>
            <div class="line">
              {#if comp.kind === 'animal'}
                <select class="small" disabled={busy} value={comp.stage} onchange={(e) => void run({ type: 'companionStage', companionId: comp.id, stage: e.currentTarget.value as CompanionStage })}>
                  <option value="young">Молодой</option>
                  <option value="mature">Взрослый</option>
                  <option value="nimble">Проворный</option>
                  <option value="savage">Свирепый</option>
                  <option value="indomitable">Неукротимый</option>
                </select>
              {:else if comp.kind === 'construct'}
                <select class="small" disabled={busy} value={comp.stage} onchange={(e) => void run({ type: 'companionStage', companionId: comp.id, stage: e.currentTarget.value as CompanionStage })}>
                  <option value="young">Молодой</option>
                  <option value="advanced">Продвинутый</option>
                  <option value="incredible">Невероятный</option>
                  <option value="paragon">Образцовый</option>
                </select>
              {:else if comp.kind === 'eidolon'}
                <button class="small" class:primary={comp.manifested} disabled={busy} onclick={() => void run({ type: 'toggleManifest', companionId: comp.id, value: !comp.manifested })}>
                  {comp.manifested ? 'Воплощён ✓' : 'Отозван'}
                </button>
              {/if}
              {#if comp.kind !== 'summon'}
                <button class="small" disabled={busy} onclick={() => pickCompanionAbility(comp.id, comp.kind as 'familiar' | 'animal' | 'construct' | 'eidolon')}>＋ Способность</button>
              {/if}
            </div>
            {#if comp.abilities.length}
              <div class="chips">
                {#each comp.abilities as ab (ab.itemId)}
                  <span class="chip">
                    {ab.name}
                    {#if ab.uuid}<button class="plain x" disabled={busy} aria-label="Убрать способность" onclick={() => void run({ type: 'companionAbility', companionId: comp.id, uuid: ab.uuid!, enabled: false })}>×</button>{/if}
                  </span>
                {/each}
              </div>
            {/if}
          </div>
        {:else}
          <p class="dim">Спутников нет. По правилам PF2e спутники автоматически растут в уровне вместе с хозяином; эйдолон делит здоровье с призывателем.</p>
        {/each}
      {:else}
        {#if view.plan.length === 0}<p class="dim">Что даёт каждый уровень, станет видно после выбора класса.</p>{/if}
        {#each view.plan as level (level.level)}
          <div class="plan" class:reached={level.reached} class:current={level.level === view.level}>
            <span class="plan-level">{level.level}</span>
            <div class="grow">
              {#if level.features.length}<div>{level.features.join(', ')}</div>{/if}
              {#if level.choices.length}<div class="dim small">Выбор: {level.choices.join(', ')}</div>{/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>
    {#if busy}<div class="working" aria-live="polite">Считаю…</div>{/if}
  {/if}
</div>

{#if picker}
  <BuilderPicker
    title={picker.title}
    mode={picker.mode}
    kind={picker.kind}
    options={picker.options}
    loading={picker.loading}
    {busy}
    strict={view?.strict !== false}
    level={view?.level ?? 1}
    coinsCopper={view?.equipment.copper ?? 0}
    coinsText={view?.equipment.coinsText ?? ''}
    {attributeLabel}
    {skillLabel}
    showAllTradition={picker.showAllTradition}
    allTradition={picker.allTradition}
    ontogglealltradition={(v) => void toggleAllTradition(v)}
    onsearchbody={searchBodyForPicker}
    onpick={picker.pick}
    {oncard}
    {ondetail}
    {favorites}
    {ontogglefavorite}
    fullscreen={fullscreenPicker}
    onclose={() => closePicker()}
    initialSearch={picker.snapshot?.search ?? ''}
    initialTabSel={picker.snapshot?.tabSel ?? {}}
    onsnapshot={(snap) => {
      if (picker) picker.snapshot = snap;
    }}
  >
    {#snippet headerextra()}
      {#if picker?.kind === 'scroll-spell'}<button class="small" onclick={() => closePicker()}>Без заклинания</button>{/if}
    {/snippet}
  </BuilderPicker>
{/if}

{#if customizingItem && customizingItem.customize && view}
  {#key customizingItem.itemId}
    <ItemCustomize
      {api}
      itemId={customizingItem.itemId}
      info={customizingItem.customize}
      strict={view.strict}
      coinsCopper={view.equipment.copper}
      {busy}
      {oncard}
      onsave={(customize) => saveCustomize(customizingItem.itemId, customize)}
      onclose={() => (customizingId = null)}
    />
  {/key}
{/if}

{#if question}
  <div class="shade top">
    <div class="window" role="dialog" aria-label={question.title || 'Выбор'}>
      <div class="window-head"><h3>{question.title || 'Выбор'}</h3></div>
      {#if question.prompt}<p class="prompt">{question.prompt}</p>{/if}
      {#if question.choices.length > 10}<input class="search" type="search" placeholder="Поиск" bind:value={choiceSearch} />{/if}
      <div class="list">
        {#each choiceList as choice (choice.index)}
          <div class="choice-line">
            <button class="option-main choice" onclick={() => onanswer?.(choice.index)}>
              {#if choice.img}<ItemIcon img={choice.img} kind="feat" size={28} />{/if}
              <span class="grow">{choice.label}</span>
            </button>
            <!-- Описание варианта: закрыл — вопрос на месте. -->
            {#if choice.uuid && oncard}<button class="info" aria-label="Описание: {choice.label}" title="Описание" onclick={() => oncard?.(choice.uuid!, choice.label)}>i</button>{/if}
          </div>
        {/each}
      </div>
      <div class="line"><span class="grow"></span><button class="plain" onclick={() => onanswer?.(null)}>Отмена</button></div>
    </div>
  </div>
{/if}

<style>
  .builder {
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    background: var(--bg);
    color: var(--text);
    container-type: inline-size;
  }

  .empty {
    padding: 24px;
    color: var(--text-dim);
  }

  .head,
  .k1-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 10px 14px 6px;
    background: var(--bg);
  }

  .k1-bar {
    padding: 8px 14px 4px;
    flex-wrap: nowrap;
  }

  .name {
    flex: 1 1 180px;
    min-width: 0;
    font-family: var(--font-body);
    font-size: 18px;
    font-weight: 600;
    color: var(--gold-bright);
    background: transparent;
    border: 1px solid transparent;
    border-bottom-color: var(--line-strong);
    border-radius: 0;
    padding: 3px 2px;
  }

  .name.k1-name {
    flex: 1 1 0;
    font-size: 15px;
    font-weight: 500;
    color: var(--text);
    border-bottom-color: var(--line);
  }

  .name:focus {
    border-bottom-color: var(--gold);
  }

  .level {
    display: flex;
    align-items: center;
    gap: 6px;
    white-space: nowrap;
    font-size: 14px;
  }

  .level.compact {
    gap: 5px;
    font-size: 13px;
  }

  .step {
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 6px;
    border-color: var(--line-strong);
    background: transparent;
    color: var(--text-soft);
    font-size: 16px;
    line-height: 1;
  }

  .hp {
    color: var(--hp-good);
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }

  .options {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 10px;
    padding: 4px 14px 8px;
    font-size: 12px;
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .todo-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: transparent;
    color: var(--warn);
    font-size: 12px;
  }

  .todo-toggle.done {
    border-color: var(--line-strong);
    color: var(--hp-good);
  }

  .status-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--warn);
    flex: none;
  }

  .status-dot.done {
    background: var(--hp-good);
  }

  .caret {
    color: var(--text-dim);
  }

  .mode-wrap {
    position: relative;
    margin-left: auto;
  }

  .mode-btn {
    padding: 3px 9px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: transparent;
    color: var(--text-dim);
    font-size: 12px;
    white-space: nowrap;
  }

  .mode-btn.open,
  .mode-btn:hover:not(:disabled) {
    border-color: var(--gold-dim);
    color: var(--text);
  }

  .mode-pop {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 25;
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 220px;
    padding: 10px 12px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
    font-size: 13px;
  }

  .mode-pop label {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }

  .todo {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin: 0 14px 8px;
    padding: 6px 8px;
    max-height: 40%;
    overflow-y: auto;
    border: 1px solid var(--line-strong);
    border-left: 2px solid var(--warn);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .todo-item {
    text-align: left;
    border: none;
    border-radius: 4px;
    background: transparent;
    padding: 5px 6px;
    font-size: 13px;
  }

  .todo-item:hover:not(:disabled) {
    background: var(--bg-panel);
  }

  .error {
    margin: 0 14px 8px;
    padding: 8px 10px;
    border: 1px solid var(--bad);
    border-radius: var(--radius);
    color: #f0b5ae;
    background: #2a1512;
    font-size: 13px;
  }

  .problems {
    margin: 0 14px 8px;
    padding: 6px 10px;
    border: 1px solid var(--line-strong);
    border-left: 2px solid var(--warn);
    border-radius: var(--radius);
    color: var(--warn);
    background: var(--bg-raised);
    font-size: 13px;
  }

  .problems p {
    margin: 4px 0 0;
    color: var(--text-soft);
  }

  .tabs {
    flex: none;
    display: flex;
    gap: 18px;
    padding: 0 14px;
    overflow-x: auto;
    border-bottom: 1px solid var(--line-strong);
    background: var(--bg);
    scrollbar-width: none;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .tab {
    flex: none;
    padding: 9px 0 7px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
    font-size: 14px;
    white-space: nowrap;
  }

  .tab:hover:not(:disabled) {
    color: var(--text);
  }

  .tab.active {
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .count {
    font-size: 12px;
    font-weight: 500;
    color: var(--warn);
  }

  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 6px 14px 28px;
    -webkit-overflow-scrolling: touch;
  }

  .body.busy {
    opacity: 0.6;
    pointer-events: none;
  }

  .working {
    position: absolute;
    right: 14px;
    bottom: 10px;
    padding: 4px 12px;
    border: 1px solid var(--gold-dim);
    border-radius: 14px;
    background: var(--bg-raised);
    color: var(--gold-bright);
    font-size: 12px;
  }

  h4 {
    margin: 16px 0 6px;
    padding-bottom: 4px;
    font-family: var(--font-body);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
    border-bottom: 1px solid var(--line);
  }

  .line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
  }

  .line.invalid {
    border-bottom-color: var(--bad);
  }

  .line-label {
    flex: none;
    width: 108px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .line-label.narrow {
    width: 52px;
  }

  .grow {
    flex: 1 1 120px;
    min-width: 0;
  }

  .link {
    flex: 1 1 140px;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
    border: none;
    background: transparent;
    text-align: left;
    color: var(--text);
  }

  .link:hover:not(:disabled) {
    color: var(--gold-bright);
  }

  .link span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  button.small {
    padding: 4px 10px;
    font-size: 13px;
  }

  button.plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .bad {
    margin: 2px 0 6px;
    color: var(--bad);
  }

  .features {
    margin-top: 14px;
  }

  .features summary {
    cursor: pointer;
    font-size: 13px;
    color: var(--text-soft);
    padding: 4px 0;
  }

  .feature {
    display: block;
    width: 100%;
    text-align: left;
    border: none;
    border-radius: 0;
    border-bottom: 1px solid var(--line);
    background: transparent;
    padding: 7px 2px;
    font-size: 14px;
  }

  .group {
    margin-top: 12px;
    padding-top: 4px;
  }

  .book {
    margin: 6px 0 10px;
    padding: 8px 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .book-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 2px 0;
    border: none;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: left;
    cursor: pointer;
    flex-wrap: wrap;
  }

  .book-arrow {
    color: var(--gold);
    font-size: 12px;
  }

  .book-buckets {
    flex-wrap: wrap;
    gap: 4px 12px;
  }

  .book-buckets .full {
    color: var(--hp-good);
  }

  .book-actions {
    flex-wrap: wrap;
    gap: 6px;
  }

  .book-line {
    display: block;
    line-height: 1.65;
  }

  .book-spell {
    white-space: nowrap;
  }

  .mini-tag {
    font-size: 11px;
    padding: 0 5px;
    margin-left: 4px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    color: var(--info);
  }

  .mini-tag.extra {
    color: var(--text-dim);
  }

  .spell-line {
    flex-wrap: nowrap;
  }

  .spell-line .link {
    flex: 1 1 0;
  }

  .rank-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 12px;
    padding-top: 6px;
    padding-bottom: 4px;
    border-top: 3px solid var(--gold);
    border-bottom: 1px solid var(--line);
    flex-wrap: wrap;
  }

  .link.inline {
    display: inline;
    padding: 0;
  }

  .group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
    font-weight: 600;
    font-size: 14px;
  }

  .left {
    color: var(--warn);
    font-weight: 500;
    font-size: 12px;
    white-space: nowrap;
  }

  .ok {
    color: var(--hp-good);
    font-size: 13px;
  }

  /* Атрибуты в стиле минималистичного листа: тонкие разделители и 6-колоночная сетка итогов. */
  .boost-block {
    padding: 8px 0 6px;
    border-bottom: 1px solid var(--line-strong);
  }

  .boost-title {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 4px;
    color: var(--gold-bright);
    font-size: 13px;
    font-weight: 600;
  }

  .boost-row {
    display: grid;
    grid-template-columns: 74px repeat(6, minmax(0, 1fr));
    align-items: center;
    padding: 3px 0;
  }

  .boost-row + .boost-row {
    border-top: 1px solid var(--line);
  }

  .boost-label {
    font-size: 11px;
    line-height: 1.2;
    color: var(--text-dim);
  }

  .boost-row.flaw .boost-label {
    color: var(--bad);
  }

  .pip-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 2px 0;
    border: none;
    background: transparent;
    min-width: 0;
  }

  .pip-name {
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: var(--text-faint);
  }

  .pip-cell.live .pip-name,
  .pip-cell.on .pip-name {
    color: var(--text-soft);
  }

  .pip {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: 1.5px solid var(--line-strong);
    border-radius: 50%;
    font-size: 12px;
    line-height: 1;
    color: var(--gold-bright);
  }

  .pip-cell.live .pip {
    border-color: var(--edge);
  }

  .pip-cell.on .pip {
    border-color: var(--gold);
    background: var(--green-deep);
  }

  .boost-row.flaw .pip-cell.on .pip {
    border-color: var(--bad);
    background: #3d1b18;
    color: #f0b5ae;
  }

  .pip-cell:disabled {
    opacity: 1;
  }

  .pip-cell:disabled:not(.on) .pip {
    opacity: 0.35;
  }

  .boost-total {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    text-align: center;
  }

  .total-cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
  }

  .total-name {
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }

  .total-cell b {
    font-size: 18px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }

  .total-cell.key .total-name,
  .total-cell.key b {
    color: var(--gold);
  }

  .total-cell.key::after {
    content: '';
    width: 18px;
    height: 2px;
    margin-top: 2px;
    background: var(--gold);
  }

  .partial-up {
    color: var(--gold-bright);
    font-size: 0.8em;
    margin-left: 1px;
    vertical-align: super;
  }

  .check.alt {
    margin-top: 8px;
    font-size: 13px;
    color: var(--text-soft);
  }

  .choice-line {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--line);
  }

  .choice-line .option-main.choice {
    border-bottom: none;
  }

  .info {
    flex: none;
    width: 38px;
    border: none;
    border-left: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    font-style: italic;
    font-weight: 600;
    color: var(--gold);
  }

  .skills {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 0 18px;
    margin-bottom: 8px;
  }

  .skill {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 0;
    border-bottom: 1px solid var(--line);
    font-size: 14px;
  }

  .skill:not(.trained) {
    color: var(--text-dim);
  }

  .skill.rename input {
    min-width: 0;
  }

  .pencil {
    padding: 0 6px;
    min-height: 0;
    border: none;
    background: transparent;
    color: var(--gold);
    font-size: 14px;
  }

  .dots {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    flex: none;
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

  select {
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    padding: 6px 8px;
    min-width: 0;
  }

  select.need {
    border-color: var(--warn);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 8px 0;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 4px 2px 10px;
    border: 1px solid var(--gold-dim);
    border-radius: 999px;
    background: var(--bg-panel);
    font-size: 13px;
  }

  .chip.fixed {
    padding-right: 10px;
    border-color: var(--line-strong);
    background: transparent;
    color: var(--text-dim);
  }

  .x {
    padding: 0 5px;
    font-size: 15px;
  }

  .x-clear {
    font-size: 16px;
    padding: 3px 8px;
  }

  .basic-line {
    flex-wrap: nowrap;
  }

  .basic-line .link,
  .basic-line .grow {
    flex: 1 1 0;
  }

  @container (max-width: 520px) {
    .basic-line .line-label {
      width: 86px;
    }

    .basic-line .x-clear {
      padding: 3px 6px;
    }
  }

  .choice-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: 6px;
    background: var(--bg-inset, var(--bg));
    margin-bottom: 6px;
  }

  .choice-card.missing {
    border-color: var(--warn);
  }

  .choice-head {
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    font-weight: 600;
  }

  .choice-entries {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-left: 32px;
  }

  .choice-entry {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    font-size: 13px;
  }

  .choice-entry-text {
    flex: 1 1 140px;
    min-width: 0;
  }

  .choice-entry-actions {
    display: flex;
    gap: 4px;
    flex: none;
  }

  .choice-missing {
    color: var(--warn);
    font-weight: 600;
  }

  .wallet {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }

  .coin {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 13px;
  }

  .coins {
    width: 62px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .weapon {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 8px 12px;
    margin: 8px 0;
    padding: 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .weapon p,
  .weapon .line {
    grid-column: 1 / -1;
    margin: 0;
    border: none;
  }

  .weapon label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .trait-picker {
    grid-column: 1 / -1;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .trait-picker .chips {
    margin: 0;
  }

  .trait-list {
    max-height: 190px;
    overflow-y: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
    padding: 4px 8px;
  }

  .trait-check {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
    font-size: 13px;
  }

  .comp-card {
    padding: 8px 10px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .plan {
    display: flex;
    gap: 10px;
    padding: 7px 4px;
    border-bottom: 1px solid var(--line);
    opacity: 0.55;
  }

  .plan.reached {
    opacity: 1;
  }

  .plan.current {
    background: var(--bg-panel);
  }

  .plan-level {
    flex: none;
    width: 28px;
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--gold-bright);
    text-align: right;
  }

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

  .shade.top {
    z-index: 35;
  }

  .window {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(620px, 100%);
    max-height: 100%;
    padding: 12px;
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    background: var(--bg-raised);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }

  .window-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .window-head h3 {
    font-size: 16px;
  }

  .prompt {
    margin: 0;
    font-size: 14px;
    color: var(--text-soft);
  }

  .search {
    width: 100%;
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

  .option-main {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-radius: 0;
    background: transparent;
    text-align: left;
  }

  .option-main.choice {
    border-bottom: 1px solid var(--line);
    padding: 10px 12px;
  }
</style>
