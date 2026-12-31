<script lang="ts">
  import type { AfflictionView, EffectView, EngineCommand, FeatSlotView, FormulaEntryView, ItemActivationView, ItemCastContext, ItemCastingView, ItemRowView, ItemSpellView, ModifierView, RollRequest, SheetView, SpellEntryView, SpellView, StatView, TraitView } from '@lodge/core';
  import { filterListTraits, type ParsedAffliction } from '@lodge/data';
  import GearControls from './GearControls.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import { longpress } from './longpress';
  import RichText from './RichText.svelte';
  import UsePips from './UsePips.svelte';
  import type { RichContext } from './rich-text';

  /**
   * Лист актёра: персонаж, существо, ловушка. Общий для Ложи и Путеискателя.
   * Лист ничего не считает: он показывает готовый «вид» и сообщает наружу, что Ведущий хочет изменить.
   */
  interface Props {
    view: SheetView;
    context: RichContext;
    /** Состояния, которые можно повесить. */
    conditions?: { slug: string; name: string; valued: boolean }[];
    /** Только просмотр: без кнопок изменения (так лист будет выглядеть на телефоне игрока). */
    readonly?: boolean;
    oncommand?: (command: EngineCommand) => void;
    /** Нажали на предмет, черту, заклинание: показать его карточку. */
    onitem?: (itemId: string) => void;
    onlink?: (uuid: string, rank?: number | null) => void;
    /** Просят добавить запись из библиотеки: «effect», «equipment», «feat», «spell». */
    onadd?: (kind: string) => void;
    /** Просят прикрепить свою картинку (clear — убрать её). Нет обработчика — портрет не меняется. */
    onportrait?: (clear: boolean) => void;
    /** Просят бросок: проверку, удар, урон. Нет обработчика — кнопок бросков нет. */
    onroll?: (request: RollRequest) => void;
    /** «Использовать» действие или реакцию из листа. */
    onuse?: (itemId: string) => void;
    /** Базовое действие по ключу (например, «Поднять щит»). */
    onaction?: (key: string) => void;
    /** Открыть окно базовых действий. */
    onbasic?: () => void;
    /** Заклинание со спасброском: испытание для нескольких целей. */
    onsave?: (spell: SpellView) => void;
    /** Заклинание с противодействием (Блок 4.3). */
    oncounteract?: (spell: SpellView) => void;
    /** Активация предмета со спасброском: испытание для нескольких целей. */
    onactivatesave?: (act: ItemActivationView) => void;
    /** Заклинание по области: поставить его шаблон на карту . */
    ontemplate?: (spell: SpellView) => void;
    /** Открыть окно эффекта «на лету». */
    oncustom?: () => void;
    /** Заклинание из листа: открыть его карточку сразу на ранге rank . Нет — как onitem. */
    onspell?: (spellId: string, rank: number) => void;
    /** «Опознать…» у неопознанной вещи : окно проверки «Опознать магию» по правилам. */
    onidentify?: (item: ItemRowView) => void;
    /** Починка щита проверкой Ремесла (часть 7.1). */
    onrepair?: (itemId: string) => void;
    /** Спасбросок от недуга и лечение болезни . */
    onafflictionsave?: (afflictionId: string) => void;
    ontreataffliction?: (afflictionId: string) => void;
    /** Открыть карточку недуга (работает и для способностей существ, и если источник удалён). */
    onafflictioncard?: (affliction: AfflictionView) => void;
    /** Переключение между хозяином и фамильяром/спутником . */
    onselectactor?: (actorId: string) => void;
    /** Бросок произвольной формулы урона из описания в листе. */
    onrolldamage?: (req: { formula: string; types: string[]; label: string }) => void;
    /** Наложить недуг со способности существа / ловушки. */
    onapplyaffliction?: (affliction: ParsedAffliction) => void;
    /** Открыть каталог выбора недуга во вкладке «Эффекты». */
    onpickaffliction?: () => void;
    /** Переключиться в Конструктор (для персонажей в Ложе), передаёт активную вкладку листа. */
    onopenbuilder?: (tab: string) => void;
    /** Создать копию в кампании (Ложа). */
    onduplicate?: () => void;
    /** Сохранить персонажа в файл (Ложа). */
    onexport?: () => void;
    /** Экспортировать лист персонажа в PDF . */
    onexportpdf?: () => void;
    /** Выбрать предмет/формулу ремесла из библиотеки . */
    onpickFormula?: (mode: 'learn' | 'buy' | 'craft' | 'gadget') => void;
    /** Выбрать заклинание из библиотеки для свитка/палочки/колоды чар при ремесле по формуле. */
    onpickCraftSpell?: (formula: FormulaEntryView, quantity: number, spendCoins: boolean) => void;
    /** Открыть выбор существа для заклинания призыва («Summon...»). */
    onsummon?: (spell: SpellView, entryId: string, rank: number) => void;
    /** Запустить «Эксплуатировать уязвимость» Тауматурга . */
    onexploit?: (prefer: 'auto' | 'mortal' | 'antithesis') => void;
    /** Запустить «Зачарованный удар» Магуса (Spellstrike, Remaster). */
    onmagusspellstrike?: (req: {
      strikeIndex: number;
      entryId?: string | null;
      spellId: string;
      rank: number;
      slotIndex?: number | null;
      map: 0 | 1 | 2;
      itemCast?: ItemCastContext | null;
    }) => void;
    /** Повесить эффект заклинания с палочки/свитка/посоха на выбранную цель (или на себя). */
    onapplyspelleffect?: (uuid: string, name: string, rank: number) => void;
    /** Перегрузка потраченной палочки (чистая проверка КС 10, Блок 3.5); optional spellAction сразу запускает заклинание. */
    onoverchargewand?: (itemId: string, after?: { kind: 'attack' | 'save' | 'damage' | 'counteract' | 'summon' | 'cast'; spell: ItemSpellView }) => void;
    /** Починка сломанной палочки проверкой Ремесла (Блок 3.5). */
    onrepairwand?: (itemId: string) => void;
    /** Активация препарата (drug, спасбросок Стойкости или добровольный провал). */
    ondrugactivation?: (act: ItemActivationView, opts?: { voluntaryFail?: boolean }) => void;
    /** Боевое действие заклинания с предмета (свиток, палочка, посох, сердце, активация). */
    onitemspellsave?: (item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null }, spell: ItemSpellView) => void;
    onitemspellcounteract?: (item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null }, spell: ItemSpellView) => void;
    onitemspellsummon?: (item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null }, spell: ItemSpellView) => void;
    onitemspelltemplate?: (spell: ItemSpellView) => void;
    /** Автозапуск перезарядки способности существа (Блок 6.3). */
    onactionrecharge?: (itemId: string) => void;
    /** Единая кнопка «Сотворить» для заклинания книги/существа (v0.5.4). */
    oncastspell?: (spell: SpellView, entry: SpellEntryView, rank: number, slot: number | null) => void;
    /** Единая кнопка «Сотворить» для заклинания с предмета (свиток, палочка, посох, сердце) (v0.5.4). */
    oncastitemspell?: (
      item: ItemCastingView,
      spell: ItemSpellView,
      ctx: { itemId: string; name: string; kind: ItemCastContext['kind']; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null },
      needOvercharge: boolean,
    ) => void;
  }

  let { view, context, conditions = [], readonly = false, oncommand, onitem, onlink, onadd, onportrait, onroll, onuse, onaction, onbasic, onsave, oncounteract, onactivatesave, ontemplate, oncustom, onspell, onidentify, onrepair, onafflictionsave, ontreataffliction, onafflictioncard, onselectactor, onrolldamage, onapplyaffliction, onpickaffliction, onopenbuilder, onduplicate, onexport, onexportpdf, onpickFormula, onpickCraftSpell, onsummon, onexploit, onmagusspellstrike, onapplyspelleffect, onoverchargewand, onrepairwand, ondrugactivation, onitemspellsave, onitemspellcounteract, onitemspellsummon, onitemspelltemplate, onactionrecharge, oncastspell, oncastitemspell }: Props = $props();
  let rechargeEditId = $state<string | null>(null);
  let repairOpen = $state(false);
  let hpExtraOpen = $state(false);
  let sheetMenuOpen = $state(false);
  let showUntrained = $state(false);
  let craftFormUuid = $state<string | null>(null);
  let craftQty = $state(1);
  let craftSpendCoins = $state(true);
  let animistModalOpen = $state(false);
  let animistSelected = $state<string[]>([]);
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
  let confirmActivation = $state<ItemActivationView | null>(null);
  let investStaffFor = $state<string | null>(null);
  let staffPayModes = $state<Record<string, 'charges' | 'slot-plus-charge'>>({});
  let staffEntryIds = $state<Record<string, string>>({});
  $effect(() => {
    void view.id;
    craftFormUuid = null;
    animistModalOpen = false;
    confirmActivation = null;
    investStaffFor = null;
  });
  const openSpell = (spell: SpellView): void => (onspell ? onspell(spell.id, spell.rank) : onitem?.(spell.id));
  const sheetContext = $derived<RichContext>({
    links: context.links,
    labels: context.labels,
    actions: {
      ...context.actions,
      ...(onrolldamage ? { damage: onrolldamage } : {}),
    },
  });
  const COMPANION_GLYPH: Record<string, string> = { familiar: '🐾', animal: '🐺', construct: '⚙', eidolon: '✨', summon: '🔮' };

  type SpellEntry = SheetView['spellcasting']['entries'][number];
  type SpellGroup = SpellEntry['groups'][number];
  /**
   * Зачёркнуто ли заклинание (по правилам): подготовленное место потрачено; у врождённого
   * кончились «раз в день»; у спонтанного кончились ячейки ранга; у фокусного — очки фокуса. Чары — никогда.
   */
  function spellSpent(entry: SpellEntry, group: SpellGroup, spell: SpellView): boolean {
    if (spell.cantrip || entry.category === 'ritual') return false;
    if (entry.category === 'prepared') return spell.expended;
    if (entry.category === 'innate') return Boolean(spell.uses && spell.uses.max > 0 && spell.uses.value <= 0);
    if (entry.category === 'spontaneous') return Boolean(group.rank > 0 && group.uses && group.uses.max > 0 && group.uses.value <= 0);
    if (entry.category === 'focus') return (view.spellcasting.focus?.value ?? 0) <= 0;
    return false;
  }

  /** Кружок палочки или посоха: палочка — сотворение на сегодня, посох — один заряд. */
  function itemSpend(item: SheetView['spellcasting']['items'][number]): void {
    run({ type: 'itemSpell', itemId: item.itemId, rank: item.kind === 'staff' ? 1 : (item.spells[0]?.rank ?? 1) });
  }
  const ITEM_KINDS: Record<string, string> = { wand: 'палочка', scroll: 'свиток', staff: 'посох', spellheart: 'сердце заклинаний' };

  function handleActivationClick(act: ItemActivationView): void {
    if (act.needsConfirm) {
      confirmActivation = act;
      return;
    }
    if (act.drugAffliction && ondrugactivation) {
      ondrugactivation(act);
      return;
    }
    if (act.spell && act.spell.uuid) {
      const ctx = { itemId: act.itemId, name: act.itemName, kind: 'activation' as const, activationId: act.activationId };
      if (act.spell.save && onitemspellsave) {
        onitemspellsave(ctx, act.spell);
        return;
      }
      if (act.spell.attack && onroll) {
        onroll({ kind: 'spell-attack', spellId: act.spell.uuid, rank: act.spell.rank, itemCast: { itemId: act.itemId, spellUuid: act.spell.uuid, rank: act.spell.rank, kind: 'activation', activationId: act.activationId, dcOverride: act.spell.dc ?? null, attackOverride: act.spell.attackMod ?? null } });
        return;
      }
      if (act.spell.damage && !act.roll && onroll) {
        onroll({ kind: 'spell-damage', spellId: act.spell.uuid, rank: act.spell.rank, itemCast: { itemId: act.itemId, spellUuid: act.spell.uuid, rank: act.spell.rank, kind: 'activation', activationId: act.activationId, dcOverride: act.spell.dc ?? null, attackOverride: act.spell.attackMod ?? null } });
        return;
      }
      if (act.spell.counteract && onitemspellcounteract) {
        onitemspellcounteract(ctx, act.spell);
        return;
      }
      if (act.spell.summon && onitemspellsummon) {
        onitemspellsummon(ctx, act.spell);
        return;
      }
    }
    if (act.save && onactivatesave) {
      onactivatesave(act);
      return;
    }
    run({ type: 'activateItem', itemId: act.itemId, activationId: act.activationId });
  }

  function itemCastFor(item: ItemCastingView, spell: ItemSpellView): ItemCastContext {
    const payMode = item.kind === 'staff' && item.spontaneousEntries?.length ? (staffPayModes[item.itemId] ?? 'charges') : 'charges';
    const pickedId = staffEntryIds[item.itemId] ?? item.spontaneousEntries?.[0]?.entryId ?? null;
    const spontEntryId = payMode === 'slot-plus-charge' ? pickedId : null;
    return {
      itemId: item.itemId,
      spellUuid: spell.uuid ?? '',
      rank: spell.rank,
      kind: item.kind,
      ...(payMode === 'slot-plus-charge' ? { staffPayMode: 'slot-plus-charge', spontaneousEntryId: spontEntryId } : {}),
    };
  }
  const canRoll = $derived(Boolean(onroll) && !readonly);
  const portraitKind = $derived(view.type === 'character' ? 'character' : view.type === 'hazard' ? 'hazard' : 'creature');
  const ownPortrait = $derived(view.img?.startsWith('campaign-assets/') ?? false);

  const isCharacter = $derived(view.type === 'character');
  const effCount = $derived(view.effects.length + view.afflictions.length);
  const tabs = $derived(
    isCharacter
      ? [
          { id: 'main', label: 'Главное' },
          { id: 'actions', label: 'Действия' },
          { id: 'skills', label: 'Навыки' },
          { id: 'spells', label: 'Колдовство' },
          { id: 'inventory', label: 'Инвентарь' },
          { id: 'effects', label: `Эффекты${effCount ? ` · ${effCount}` : ''}` },
          { id: 'feats', label: 'Способности' },
          { id: 'bio', label: 'О персонаже' },
          { id: 'crafting', label: 'Ремесло' },
        ]
      : [
          { id: 'block', label: 'Блок' },
          ...(view.inventory && view.inventory.sections.length ? [{ id: 'inventory', label: 'Инвентарь' }] : []),
          { id: 'effects', label: `Эффекты${effCount ? ` · ${effCount}` : ''}` },
          ...(view.texts.length ? [{ id: 'bio', label: 'Описание' }] : []),
        ],
  );
  let tab = $state('');
  let togglesOpen = $state(false);
  const current = $derived(tabs.some((item) => item.id === tab) ? tab : tabs[0]!.id);

  let hpInput = $state('');
  let conditionPick = $state('');
  let conditionValue = $state('1');
  let conditionUnit = $state<'unlimited' | 'rounds' | 'minutes' | 'hours' | 'encounter'>('unlimited');
  let conditionDuration = $state('1');
  const pickedCondition = $derived(conditions.find((option) => option.slug === conditionPick) ?? null);
  /** Продолжительный урон: формула и тип. */
  let persistentFormula = $state('');
  let persistentType = $state('fire');
  const PERSISTENT_TYPES: [string, string][] = [
    ['bleed', 'кровотечение'],
    ['fire', 'огонь'],
    ['acid', 'кислота'],
    ['cold', 'холод'],
    ['electricity', 'электричество'],
    ['poison', 'яд'],
    ['sonic', 'звук'],
    ['mental', 'ментальный'],
    ['spirit', 'духовный'],
    ['vitality', 'жизненная сила'],
    ['void', 'пустота'],
    ['force', 'силовой'],
    ['bludgeoning', 'дробящий'],
    ['piercing', 'колющий'],
    ['slashing', 'рубящий'],
  ];

  function addPersistent(): void {
    const formula = persistentFormula.trim();
    if (!formula) return;
    run({ type: 'persistent', formula, damageType: persistentType });
    persistentFormula = '';
  }

  function useAction(action: SheetView['actions']['encounter'][number]): void {
    if (action.specialAction === 'battle-medicine') {
      if (onaction) onaction('battle-medicine||medicine');
      else onbasic?.();
      return;
    }
    if (action.specialAction === 'bon-mot') {
      if (onaction) onaction('bon-mot||diplomacy');
      else onbasic?.();
      return;
    }
    if (action.specialAction === 'dirty-trick') {
      if (onaction) onaction('dirty-trick||thievery');
      else onbasic?.();
      return;
    }
    if (action.specialAction === 'inventor-overdrive') {
      run({ type: 'inventorOverdrive' });
      return;
    }
    if (action.specialAction === 'inventor-explode') {
      run({ type: 'inventorExplode' });
      return;
    }
    onuse?.(action.id);
    // Без эффекта на себя или у смешанных способностей (эффект + броски) открываем карточку с кнопками бросков.
    if (!action.selfEffect || action.hasRolls) onitem?.(action.id);
  }

  const useTitle = (action: SheetView['actions']['encounter'][number]): string =>
    action.exhausted
      ? 'Использования закончились'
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
            : action.selfEffect && action.hasRolls
              ? 'Использовать: повесит «' + action.selfEffect + '» и откроет описание для броска'
              : action.selfEffect
                ? 'Использовать: повесит «' + action.selfEffect + '» и запишет в журнал'
                : 'Использовать: запишет в журнал и откроет описание с кнопками бросков';

  const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);
  const run = (command: EngineCommand): void => oncommand?.(command);
  let removePrompt = $state<{ id: string; name: string; quantity: number; count: number } | null>(null);
  let confirmRemoveId = $state<string | null>(null);
  $effect(() => {
    void view.id;
    removePrompt = null;
    confirmRemoveId = null;
  });

  function togglePermanentHero(step: number): void {
    const hp = view.heroPoints;
    if (!hp || readonly) return;
    if (step <= hp.permanent) {
      run({ type: 'counter', name: 'heroPoints', value: hp.value, permanent: Math.max(0, hp.permanent - 1) });
    } else if (step <= hp.value) {
      run({ type: 'counter', name: 'heroPoints', value: hp.value, permanent: Math.min(hp.value, hp.permanent + 1) });
    } else {
      const nextVal = Math.min(hp.max, step);
      run({ type: 'counter', name: 'heroPoints', value: nextVal, permanent: Math.min(nextVal, hp.permanent + 1) });
    }
  }

  const COINS: { key: 'pp' | 'gp' | 'sp' | 'cp'; short: string; title: string }[] = [
    { key: 'pp', short: 'пм', title: 'Платиновые монеты' },
    { key: 'gp', short: 'зм', title: 'Золотые монеты' },
    { key: 'sp', short: 'см', title: 'Серебряные монеты' },
    { key: 'cp', short: 'мм', title: 'Медные монеты' },
  ];

  /** Ставит ровно столько монет этого достоинства; неверное число — поле возвращается к прежнему. */
  function setCoin(key: 'pp' | 'gp' | 'sp' | 'cp', field: HTMLInputElement): void {
    const value = Number(field.value);
    const before = view.inventory?.coins[key] ?? 0;
    if (!Number.isInteger(value) || value < 0) {
      field.value = String(before);
      return;
    }
    if (value !== before) run({ type: 'coins', coins: { [key]: value }, set: true });
  }
  const traitTitle = (trait: TraitView): string => (context.labels.traits[trait.slug]?.description ?? '').replace(/<[^>]+>/g, ' ').trim();

  /** Поле здоровья понимает «-5», «+3» и просто «20». */
  function applyHp(sign: 0 | 1 | -1): void {
    const raw = hpInput.trim().replace(',', '.').replace('−', '-');
    const value = Number(raw);
    if (raw === '' || Number.isNaN(value)) return;
    if (sign === 0) run(/^[+-]/.test(raw) ? { type: 'hp', delta: value } : { type: 'hp', value });
    else run({ type: 'hp', delta: sign * Math.abs(value) });
    hpInput = '';
  }

  let tempInput = $state('');
  function applyTemp(): void {
    const raw = tempInput.trim();
    const value = raw === '' ? 0 : Math.trunc(Number(raw.replace(',', '.')));
    if (Number.isNaN(value) || value < 0) return;
    run({ type: 'hp', temp: value });
    tempInput = '';
  }

  function setCounter(slug: 'dying' | 'wounded' | 'doomed', currentValue: number, clicked: number): void {
    // Нажатие на уже закрашенный последний кружок снимает одно значение.
    const value = clicked === currentValue ? clicked - 1 : clicked;
    run({ type: 'condition', slug, action: 'set', value });
  }

  /** Какие числа раскрыты в разбивку (нажатием на число в левой колонке). */
  let openStats = $state<Record<string, boolean>>({});
  const MODIFIER_TYPES: Record<string, string> = { ability: 'атрибут', proficiency: 'владение', item: 'предмет', status: 'состояние', circumstance: 'обстоятельство', potency: 'мощь', untyped: 'без типа' };
  const modifierTip = (modifier: ModifierView): string =>
    `${MODIFIER_TYPES[modifier.type] ?? modifier.type}${modifier.enabled ? '' : ' — не действует: бонусы и штрафы одного вида не складываются, берётся больший'}${modifier.itemId ? '. Нажми, чтобы открыть карточку' : ''}`;

  function setCarry(item: ItemRowView, value: string): void {
    if (value.startsWith('affix:')) run({ type: 'affixItem', itemId: item.id, hostId: value.slice('affix:'.length) });
    else if (value === 'slot') run({ type: 'carry', itemId: item.id, carry: 'worn', inSlot: true });
    else if (value === 'held1') run({ type: 'carry', itemId: item.id, carry: 'held', hands: 1 });
    else if (value === 'held2') run({ type: 'carry', itemId: item.id, carry: 'held', hands: 2 });
    else if (value === 'worn') run({ type: 'carry', itemId: item.id, carry: 'worn', inSlot: false });
    else if (value === 'dropped') run({ type: 'carry', itemId: item.id, carry: 'dropped' });
    else if (value === 'stowed') {
      const containerId = item.carryChoices.find((option) => option.value === 'stowed')?.containerId ?? null;
      if (containerId) run({ type: 'carry', itemId: item.id, carry: 'stowed', containerId });
    }
  }

  function addCondition(): void {
    if (!conditionPick) return;
    const value = pickedCondition?.valued ? Math.max(1, Math.trunc(Number(conditionValue)) || 1) : undefined;
    const duration = conditionUnit === 'unlimited' ? undefined : { value: Math.max(1, Math.trunc(Number(conditionDuration)) || 1), unit: conditionUnit };
    run({ type: 'condition', slug: conditionPick, action: 'increase', ...(value !== undefined ? { value } : {}), ...(duration ? { duration } : {}) });
    conditionPick = '';
    conditionValue = '1';
    conditionUnit = 'unlimited';
    conditionDuration = '1';
  }

  const kindOfEffect = (effect: EffectView): string => (effect.kind === 'condition' ? 'condition' : 'effect');

  const activeBreakdowns = $derived([
    ...(view.ac && openStats['ac'] && view.ac.modifiers.length ? [{ key: 'ac', label: 'КБ', modifiers: view.ac.modifiers }] : []),
    ...(view.perception && openStats[view.perception.slug] && view.perception.modifiers.length ? [{ key: view.perception.slug, label: view.perception.label, modifiers: view.perception.modifiers }] : []),
    ...view.saves.filter((s) => openStats[s.slug] && s.modifiers.length).map((s) => ({ key: s.slug, label: s.label, modifiers: s.modifiers })),
  ]);
