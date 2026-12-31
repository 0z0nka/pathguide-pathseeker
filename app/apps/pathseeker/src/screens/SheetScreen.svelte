<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { AfflictionView, BuildCommand, BuildOption, BuildOptionsRequest, BuildView, EffectView, EngineCommand, FeatSlotView, ItemActivationView, ItemCastContext, ItemCastingView, ItemRowView, ItemSpellView, SheetView, SpellEntryView, SpellView, StatView, ToggleView } from '@lodge/core';
  import type { PhoneCard, PhoneLinkTarget } from '@lodge/sync';
  import { filterListTraits, isHiddenListTrait } from '@lodge/data';
  import { backStack, BuilderPicker, GearControls, ItemIcon, longpress, RichText, swipeTabs, UsePips, type BuilderDetail, type RichContext } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { favorites } from '../lib/favorites.svelte';
  import { game } from '../lib/game.svelte';
  import { computeHpDrag, resolveShownHp, type HpDragResult, type HpDragStart, type HpPendingCommit } from '../lib/hp-slider';
  import { heroSync, WAIT_TEXT } from '../lib/hero-sync.svelte';
  import { library } from '../lib/library.svelte';
  import { rules } from '../lib/rules.svelte';
  import { flash, nextPaint, signed, ui } from '../lib/ui.svelte';
  import { localLabels } from '../lib/local-cards';
  import { rollFlow } from '../lib/roll-flow.svelte';
  import { workshop } from '../lib/workshop.svelte';
  import EffectPicker from './EffectPicker.svelte';
  import TargetBar from './TargetBar.svelte';

  /**
   * Лист персонажа на телефоне. Числа считает Ложа (лист от Ведущего) или движок телефона (свой герой).
   * Всё, что игрок меняет на листе — ячейки, фокус, героизм, здоровье, расходники, переключатели,
   * вещи, монеты, эффекты — меняет самого персонажа: на связи командой в Ложу, без связи в копии героя.
   */
  interface Props {
    /** Лист своего персонажа (экран «Персонажи»): его считает движок на телефоне. Не задан — лист от Ведущего. */
    own?: { sheet: SheetView | null; links: Record<string, PhoneLinkTarget | null> } | null;
    /** Открыт ли конструктор. */
    building?: boolean;
    /** Готовится ли конструктор (блокируем повторное нажатие без спиннера). */
    openingBuilder?: boolean;
    /** Нажатие на кнопку «Конструктор / Лист» в шапке (передаёт текущую вкладку листа). */
    ontoggleBuild?: (tab: string) => void;
    /** Экспорт листа персонажа в PDF . */
    onexportpdf?: () => void;
    /** Кнопка возврата к списку героев (экран «Герои»). */
    onback?: () => void;
    /** Содержимое конструктора, показываемое под шапкой персонажа. */
    builder?: Snippet;
  }
  let { own = null, building = false, openingBuilder = false, ontoggleBuild, onexportpdf, onback, builder }: Props = $props();

  // Без связи лист от Ведущего показывает копию героя на телефоне, как только её поменяли (п. 14).
  const local = $derived(own ? null : heroSync.localSheet);
  const sheet = $derived(own ? own.sheet : (local?.sheet ?? game.sheet));
  const actorId = $derived(sheet?.id ?? null);
  /** Под именем: только «Класс Уровень · Родословная» (без наследия — компактнее на телефоне). */
  const heroLine = $derived.by(() => {
    if (!sheet) return '';
    if (sheet.type === 'familiar') return `Фамильяр · Уровень ${sheet.level}`;
    const value = (label: string): string | undefined => sheet.lines.find((line) => line.label === label)?.value;
    const ancestry = value('Родословная')?.split(' · ')[0];
    const cls = value('Класс');
    if (cls) return [`${cls} ${sheet.level}`, ancestry].filter(Boolean).join(' · ');
    return sheet.lines.slice(0, 2).map((line) => line.value).join(' · ') || `Уровень ${sheet.level}`;
  });
  /** Описание признака для подсказки по касанию: из словаря правил, иначе из самого признака . */
  const traitText = (trait: { slug: string; label: string; description: string | null }): string =>
    (game.labels?.traits[trait.slug]?.description ?? localLabels()?.traits?.[trait.slug]?.description ?? trait.description ?? '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() ||
    game.labels?.traits[trait.slug]?.label ||
    localLabels()?.traits?.[trait.slug]?.label ||
    trait.label;
  function openCheck(check: { check: string; dc: number | null; basic: boolean; defense?: string | null; label: string }): void {
    const slug = check.check;
    if (actorId) {
      void rollFlow.startRoll(
        actorId,
        {
          kind: 'check',
          statistic: slug,
          dc: check.dc,
          ...(check.defense ? { against: check.defense, targetId: game.targets[0] ?? null } : {}),
          title: check.label,
        },
        { offline: isOffline },
      );
      return;
    }
    if (slug === 'flat') {
      ui.openStat({ label: 'Чистая проверка', value: 0, dc: check.dc ?? 11 });
      return;
    }
    const found =
      slug === 'perception'
        ? sheet?.perception
        : sheet?.saves.find((s) => s.slug === slug) ?? sheet?.skills.find((s) => s.slug === slug);
    if (found) stat(found, found.label, false, check.dc);
    else ui.openStat({ label: check.label, value: 0, dc: check.dc });
  }

  const context = $derived<RichContext>({
    links: own ? own.links : (local?.links ?? game.links),
    labels: game.labels ?? localLabels() ?? { checks: {}, damage: {}, shapes: {}, traits: {} },
    actions: {
      check: openCheck,
      damage: ({ formula, types, label }) => {
        if (actorId) {
          void rollFlow.startRoll(actorId, { kind: 'inline-damage', formula, types, title: label }, { offline: isOffline });
          return;
        }
        const typed = types.length && !/\[|\]|[а-яё]/i.test(formula) ? `${formula}[${types.join(',')}]` : formula;
        ui.openStat({ label, value: 0, formula: label || formula, rollFormula: typed, autoRoll: true });
      },
      plainRoll: ({ formula, label }) => {
        if (actorId) {
          void rollFlow.startRoll(actorId, { kind: 'inline-damage', formula, types: [], title: label, plain: true }, { offline: isOffline });
          return;
        }
        ui.openStat({ label, value: 0, formula: label || formula, rollFormula: formula, autoRoll: true });
      },
      basicAction: (act) => {
        if (!actorId) return;
        void rollFlow.startBasicAction(actorId, `${act.action}|${act.variant ?? ''}|${act.statistic ?? ''}`, 0, isOffline, false, act.dc);
      },
      effect: (uuid, _name, kind) => {
        if (!actorId) return;
        void rollFlow.applyCardEffect(actorId, { kind, uuid, slug: uuid }, isOffline);
      },
      actionEffect: (itemId, uuid) => {
        if (!actorId) return;
        if (itemId) void rollFlow.useAction(actorId, itemId, isOffline);
        else if (uuid) void rollFlow.applyCardEffect(actorId, { kind: 'effect', uuid, slug: uuid }, isOffline);
      },
      persistent: (formula, damageType) => {
        if (!actorId) return;
        void rollFlow.applyCardEffect(actorId, { kind: 'persistent', formula, damageType }, isOffline);
      },
      counteract: (req) => {
        if (!actorId) return;
        rollFlow.openCounteract(
          actorId,
          { title: req.label, statistic: req.statistic, fixedMod: req.fixedMod, rankSpec: req.rankSpec },
          isOffline,
        );
      },
    },
  });
  const workshopSheetActive = $derived(Boolean(own || local));
  const isOffline = $derived(Boolean(own || local || (connection.status !== 'online' && heroSync.currentOwn)));
  const onlineOnly = $derived(!own && !local && connection.status === 'online');
  const companionTabs = $derived.by((): { items: { id: string; name: string }[]; select: (id: string) => void } | null => {
    if (workshopSheetActive && workshop.openId && workshop.companions.length > 0) {
      return {
        items: [{ id: workshop.openId, name: workshop.openName }, ...workshop.companions],
        select: (id: string) => void workshop.selectActor(id),
      };
    }
    if (!own && game.binding?.actor && (game.binding.companions?.length ?? 0) > 0) {
      return {
        items: [game.binding.actor, ...(game.binding.companions ?? [])],
        select: (id: string) => game.selectActor(id),
      };
    }
    return null;
  });
  const fresh = $derived(own || local ? {} : game.fresh);

  type Tab = 'main' | 'actions' | 'skills' | 'spells' | 'items' | 'crafting' | 'feats' | 'effects' | 'bio';
  let tab = $state<Tab>('main');
  const tabs = $derived.by((): { id: Tab; label: string }[] => {
    if (!sheet) return [];
    const effCount = sheet.effects.length + (sheet.afflictions?.length ?? 0);
    const list: { id: Tab; label: string }[] = [
      { id: 'main', label: 'Главное' },
      { id: 'actions', label: 'Действия' },
      { id: 'skills', label: 'Навыки' },
    ];
    if (sheet.spellcasting.entries.length || sheet.spellcasting.items.length) list.push({ id: 'spells', label: 'Колдовство' });
    if (sheet.inventory) list.push({ id: 'items', label: 'Инвентарь' });
    list.push({ id: 'effects', label: `Эффекты${effCount ? ` · ${effCount}` : ''}` });
    if (sheet.feats.length) list.push({ id: 'feats', label: 'Способности' });
    if (sheet.texts.length || sheet.formulas.length) list.push({ id: 'bio', label: 'О персонаже' });
    if (sheet.type === 'character' && sheet.crafting) list.push({ id: 'crafting', label: 'Ремесло' });
    return list;
  });
  const current = $derived(tabs.some((item) => item.id === tab) ? tab : 'main');
  let tabsNav = $state<HTMLElement | null>(null);
  let rightAlertTab = $state<Tab | null>(null);
  const hasDueAffliction = $derived((sheet?.afflictions ?? []).some((a) => a.dueCount > 0));
  function stepTab(delta: -1 | 1): void {
    const index = tabs.findIndex((item) => item.id === current);
    const next = tabs[index + delta];
    if (next) open(next.id);
  }
  $effect(() => {
    void current;
    tabsNav?.querySelector('.tab.active')?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  });

  /** Вкладка, где что-то изменилось, мигает точкой. */
  const TAB_PLACES: Record<Tab, string[]> = {
    main: ['ac', 'saves', 'perception', 'speeds', 'abilities', 'shield', 'classDCs', 'resistances', 'weaknesses', 'immunities'],
    actions: ['strikes', 'actions', 'toggles', 'itemActivations'],
    skills: ['skills'],
    spells: ['spellcasting'],
    items: ['inventory'],
    crafting: ['crafting'],
    feats: ['feats'],
    effects: ['effects', 'afflictions'],
    bio: ['texts'],
  };
  let seenAt = $state(Date.now());
  let repairOpen = $state(false);
  let craftFormUuid = $state<string | null>(null);
  let craftQty = $state(1);
  let craftSpendCoins = $state(true);
  let formulaPicker = $state<null | 'learn' | 'buy' | 'craft' | 'gadget'>(null);
  let formulaSearch = $state('');
  let formulaRows = $state.raw<{ uuid: string; name: string; level: number; type: string; img: string | null; maxBatchSize: number; spellSlot: { maxRank: number; cantripOnly: boolean } | null }[]>([]);
  let formulaLoading = $state(false);
  let formulaGen = 0;
  let craftConfig = $state<{
    uuid: string;
    name: string;
    hasFormula: boolean;
    dc?: number;
    maxBatchSize: number;
    quantity: number;
    spendCoins: boolean;
    spellSlot: { maxRank: number; cantripOnly: boolean } | null;
  } | null>(null);
  let craftSpellSearch = $state('');
  let craftSpellRows = $state.raw<{ uuid: string; name: string; nameEn: string; level: number; img: string | null }[]>([]);
  let craftSpellLoading = $state(false);
  let craftSpellGen = 0;

  $effect(() => {
    if (!formulaPicker) return;
    const mode = formulaPicker;
    const text = formulaSearch;
    const mine = ++formulaGen;
    formulaLoading = true;
    const timer = setTimeout(() => {
      void library
        .searchEquipment(text, {
          trait: mode === 'gadget' ? 'gadget' : undefined,
          maxLevel: mode === 'gadget' && sheet ? sheet.level : undefined,
          forCraftWithoutFormula: mode === 'craft',
          limit: 50,
        })
        .then((list) => {
          if (mine !== formulaGen) return;
          formulaRows = list;
          formulaLoading = false;
        })
        .catch(() => {
          if (mine === formulaGen) formulaLoading = false;
        });
    }, 120);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    const cfg = craftConfig;
    const spec = cfg?.spellSlot;
    const text = craftSpellSearch;
    if (!cfg || !spec) return;
    const mine = ++craftSpellGen;
    craftSpellLoading = true;
    const preferTraditions = sheet?.spellcasting.entries.map((e) => e.tradition).filter((t): t is string => Boolean(t)) ?? [];
    const timer = setTimeout(() => {
      void library
        .searchSpells(text, {
          cantripOnly: spec.cantripOnly,
          maxRank: spec.maxRank,
          preferTraditions,
          limit: 50,
        })
        .then((list) => {
          if (mine !== craftSpellGen) return;
          craftSpellRows = list;
          craftSpellLoading = false;
        })
        .catch(() => {
          if (mine === craftSpellGen) craftSpellLoading = false;
        });
    }, 120);
    return () => clearTimeout(timer);
  });

  function startConfiguredCraft(spellUuid?: string): void {
    const cfg = craftConfig;
    if (!cfg || !actorId) return;
    const qty = Math.max(1, Math.min(cfg.maxBatchSize, Math.trunc(Number(cfg.quantity) || 1)));
    craftConfig = null;
    void rollFlow.startSpecialRoll(
      actorId,
      'craft-item',
      {
        uuid: cfg.uuid,
        name: cfg.name,
        dc: cfg.dc,
        quantity: qty,
        spendCoins: cfg.spendCoins,
        hasFormula: cfg.hasFormula,
        ...(spellUuid ? { spellUuid } : {}),
        step: 'check',
      },
      isOffline,
    );
  }

  function chooseEquipmentForCraft(uuid: string): void {
    const mode = formulaPicker;
    formulaPicker = null;
    if (mode === 'learn') void run({ type: 'addFormula', uuid, buy: false });
    else if (mode === 'buy') void run({ type: 'addFormula', uuid, buy: true });
    else if (mode === 'craft' && actorId) {
      const picked = formulaRows.find((r) => r.uuid === uuid);
      const maxB = Math.max(1, picked?.maxBatchSize ?? 1);
      craftSpellSearch = '';
      craftSpellRows = [];
      craftConfig = {
        uuid,
        name: picked?.name ?? 'Предмет',
        hasFormula: false,
        maxBatchSize: maxB,
        quantity: maxB,
        spendCoins: true,
        spellSlot: picked?.spellSlot ?? null,
      };
    } else if (mode === 'gadget') void run({ type: 'inventorPrepGadget', uuid });
  }
  const changedTabs = $derived(new Set((Object.keys(TAB_PLACES) as Tab[]).filter((id) => id !== current && TAB_PLACES[id].some((place) => (fresh[place] ?? 0) > seenAt))));
  function updateRightAlert(): void {
    if (!tabsNav) {
      rightAlertTab = null;
      return;
    }
    const rightEdge = tabsNav.scrollLeft + tabsNav.clientWidth - 6;
    const buttons = tabsNav.querySelectorAll<HTMLButtonElement>('.tab');
    let found: Tab | null = null;
    buttons.forEach((btn, idx) => {
      if (found) return;
      const t = tabs[idx]?.id;
      if (!t || t === current) return;
      const isAlert = changedTabs.has(t) || (t === 'effects' && hasDueAffliction);
      if (isAlert && btn.offsetLeft + btn.offsetWidth > rightEdge) found = t;
    });
    rightAlertTab = found;
  }
  $effect(() => {
    void [tabs, current, changedTabs, hasDueAffliction, tabsNav];
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(updateRightAlert);
    else updateRightAlert();
  });
  function open(id: Tab): void {
    tab = id;
    seenAt = Date.now();
  }

  const conditions = $derived(
    sheet?.effects.filter((effect) => effect.kind === 'condition' && effect.slug !== 'dying' && effect.slug !== 'wounded' && effect.slug !== 'doomed') ?? [],
  );
  const openVitalCondition = (slug: 'dying' | 'wounded' | 'doomed'): void => {
    const found = sheet?.effects.find((effect) => effect.slug === slug);
    if (found) effectCard(found);
    else open('effects');
  };
  const hasStatus = $derived(
    Boolean(
      (sheet?.dying && sheet.dying.value > 0) ||
        (sheet?.wounded && sheet.wounded.value > 0) ||
        (sheet?.doomed && sheet.doomed.value > 0) ||
        conditions.length > 0,
    ),
  );
  /** Заклинания фокусировки идут первыми (перед чарами и остальными записями колдовства). */
  const spellEntries = $derived(
    sheet ? [...sheet.spellcasting.entries].sort((a, b) => (a.category === 'focus' ? -1 : b.category === 'focus' ? 1 : 0)) : [],
  );
  const hasFocusEntry = $derived(spellEntries.some((entry) => entry.category === 'focus'));
  const hpShare = $derived(sheet?.hp && sheet.hp.max > 0 ? Math.max(0, Math.min(1, sheet.hp.value / sheet.hp.max)) : 0);

  function stat(item: StatView, label = item.label, noRoll = false, dcOverride: number | null = null, forceDialog = false): void {
    if (!noRoll && actorId) {
      void rollFlow.startRoll(
        actorId,
        {
          kind: 'check',
          statistic: item.slug,
          ...(typeof dcOverride === 'number' ? { dc: dcOverride } : {}),
          title: label,
        },
        { offline: isOffline, forceDialog },
      );
      return;
    }
    ui.openStat({ label, value: item.value, dc: dcOverride ?? item.dc, breakdown: item.breakdown, modifiers: item.modifiers, note: item.note ?? null, noRoll });
  }

  const card = (title: string, itemId: string | null | undefined, extra: { uuid?: string | null; slug?: string | null } = {}): void => {
    if (itemId || extra.uuid || extra.slug) {
      void ui.openCard(title, {
        ...(itemId ? { itemId } : {}),
        ...(extra.uuid ? { uuid: extra.uuid } : {}),
        ...(extra.slug ? { slug: extra.slug } : {}),
        ...(!own && actorId ? { actorId } : {}),
      });
    }
  };
  const effectCard = (effect: EffectView): void => card(effect.name, effect.id, { uuid: effect.uuid, slug: effect.slug });

  // --- Правки листа ---

  /** Лист от Ведущего, которого Ведущий отвязал, — только посмотреть: правку некуда записать. */
  const unbound = $derived(!own && !local && !game.binding?.actor);
  const editable = $derived(own ? workshop.editBlock(workshop.openId ?? '') === null : !unbound && !heroSync.locked);
  const working = $derived(own ? workshop.working === 'Считаю…' : heroSync.pending > 0 || (local !== null && workshop.working === 'Считаю…'));
  const problem = $derived(own ? workshop.error : (heroSync.error || (building ? workshop.error : '')));

  /** Сделать: у своего героя — движком телефона; у листа от Ведущего — в Ложе (без связи — в копии героя). */
  async function run(command: EngineCommand): Promise<boolean> {
    if (!editable) return false;
    actHint = '';
    if (own) {
      const ok = await workshop.sheetCommand(command);
      if (ok && workshop.lastNote) actHint = workshop.lastNote;
      return ok;
    } else {
      const ok = await heroSync.command(command, actorId);
      if (ok && heroSync.lastNote) actHint = heroSync.lastNote;
      return ok;
    }
  }

  const hero = $derived(sheet?.heroPoints?.value ?? 0);
  const heroPerm = $derived(sheet?.heroPoints?.permanent ?? 0);
  const focus = $derived(sheet?.spellcasting.focus?.value ?? 0);
  const temp = $derived(sheet?.hp?.temp ?? 0);

  // Нажатие на здоровье — строка правки ОЗ и временных ОЗ .
  let hpOpen = $state(false);
  let hpAmount = $state('1');
  // Компактная точка-ползунок на полоске ОЗ (Блок 6.7; защита от дёрганья и случайного тапа — v0.4.5).
  let hpBarEl = $state<HTMLDivElement | null>(null);
  let hpDragStart = $state<HpDragStart | null>(null);
  let hpDragPreview = $state<HpDragResult | null>(null);
  let hpDragMoved = $state(false);
  let hpDragDownX = 0;
  let hpPending = $state<HpPendingCommit | null>(null);
  let hpPendingToken = 0;
  let hpPendingTimer: ReturnType<typeof setTimeout> | null = null;
  const resolvedHp = $derived(resolveShownHp(sheet?.hp?.value ?? 0, temp, actorId, hpDragPreview, hpPending));
  const shownHp = $derived(resolvedHp.hp);
  const shownTemp = $derived(resolvedHp.temp);
  const shownHpShare = $derived(sheet?.hp && sheet.hp.max > 0 ? Math.max(0, Math.min(1, shownHp / sheet.hp.max)) : 0);

  function clearHpPending(): void {
    if (hpPendingTimer !== null) {
      clearTimeout(hpPendingTimer);
      hpPendingTimer = null;
    }
    hpPending = null;
  }

  $effect(() => {
    if (resolvedHp.shouldClearPending && hpPending) {
      clearHpPending();
    }
  });

  $effect(() => {
    return () => {
      if (hpPendingTimer !== null) {
        clearTimeout(hpPendingTimer);
        hpPendingTimer = null;
      }
    };
  });

  function startHpDrag(event: PointerEvent): void {
    if (!editable || !sheet?.hp || sheet.hp.max <= 0 || !hpBarEl) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = hpBarEl.getBoundingClientRect();
    if (rect.width <= 0) return;
    const startHp = Math.max(0, Math.min(sheet.hp.max, shownHp));
    const startTemp = Math.max(0, shownTemp);
    hpDragDownX = event.clientX;
    hpDragMoved = false;
    hpDragStart = {
      startHp,
      startTemp,
      maxHp: sheet.hp.max,
      barLeft: rect.left,
      barWidth: rect.width,
    };
    hpDragPreview = {
      nextHp: startHp,
      nextTemp: startTemp,
      delta: 0,
      ratio: sheet.hp.max > 0 ? Math.max(0, Math.min(1, startHp / sheet.hp.max)) : 0,
    };
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // не страшно: слушаем события на элементе
    }
  }

  function moveHpDrag(event: PointerEvent): void {
    if (!hpDragStart) return;
    event.preventDefault();
    if (!hpDragMoved && Math.abs(event.clientX - hpDragDownX) < 4) return;
    hpDragMoved = true;
    hpDragPreview = computeHpDrag(hpDragStart, event.clientX);
  }

  function endHpDrag(event: PointerEvent): void {
    if (!hpDragStart) return;
    const start = hpDragStart;
    const moved = hpDragMoved;
    const final = hpDragPreview ?? computeHpDrag(start, event.clientX);
    hpDragStart = null;
    hpDragPreview = null;
    hpDragMoved = false;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // already released
    }
    if (moved && (final.nextHp !== start.startHp || final.nextTemp !== start.startTemp)) {
      const token = ++hpPendingToken;
      if (hpPendingTimer !== null) {
        clearTimeout(hpPendingTimer);
        hpPendingTimer = null;
      }
      const commit: HpPendingCommit = {
        actorId: actorId ?? '',
        hp: final.nextHp,
        temp: final.nextTemp,
        baseHp: sheet?.hp?.value ?? start.startHp,
        baseTemp: temp,
        token,
        settled: false,
      };
      hpPending = commit;
      void run({ type: 'hp', value: final.nextHp, temp: final.nextTemp }).then((ok) => {
        if (!hpPending || hpPending.token !== token) return;
        if (!ok) {
          clearHpPending();
          return;
        }
        if (sheet?.hp?.value === final.nextHp && temp === final.nextTemp) {
          clearHpPending();
          return;
        }
        hpPending = { ...hpPending, settled: true };
        hpPendingTimer = setTimeout(() => {
          if (hpPending?.token === token) clearHpPending();
        }, 1200);
      });
    }
  }

  function cancelHpDrag(event: PointerEvent): void {
    if (!hpDragStart) return;
    hpDragStart = null;
    hpDragPreview = null;
    hpDragMoved = false;
    try {
      (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
    } catch {
      // already released
    }
  }
  function changeHp(sign: 1 | -1): void {
    const amount = Math.trunc(Number(hpAmount.replace(',', '.')));
    if (!Number.isFinite(amount) || amount <= 0) return;
    run({ type: 'hp', delta: sign * amount });
  }
  function setHpExact(): void {
    const raw = hpAmount.trim().replace(',', '.').replace('−', '-');
    const val = Math.trunc(Number(raw));
    if (raw === '' || !Number.isFinite(val)) return;
    const max = sheet?.hp?.max ?? val;
    run({ type: 'hp', value: Math.max(0, Math.min(max, val)) });
    hpOpen = false;
  }
  function setTemp(value: number): void {
    if (!Number.isFinite(value)) return;
    run({ type: 'hp', temp: Math.max(0, Math.trunc(value)) });
  }

  function setHero(clicked: number): void {
    // Нажатие на последний закрашенный кружок снимает одно очко (сгораемые уходят первыми).
    run({ type: 'counter', name: 'heroPoints', value: clicked === hero ? clicked - 1 : clicked });
  }

  function togglePermanentHero(clicked: number): void {
    if (!sheet?.heroPoints || !editable) return;
    if (clicked <= heroPerm) {
      run({ type: 'counter', name: 'heroPoints', value: hero, permanent: Math.max(0, heroPerm - 1) });
    } else if (clicked <= hero) {
      run({ type: 'counter', name: 'heroPoints', value: hero, permanent: Math.min(hero, heroPerm + 1) });
    } else {
      const nextVal = Math.min(sheet.heroPoints.max, clicked);
      run({ type: 'counter', name: 'heroPoints', value: nextVal, permanent: Math.min(nextVal, heroPerm + 1) });
    }
  }

  // --- Колдовство: кружок — потратить или вернуть, как в Ложе ---

  /** Потрачено ли заклинание: подготовленное место, врождённое, ячейки спонтанного ранга, фокус. */
  function spellSpent(entry: SheetView['spellcasting']['entries'][number], group: SheetView['spellcasting']['entries'][number]['groups'][number], spell: SpellView): boolean {
    if (spell.cantrip || entry.category === 'ritual') return false;
    if (entry.category === 'prepared') return spell.expended;
    if (entry.category === 'innate') return Boolean(spell.uses && spell.uses.max > 0 && spell.uses.value <= 0);
    if (entry.category === 'spontaneous') return Boolean(group.rank > 0 && group.uses && group.uses.max > 0 && group.uses.value <= 0);
    if (entry.category === 'focus') return focus <= 0;
    return false;
  }

  /** Палочка — сотворение на сегодня, посох — один заряд. */
  function itemSpend(item: ItemCastingView): void {
    run({ type: 'itemSpell', itemId: item.itemId, rank: item.kind === 'staff' ? 1 : (item.spells[0]?.rank ?? 1) });
  }

  let confirmActivation = $state<ItemActivationView | null>(null);
  let staffPayModes = $state<Record<string, 'charges' | 'slot-plus-charge'>>({});
  let staffSpontEntryIds = $state<Record<string, string>>({});
  let investStaffFor = $state<string | null>(null);

  function handleActivationClick(act: ItemActivationView, blockedReason: string | null): void {
    if (blockedReason) {
      actHint = `${act.itemName}: ${blockedReason}`;
      return;
    }
    actHint = '';
    if (act.needsConfirm) {
      confirmActivation = act;
      return;
    }
    if (actorId) {
      void rollFlow.activateItem(actorId, act, isOffline);
    } else {
      run({ type: 'activateItem', itemId: act.itemId, activationId: act.activationId });
    }
  }

  function itemRefOf(item: ItemCastingView): {
    itemId: string;
    name: string;
    kind: ItemCastContext['kind'];
    staffPayMode?: 'charges' | 'slot-plus-charge';
    spontaneousEntryId?: string | null;
  } {
    const payMode = item.kind === 'staff' ? (staffPayModes[item.itemId] ?? 'charges') : undefined;
    const spontEntry =
      staffSpontEntryIds[item.itemId] && item.spontaneousEntries?.some((e) => e.entryId === staffSpontEntryIds[item.itemId])
        ? staffSpontEntryIds[item.itemId]!
        : (item.spontaneousEntries?.[0]?.entryId ?? null);
    return {
      itemId: item.itemId,
      name: item.name,
      kind: item.kind,
      ...(payMode ? { staffPayMode: payMode } : {}),
      ...(payMode === 'slot-plus-charge' && spontEntry ? { spontaneousEntryId: spontEntry } : {}),
    };
  }

  function castItemSpell(item: ItemCastingView, spell: ItemSpellView): void {
    const ref = itemRefOf(item);
    run({
      type: 'itemSpell',
      itemId: item.itemId,
      rank: item.kind === 'staff' ? spell.cost : spell.rank,
      spellUuid: spell.uuid ?? null,
      ...(ref.staffPayMode ? { staffPayMode: ref.staffPayMode } : {}),
      ...(ref.spontaneousEntryId ? { spontaneousEntryId: ref.spontaneousEntryId } : {}),
    });
  }

  function rollItemSpell(item: ItemCastingView, spell: ItemSpellView, kind: 'spell-attack' | 'spell-damage', critical = false): void {
    if (!actorId || !spell.uuid) return;
    const ref = itemRefOf(item);
    const itemCast: ItemCastContext = {
      kind: item.kind,
      itemId: item.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(ref.staffPayMode ? { staffPayMode: ref.staffPayMode } : {}),
      ...(ref.spontaneousEntryId ? { spontaneousEntryId: ref.spontaneousEntryId } : {}),
    };
    void rollFlow.startRoll(
      actorId,
      kind === 'spell-attack'
        ? { kind: 'spell-attack', spellId: spell.uuid, rank: spell.rank, attackNumber: 1, itemCast }
        : { kind: 'spell-damage', spellId: spell.uuid, rank: spell.rank, critical, itemCast },
      { offline: isOffline, targetIds: [...game.targets], spendSlot: kind === 'spell-attack' || !spell.attack },
    );
  }

  const spellCard = (spell: SpellView): void => void ui.openCard(spell.name, { itemId: spell.id, rank: spell.rank, ...(!own && actorId ? { actorId } : {}) });

  const SAVE_NAMES: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Рефлекс', will: 'Воля' };
  function spellDefenseLabel(spell: SpellView): string {
    const parts: string[] = [];
    if (spell.targetsAc) parts.push('КБ');
    if (spell.save) {
      const saveName = SAVE_NAMES[spell.save.statistic] ?? spell.save.statistic;
      parts.push(`${spell.save.basic ? 'П ' : ''}${saveName} ${spell.save.dc ?? '?'}`);
    }
    return parts.join(' · ');
  }

  // --- Смена заклинаний и магазин вещей ---
  const ownTargetId = $derived(own ? (workshop.openId ?? null) : heroSync.currentOwn);
  const isMainHero = $derived(!sheet || (own || local ? sheet.id === ownTargetId : sheet.id === game.binding?.actor?.id));
  const canBuildWorkshop = $derived(Boolean(editable && ownTargetId && rules.available && (own || !heroSync.locked) && isMainHero && (!sheet || sheet.type === 'character')));
  let swapSpells = $state(false);
  let removePrompt = $state<{ id: string; name: string; quantity: number; count: number } | null>(null);
  let splitPrompt = $state<{ id: string; name: string; quantity: number; count: number } | null>(null);
  let openingTarget = $state<string | null>(null);

  $effect(() => {
    if (!confirmActivation) return;
    return backStack.push(() => (confirmActivation = null));
  });
  $effect(() => {
    if (!removePrompt) return;
    return backStack.push(() => (removePrompt = null));
  });
  $effect(() => {
    if (!splitPrompt) return;
    return backStack.push(() => (splitPrompt = null));
  });

  function openAfflictionCard(aff: AfflictionView): void {
    const buildFallback = (): PhoneCard => {
      const facts: { label: string; value: string }[] = [
        { label: 'Вид', value: aff.kindLabel },
        { label: 'Спасбросок', value: `${aff.saveLabel} КС ${aff.dc}` },
      ];
      if (aff.onsetText) facts.push({ label: 'Возникновение', value: aff.onsetText });
      if (aff.maxDurationText) facts.push({ label: 'Максимальная продолжительность', value: aff.maxDurationText });
      if (aff.virulent) facts.push({ label: 'Заразность', value: 'Да (два успеха подряд для снижения стадии)' });
      const stages = aff.stages?.length
        ? aff.stages.map((s) => ({
            name: `Стадия ${s.stage}`,
            glyph: null,
            line: `${s.text || '—'}${s.durationText ? ` (${s.durationText})` : ''}`,
            traits: [],
            html: '',
          }))
        : [{ name: `Стадия ${aff.stage}`, glyph: null, line: aff.stageText, traits: [], html: '' }];
      return {
        card: {
          uuid: aff.sourceUuid ?? `affliction:${aff.id}`,
          kind: 'other',
          type: 'affliction',
          name: aff.name,
          nameEn: aff.name,
          subtitle: `${aff.kindLabel} · КС ${aff.dc}`,
          img: null,
          rarity: null,
          traits: [],
          source: 'Из активного недуга',
          remaster: true,
          translated: 2,
          blocks: [
            { type: 'facts', title: null, facts },
            { type: 'entries', title: 'Стадии', entries: stages },
          ],
        },
        links: {},
        page: null,
      };
    };
    void ui.openCard(aff.name, aff.sourceUuid ? { uuid: aff.sourceUuid } : {}, null, null, buildFallback);
  }
  const pickerOpening = $derived(openingTarget !== null);
  let quickBusy = $state(false);

  interface QuickPicker {
    title: string;
    mode: 'spell' | 'equipment';
    kind: string;
    request: BuildOptionsRequest;
    options: BuildOption[];
    loading: boolean;
    showAllTradition?: boolean;
    allTradition?: boolean;
    buildView: BuildView;
    pick: (option: BuildOption, free?: boolean) => Promise<void>;
    snapshot?: { search: string; tabSel: Record<string, string> };
  }
  let quickPicker = $state<QuickPicker | null>(null);
  let stashedPicker: { picker: QuickPicker; snapshot: { search: string; tabSel: Record<string, string> }; fallbackBuy?: { uuid: string; free: boolean } } | null = null;

  async function ensureBuildReady(): Promise<BuildView | null> {
    if (!ownTargetId) return null;
    if (!(await workshop.ensureOpen(ownTargetId))) return null;
    return workshop.api.view();
  }

  async function quickBuildCmd(cmd: BuildCommand): Promise<boolean> {
    if (!ownTargetId) return false;
    quickBusy = true;
    try {
      if (!(await workshop.ensureOpen(ownTargetId))) return false;
      const res = await workshop.api.command(cmd);
      if (!res.ok && res.error) actHint = res.error;
      return res.ok;
    } finally {
      quickBusy = false;
    }
  }

  function closeQuickPicker(skipFallback = false): void {
    if (stashedPicker && quickPicker?.kind === 'scroll-spell') {
      const back = stashedPicker;
      stashedPicker = null;
      if (!skipFallback && back.fallbackBuy) {
        void quickBuildCmd({ type: 'buy', uuid: back.fallbackBuy.uuid, free: back.fallbackBuy.free });
      }
      quickPicker = { ...back.picker, snapshot: back.snapshot };
      return;
    }
    stashedPicker = null;
    quickPicker = null;
  }

  async function toggleQuickAllTradition(value: boolean): Promise<void> {
    if (!quickPicker || quickPicker.request.what !== 'spell') return;
    const req = { ...$state.snapshot(quickPicker.request), allTradition: value } as BuildOptionsRequest;
    quickPicker = { ...quickPicker, request: req, allTradition: value, loading: true };
    await nextPaint();
    const options = await workshop.api.options(req);
    if (quickPicker && quickPicker.request.what === 'spell') {
      quickPicker = { ...quickPicker, options, loading: false };
    }
  }

  async function openSpellPicker(entry: SpellEntryView, rank: number, slot: number | null): Promise<void> {
    if (pickerOpening || !canBuildWorkshop) return;
    openingTarget = `spell:${entry.id}:${rank}:${slot ?? 'add'}`;
    try {
      await nextPaint();
      const build = await ensureBuildReady();
      if (!build) return;
      const buildEntry = build.spells.entries.find((e) => e.id === entry.id);
      const hasBook = entry.category === 'prepared' && Boolean(buildEntry?.book) && slot !== null && !entry.font;
      const request: BuildOptionsRequest = { what: 'spell', entryId: entry.id, rank, slot };
      await nextPaint();
      const options = await workshop.api.options(request);
      const title = `${entry.name}: ${rank === 0 ? 'чары' : `${rank} ранг`}${slot !== null ? ` · ячейка ${slot + 1}` : ''}`;
      quickPicker = {
        title,
        mode: 'spell',
        kind: 'spell',
        request,
        options,
        loading: false,
        showAllTradition: hasBook,
        allTradition: false,
        buildView: build,
        pick: async (option) => {
          const fromTrad = Boolean(quickPicker?.allTradition);
          closeQuickPicker(true);
          if (entry.category === 'prepared' && slot !== null) {
            await quickBuildCmd({ type: 'prepareSpell', entryId: entry.id, rank, slot, uuid: option.uuid, ...(fromTrad ? { fromTradition: true } : {}) });
          } else {
            await quickBuildCmd({ type: 'learnSpell', entryId: entry.id, uuid: option.uuid, rank: entry.category === 'spontaneous' ? rank : null });
          }
        },
      };
    } finally {
      openingTarget = null;
    }
  }

  async function openEquipmentPicker(): Promise<void> {
    if (pickerOpening || !canBuildWorkshop) return;
    openingTarget = 'equipment';
    try {
      await nextPaint();
      const build = await ensureBuildReady();
      if (!build) return;
      const request: BuildOptionsRequest = { what: 'equipment' };
      await nextPaint();
      const options = await workshop.api.options(request);
      const buy = async (option: BuildOption, free?: boolean): Promise<void> => {
        const spellSlot = option.summary['spellSlot'];
        if (typeof spellSlot === 'number' && Number.isFinite(spellSlot) && quickPicker) {
          stashedPicker = { picker: quickPicker, snapshot: quickPicker.snapshot ?? { search: '', tabSel: {} }, fallbackBuy: { uuid: option.uuid, free: free === true } };
          const sReq: BuildOptionsRequest = { what: 'scroll-spell', rank: spellSlot };
          quickPicker = {
            title: `${option.name}: какое заклинание`,
            mode: 'spell',
            kind: 'scroll-spell',
            request: sReq,
            options: [],
            loading: true,
            buildView: build,
            pick: async (spellOption) => {
              closeQuickPicker(true);
              await quickBuildCmd({ type: 'buy', uuid: option.uuid, free: free === true, spellUuid: spellOption.uuid });
              if (quickPicker) quickPicker = { ...quickPicker, buildView: await workshop.api.view() };
            },
          };
          const sOpts = await workshop.api.options(sReq);
          if (quickPicker?.kind === 'scroll-spell') quickPicker = { ...quickPicker, options: sOpts, loading: false };
          return;
        }
        await quickBuildCmd({ type: 'buy', uuid: option.uuid, free: free === true });
        if (quickPicker) quickPicker = { ...quickPicker, buildView: await workshop.api.view() };
      };
      quickPicker = { title: 'Купить снаряжение', mode: 'equipment', kind: 'equipment', request, options, loading: false, buildView: build, pick: buy };
    } finally {
      openingTarget = null;
    }
  }

  function quickPickerDetail(option: BuildOption, detail: BuilderDetail): void {
    void ui.openCard(option.name, { uuid: option.uuid }, detail);
  }

  /** «+11 (ШМА −5)» → 11: число, с которым бросается атака. */
  function variantValue(label: string): number | null {
    const match = /^\s*([+\-−]?)\s*(\d+)/.exec(label);
    if (!match) return null;
    return (match[1] === '-' || match[1] === '−' ? -1 : 1) * Number(match[2]);
  }

  // --- Монеты ---
  const COINS: { key: 'pp' | 'gp' | 'sp' | 'cp'; short: string; title: string }[] = [
    { key: 'pp', short: 'пм', title: 'Платиновые монеты' },
    { key: 'gp', short: 'зм', title: 'Золотые монеты' },
    { key: 'sp', short: 'см', title: 'Серебряные монеты' },
    { key: 'cp', short: 'мм', title: 'Медные монеты' },
  ];
  let coinsOpen = $state(false);
  function setCoin(key: 'pp' | 'gp' | 'sp' | 'cp', field: HTMLInputElement, before: number): void {
    const value = Number(field.value);
    if (!Number.isInteger(value) || value < 0) {
      field.value = String(before);
      return;
    }
    if (value !== before) run({ type: 'coins', coins: { [key]: value }, set: true });
  }

  // --- Переключатели и вещи ---

  let allTogglesOpen = $state(false);
  let animistEditing = $state(false);
  let animistPick = $state<string[]>([]);
  let animistPrimary = $state<string | null>(null);
  let bardCompId = $state('');
  let bardDcInput = $state('');
  let magusCascadeType = $state('force');
  let magusSsOpen = $state(false);
  let magusStrikeIdx = $state(0);
  let magusSpellKey = $state('');
  let magusMap = $state<0 | 1 | 2>(0);
  const CASCADE_TYPES = [
    ['force', 'Силовой'],
    ['acid', 'Кислота'],
    ['cold', 'Холод'],
    ['electricity', 'Электричество'],
    ['fire', 'Огонь'],
    ['mental', 'Ментальный'],
    ['poison', 'Яд'],
    ['sonic', 'Звук'],
    ['spirit', 'Духовный'],
    ['vitality', 'Жизненность'],
    ['void', 'Пустота'],
    ['bludgeoning', 'Дробящий'],
    ['piercing', 'Колющий'],
    ['slashing', 'Рубящий'],
    ['weapon-damage', 'Урон оружия'],
  ] as const;
  $effect(() => {
    void actorId;
    animistEditing = false;
    allTogglesOpen = false;
  });
  $effect(() => {
    if (animistEditing) return;
    const attuned = sheet?.animist?.attuned ?? [];
    animistPick = attuned.map((a) => a.slug);
    animistPrimary = attuned.find((a) => a.primary)?.slug ?? attuned[0]?.slug ?? null;
  });

  function setToggle(toggle: ToggleView, value: boolean, suboption: string | null = null): void {
    run({
      type: 'toggle',
      domain: toggle.domain,
      option: toggle.option,
      itemId: toggle.itemId,
      value,
      suboption: suboption ?? toggle.suboptions.find((item) => item.selected)?.value ?? null,
    });
  }

  function setCarry(item: ItemRowView, value: string): void {
    if (value.startsWith('affix:')) {
      const hostId = value.slice(6) || null;
      run({ type: 'affixItem', itemId: item.id, hostId });
      return;
    }
    const choice = item.carryChoices.find((option) => option.value === value);
    const command: EngineCommand | null =
      value === 'slot'
        ? { type: 'carry', itemId: item.id, carry: 'worn', inSlot: true }
        : value === 'held1'
          ? { type: 'carry', itemId: item.id, carry: 'held', hands: 1 }
          : value === 'held2'
            ? { type: 'carry', itemId: item.id, carry: 'held', hands: 2 }
            : value === 'worn'
              ? { type: 'carry', itemId: item.id, carry: 'worn', inSlot: false }
              : value === 'dropped'
                ? { type: 'carry', itemId: item.id, carry: 'dropped' }
                : value === 'stowed'
                  ? { type: 'carry', itemId: item.id, carry: 'stowed', containerId: choice?.containerId ?? null }
                  : null;
    if (command) run(command);
  }

  const CARRY: Record<string, string> = { worn: 'надето', held: 'в руках', stowed: 'в сумке', dropped: 'брошено' };
  const carryLabel = (item: ItemRowView): string => (item.carry === 'held' ? (item.freeHand ? 'надето (св. рука)' : item.hands === 2 ? 'в двух руках' : 'в руке') : item.carry === 'worn' ? (item.inSlot ? 'надето' : 'при себе') : CARRY[item.carry] ?? '');
  /** Расходники и боеприпасы: у них «потратил одно» прямо в строке. */
  const consumable = (item: { type: string }): boolean => item.type === 'consumable' || item.type === 'ammo';

  // --- Эффекты: повесить, снять, поменять значение ---
  let picking = $state(false);
  let pickerTab = $state<'condition' | 'effect' | 'affliction'>('condition');
  let actHint = $state('');
  $effect(() => {
    void actorId;
    void current;
    actHint = '';
    removePrompt = null;
    confirmActivation = null;
    investStaffFor = null;
  });
  const effectSkills = $derived((sheet?.skills ?? []).map((skill) => ({ slug: skill.slug, label: skill.label, lore: Boolean(skill.lore) })));
  function effectStep(effect: EffectView, delta: 1 | -1): void {
    if (effect.kind === 'condition' && effect.slug) run({ type: 'condition', slug: effect.slug, action: delta > 0 ? 'increase' : 'decrease' });
    else run({ type: 'effectValue', itemId: effect.id, delta });
  }
  function effectRemove(effect: EffectView): void {
    if (effect.kind === 'condition' && effect.slug) run({ type: 'condition', slug: effect.slug, action: 'remove' });
    else run({ type: 'removeItem', itemId: effect.id });
  }

  // У состояний значение уже в названии («Напуган 2»): второй раз его не пишем.
  const effectValue = (effect: EffectView): string => (effect.value !== null && !effect.name.trim().endsWith(String(effect.value)) ? ` ${effect.value}` : '');
  const PROF_GROUPS: { key: 'attack' | 'defense' | 'spell'; label: string }[] = [
    { key: 'attack', label: 'Владения · оружие' },
    { key: 'defense', label: 'Владения · доспехи' },
    { key: 'spell', label: 'Владения · колдовство' },
  ];
  /** Признак «атака» — первым: от него зависит штраф за множественную атаку. */
  const strikeTraits = (strike: SheetView['strikes'][number]): SheetView['strikes'][number]['traits'] =>
    strike.traits.some((trait) => trait.slug === 'attack') ? [...strike.traits].sort((a, b) => (a.slug === 'attack' ? -1 : b.slug === 'attack' ? 1 : 0)) : [{ slug: 'attack', label: 'атака', description: null }, ...strike.traits];
  const ACTION_GROUPS: { key: 'encounter' | 'exploration' | 'downtime' | 'passive'; label: string }[] = [
    { key: 'encounter', label: 'В бою' },
    { key: 'exploration', label: 'Исследование' },
    { key: 'downtime', label: 'Отдых' },
    { key: 'passive', label: 'Свойства' },
  ];
</script>

<svelte:window onresize={updateRightAlert} />

{#if problem}<p class="warn small recount">{problem}</p>{/if}
{#if !own && building && workshop.working && !working}<p class="small recount mine-note">{workshop.working}</p>{/if}
{#if !own && heroSync.locked}<p class="small recount mine-note">{WAIT_TEXT}</p>{/if}
{#if !own && heroSync.notice}<p class="small recount mine-note">{heroSync.notice} <button class="plain-link" onclick={() => (heroSync.notice = '')}>скрыть</button></p>{/if}
{#if !own && game.binding?.actor && connection.status !== 'online' && heroSync.currentOwn}
  <p class="dim small recount">Нет связи: правки ложатся в копию героя на телефоне. При встрече копии сверятся, разошлись — выберет Ведущий.</p>
{/if}
{#if unbound && sheet}
  <p class="dim small unbound">Ведущий отвязал телефон от персонажа — показан последний лист. Сам герой — в «Героях».</p>
{/if}
{#if !own && !game.binding?.actor && !sheet}
  <div class="empty">
    <p class="big">Ведущий ещё не выбрал, чей лист показывать.</p>
    <p class="dim">Попроси его: в Ложе экран «Связь» → твой телефон → персонаж.</p>
  </div>
{:else if !sheet}
  <div class="empty"><p class="dim">Лист загружается…</p></div>
{:else}
  <div class="sheet">
    <!-- Шапка по концепту «A в цветах B»: имя золотом, класс/уровень/родословная и героизм рядом,
         слева от ОЗ — кнопка «Конструктор» (для своих героев), ОЗ крупно справа, тонкая полоска здоровья. -->
    <header class="hero">
      <div class="who">
        {#if onback}
          <button type="button" class="back-btn" aria-label="К списку героев" title="К списку героев" onclick={onback}>←</button>
        {/if}
        <ItemIcon img={sheet.img} kind="character" size={40} />
        <div class="names">
          <h1>{sheet.name}</h1>
          <div class="sub-row">
            <span class="sub">{heroLine}</span>
            {#if sheet.heroPoints}
              <span class="hero-points" use:flash={fresh['heroPoints']} title="Долгое нажатие — переключить несгораемое очко">
                Героизм
                {#each Array.from({ length: sheet.heroPoints.max }, (_, i) => i + 1) as pip (pip)}
                  <button
                    class="pip"
                    class:on={pip <= hero}
                    class:perm={pip <= heroPerm}
                    disabled={!editable}
                    aria-label="Очко героизма {pip}{pip <= heroPerm ? ' (несгораемое)' : ''}"
                    use:longpress={editable ? () => togglePermanentHero(pip) : undefined}
                    onclick={() => setHero(pip)}
                  ></button>
                {/each}
              </span>
            {/if}
          </div>
        </div>
        {#if onexportpdf && sheet.type === 'character' && !sheet.masterId && !building}
          <button type="button" class="pdf-btn" title="Экспорт листа в PDF" aria-label="Экспорт листа в PDF" onclick={onexportpdf}>PDF</button>
        {/if}
        {#if ontoggleBuild && sheet.type === 'character'}
          <button class="build-toggle" class:active={building} disabled={openingBuilder} aria-pressed={building} onclick={() => ontoggleBuild?.(current)}>
            {#if openingBuilder}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}{building ? 'Лист' : 'Конструктор'}{/if}
          </button>
        {/if}
        {#if sheet.hp}
          <!-- Нажатие на здоровье — правка ОЗ и временных ОЗ. -->
          <button class="hp" use:flash={fresh['hp']} aria-label="Очки здоровья: изменить" onclick={() => (hpOpen = !hpOpen)}>
            <span class="hp-numbers">
              <span class="hp-value" class:low={shownHpShare <= 0.25}>{shownHp}</span><span class="hp-max">/{sheet.hp.max}</span>{#if shownTemp > 0}<span class="hp-temp">+{shownTemp}</span>{/if}{#if hpDragPreview && hpDragPreview.delta !== 0}<span class="hp-delta" class:hurt={hpDragPreview.delta < 0} class:heal={hpDragPreview.delta > 0}>{hpDragPreview.delta > 0 ? `+${hpDragPreview.delta}` : `−${Math.abs(hpDragPreview.delta)}`}</span>{/if}
            </span>
            <span class="hp-label">ОЗ</span>
          </button>
        {/if}
      </div>
      {#if sheet.hp}
        <div class="bar-wrap" bind:this={hpBarEl}>
          <div class="bar"><div class="fill" class:dragging={Boolean(hpDragPreview || hpPending)} class:low={shownHpShare <= 0.25} class:mid={shownHpShare > 0.25 && shownHpShare <= 0.5} style="width: {shownHpShare * 100}%"></div></div>
          {#if editable && sheet.hp.max > 0}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <span
              class="hp-thumb-hit"
              class:dragging={Boolean(hpDragPreview)}
              style="left: {(hpDragPreview ? hpDragPreview.ratio : shownHpShare) * 100}%"
              role="slider"
              tabindex={0}
              aria-label="Перетянуть, чтобы изменить ОЗ (влево сначала сгорают временные ОЗ)"
              aria-valuemin={0}
              aria-valuemax={sheet.hp.max}
              aria-valuenow={shownHp}
              onpointerdown={startHpDrag}
              onpointermove={moveHpDrag}
              onpointerup={endHpDrag}
              onpointercancel={cancelHpDrag}
            >
              <span class="hp-thumb"></span>
            </span>
          {/if}
        </div>
      {/if}
      {#if companionTabs}
        <div class="companion-tabs" aria-label="Хозяин и спутники">
          {#each companionTabs.items as comp (comp.id)}
            <button
              type="button"
              class="comp-tab"
              class:active={sheet.id === comp.id}
              onclick={() => companionTabs.select(comp.id)}
            >{comp.name}</button>
          {/each}
        </div>
      {/if}
    </header>

    {#if hpOpen && sheet.hp}
      <!-- Игрок сам снимает и возвращает себе ОЗ: сколько — в поле, «−» урон, «+» лечение. -->
      <div class="temp-row">
        <span>ОЗ</span>
        <button class="step" aria-label="Урон" disabled={!editable} onclick={() => changeHp(-1)}>−</button>
        <input type="text" inputmode="numeric" bind:value={hpAmount} aria-label="Сколько очков здоровья" onkeydown={(event) => event.key === 'Enter' && setHpExact()} />
        <button class="step" aria-label="Лечение" disabled={!editable} onclick={() => changeHp(1)}>+</button>
        <button class="step set-hp" disabled={!editable} onclick={setHpExact} title="Задать точное значение ОЗ">Задать</button>
      </div>
      <div class="temp-row">
        <span>Временные ОЗ</span>
        <button class="step" aria-label="Меньше" disabled={!editable || temp <= 0} onclick={() => setTemp(temp - 1)}>−</button>
        <input type="text" inputmode="numeric" value={temp} disabled={!editable} aria-label="Временные ОЗ" onchange={(event) => setTemp(Number(event.currentTarget.value))} />
        <button class="step" aria-label="Больше" disabled={!editable} onclick={() => setTemp(temp + 1)}>+</button>
        {#if temp > 0}<button class="step" aria-label="Снять временные ОЗ" disabled={!editable} onclick={() => setTemp(0)}>×</button>{/if}
      </div>
    {/if}

    {#if building && builder}
      <div class="builder-host">
        {@render builder()}
      </div>
    {:else}
    {#if hasStatus}
      <div class="status" use:flash={fresh['effects']}>
        <span class="chips">
          {#if sheet.dying && sheet.dying.value > 0}<button type="button" class="chip bad" onclick={() => openVitalCondition('dying')}>При смерти {sheet.dying.value}</button>{/if}
          {#if sheet.wounded && sheet.wounded.value > 0}<button type="button" class="chip warn" onclick={() => openVitalCondition('wounded')}>Ранен {sheet.wounded.value}</button>{/if}
          {#if sheet.doomed && sheet.doomed.value > 0}<button type="button" class="chip bad" onclick={() => openVitalCondition('doomed')}>Обречён {sheet.doomed.value}</button>{/if}
          {#each conditions as condition (condition.id)}
            <button class="chip" onclick={() => effectCard(condition)}>{condition.name}{effectValue(condition)}</button>
          {/each}
        </span>
      </div>
    {/if}

    {#if !own}
      <TargetBar />
    {/if}

    <div class="tabs-wrap">
      <nav class="tabs" aria-label="Разделы листа" bind:this={tabsNav} onscroll={updateRightAlert}>
        {#each tabs as item (item.id)}
          <button class="tab" class:active={current === item.id} onclick={() => open(item.id)}>
            {item.label}{#if changedTabs.has(item.id) || (item.id === 'effects' && hasDueAffliction && current !== 'effects')}<span class="dot"></span>{/if}
          </button>
        {/each}
      </nav>
      {#if rightAlertTab}
        <button class="tabs-alert" aria-label="Новые оповещения справа" onclick={() => rightAlertTab && open(rightAlertTab)}>! →</button>
      {/if}
    </div>

    <section class="content" use:swipeTabs={{ onprev: () => stepTab(-1), onnext: () => stepTab(1) }}>
      {#if current === 'main'}
        <!-- «Главное»: КБ, Восприятие, Скорость крупно; спасброски ниже; атрибуты 6 в ряд, ключевой — золотом. -->
        <div class="trio">
          {#if sheet.ac}
            <button class="cell" use:flash={fresh['ac']} onclick={() => stat(sheet.ac!, 'Класс брони', true)}>
              <span class="cell-label">КБ{#if sheet.ac.armor}{@render dots(sheet.ac.armor.rank, sheet.ac.armor.rankLabel)}{/if}</span>
              <span class="cell-value big-value">{sheet.ac.value}</span>
            </button>
          {/if}
          {#if sheet.perception}
            <button class="cell" use:flash={fresh['perception']} use:longpress={() => stat(sheet.perception!, 'Восприятие', false, null, true)} onclick={() => stat(sheet.perception!, 'Восприятие')}>
              <span class="cell-label">Восприятие</span><span class="cell-value big-value">{signed(sheet.perception.value)}</span>
            </button>
          {/if}
          {#if sheet.speeds.length}
            <div class="cell" use:flash={fresh['speeds']}>
              <span class="cell-label">Скорость</span><span class="cell-value big-value">{sheet.speeds[0]!.value}<small>&nbsp;фт</small></span>
            </div>
          {/if}
        </div>
        <div class="trio">
          {#each sheet.saves as save, i (save.slug)}
            <button class="cell" use:flash={fresh[`saves.${i}`]} use:longpress={() => stat(save, save.label, false, null, true)} onclick={() => stat(save)}>
              <span class="cell-label">{save.label}</span><span class="cell-value">{signed(save.value)}</span>
            </button>
          {/each}
        </div>
        {#if sheet.savesNote}<p class="dim small note">{sheet.savesNote}</p>{/if}
        <div class="attrs" aria-label="Атрибуты">
          {#each sheet.abilities as ability (ability.slug)}
            <div class="attr" class:key={ability.key} title={ability.label}>
              <span class="attr-label">{ability.short.toLocaleUpperCase('ru')}</span><span class="attr-value">{signed(ability.mod)}{#if ability.partial}<span class="partial-up" title="Половинчатое повышение">↑</span>{/if}</span>
            </div>
          {/each}
        </div>
        {#if sheet.ac?.armor}
          <div class="fact"><span class="fact-label">Доспех</span><span class="fact-value">{sheet.ac.armor.label}</span>{@render dots(sheet.ac.armor.rank, sheet.ac.armor.rankLabel)}</div>
        {/if}
        {#each sheet.classDCs as dc (dc.slug)}
          <button class="fact" onclick={() => stat(dc, dc.label, true)}><span class="fact-label">КС: {dc.label}</span><span class="fact-value strong">{dc.dc ?? 10 + dc.value}</span>{#if dc.rank}{@render dots(dc.rank, dc.rankLabel ?? '')}{/if}</button>
        {/each}
        {#if sheet.shield}
          {@const crafting = sheet.skills.find((s) => s.slug === 'crafting')}
          <div class="fact" use:flash={fresh['shield']}>
            <span class="fact-label">Щит</span>
            <span class="fact-value">
              {sheet.shield.name} · КБ +{sheet.shield.ac}{sheet.shield.raised ? ' (поднят)' : ''} · твёрдость {sheet.shield.hardness} · прочность {sheet.shield.hp.value}/{sheet.shield.hp.max}{sheet.shield.destroyed ? ' · уничтожен' : sheet.shield.broken ? ' · сломан' : ''}
            </span>
            {#if editable && sheet.shield.hp.value < sheet.shield.hp.max && !sheet.shield.destroyed}
              <button class="mini" class:on={repairOpen} onclick={() => (repairOpen = !repairOpen)}>Починить</button>
            {/if}
          </div>
          {#if repairOpen && editable && sheet.shield.hp.value < sheet.shield.hp.max && !sheet.shield.destroyed}
            <div class="repair-bar">
              {#if crafting && actorId}
                <button class="mini" onclick={() => void rollFlow.startSpecialRoll(actorId, 'repair-shield', { itemId: sheet.shield!.itemId, dc: sheet.shield!.repairDc }, isOffline)}>Ремесло КС {sheet.shield.repairDc}</button>
              {/if}
              <button class="mini" aria-label="Уменьшить ОЗ щита" disabled={working} onclick={() => run({ type: 'repairShield', itemId: sheet.shield!.itemId!, mode: 'delta', delta: -1 })}>−</button>
              <button class="mini" aria-label="Увеличить ОЗ щита" disabled={working} onclick={() => run({ type: 'repairShield', itemId: sheet.shield!.itemId!, mode: 'delta', delta: 1 })}>+</button>
              <button class="mini" disabled={working} onclick={() => run({ type: 'repairShield', itemId: sheet.shield!.itemId!, mode: 'full' })}>Полностью</button>
            </div>
          {/if}
        {/if}
        {#if sheet.perception?.senses.length}<div class="fact"><span class="fact-label">Чувства</span><span class="fact-value">{sheet.perception.senses.join(', ')}</span></div>{/if}
        {#if sheet.speeds.length > 1}<div class="fact"><span class="fact-label">Скорости</span><span class="fact-value">{sheet.speeds.map((speed) => `${speed.label} ${speed.value} фт`).join(', ')}</span></div>{/if}
        {#if sheet.languages.length}<div class="fact"><span class="fact-label">Языки</span><span class="fact-value">{sheet.languages.join(', ')}</span></div>{/if}
        {#if sheet.immunities.length}<div class="fact"><span class="fact-label">Иммунитеты</span><span class="fact-value">{sheet.immunities.join(', ')}</span></div>{/if}
        {#if sheet.resistances.length}<div class="fact"><span class="fact-label">Сопротивления</span><span class="fact-value">{sheet.resistances.join(', ')}</span></div>{/if}
        {#if sheet.weaknesses.length}<div class="fact"><span class="fact-label">Слабости</span><span class="fact-value">{sheet.weaknesses.join(', ')}</span></div>{/if}
        <!-- Владения — в две колонки, у всех число (п. 3); нетренированные бледнее. -->
        {#each PROF_GROUPS as group (group.key)}
          {@const list = sheet.proficiencies.filter((item) => item.group === group.key && (group.key !== 'spell' || item.rank > 0))}
          {#if list.length}
            <h3>{group.label}</h3>
            <div class="profs">
              {#each list as proficiency, index (index)}
                <div class="prof" class:untrained={proficiency.rank === 0}>
                  <span>{proficiency.label}</span>
                  <span class="prof-value">{@render dots(proficiency.rank, proficiency.rankLabel)}{#if proficiency.value !== null}<b>{signed(proficiency.value)}</b>{/if}</span>
                </div>
              {/each}
            </div>
          {/if}
        {/each}
      {:else if current === 'actions'}
        {#if actorId}
          <div class="actions-top-bar">
            <button type="button" class="basic-actions-btn" onclick={() => void rollFlow.openBasicActions(actorId, isOffline)}>
              ⚔ Базовые действия…
            </button>
          </div>
        {/if}

        {#if sheet.thaumaturge?.isThaumaturge && editable && actorId}
          {@const th = sheet.thaumaturge}
          <div class="special-card">
            <div class="special-head">
              <b>Тауматург · {th.esotericSkill.label} {signed(th.esotericSkill.mod)}</b>
              {#if th.activeExploit}
                <button type="button" class="mini" onclick={() => void run({ type: 'clearExploit' })}>Сбросить</button>
              {/if}
            </div>
            {#if th.critFailOffGuard}
              <div class="small" style="color: var(--danger, #f27c7c)">
                ⚠ Застигнут врасплох до начала следующего хода (критический провал ЭУ).
              </div>
            {/if}
            {#if th.activeExploit}
              {@const ev = th.activeExploit}
              <div class="dim small">
                Добыча: <b>{ev.targetName}</b> ·
                {ev.kind === 'mortal' ? 'Смертельная слабость' : 'Личная антитеза'} (+{ev.value})
                {#if ev.weaknesses.length}
                  · Слабости: {ev.weaknesses.map((w) => `${w.label} ${w.value}`).join(', ')}
                {:else}
                  · Природных слабостей нет
                {/if}
              </div>
            {/if}
            <div class="craft-card-actions">
              <button
                type="button"
                class="mini"
                disabled={!game.targets.length || game.targets[0] === actorId}
                onclick={() => game.targets[0] && void rollFlow.startSpecialRoll(actorId, 'exploit-vulnerability', { targetId: game.targets[0], prefer: 'auto' }, isOffline)}
              >
                🔍 Эксплуатировать уязвимость
              </button>
              {#if th.activeExploit && th.activeExploit.weaknesses.length > 0}
                <button type="button" class="mini" onclick={() => void run({ type: 'switchExploitKind', kind: th.activeExploit!.kind === 'mortal' ? 'antithesis' : 'mortal' })}>
                  {th.activeExploit.kind === 'mortal' ? 'На антитезу' : 'На слабость'}
                </button>
              {/if}
            </div>
            {#if th.hasEsotericWarden || th.esotericWardenActive || th.implements.some((i) => i.hasToggle || (th.hasIntensify && i.hasIntensify))}
              <div class="craft-chips" style="margin-top:6px">
                {#if th.hasEsotericWarden || th.esotericWardenActive}
                  <button
                    type="button"
                    class="mini"
                    class:on={th.esotericWardenActive}
                    onclick={() => void run({ type: 'thaumaturgeImplement', slug: 'esoteric-warden', mode: 'toggle' })}
                  >
                    Эзотерическая защита
                  </button>
                {/if}
                {#each th.implements as impl (impl.slug)}
                  {#if impl.hasToggle}
                    <button type="button" class="mini" class:on={impl.active} onclick={() => void run({ type: 'thaumaturgeImplement', slug: impl.slug, mode: 'toggle' })}>
                      {impl.name}
                    </button>
                  {/if}
                  {#if th.hasIntensify && impl.hasIntensify}
                    <button type="button" class="mini" class:on={impl.intensifyActive} onclick={() => void run({ type: 'thaumaturgeImplement', slug: impl.slug, mode: 'intensify' })}>
                      Усилить ({impl.name})
                    </button>
                  {/if}
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if sheet.animist?.isAnimist && editable}
          {@const ani = sheet.animist}
          {@const primApp = ani.attuned.find((a) => a.primary) ?? ani.attuned[0] ?? null}
          {@const allLoreSkills = [...new Set(ani.attuned.flatMap((a) => a.skills))]}
          <div class="special-card">
            <div class="special-head">
              <b>Анимист · Явления ({ani.attuned.length}/{ani.maxAttuned})</b>
              <button
                type="button"
                class="mini"
                onclick={() => {
                  if (!animistEditing) {
                    animistPick = ani.attuned.map((a) => a.slug);
                    animistPrimary = ani.attuned.find((a) => a.primary)?.slug ?? animistPick[0] ?? null;
                  }
                  animistEditing = !animistEditing;
                }}
              >
                {animistEditing ? 'Готово' : 'Сонастройка'}
              </button>
            </div>
            {#if ani.attuned.length}
              <div class="craft-chips">
                {#each ani.attuned as app (app.slug)}
                  <button
                    type="button"
                    class="mini"
                    class:on={app.primary}
                    onclick={() => void run({ type: 'animistPrimary', slug: app.slug })}
                  >
                    {app.primary ? '★ ' : ''}{app.name}
                  </button>
                {/each}
              </div>
              {#if primApp}
                <div class="dim small" style="margin-top:4px">
                  Основное явление: <b>{primApp.name}</b>{#if primApp.vesselSpellName} · сосудное: {primApp.vesselSpellName}{/if}{#if allLoreSkills.length} · знания: {allLoreSkills.join(', ')}{/if}
                </div>
              {/if}
            {:else}
              <div class="dim small">Явления не выбраны — нажми «Сонастройка».</div>
            {/if}
            {#if animistEditing}
              <div class="ani-pick">
                {#each ani.available as cat (cat.slug)}
                  {@const picked = animistPick.includes(cat.slug)}
                  <div class="ani-opt-row">
                    <label class="ani-opt">
                      <input
                        type="checkbox"
                        checked={picked}
                        disabled={!picked && animistPick.length >= ani.maxAttuned}
                        onchange={(e) => {
                          if (e.currentTarget.checked) {
                            animistPick = [...animistPick, cat.slug].slice(0, ani.maxAttuned);
                            if (!animistPrimary) animistPrimary = cat.slug;
                          } else {
                            animistPick = animistPick.filter((s) => s !== cat.slug);
                            if (animistPrimary === cat.slug) animistPrimary = animistPick[0] ?? null;
                          }
                        }}
                      />
                      <span>{cat.name}</span>
                    </label>
                    {#if picked}
                      <button
                        type="button"
                        class="mini"
                        class:on={animistPrimary === cat.slug}
                        onclick={() => (animistPrimary = cat.slug)}
                      >
                        {animistPrimary === cat.slug ? '★ Основное' : 'Основным'}
                      </button>
                    {/if}
                  </div>
                {/each}
                <div class="craft-card-actions" style="margin-top:4px">
                  <button
                    type="button"
                    class="mini on"
                    onclick={() => {
                      const nextPrimary = animistPrimary && animistPick.includes(animistPrimary) ? animistPrimary : (animistPick[0] ?? null);
                      void run({ type: 'animistAttune', slugs: animistPick, primary: nextPrimary });
                      animistEditing = false;
                    }}
                  >
                    Сохранить
                  </button>
                  <button type="button" class="mini" onclick={() => (animistEditing = false)}>Отмена</button>
                </div>
              </div>
            {/if}
          </div>
        {/if}

        {#if editable && sheet.bard?.isBard}
          {@const bd = sheet.bard}
          {@const selComp = bd.compositions.find((c) => c.spellId === bardCompId) ?? bd.compositions[0] ?? null}
          <div class="special-card">
            <div class="special-head">
              <div>
                <b>Бард · Композиции</b>
                <div class="dim small">ОФ {bd.focusValue}/{bd.focusMax}{#if bd.activeComposition} · активно: {bd.activeComposition}{/if}</div>
              </div>
            </div>
            {#if bd.hasLingering && bd.compositions.length}
              <div class="craft-card-actions" style="margin-top:6px;flex-wrap:wrap;gap:6px">
                <select value={selComp?.spellId ?? ''} onchange={(e) => (bardCompId = e.currentTarget.value)}>
                  {#each bd.compositions as comp (comp.spellId)}<option value={comp.spellId}>{comp.name}</option>{/each}
                </select>
                <label class="dim small">КС <input type="number" style="width:52px" bind:value={bardDcInput} placeholder="авто" /></label>
                <button
                  type="button"
                  class="mini on"
                  disabled={!selComp || working}
                  onclick={() => {
                    if (!selComp) return;
                    const parsed = Number(bardDcInput);
                    void run({
                      type: 'bardLingering',
                      spellId: selComp.spellId,
                      dc: Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : undefined,
                      ...(!isOffline && game.targets.length ? { targetIds: game.targets.filter((id) => id && id !== actorId) } : {}),
                    });
                  }}
                >
                  Затяжная (◇)
                </button>
              </div>
            {/if}
          </div>
        {/if}
        {#if editable && sheet.magus?.isMagus}
          {@const mg = sheet.magus}
          {@const eligibleStrikes = sheet.strikes
            .map((st, idx) => ({ st, idx }))
            .filter(({ st }) => st.melee || mg.isStarlitSpan)}
          {@const selectedStrike = eligibleStrikes.find((e) => e.idx === magusStrikeIdx) ?? eligibleStrikes.find((e) => e.st.ready) ?? eligibleStrikes[0] ?? null}
          {@const chosenSpell = mg.spellstrikeSpells.find((sp) => `${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}` === magusSpellKey) ?? mg.spellstrikeSpells[0] ?? null}
          {@const effectiveCascade = mg.cascadeDamageType || mg.lastSpell?.damageTypes[0] || magusCascadeType}
          {@const cascadeTypeLabel = CASCADE_TYPES.find(([v]) => v === mg.cascadeDamageType)?.[1] ?? mg.cascadeDamageType ?? ''}
          <div class="magus-bar">
            <div class="magus-bar-row">
              {#if !mg.charged}
                <button type="button" class="mini on" disabled={working} onclick={() => void run({ type: 'magusRecharge' })}>Перезарядить (◆)</button>
              {:else}
                <button
                  type="button"
                  class="mini"
                  class:on={magusSsOpen}
                  disabled={working || !eligibleStrikes.length || !mg.spellstrikeSpells.length}
                  onclick={() => (magusSsOpen = !magusSsOpen)}
                >
                  Зачарованный удар (◆◆)
                </button>
              {/if}
              <span class="spacer"></span>
              {#if mg.inCascade}
                <span class="magus-chip on" title="Сопротивление урону от заклинаний: {mg.cascadeResistance}">
                  Каскад +{mg.cascadeBonusDamage}{cascadeTypeLabel ? ` ${cascadeTypeLabel.toLowerCase()}` : ''}
                </span>
                {#if mg.cascadeToggle}
                  {@const ct = mg.cascadeToggle}
                  <label class="magus-toggle">
                    <input
                      type="checkbox"
                      checked={ct.checked}
                      disabled={working}
                      onchange={(e) => void run({ type: 'toggle', domain: ct.domain, option: ct.option, itemId: ct.itemId, value: e.currentTarget.checked })}
                    />
                    <span>{ct.label}</span>
                  </label>
                {/if}
                <button type="button" class="mini danger magus-exit" title="Выйти из Арканного каскада" disabled={working} onclick={() => void run({ type: 'magusCascade', action: 'exit' })}>✕</button>
              {:else}
                <select class="magus-sel" aria-label="Стихия Арканного каскада" value={effectiveCascade} onchange={(e) => (magusCascadeType = e.currentTarget.value)}>
                  {#each CASCADE_TYPES as [val, label] (val)}<option value={val}>{label}</option>{/each}
                </select>
                <button type="button" class="mini" class:on={mg.freeCascadeAvailable} disabled={working} onclick={() => void run({ type: 'magusCascade', action: 'enter', damageType: effectiveCascade })}>
                  Каскад ({mg.freeCascadeAvailable ? '◇' : '◆'})
                </button>
              {/if}
            </div>
            {#if magusSsOpen && mg.charged}
              <div class="magus-ss-row">
                <select aria-label="Оружие" value={selectedStrike?.idx ?? 0} onchange={(e) => (magusStrikeIdx = Number(e.currentTarget.value))}>
                  {#each eligibleStrikes as { st, idx } (st.slug + ':' + idx)}<option value={idx}>{st.label}{st.ready ? '' : ' (не в руках)'}</option>{/each}
                </select>
                <select class="magus-spell-sel" aria-label="Заклинание" value={chosenSpell ? `${chosenSpell.entryId}:${chosenSpell.itemId}:${chosenSpell.slotIndex ?? ''}` : ''} onchange={(e) => (magusSpellKey = e.currentTarget.value)}>
                  {#each mg.spellstrikeSpells as sp (`${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}`)}
                    <option value={`${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}`}>
                      {sp.name} ({sp.cantrip ? 'чары' : `${sp.rank} р.`}{sp.sourceLabel ? ` · ${sp.sourceLabel}` : ''} · {sp.kind === 'attack' ? 'атака' : 'спасбр.'}{sp.isArea && mg.hasExpansive ? ' · обл.' : ''})
                    </option>
                  {/each}
                </select>
                <select aria-label="Номер атаки" bind:value={magusMap}>
                  <option value={0}>1-я</option>
                  <option value={1}>2-я</option>
                  <option value={2}>3-я</option>
                </select>
                <button
                  type="button"
                  class="mini on"
                  disabled={!chosenSpell || !selectedStrike || !actorId || working}
                  onclick={() => {
                    if (!chosenSpell || !selectedStrike || !actorId) return;
                    void rollFlow.startMagusSpellstrike(
                      actorId,
                      {
                        strikeIndex: selectedStrike.idx,
                        entryId: chosenSpell.itemCast ? null : chosenSpell.entryId,
                        spellId: chosenSpell.itemId,
                        rank: chosenSpell.rank,
                        slotIndex: chosenSpell.slotIndex,
                        map: magusMap,
                        ...(chosenSpell.itemCast ? { itemCast: chosenSpell.itemCast } : {}),
                      },
                      isOffline,
                    );
                    magusSsOpen = false;
                  }}
                >
                  Ударить!
                </button>
                <button type="button" class="mini" onclick={() => (magusSsOpen = false)}>✕</button>
              </div>
            {/if}
          </div>
        {/if}

        {#if sheet.toggles.length}
          {@const activeCount = sheet.toggles.filter((t) => t.checked).length}
          <div class="toggles-collapse">
            <button type="button" class="toggles-head-btn" aria-expanded={allTogglesOpen} onclick={() => (allTogglesOpen = !allTogglesOpen)}>
              <span>Переключатели{#if activeCount > 0} <span class="dim small">· {activeCount} вкл.</span>{/if}</span>
              <span class="toggles-arrow">{allTogglesOpen ? '▾' : '▸'}</span>
            </button>
            {#if allTogglesOpen}
              <div class="toggles-full-list">
                {#each sheet.toggles as toggle, ti (`${toggle.domain}:${toggle.option}:${toggle.itemId ?? ''}:${ti}`)}
                  <div class="toggle-line">
                    <label class="toggle">
                      <input type="checkbox" checked={toggle.checked} disabled={!toggle.enabled || !editable || working} onchange={(event) => setToggle(toggle, event.currentTarget.checked)} />
                      <span>{toggle.label}{#if toggle.detail} <span class="dim small">({toggle.detail})</span>{/if}</span>
                    </label>
                    {#if toggle.suboptions.length}
                      <select value={toggle.suboptions.find((option) => option.selected)?.value ?? ''} disabled={!editable || working} onchange={(event) => setToggle(toggle, toggle.checked, event.currentTarget.value)}>
                        {#each toggle.suboptions as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
                      </select>
                    {/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if sheet.strikes.length}
          <div class="strikes-head"><h3>Удары</h3><span class="attack-cols"><span>1-я</span><span>2-я</span><span>3-я</span></span></div>
          {#each sheet.strikes as strike, i (strike.slug + i)}
            {@const ac = strike.ammoControl}
            {@const selectedOpt = ac ? (ac.options.find((o) => o.id === ac.selectedAmmoId) ?? ac.options[0] ?? null) : null}
            {@const outOfAmmoStrict = Boolean(ac?.strict && (ac.unloaded || !selectedOpt || (selectedOpt.uses ? selectedOpt.uses.value <= 0 : selectedOpt.quantity <= 0)))}
            {@const attackDisabled = strike.fallen || strike.outOfStock || outOfAmmoStrict}
            <div class="strike" class:unready={!strike.ready || strike.outOfStock} use:flash={fresh[`strikes.${i}`]}>
              <div class="strike-top">
                <button class="strike-head" onclick={() => card(strike.label, strike.itemId)}>
                  <span class="strike-name">{strike.label}{#if strike.isBomb} <span class="dim small">· {strike.quantity ?? 0} шт.</span>{/if}</span>
                  <span class="strike-rank">{#if strike.rank !== null && strike.rank !== undefined}{@render dots(strike.rank, strike.rankLabel ?? '')} {strike.rankLabel ?? ''}{/if}{#if strike.outOfStock}<span class="unready-tag"> · закончились</span>{:else if outOfAmmoStrict}<span class="unready-tag"> · не заряжено</span>{:else if !strike.ready}<span class="unready-tag"> · не в руках</span>{/if}</span>
                </button>
                <!-- Три кнопки атаки одним блоком: итог — в окне броска. -->
                <span class="attacks">
                  {#each strike.variants.slice(0, 3) as variant, v (v)}
                    {@const value = variantValue(variant)}
                    <button class="attack" class:first={v === 0} disabled={value === null || !actorId || attackDisabled} use:longpress={() => value !== null && actorId && !attackDisabled && void rollFlow.startRoll(actorId, { kind: 'strike', strike: strike.slug, itemId: strike.itemId, variant: v as 0 | 1 | 2 }, { offline: isOffline, forceDialog: true })} onclick={() => value !== null && actorId && !attackDisabled && void rollFlow.startRoll(actorId, { kind: 'strike', strike: strike.slug, itemId: strike.itemId, variant: v as 0 | 1 | 2 }, { offline: isOffline })}>{value === null ? variant : signed(value)}</button>
                  {/each}
                </span>
              </div>
              {#if strike.gearLabels?.length}<div class="small" style="max-width:100%;overflow-wrap:anywhere">{strike.gearLabels.join(' · ')}</div>{/if}
              {#if ac}
                <div class="ammo-bar">
                  {#if ac.options.length > 0}
                    <select
                      class="ammo-select"
                      aria-label="Боеприпасы для {strike.label}"
                      value={ac.selectedAmmoId ?? ''}
                      disabled={!editable || working}
                      onchange={(e) => strike.itemId && run({ type: 'selectAmmo', weaponId: strike.itemId, ammoId: e.currentTarget.value || null })}
                    >
                      {#each ac.options as opt (opt.id)}
                        {@const amt = opt.uses && opt.uses.max > 0 ? `${opt.uses.value}/${opt.uses.max}` : String(opt.quantity)}
                        <option value={opt.id}>{opt.name} ({amt}{opt.special ? ' · особой' : ''})</option>
                      {/each}
                    </select>
                  {:else}
                    <span class="bad-text small">Нет патронов</span>
                  {/if}
                  {#if ac.capacity && ac.capacity > 1}
                    <span class="dim small ammo-chambers">Заряды: {ac.loaded ?? 0}/{ac.capacity}</span>
                  {/if}
                  {#if (ac.unloaded || (ac.capacity && ac.capacity > 1 && (ac.loaded ?? 0) < ac.capacity)) && strike.itemId}
                    <button
                      type="button"
                      class="mini"
                      disabled={!editable || working}
                      onclick={() => run({ type: 'reloadWeapon', weaponId: strike.itemId! })}
                    >{ac.needsMagazineSwap ? `↻ Сменить магазин (${ac.reload})` : `↻ Перезарядить (${ac.reload})`}</button>
                  {/if}
                </div>
              {/if}
              <div class="strike-bottom">
                <span class="trait-line">
                  {#each strikeTraits(strike) as trait, ti (trait.slug + ':' + ti)}
                    {#if ti > 0}{' · '}{/if}<span class="trait" title={traitText(trait)}>{trait.label.toLocaleLowerCase('ru')}</span>
                  {/each}
                </span>
                {#if strike.damage}
                  <span class="damage-actions">
                    <button class="damage-roll" use:longpress={() => actorId && void rollFlow.startRoll(actorId, { kind: 'damage', strike: strike.slug, itemId: strike.itemId, critical: false }, { offline: isOffline, forceDialog: true })} onclick={() => actorId && void rollFlow.startRoll(actorId, { kind: 'damage', strike: strike.slug, itemId: strike.itemId, critical: false }, { offline: isOffline })}>{strike.damage}</button>
                    <button class="damage-roll crit" use:longpress={() => actorId && void rollFlow.startRoll(actorId, { kind: 'damage', strike: strike.slug, itemId: strike.itemId, critical: true }, { offline: isOffline, forceDialog: true })} onclick={() => actorId && void rollFlow.startRoll(actorId, { kind: 'damage', strike: strike.slug, itemId: strike.itemId, critical: true }, { offline: isOffline })}>Крит</button>
                  </span>
                {/if}
              </div>
            </div>
          {/each}
        {/if}
        {#if sheet.itemActivations.length}
          {@const orderedActivations = [...sheet.itemActivations].sort((a, b) => Number(b.ready) - Number(a.ready))}
          <h3>Активации предметов</h3>
          {#each orderedActivations as act (act.itemId + ':' + act.activationId)}
            {@const blockedReason = !act.ready ? (act.readyHint ?? 'Предмет пока нельзя активировать') : act.exhausted ? 'Заряды потрачены' : null}
            <div class="row act-row">
              <button class="act-link" onclick={() => card(act.itemName, act.itemId)}>
                <span>{#if act.glyph}<span class="glyph">{act.glyph}</span> {/if}{act.itemName}{#if act.name !== act.itemName}: {act.name}{/if}</span>
                {#if act.traits.filter((slug) => !isHiddenListTrait(slug)).length}
                  <span class="trait-line">
                    {#each act.traits.filter((slug) => !isHiddenListTrait(slug)) as slug, ti (slug + ':' + ti)}
                      {@const tr = context.labels.traits[slug]}
                      {@const obj = { slug, label: tr?.label ?? slug, description: tr?.description ?? null }}
                      {#if ti > 0}{' · '}{/if}<span class="trait" title={traitText(obj)}>{obj.label.toLocaleLowerCase('ru')}</span>
                    {/each}
                  </span>
                {/if}
                {#if act.frequency}<span class="dim small">{act.frequency}</span>{/if}
              </button>
              {#if editable}
                <button
                  type="button"
                  class="act-btn"
                  class:on={act.lightActive === true}
                  class:inactive={Boolean(blockedReason)}
                  disabled={working}
                  title={blockedReason ??
                    (act.lightActive === true
                      ? `Свет включён: нажми, чтобы погасить (${act.name})`
                      : act.lightActive === false
                        ? `Включить свет: ${act.name}`
                        : act.name === act.itemName
                          ? 'Активировать'
                          : `Активировать: ${act.name}`)}
                  use:longpress={() => !blockedReason && act.allowAllyTarget && actorId && void rollFlow.activateItem(actorId, act, isOffline, { forceDialog: true })}
                  onclick={() => handleActivationClick(act, blockedReason)}
                >
                  {#if act.lightActive !== undefined}<span>☀</span>{:else}<span class="glyph">{act.glyph || '◆'}</span>{/if}{#if act.uses}<span class="act-uses">{act.uses.value}/{act.uses.max}</span>{/if}
                </button>
              {/if}
            </div>
          {/each}
        {/if}
        {#if sheet.fascinatingPerformance}
          {@const fp = sheet.fascinatingPerformance}
          <div class="special-card">
            <div class="special-head">
              <div>
                <b>Завораживающее выступление</b>
                <div class="dim small">
                  {fp.variantLabel} {signed(fp.modifier)} · {fp.maxTargets ? `до ${fp.maxTargets} ц.` : 'без лимита целей'}
                  {#if fp.focused} · <span class="trait" title="Сосредоточенное заворожение: в бою на 1 цель достаточно Успеха для состояния Заворожён">сосредот. завор.</span>{/if}
                  {#if fp.bravado} · <span class="trait" title="Бравада: Успех даёт Кураж до конца боя, Провал — временный Кураж на 1 раунд">бравада</span>{/if}
                </div>
              </div>
              {#if actorId}
                <button
                  type="button"
                  class="act-btn"
                  disabled={working}
                  use:longpress={() => actorId && void rollFlow.startBasicAction(actorId, `perform|${fp.variant}|performance`, 0, isOffline, true)}
                  onclick={() => actorId && void rollFlow.startBasicAction(actorId, `perform|${fp.variant}|performance`, 0, isOffline)}
                >
                  <span class="glyph">1</span>
                </button>
              {/if}
            </div>
          </div>
        {/if}
        {#each ACTION_GROUPS as group (group.key)}
          {#if sheet.actions[group.key].length}
            <h3>{group.label}</h3>
            {#each sheet.actions[group.key] as action (action.id)}
              <div class="action-entry">
                <div class="action-head-row">
                  <button class="row" onclick={() => card(action.name, action.id)}>
                    <span>{#if action.glyph}<span class="glyph">{action.glyph}</span> {/if}{action.name}</span>
                    {#if filterListTraits(action.traits).length}
                      <span class="trait-line">
                        {#each filterListTraits(action.traits) as trait, ti (trait.slug + ':' + ti)}
                          {#if ti > 0}{' · '}{/if}<span class="trait" title={traitText(trait)}>{trait.label.toLocaleLowerCase('ru')}</span>
                        {/each}
                      </span>
                    {/if}
                    {#if action.frequency}<span class="dim small" class:spent={action.exhausted}>{action.frequency}</span>{/if}
                  </button>
                  {#if editable && actorId && (action.glyph || action.frequency || action.selfEffect || action.specialAction)}
                    <button
                      type="button"
                      class="act-btn"
                      class:has-effect={Boolean(action.selfEffect)}
                      class:inactive={action.exhausted}
                      disabled={action.exhausted || working}
                      title={action.exhausted
                        ? 'Использования исчерпаны'
                        : action.specialAction === 'battle-medicine'
                          ? 'Применить «Боевую медицину» (проверка Медицины)'
                          : action.specialAction === 'bon-mot'
                            ? 'Применить «Остроту» (проверка Дипломатии)'
                            : action.specialAction === 'dirty-trick'
                              ? 'Применить «Грязный трюк» (проверка Воровства)'
                              : action.specialAction === 'inventor-overdrive'
                            ? 'Запустить Перегрузку (проверка Ремесла)'
                            : action.specialAction === 'inventor-explode'
                              ? 'Запустить Взрыв (урон огнём и проверка нестабильности)'
                              : action.selfEffect
                                ? `Использовать: повесит «${action.selfEffect}»`
                                : `Использовать: ${action.name}`}
                      onclick={() => {
                        void rollFlow.useAction(actorId, action.id, isOffline, action);
                        if (!action.specialAction && (!action.selfEffect || action.hasRolls)) card(action.name, action.id);
                      }}
                    >
                      {#if action.glyph}<span class="glyph">{action.glyph}</span>{:else if !action.selfEffect}<span>⚡</span>{/if}{#if action.selfEffect}<span class="eff-dot" aria-hidden="true">◎</span>{/if}
                    </button>
                  {/if}
                </div>
                {#if action.description}
                  <div class="action-desc dim small"><RichText html={action.description} {context} onlink={(uuid) => void ui.openCard(context.links[uuid]?.name ?? 'Запись', { uuid })} /></div>
                {/if}
              </div>
            {/each}
          {/if}
        {/each}
      {:else if current === 'skills'}
        <!-- «Навыки»: одна строка — название, атрибут мелко, точки ранга, число; нетренированные бледнее. -->
        {#each sheet.skills as skill, i (skill.slug)}
          <button class="skill" class:untrained={!skill.rank} use:flash={fresh[`skills.${i}`]} use:longpress={() => stat(skill, skill.label, false, null, true)} onclick={() => stat(skill)}>
            <span class="skill-name">{skill.label}{#if skill.attribute}<span class="skill-attr">{skill.attribute}</span>{/if}</span>
            {@render dots(skill.rank ?? 0, skill.rankLabel ?? 'Нетренирован')}
            <b class="skill-value">{signed(skill.value)}</b>
          </button>
        {/each}
      {:else if current === 'spells'}
        {#if editable && (sheet.sustainedSpells ?? []).length > 0}
          <div class="active-sustain-box">
            <div class="active-sustain-title">Активное поддержание</div>
            {#each sheet.sustainedSpells as sus (sus.id)}
              <div class="active-sustain-row">
                <span class="active-sustain-name">
                  <b>{sus.name}</b>
                  <span class="dim small">
                    · {sus.rank} ранг{#if sus.remaining} · {sus.remaining}{/if}{#if sus.auraRadius} · аура {sus.auraRadius} фт{/if}
                  </span>
                </span>
                <span class="active-sustain-btns">
                  <button
                    type="button"
                    class="mini sustain-btn on"
                    disabled={working}
                    title={sus.canExpand && sus.expandStep ? `Поддержать и расширить ауру на +${sus.expandStep} фт` : 'Поддержать заклинание (1 действ.)'}
                    onclick={() => run({ type: 'sustainSpell', spellId: sus.spellId, name: sus.name, rank: sus.rank, active: true, action: 'sustain' })}
                  >
                    {sus.canExpand && sus.expandStep ? `Поддержать (+${sus.expandStep} фт)` : 'Поддержать'}
                  </button>
                  <button
                    type="button"
                    class="mini danger"
                    disabled={working}
                    title="Прекратить поддержание"
                    onclick={() => run({ type: 'sustainSpell', spellId: sus.spellId, name: sus.name, rank: sus.rank, active: false, action: 'stop' })}
                  >×</button>
                </span>
              </div>
            {/each}
          </div>
        {/if}
        <!-- Кружки: заполненный — доступно, пустой — потрачено; нажатие на название — описание.
             Заклинания фокусировки идут первыми (перед чарами), а кружки очков фокусировки — прямо рядом с ними. -->
        {#if canBuildWorkshop && spellEntries.some((entry) => entry.category !== 'ritual' && (!entry.font || entry.versatileFont))}
          <div class="spells-bar">
            <span class="dim small">{swapSpells ? 'Подготовка и замена заклинаний:' : 'Нажатие на название — описание.'}</span>
            <button type="button" class="swap-toggle" class:active={swapSpells} onclick={() => (swapSpells = !swapSpells)}>{swapSpells ? 'Готово' : 'Сменить'}</button>
          </div>
        {/if}
        {#if sheet.spellcasting.focus && !hasFocusEntry}
          {@const focusMax = sheet.spellcasting.focus.max}
          <div class="pips-row" use:flash={fresh['spellcasting']}>
            <span>Очки фокусировки</span>
            <UsePips big max={focusMax} left={focus} label="очки фокусировки" disabled={!editable} onspend={() => run({ type: 'counter', name: 'focus', value: focus - 1 })} onrestore={() => run({ type: 'counter', name: 'focus', value: focus + 1 })} />
          </div>
        {/if}
        {#each spellEntries as entry (entry.id)}
          {@const isFocus = entry.category === 'focus'}
          {@const isFont = Boolean(entry.font)}
          {@const canSwapEntry = swapSpells && canBuildWorkshop && entry.category !== 'ritual' && !isFont}
          {@const canSwitchFontSlot = swapSpells && canBuildWorkshop && isFont && Boolean(entry.versatileFont)}
          <div class="entry">
            <div class="entry-head" use:flash={isFocus ? fresh['spellcasting'] : undefined}>
              <div class="entry-title">
                <h3>{entry.name}</h3>
                <div class="dim small">
                  {entry.tradition ?? ''}{#if entry.dc !== null} · КС {entry.dc}{/if}{#if entry.attack !== null} · атака {signed(entry.attack)}{/if}
                </div>
              </div>
              {#if isFocus && sheet.spellcasting.focus}
                <UsePips big max={sheet.spellcasting.focus.max} left={focus} label="очки фокусировки" disabled={!editable} onspend={() => run({ type: 'counter', name: 'focus', value: focus - 1 })} onrestore={() => run({ type: 'counter', name: 'focus', value: focus + 1 })} />
              {/if}
            </div>
            {#each entry.groups as group (group.id)}
              {@const counted = entry.category === 'spontaneous' && group.rank > 0 && group.uses !== null && group.uses.max > 0}
              {@const firstSpell = group.spells.find((item) => item !== null) ?? null}
              {#if !(isFocus && group.label.toLowerCase() === entry.name.toLowerCase())}
                <div class="group-head">
                  <span>{group.label}</span>
                  <!-- Спонтанный: ячейки принадлежат рангу — кружки в строке ранга, а не у заклинаний. -->
                  {#if counted && group.uses}
                    <UsePips big max={group.uses.max} left={group.uses.value} label="ячейки {group.rank} ранга" disabled={!editable} onspend={() => firstSpell && run({ type: 'castSpell', entryId: entry.id, spellId: firstSpell.id, rank: group.rank })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank })} />
                  {/if}
                </div>
              {/if}
              <!-- Одно заклинание можно подготовить дважды: ключ — номер ячейки, а не само заклинание . -->
              {#each group.spells as spell, s (s)}
                {#if spell}
                  {@const preparedOne = entry.category === 'prepared' && !spell.cantrip}
                  {@const spent = spellSpent(entry, group, spell)}
                  <div class="spell" class:spent>
                    <button class="spell-name" title="Описание" onclick={() => spellCard(spell)}>
                      {spell.name}{#if spell.glyph}<span class="glyph"> {spell.glyph}</span>{/if}
                      {#if spell.save || spell.targetsAc}<span class="dim small"> · {spellDefenseLabel(spell)}</span>{/if}
                    </button>
                    {#if canSwapEntry}
                      <button
                        type="button"
                        class="mini danger"
                        disabled={quickBusy || working}
                        aria-label="Убрать: {spell.name}"
                        title="Убрать заклинание"
                        onclick={() => void quickBuildCmd(entry.category === 'prepared' ? { type: 'prepareSpell', entryId: entry.id, rank: group.rank, slot: s, uuid: null } : { type: 'forgetSpell', itemId: spell.id })}
                      >×</button>
                    {:else if canSwitchFontSlot}
                      {@const slotKey = `spell:${entry.id}:${group.rank}:${s}`}
                      <button type="button" class="pick-slot-btn" disabled={pickerOpening || quickBusy || working} onclick={() => void openSpellPicker(entry, group.rank, s)}>
                        {#if openingTarget === slotKey}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}Сменить{/if}
                      </button>
                    {/if}
                    <!-- Свой кружок — у подготовленного места (один) и у врождённого «N раз в день». У чар нет. -->
                    {#if preparedOne}
                      <UsePips big max={1} left={spent ? 0 : 1} label="подготовленное место" disabled={!editable} onspend={() => run({ type: 'castSpell', entryId: entry.id, spellId: spell.id, rank: group.rank, slot: s })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank, slot: s })} />
                    {:else if spell.uses && spell.uses.max > 0 && !spell.cantrip}
                      <UsePips big max={spell.uses.max} left={spell.uses.value} label="раз в день" disabled={!editable} onspend={() => run({ type: 'castSpell', entryId: entry.id, spellId: spell.id, rank: group.rank })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank, spellId: spell.id })} />
                    {/if}
                    {#if editable && actorId}
                      <div class="spell-actions">
                        <button
                          type="button"
                          class="mini spell-act spell-cast-btn"
                          disabled={(spent && !spell.cantrip) || working}
                          title={spell.tabletopHint?.text || 'Сотворить заклинание (долгое нажатие — открыть окно параметров)'}
                          use:longpress={() => void rollFlow.castSpell(actorId, spell, entry, group.rank || spell.rank, entry.category === 'prepared' ? s : null, isOffline, { forceDialog: true })}
                          onclick={() => void rollFlow.castSpell(actorId, spell, entry, group.rank || spell.rank, entry.category === 'prepared' ? s : null, isOffline)}
                        >
                          Сотворить
                        </button>
                      </div>
                    {/if}
                  </div>
                {:else if canSwapEntry && entry.category === 'prepared'}
                  {@const slotKey = `spell:${entry.id}:${group.rank}:${s}`}
                  <div class="spell empty-slot">
                    <span class="dim small">— пусто —</span>
                    <button type="button" class="pick-slot-btn" disabled={pickerOpening || quickBusy || working} onclick={() => void openSpellPicker(entry, group.rank, s)}>
                      {#if openingTarget === slotKey}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}Выбрать{/if}
                    </button>
                  </div>
                {:else}
                  <div class="spell dim small">— пусто —</div>
                {/if}
              {/each}
              {#if canSwapEntry && (entry.category === 'spontaneous' || entry.category === 'focus' || entry.category === 'innate')}
                {@const addKey = `spell:${entry.id}:${group.rank}:add`}
                <div class="add-spell-row">
                  <button type="button" class="pick-slot-btn" disabled={pickerOpening || quickBusy || working} onclick={() => void openSpellPicker(entry, group.rank, null)}>
                    {#if openingTarget === addKey}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}＋ Добавить{/if}
                  </button>
                </div>
              {/if}
            {/each}
          </div>
        {/each}
        {#if sheet.spellcasting.items.length}
          <div class="entry">
            <h3>Палочки, свитки, посохи и сердца</h3>
            {#each sheet.spellcasting.items as item (item.itemId)}
              {@const uleft = item.uses?.value ?? 0}
              {@const qleft = item.quantity}
              {@const staffCount = sheet.spellcasting.items.filter((x) => x.kind === 'staff').length}
              {@const payMode = staffPayModes[item.itemId] ?? 'charges'}
              <div class="group-head">
                <span>
                  {item.name}
                  {#if item.broken} · <b class="bad-text">сломана</b>{/if}
                  {#if item.kind === 'spellheart' && item.hostName}<span class="dim small"> · на: {item.hostName}</span>{/if}
                </span>
                {#if item.kind === 'spellheart'}
                  <span class="dim small">сердце</span>
                {:else if item.uses}
                  <UsePips big max={item.uses.max} left={uleft} label={item.kind === 'staff' ? 'заряды' : 'раз в день'} disabled={!editable || Boolean(item.broken)} onspend={() => itemSpend(item)} onrestore={() => run({ type: 'itemSpell', itemId: item.itemId, rank: 1, restore: true })} />
                {:else}
                  <span class="dim small">{qleft} шт. <button class="mini" aria-label="Использовать один" disabled={!editable || qleft <= 0} onclick={() => run({ type: 'itemSpell', itemId: item.itemId, rank: item.spells[0]?.rank ?? 1 })}>−</button></span>
                {/if}
              </div>
              {#if editable && actorId && item.kind === 'wand'}
                <div class="invest-row">
                  {#if item.broken}
                    <button type="button" class="mini spell-act" onclick={() => void rollFlow.startRepairWand(actorId, item.itemId, isOffline)}>Починить (КС {item.repairDc ?? '?'})</button>
                  {:else if item.canOvercharge}
                    <button type="button" class="mini spell-act" onclick={() => void rollFlow.startOverchargeWand(actorId, item.itemId, isOffline)}>⚡ Перегрузить</button>
                  {/if}
                </div>
              {/if}
              {#if editable && item.kind === 'staff'}
                <div class="invest-row">
                  {#if item.canPrepareStaff || staffCount >= 2}
                    <button
                      type="button"
                      class="mini"
                      class:on={item.staffPrepared}
                      onclick={() => run({ type: 'prepareStaff', itemId: item.itemId })}
                    >{item.staffPrepared ? '✓ Подготовлен' : 'Подготовить на день'}</button>
                  {/if}
                  {#if item.staffPrepared !== false && item.canInvestSlot && !item.investedSlotRank && item.preparedSlotOptions?.length}
                    <button type="button" class="mini" onclick={() => (investStaffFor = investStaffFor === item.itemId ? null : item.itemId)}>+ Вложить ячейку</button>
                  {/if}
                  {#if item.staffPrepared !== false && item.spontaneousEntries?.length}
                    <button
                      type="button"
                      class="mini"
                      class:on={payMode === 'charges'}
                      onclick={() => (staffPayModes = { ...staffPayModes, [item.itemId]: 'charges' })}
                    >Заряды</button>
                    <button
                      type="button"
                      class="mini"
                      class:on={payMode === 'slot-plus-charge'}
                      onclick={() => (staffPayModes = { ...staffPayModes, [item.itemId]: 'slot-plus-charge' })}
                    >1+ячейка</button>
                    {#if payMode === 'slot-plus-charge' && item.spontaneousEntries.length > 1}
                      <select
                        class="ammo-select"
                        aria-label="Запись колдовства для посоха"
                        value={staffSpontEntryIds[item.itemId] ?? item.spontaneousEntries[0]!.entryId}
                        onchange={(e) => (staffSpontEntryIds = { ...staffSpontEntryIds, [item.itemId]: e.currentTarget.value })}
                      >
                        {#each item.spontaneousEntries as se (se.entryId)}
                          <option value={se.entryId}>{se.name}</option>
                        {/each}
                      </select>
                    {/if}
                  {/if}
                </div>
                {#if investStaffFor === item.itemId && item.preparedSlotOptions?.length}
                  <div class="invest-row">
                    {#each item.preparedSlotOptions as opt (`${opt.entryId}:${opt.rank}:${opt.slot}`)}
                      <button
                        type="button"
                        class="mini"
                        onclick={() => {
                          investStaffFor = null;
                          run({ type: 'chargeStaffSlot', itemId: item.itemId, entryId: opt.entryId, rank: opt.rank, slot: opt.slot });
                        }}
                      >{opt.spellName} ({opt.rank} р. → +{opt.rank})</button>
                    {/each}
                  </div>
                {/if}
              {/if}
              {#each item.spells as spell, index (index)}
                {@const activeSpont = item.spontaneousEntries?.find((e) => e.entryId === (staffSpontEntryIds[item.itemId] ?? item.spontaneousEntries?.[0]?.entryId)) ?? item.spontaneousEntries?.[0] ?? null}
                {@const hasFreeSpont = !activeSpont || (activeSpont.slotsByRank[spell.rank] ?? 0) > 0}
                {@const cost = item.kind === 'staff' ? (payMode === 'slot-plus-charge' && !spell.cantrip ? 1 : spell.cost) : 1}
                {@const spent = item.kind === 'spellheart' ? Boolean(spell.spent) : item.uses ? uleft < cost : qleft <= 0}
                {@const cantPayStaffSlot = item.kind === 'staff' && payMode === 'slot-plus-charge' && !spell.cantrip && !hasFreeSpont}
                {@const blocked = Boolean(item.broken) || (item.kind === 'staff' && staffCount >= 2 && !item.staffPrepared) || cantPayStaffSlot || (spent && cost > 0 && !spell.cantrip)}
                {@const canOverchargeThis = item.kind === 'wand' && !item.broken && Boolean(item.canOvercharge) && !spell.cantrip && spent}
                {@const itemSusId = `itemspell_${item.itemId}_${spell.uuid ?? spell.slug ?? spell.name}`}
                <div class="spell" class:spent={spent && cost > 0 && !spell.cantrip && !canOverchargeThis}>
                  <button class="spell-name" disabled={!spell.uuid} title="Описание" onclick={() => spell.uuid && void ui.openCard(spell.name, { uuid: spell.uuid, ...(spell.rank ? { rank: spell.rank } : {}) })}>
                    {spell.name}
                    <span class="dim small">
                      · {spell.rank === 0 ? 'чары' : `${spell.rank} ранг`}{item.kind === 'staff' && cost > 1 ? ` · ${cost} зар.` : ''}{#if spell.dc} · КС {spell.dc}{/if}{#if spell.attack && spell.attackMod !== null && spell.attackMod !== undefined} · +{spell.attackMod}{/if}
                    </span>
                  </button>
                  {#if editable && actorId && spell.uuid}
                    <div class="spell-actions">
                      <button
                        type="button"
                        class="mini spell-act spell-cast-btn"
                        disabled={(blocked && !canOverchargeThis) || working}
                        title={canOverchargeThis ? 'Перегрузить палочку (КС 10) и сотворить' : 'Сотворить с предмета (долгое нажатие — открыть параметры)'}
                        use:longpress={() => void rollFlow.castItemSpell(actorId, itemRefOf(item), spell, isOffline, { needOvercharge: canOverchargeThis, forceDialog: true })}
                        onclick={() => void rollFlow.castItemSpell(actorId, itemRefOf(item), spell, isOffline, { needOvercharge: canOverchargeThis })}
                      >
                        {canOverchargeThis ? '⚡ Сотворить' : 'Сотворить'}
                      </button>
                    </div>
                  {/if}
                </div>
              {/each}
            {/each}
          </div>
        {/if}
        <p class="dim small">Нажатие на название — описание. Кружок — потратить или вернуть.</p>
      {:else if current === 'items' && sheet.inventory}
        {@const inventory = sheet.inventory}
        <div class="money" use:flash={fresh['inventory']}>
          <!-- Монеты — четыре поля: нажал — можно вписать новые числа. -->
          {#if coinsOpen && editable}
            <div class="wallet">
              {#each COINS as coin (coin.key)}
                <label class="coin"><input type="number" min="0" step="1" inputmode="numeric" aria-label={coin.title} value={inventory.coins[coin.key]} onchange={(event) => setCoin(coin.key, event.currentTarget, inventory.coins[coin.key])} />{coin.short}</label>
              {/each}
              <button class="mini" aria-label="Готово" onclick={() => (coinsOpen = false)}>✓</button>
            </div>
          {:else}
            <button class="plain-line" disabled={!editable} title={editable ? 'Нажми — поменять монеты' : 'Платина, золото, серебро, медь'} onclick={() => (coinsOpen = true)}>{inventory.coins.pp} пм · {inventory.coins.gp} зм · {inventory.coins.sp} см · {inventory.coins.cp} мм</button>
          {/if}
          <!-- Вес по правилам: больше 5 + Сила — «Перегружен», больше 10 + Сила нести нельзя. -->
          <span class="dim small">Вес {inventory.bulk.value}{inventory.bulk.max ? ` из ${inventory.bulk.max}, перегруз после ${inventory.bulk.encumberedAfter}` : ''}{inventory.bulk.encumbered && !inventory.bulk.overMax ? ' · перегружен' : ''}{inventory.invested ? ` · инвестировано ${inventory.invested.value}/${inventory.invested.max}` : ''}</span>
          {#if inventory.bulk.overMax}<span class="over-max">Больше предела: столько нести нельзя</span>{/if}
          {#if inventory.hands.used}<span class="dim small">Руки: {inventory.hands.items.join(', ')}</span>{/if}
        </div>
        {#if canBuildWorkshop}
          <div class="shop-line">
            <button type="button" class="shop-btn" disabled={pickerOpening || quickBusy || working} onclick={() => void openEquipmentPicker()}>
              {#if openingTarget === 'equipment'}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}＋ Купить снаряжение{/if}
            </button>
          </div>
        {/if}
        {#if actHint}
          <div class="act-hint-bar">
            <span>{actHint}</span>
            <button type="button" class="plain-link" onclick={() => (actHint = '')}>×</button>
          </div>
        {/if}
        {#each inventory.sections as section (section.type)}
          {#if section.items.length}
            <h3>{section.label}</h3>
            {#each section.items as item (item.id)}
              {@render itemRow(item)}
              {#each item.children as child (child.id)}
                <div class="child">{@render itemRow(child)}</div>
              {/each}
            {/each}
          {/if}
        {/each}
      {:else if current === 'feats'}
        {#each sheet.feats as group (group.id)}
          <h3>{group.label}</h3>
          {#each group.slots as slot, i (i)}
            {#if slot.feat}
              <button class="row" onclick={() => card(slot.feat!.name, slot.feat!.id)}>
                <span>{slot.feat.name}</span>
                {#if slot.label}<span class="dim small">{slot.label}</span>{/if}
              </button>
              {@render featChildren(slot.children, 1)}
            {/if}
          {/each}
        {/each}
      {:else if current === 'effects'}
        {#if editable}
          <div class="effect-btns">
            <button class="wide-button" onclick={() => { pickerTab = 'condition'; picking = true; }}>＋ Эффект или состояние</button>
            <button class="wide-button" onclick={() => { pickerTab = 'affliction'; picking = true; }}>＋ Болезнь / недуг</button>
          </div>
        {/if}
        {#each sheet.effects as effect, i (effect.id)}
          <div class="effect-line" use:flash={fresh[`effects.${i}`]}>
            <button class="row effect" onclick={() => effectCard(effect)}>
              <span class="effect-name"><ItemIcon img={effect.img} kind={effect.kind === 'condition' ? 'condition' : 'effect'} size={26} /> {effect.name}{effectValue(effect)}</span>
              <span class="dim small">{effect.expired ? 'истёк' : (effect.remaining ?? '')}</span>
            </button>
            {#if editable && !effect.locked}
              {#if effect.value !== null}
                <button class="mini" aria-label="Меньше: {effect.name}" onclick={() => effectStep(effect, -1)}>−</button>
                <button class="mini" aria-label="Больше: {effect.name}" onclick={() => effectStep(effect, 1)}>+</button>
              {/if}
              <button class="mini" aria-label="Снять: {effect.name}" onclick={() => effectRemove(effect)}>×</button>
            {/if}
          </div>
        {:else}
          <p class="dim">Ни состояний, ни эффектов.</p>
        {/each}

        {#if (sheet.afflictions ?? []).length}
          <h3>Недуги</h3>
          {#each sheet.afflictions as aff (aff.id)}
            {@const saveStat = sheet.saves.find((s) => s.slug === aff.save)}
            <div class="aff-box" class:due={aff.dueCount > 0} use:flash={fresh['afflictions']}>
              <div class="aff-top">
                {#if aff.revealed}
                  <button type="button" class="aff-name-btn" title="Открыть описание недуга" onclick={() => openAfflictionCard(aff)}><b>{aff.name}</b></button>
                {:else}
                  <b>Неизвестный недуг</b>
                {/if}
                {#if aff.dueCount > 0}
                  <span class="aff-due">
                    пора{aff.dueCount > 1 ? ` ×${aff.dueCount}` : ''}
                    {#if editable}
                      <button
                        type="button"
                        class="aff-due-x"
                        disabled={working}
                        title="Снять напоминание до следующего срока"
                        aria-label="Снять напоминание"
                        onclick={() => run({ type: 'dismissAfflictionDue', afflictionId: aff.id })}
                      >×</button>
                    {/if}
                  </span>
                {/if}
                {#if editable && aff.revealed}
                  <button class="mini" aria-label="Убрать недуг: {aff.name}" onclick={() => run({ type: 'removeAffliction', afflictionId: aff.id })}>×</button>
                {/if}
              </div>
              {#if aff.revealed}
                <div class="dim small">{aff.stage === 0 ? 'Инкубация' : `Стадия ${aff.stage}/${aff.stageCount}`}{#if aff.stageText} · <RichText html={aff.stageText} {context} onlink={(uuid) => void ui.openCard(context.links[uuid]?.name ?? 'Запись', { uuid })} />{/if}</div>
                <div class="dim small">След. испытание: {aff.nextSaveText}</div>
              {/if}
              {#if saveStat && actorId}
                <div class="aff-actions">
                  <button
                    class="mini aff-roll"
                    onclick={() => void rollFlow.startSpecialRoll(actorId, 'affliction-save', { afflictionId: aff.id }, isOffline)}
                  >
                    {#if aff.revealed}Испытание: {aff.saveLabel} КС {aff.dc}{:else}Испытание: {aff.saveLabel}{/if}
                  </button>
                  {#if aff.revealed}
                    <button
                      class="mini"
                      onclick={() => void rollFlow.startSpecialRoll(actorId, 'treat-affliction', { afflictionId: aff.id }, isOffline)}
                    >
                      Лечить
                    </button>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        {/if}
      {:else if current === 'crafting' && sheet.crafting}
        {@const craft = sheet.crafting}
        <div class="craft-bar">
          <button
            type="button"
            class="craft-check-btn"
            use:longpress={() => actorId && void rollFlow.startRoll(actorId, { kind: 'check', statistic: 'crafting', title: 'Ремесло' }, { offline: isOffline, forceDialog: true })}
            onclick={() => actorId && void rollFlow.startRoll(actorId, { kind: 'check', statistic: 'crafting', title: 'Ремесло' }, { offline: isOffline })}
          >
            Ремесло <b>{signed(craft.skillMod)}</b>
            <span class="dim small">({craft.skillRankLabel})</span>
          </button>
          <span class="craft-tags">
            {#if craft.hasAlchemicalCrafting}<span class="tag-pill">Алхим.</span>{/if}
            {#if craft.hasMagicalCrafting}<span class="tag-pill">Магич.</span>{/if}
            {#if craft.hasSnareCrafting}<span class="tag-pill">Ловушки</span>{/if}
          </span>
        </div>

        {#if craft.alchemist}
          {@const alc = craft.alchemist}
          <div class="craft-card">
            <div class="craft-card-head">
              <b>Универсальные склянки</b>
              <UsePips
                max={alc.vials.max}
                left={alc.vials.value}
                label="универсальные склянки"
                disabled={!editable || working}
                onspend={() => void run({ type: 'alchemistVials', action: 'spend' })}
                onrestore={() => void run({ type: 'alchemistVials', action: 'restore' })}
              />
            </div>
            {#if editable}
              <div class="craft-card-actions">
                <button type="button" class="mini" disabled={working} onclick={() => void run({ type: 'alchemistVials', action: 'refill10m' })}>+2 (10 мин)</button>
                <button
                  type="button"
                  class="mini"
                  disabled={working || alc.vials.value <= 0}
                  use:longpress={() => {
                    void run({ type: 'alchemistVials', action: 'spend' });
                    if (actorId) {
                      void rollFlow.startRoll(actorId, { kind: 'inline-damage', formula: alc.quickVialDamage, types: ['acid', 'splash'], title: 'Быстрая склянка' }, { offline: isOffline, forceDialog: true });
                    }
                  }}
                  onclick={() => {
                    void run({ type: 'alchemistVials', action: 'spend' });
                    if (actorId) {
                      void rollFlow.startRoll(actorId, { kind: 'inline-damage', formula: alc.quickVialDamage, types: ['acid', 'splash'], title: 'Быстрая склянка' }, { offline: isOffline });
                    }
                  }}
                >
                  ⚡ Склянка {alc.quickVialDamage}
                </button>
              </div>
            {/if}
            {#if alc.advancedAlchemy.max > 0}
              <p class="dim small" style="margin:6px 0 2px">Продвинутая алхимия: <b>{alc.advancedAlchemy.used}/{alc.advancedAlchemy.max}</b></p>
              {#if alc.advancedAlchemy.items.length}
                <div class="craft-chips">
                  {#each alc.advancedAlchemy.items as inf (inf.itemId)}
                    <button type="button" class="mini" onclick={() => card(inf.name, inf.itemId)}>
                      {inf.name}{inf.quantity > 1 ? ` ×${inf.quantity}` : ''}{inf.quick ? ' (быстр.)' : ''}
                    </button>
                  {/each}
                </div>
              {/if}
            {/if}
          </div>
        {/if}

        {#if craft.inventor}
          {@const inv = craft.inventor}
          <div class="craft-card">
            <div class="craft-card-head">
              <b>Изобретатель</b>
              {#if inv.overdriveActive}
                <span class="tag-pill on">Перегрузка +{inv.overdriveBonus}{inv.overdriveCrit ? ' (крит.)' : ''}</span>
              {/if}
            </div>
            {#if editable}
              <div class="craft-card-actions">
                {#if inv.overdriveActive}
                  <button type="button" class="mini" disabled={working} onclick={() => void run({ type: 'inventorEndOverdrive' })}>Снять перегрузку</button>
                {:else}
                  <button
                    type="button"
                    class="mini"
                    disabled={working}
                    onclick={() => {
                      if (actorId) {
                        void rollFlow.startSpecialRoll(actorId, 'inventor-overdrive', {}, isOffline);
                      } else {
                        void run({ type: 'inventorOverdrive' });
                      }
                    }}
                  >⚡ Перегрузка (КС {inv.overdriveDc})</button>
                {/if}
                <button
                  type="button"
                  class="mini"
                  disabled={working || inv.unstableFailed}
                  onclick={() => {
                    if (actorId) {
                      void rollFlow.startSpecialRoll(actorId, 'inventor-explode', { targetIds: [...game.targets] }, isOffline);
                    } else {
                      void run({ type: 'inventorExplode' });
                    }
                  }}
                >💥 Взрыв {inv.explodeDamage}</button>
                {#if inv.unstableFailed}
                  <button type="button" class="mini danger" disabled={working} onclick={() => void run({ type: 'inventorClearUnstable' })}>🔧 Починить (10 мин)</button>
                {/if}
              </div>
            {/if}
            {#if inv.gadgets}
              <div class="craft-card-head" style="margin-top:6px">
                <span class="dim small">Гаджеты: <b>{inv.gadgets.used}/{inv.gadgets.max}</b></span>
                {#if editable}
                  <button type="button" class="mini" disabled={working || inv.gadgets.used >= inv.gadgets.max} onclick={() => ((formulaSearch = ''), (formulaPicker = 'gadget'))}>＋ Гаджет</button>
                {/if}
              </div>
              {#if inv.gadgets.items.length}
                <div class="craft-chips">
                  {#each inv.gadgets.items as g (g.itemId)}
                    <button type="button" class="mini" onclick={() => card(g.name, g.itemId)}>{g.name}</button>
                  {/each}
                </div>
              {/if}
            {/if}
          </div>
        {/if}

        <div class="craft-bar">
          <h3>Книга формул ({craft.formulas.length})</h3>
          {#if editable}
            <div class="craft-card-actions">
              <button type="button" class="mini" disabled={working} onclick={() => ((formulaSearch = ''), (formulaPicker = 'learn'))}>＋ Формула</button>
              <button type="button" class="mini" disabled={working} onclick={() => ((formulaSearch = ''), (formulaPicker = 'buy'))}>💰 Купить</button>
              <button type="button" class="mini" disabled={working} onclick={() => ((formulaSearch = ''), (formulaPicker = 'craft'))}>🔨 Без формулы</button>
            </div>
          {/if}
        </div>

        {#if craft.formulas.length}
          {#each craft.formulas as formula (formula.uuid)}
            <div class="craft-formula-row">
              <div class="craft-formula-main">
                <button type="button" class="link-btn" onclick={() => void ui.openCard(formula.name, { uuid: formula.uuid })}>{formula.name}</button>
                <span class="dim small">ур. {formula.level} · КС {formula.craftDc} · {formula.priceText}</span>
                {#if formula.reason}<span class="dim small craft-reason">({formula.reason})</span>{/if}
              </div>
              {#if editable}
                <div class="craft-card-actions">
                  {#if craft.alchemist && formula.alchemical}
                    {#if craft.alchemist.advancedAlchemy.max > 0}
                      <button type="button" class="mini" disabled={working || !formula.canCraft || craft.alchemist.advancedAlchemy.used >= craft.alchemist.advancedAlchemy.max} onclick={() => void run({ type: 'alchemistPrep', uuid: formula.uuid, kind: 'advanced', quantity: 1 })}>+ Дневн.</button>
                    {/if}
                    <button type="button" class="mini" disabled={working || !formula.canCraft || craft.alchemist.vials.value <= 0} onclick={() => void run({ type: 'alchemistPrep', uuid: formula.uuid, kind: 'quick', quantity: 1 })}>⚡ Быстр.</button>
                  {/if}
                  <button
                    type="button"
                    class="mini"
                    class:on={craftFormUuid === formula.uuid}
                    disabled={working || !formula.canCraft}
                    onclick={() => {
                      if (craftFormUuid === formula.uuid) craftFormUuid = null;
                      else {
                        craftFormUuid = formula.uuid;
                        craftQty = formula.maxBatchSize ?? formula.batchSize ?? 1;
                        craftSpendCoins = true;
                      }
                    }}
                  >
                    Изготовить
                  </button>
                  <button type="button" class="mini danger" disabled={working} onclick={() => void run({ type: 'removeFormula', uuid: formula.uuid })}>×</button>
                </div>
              {/if}
              {#if craftFormUuid === formula.uuid && editable}
                {@const maxB = formula.maxBatchSize ?? formula.batchSize ?? 1}
                <div class="craft-inline-mobile">
                  {#if maxB > 1}
                    <label>Кол-во (1–{maxB}): <input type="number" min="1" max={maxB} bind:value={craftQty} /></label>
                  {:else}
                    <span class="dim small">Партия: 1 шт.</span>
                  {/if}
                  <label><input type="checkbox" bind:checked={craftSpendCoins} /> Списать монеты</label>
                  <button
                    type="button"
                    class="mini on"
                    disabled={working}
                    onclick={() => {
                      const qty = Math.max(1, Math.min(maxB, Math.trunc(Number(craftQty) || 1)));
                      if (formula.spellSlot) {
                        craftSpellSearch = '';
                        craftSpellRows = [];
                        craftConfig = {
                          uuid: formula.uuid,
                          name: formula.name,
                          hasFormula: true,
                          dc: formula.craftDc,
                          maxBatchSize: maxB,
                          quantity: qty,
                          spendCoins: craftSpendCoins,
                          spellSlot: formula.spellSlot,
                        };
                        craftFormUuid = null;
                        return;
                      }
                      if (actorId) {
                        void rollFlow.startSpecialRoll(
                          actorId,
                          'craft-item',
                          {
                            uuid: formula.uuid,
                            name: formula.name,
                            dc: formula.craftDc,
                            quantity: qty,
                            spendCoins: craftSpendCoins,
                            hasFormula: true,
                            step: 'check',
                          },
                          isOffline,
                        );
                      }
                      craftFormUuid = null;
                    }}
                  >
                    {formula.spellSlot ? 'Выбрать заклинание…' : `Проверить Ремесло (КС ${formula.craftDc})`}
                  </button>
                </div>
              {/if}
            </div>
          {/each}
        {:else}
          <p class="dim">Формул пока нет.</p>
        {/if}

      {:else if current === 'bio'}
        {#each sheet.texts as text (text.id)}
          <h3>{text.label}</h3>
          <div class="text"><RichText html={text.html} {context} onlink={(uuid) => void ui.openCard(context.links[uuid]?.name ?? 'Запись', { uuid })} /></div>
        {/each}
        {#if sheet.formulas.length}
          <h3>Формулы</h3>
          {#each sheet.formulas as formula (formula.uuid)}
            <button class="row" onclick={() => void ui.openCard(formula.name, { uuid: formula.uuid })}><span>{formula.name}</span><span class="dim small">ур. {formula.level}</span></button>
          {/each}
        {/if}
      {/if}
    </section>
    {/if}
  </div>
{/if}

{#if picking && sheet}
  <EffectPicker
    actorName={sheet.name}
    skills={effectSkills}
    initialTab={pickerTab}
    onpick={(command) => {
      picking = false;
      run(command);
    }}
    onclose={() => (picking = false)}
  />
{/if}

{#if quickPicker}
  <BuilderPicker
    title={quickPicker.title}
    mode={quickPicker.mode}
    kind={quickPicker.kind}
    options={quickPicker.options}
    loading={quickPicker.loading}
    busy={quickBusy || working}
    strict={quickPicker.buildView.strict}
    level={quickPicker.buildView.level}
    coinsCopper={quickPicker.buildView.equipment.copper}
    coinsText={quickPicker.buildView.equipment.coinsText}
    attributeLabel={(slug) => quickPicker!.buildView.attributes.list.find((a) => a.slug === slug)?.label ?? slug}
    skillLabel={(key) => quickPicker!.buildView.skills.list.find((s) => s.key === key)?.label ?? key}
    showAllTradition={quickPicker.showAllTradition}
    allTradition={quickPicker.allTradition}
    ontogglealltradition={(v) => void toggleQuickAllTradition(v)}
    onsearchbody={(text) => workshop.api.options({ ...$state.snapshot(quickPicker!.request), search: text } as BuildOptionsRequest)}
    onpick={quickPicker.pick}
    oncard={(uuid, name) => void ui.openCard(name, { uuid })}
    ondetail={quickPickerDetail}
    favorites={favorites.items}
    ontogglefavorite={(uuid) => favorites.toggle(uuid)}
    fullscreen
    onclose={() => closeQuickPicker()}
    initialSearch={quickPicker.snapshot?.search ?? ''}
    initialTabSel={quickPicker.snapshot?.tabSel ?? {}}
    onsnapshot={(snap) => {
      if (quickPicker) quickPicker.snapshot = snap;
    }}
  >
    {#snippet headerextra()}
      {#if quickPicker?.kind === 'scroll-spell'}<button class="pick-slot-btn" onclick={() => closeQuickPicker()}>Без заклинания</button>{/if}
    {/snippet}
  </BuilderPicker>
{/if}

{#if formulaPicker}
  <div class="formula-overlay">
    <div class="formula-modal">
      <div class="formula-modal-head">
        <b>{formulaPicker === 'learn' ? 'Выучить формулу' : formulaPicker === 'buy' ? 'Купить формулу' : formulaPicker === 'craft' ? 'Изготовить без формулы' : 'Выбрать гаджет'}</b>
        <button type="button" class="mini" onclick={() => (formulaPicker = null)}>Закрыть</button>
      </div>
      <input type="search" class="formula-search" bind:value={formulaSearch} placeholder="Поиск предмета…" />
      <div class="formula-results">
        {#if formulaLoading}
          <p class="dim">Поиск…</p>
        {:else if !formulaRows.length}
          <p class="dim">Ничего не найдено.</p>
        {:else}
          {#each formulaRows as row (row.uuid)}
            <button type="button" class="formula-pick-row" onclick={() => chooseEquipmentForCraft(row.uuid)}>
              <span>{row.name}</span>
              <span class="dim small">ур. {row.level}</span>
            </button>
          {/each}
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if craftConfig}
  <div class="formula-overlay">
    <div class="formula-modal">
      <div class="formula-modal-head">
        <b>{craftConfig.spellSlot ? `Заклинание для: ${craftConfig.name}` : `Изготовление: ${craftConfig.name}`}</b>
        <button type="button" class="mini" onclick={() => (craftConfig = null)}>Закрыть</button>
      </div>
      {#if !craftConfig.hasFormula || !craftConfig.spellSlot}
        <div class="craft-inline-mobile" style="margin-bottom:8px;">
          {#if craftConfig.maxBatchSize > 1}
            <label>Кол-во (1–{craftConfig.maxBatchSize}): <input type="number" min="1" max={craftConfig.maxBatchSize} bind:value={craftConfig.quantity} /></label>
          {:else}
            <span class="dim small">Партия: 1 шт.</span>
          {/if}
          <label><input type="checkbox" bind:checked={craftConfig.spendCoins} /> Списать монеты</label>
        </div>
      {/if}
      {#if craftConfig.spellSlot}
        <div class="dim small" style="margin-bottom:6px;">
          {craftConfig.spellSlot.cantripOnly
            ? 'Выберите чары (обычаи героя показаны первыми):'
            : `Выберите заклинание 1–${craftConfig.spellSlot.maxRank} ранга (обычаи героя показаны первыми):`}
        </div>
        <input type="search" class="formula-search" bind:value={craftSpellSearch} placeholder="Поиск заклинания…" />
        <div class="formula-results">
          {#if craftSpellLoading}
            <p class="dim">Поиск…</p>
          {:else if !craftSpellRows.length}
            <p class="dim">Подходящих заклинаний не найдено.</p>
          {:else}
            {#each craftSpellRows as sp (sp.uuid)}
              <button type="button" class="formula-pick-row" onclick={() => startConfiguredCraft(sp.uuid)}>
                <span>{sp.name}</span>
                <span class="dim small">{sp.level > 0 ? `${sp.level} ранг` : 'чары'}</span>
              </button>
            {/each}
          {/if}
        </div>
      {:else}
        <button type="button" class="mini on" style="margin-top:8px;" onclick={() => startConfiguredCraft()}>
          Проверить Ремесло
        </button>
      {/if}
    </div>
  </div>
{/if}

{#if confirmActivation}
  {@const ca = confirmActivation}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="remove-shade" onclick={(event) => event.target === event.currentTarget && (confirmActivation = null)}>
    <div class="remove-dialog" role="dialog" aria-modal="true" aria-label="Использовать предмет">
      <header class="remove-head">
        <h3>{ca.itemName}</h3>
        <button type="button" class="remove-x" onclick={() => (confirmActivation = null)}>×</button>
      </header>
      <p class="dim small" style="margin:0">{ca.confirmationText ?? 'Списать одну штуку или открыть описание?'}</p>
      <div class="remove-actions">
        <button type="button" class="remove-btn" onclick={() => { const name = ca.itemName; const id = ca.itemId; confirmActivation = null; card(name, id); }}>Открыть описание</button>
        <button type="button" class="remove-btn" onclick={() => (confirmActivation = null)}>Отмена</button>
        <button
          type="button"
          class="remove-btn danger"
          onclick={() => {
            confirmActivation = null;
            if (actorId) void rollFlow.activateItem(actorId, ca, isOffline);
            else run({ type: 'activateItem', itemId: ca.itemId, activationId: ca.activationId });
          }}
        >Списать 1 шт.</button>
      </div>
    </div>
  </div>
{/if}

{#if removePrompt}
  {@const rp = removePrompt}
  {@const clamped = Math.max(1, Math.min(rp.quantity, Math.trunc(Number(rp.count) || 1)))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="remove-shade" onclick={(event) => event.target === event.currentTarget && (removePrompt = null)}>
    <div class="remove-dialog" role="dialog" aria-modal="true" aria-label="Удалить из инвентаря">
      <header class="remove-head">
        <h3>Удалить из инвентаря</h3>
        <div class="dim small">{rp.name}{#if rp.quantity > 1} · в наличии {rp.quantity} шт.{/if}</div>
      </header>
      {#if rp.quantity > 1}
        <div class="remove-block">
          <div class="remove-qty-row">
            <span class="dim small">Сколько убрать:</span>
            <div class="remove-stepper">
              <button type="button" class="remove-step" disabled={clamped <= 1} onclick={() => (removePrompt = { ...rp, count: Math.max(1, clamped - 1) })}>−</button>
              <input
                type="number"
                inputmode="numeric"
                min="1"
                max={rp.quantity}
                class="remove-num"
                value={rp.count}
                oninput={(e) => {
                  const v = Math.trunc(Number(e.currentTarget.value));
                  if (Number.isFinite(v) && v >= 1) removePrompt = { ...rp, count: Math.min(rp.quantity, v) };
                }}
              />
              <button type="button" class="remove-step" disabled={clamped >= rp.quantity} onclick={() => (removePrompt = { ...rp, count: Math.min(rp.quantity, clamped + 1) })}>+</button>
            </div>
          </div>
          <div class="remove-pills">
            <button type="button" class="remove-pill" class:on={clamped === 1} onclick={() => (removePrompt = { ...rp, count: 1 })}>1</button>
            {#if rp.quantity >= 4}
              {@const half = Math.floor(rp.quantity / 2)}
              <button type="button" class="remove-pill" class:on={clamped === half} onclick={() => (removePrompt = { ...rp, count: half })}>Половина ({half})</button>
            {/if}
            <button type="button" class="remove-pill" class:on={clamped === rp.quantity} onclick={() => (removePrompt = { ...rp, count: rp.quantity })}>Всё ({rp.quantity})</button>
          </div>
        </div>
        <div class="remove-actions">
          <button type="button" class="remove-btn" onclick={() => (removePrompt = null)}>Отмена</button>
          <button
            type="button"
            class="remove-btn primary"
            disabled={working}
            onclick={() => {
              const target = removePrompt!;
              const cnt = Math.max(1, Math.min(target.quantity, Math.trunc(Number(target.count) || 1)));
              removePrompt = null;
              run({ type: 'removeItem', itemId: target.id, count: cnt });
            }}
          >
            Удалить {clamped} шт.
          </button>
          <button
            type="button"
            class="remove-btn danger"
            disabled={working}
            onclick={() => {
              const target = removePrompt!;
              removePrompt = null;
              run({ type: 'removeItem', itemId: target.id });
            }}
          >
            Всё ({rp.quantity})
          </button>
        </div>
      {:else}
        <div class="remove-block">
          <div class="remove-confirm-text">Удалить предмет «{rp.name}» из инвентаря?</div>
        </div>
        <div class="remove-actions">
          <button type="button" class="remove-btn" onclick={() => (removePrompt = null)}>Отмена</button>
          <button
            type="button"
            class="remove-btn danger"
            disabled={working}
            onclick={() => {
              const target = removePrompt!;
              removePrompt = null;
              run({ type: 'removeItem', itemId: target.id });
            }}
          >
            Удалить
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if splitPrompt}
  {@const sp = splitPrompt}
  {@const maxTake = Math.max(1, sp.quantity - 1)}
  {@const clamped = Math.max(1, Math.min(maxTake, Math.trunc(Number(sp.count) || 1)))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="remove-shade" onclick={(event) => event.target === event.currentTarget && (splitPrompt = null)}>
    <div class="remove-dialog" role="dialog" aria-modal="true" aria-label="Разделить стопку">
      <header class="remove-head">
        <h3>Разделить стопку</h3>
        <div class="dim small">{sp.name} · в стопке {sp.quantity} шт.</div>
      </header>
      <div class="remove-block">
        <div class="remove-qty-row">
          <span class="dim small">Сколько отделить:</span>
          <div class="remove-stepper">
            <button type="button" class="remove-step" disabled={clamped <= 1} onclick={() => (splitPrompt = { ...sp, count: Math.max(1, clamped - 1) })}>−</button>
            <input
              type="number"
              inputmode="numeric"
              min="1"
              max={maxTake}
              class="remove-num"
              value={sp.count}
              oninput={(e) => {
                const v = Math.trunc(Number(e.currentTarget.value));
                if (Number.isFinite(v) && v >= 1) splitPrompt = { ...sp, count: Math.min(maxTake, v) };
              }}
            />
            <button type="button" class="remove-step" disabled={clamped >= maxTake} onclick={() => (splitPrompt = { ...sp, count: Math.min(maxTake, clamped + 1) })}>+</button>
          </div>
        </div>
        <div class="remove-pills">
          <button type="button" class="remove-pill" class:on={clamped === 1} onclick={() => (splitPrompt = { ...sp, count: 1 })}>1</button>
          {#if sp.quantity >= 3}
            {@const half = Math.floor(sp.quantity / 2)}
            <button type="button" class="remove-pill" class:on={clamped === half} onclick={() => (splitPrompt = { ...sp, count: half })}>Половина ({half})</button>
          {/if}
        </div>
      </div>
      <div class="remove-actions">
        <button type="button" class="remove-btn" onclick={() => (splitPrompt = null)}>Отмена</button>
        <button
          type="button"
          class="remove-btn primary"
          disabled={working}
          onclick={() => {
            const target = splitPrompt!;
            const cnt = Math.max(1, Math.min(Math.max(1, target.quantity - 1), Math.trunc(Number(target.count) || 1)));
            splitPrompt = null;
            run({ type: 'split', itemId: target.id, count: cnt });
          }}
        >
          Отделить {clamped} шт.
        </button>
      </div>
    </div>
  </div>
{/if}

{#snippet featChildren(children: FeatSlotView[], depth: number)}
  {#each children as child, c (c)}
    {#if child.feat}
      <button class="row child" style="padding-left: {12 + depth * 16}px" onclick={() => card(child.feat!.name, child.feat!.id)}>
        <span>{child.feat.name}</span>
      </button>
    {/if}
    {#if child.children?.length}
      {@render featChildren(child.children, depth + 1)}
    {/if}
  {/each}
{/snippet}

{#snippet dots(rank: number, label: string)}
  <!-- Ранг владения — точками ●○○○: слово — в подсказке и в разбивке. -->
  <span class="dots" title={label} aria-label={label}>{#each [1, 2, 3, 4] as step (step)}<span class="rank-dot" class:on={step <= rank}></span>{/each}</span>
{/snippet}

{#snippet itemRow(item: ItemRowView)}
  <div class="item" class:equipped={item.equipped}>
    <button class="item-main" onclick={() => card(item.name, item.id)}>
      <ItemIcon img={item.img} kind="equipment" type={item.type} size={30} />
      <span class="item-name">
        {item.identified ? item.name : `${item.name} (не опознано)`}
        <span class="dim small">{carryLabel(item)}{item.invested ? ' · инвестировано' : ''}{item.affixedToName ? ` · на: ${item.affixedToName}` : ''}{item.wandBroken ? ' · сломана' : ''}{item.hp?.destroyed ? ' · уничтожено' : item.hp?.broken ? ' · сломано' : ''}</span>
      </span>
    </button>
    {#if editable && actorId && item.wandBroken}
      <button type="button" class="mini spell-act" onclick={() => void rollFlow.startRepairWand(actorId, item.id, isOffline)}>Починить</button>
    {/if}
    {#if !item.identified && onlineOnly && actorId}
      <button
        type="button"
        class="mini"
        onclick={() => void rollFlow.startSpecialRoll(actorId, 'identify', { itemId: item.id, name: item.name }, false)}
      >
        Опознать
      </button>
    {/if}
    <!-- Надеть, снять, взять в руки, убрать, бросить, вложить — как у Ведущего в Ложе. -->
    <GearControls {item} disabled={!editable || working} {run} />
    {#if item.carryChoices.length > 1}
      <select class="carry" aria-label="Где: {item.name}" value={item.carryValue} disabled={!editable || working} onchange={(event) => setCarry(item, event.currentTarget.value)}>
        {#each item.carryChoices as option (option.value)}
          <option value={option.value} disabled={option.disabled !== null && option.value !== item.carryValue}>{option.label}{option.disabled && option.value !== item.carryValue ? ' — руки заняты' : ''}</option>
        {/each}
      </select>
    {/if}
    {#if item.invested !== null}
      <button class="mini invest" class:on={item.invested} disabled={!editable || working} title={item.invested ? 'Вложено: нажми, чтобы снять' : 'Нажми, чтобы вложить'} onclick={() => run({ type: 'invest', itemId: item.id })}>{item.invested ? 'вложено' : 'вложить'}</button>
    {/if}
    {#if consumable(item)}
      <span class="qty">
        <button class="mini" aria-label="Потратить одно" disabled={!editable || item.quantity <= 0} onclick={() => run({ type: 'quantity', itemId: item.id, value: item.quantity - 1 })}>−</button>
        <b>{item.quantity}</b>
        <button class="mini" aria-label="Добавить одно" disabled={!editable} onclick={() => run({ type: 'quantity', itemId: item.id, value: item.quantity + 1 })}>+</button>
      </span>
    {:else if item.quantity > 1}
      <b class="qty">×{item.quantity}</b>
    {/if}
    {#if editable && item.quantity > 1}
      <button
        type="button"
        class="mini"
        title={item.quantity === 2 ? 'Разделить стопку (отделить 1)' : 'Разделить стопку'}
        aria-label="Разделить стопку: {item.name}"
        disabled={working}
        onclick={() => {
          if (item.quantity === 2) {
            run({ type: 'split', itemId: item.id, count: 1 });
          } else {
            splitPrompt = {
              id: item.id,
              name: item.identified ? item.name : `${item.name} (не опознано)`,
              quantity: Math.max(2, item.quantity),
              count: 1,
            };
          }
        }}
      >⇹</button>
    {/if}
    {#if editable}
      <button
        type="button"
        class="mini"
        title={item.quantity > 1 ? 'Удалить часть или всё' : 'Удалить предмет'}
        disabled={working}
        onclick={() => {
          removePrompt = {
            id: item.id,
            name: item.identified ? item.name : `${item.name} (не опознано)`,
            quantity: Math.max(1, item.quantity),
            count: 1,
          };
        }}
      >×</button>
    {/if}
  </div>
{/snippet}

<style>
  /* Минималистичное оформление: минимум рамок, разделы тонкими линиями, подписи мелкими заглавными,
     числа ровными цифрами, ранг — точками. */
  .empty {
    padding: 40px 20px;
    text-align: center;
  }

  .remove-shade {
    position: fixed;
    inset: 0;
    z-index: 65;
    background: rgba(0, 0, 0, 0.72);
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }

  .remove-dialog {
    width: min(560px, 100%);
    max-height: 85vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    border-radius: 16px 16px 0 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
  }

  .remove-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .remove-head h3 {
    margin: 0;
    font-size: 18px;
  }

  .remove-x {
    width: 34px;
    height: 34px;
    padding: 0;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 18px;
    line-height: 1;
    flex: none;
  }

  .remove-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .remove-confirm-text {
    font-size: 14px;
    line-height: 1.4;
    color: var(--text);
  }

  .remove-qty-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .remove-stepper {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .remove-step {
    min-width: 38px;
    min-height: 38px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
    font-size: 18px;
    font-weight: 600;
  }

  .remove-num {
    width: 68px;
    min-height: 38px;
    text-align: center;
    font-size: 17px;
    font-weight: 600;
    border-radius: 8px;
  }

  .remove-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .remove-pill {
    min-height: 32px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-soft);
    font-size: 13px;
  }

  .remove-pill.on {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 18%, var(--bg));
    color: var(--gold-bright);
    font-weight: 600;
  }

  .remove-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .remove-btn {
    flex: 1;
    min-width: 100px;
    min-height: 44px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
  }

  .remove-btn.primary {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 22%, var(--bg));
    color: var(--gold-bright);
  }

  .remove-btn.danger {
    border-color: var(--bad);
    background: color-mix(in srgb, var(--bad) 20%, var(--bg));
    color: #ffb2a8;
  }

  .big {
    font-size: 18px;
  }

  .sheet {
    flex: 1;
    min-height: 0;
    height: 100%;
    display: flex;
    flex-direction: column;
    font-variant-numeric: tabular-nums;
  }

  .hero {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 14px 6px;
    background: var(--bg);
  }

  .who {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .back-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    background: transparent;
    color: var(--text-soft);
    font-size: 16px;
    line-height: 1;
  }

  .names {
    flex: 1;
    min-width: 0;
  }

  .names h1 {
    margin: 0;
    font-family: var(--font-body);
    font-size: 19px;
    font-weight: 600;
    line-height: 1.2;
    color: var(--gold-bright);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sub-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px 10px;
    margin-top: 2px;
  }

  .sub {
    font-size: 13px;
    line-height: 1.3;
    color: var(--text-dim);
  }

  .build-toggle {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 9px;
    border: 1px solid var(--edge);
    border-radius: 8px;
    background: transparent;
    font-size: 12px;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .pdf-btn {
    flex: none;
    padding: 6px 8px;
    border: 1px solid var(--edge);
    border-radius: 8px;
    background: transparent;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--text-soft);
    white-space: nowrap;
  }

  .build-toggle.active {
    background: var(--green-deep);
    border-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .builder-host {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .hp {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    min-width: 64px;
    padding: 4px 2px;
    border: none;
    background: transparent;
    color: var(--text);
  }

  .hp-numbers {
    line-height: 1;
  }

  .hp-value {
    font-size: 24px;
    font-weight: 600;
  }

  .hp-value.low {
    color: var(--bad);
  }

  .hp-max {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-dim);
  }

  .hp-temp {
    margin-left: 3px;
    font-size: 14px;
    color: var(--info);
  }

  .hp-label {
    margin-top: 3px;
    font-size: 11px;
    color: var(--text-dim);
  }

  .hp-delta {
    margin-left: 4px;
    font-size: 12px;
    font-weight: 700;
  }

  .hp-delta.hurt {
    color: var(--bad);
  }

  .hp-delta.heal {
    color: var(--hp-good);
  }

  .bar-wrap {
    position: relative;
    height: 3px;
    overflow: visible;
  }

  .bar {
    height: 3px;
    border-radius: 2px;
    background: var(--line-strong);
    overflow: hidden;
  }

  .fill {
    height: 3px;
    background: var(--hp-good);
    transition: width 0.3s;
  }

  .fill.dragging {
    transition: none;
  }

  .hp-thumb-hit {
    position: absolute;
    top: 50%;
    transform: translate(-50%, -50%);
    width: 28px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    cursor: ew-resize;
    z-index: 3;
  }

  .hp-thumb {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--gold-bright);
    border: 1px solid var(--bg);
    box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.35);
    transition: transform 0.1s;
  }

  .hp-thumb-hit.dragging .hp-thumb {
    transform: scale(1.25);
  }

  .fill.mid {
    background: var(--warn);
  }

  .fill.low {
    background: var(--bad);
  }

  .status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 2px 14px 4px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip {
    padding: 2px 8px;
    border: 1px solid var(--edge);
    border-radius: 10px;
    background: transparent;
    font-size: 12px;
    color: var(--text);
  }

  .chip.bad {
    border-color: var(--bad);
    color: var(--bad);
  }

  .chip.warn {
    border-color: var(--warn);
    color: var(--warn);
  }

  .hero-points {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .pip {
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    background: transparent;
    position: relative;
    user-select: none;
    -webkit-user-select: none;
  }

  .pip::after {
    content: '';
    position: absolute;
    inset: 4px;
    border-radius: 50%;
    border: 1.5px solid var(--gold-dim);
  }

  .pip.on::after {
    border-color: var(--gold);
    background: var(--gold);
  }

  .pip.on.perm::after {
    border-color: #b4fff0;
    background: var(--crit);
    box-shadow: 0 0 7px rgba(59, 232, 176, 0.75);
  }

  .tabs-wrap {
    position: relative;
    flex: none;
  }

  .tabs {
    flex: none;
    display: flex;
    gap: 22px;
    overflow-x: auto;
    scrollbar-width: none;
    white-space: nowrap;
    padding: 0 28px 0 14px;
    border-bottom: 1px solid var(--line-strong);
    background: var(--bg);
  }

  .tabs-alert {
    position: absolute;
    right: 0;
    top: 2px;
    bottom: 2px;
    z-index: 2;
    padding: 0 10px 0 16px;
    border: none;
    border-left: 1px solid var(--gold);
    border-radius: 0;
    background: linear-gradient(90deg, transparent, var(--bg) 28%);
    color: var(--gold-bright);
    font-weight: 700;
    font-size: 13px;
    display: flex;
    align-items: center;
  }

  .tab {
    position: relative;
    padding: 10px 0 8px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    font-size: 15px;
    color: var(--text-dim);
  }

  .tab.active {
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .dot {
    position: absolute;
    top: 6px;
    right: -8px;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--gold-bright);
  }

  .content {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
    padding: 4px 16px 24px;
  }

  h3 {
    margin: 16px 0 6px;
    font-family: var(--font-body);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
  }

  /* Ранг точками: ●○○○ — обучен, ●●○○ — эксперт… */
  .dots {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    margin-left: 6px;
    vertical-align: middle;
  }

  .rank-dot {
    width: 6px;
    height: 6px;
    box-sizing: border-box;
    border-radius: 50%;
    border: 1px solid var(--dot-off);
  }

  .rank-dot.on {
    border-color: var(--text);
    background: var(--text);
  }

  .trio {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }

  .cell {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 0 0 0 14px;
    border: none;
    border-left: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .cell:first-child {
    padding-left: 0;
    border-left: none;
  }

  .cell-label {
    display: flex;
    align-items: center;
    font-size: 12px;
    color: var(--text-dim);
  }

  .cell-label .dots {
    margin-left: 6px;
  }

  .cell-value {
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
  }

  .big-value {
    font-size: 30px;
    line-height: 1.15;
  }

  .cell-value small {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-dim);
  }

  .note {
    margin: 6px 0 0;
  }

  .attrs {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
    text-align: center;
  }

  .attr {
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .attr-label {
    font-size: 11px;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }

  .attr-value {
    margin-top: 2px;
    font-size: 18px;
    font-weight: 600;
  }

  .partial-up {
    color: var(--gold-bright);
    font-size: 13px;
    margin-left: 1px;
    vertical-align: super;
  }

  .attr.key .attr-label,
  .attr.key .attr-value {
    color: var(--gold);
    font-weight: 600;
  }

  .attr.key::after {
    content: '';
    width: 18px;
    height: 2px;
    margin-top: 3px;
    background: var(--gold);
  }

  .fact {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    padding: 4px 0;
    border: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    color: var(--text);
    font-size: 14px;
    text-align: left;
  }

  .fact-label {
    flex: none;
    width: 96px;
    color: var(--text-dim);
  }

  .fact-value {
    flex: 1;
    min-width: 0;
  }

  .strong {
    font-weight: 600;
  }

  .profs {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    column-gap: 20px;
    row-gap: 8px;
    font-size: 14px;
  }

  .prof {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }

  .prof.untrained {
    color: var(--text-faint);
  }

  .prof-value {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .prof-value .dots {
    margin-left: 0;
  }

  .row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    width: 100%;
    min-height: 40px;
    padding: 6px 0;
    border: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .child {
    padding-left: 18px;
  }

  .recount {
    margin: 4px 14px;
  }

  .warn {
    color: var(--warn);
  }

  .mine-note {
    color: var(--info);
  }

  .plain-link {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--gold-bright);
    text-decoration: underline;
  }

  .temp-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 14px;
  }

  .temp-row span {
    flex: 1;
    font-size: 14px;
    color: var(--text-dim);
  }

  .temp-row input {
    width: 64px;
    text-align: center;
  }

  .temp-row .step {
    min-width: 40px;
    min-height: 36px;
  }

  .toggle-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }

  .toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
  }

  .toggle input {
    width: 20px;
    height: 20px;
  }

  .carry {
    max-width: 120px;
    font-size: 13px;
  }

  .invest {
    font-size: 12px;
  }

  .invest.on {
    color: var(--gold-bright);
  }

  /* Простой сворачиваемый блок переключателей над «Ударами». */
  .toggles-collapse {
    margin: 8px 0 6px;
  }

  .toggles-head-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 8px 11px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    background: var(--bg-raised);
    color: var(--text);
    font: inherit;
    font-size: 13.5px;
    font-weight: 600;
    text-align: left;
  }

  .toggles-arrow {
    color: var(--gold);
    font-size: 12px;
  }

  .toggles-full-list {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px 4px 2px;
  }

  /* «Действия»: название и ранг удара, справа — три кнопки атаки одним блоком. */
  .strikes-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
  }

  .attack-cols {
    display: grid;
    grid-template-columns: repeat(3, 50px);
    margin: 16px 0 6px;
    font-size: 11px;
    text-align: center;
    color: var(--text-dim);
  }

  .strike {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 0;
    border-top: 1px solid var(--line);
  }

  .strike-top,
  .strike-bottom {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .strike-top,
  .strike-bottom {
    flex-wrap: wrap;
    row-gap: 8px;
  }

  .strike-head {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .strike-name {
    max-width: 100%;
    overflow-wrap: anywhere;
    font-size: 16px;
    font-weight: 600;
  }

  @media (max-width: 375px) {
    .strike-head { flex-basis: 100%; }
    .attacks { margin-left: auto; }
    .strike-rank { flex-wrap: wrap; }
  }

  .strike.unready .strike-name {
    color: var(--text-dim);
  }

  .strike-rank {
    display: flex;
    align-items: center;
    margin-top: 4px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .strike-rank .dots {
    margin: 0 6px 0 0;
  }

  .unready-tag {
    color: var(--warn);
  }

  .attacks {
    display: grid;
    grid-template-columns: repeat(3, 50px);
    border: 1px solid var(--edge);
    border-radius: 8px;
    overflow: hidden;
  }

  .strike.unready .attacks {
    border-style: dashed;
  }

  .attack {
    height: 44px;
    padding: 0;
    border: none;
    border-left: 1px solid var(--edge);
    border-radius: 0;
    background: transparent;
    font-size: 15px;
    color: var(--text-soft);
  }

  .attack.first {
    border-left: 0 none;
    font-size: 17px;
    font-weight: 600;
    color: var(--text);
  }

  .strike.unready .attack {
    color: var(--text-dim);
  }

  .strike.unready .attack:not(.first) {
    border-left-style: dashed;
  }

  .trait-line {
    flex: 1 1 110px;
    min-width: 110px;
    font-size: 13px;
    line-height: 1.4;
    color: var(--text-dim);
  }

  .damage-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 0 1 auto;
    max-width: 100%;
    margin-left: auto;
  }

  .damage-roll {
    min-height: 36px;
    height: auto;
    padding: 6px 12px;
    border: none;
    border-radius: 8px;
    background: var(--chip);
    font-size: 14px;
    font-weight: 600;
    line-height: 1.25;
    color: var(--text);
    white-space: normal;
    overflow-wrap: anywhere;
    text-align: center;
    flex: 0 1 auto;
    min-width: 0;
  }

  .damage-roll.crit {
    flex: none;
    padding: 6px 10px;
    font-size: 13px;
    font-weight: 400;
    color: var(--text-soft);
    white-space: nowrap;
  }

  /* «Навыки»: одна строка на навык. */
  .skill {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 40px;
    padding: 0;
    border: none;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .skill-name {
    flex: 1;
    min-width: 0;
    font-size: 15px;
  }

  .skill-attr {
    margin-left: 6px;
    font-size: 12px;
    color: var(--text-faint);
  }

  .skill-value {
    width: 38px;
    text-align: right;
    font-size: 16px;
  }

  .skill.untrained .skill-value {
    font-weight: 400;
    color: var(--text-faint);
  }


  .glyph {
    font-family: 'Pathfinder2eActions', var(--font-body);
    color: var(--gold-bright);
  }

  .spent {
    text-decoration: line-through;
    opacity: 0.6;
  }


  .pips-row,
  .group-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 0 4px;
  }


  .group-head {
    flex-wrap: wrap;
    font-size: 14.5px;
    font-weight: 700;
    color: var(--gold-bright);
    margin-top: 8px;
    padding-top: 8px;
    border-top: 3px solid var(--gold);
    border-bottom: 1px solid var(--line);
  }

  .entry {
    margin-bottom: 14px;
  }

  .entry-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding-top: 6px;
    border-top: 3px solid var(--gold);
  }

  .entry-title {
    min-width: 0;
  }

  .entry h3 {
    margin-bottom: 2px;
  }

  .spell {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    row-gap: 4px;
    column-gap: 8px;
    padding: 4px 0;
    border-bottom: 1px solid var(--line);
  }

  .spell-name {
    flex: 1;
    min-width: 0;
    padding: 6px 0;
    border: none;
    background: transparent;
    text-align: left;
  }

  .mini {
    padding: 4px 10px;
    font-size: 13px;
  }




  .wide-button {
    width: 100%;
    margin: 10px 0 4px;
  }

  .unbound {
    padding: 6px 12px 0;
  }

  .wallet {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
  }

  .wallet .coin {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }

  .wallet input {
    width: 70px;
    text-align: right;
  }

  .plain-line {
    background: transparent;
    border: none;
    padding: 4px 0;
    text-align: left;
    color: var(--text);
  }

  .plain-line:disabled {
    opacity: 1;
    cursor: default;
  }

  .over-max {
    color: var(--bad);
    font-weight: 600;
    font-size: 14px;
  }

  .pips-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 0;
  }

  .money {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 6px 4px;
    border-radius: var(--radius);
  }

  .item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 0;
    border-bottom: 1px solid var(--line);
  }

  .item-main {
    flex: 1 1 130px;
    min-width: 110px;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 2px;
    border: none;
    background: transparent;
    text-align: left;
  }

  .carry {
    max-width: 115px;
    min-width: 0;
    flex: 0 1 auto;
    font-size: 12px;
    padding: 4px 6px;
  }

  .act-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: 30px;
    height: 30px;
    padding: 0 7px;
    border-radius: 8px;
    border: 1px solid var(--gold-dim);
    background: var(--green-deep);
    color: var(--gold-bright);
    font-size: 14px;
    line-height: 1;
  }

  .act-btn.has-effect {
    border-color: var(--green-bright, #2fa866);
  }

  .act-btn.on {
    border-color: var(--accent, #d99b2e);
    background: var(--accent-soft, rgba(217, 155, 46, 0.22));
    color: var(--accent, #f2be5c);
  }

  .act-btn .eff-dot {
    font-size: 11px;
    line-height: 1;
    color: var(--green-bright, #2fa866);
  }

  .act-btn.inactive {
    opacity: 0.48;
    border-style: dashed;
    border-color: var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-dim);
  }

  .act-btn.inactive .glyph {
    color: var(--text-dim);
  }

  .act-uses {
    font-size: 11px;
    color: var(--text-soft);
  }

  .act-hint-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    margin: 6px 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-raised);
    color: var(--gold-bright);
    font-size: 12px;
  }

  .effect-btns {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    margin: 10px 0 4px;
  }

  .effect-btns .wide-button {
    margin: 0;
    font-size: 13px;
    padding: 8px 6px;
  }

  .action-entry {
    border-bottom: 1px solid var(--line);
  }

  .action-desc {
    padding: 0 0 6px 18px;
    line-height: 1.4;
  }

  .item-name {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .item.equipped .item-name {
    color: var(--gold-bright);
  }

  .qty {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex: none;
  }

  .effect-line {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .effect-line .row {
    flex: 1;
    min-width: 0;
  }

  .effect-name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .text {
    line-height: 1.5;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 13px;
  }

  .repair-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 0 6px;
    border-bottom: 1px solid var(--line);
  }

  .act-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .act-link {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 4px 0;
    border: none;
    background: transparent;
    color: var(--text);
    text-align: left;
  }

  .aff-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    margin-bottom: 8px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .aff-box.due {
    border-color: var(--bad);
  }

  .aff-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .aff-name-btn {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--ink) 35%, transparent);
    text-underline-offset: 2px;
    cursor: pointer;
  }

  .aff-due {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 1px 6px;
    border-radius: 8px;
    font-size: 11px;
    font-weight: 600;
    background: color-mix(in srgb, var(--bad) 20%, transparent);
    color: var(--bad);
  }

  .aff-due-x {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 20px;
    min-height: 20px;
    padding: 0 2px;
    margin: -2px -4px -2px 0;
    border: none;
    border-radius: 50%;
    background: transparent;
    color: inherit;
    font-size: 15px;
    line-height: 1;
  }

  .aff-roll {
    align-self: flex-start;
    margin-top: 2px;
  }

  .sustain-btn.on {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .companion-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding-top: 8px;
  }

  .comp-tab {
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--bg-soft);
    color: var(--text-dim);
    font-size: 13px;
  }

  .comp-tab.active {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 18%, var(--bg-soft));
    color: var(--gold-bright);
  }

  .btn-spin {
    width: 12px;
    height: 12px;
    border: 2px solid var(--line-strong);
    border-top-color: var(--gold-bright);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .step.set-hp {
    padding: 0 10px;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .spells-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 0 4px;
  }

  .swap-toggle,
  .shop-btn,
  .pick-slot-btn {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    font-size: 13px;
    border: 1px solid var(--edge);
    border-radius: 8px;
    background: var(--bg-soft);
    color: var(--text);
  }

  .swap-toggle.active {
    background: var(--green-deep);
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .shop-line {
    padding: 6px 0 2px;
  }

  .spell.empty-slot {
    justify-content: space-between;
  }

  .add-spell-row {
    padding: 4px 0 6px;
  }

  .mini.danger {
    color: var(--bad);
    border-color: var(--bad);
    width: auto;
    padding: 0 7px;
    font-size: 12px;
  }
  .formula-overlay {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(8, 10, 14, 0.85);
    display: flex;
    flex-direction: column;
    padding: 16px;
  }
  .formula-modal {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 10px;
    background: var(--bg);
    border: 1px solid var(--edge);
    border-radius: 10px;
    padding: 12px;
    min-height: 0;
  }
  .formula-modal-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .formula-search {
    width: 100%;
  }
  .formula-results {
    flex: 1;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .formula-pick-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 10px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid var(--edge);
    border-radius: 6px;
    color: inherit;
    text-align: left;
  }
  .craft-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 10px;
  }
  .craft-check-btn {
    border: 1px solid var(--edge);
    border-radius: 6px;
    padding: 6px 10px;
    background: rgba(255, 255, 255, 0.04);
    color: inherit;
  }
  .craft-tags,
  .craft-card-actions,
  .craft-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  .tag-pill {
    padding: 2px 6px;
    border-radius: 4px;
    font-size: 11px;
    border: 1px solid var(--edge);
  }
  .tag-pill.on {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }
  .craft-card {
    padding: 8px 10px;
    border: 1px solid var(--edge);
    border-radius: 8px;
    margin-bottom: 10px;
  }
  .craft-card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 6px;
  }
  .craft-formula-row {
    padding: 8px 0;
    border-bottom: 1px solid var(--edge);
  }
  .craft-formula-main {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
    margin-bottom: 4px;
  }
  .craft-inline-mobile {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
    margin-top: 6px;
    padding: 6px 8px;
    border-left: 2px solid var(--gold-dim);
    font-size: 12px;
  }
  .craft-inline-mobile input[type='number'] {
    width: 52px;
  }
  .link-btn {
    background: none;
    border: 0;
    padding: 0;
    color: inherit;
    font-weight: 500;
    text-align: left;
  }
  .actions-top-bar {
    display: flex;
    gap: 8px;
    margin-bottom: 10px;
  }
  .basic-actions-btn {
    flex: 1;
    min-height: 40px;
    border-radius: 10px;
    border: 1px solid var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 12%, var(--bg-raised));
    color: var(--gold-bright);
    font-weight: 600;
    font-size: 14px;
  }
  .special-card {
    padding: 8px 10px;
    margin-bottom: 10px;
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    background: var(--bg-raised);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .magus-bar {
    padding: 5px 8px;
    margin-bottom: 8px;
    border: 1px solid var(--line-strong, var(--gold-dim));
    border-radius: 10px;
    background: var(--bg-raised);
  }
  .magus-bar-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
  }
  .magus-bar-row .spacer {
    flex: 1 1 auto;
  }
  .magus-chip {
    display: inline-flex;
    align-items: center;
    padding: 2px 8px;
    border-radius: 999px;
    border: 1px solid var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-raised));
    color: var(--gold-bright);
    font-size: 12px;
    font-weight: 600;
    white-space: nowrap;
  }
  .magus-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--text-dim);
    white-space: nowrap;
  }
  .magus-sel {
    max-width: 112px;
    font-size: 12px;
    padding: 3px 6px;
  }
  .magus-exit {
    padding: 3px 7px;
  }
  .magus-ss-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .magus-ss-row select {
    font-size: 12px;
    padding: 3px 6px;
  }
  .magus-spell-sel {
    flex: 1 1 160px;
    max-width: 100%;
  }
  .special-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ani-pick {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .ani-opt-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .ani-opt {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }
  .action-head-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .action-head-row .row {
    flex: 1;
    min-width: 0;
  }
  .spell-actions {
    width: 100%;
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 0;
  }
  .spell-act {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }
  .spell-cast-btn {
    background: rgba(209, 176, 102, 0.14);
    font-weight: 500;
  }
  .active-sustain-box {
    margin: 6px 0 10px;
    padding: 8px 10px;
    border: 1px solid var(--gold-dim);
    border-radius: 7px;
    background: rgba(209, 176, 102, 0.08);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .active-sustain-title {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--gold-bright);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .active-sustain-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .active-sustain-btns {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .aff-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .ammo-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    font-size: 12px;
  }
  .ammo-select {
    max-width: 210px;
    min-height: 34px;
    font-size: 12px;
    padding: 3px 6px;
  }
  .ammo-chambers {
    padding: 2px 7px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--gold-bright);
    white-space: nowrap;
  }
  .invest-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
  }
  .bad-text {
    color: var(--bad, #d66);
  }
</style>