</script>

{#snippet featChildren(children: FeatSlotView[], depth: number)}
  {#each children as child, childIndex (childIndex)}
    {#if child.feat}
      <div class="row child" style="padding-left: {depth * 18}px">
        <span class="slot-level"></span>
        <ItemIcon img={child.feat.img} kind="feat" size={20} />
        <button class="link" onclick={() => onitem?.(child.feat!.id)}>{child.feat.name}</button>
      </div>
    {/if}
    {#if child.children?.length}
      {@render featChildren(child.children, depth + 1)}
    {/if}
  {/each}
{/snippet}

{#snippet dots(rank: number | null | undefined, label = '')}
  {#if rank !== null && rank !== undefined}
    <span class="dots" title={label || undefined} aria-label={label || undefined}>
      {#each [1, 2, 3, 4] as step (step)}<span class="rank-dot" class:on={step <= rank} class:gold={rank >= 2}></span>{/each}
    </span>
  {/if}
{/snippet}

{#snippet traitList(traits: TraitView[])}
  {@const visible = filterListTraits(traits)}
  {#if visible.length}
    <span class="traits">
      {#each visible as trait (trait.slug)}<span class="trait" title={traitTitle(trait)}>{trait.label}</span>{/each}
    </span>
  {/if}
{/snippet}

{#snippet modifierChips(modifiers: ModifierView[])}
  <!-- В листе — только то, что действует сейчас; всё, с галочками, — в окне броска. -->
  <span class="mods">
    {#each modifiers.filter((modifier) => modifier.enabled) as modifier, index (index)}
      {#if modifier.itemId}
        <button class="mod from-item" class:off={!modifier.enabled} title={modifierTip(modifier)} onclick={() => onitem?.(modifier.itemId!)}>{modifier.label} {signed(modifier.value)}</button>
      {:else}
        <span class="mod" class:off={!modifier.enabled} title={modifierTip(modifier)}>{modifier.label} {signed(modifier.value)}</span>
      {/if}
    {/each}
  </span>
{/snippet}

{#snippet pips(label: string, slug: 'dying' | 'wounded' | 'doomed', data: { value: number; max: number })}
  <div class="pips" title={label}>
    <span class="pips-label">{label}</span>
    {#each Array.from({ length: data.max }, (_, index) => index + 1) as step (step)}
      <button class="pip" class:on={step <= data.value} disabled={readonly} aria-label="{label} {step}" onclick={() => setCounter(slug, data.value, step)}></button>
    {/each}
  </div>
{/snippet}

{#snippet itemRows(items: ItemRowView[], depth: number)}
  {#each items as item (item.id)}
    <div class="item-row" class:off={!item.equipped && (item.type === 'armor' || item.type === 'weapon' || item.type === 'shield')} style="padding-left: {8 + depth * 18}px">
      <ItemIcon img={item.img} kind="equipment" type={item.type} size={28} />
      <button class="link name" onclick={() => onitem?.(item.id)}>{item.realName ?? item.name}{#if !item.identified}<span class="unidentified" title="Игрок видит: {item.name}"> · не опознано</span>{/if}</button>
      {#if !item.identified && !readonly && onidentify}<button class="mini" title="Проверка «Опознать магию» по правилам: кто, каким навыком, КС по уровню вещи" onclick={() => onidentify(item)}>Опознать…</button>{/if}
      {#if item.hp}
        <span class="dim small" class:broken={item.hp.broken} title="Прочность: твёрдость {item.hp.hardness}, порог поломки {item.hp.brokenThreshold}">
          ОЗ {item.hp.value}/{item.hp.max}{item.hp.destroyed ? ' · уничтожен' : item.hp.broken ? ' · сломан' : ''}
        </span>
      {/if}
      {#if item.wandBroken}
        <span class="tag bad-tag" title="Палочка сломана перегрузкой — починить проверкой Ремесла">сломана</span>
        {#if !readonly && onrepairwand}
          <button class="mini" title="Починить проверкой Ремесла (КС {item.wandRepairDc ?? '?'})" onclick={() => onrepairwand?.(item.id)}>Починить</button>
        {/if}
      {/if}
      <GearControls {item} disabled={readonly} {run} />
      {#if item.affixedToName}
        <span class="dim small" title="Прикреплено к предмету">на: {item.affixedToName}</span>
      {/if}
      {#if item.invested !== null}
        <button class="mini" class:on={item.invested} disabled={readonly} title={item.invested ? 'Инвестировано: нажми, чтобы снять' : 'Не инвестировано: нажми, чтобы инвестировать'} onclick={() => run({ type: 'invest', itemId: item.id })}>
          ◆
        </button>
      {/if}
      <span class="qty">
        {#if !readonly}<button class="mini" aria-label="Меньше" onclick={() => run({ type: 'quantity', itemId: item.id, value: item.quantity - 1 })}>−</button>{/if}
        <span class="qty-value">{item.quantity}</span>
        {#if !readonly}<button class="mini" aria-label="Больше" onclick={() => run({ type: 'quantity', itemId: item.id, value: item.quantity + 1 })}>+</button>{/if}
        {#if !readonly && item.quantity > 1}<button class="mini" title="Разделить: отделить один предмет отдельной строкой — например, чтобы взять второй кинжал в другую руку" onclick={() => run({ type: 'split', itemId: item.id, count: 1 })}>⇹</button>{/if}
      </span>
      <span class="bulk" title="Масса">{item.bulk}</span>
      {#if readonly}
        <span class="dim small carry-text">{item.carryChoices.find((option) => option.value === item.carryValue)?.label ?? ''}</span>
      {:else}
        <select class="carry" value={item.carryValue} onchange={(event) => setCarry(item, event.currentTarget.value)}>
          {#each item.carryChoices as option (option.value)}
            <option value={option.value} disabled={option.disabled !== null && option.value !== item.carryValue}>{option.label}{option.disabled && option.value !== item.carryValue ? ' — руки заняты' : ''}</option>
          {/each}
        </select>
        {#if item.quantity > 1}
          <button
            class="mini danger"
            title="Убрать часть или всю стопку из листа"
            onclick={() => {
              confirmRemoveId = null;
              removePrompt = { id: item.id, name: item.name, quantity: item.quantity, count: 1 };
            }}
          >×</button>
        {:else if confirmRemoveId === item.id}
          <button
            class="mini danger"
            title="Подтвердить удаление"
            onclick={() => {
              confirmRemoveId = null;
              run({ type: 'removeItem', itemId: item.id });
            }}
          >Удалить?</button>
        {:else}
          <button class="mini danger" title="Убрать предмет из листа" onclick={() => (confirmRemoveId = item.id)}>×</button>
        {/if}
      {/if}
    </div>
    {#if item.children.length}{@render itemRows(item.children, depth + 1)}{/if}
  {/each}
{/snippet}

{#snippet strikes()}
  {#if view.strikes.length}
    <h3>Удары</h3>
    <div class="strikes">
      {#each view.strikes as strike (strike.slug + (strike.itemId ?? ''))}
        {@const ammoBlocked = Boolean(strike.ammoControl?.strict && (strike.ammoControl.unloaded || !strike.ammoControl.selectedAmmoId))}
        {@const strikeBlocked = Boolean(strike.fallen || strike.outOfStock || ammoBlocked)}
        <div class="strike" class:off={!strike.ready}>
          <div class="strike-top">
            <ItemIcon img={strike.img} kind="equipment" type="weapon" size={28} />
            <div class="strike-title">
              <div class="strike-head">
                {#if strike.itemId}<button class="link strike-name" onclick={() => onitem?.(strike.itemId!)}>{strike.label}</button>{:else}<span class="strike-name">{strike.label}</span>{/if}
                {#if strike.rank !== null && strike.rank !== undefined}
                  {@render dots(strike.rank, strike.rankLabel ?? '')}
                {/if}
                {#if !strike.ready}<span class="unready-tag">не в руках</span>{/if}
                {#if strike.isBomb}<span class="dim small" class:bad={strike.outOfStock}>· {strike.quantity ?? 0} шт.</span>{/if}
              </div>
              {#if strike.gearLabels?.length}<div class="small" style="overflow-wrap:anywhere">{strike.gearLabels.join(' · ')}</div>{/if}
              <div class="strike-sub dim small">
                {strike.melee ? 'ближний бой' : 'дальний бой'}{#if strike.range} · шаг {strike.range} фт{/if}
                {#if filterListTraits(strike.traits).length} · {filterListTraits(strike.traits).map((t) => t.label.toLowerCase()).join(', ')}{/if}
              </div>
            </div>
            <div class="strike-attacks" title={strike.breakdown}>
              {#each strike.variants as variant, index (index)}
                {#if canRoll}
                  <button
                    class="atk-btn chip-num roll"
                    class:first={index === 0}
                    disabled={strikeBlocked}
                    title={strike.outOfStock ? 'Бомбы закончились (0 шт.)' : ammoBlocked ? (strike.ammoControl?.unloaded ? 'Оружие разряжено — сначала перезаряди' : 'Нет подходящих боеприпасов') : `Бросить ${index + 1}-ю атаку`}
                    onclick={() => onroll?.({ kind: 'strike', strike: strike.slug, itemId: strike.itemId, variant: index as 0 | 1 | 2 })}
                  >{variant}</button>
                {:else}
                  <span class="atk-btn" class:first={index === 0}>{variant}</span>
                {/if}
              {/each}
            </div>
          </div>
          {#if strike.ammoControl && strike.itemId}
            {@const ac = strike.ammoControl}
            <div class="ammo-bar">
              <select
                class="ammo-select"
                disabled={readonly}
                value={ac.selectedAmmoId ?? ''}
                onchange={(e) => run({ type: 'selectAmmo', weaponId: strike.itemId!, ammoId: e.currentTarget.value || null })}
              >
                {#if !ac.options.length}
                  <option value="">Нет боеприпасов</option>
                {:else}
                  {#each ac.options as opt (opt.id)}
                    <option value={opt.id}>{opt.special ? '★ ' : ''}{opt.name} ({opt.uses ? `${opt.uses.value}/${opt.uses.max}` : opt.quantity})</option>
                  {/each}
                {/if}
              </select>
              {#if ac.capacity && ac.capacity > 1}
                <span class="dim small" class:bad={ac.unloaded}>Заряды: {ac.loaded ?? 0}/{ac.capacity}</span>
              {/if}
              {#if ac.reload >= 1 || ac.repeating}
                <span class="dim small" class:bad={ac.unloaded}>{ac.unloaded ? (ac.repeating ? 'Магазин пуст' : 'Разряжено') : 'Заряжено'}</span>
                {#if !readonly && (ac.unloaded || (ac.capacity && ac.capacity > 1 && (ac.loaded ?? 0) < ac.capacity))}
                  <button class="mini" title="Перезарядить оружие ({ac.reload} действ.)" onclick={() => run({ type: 'reloadWeapon', weaponId: strike.itemId! })}>↻ Перезарядить ({ac.reload})</button>
                {/if}
              {/if}
            </div>
          {/if}
          {#if strike.damage || strike.effects.length}
            <div class="strike-bottom">
              {#if strike.damage}
                {#if canRoll}
                  <button class="dmg-chip" title="Бросить урон" onclick={() => onroll?.({ kind: 'damage', strike: strike.slug, itemId: strike.itemId })}>{strike.damage}</button>
                  <button class="dmg-chip crit" title="Бросить критический урон{strike.critical ? `: ${strike.critical}` : ''}" onclick={() => onroll?.({ kind: 'damage', strike: strike.slug, itemId: strike.itemId, critical: true })}>Крит{strike.critical ? ` · ${strike.critical}` : ''}</button>
                {:else}
                  <span class="dmg-chip">{strike.damage}</span>
                {/if}
              {/if}
              {#if strike.effects.length}<span class="dim small">плюс {strike.effects.join(', ')}</span>{/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet actionList(title: string, actions: SheetView['actions']['encounter'])}
  {#if actions.length}
    <h3>{title}</h3>
    <div class="rows">
      {#each actions as action (action.id)}
        {@const rc = action.recharge ?? null}
        {@const isRecharging = Boolean(rc && rc.remaining > 0)}
        {@const actionCtx = sheetContext.actions?.check
          ? {
              ...sheetContext,
              actions: {
                ...sheetContext.actions,
                check: (c: Parameters<NonNullable<NonNullable<RichContext['actions']>['check']>>[0]) => {
                  sheetContext.actions?.check?.({ ...c, actionId: action.id });
                },
              },
            }
          : sheetContext}
        <div class="row" class:dim-row={isRecharging}>
          <ItemIcon img={action.img} kind="action" size={24} />
          <button class="link" onclick={() => onitem?.(action.id)}>{action.name}</button>
          {#if action.glyph}<span class="glyph">{action.glyph}</span>{/if}
          {#if action.frequency}<span class="dim small">{action.frequency}</span>{/if}
          {#if rc && !readonly}
            {#if rc.remaining > 0}
              <button
                type="button"
                class="mini recharge-pill active"
                title="Нажми, чтобы изменить или сбросить перезарядку"
                onclick={() => (rechargeEditId = rechargeEditId === action.id ? null : action.id)}
              >⏳ {rc.remaining} р.</button>
            {:else}
              <button
                type="button"
                class="mini recharge-pill"
                title="Запустить перезарядку ({rc.formula})"
                onclick={() => run({ type: 'startRecharge', itemId: action.id })}
              >⏳ {rc.formula}</button>
            {/if}
          {/if}
          {@render traitList(action.traits)}
          {#if action.affliction && onapplyaffliction && !readonly}
            <button class="mini aff-trigger" title="Наложить недуг на персонажа" onclick={() => onapplyaffliction?.(action.affliction!)}>☠ Наложить</button>
          {/if}
          {#if onuse && !readonly && (action.glyph || action.selfEffect || action.specialAction)}
            <span class="spacer"></span>
            <button class="mini act-btn" class:has-effect={Boolean(action.selfEffect)} class:inactive={action.exhausted || isRecharging} disabled={action.exhausted} title={useTitle(action)} onclick={() => useAction(action)}>{#if action.glyph}<span class="glyph">{action.glyph}</span>{/if}{#if action.selfEffect}<span class="eff-dot" aria-hidden="true">◎</span>{/if}</button>
          {/if}
        </div>
        {#if rc && rc.remaining > 0 && rechargeEditId === action.id && !readonly}
          <div class="recharge-edit">
            <span class="dim small">Перезарядка:</span>
            <button type="button" class="mini" onclick={() => run({ type: 'setRecharge', itemId: action.id, rounds: Math.max(0, rc.remaining - 1) })}>−1</button>
            <b class="small">{rc.remaining} раунд.</b>
            <button type="button" class="mini" onclick={() => run({ type: 'setRecharge', itemId: action.id, rounds: rc.remaining + 1 })}>+1</button>
            <button type="button" class="mini on" onclick={() => { rechargeEditId = null; run({ type: 'setRecharge', itemId: action.id, rounds: 0 }); }}>Готово</button>
          </div>
        {/if}
        <!-- У существ и ловушек описание сразу раскрыто: стат-блок читается целиком, без нажатий. -->
        {#if action.description}
          <div class="ability-text"><RichText html={action.description} context={actionCtx} {onlink} /></div>
        {/if}
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet toggles()}
  {#if view.toggles.length}
    {@const activeCount = view.toggles.filter((t) => !t.alwaysActive && t.checked).length}
    <div class="toggles-collapse">
      <button type="button" class="toggles-head-btn" aria-expanded={togglesOpen} onclick={() => (togglesOpen = !togglesOpen)}>
        <span>Переключатели{#if activeCount > 0} <span class="dim small">· {activeCount} вкл.</span>{/if}</span>
        <span class="toggles-arrow">{togglesOpen ? '▾' : '▸'}</span>
      </button>
      {#if togglesOpen}
        <div class="rows toggles-body">
          {#each view.toggles as toggle, ti (`${toggle.domain}:${toggle.option}:${toggle.itemId ?? ''}:${ti}`)}
            {#if toggle.alwaysActive}
              <div class="row toggle always-active">
                <span class="dim small" aria-hidden="true">•</span>
                <span>{toggle.label}{#if toggle.detail} <span class="dim small">({toggle.detail})</span>{/if}</span>
                {#if toggle.suboptions.length}
                  <select
                    disabled={readonly}
                    value={toggle.suboptions.find((option) => option.selected)?.value ?? ''}
                    onchange={(event) => run({ type: 'toggle', domain: toggle.domain, option: toggle.option, itemId: toggle.itemId, value: true, suboption: event.currentTarget.value })}
                  >
                    {#each toggle.suboptions as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
                  </select>
                {/if}
              </div>
            {:else}
              <label class="row toggle">
                <input type="checkbox" checked={toggle.checked} disabled={readonly || !toggle.enabled} onchange={(event) => run({ type: 'toggle', domain: toggle.domain, option: toggle.option, itemId: toggle.itemId, value: event.currentTarget.checked })} />
                <span>{toggle.label}{#if toggle.detail} <span class="dim small">({toggle.detail})</span>{/if}</span>
                {#if toggle.suboptions.length}
                  <select
                    disabled={readonly}
                    value={toggle.suboptions.find((option) => option.selected)?.value ?? ''}
                    onchange={(event) => run({ type: 'toggle', domain: toggle.domain, option: toggle.option, itemId: toggle.itemId, value: toggle.checked, suboption: event.currentTarget.value })}
                  >
                    {#each toggle.suboptions as option (option.value)}<option value={option.value}>{option.label}</option>{/each}
                  </select>
                {/if}
              </label>
            {/if}
          {/each}
        </div>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet spellcasting()}
  {@const spellEntries = [...view.spellcasting.entries].sort((a, b) => (a.category === 'focus' ? -1 : b.category === 'focus' ? 1 : 0))}
  {@const hasFocusEntry = spellEntries.some((entry) => entry.category === 'focus')}
  {#if view.sustainedSpells.length > 0 && !readonly}
    <div class="active-sustain-box">
      <div class="active-sustain-title">Активное поддержание</div>
      {#each view.sustainedSpells as sus (sus.id)}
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
              class="mini spell-roll on"
              title={sus.canExpand && sus.expandStep ? `Поддержать и расширить ауру на +${sus.expandStep} фт (1 действ.)` : 'Поддержать заклинание (1 действ.)'}
              onclick={() => run({ type: 'sustainSpell', spellId: sus.spellId, name: sus.name, rank: sus.rank, active: true, action: 'sustain' })}
            >
              {sus.canExpand && sus.expandStep ? `Поддержать (+${sus.expandStep} фт)` : 'Поддержать'}
            </button>
            <button
              type="button"
              class="mini danger"
              title="Прекратить поддержание"
              onclick={() => run({ type: 'sustainSpell', spellId: sus.spellId, name: sus.name, rank: sus.rank, active: false, action: 'stop' })}
            >
              ×
            </button>
          </span>
        </div>
      {/each}
    </div>
  {/if}
  <!-- Кружки: заполненный — доступно, пустой — потрачено. Заклинания фокусировки идут первыми,
       а кружки очков фокусировки — прямо рядом с ними. Нажатие на название — описание. -->
  {#if view.spellcasting.focus && !hasFocusEntry}
    {@const focus = view.spellcasting.focus}
    <p class="line pips-line">
      <b>Очки фокусировки</b>
      <UsePips max={focus.max} left={focus.value} label="очки фокусировки" disabled={readonly} onspend={() => run({ type: 'counter', name: 'focus', value: focus.value - 1 })} onrestore={() => run({ type: 'counter', name: 'focus', value: focus.value + 1 })} />
    </p>
  {/if}
  {#each spellEntries as entry (entry.id)}
    <h3 class:pips-line={entry.category === 'focus' && Boolean(view.spellcasting.focus)} class:focus-entry-head={entry.category === 'focus'}>
      <span>
        {entry.name}
        <span class="h-note">
          {#if entry.tradition}{entry.tradition.toLowerCase()}{/if}
          {#if entry.dc !== null} · КС {entry.dc}{/if}
          {#if entry.attack !== null} · атака {signed(entry.attack)}{/if}
        </span>
      </span>
      {#if entry.category === 'focus' && view.spellcasting.focus}
        {@const focus = view.spellcasting.focus}
        <UsePips max={focus.max} left={focus.value} label="очки фокусировки" disabled={readonly} onspend={() => run({ type: 'counter', name: 'focus', value: focus.value - 1 })} onrestore={() => run({ type: 'counter', name: 'focus', value: focus.value + 1 })} />
      {/if}
    </h3>
    {#each entry.groups.filter((group) => group.spells.length > 0 || (group.uses && group.uses.max > 0)) as group (group.id)}
      {@const spontaneous = entry.category === 'spontaneous' && group.rank > 0}
      {@const firstSpell = group.spells.find((item) => item && !item.cantrip)}
      <div class="spell-group">
        <span class="spell-rank">
          {group.label}
          <!-- Спонтанный: ячейки принадлежат рангу, а не заклинанию — кружки в строке ранга. -->
          {#if spontaneous && group.uses && group.uses.max > 0}
            <UsePips max={group.uses.max} left={group.uses.value} label="ячейки {group.rank} ранга" disabled={readonly} onspend={() => firstSpell && run({ type: 'castSpell', entryId: entry.id, spellId: firstSpell.id, rank: group.rank })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank })} />
          {/if}
        </span>
        <span class="spell-list">
          {#each group.spells as spell, index (index)}
            {#if spell}
              {@const spent = spellSpent(entry, group, spell)}
              <span class="spell-item">
                <button class="link spell" class:expended={spent} title={spell.rank > spell.baseRank ? `Откроется на ${spell.rank} ранге` : ''} onclick={() => openSpell(spell)}>
                  {spell.name}{#if spell.glyph}<span class="glyph"> {spell.glyph}</span>{/if}
                </button>
                <!-- Свой кружок — только у подготовленного места и у врождённого «N раз в день»; у чар — нет. -->
                {#if !spell.cantrip && entry.category === 'prepared'}
                  <UsePips max={1} left={spell.expended ? 0 : 1} label="подготовленное место" disabled={readonly} onspend={() => run({ type: 'castSpell', entryId: entry.id, spellId: spell.id, rank: group.rank, slot: index })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank, slot: index })} />
                {:else if !spell.cantrip && entry.category === 'innate' && spell.uses && spell.uses.max > 0}
                  <UsePips max={spell.uses.max} left={spell.uses.value} label="раз в день" disabled={readonly} onspend={() => run({ type: 'castSpell', entryId: entry.id, spellId: spell.id, rank: group.rank })} onrestore={() => run({ type: 'restoreSpell', entryId: entry.id, rank: group.rank, spellId: spell.id })} />
                {/if}
                {#if oncastspell && !readonly}
                  <button
                    class="mini spell-roll spell-cast-btn"
                    disabled={spent && !spell.cantrip}
                    title={spell.tabletopHint?.text || 'Сотворить заклинание'}
                    onclick={() => oncastspell?.(spell, entry, group.rank || spell.rank, entry.category === 'prepared' ? index : null)}
                  >
                    Сотворить
                  </button>
                  {#if canRoll && spell.areaShape && ontemplate}
                    <button
                      class="mini spell-roll spell-tpl-icon"
                      title="Поставить шаблон на карту: {spell.area}"
                      aria-label="Шаблон области: {spell.area}"
                      onclick={() => ontemplate?.(spell)}
                    >
                      ⌖
                    </button>
                  {/if}
                {:else}
                  {#if canRoll}
                    {#if spell.attack}<button class="mini spell-roll" title="Бросок атаки заклинанием" onclick={() => onroll?.({ kind: 'spell-attack', spellId: spell.id, rank: group.rank || spell.rank, entryId: entry.id, slot: entry.category === 'prepared' ? index : null })}>атака</button>{/if}
                    {#if spell.save && onsave}<button class="mini spell-roll" title="Спасбросок целей: {spell.save.basic ? 'простой, ' : ''}КС {spell.save.dc ?? '?'}{spell.area ? ', область ' + spell.area : ''}" onclick={() => onsave?.(spell)}>спасбр.</button>{/if}
                    {#if spell.damage}
                      {@const dmgLabel = spell.damageKind === 'healing' ? 'лечение' : spell.damageKind === 'both' ? 'леч./урон' : 'урон'}
                      <button class="mini spell-roll" title={spell.damageKind === 'healing' ? `Бросок лечения на ранге ${group.rank || spell.rank}` : spell.damageKind === 'both' ? `Бросок лечения или урона на ранге ${group.rank || spell.rank}` : `Бросок урона на ранге ${group.rank || spell.rank}`} onclick={() => onroll?.({ kind: 'spell-damage', spellId: spell.id, rank: group.rank || spell.rank, entryId: entry.id, slot: entry.category === 'prepared' ? index : null })}>{dmgLabel}</button>
                    {/if}
                    {#if spell.areaShape && ontemplate}<button class="mini spell-roll" title="Поставить шаблон на карту: {spell.area}" onclick={() => ontemplate?.(spell)}>шаблон</button>{/if}
                  {/if}
                  {#if !readonly && (spell.sustained || spell.expandableAura)}
                    {@const active = view.sustainedSpells.some((s) => s.spellId === spell.id)}
                    <button
                      class="mini spell-roll"
                      class:on={active}
                      title={spell.expandableAura ? 'Поддержать и расширить ауру (1 действ.)' : 'Поддержать заклинание (1 действ.)'}
                      onclick={() => run({ type: 'sustainSpell', spellId: spell.id, name: spell.name, rank: spell.rank, active: true, action: 'sustain' })}
                    >
                      поддержать
                    </button>
                  {/if}
                  {#if !readonly && spell.counteract && oncounteract}
                    <button class="mini spell-roll" title="Проверка Противодействия (Блок 4.3)" onclick={() => oncounteract?.(spell)}>противод.</button>
                  {/if}
                  {#if !readonly && spell.summon && onsummon}
                    <button
                      class="mini spell-roll summon-btn"
                      title="Призвать существо из бестиария (макс. уровень {spell.summon.maxLevel})"
                      onclick={() => onsummon?.(spell, entry.id, group.rank || spell.rank)}
                    >
                      Призвать…
                    </button>
                  {/if}
                {/if}
              </span>
            {:else}
              <span class="dim small">пусто</span>
            {/if}
          {:else}
            <span class="dim small">ничего не подготовлено</span>
          {/each}
        </span>
      </div>
    {/each}
  {:else}
    {#if !view.spellcasting.items.length}<p class="dim">Заклинаний нет.</p>{/if}
  {/each}
  {#if view.spellcasting.items.length}
    <h3>Палочки, свитки, посохи и сердца</h3>
    {#each view.spellcasting.items as item (item.itemId)}
      {@const payMode = item.kind === 'staff' && item.spontaneousEntries?.length ? (staffPayModes[item.itemId] ?? 'charges') : 'charges'}
      <div class="spell-group">
        <span class="spell-rank">
          <button class="link" onclick={() => onitem?.(item.itemId)}>{item.name}</button>
          <span class="dim small">
            · {ITEM_KINDS[item.kind] ?? item.kind}
            {#if item.hostName} · на: {item.hostName}{/if}
            {#if item.broken} · <b class="bad-text">сломана</b>{/if}
            {#if item.kind === 'staff' && item.uses} · заряды {item.uses.value} из {item.uses.max}{item.investedSlotRank ? ` (+${item.investedSlotRank} яч.)` : ''}{:else if item.uses} · сегодня {item.uses.value} из {item.uses.max}{:else if item.kind !== 'spellheart' && item.quantity > 1} · {item.quantity} шт.{/if}
          </span>
          {#if item.uses && item.uses.max > 0 && !item.broken && item.staffPrepared !== false}
            <UsePips max={item.uses.max} left={item.uses.value} label={item.kind === 'staff' ? 'заряды' : 'раз в день'} disabled={readonly} onspend={() => itemSpend(item)} onrestore={() => run({ type: 'itemSpell', itemId: item.itemId, rank: 1, restore: true })} />
          {/if}
          {#if !readonly}
            {#if item.canOvercharge && onoverchargewand}
              <button class="mini" title="Перегрузить палочку (чистая проверка КС 10: успех — сломана, провал — уничтожена)" onclick={() => onoverchargewand?.(item.itemId)}>⚡ Перегрузить</button>
            {/if}
            {#if item.broken}
              {#if onrepairwand}<button class="mini" title="Починить проверкой Ремесла (КС {item.repairDc ?? '?'})" onclick={() => onrepairwand?.(item.itemId)}>Починить (КС {item.repairDc ?? '?'})</button>{/if}
              <button class="mini" title="Починить палочку сразу (Ведущий)" onclick={() => run({ type: 'repairWand', itemId: item.itemId, instant: true })}>✓</button>
            {/if}
            {#if item.canPrepareStaff}
              <button class="mini" title={item.otherStaffPreparedName ? `Сегодня уже подготовлен: ${item.otherStaffPreparedName}` : 'Подготовить этот посох на день'} onclick={() => run({ type: 'prepareStaff', itemId: item.itemId })}>Подготовить</button>
            {/if}
            {#if item.canInvestSlot && item.preparedSlotOptions?.length}
              <button class="mini" class:on={investStaffFor === item.itemId} title="Вложить одну подготовленную ячейку в посох (+ранг зарядов, 1/день)" onclick={() => (investStaffFor = investStaffFor === item.itemId ? null : item.itemId)}>+ Вложить ячейку</button>
            {/if}
            {#if item.kind === 'staff' && item.spontaneousEntries?.length && item.staffPrepared !== false}
              <button
                class="mini"
                class:on={payMode === 'slot-plus-charge'}
                title="Переключить оплату: все заряды или 1 заряд посоха + 1 своя спонтанная ячейка нужного ранга"
                onclick={() => (staffPayModes = { ...staffPayModes, [item.itemId]: payMode === 'slot-plus-charge' ? 'charges' : 'slot-plus-charge' })}
              >
                {payMode === 'slot-plus-charge' ? '1+ячейка' : 'Заряды'}
              </button>
              {#if payMode === 'slot-plus-charge' && item.spontaneousEntries.length > 1}
                <select
                  class="mini"
                  value={staffEntryIds[item.itemId] ?? item.spontaneousEntries[0]?.entryId ?? ''}
                  onchange={(e) => (staffEntryIds = { ...staffEntryIds, [item.itemId]: e.currentTarget.value })}
                >
                  {#each item.spontaneousEntries as se (se.entryId)}
                    <option value={se.entryId}>{se.name}</option>
                  {/each}
                </select>
              {/if}
            {/if}
          {/if}
        </span>
        {#if investStaffFor === item.itemId && item.preparedSlotOptions?.length && !readonly}
          <div class="invest-row">
            <span class="dim small">Выбери ячейку для вложения:</span>
            {#each item.preparedSlotOptions as opt (`${opt.entryId}:${opt.rank}:${opt.slot}`)}
              <button class="mini" onclick={() => { investStaffFor = null; run({ type: 'chargeStaffSlot', itemId: item.itemId, entryId: opt.entryId, rank: opt.rank, slot: opt.slot }); }}>
                {opt.rank}р: {opt.spellName}
              </button>
            {/each}
            <button class="mini" onclick={() => (investStaffFor = null)}>Отмена</button>
          </div>
        {/if}
        <span class="spell-list">
          {#each item.spells as spell, index (index)}
            {@const cost = item.kind === 'staff' ? (payMode === 'slot-plus-charge' && spell.rank > 0 ? 1 : spell.cost) : 0}
            {@const activeSpont = item.spontaneousEntries?.find((e) => e.entryId === (staffEntryIds[item.itemId] ?? item.spontaneousEntries?.[0]?.entryId)) ?? item.spontaneousEntries?.[0] ?? null}
            {@const hasFreeSpont = payMode !== 'slot-plus-charge' || spell.rank <= 0 || Boolean(activeSpont && (activeSpont.slotsByRank[spell.rank] ?? 0) > 0)}
            {@const canOverchargeThis = Boolean(item.canOvercharge && onoverchargewand && !item.broken)}
            {@const cantPay = Boolean(item.broken || spell.spent || (item.kind === 'staff' && (item.staffPrepared === false || !hasFreeSpont || (item.uses && cost > item.uses.value))) || (item.kind === 'wand' && item.uses && item.uses.value <= 0 && !canOverchargeThis))}
            {@const needOvercharge = Boolean(canOverchargeThis && item.kind === 'wand' && item.uses && item.uses.value <= 0)}
            {@const ic = itemCastFor(item, spell)}
            <span class="spell-item">
              {#if spell.uuid}<button class="link spell" class:expended={Boolean(spell.spent)} onclick={() => onlink?.(spell.uuid!, spell.rank)}>{spell.name}{#if spell.glyph}<span class="glyph"> {spell.glyph}</span>{/if}</button>{:else}<span>{spell.name}</span>{/if}
              <span class="dim small">{spell.rank === 0 ? 'чары' : `${spell.rank} ранг`}{item.kind === 'staff' && cost > 0 ? (payMode === 'slot-plus-charge' ? ' · 1+яч.' : ` · ${cost} зар.`) : ''}</span>
              {#if !readonly && spell.uuid}
                {@const itemCtx = { itemId: item.itemId, name: item.name, kind: item.kind, ...(payMode === 'slot-plus-charge' ? { staffPayMode: 'slot-plus-charge' as const, spontaneousEntryId: ic.spontaneousEntryId ?? null } : {}) }}
                {#if oncastitemspell}
                  <button
                    class="mini spell-roll spell-cast-btn"
                    disabled={cantPay}
                    title={needOvercharge ? 'Палочка потрачена: нажми, чтобы перегрузить (КС 10) и сотворить' : item.kind === 'staff' ? (cost ? `Сотворить (${cost} зар.)` : 'Чары: зарядов не тратит') : item.kind === 'wand' ? 'Сотворить с палочки' : item.kind === 'spellheart' ? (spell.cantrip ? 'Чары: безлимитно' : 'Сотворить с сердца (1/день)') : 'Сотворить со свитка (свиток исчезает)'}
                    onclick={() => oncastitemspell?.(item, spell, itemCtx, needOvercharge)}
                  >
                    {needOvercharge ? '⚡ Сотворить' : 'Сотворить'}
                  </button>
                  {#if canRoll && spell.areaShape && onitemspelltemplate}
                    <button
                      class="mini spell-roll spell-tpl-icon"
                      title="Поставить шаблон на карту: {spell.area}"
                      aria-label="Шаблон области: {spell.area}"
                      onclick={() => onitemspelltemplate?.(spell)}
                    >
                      ⌖
                    </button>
                  {/if}
                {:else}
                  {#if canRoll}
                    {#if spell.attack}<button class="mini spell-roll" disabled={cantPay} title={needOvercharge ? 'Палочка потрачена: нажми, чтобы перегрузить (КС 10) и сразу бросить атаку' : 'Бросок атаки заклинанием с предмета'} onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'attack', spell }) : onroll?.({ kind: 'spell-attack', spellId: spell.uuid!, rank: spell.rank, itemCast: ic })}>{needOvercharge ? '⚡ атака' : 'атака'}</button>{/if}
                    {#if spell.save && onitemspellsave}<button class="mini spell-roll" disabled={cantPay} title={needOvercharge ? 'Палочка потрачена: нажми, чтобы перегрузить (КС 10) и сразу кинуть спасбросок' : `Спасбросок целей: КС ${spell.save.dc ?? '?'}`} onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'save', spell }) : onitemspellsave?.(itemCtx, spell)}>{needOvercharge ? '⚡ спасбр.' : 'спасбр.'}</button>{/if}
                    {#if spell.damage}
                      {@const itemDmgLabel = spell.damageKind === 'healing' ? 'лечение' : spell.damageKind === 'both' ? 'леч./урон' : 'урон'}
                      <button class="mini spell-roll" disabled={cantPay} title={needOvercharge ? 'Палочка потрачена: нажми, чтобы перегрузить (КС 10) и сразу бросить' : spell.damageKind === 'healing' ? `Бросок лечения на ранге ${spell.rank}` : spell.damageKind === 'both' ? `Бросок лечения или урона на ранге ${spell.rank}` : `Бросок урона на ранге ${spell.rank}`} onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'damage', spell }) : onroll?.({ kind: 'spell-damage', spellId: spell.uuid!, rank: spell.rank, itemCast: ic })}>{needOvercharge ? `⚡ ${itemDmgLabel}` : itemDmgLabel}</button>
                    {/if}
                    {#if spell.areaShape && onitemspelltemplate}<button class="mini spell-roll" title="Поставить шаблон на карту: {spell.area}" onclick={() => onitemspelltemplate?.(spell)}>шаблон</button>{/if}
                  {/if}
                  {#if (spell.sustained || spell.expandableAura)}
                    {@const active = view.sustainedSpells.some((s) => s.spellId === spell.uuid || s.name === spell.name)}
                    <button class="mini spell-roll" class:on={active} title="Поддержать заклинание (1 действ.)" onclick={() => run({ type: 'sustainSpell', spellId: spell.uuid!, name: spell.name, rank: spell.rank, active: true, action: 'sustain' })}>поддержать</button>
                  {/if}
                  {#if spell.counteract && onitemspellcounteract}
                    <button class="mini spell-roll" disabled={cantPay} title="Проверка Противодействия" onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'counteract', spell }) : onitemspellcounteract?.(itemCtx, spell)}>{needOvercharge ? '⚡ противод.' : 'противод.'}</button>
                  {/if}
                  {#if spell.summon && onitemspellsummon}
                    <button class="mini spell-roll summon-btn" disabled={cantPay} title="Призвать существо" onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'summon', spell }) : onitemspellsummon?.(itemCtx, spell)}>{needOvercharge ? '⚡ Призвать…' : 'Призвать…'}</button>
                  {/if}
                  {@const hasAnySpellButton = Boolean((canRoll && (spell.attack || (spell.save && onitemspellsave) || spell.damage || (spell.areaShape && onitemspelltemplate))) || spell.sustained || spell.expandableAura || (spell.counteract && onitemspellcounteract) || (spell.summon && onitemspellsummon))}
                  {#if !hasAnySpellButton}
                    <button class="mini spell-roll" disabled={cantPay} title={needOvercharge ? 'Перегрузить палочку (КС 10) и использовать предмет' : item.kind === 'staff' ? (cost ? `Потратить ${cost} заряд(а)` : 'Чары: зарядов не тратит') : item.kind === 'wand' ? 'Потратить дневной заряд палочки' : item.kind === 'spellheart' ? (spell.cantrip ? 'Чары: безлимитно' : 'Потратить заряд сердца (1/день)') : 'Использовать свиток (свиток исчезает)'} onclick={() => needOvercharge ? onoverchargewand?.(item.itemId, { kind: 'cast', spell }) : run({ type: 'itemSpell', itemId: item.itemId, rank: item.kind === 'staff' ? spell.rank : spell.rank, spellUuid: spell.uuid!, ...(payMode === 'slot-plus-charge' ? { staffPayMode: 'slot-plus-charge', spontaneousEntryId: ic.spontaneousEntryId ?? null } : {}) })}>{needOvercharge ? '⚡ использовать' : 'использовать'}</button>
                  {/if}
                {/if}
              {/if}
            </span>
          {/each}
        </span>
      </div>
    {/each}
  {/if}
{/snippet}

{#snippet effects()}
  <div class="rows">
    {#each view.effects as effect (effect.id)}
      <div class="row effect" class:expired={effect.expired}>
        <ItemIcon img={effect.img} kind={kindOfEffect(effect)} size={28} />
        <button class="link" onclick={() => onitem?.(effect.id)}>{effect.name}</button>
        {#if effect.remaining}<span class="dim small">{effect.remaining}</span>{/if}
        {#if effect.expired}<span class="tag">истёк</span>{/if}
        {#if effect.locked}<span class="tag" title="Наложено другим состоянием или эффектом">связано</span>{/if}
        <span class="spacer"></span>
        {#if !readonly && !effect.locked}
          {#if effect.value !== null}
            <button class="mini" aria-label="Уменьшить" onclick={() => (effect.kind === 'condition' && effect.slug ? run({ type: 'condition', slug: effect.slug, action: 'decrease' }) : run({ type: 'effectValue', itemId: effect.id, delta: -1 }))}>−</button>
            <span class="qty-value">{effect.value}</span>
            <button class="mini" aria-label="Увеличить" onclick={() => (effect.kind === 'condition' && effect.slug ? run({ type: 'condition', slug: effect.slug, action: 'increase' }) : run({ type: 'effectValue', itemId: effect.id, delta: 1 }))}>+</button>
          {/if}
          <button class="mini danger" title="Снять" onclick={() => (effect.kind === 'condition' && effect.slug ? run({ type: 'condition', slug: effect.slug, action: 'remove' }) : run({ type: 'removeItem', itemId: effect.id }))}>×</button>
        {:else if effect.value !== null}
          <span class="qty-value">{effect.value}</span>
        {/if}
      </div>
    {:else}
      <p class="dim">Состояний и эффектов нет.</p>
    {/each}
  </div>
  {#if !readonly}
    <div class="add-line">
      <select bind:value={conditionPick}>
        <option value="">состояние…</option>
        {#each conditions as option (option.slug)}<option value={option.slug}>{option.name}</option>{/each}
      </select>
      {#if pickedCondition?.valued}
        <input class="tiny-input" type="text" inputmode="numeric" bind:value={conditionValue} aria-label="Значение состояния" title="Значение состояния" />
      {/if}
      {#if conditionUnit === 'rounds' || conditionUnit === 'minutes' || conditionUnit === 'hours'}
        <input class="tiny-input" type="text" inputmode="numeric" bind:value={conditionDuration} aria-label="Длительность" />
      {/if}
      <select bind:value={conditionUnit} aria-label="Длительность состояния">
        <option value="unlimited">пока не снимут</option>
        <option value="rounds">раундов</option>
        <option value="minutes">минут</option>
        <option value="hours">часов</option>
        <option value="encounter">до конца боя</option>
      </select>
      <button disabled={!conditionPick} onclick={addCondition}>Повесить</button>
      <button onclick={() => onadd?.('effect')}>Эффект из библиотеки…</button>
      {#if oncustom}<button onclick={() => oncustom?.()} title="Свой эффект: название, бонус или штраф, длительность">Добавить свой эффект…</button>{/if}
    </div>
    <div class="add-line">
      <span class="dim small">Продолжительный урон:</span>
      <input class="short-input" type="text" placeholder="1d6" bind:value={persistentFormula} onkeydown={(event) => event.key === 'Enter' && addPersistent()} aria-label="Формула продолжительного урона" />
      <select bind:value={persistentType} aria-label="Тип продолжительного урона">
        {#each PERSISTENT_TYPES as [value, label] (value)}<option {value}>{label}</option>{/each}
      </select>
      <button disabled={!persistentFormula.trim()} onclick={addPersistent}>Повесить</button>
    </div>
  {/if}

  <div class="aff-header-row">
    <h3>Недуги</h3>
    {#if !readonly && onpickaffliction}
      <button class="mini" onclick={() => onpickaffliction?.()}>＋ Наложить недуг…</button>
    {/if}
  </div>
  {#if view.afflictions.length}
    <div class="rows">
      {#each view.afflictions as aff (aff.id)}
        <div class="aff-card" class:due={aff.dueCount > 0}>
          <div class="aff-head">
            {#if onafflictioncard}
              <button class="link" onclick={() => onafflictioncard?.(aff)}><b>{aff.name}</b></button>
            {:else if aff.sourceUuid}
              <button class="link" onclick={() => onlink?.(aff.sourceUuid!)}><b>{aff.name}</b></button>
            {:else}
              <b>{aff.name}</b>
            {/if}
            <span class="tag">{aff.kindLabel}</span>
            <span class="dim small">{aff.stage === 0 ? 'Инкубация' : `Стадия ${aff.stage}/${aff.stageCount}`}</span>
            {#if aff.virulent}<span class="tag">заразная</span>{/if}
            {#if aff.dueCount > 0}
              <span class="tag bad-tag due-pill">
                пора испытание{aff.dueCount > 1 ? ` ×${aff.dueCount}` : ''}
                {#if !readonly}
                  <button
                    type="button"
                    class="due-dismiss"
                    title="Снять напоминание до следующего срока"
                    aria-label="Снять напоминание: {aff.name}"
                    onclick={() => run({ type: 'dismissAfflictionDue', afflictionId: aff.id })}
                  >×</button>
                {/if}
              </span>
            {/if}
            {#if aff.treatBonus !== 0}<span class="tag">{aff.treatBonus > 0 ? `+${aff.treatBonus}` : aff.treatBonus} лечение</span>{/if}
            <span class="spacer"></span>
            {#if !readonly}
              <button class="mini" class:on={aff.revealed} title={aff.revealed ? 'Видно игроку на телефоне: нажми, чтобы скрыть' : 'Скрыто от игрока: видит только кнопку спасброска'} onclick={() => run({ type: 'revealAffliction', afflictionId: aff.id, value: !aff.revealed })}>
                {aff.revealed ? '👁 Показано' : 'Скрыто'}
              </button>
              <button class="mini" aria-label="Понизить стадию" onclick={() => run({ type: 'afflictionStage', afflictionId: aff.id, stage: aff.stage - 1 })}>−</button>
              <button class="mini" aria-label="Повысить стадию" disabled={aff.stage >= aff.stageCount} onclick={() => run({ type: 'afflictionStage', afflictionId: aff.id, stage: aff.stage + 1 })}>+</button>
              <button class="mini danger" title="Снять недуг" onclick={() => run({ type: 'removeAffliction', afflictionId: aff.id })}>×</button>
            {/if}
          </div>
          <div class="dim small">
            <RichText html={aff.stageText} context={sheetContext} inline {onlink} /> · Спасбросок: {aff.saveLabel} КС {aff.dc} · След. проверка: {aff.nextSaveText}
            {#if aff.maxDurationText} · Макс.: {aff.maxDurationText}{/if}
          </div>
          {#if !readonly && (onafflictionsave || ontreataffliction)}
            <div class="aff-actions">
              {#if onafflictionsave}
                <button class="mini" onclick={() => onafflictionsave?.(aff.id)}>Испытание ({aff.saveLabel} КС {aff.dc})</button>
              {/if}
              {#if ontreataffliction && aff.kind === 'disease'}
                <button class="mini" onclick={() => ontreataffliction?.(aff.id)}>Лечить болезнь</button>
              {/if}
            </div>
          {/if}
        </div>
      {/each}
    </div>
  {:else}
    <p class="dim small">Ядов, болезней и проклятий нет.</p>
  {/if}
{/snippet}

{#snippet inventory()}
  {#if view.inventory}
    <div class="inv-top">
      <!-- Монеты — четыре поля, каждое меняется отдельно. -->
      <span class="wallet" title="Монеты: платина, золото, серебро, медь">
        <b>Монеты:</b>
        {#each COINS as coin (coin.key)}
          {#if readonly}
            <span>{view.inventory.coins[coin.key]} {coin.short}</span>
          {:else}
            <label class="coin" title={coin.title}><input type="number" min="0" step="1" value={view.inventory.coins[coin.key]} onchange={(event) => setCoin(coin.key, event.currentTarget)} />{coin.short}</label>
          {/if}
        {/each}
      </span>
      <span><b>Всего:</b> {view.inventory.wealth}</span>
      <!-- Вес по правилам: больше 5 + Сила — «Перегружен», больше 10 + Сила нести нельзя. -->
      <span class:warn={view.inventory.bulk.encumbered && !view.inventory.bulk.overMax} class:bad={view.inventory.bulk.overMax} title="Перегружен после {view.inventory.bulk.encumberedAfter}, предел {view.inventory.bulk.max}">
        <b>Вес:</b> {view.inventory.bulk.value}{#if view.inventory.bulk.max} из {view.inventory.bulk.max} · перегруз после {view.inventory.bulk.encumberedAfter}{/if}
        {#if view.inventory.bulk.overMax} · больше предела: столько нести нельзя{:else if view.inventory.bulk.encumbered} · перегружен (неуклюжий 1, −10 фт){/if}
      </span>
      {#if view.inventory.invested}<span><b>Инвестировано:</b> {view.inventory.invested.value} из {view.inventory.invested.max}</span>{/if}
      <span class:warn={view.inventory.hands.used > view.inventory.hands.max} title="В руках можно держать не больше, чем рук">
        <b>Руки:</b> занято {view.inventory.hands.used} из {view.inventory.hands.max}{view.inventory.hands.items.length ? ` (${view.inventory.hands.items.join(', ')})` : ''}
      </span>
    </div>
    {#each view.inventory.sections as section (section.type)}
      <h3>{section.label}</h3>
      <div class="rows">{@render itemRows(section.items, 0)}</div>
    {:else}
      <p class="dim">Инвентарь пуст.</p>
    {/each}
    {#if !readonly}
      <div class="add-line"><button onclick={() => onadd?.('equipment')}>Предмет из библиотеки…</button></div>
    {/if}
  {/if}
{/snippet}

{#snippet texts()}
  {#each view.texts as item (item.id)}
    <h3>{item.label}{#if item.gm}<span class="h-note"> видно только Ведущему</span>{/if}</h3>
    <div class="text"><RichText html={item.html} context={sheetContext} {onlink} /></div>
  {:else}
    <p class="dim">Записей нет.</p>
  {/each}
{/snippet}

<div class="sheet" class:npc-sheet={!isCharacter}>
  <header class="head">
    {#if onportrait && !readonly}
      <div class="portrait">
        <button class="portrait-button" title="Нажми, чтобы прикрепить свою картинку" onclick={() => onportrait?.(false)}>
          <ItemIcon img={view.img} kind={portraitKind} size={60} />
        </button>
        {#if ownPortrait}<button class="portrait-clear" title="Убрать картинку" aria-label="Убрать картинку" onclick={() => onportrait?.(true)}>×</button>{/if}
      </div>
    {:else}
      <ItemIcon img={view.img} kind={portraitKind} size={60} />
    {/if}
    <div class="titles">
      <div class="title-row">
        <h2>{view.name}</h2>
        <span class="level-badge">
          <span class="level-label">{view.type === 'hazard' ? 'Ловушка' : view.type === 'npc' ? 'Существо' : view.type === 'familiar' ? 'Фамильяр' : 'Ур.'}</span>
          <span class="level-value">{view.level < 0 ? `−${Math.abs(view.level)}` : view.level}</span>
        </span>
        {#if view.type === 'npc' && !readonly}
          <div class="adjust" title="Элитное: +2 к броскам и КС, больше здоровья. Слабое: −2 и меньше здоровья">
            <button class="mini" class:on={view.adjustment === 'elite'} onclick={() => run({ type: 'adjustment', value: view.adjustment === 'elite' ? null : 'elite' })}>Элитное (+2)</button>
            <button class="mini" class:on={view.adjustment === 'weak'} onclick={() => run({ type: 'adjustment', value: view.adjustment === 'weak' ? null : 'weak' })}>Слабое (−2)</button>
          </div>
        {/if}
        {#if view.heroPoints}
          <div class="hero" title="Очки героизма: золото — сгораемые (до 1 после отдыха), бирюза — несгораемые. Долгое нажатие или ПКМ переключает тип">
            {#each Array.from({ length: view.heroPoints.max }, (_, index) => index + 1) as step (step)}
              <button
                class="pip gold"
                class:on={step <= view.heroPoints.value}
                class:perm={step <= view.heroPoints.permanent}
                disabled={readonly}
                aria-label="Очко героизма {step}{step <= view.heroPoints.permanent ? ' (несгораемое)' : ''}"
                use:longpress={!readonly ? () => togglePermanentHero(step) : undefined}
                oncontextmenu={(event) => {
                  if (readonly) return;
                  event.preventDefault();
                  togglePermanentHero(step);
                }}
                onclick={() => run({ type: 'counter', name: 'heroPoints', value: step === view.heroPoints!.value ? step - 1 : step })}
              ></button>
            {/each}
          </div>
        {/if}
      </div>
      {#if view.lines.length}
        <div class="lines">
          {#each view.lines as line, index (index)}
            <span>{#if line.label}<span class="dim">{line.label}:</span>{' '}{/if}{line.value}</span>
          {/each}
        </div>
      {/if}
      {#if (view.rarity && view.rarity !== 'common') || view.size || view.traits.length}
        <div class="head-traits">
          {#if view.rarity && view.rarity !== 'common'}<span class="trait rarity-{view.rarity}">{view.rarityLabel ?? view.rarity}</span>{/if}
          {#if view.size}<span class="trait size">{view.size}</span>{/if}
          {@render traitList(view.traits)}
        </div>
      {/if}
    </div>
    {#if !readonly && (onopenbuilder || onduplicate || onexport)}
      <div class="head-actions">
        {#if onopenbuilder}
          <button class="builder-btn" onclick={() => onopenbuilder?.(current)}>Конструктор</button>
        {/if}
        {#if onduplicate || onexport || (onexportpdf && isCharacter && !view.masterId)}
          <div class="menu-wrap">
            <button class="mini icon-btn" class:on={sheetMenuOpen} title="Действия с листом" aria-label="Действия с листом" onclick={() => (sheetMenuOpen = !sheetMenuOpen)}>⋯</button>
            {#if sheetMenuOpen}
              <div class="sheet-menu">
                {#if onduplicate}
                  <button onclick={() => { sheetMenuOpen = false; onduplicate?.(); }}>Дублировать</button>
                {/if}
                {#if onexport}
                  <button onclick={() => { sheetMenuOpen = false; onexport?.(); }}>Сохранить в файл…</button>
                {/if}
                {#if onexportpdf && isCharacter && !view.masterId}
                  <button onclick={() => { sheetMenuOpen = false; onexportpdf?.(); }}>Лист в PDF…</button>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </header>

  {#if onselectactor && (view.masterId || view.companions.length > 0)}
    <nav class="companion-bar" aria-label="Хозяин и спутники">
      {#if view.masterId}
        <button class="comp-chip" onclick={() => onselectactor?.(view.masterId!)}>↩ Хозяин</button>
        <span class="comp-chip active">{COMPANION_GLYPH[view.companionKind ?? 'familiar'] ?? '🐾'} {view.name}</span>
      {:else}
        <span class="comp-chip active">{view.name}</span>
        {#each view.companions as comp (comp.id)}
          <button class="comp-chip" class:banished={!comp.manifested} onclick={() => onselectactor?.(comp.id)}>
            <span>{COMPANION_GLYPH[comp.kind] ?? '🐾'} {comp.name}</span>
            {#if comp.hp}<span class="dim small">{comp.hp.value}/{comp.hp.max}</span>{/if}
          </button>
        {/each}
      {/if}
    </nav>
  {/if}

  {#if view.hp || view.ac || view.perception || view.saves.length || view.speeds.length || view.immunities.length || view.weaknesses.length || view.resistances.length}
    <section class="vitals" aria-label="Ключевые показатели">
      <div class="vitals-strip">
        {#if view.hp}
          {@const hpRatio = view.hp.max > 0 ? Math.max(0, Math.min(1, view.hp.value / view.hp.max)) : 0}
          <div class="vital-seg box hp-seg" title={view.hp.breakdown}>
            <div class="seg-top">
              <span class="box-title">ОЗ</span>
              <span class="hp-numbers">
                <span class="hp-value">{view.hp.value}</span>
                <span class="hp-max">/{view.hp.max}</span>
                {#if view.hp.temp > 0}<span class="hp-temp" title="Временные очки здоровья">+{view.hp.temp}</span>{/if}
              </span>
              {#if !readonly}
                <button class="mini subtle-toggle" class:on={hpExtraOpen} title="Временные ОЗ и состояния" onclick={() => (hpExtraOpen = !hpExtraOpen)}>{isCharacter ? 'врем / обречён' : 'врем / статус'}</button>
              {/if}
            </div>
            {#if !isCharacter}
              <div class="hp-bar"><div class="hp-fill" class:warn={hpRatio > 0.25 && hpRatio <= 0.5} class:low={hpRatio <= 0.25} style="width: {Math.round(hpRatio * 100)}%"></div></div>
            {/if}
            {#if !readonly}
              <div class="hp-edit">
                <button class="mini danger" title="Нанести урон" onclick={() => applyHp(-1)}>−</button>
                <input type="text" inputmode="numeric" placeholder="−5 / +3 / 20" bind:value={hpInput} onkeydown={(event) => event.key === 'Enter' && applyHp(0)} aria-label="Изменить здоровье" />
                <button class="mini good" title="Вылечить" onclick={() => applyHp(1)}>+</button>
                <button class="mini" title="Задать точное здоровье (или применить +/−)" onclick={() => applyHp(0)}>Задать</button>
              </div>
            {/if}
            {#if isCharacter && (view.dying || view.wounded)}
              <div class="hp-counters">
                {#if view.dying}{@render pips('При смерти', 'dying', view.dying)}{/if}
                {#if view.wounded}{@render pips('Ранен', 'wounded', view.wounded)}{/if}
              </div>
            {/if}
            {#if view.hardness !== null || (!isCharacter && ((view.dying && view.dying.value > 0) || (view.wounded && view.wounded.value > 0))) || (view.doomed && view.doomed.value > 0)}
              <div class="hp-statuses">
                {#if view.hardness !== null}<span class="status-pill">Твёрдость {view.hardness}</span>{/if}
                {#if !isCharacter && view.dying && view.dying.value > 0}<button class="status-pill bad" disabled={readonly} onclick={() => (hpExtraOpen = !hpExtraOpen)}>При смерти {view.dying.value}/{view.dying.max}</button>{/if}
                {#if !isCharacter && view.wounded && view.wounded.value > 0}<button class="status-pill warn" disabled={readonly} onclick={() => (hpExtraOpen = !hpExtraOpen)}>Ранен {view.wounded.value}</button>{/if}
                {#if view.doomed && view.doomed.value > 0}<button class="status-pill bad" disabled={readonly} onclick={() => (hpExtraOpen = !hpExtraOpen)}>Обречён {view.doomed.value}</button>{/if}
              </div>
            {/if}
            {#if hpExtraOpen && !readonly}
              <div class="hp-popover">
                <div class="hp-popover-head">
                  <span class="dim small">{isCharacter ? 'Врем. ОЗ и Обречён' : 'Врем. ОЗ и счётчики'}</span>
                  <button class="mini" aria-label="Закрыть" onclick={() => (hpExtraOpen = false)}>×</button>
                </div>
                <div class="temp-edit">
                  <span class="dim small">Врем. ОЗ</span>
                  <input type="text" inputmode="numeric" placeholder={String(view.hp.temp || 0)} bind:value={tempInput} onkeydown={(event) => event.key === 'Enter' && applyTemp()} aria-label="Временные очки здоровья" />
                  <button class="mini" title="Задать временные очки здоровья" onclick={applyTemp}>Задать</button>
                  {#if view.hp.temp > 0}<button class="mini" title="Снять временные очки здоровья" onclick={() => run({ type: 'hp', temp: 0 })}>×</button>{/if}
                </div>
                {#if view.hp.details}<div class="dim small">{view.hp.details}</div>{/if}
                {#if !isCharacter && view.dying}{@render pips('При смерти', 'dying', view.dying)}{/if}
                {#if !isCharacter && view.wounded}{@render pips('Ранен', 'wounded', view.wounded)}{/if}
                {#if view.doomed}{@render pips('Обречён', 'doomed', view.doomed)}{/if}
              </div>
            {/if}
          </div>
        {/if}

        {#if view.ac || view.speeds.length}
          <div class="vital-seg box ac-seg">
            <div class="seg-top ac-speed-top">
              {#if view.ac}
                <button class="ac-main stat stat-button" title="Нажми, чтобы увидеть, из чего сложен КБ" onclick={() => (openStats['ac'] = !openStats['ac'])}>
                  <span class="box-title">КБ</span>
                  <span class="ac-value">{view.ac.value}</span>
                  {#if view.ac.armor}{@render dots(view.ac.armor.rank, `${view.ac.armor.label}: ${view.ac.armor.rankLabel}`)}{/if}
                  <span class="info-glyph" aria-hidden="true">ⓘ</span>
                </button>
              {/if}
              {#if view.speeds.length}
                <span class="speed-inline" title={view.speeds[0]!.breakdown}>
                  <span class="box-title">Скор.</span>
                  <b class="speed-value">{view.speeds[0]!.value} фт</b>
                </span>
              {/if}
            </div>
            {#if view.speeds.length > 1 || view.speedNote}
              <div class="dim small seg-sub">
                {view.speeds.slice(1).map((s) => `${s.label} ${s.value} фт`).join(' · ')}{view.speeds.length > 1 && view.speedNote ? ' · ' : ''}{view.speedNote ?? ''}
              </div>
            {/if}
            {#if view.ac?.details}<div class="dim small seg-sub">{view.ac.details}</div>{/if}
            {#if view.shield}
              <div class="shield-row" class:broken={view.shield.broken || view.shield.destroyed}>
                <span class="shield-text" title="{view.shield.name}: КБ +{view.shield.ac}, твёрдость {view.shield.hardness}">
                  {view.shield.name} · +{view.shield.ac} · {view.shield.hp.value}/{view.shield.hp.max}
                  {#if view.shield.raised} · <b class="good-text">поднят</b>{/if}{#if view.shield.destroyed} · уничтожен{:else if view.shield.broken} · сломан{/if}
                </span>
                {#if !readonly}
                  <span class="shield-actions">
                    {#if onaction && !view.shield.broken && !view.shield.destroyed}
                      <button class="mini shield-button" class:on={view.shield.raised} title="Действие «Поднять щит»: бонус щита к КБ до начала следующего хода" onclick={() => onaction?.('raise-a-shield||')}>
                        {view.shield.raised ? 'Опустить' : 'Поднять'}
                      </button>
                    {/if}
                    {#if view.shield.hp.value < view.shield.hp.max && !view.shield.destroyed}
                      <button class="mini" class:on={repairOpen} onclick={() => (repairOpen = !repairOpen)}>Починить</button>
                    {/if}
                  </span>
                {/if}
              </div>
              {#if repairOpen && !readonly && view.shield.hp.value < view.shield.hp.max && !view.shield.destroyed}
                <div class="repair-box">
                  {#if onrepair && view.shield.itemId}
                    <button class="mini" title="Проверка Ремесла по правилам PF2e Remaster" onclick={() => onrepair?.(view.shield!.itemId!)}>Ремесло КС {view.shield.repairDc}</button>
                  {/if}
                  <button class="mini" aria-label="Уменьшить ОЗ щита" onclick={() => run({ type: 'repairShield', itemId: view.shield!.itemId!, mode: 'delta', delta: -1 })}>−</button>
                  <button class="mini" aria-label="Увеличить ОЗ щита" onclick={() => run({ type: 'repairShield', itemId: view.shield!.itemId!, mode: 'delta', delta: 1 })}>+</button>
                  <button class="mini" onclick={() => run({ type: 'repairShield', itemId: view.shield!.itemId!, mode: 'full' })}>Полностью</button>
                </div>
              {/if}
            {/if}
          </div>
        {/if}

        {#if view.perception}
          <div class="vital-seg box perc-seg">
            <div class="seg-top">
              <span class="box-title">Восприятие</span>
              <span class="perc-controls">
                {#if canRoll}
                  <button class="stat stat-chip roll-chip" title="Бросить проверку: {view.perception.label}" onclick={() => onroll?.({ kind: 'check', statistic: view.perception!.slug })}>
                    <span class="stat-value">{signed(view.perception.value)}</span>
                    {@render dots(view.perception.rank, view.perception.rankLabel ?? '')}
                  </button>
                {:else}
                  <span class="stat stat-chip">
                    <span class="stat-value">{signed(view.perception.value)}</span>
                    {@render dots(view.perception.rank, view.perception.rankLabel ?? '')}
                  </span>
                {/if}
                <button class="mini info-btn" class:on={openStats[view.perception.slug]} title="Разбивка: из чего сложено Восприятие" onclick={() => (openStats[view.perception!.slug] = !openStats[view.perception!.slug])}>ⓘ</button>
              </span>
            </div>
            {#if view.perception.senses.length}<div class="dim small seg-sub">{view.perception.senses.join(', ')}</div>{/if}
            {#if view.perception.details}<div class="dim small seg-sub">{view.perception.details}</div>{/if}
            {#if view.initiative}<div class="dim small seg-sub">Иниц.: {view.initiative.label} {signed(view.initiative.value)}</div>{/if}
          </div>
        {/if}

        {#if view.saves.length}
          <div class="vital-seg box saves-seg">
            <div class="seg-top">
              <span class="box-title">Спасброски</span>
            </div>
            <div class="saves-row">
              {#each view.saves as save (save.slug)}
                <div class="save-pair">
                  {#if canRoll}
                    <button class="stat save-chip roll-chip" title="Бросить {save.label}{save.note ? ` · ${save.note}` : ''}" onclick={() => onroll?.({ kind: 'check', statistic: save.slug })}>
                      <span class="save-name">{save.label}</span>
                      <span class="stat-value">{signed(save.value)}</span>
                      {@render dots(save.rank, save.rankLabel ?? '')}
                    </button>
                  {:else}
                    <span class="stat save-chip" title={save.note ?? save.label}>
                      <span class="save-name">{save.label}</span>
                      <span class="stat-value">{signed(save.value)}</span>
                      {@render dots(save.rank, save.rankLabel ?? '')}
                    </span>
                  {/if}
                  <button class="mini info-btn" class:on={openStats[save.slug]} title="Разбивка: {save.label}" onclick={() => (openStats[save.slug] = !openStats[save.slug])}>ⓘ</button>
                </div>
              {/each}
            </div>
            {#if view.savesNote}<div class="dim small seg-sub">{view.savesNote}</div>{/if}
          </div>
        {/if}
      </div>

      {#if view.immunities.length || view.weaknesses.length || view.resistances.length}
        <div class="box defenses-strip">
          {#if view.immunities.length}<span class="def-item"><span class="dim">Иммунитеты:</span> {view.immunities.join(', ')}</span>{/if}
          {#if view.resistances.length}<span class="def-item"><span class="dim">Сопротивления:</span> {view.resistances.join(', ')}</span>{/if}
          {#if view.weaknesses.length}<span class="def-item"><span class="dim">Слабости:</span> {view.weaknesses.join(', ')}</span>{/if}
        </div>
      {/if}

      {#if activeBreakdowns.length}
        <div class="breakdowns-strip">
          {#each activeBreakdowns as item (item.key)}
            <div class="breakdown-line">
              <span class="breakdown-name">{item.label}:</span>
              {@render modifierChips(item.modifiers)}
              <button class="mini" aria-label="Скрыть разбивку {item.label}" onclick={() => (openStats[item.key] = false)}>×</button>
            </div>
          {/each}
        </div>
      {/if}
    </section>
  {/if}

  <div class="main">
    <nav class="tabs">
      {#each tabs as item (item.id)}
        <button class="tab" class:active={current === item.id} onclick={() => (tab = item.id)}>{item.label}</button>
      {/each}
    </nav>

    <div class="content">
      {#if current === 'main' || current === 'block'}
        {#if current === 'block' && !readonly && onbasic}
          <div class="add-line top">
            <button onclick={() => onbasic?.()} title="Окно базовых действий: Захватить, Сбить с ног, Деморализовать, Поднять щит, Укрыться…">Базовые действия…</button>
          </div>
        {/if}
        {#if view.abilities.length}
          <div class="abilities" class:compact={current === 'block'}>
            {#each view.abilities as ability (ability.slug)}
              <div class="ability" class:key={ability.key} title={ability.key ? `${ability.label} — ключевой атрибут` : ability.label}>
                <span class="ability-name">{ability.short}</span>
                <span class="ability-mod">{signed(ability.mod)}{#if ability.partial}<span class="partial-up" title="Половинчатое повышение">↑</span>{/if}</span>
              </div>
            {/each}
          </div>
        {/if}
        {#if view.languages.length || view.languagesNote}
          <p class="line"><b>Языки:</b> {view.languages.join(', ')}{view.languagesNote ? `; ${view.languagesNote}` : ''}</p>
        {/if}
        {#if current === 'block' && view.recallKnowledge}
          {@const rk = view.recallKnowledge}
          {@const rkSkills = rk.skills.length === 0 ? '' : rk.skills.length === 1 ? rk.skills[0]!.label : rk.skills.length === 2 ? `${rk.skills[0]!.label} или ${rk.skills[1]!.label}` : `${rk.skills.slice(0, -1).map((s) => s.label).join(', ')} или ${rk.skills[rk.skills.length - 1]!.label}`}
          <p class="line rk-line" title="Базовые КС для проверки «Вспомнить знания» с учётом уровня, редкости и шаблона">
            <b>Вспомнить знания:</b>
            {#if rkSkills}{rkSkills} (КС {rk.standardDc}){:else}КС {rk.standardDc}{/if}
            · <span class="dim">Знания: неспец. {rk.unspecificLoreDc} / спец. {rk.specificLoreDc}</span>
          </p>
        {/if}
        {#if current === 'block'}
          {#if view.skills.length}
            {@const trainedSkills = view.skills.filter((s) => s.trained !== false)}
            {@const untrainedSkills = view.skills.filter((s) => s.trained === false)}
            <div class="block-skills">
              <div class="skills-head">
                <b>Навыки:</b>
                <span class="skill-chips">
                  {#each trainedSkills as skill (skill.slug)}
                    {#if canRoll}
                      <button class="skill-chip" title={skill.breakdown || skill.label} onclick={() => onroll?.({ kind: 'check', statistic: skill.slug, title: skill.label })}>{skill.label} <b>{signed(skill.value)}</b>{#if skill.note}<span class="dim"> ({skill.note})</span>{/if}</button>
                    {:else}
                      <span class="skill-chip readonly" title={skill.breakdown}>{skill.label} <b>{signed(skill.value)}</b>{#if skill.note}<span class="dim"> ({skill.note})</span>{/if}</span>
                    {/if}
                  {:else}
                    <span class="dim small">нет</span>
                  {/each}
                  {#if untrainedSkills.length}
                    <button class="skill-chip toggle" onclick={() => (showUntrained = !showUntrained)}>{showUntrained ? 'скрыть необученные' : `+ необученные (${untrainedSkills.length})`}</button>
                  {/if}
                </span>
              </div>
              {#if showUntrained && untrainedSkills.length}
                <div class="skill-chips untrained-list">
                  {#each untrainedSkills as skill (skill.slug)}
                    {#if canRoll}
                      <button class="skill-chip dim" title={skill.breakdown || skill.label} onclick={() => onroll?.({ kind: 'check', statistic: skill.slug, title: skill.label })}>{skill.label} <b>{signed(skill.value)}</b></button>
                    {:else}
                      <span class="skill-chip readonly dim" title={skill.breakdown}>{skill.label} <b>{signed(skill.value)}</b></span>
                    {/if}
                  {/each}
                </div>
              {/if}
            </div>
          {/if}
          {@render actionList('Особенности', view.actions.passive.filter((action) => action.category === 'interaction'))}
          {@render actionList('Защитные способности', [...view.actions.passive, ...view.actions.encounter].filter((action) => action.category === 'defensive'))}
          {@render strikes()}
          {#if view.spellcasting.entries.length}{@render spellcasting()}{/if}
          {@render actionList(view.type === 'familiar' ? 'Способности фамильяра' : 'Действия', [...view.actions.encounter, ...view.actions.passive].filter((action) => action.category !== 'interaction' && action.category !== 'defensive'))}
          {@render actionList('Исследование', view.actions.exploration)}
          {@render toggles()}
        {:else}
          {#if view.proficiencies.length}
            <h3>Владения</h3>
            <div class="prof-grid">
              {#each view.proficiencies.filter((item) => item.group !== 'spell' || item.rank > 0) as proficiency, index (index)}
                <div class="prof-row" title={proficiency.value !== null ? `Бонус владения: уровень + ранг. ${proficiency.rankLabel} ${signed(proficiency.value)}` : proficiency.rankLabel}>
                  <span class="prof-label">{proficiency.label}</span>
                  <span class="prof-value">
                    {@render dots(proficiency.rank, proficiency.rankLabel)}
                    {#if proficiency.value !== null}<b class="prof-num" class:untrained={proficiency.rank === 0}>{signed(proficiency.value)}</b>{/if}
                  </span>
                </div>
              {/each}
            </div>
          {/if}
          {#if view.classDCs.length}
            <h3>Сложность класса</h3>
            <div class="grid-2">
              {#each view.classDCs as dc (dc.slug)}
                <div class="dc-row" title={dc.breakdown}>
                  <span class="stat-label">{dc.label}</span>
                  <span class="stat-value">КС {dc.dc}</span>
                  {#if dc.rankLabel}{@render dots(dc.rank, dc.rankLabel)}{/if}
                </div>
              {/each}
            </div>
          {/if}
          {#if view.xp}<p class="line"><b>Опыт:</b> {view.xp.value} из {view.xp.max}</p>{/if}
          {@render toggles()}
        {/if}
      {:else if current === 'actions'}
        {@const orderedActivations = [...view.itemActivations].sort((a, b) => Number(b.ready) - Number(a.ready))}
        {#if onbasic && !readonly}
          <div class="add-line top"><button onclick={() => onbasic?.()} title="Окно базовых действий: Захватить, Сбить с ног, Деморализовать, Поднять щит, Укрыться…">Базовые действия…</button></div>
        {/if}
        {#if !readonly && view.thaumaturge}
          {@const th = view.thaumaturge}
          <div class="class-panel">
            <div class="class-panel-head">
              <b>Тауматург · Эксплуатация уязвимости</b>
              <span class="dim small">{th.esotericSkill.label} {signed(th.esotericSkill.mod)} · антитеза +{th.personalAntithesisValue}</span>
              {#if onexploit}
                <button class="mini on" onclick={() => onexploit?.('auto')}>Эксплуатировать уязвимость…</button>
              {/if}
            </div>
            {#if th.critFailOffGuard}
              <p class="warn-line small">⚠ Застигнут врасплох до начала следующего хода (критический провал ЭУ).</p>
            {/if}
            {#if th.activeExploit}
              {@const ev = th.activeExploit}
              <div class="ev-box">
                <span>
                  Цель: <b>{ev.targetName}</b> —
                  <b>{ev.kind === 'mortal' ? 'Смертельная слабость' : 'Личная антитеза'} (+{ev.value})</b>
                </span>
                {#if ev.weaknesses.length}
                  <span class="dim small">
                    Слабости: {ev.weaknesses.map((w) => `${w.label} ${w.value}`).join(', ')}
                  </span>
                {:else}
                  <span class="dim small">Природных слабостей нет</span>
                {/if}
                <span class="ev-actions">
                  {#if ev.weaknesses.length}
                    <button class="mini" class:on={ev.kind === 'mortal'} onclick={() => run({ type: 'switchExploitKind', kind: 'mortal' })}>Смертельная</button>
                    <button class="mini" class:on={ev.kind === 'antithesis'} onclick={() => run({ type: 'switchExploitKind', kind: 'antithesis' })}>Антитеза</button>
                  {/if}
                  <button class="mini danger" onclick={() => run({ type: 'clearExploit' })}>Снять</button>
                </span>
              </div>
            {/if}
            <div class="impl-row">
              {#if th.hasEsotericWarden || th.esotericWardenActive}
                <button
                  class="mini"
                  class:on={th.esotericWardenActive}
                  title="Повесить или снять эффект черты «Эзотерическая защита»"
                  onclick={() => run({ type: 'thaumaturgeImplement', slug: 'esoteric-warden', mode: 'toggle' })}
                >
                  Эзотерическая защита
                </button>
              {/if}
              {#each th.implements as imp (imp.slug)}
                {#if imp.hasToggle}
                  <button
                    class="mini"
                    class:on={imp.active}
                    onclick={() => run({ type: 'thaumaturgeImplement', slug: imp.slug, mode: 'toggle' })}
                  >
                    {imp.name}
                  </button>
                {/if}
                {#if th.hasIntensify && imp.hasIntensify}
                  <button
                    class="mini"
                    class:on={imp.intensifyActive}
                    title="Усиление уязвимости ({imp.name})"
                    onclick={() => run({ type: 'thaumaturgeImplement', slug: imp.slug, mode: 'intensify' })}
                  >
                    Усилить: {imp.name}
                  </button>
                {/if}
              {/each}
            </div>
          </div>
        {/if}
        {#if !readonly && view.animist}
          {@const an = view.animist}
          <div class="class-panel">
            <div class="class-panel-head">
              <b>Анимист · Явления духов ({an.attuned.length}/{an.maxAttuned})</b>
              <button
                class="mini"
                onclick={() => {
                  animistSelected = an.attuned.map((a) => a.slug);
                  animistPrimary = an.attuned.find((a) => a.primary)?.slug ?? animistSelected[0] ?? null;
                  animistModalOpen = !animistModalOpen;
                }}
              >
                {animistModalOpen ? 'Скрыть выбор' : 'Настроить явления…'}
              </button>
            </div>
            {#if an.attuned.length}
              <div class="impl-row">
                {#each an.attuned as app (app.slug)}
                  <button
                    class="mini"
                    class:on={app.primary}
                    title={app.skills.length ? `Знания: ${app.skills.join(', ')}${app.vesselSpellName ? ` · Сосуд: ${app.vesselSpellName}` : ''}` : ''}
                    onclick={() => run({ type: 'animistPrimary', slug: app.slug })}
                  >
                    {app.primary ? '★ ' : ''}{app.name}
                  </button>
                {/each}
              </div>
              {@const prim = an.attuned.find((a) => a.primary)}
              {#if prim}
                <p class="dim small" style="margin:4px 0 0">
                  Основное явление: <b>{prim.name}</b>
                  {#if prim.vesselSpellName} · сосудное заклинание: {prim.vesselSpellName}{/if}
                  {#if prim.skills.length} · знания: {prim.skills.join(', ')}{/if}
                </p>
              {/if}
            {:else}
              <p class="dim small" style="margin:4px 0 0">Явления не выбраны — нажми «Настроить явления…».</p>
            {/if}
            {#if animistModalOpen}
              <div class="animist-picker">
                <p class="dim small" style="margin:0 0 6px">Выбери до {an.maxAttuned} явлений и отметь основное (★):</p>
                {#each an.available as opt (opt.slug)}
                  {@const picked = animistSelected.includes(opt.slug)}
                  <div class="animist-opt">
                    <label>
                      <input
                        type="checkbox"
                        checked={picked}
                        disabled={!picked && animistSelected.length >= an.maxAttuned}
                        onchange={(e) => {
                          if (e.currentTarget.checked) {
                            animistSelected = [...animistSelected, opt.slug];
                            if (!animistPrimary) animistPrimary = opt.slug;
                          } else {
                            animistSelected = animistSelected.filter((s) => s !== opt.slug);
                            if (animistPrimary === opt.slug) animistPrimary = animistSelected[0] ?? null;
                          }
                        }}
                      />
                      {opt.name}
                    </label>
                    {#if picked}
                      <button class="mini" class:on={animistPrimary === opt.slug} onclick={() => (animistPrimary = opt.slug)}>
                        {animistPrimary === opt.slug ? '★ Основное' : 'Сделать основным'}
                      </button>
                    {/if}
                  </div>
                {/each}
                <div class="craft-form-actions">
                  <button
                    class="mini on"
                    onclick={() => {
                      run({ type: 'animistAttune', slugs: animistSelected, primary: animistPrimary });
                      animistModalOpen = false;
                    }}
                  >
                    Сохранить
                  </button>
                  <button class="mini" onclick={() => (animistModalOpen = false)}>Отмена</button>
                </div>
              </div>
            {/if}
          </div>
        {/if}
        {#if !readonly && view.bard?.isBard}
          {@const bd = view.bard}
          {@const selComp = bd.compositions.find((c) => c.spellId === bardCompId) ?? bd.compositions[0] ?? null}
          <div class="class-panel">
            <div class="class-panel-head">
              <b>Бард · Композиции</b>
              <span class="dim small">ОФ {bd.focusValue}/{bd.focusMax}{#if bd.activeComposition} · активно: {bd.activeComposition}{/if}</span>
            </div>
            {#if bd.hasLingering && bd.compositions.length}
              <div class="impl-row">
                <select class="small" value={selComp?.spellId ?? ''} onchange={(e) => (bardCompId = e.currentTarget.value)}>
                  {#each bd.compositions as comp (comp.spellId)}<option value={comp.spellId}>{comp.name}</option>{/each}
                </select>
                <label class="dim small">КС <input type="number" style="width:52px" bind:value={bardDcInput} placeholder="авто" /></label>
                <button
                  type="button"
                  class="mini on"
                  disabled={!selComp}
                  onclick={() => {
                    if (!selComp) return;
                    const parsed = Number(bardDcInput);
                    run({
                      type: 'bardLingering',
                      spellId: selComp.spellId,
                      dc: Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : undefined,
                    });
                  }}
                >
                  Затяжная композиция (◇)
                </button>
              </div>
              <p class="dim small" style="margin:4px 0 0">ОФ тратится только при успехе (3 раунда) или крит. успехе (4 раунда); при провале — 0 ОФ.</p>
            {/if}
          </div>
        {/if}
        {#if !readonly && view.magus?.isMagus}
          {@const mg = view.magus}
          {@const eligibleStrikes = view.strikes
            .map((st, idx) => ({ st, idx }))
            .filter(({ st }) => st.melee || mg.isStarlitSpan)}
          {@const selectedStrike = eligibleStrikes.find((e) => e.idx === magusStrikeIdx) ?? eligibleStrikes.find((e) => e.st.ready) ?? eligibleStrikes[0] ?? null}
          {@const chosenSpell = mg.spellstrikeSpells.find((sp) => `${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}` === magusSpellKey) ?? mg.spellstrikeSpells[0] ?? null}
          {@const effectiveCascade = mg.cascadeDamageType || mg.lastSpell?.damageTypes[0] || magusCascadeType}
          {@const cascadeTypeLabel = CASCADE_TYPES.find(([v]) => v === mg.cascadeDamageType)?.[1] ?? mg.cascadeDamageType ?? ''}
          <div class="magus-bar">
            <div class="magus-bar-row">
              {#if !mg.charged}
                <button type="button" class="mini on" onclick={() => run({ type: 'magusRecharge' })}>{mg.archetypeMode ? 'Перезарядить (1 мин)' : 'Перезарядить (◆)'}</button>
              {:else if onmagusspellstrike}
                <button
                  type="button"
                  class="mini"
                  class:on={magusSsOpen}
                  disabled={!eligibleStrikes.length || !mg.spellstrikeSpells.length}
                  onclick={() => (magusSsOpen = !magusSsOpen)}
                >
                  Зачарованный удар (◆◆)
                </button>
              {:else}
                <span class="magus-chip dim small">Заряжен</span>
              {/if}
              {#if !mg.archetypeMode}
              <span class="spacer"></span>
              {#if mg.inCascade}
                <span class="magus-chip on" title="Сопротивление урону от заклинаний: {mg.cascadeResistance}">
                  Каскад +{mg.cascadeBonusDamage}{cascadeTypeLabel ? ` ${cascadeTypeLabel.toLowerCase()}` : ''}
                </span>
                {#if mg.cascadeToggle}
                  {@const ct = mg.cascadeToggle}
                  <label class="magus-toggle" title="Усиление гибридного обучения в стойке Каскада">
                    <input
                      type="checkbox"
                      checked={ct.checked}
                      onchange={(e) => run({ type: 'toggle', domain: ct.domain, option: ct.option, itemId: ct.itemId, value: e.currentTarget.checked })}
                    />
                    <span>{ct.label}</span>
                  </label>
                {/if}
                <button type="button" class="mini danger magus-exit" title="Выйти из Арканного каскада" onclick={() => run({ type: 'magusCascade', action: 'exit' })}>✕</button>
              {:else}
                <select class="small magus-sel" aria-label="Стихия Арканного каскада" value={effectiveCascade} onchange={(e) => (magusCascadeType = e.currentTarget.value)}>
                  {#each CASCADE_TYPES as [val, label] (val)}<option value={val}>{label}</option>{/each}
                </select>
                <button type="button" class="mini" class:on={mg.freeCascadeAvailable} onclick={() => run({ type: 'magusCascade', action: 'enter', damageType: effectiveCascade })}>
                  Каскад ({mg.freeCascadeAvailable ? '◇' : '◆'})
                </button>
              {/if}
              {/if}
            </div>
            {#if magusSsOpen && mg.charged && onmagusspellstrike}
              <div class="magus-ss-row">
                <select class="small" aria-label="Оружие" value={selectedStrike?.idx ?? 0} onchange={(e) => (magusStrikeIdx = Number(e.currentTarget.value))}>
                  {#each eligibleStrikes as { st, idx } (st.slug + ':' + idx)}<option value={idx}>{st.label}{st.ready ? '' : ' (не в руках)'}</option>{/each}
                </select>
                <select class="small magus-spell-sel" aria-label="Заклинание" value={chosenSpell ? `${chosenSpell.entryId}:${chosenSpell.itemId}:${chosenSpell.slotIndex ?? ''}` : ''} onchange={(e) => (magusSpellKey = e.currentTarget.value)}>
                  {#each mg.spellstrikeSpells as sp (`${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}`)}
                    <option value={`${sp.entryId}:${sp.itemId}:${sp.slotIndex ?? ''}`}>
                      {sp.name} ({sp.cantrip ? 'чары' : `${sp.rank} р.`}{sp.sourceLabel ? ` · ${sp.sourceLabel}` : ''} · {sp.kind === 'attack' ? 'атака' : 'спасбр.'}{sp.isArea && mg.hasExpansive ? ' · обл.' : ''})
                    </option>
                  {/each}
                </select>
                <select class="small" aria-label="Номер атаки" bind:value={magusMap}>
                  <option value={0}>1-я</option>
                  <option value={1}>2-я</option>
                  <option value={2}>3-я</option>
                </select>
                <button
                  type="button"
                  class="mini on"
                  disabled={!chosenSpell || !selectedStrike}
                  onclick={() => {
                    if (!chosenSpell || !selectedStrike) return;
                    onmagusspellstrike?.({
                      strikeIndex: selectedStrike.idx,
                      entryId: chosenSpell.itemCast ? null : chosenSpell.entryId,
                      spellId: chosenSpell.itemId,
                      rank: chosenSpell.rank,
                      slotIndex: chosenSpell.slotIndex,
                      map: magusMap,
                      ...(chosenSpell.itemCast ? { itemCast: chosenSpell.itemCast } : {}),
                    });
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
        {@render strikes()}
        {#if orderedActivations.length}
          <h3>Активации предметов</h3>
          <div class="rows">
            {#each orderedActivations as act (act.itemId + ':' + act.activationId)}
              <div class="row" class:dim-row={!act.ready}>
                <ItemIcon img={act.img} kind="equipment" size={24} />
                <button class="link" onclick={() => onitem?.(act.itemId)}>{act.itemName}{#if act.name !== act.itemName}: {act.name}{/if}</button>
                {#if act.glyph}<span class="glyph">{act.glyph}</span>{/if}
                {#if act.frequency}<span class="dim small">{act.frequency}</span>{/if}
                {#if act.uses}<span class="dim small">{act.uses.value}/{act.uses.max}</span>{/if}
                {#if !act.ready && act.readyHint}<span class="dim small">· {act.readyHint}</span>{/if}
                {@render traitList(act.traits.map((slug) => ({ slug, label: sheetContext.labels.traits[slug]?.label ?? slug, description: sheetContext.labels.traits[slug]?.description ?? null })))}
                {#if !readonly}
                  <span class="spacer"></span>
                  <button
                    class="mini act-btn"
                    class:on={act.lightActive === true}
                    class:inactive={!act.ready || act.exhausted}
                    disabled={!act.ready || act.exhausted}
                    title={!act.ready
                      ? `Нельзя активировать: ${act.readyHint ?? 'предмет не готов'}`
                      : act.exhausted
                        ? 'Использования исчерпаны'
                        : act.lightActive === true
                          ? `Свет включён: нажми, чтобы погасить (${act.name})`
                          : act.lightActive === false
                            ? `Включить свет: ${act.name}`
                            : `Активировать: ${act.name}`}
                    onclick={() => handleActivationClick(act)}
                  >
                    {#if act.lightActive !== undefined}<span>☀</span>{:else if act.glyph}<span class="glyph">{act.glyph}</span>{:else}<span>⚡</span>{/if}
                  </button>
                  {#if act.drugAffliction && ondrugactivation && !readonly && act.ready && !act.exhausted}
                    <button
                      class="mini"
                      title="Принять препарат и добровольно провалить испытание (Стадия 1)"
                      onclick={() => ondrugactivation?.(act, { voluntaryFail: true })}
                    >Провал (ст. 1)</button>
                  {/if}
                {/if}
              </div>
            {/each}
          </div>
        {/if}
        {#if view.fascinatingPerformance}
          {@const fp = view.fascinatingPerformance}
          <div class="rows">
            <div class="row">
              <span class="glyph">1</span>
              <b>Завораживающее выступление</b>
              <span class="dim small">{fp.variantLabel} {signed(fp.modifier)}</span>
              <span class="trait">{fp.maxTargets ? `до ${fp.maxTargets} ц.` : 'любое число целей'}</span>
              {#if fp.focused}<span class="trait" title="Сосредоточенное заворожение: в бою при 1 цели достаточно Успеха для состояния Заворожён">сосредот. завор.</span>{/if}
              {#if fp.bravado}<span class="trait" title="Бравада: Успех даёт Кураж до конца боя, Провал — временный Кураж на 1 раунд">бравада</span>{/if}
              {#if onaction && !readonly}
                <span class="spacer"></span>
                <button class="mini act-btn" title="Использовать: Завораживающее выступление" onclick={() => onaction(`perform|${fp.variant}|performance`)}>
                  <span class="glyph">1</span>
                </button>
              {/if}
            </div>
          </div>
        {/if}
        {@render actionList('В бою', view.actions.encounter)}
        {@render actionList('Исследование', view.actions.exploration)}
        {@render actionList('Отдых и время между приключениями', view.actions.downtime)}
        {@render toggles()}
        {#if !view.strikes.length && !view.actions.encounter.length && !orderedActivations.length}<p class="dim">Действий нет.</p>{/if}
      {:else if current === 'inventory'}
        {@render inventory()}
      {:else if current === 'spells'}
        {@render spellcasting()}
      {:else if current === 'crafting'}
        {#if view.crafting}
          {@const craft = view.crafting}
          <div class="craft-head">
            <span>
              <b>Ремесло: {signed(craft.skillMod)}</b>
              <span class="dim small">({craft.skillRankLabel})</span>
            </span>
            {#if canRoll}
              <button class="mini" onclick={() => onroll?.({ kind: 'check', statistic: 'crafting' })}>Проверка Ремесла</button>
            {/if}
            <span class="craft-badges">
              {#if craft.hasAlchemicalCrafting}<span class="tag small">Алхимическое</span>{/if}
              {#if craft.hasMagicalCrafting}<span class="tag small">Магическое</span>{/if}
              {#if craft.hasSnareCrafting}<span class="tag small">Ловушки</span>{/if}
              {#if craft.hasInventorFeat}<span class="tag small">Изобретатель</span>{/if}
            </span>
          </div>

          {#if craft.alchemist}
            {@const alc = craft.alchemist}
            <div class="class-panel">
              <div class="class-panel-head">
                <b>Алхимик · Универсальные склянки</b>
                <UsePips
                  max={alc.vials.max}
                  left={alc.vials.value}
                  label="универсальные склянки"
                  disabled={readonly}
                  onspend={() => run({ type: 'alchemistVials', action: 'spend' })}
                  onrestore={() => run({ type: 'alchemistVials', action: 'restore' })}
                />
                {#if !readonly}
                  <button class="mini" title="+2 склянки за 10 минут отдыха" onclick={() => run({ type: 'alchemistVials', action: 'refill10m' })}>+2 (10 мин)</button>
                  {#if onrolldamage}
                    <button
                      class="mini"
                      disabled={alc.vials.value <= 0}
                      title="Быстрая склянка (кислота + брызги, тратит 1 склянку)"
                      onclick={() => {
                        run({ type: 'alchemistVials', action: 'spend' });
                        onrolldamage?.({ formula: alc.quickVialDamage, types: ['acid', 'splash'], label: 'Быстрая склянка' });
                      }}
                    >
                      ⚡ Склянка {alc.quickVialDamage}
                    </button>
                  {/if}
                {/if}
              </div>
              {#if alc.advancedAlchemy.max > 0}
                <p class="dim small" style="margin:6px 0 4px">
                  Продвинутая алхимия (дневной запас): <b>{alc.advancedAlchemy.used}/{alc.advancedAlchemy.max}</b>
                </p>
                {#if alc.advancedAlchemy.items.length}
                  <div class="infused-list">
                    {#each alc.advancedAlchemy.items as inf (inf.itemId)}
                      <button class="mini" onclick={() => onitem?.(inf.itemId)}>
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
            <div class="class-panel">
              <div class="class-panel-head">
                <b>Изобретатель</b>
                {#if inv.overdriveActive}
                  <span class="tag small on">Перегрузка +{inv.overdriveBonus}{inv.overdriveCrit ? ' (крит.)' : ''}</span>
                  {#if !readonly}<button class="mini" onclick={() => run({ type: 'inventorEndOverdrive' })}>Снять</button>{/if}
                {:else if !readonly}
                  <button class="mini" onclick={() => run({ type: 'inventorOverdrive' })}>⚡ Перегрузка (КС {inv.overdriveDc})</button>
                {/if}
                {#if !readonly}
                  <button
                    class="mini"
                    disabled={inv.unstableFailed}
                    title={inv.unstableFailed ? 'Устройство перегрелось — почините за 10 минут' : `Взрыв (${inv.explodeDamage} огня) + чистая проверка нестабильности КС 15`}
                    onclick={() => run({ type: 'inventorExplode' })}
                  >
                    💥 Взрыв {inv.explodeDamage}
                  </button>
                {/if}
                {#if inv.unstableFailed}
                  <span class="warn-line small">⚠ Нестабильность</span>
                  {#if !readonly}<button class="mini" onclick={() => run({ type: 'inventorClearUnstable' })}>🔧 Починить (10 мин)</button>{/if}
                {/if}
              </div>
              {#if inv.gadgets}
                <div class="class-panel-head" style="margin-top:6px">
                  <span class="dim small">Дневные гаджеты: <b>{inv.gadgets.used}/{inv.gadgets.max}</b></span>
                  {#if !readonly && onpickFormula}
                    <button class="mini" disabled={inv.gadgets.used >= inv.gadgets.max} onclick={() => onpickFormula?.('gadget')}>＋ Подготовить гаджет…</button>
                  {/if}
                </div>
                {#if inv.gadgets.items.length}
                  <div class="infused-list">
                    {#each inv.gadgets.items as g (g.itemId)}
                      <button class="mini" onclick={() => onitem?.(g.itemId)}>{g.name}</button>
                    {/each}
                  </div>
                {/if}
              {/if}
            </div>
          {/if}

          <div class="craft-head" style="margin-top:10px">
            <h3 style="margin:0">Книга формул ({craft.formulas.length})</h3>
            {#if !readonly && onpickFormula}
              <span class="ev-actions">
                <button class="mini" onclick={() => onpickFormula?.('learn')}>＋ Выучить формулу</button>
                <button class="mini" onclick={() => onpickFormula?.('buy')}>💰 Купить формулу</button>
                <button class="mini" onclick={() => onpickFormula?.('craft')}>🔨 Изготовить без формулы</button>
              </span>
            {/if}
          </div>

          {#if craft.formulas.length}
            <div class="rows">
              {#each craft.formulas as formula (formula.uuid)}
                <div class="row">
                  <ItemIcon img={formula.img} kind="equipment" size={24} />
                  <button class="link" onclick={() => onlink?.(formula.uuid)}>{formula.name}</button>
                  <span class="dim small">ур. {formula.level} · КС {formula.craftDc} · {formula.priceText}</span>
                  {#if formula.reason}<span class="dim small" title={formula.reason}>({formula.reason})</span>{/if}
                  <span class="spacer"></span>
                  {#if !readonly}
                    {#if craft.alchemist && formula.alchemical}
                      {#if craft.alchemist.advancedAlchemy.max > 0}
                        <button
                          class="mini"
                          disabled={!formula.canCraft || craft.alchemist.advancedAlchemy.used >= craft.alchemist.advancedAlchemy.max}
                          title="Создать 1 дневной настоянный предмет (Продвинутая алхимия)"
                          onclick={() => run({ type: 'alchemistPrep', uuid: formula.uuid, kind: 'advanced', quantity: 1 })}
                        >
                          + Дневн.
                        </button>
                      {/if}
                      <button
                        class="mini"
                        disabled={!formula.canCraft || craft.alchemist.vials.value <= 0}
                        title="Быстрая алхимия за 1 Универсальную склянку"
                        onclick={() => run({ type: 'alchemistPrep', uuid: formula.uuid, kind: 'quick', quantity: 1 })}
                      >
                        ⚡ Быстр.
                      </button>
                    {/if}
                    <button
                      class="mini"
                      class:on={craftFormUuid === formula.uuid}
                      disabled={!formula.canCraft}
                      onclick={() => {
                        if (craftFormUuid === formula.uuid) {
                          craftFormUuid = null;
                        } else {
                          craftFormUuid = formula.uuid;
                          craftQty = formula.batchSize;
                          craftSpendCoins = true;
                        }
                      }}
                    >
                      Изготовить
                    </button>
                    <button class="mini danger" title="Удалить формулу из книги" onclick={() => run({ type: 'removeFormula', uuid: formula.uuid })}>×</button>
                  {/if}
                </div>
                {#if craftFormUuid === formula.uuid && !readonly}
                  {@const maxB = formula.maxBatchSize ?? formula.batchSize ?? 1}
                  <div class="craft-inline">
                    {#if maxB > 1}
                      <label>Кол-во: <input type="number" min="1" max={maxB} bind:value={craftQty} /></label>
                    {:else}
                      <span class="dim small">Партия: 1 шт.</span>
                    {/if}
                    <label><input type="checkbox" bind:checked={craftSpendCoins} /> Списать монеты</label>
                    <button
                      class="mini on"
                      onclick={() => {
                        const qty = Math.max(1, Math.min(maxB, Math.trunc(Number(craftQty) || 1)));
                        if (formula.spellSlot && onpickCraftSpell) {
                          craftFormUuid = null;
                          onpickCraftSpell(formula, qty, craftSpendCoins);
                          return;
                        }
                        run({ type: 'craftItem', uuid: formula.uuid, quantity: qty, spendCoins: craftSpendCoins, hasFormula: true, step: 'check' });
                        craftFormUuid = null;
                      }}
                    >
                      {formula.spellSlot ? 'Выбрать заклинание…' : `Проверить Ремесло (КС ${formula.craftDc})`}
                    </button>
                    <button class="mini" onclick={() => (craftFormUuid = null)}>Отмена</button>
                  </div>
                {/if}
              {/each}
            </div>
          {:else}
            <p class="dim">В книге пока нет формул. Нажми «Выучить формулу» или «Купить формулу».</p>
          {/if}
        {:else if view.formulas.length}
          <h3>Известные формулы</h3>
          <div class="rows">
            {#each view.formulas as formula (formula.uuid)}
              <div class="row">
                <ItemIcon img={formula.img} kind="equipment" size={24} />
                <button class="link" onclick={() => onlink?.(formula.uuid)}>{formula.name}</button>
                <span class="dim small">уровень {formula.level}</span>
              </div>
            {/each}
          </div>
        {:else}
          <p class="dim">Формул нет.</p>
        {/if}
      {:else if current === 'skills'}
        <div class="skills">
          {#each view.skills as skill (skill.slug)}
            <div class="skill">
              <div class="skill-main">
                <span class="skill-name">{skill.label}</span>
                <span class="skill-attribute" title="Атрибут навыка">{skill.attribute ?? ''}</span>
                {@render dots(skill.rank, skill.rankLabel ?? '')}
                {#if canRoll}
                  <button class="stat-value roll-value" title="Бросить проверку: {skill.label}" onclick={() => onroll?.({ kind: 'check', statistic: skill.slug })}>{signed(skill.value)}</button>
                {:else}
                  <span class="stat-value">{signed(skill.value)}</span>
                {/if}
              </div>
              {#if skill.modifiers.some((m) => m.enabled)}
                <div class="breakdown">{@render modifierChips(skill.modifiers)}</div>
              {/if}
            </div>
          {/each}
        </div>
      {:else if current === 'feats'}
        {#each view.feats as group (group.id)}
          <h3>{group.label}</h3>
          <div class="rows">
            {#each group.slots as slot, index (index)}
              <div class="row">
                <span class="slot-level">{slot.label ?? ''}</span>
                {#if slot.feat}
                  <ItemIcon img={slot.feat.img} kind="feat" size={24} />
                  <button class="link" onclick={() => onitem?.(slot.feat!.id)}>{slot.feat.name}</button>
                {:else}
                  <span class="dim">свободно</span>
                {/if}
              </div>
              {@render featChildren(slot.children, 1)}
            {/each}
          </div>
        {:else}
          <p class="dim">Черт нет.</p>
        {/each}
      {:else if current === 'effects'}
        {@render effects()}
      {:else if current === 'bio'}
        {@render texts()}
      {/if}

      {#if view.problems.length}
        <p class="problems">Часть листа не собралась: {view.problems.join('; ')}. Сохрани отчёт на экране «Связь» — так я увижу причину.</p>
      {/if}
    </div>
  </div>
</div>

{#if confirmActivation}
  {@const ca = confirmActivation}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="remove-shade" onclick={(event) => event.target === event.currentTarget && (confirmActivation = null)}>
    <div class="remove-dialog" role="dialog" aria-modal="true" aria-label="Использовать расходник">
      <h3>{ca.itemName}</h3>
      <p class="dim small" style="margin:0">
        {ca.confirmationText ?? 'Эффект разыграйте по описанию.'}
        {#if ca.uses}
          Осталось: {ca.uses.value} шт. → {ca.uses.value > 1 ? `станет ${ca.uses.value - 1} шт.` : 'последняя штука будет удалена'}.
        {/if}
      </p>
      <div class="remove-actions">
        <button class="mini" onclick={() => { const id = ca.itemId; confirmActivation = null; onitem?.(id); }}>Открыть описание</button>
        <button class="mini" onclick={() => (confirmActivation = null)}>Отмена</button>
        <button
          class="mini on"
          onclick={() => {
            const target = ca;
            confirmActivation = null;
            run({ type: 'activateItem', itemId: target.itemId, activationId: target.activationId });
          }}
        >
          Списать 1 шт.
        </button>
      </div>
    </div>
  </div>
{/if}

{#if removePrompt}
  {@const rp = removePrompt}
  {@const clamped = Math.max(1, Math.min(rp.quantity, Math.trunc(Number(rp.count) || 1)))}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="remove-shade" onclick={(event) => event.target === event.currentTarget && (removePrompt = null)}>
    <div class="remove-dialog" role="dialog" aria-label="Удалить предмет">
      <h3>Удалить из инвентаря</h3>
      <div class="remove-name">{rp.name} <span class="dim small">(в наличии: {rp.quantity} шт.)</span></div>
      <div class="remove-qty-row">
        <span class="dim small">Сколько убрать:</span>
        <div class="remove-stepper">
          <button class="mini" disabled={clamped <= 1} onclick={() => (removePrompt = { ...rp, count: Math.max(1, clamped - 1) })}>−</button>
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
          <button class="mini" disabled={clamped >= rp.quantity} onclick={() => (removePrompt = { ...rp, count: Math.min(rp.quantity, clamped + 1) })}>+</button>
        </div>
      </div>
      <div class="remove-actions">
        <button class="mini" onclick={() => (removePrompt = null)}>Отмена</button>
        <button
          class="mini on"
          onclick={() => {
            const target = removePrompt!;
            const cnt = Math.max(1, Math.min(target.quantity, Math.trunc(Number(target.count) || 1)));
            removePrompt = null;
            run({ type: 'removeItem', itemId: target.id, count: cnt });
          }}
        >Удалить {clamped} шт.</button>
        <button
          class="mini danger"
          onclick={() => {
            const target = removePrompt!;
            removePrompt = null;
            run({ type: 'removeItem', itemId: target.id });
          }}
        >Удалить всё ({rp.quantity} шт.)</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .remove-shade {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.58);
  }
  .remove-dialog {
    width: min(400px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }
  .remove-dialog h3 {
    margin: 0;
    font-size: 16px;
  }
  .remove-name {
    font-weight: 600;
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
  .remove-num {
    width: 64px;
    text-align: center;
    padding: 4px 6px;
  }
  .remove-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }

  .sheet {
    container-type: inline-size;
    container-name: sheet;
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    font-size: 14px;
    color: var(--text);
  }

  /* ── Шапка листа ── */
  .head {
    display: flex;
    gap: 12px;
    align-items: center;
    padding: 12px 16px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
    flex-shrink: 0;
  }
  .portrait {
    position: relative;
    flex-shrink: 0;
  }
  .portrait-button {
    padding: 0;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    border-radius: 10px;
    overflow: hidden;
    display: block;
    cursor: pointer;
    transition: border-color 0.14s ease;
  }
  .portrait-button:hover {
    border-color: var(--gold-dim);
  }
  .portrait-clear {
    position: absolute;
    top: -6px;
    right: -6px;
    width: 19px;
    height: 19px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--edge);
    background: var(--bg-panel);
    color: var(--text-dim);
    font-size: 13px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .portrait-clear:hover {
    color: var(--bad);
    border-color: var(--bad);
  }
  .titles {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .title-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  h2 {
    margin: 0;
    font-family: var(--font-head);
    font-size: 19px;
    font-weight: 700;
    line-height: 1.2;
    color: var(--text);
  }
  .level-badge {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    padding: 2px 8px;
    border-radius: 6px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    font-variant-numeric: tabular-nums;
  }
  .level-label {
    font-size: 11px;
    color: var(--text-dim);
    font-weight: 500;
  }
  .level-value {
    font-size: 13px;
    font-weight: 700;
    color: var(--gold);
  }
  .adjust {
    display: inline-flex;
    gap: 4px;
  }
  .hero {
    display: inline-flex;
    gap: 4px;
    align-items: center;
    margin-left: 2px;
  }
  .lines {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font-size: 12.5px;
    color: var(--text);
    line-height: 1.3;
  }
  .head-traits {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .builder-btn {
    height: 30px;
    padding: 0 12px;
    border-radius: 7px;
    border: 1px solid var(--gold-dim);
    background: rgba(209, 176, 102, 0.1);
    color: var(--gold-bright);
    font-size: 12.5px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.14s ease, border-color 0.14s ease;
  }
  .builder-btn:hover {
    background: rgba(209, 176, 102, 0.2);
    border-color: var(--gold);
  }
  .menu-wrap {
    position: relative;
  }
  .icon-btn {
    width: 30px;
    height: 30px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 15px;
  }
  .sheet-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 40;
    min-width: 170px;
    padding: 4px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--edge);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .sheet-menu button {
    text-align: left;
    padding: 6px 10px;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--text);
    font-size: 13px;
    cursor: pointer;
  }
  .sheet-menu button:hover {
    background: var(--chip);
  }

  /* ── Панель спутников ── */
  .companion-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 16px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
    flex-shrink: 0;
  }
  .comp-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border-radius: 14px;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text);
    font-size: 12.5px;
    cursor: pointer;
  }
  .comp-chip:hover:not(.active) {
    border-color: var(--edge);
  }
  .comp-chip.active {
    border-color: var(--gold-dim);
    background: rgba(209, 176, 102, 0.12);
    color: var(--gold-bright);
    font-weight: 600;
    cursor: default;
  }
  .comp-chip.banished {
    opacity: 0.6;
    border-style: dashed;
  }

  /* ── Горизонтальная панель ключевых показателей ── */
  .vitals {
    padding: 8px 16px 9px;
    border-bottom: 1px solid var(--line);
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex-shrink: 0;
  }
  .vitals-strip {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: stretch;
  }
  .vital-seg.box {
    position: relative;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 7px 10px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .hp-seg {
    flex: 1.5 1 220px;
  }
  .ac-seg {
    flex: 1.3 1 215px;
  }
  .perc-seg {
    flex: 1 1 180px;
  }
  .saves-seg {
    flex: 1.8 1 220px;
  }
  .seg-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 24px;
    flex-wrap: wrap;
  }
  .ac-speed-top {
    gap: 8px 12px;
  }
  .speed-inline {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    font-variant-numeric: tabular-nums;
  }
  .speed-value {
    font-size: 14px;
    font-weight: 700;
    color: var(--text);
  }
  .box-title {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.03em;
    color: var(--text-dim);
    text-transform: uppercase;
  }
  .seg-sub {
    line-height: 1.25;
  }

  /* ОЗ */
  .hp-numbers {
    display: inline-flex;
    align-items: baseline;
    gap: 2px;
    font-variant-numeric: tabular-nums;
  }
  .hp-value {
    font-size: 18px;
    font-weight: 700;
    color: var(--text);
  }
  .hp-max {
    font-size: 12.5px;
    color: var(--text-dim);
  }
  .hp-temp {
    margin-left: 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--gold);
  }
  .subtle-toggle {
    font-size: 11px;
    padding: 1px 6px;
    color: var(--text-dim);
    border-color: var(--line-strong);
  }
  .hp-bar {
    height: 4px;
    border-radius: 2px;
    background: var(--bg-inset);
    overflow: hidden;
  }
  .hp-fill {
    height: 100%;
    background: var(--hp-good);
    transition: width 0.2s ease;
  }
  .hp-fill.warn {
    background: var(--warn);
  }
  .hp-fill.low {
    background: var(--bad);
  }
  .hp-edit {
    display: flex;
    gap: 4px;
    align-items: center;
  }
  .hp-edit input {
    flex: 1;
    min-width: 0;
    height: 25px;
    padding: 0 7px;
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    color: var(--text);
  }
  .hp-counters {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    align-items: center;
    padding-top: 2px;
  }
  .hp-counters .pips {
    gap: 5px;
    font-size: 11.5px;
  }
  .hp-counters .pips-label {
    margin-right: 2px;
  }
  .hp-statuses {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 1px;
  }
  .status-pill {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    border: 1px solid var(--line-strong);
    background: var(--chip);
    color: var(--text);
    cursor: pointer;
  }
  .status-pill.warn {
    border-color: rgba(224, 169, 108, 0.5);
    color: var(--warn);
  }
  .status-pill.bad {
    border-color: rgba(224, 122, 106, 0.55);
    color: var(--bad);
  }
  .hp-popover {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    z-index: 45;
    width: 255px;
    padding: 9px 10px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--edge);
    box-shadow: 0 12px 30px rgba(0, 0, 0, 0.5);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .hp-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .temp-edit {
    display: flex;
    align-items: center;
    gap: 5px;
  }
  .temp-edit input {
    width: 58px;
    height: 24px;
    padding: 0 6px;
    font-size: 12.5px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    color: var(--text);
  }
  .pips {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }
  .pips-label {
    color: var(--text-dim);
    margin-right: auto;
  }
  .pip {
    width: 12px;
    height: 12px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--edge);
    background: transparent;
    cursor: pointer;
    user-select: none;
    -webkit-user-select: none;
  }
  .pip.on {
    background: var(--bad);
    border-color: var(--bad);
  }
  .pip.gold.on {
    background: var(--gold);
    border-color: var(--gold);
  }
  .pip.gold.on.perm {
    background: var(--crit);
    border-color: #b4fff0;
    box-shadow: 0 0 6px rgba(59, 232, 176, 0.7);
  }

  /* КБ + щит */
  .ac-main {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text);
    cursor: pointer;
    text-align: left;
  }
  .ac-main:hover .info-glyph {
    color: var(--gold);
  }
  .ac-value {
    font-size: 20px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text);
    line-height: 1;
  }
  .info-glyph {
    font-size: 12px;
    color: var(--text-dim);
  }
  .shield-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 6px;
    font-size: 12px;
    padding-top: 2px;
    border-top: 1px solid var(--line);
  }
  .shield-row.broken {
    color: var(--bad);
  }
  .shield-text {
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }
  .good-text {
    color: var(--hp-good);
    font-weight: 600;
  }
  .shield-actions {
    display: inline-flex;
    gap: 4px;
  }
  .shield-button.on {
    border-color: var(--hp-good);
    color: var(--hp-good);
    background: rgba(79, 158, 108, 0.14);
  }
  .repair-box {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-top: 4px;
  }

  /* Восприятие и Спасброски */
  .perc-controls {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 100%;
    flex-shrink: 0;
  }
  .stat-chip,
  .save-chip {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--chip);
    color: var(--text);
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .roll-chip {
    cursor: pointer;
    transition: border-color 0.12s ease, background 0.12s ease;
  }
  .roll-chip:hover {
    border-color: var(--gold-dim);
    background: rgba(209, 176, 102, 0.12);
  }
  .stat-value {
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .info-btn {
    padding: 2px 5px;
    font-size: 11.5px;
    line-height: 1.1;
    color: var(--text-dim);
  }
  .saves-row {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .save-pair {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .save-name {
    font-size: 12px;
    color: var(--text-dim);
  }

  /* Защиты и разбивка */
  .defenses-strip.box {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
    padding: 5px 10px;
    border-radius: 7px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    font-size: 12.5px;
  }
  .breakdowns-strip {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px 10px;
    border-radius: 7px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
  }
  .breakdown-line {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 12.5px;
  }
  .breakdown-name {
    font-weight: 600;
    color: var(--gold);
  }
  .mods {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    flex: 1;
  }
  .mod {
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11.5px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    color: var(--text);
    font-variant-numeric: tabular-nums;
  }
  .mod.from-item {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
    cursor: pointer;
  }
  .mod.off {
    opacity: 0.45;
    text-decoration: line-through;
  }

  /* ── Точки владения (6px) ── */
  .dots {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .rank-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--dot-off);
    flex-shrink: 0;
  }
  .rank-dot.on {
    background: var(--text);
  }
  .rank-dot.on.gold {
    background: var(--gold);
  }

  /* ── Вкладки и основная область ── */
  .main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .tabs {
    display: flex;
    gap: 2px;
    padding: 0 16px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
    overflow-x: auto;
    scrollbar-width: none;
    flex-shrink: 0;
  }
  .tabs::-webkit-scrollbar {
    display: none;
  }
  .tab {
    position: relative;
    padding: 9px 11px 8px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
    transition: color 0.14s ease, border-color 0.14s ease;
  }
  .tab:hover {
    color: var(--text);
  }
  .tab.active {
    color: var(--text);
    font-weight: 600;
    border-bottom-color: var(--gold);
  }
  .content {
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 14px 16px 26px;
  }
  h3 {
    margin: 16px 0 8px;
    font-family: var(--font-head);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.03em;
    text-transform: uppercase;
    color: var(--text-dim);
    display: flex;
    align-items: center;
    gap: 8px;
  }
  h3:first-child {
    margin-top: 2px;
  }
  .h-note {
    font-size: 12px;
    font-weight: 400;
    text-transform: none;
    letter-spacing: 0;
    color: var(--text-dim);
  }

  /* ── Атрибуты и владения ── */
  .abilities {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 6px;
    margin-bottom: 12px;
  }
  .abilities.compact {
    gap: 5px;
    margin-bottom: 8px;
  }
  .ability {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 6px 4px;
    border-radius: 7px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }
  .ability.key {
    border-bottom: 2px solid var(--gold);
  }
  .ability-name {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-dim);
    text-transform: uppercase;
  }
  .ability.key .ability-name {
    color: var(--gold);
  }
  .ability-mod {
    font-size: 17px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    color: var(--text);
  }
  .partial-up {
    font-size: 11px;
    color: var(--gold);
    margin-left: 2px;
  }
  .line {
    margin: 6px 0;
    font-size: 13.5px;
    line-height: 1.45;
  }
  .pips-line {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .prof-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 4px 16px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }
  .prof-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 3px 0;
    font-size: 13px;
  }
  .prof-label {
    color: var(--text-dim);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .prof-value {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .prof-num {
    min-width: 24px;
    text-align: right;
  }
  .prof-num.untrained {
    color: var(--text-dim);
    font-weight: 400;
  }
  .grid-2 {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .dc-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-radius: 7px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }
  .dc-row .stat-label {
    margin-right: auto;
    color: var(--text-dim);
    font-size: 13px;
  }

  /* ── Блок NPC: навыки-чипы ── */
  .block-skills {
    margin: 8px 0 10px;
  }
  .skills-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
  }
  .skill-chips {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 5px;
  }
  .skill-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--bg-panel);
    color: var(--text);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .skill-chip:hover:not(.readonly) {
    border-color: var(--gold-dim);
  }
  .skill-chip.readonly {
    cursor: default;
  }
  .skill-chip.toggle {
    color: var(--text-dim);
    background: transparent;
  }
  .untrained-list {
    margin-top: 6px;
  }

  /* ── Удары ── */
  .strikes {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .strike {
    padding: 9px 11px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    display: flex;
    flex-direction: column;
    gap: 7px;
  }
  .strike.off {
    opacity: 0.65;
  }
  .strike-top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .strike-title {
    flex: 1;
    min-width: 0;
  }
  .strike-head {
    display: flex;
    align-items: center;
    gap: 7px;
    flex-wrap: wrap;
  }
  .strike-name {
    font-size: 14px;
    font-weight: 600;
    color: var(--text);
  }
  .unready-tag {
    font-size: 11px;
    color: var(--warn);
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(224, 169, 108, 0.12);
  }
  .strike-sub {
    margin-top: 2px;
  }
  .strike-attacks {
    display: inline-flex;
    border: 1px solid var(--edge);
    border-radius: 6px;
    overflow: hidden;
    flex-shrink: 0;
  }
  .atk-btn {
    padding: 4px 9px;
    border: none;
    border-left: 1px solid var(--line-strong);
    border-radius: 0;
    background: var(--chip);
    color: var(--text);
    font-size: 13px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .atk-btn:first-child {
    border-left: none;
  }
  .atk-btn.first {
    color: var(--gold-bright);
  }
  .atk-btn:hover {
    background: rgba(209, 176, 102, 0.18);
  }
  .strike-bottom {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }
  .dmg-chip {
    padding: 3px 9px;
    border-radius: 5px;
    border: 1px solid var(--gold-dim);
    background: rgba(209, 176, 102, 0.08);
    color: var(--text);
    font-size: 12.5px;
    font-variant-numeric: tabular-nums;
    cursor: pointer;
  }
  .dmg-chip:hover {
    background: rgba(209, 176, 102, 0.18);
  }
  .crit-note {
    font-size: 12px;
  }

  /* ── Списки строк: действия, инвентарь, черты, эффекты ── */
  .rows {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .row,
  .item-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 7px;
    padding: 6px 8px;
    border-radius: 7px;
    background: var(--bg-panel);
    border: 1px solid var(--line);
  }
  .row.child {
    background: transparent;
    border-color: transparent;
    padding-top: 2px;
    padding-bottom: 2px;
  }
  .item-row.off,
  .row.off {
    opacity: 0.65;
  }
  .row.expired {
    opacity: 0.58;
  }
  .row.toggle {
    cursor: pointer;
  }
  .link {
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
  }
  .link:hover {
    color: var(--gold);
  }
  .link.name {
    min-width: 100px;
  }
  .unidentified {
    color: var(--warn);
    font-size: 12px;
  }
  .spacer {
    flex: 1;
  }
  .ability-text {
    margin: 2px 0 8px 0;
    padding: 4px 10px;
    border-left: 2px solid var(--line-strong);
    color: var(--text-soft);
    font-size: 14px;
    line-height: 1.5;
  }
  .npc-sheet .ability-text {
    font-size: 14.5px;
    color: var(--text);
  }
  .npc-sheet .row .link {
    font-size: 14.5px;
    font-weight: 600;
  }
  .npc-sheet .strike-name {
    font-size: 15px;
  }
  .npc-sheet .strike-sub {
    font-size: 13.5px;
    color: var(--text-soft);
  }
  .npc-sheet .dmg-chip {
    font-size: 14px;
  }
  .npc-sheet .crit-note {
    font-size: 13px;
  }
  .npc-sheet .skill-chip {
    font-size: 13px;
  }
  .glyph {
    font-family: 'Pathfinder2eActions', sans-serif;
    font-size: 1.15em;
    color: var(--gold-bright);
  }
  .traits {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .trait {
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }
  .trait.rarity-uncommon {
    color: var(--rarity-uncommon);
    border-color: rgba(196, 127, 79, 0.45);
  }
  .trait.rarity-rare {
    color: var(--rarity-rare);
    border-color: rgba(107, 155, 224, 0.45);
  }
  .trait.rarity-unique {
    color: var(--rarity-unique);
    border-color: rgba(176, 132, 224, 0.45);
  }
  .tag {
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }
  .bad-tag {
    color: var(--bad);
    border-color: rgba(224, 122, 106, 0.45);
  }
  .due-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .due-dismiss {
    padding: 0 2px;
    border: none;
    background: transparent;
    color: inherit;
    cursor: pointer;
    font-size: 13px;
    line-height: 1;
  }

  /* Инвентарь */
  .inv-top {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    align-items: center;
    padding: 8px 10px;
    margin-bottom: 10px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    font-size: 13px;
  }
  .wallet {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .coin {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .coin input {
    width: 52px;
    height: 24px;
    padding: 0 5px;
    font-size: 12.5px;
    text-align: right;
    font-variant-numeric: tabular-nums;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    color: var(--text);
  }
  .qty {
    display: inline-flex;
    align-items: center;
    gap: 3px;
  }
  .qty-value {
    min-width: 18px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  .bulk {
    font-size: 12px;
    color: var(--text-dim);
    min-width: 24px;
    text-align: center;
  }
  .carry {
    height: 26px;
    font-size: 12px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    color: var(--text);
    padding: 0 6px;
  }
  .warn {
    color: var(--warn);
  }
  .bad {
    color: var(--bad);
  }
  .broken {
    color: var(--bad);
  }

  /* Заклинания */
  .spell-group {
    display: grid;
    grid-template-columns: 120px 1fr;
    gap: 6px 12px;
    align-items: baseline;
    padding: 8px 0 6px;
    margin-top: 4px;
    border-top: 3px solid var(--gold);
  }
  .spell-rank {
    min-width: 120px;
    font-size: 14px;
    font-weight: 700;
    color: var(--gold-bright);
    display: flex;
    flex-direction: column;
    flex-wrap: wrap;
    gap: 4px;
  }
  .toggles-collapse {
    margin: 8px 0;
  }
  .toggles-head-btn {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 6px 10px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    background: var(--bg-panel);
    color: var(--text);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
    text-align: left;
  }
  .toggles-head-btn:hover {
    border-color: var(--gold-dim);
  }
  .toggles-arrow {
    color: var(--gold);
    font-size: 12px;
  }
  .toggles-body {
    padding: 6px 8px 4px;
  }
  .focus-entry-head {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 3px solid var(--gold);
    font-size: 14px;
    font-weight: 700;
    color: var(--gold-bright);
  }
  .spell-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .spell-item {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .link.spell.expended {
    text-decoration: line-through;
    color: var(--text-dim);
  }
  .spell-roll {
    font-size: 11.5px;
  }
  .spell-cast-btn {
    border-color: var(--gold-dim);
    background: rgba(209, 176, 102, 0.14);
    font-weight: 500;
  }
  .spell-tpl-icon {
    padding: 1px 6px;
    font-size: 13px;
    line-height: 1.2;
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

  /* Навыки */
  .skills {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 6px;
  }
  .skill {
    padding: 7px 10px;
    border-radius: 7px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .skill-main {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .skill-name {
    font-weight: 500;
    margin-right: auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .skill-attribute {
    font-size: 11px;
    font-weight: 600;
    color: var(--text-dim);
    text-transform: uppercase;
  }
  .roll-value {
    padding: 2px 8px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--chip);
    color: var(--text);
    cursor: pointer;
  }
  .roll-value:hover {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }
  .breakdown {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  /* Способности, эффекты, недуги, текст */
  .slot-level {
    min-width: 58px;
    font-size: 12px;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }
  .add-line {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 10px 0 4px;
  }
  .add-line.top {
    margin-top: 0;
    margin-bottom: 10px;
  }
  .add-line select,
  .add-line input {
    height: 28px;
    padding: 0 7px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
    font-size: 13px;
  }
  .tiny-input {
    width: 48px;
    text-align: center;
  }
  .short-input {
    width: 72px;
  }
  .aff-header-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 14px;
  }
  .aff-card {
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }
  .aff-card.due {
    border-color: var(--bad);
  }
  .aff-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .aff-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .text {
    font-size: 13.5px;
    line-height: 1.55;
    color: var(--text);
  }
  .problems {
    margin-top: 14px;
    padding: 8px 10px;
    border-radius: 7px;
    background: rgba(224, 169, 108, 0.08);
    border: 1px solid rgba(224, 169, 108, 0.35);
    color: var(--warn);
    font-size: 12.5px;
  }

  /* Общие мелочи */
  .dim {
    color: var(--text-dim);
  }
  .small {
    font-size: 12px;
  }
  button.mini {
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    background: var(--chip);
    color: var(--text);
    font-size: 12px;
    cursor: pointer;
  }
  button.mini:hover:not(:disabled) {
    border-color: var(--edge);
  }
  button.mini.on {
    border-color: var(--gold-dim);
    background: rgba(209, 176, 102, 0.16);
    color: var(--gold-bright);
  }
  button.mini.danger:hover:not(:disabled) {
    border-color: var(--bad);
    color: var(--bad);
  }
  button.mini.good:hover:not(:disabled) {
    border-color: var(--hp-good);
    color: var(--hp-good);
  }
  button.mini:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .act-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-width: 28px;
  }
  .act-btn.has-effect {
    border-color: var(--green-bright, #2fa866);
  }
  .act-btn .eff-dot {
    font-size: 11px;
    line-height: 1;
    color: var(--green-bright, #2fa866);
  }
  .act-btn.inactive {
    opacity: 0.5;
  }

  /* Адаптация под узкое окно статблока / телефон */
  @container sheet (max-width: 720px) {
    .skills,
    .prof-grid,
    .grid-2 {
      grid-template-columns: 1fr;
    }
    .spell-group {
      grid-template-columns: 1fr;
      gap: 4px;
    }
  }
  @container sheet (max-width: 520px) {
    .head {
      flex-wrap: wrap;
      padding: 10px 12px;
    }
    .vitals {
      padding: 8px 12px;
    }
    .tabs {
      padding: 0 12px;
    }
    .content {
      padding: 12px;
    }
    .abilities {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }
    .strike-top {
      flex-wrap: wrap;
    }
  }

  .class-panel {
    margin-bottom: 10px;
    padding: 8px 10px;
    border: 1px solid var(--edge);
    border-radius: 6px;
    background: var(--bg-soft, rgba(255, 255, 255, 0.03));
  }
  .magus-bar {
    margin: 0 0 8px;
    padding: 5px 8px;
    border: 1px solid var(--edge);
    border-radius: 6px;
    background: var(--bg-soft, rgba(255, 255, 255, 0.03));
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
    border: 1px solid var(--gold-dim, var(--edge));
    background: color-mix(in srgb, var(--gold, #c9a227) 14%, transparent);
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
    cursor: pointer;
    white-space: nowrap;
  }
  .magus-sel {
    max-width: 130px;
  }
  .magus-exit {
    padding: 2px 6px;
  }
  .magus-ss-row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px dashed var(--edge);
  }
  .magus-spell-sel {
    max-width: 280px;
    flex: 1 1 160px;
  }
  .class-panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .ev-box {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px dashed var(--edge);
  }
  .recharge-pill {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 5px;
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }
  .recharge-pill.active {
    border-color: rgba(224, 169, 108, 0.55);
    color: var(--warn);
    background: rgba(224, 169, 108, 0.12);
    font-weight: 600;
  }
  .recharge-edit {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 0 4px 30px;
  }
  .row.dim-row .link {
    opacity: 0.7;
  }
  .ev-actions,
  .impl-row,
  .infused-list,
  .craft-badges {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .impl-row,
  .infused-list {
    margin-top: 6px;
  }
  .craft-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 8px;
  }
  .craft-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin: 4px 0 8px 28px;
    padding: 6px 8px;
    border-left: 2px solid var(--gold-dim);
    background: rgba(209, 176, 102, 0.06);
    font-size: 12.5px;
  }
  .craft-inline input[type='number'] {
    width: 54px;
  }
  .animist-picker {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px dashed var(--edge);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .animist-opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .craft-form-actions {
    display: flex;
    gap: 8px;
    margin-top: 6px;
  }
  .warn-line {
    color: var(--bad);
    margin: 4px 0 0;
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
    max-width: 240px;
    font-size: 12px;
    padding: 2px 6px;
  }
  .invest-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 4px 0;
  }
  .bad-text {
    color: var(--bad);
  }
</style>
