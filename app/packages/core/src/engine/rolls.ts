/**
 * Броски и урон: проверки, удары, урон, применение урона к цели.
 *
 * Считает всё код PF2e. Здесь — только обвязка: что бросить, чем ответить на «окно модификаторов» системы
 * (у нас своё окно броска), и как превратить получившееся сообщение системы в простой объект для экрана и журнала.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { physicalDice } from '../foundry/dice.ts';
import { actorToken } from '../foundry/documents.ts';
import { templatesIn } from '../foundry/runtime.ts';
import { withCover, type RollSituation } from './situation.ts';
import { withStealthOffGuard } from './stealth.ts';
import { handleConjuredDamageAftermath } from './conjured-effects.ts';
import { activeExploitTargetId } from './special-classes.ts';
import type { CritSpecInfo } from './crit-spec.ts';
import type { FlatCheckInputMap, FlatCheckOutcome, FlatCheckPrompt } from './flat-checks.ts';
import { isFreeHandItem, modifierViews, type ModifierView, type SpellVariantView, type TraitView } from './view.ts';
import {
  detectRegenerationInfo,
  extractDamageDeactivationMatches,
  isRegenerationActive,
  readRegenerationDeactivation,
  type StrikeFollowUpSpec,
} from './npc-creature-auto.ts';
import {
  buildFixedSpellStatistic,
  createEphemeralItemSpell,
  resolveItemSpellStats,
  type ItemCastContext,
} from './item-spells.ts';

type Any = any;
const G = globalThis as Any;
const loc = (key: Any, data?: Any): string => (typeof key !== 'string' ? String(key ?? '') : data ? G.game.i18n.format(key, data) : G.game.i18n.localize(key));
const num = (value: Any, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
/** Текст без разметки: названия бросков система отдаёт с тегами. */
export const plain = (value: Any): string =>
  typeof value === 'string'
    ? value
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    : '';

export type Outcome = 'criticalFailure' | 'failure' | 'success' | 'criticalSuccess';
const OUTCOMES: Outcome[] = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const OUTCOME_LABELS: Record<Outcome, string> = { criticalFailure: 'Критический провал', failure: 'Провал', success: 'Успех', criticalSuccess: 'Критический успех' };

/** Что бросаем. */
export type RollRequest =
  /** Проверка навыка, спасбросок, Восприятие — любая характеристика актёра по её имени: «athletics», «fortitude», «perception». */
  | {
      kind: 'check';
      statistic: string;
      /** Сложность числом. */
      dc?: number | null;
      /** Сложность — защита цели: «armor», «fortitude», «reflex», «will», «perception» (нужен targetId). */
      against?: string | null;
      /** Цель проверки (для действий вроде «Сбить с ног»). */
      targetId?: string | null;
      /** Чей эффект вызвал проверку: для спасброска — кто наложил заклинание. */
      originId?: string | null;
      /** Подпись в окне и журнале, если нужна своя. */
      title?: string | null;
      /** Признаки действия: «attack» включает штраф за множественную атаку. */
      traits?: string[];
      /** Какая это атака за ход: 1, 2, 3 (для проверок с признаком «атака»). */
      attackNumber?: number;
      /** Временная поправка к проверке (например, бонус лечения болезни). */
      bonus?: { label: string; value: number; type?: 'circumstance' | 'status' | 'item' | 'untyped' } | null;
      /** Дополнительные опции броска PF2e (например, `action:treat-wounds`, `action:battle-medicine`). */
      extraRollOptions?: string[];
    }
  /** Бросок атаки ударом. strike — имя удара (slug), itemId — его оружие; variant: 0 — первый удар, 1 и 2 — со штрафом. */
  | { kind: 'strike'; strike: string; itemId?: string | null; variant?: 0 | 1 | 2; targetId?: string | null; finisher?: boolean; finisherSuboption?: string | null; huntersAim?: boolean; spellstrike?: boolean; consumedToggleOptions?: string[] }
  /** Урон удара. critical — критическое попадание. */
  | {
      kind: 'damage';
      strike: string;
      itemId?: string | null;
      critical?: boolean;
      targetId?: string | null;
      finisher?: boolean;
      finisherSuboption?: string | null;
      consumedToggleOptions?: string[];
      targetedOffGuard?: boolean;
      /** Резервная формула урона, если последняя бомба была удалена при броске атаки (Блок 3.4). */
      fallbackDamage?: { formula: string; criticalFormula?: string | null; types?: string[]; label: string } | null;
      /** Снимок удалённого оружия/бомбы для нативного расчёта урона со всеми модификаторами и «Меткостью». */
      deletedWeaponSnapshot?: Record<string, unknown> | null;
    }
  /** Атака заклинанием. */
  | {
      kind: 'spell-attack';
      spellId: string;
      attackNumber?: number;
      targetId?: string | null;
      rank?: number | null;
      overlayId?: string | null;
      actions?: 1 | 2 | 3 | null;
      variantId?: string | null;
      entryId?: string | null;
      slot?: number | null;
      consumedToggleOptions?: string[];
      itemCast?: ItemCastContext | null;
    }
  /** Урон или лечение заклинанием; rank — на каком ранге сотворено. */
  | {
      kind: 'spell-damage';
      spellId: string;
      rank?: number | null;
      critical?: boolean;
      targetId?: string | null;
      overlayId?: string | null;
      actions?: 1 | 2 | 3 | null;
      variantId?: string | null;
      entryId?: string | null;
      slot?: number | null;
      /** Явное число снарядов (например, для распределённого «Шквала силы» по одной из целей). */
      shards?: number | null;
      /** Половина урона (например, провал атаки у 3-действенного «Резака души» / «Грозовой сферы» / «Пронзить небо»). */
      halve?: boolean;
      /** Опции одноразовых магических переключателей, сброшенных при атаке заклинанием. */
      consumedToggleOptions?: string[];
      itemCast?: ItemCastContext | null;
    }
  /** Урон из текста карточки (, часть 7.1). */
  | { kind: 'inline-damage'; formula: string; types?: string[]; title?: string | null; targetId?: string | null; halve?: boolean; plain?: boolean };

/** Чем Ведущий ответил в окне броска. */
export interface RollInput {
  /** Отдельная чистая проверка укрепления у цели при критическом попадании. */
  fortificationDie?: number;
  /** Числа с настоящих кубиков, по порядку кубиков в формуле. Нет — бросает программа. */
  dice?: number[];
  /** Кубики по целям при многоцелевом броске (ключ — targetId или 'none'). */
  perTargetDice?: Record<string, number[]>;
  /** Выбранный штраф за множественную атаку (без автопрогрессии между целями). */
  map?: 0 | 1 | 2;
  /** Выбранный оверлей/вариант заклинания. */
  overlayId?: string | null;
  actions?: 1 | 2 | 3 | null;
  variantId?: string | null;
  /** Потратить ли ячейку / фокус / заряд для этого броска. */
  spendSlot?: boolean;
  /** Строки разбивки, которые надо отключить (их slug). */
  disabled?: string[];
  /** Строки, которые были отключены и которые надо включить. */
  enabled?: string[];
  /** Свои добавки: бонус или штраф; для урона можно указать тип урона. */
  extra?: { label: string; value: number; type?: string; damageType?: string | null }[];
  /** Два кубика, взять больший или меньший (удача и неудача). */
  rollTwice?: 'keep-higher' | 'keep-lower' | false;
  /** Сложность, если Ведущий её поправил. */
  dc?: number | null;
  /** Сколько лучей/целей при многоцелевой атаке без выбранных целей. */
  rayCount?: number;
  /** Распределение снарядов по целям (targetId → число снарядов, например для «Шквала силы»). */
  shardAllocation?: Record<string, number>;
  /** Выбранный вариант выступления («dance», «singing» и т.д.). */
  performVariant?: string | null;
  /** Обойти иммунитет Боевой медицины через «Посвящение врача». */
  useMedicBypass?: boolean;
  /** Применить лечение вручную, несмотря на активный иммунитет. */
  ignoreImmunity?: boolean;
  /** Ответы по чистым проверкам сокрытия/помех (ключ — id из preview.flatChecks). */
  flatChecks?: FlatCheckInputMap;
  /** Чистые проверки уже выполнены ранее (например, при перебросе или на уровне мультицели). */
  skipFlatChecks?: boolean;
  /** Режим «Вспомнить знания»: автоподбор лучшего навыка против цели или явный выбор навыка/Знания. */
  recallMode?: 'auto' | 'manual';
  /** Явно выбранный навык или Знание для «Вспомнить знания». */
  recallStatistic?: string | null;
  /** Выбранный навык/Восприятие/Знание для действия «Помощь». */
  aidStatistic?: string | null;
  /** Выбранный повреждённый щит для действия «Починить». */
  repairItemId?: string | null;
  /** Живой кубик d20 для немедленной чистой проверки остановки кровотечения (для тестов/автоматики). */
  assistedFlatDie?: number;
  /** Выбранный получатель для зелий, эликсиров, мутагенов и масел (Блок 3.3). */
  recipientId?: string | null;
  /** Способ оплаты заклинания посоха (для спонтанных заклинателей, Блок 3.5). */
  staffPayMode?: 'charges' | 'slot-plus-charge';
  spontaneousEntryId?: string | null;
  /** Добровольный провал испытания препарата (Стадия 1). */
  voluntaryFail?: boolean;
}

/** Что показать в окне броска до самого броска. */
export interface RollPreview {
  kind: 'check' | 'damage';
  actorId: string;
  title: string;
  /** Из чего складывается бросок. Для урона у кубиков value = 0 и подпись вида «+1d6 огонь». */
  modifiers: (ModifierView & { dice?: string | null; damageType?: string | null })[];
  /** Итоговый модификатор проверки. Для урона — null. */
  total: number | null;
  /** Формула урона «как есть», без отключённых строк: для окна урона. */
  formula: string | null;
  dc: number | null;
  dcLabel: string | null;
  target: { id: string; name: string } | null;
  /** Все выбранные цели (при многоцелевом броске). */
  targets?: { id: string; name: string }[];
  rollTwice: 'keep-higher' | 'keep-lower' | false;
  /** Какие кубики бросаются: по ним окно рисует поля для чисел с настоящих кубиков. */
  dice: { number: number; faces: number; label: string | null; slug?: string | null; enabled?: boolean }[];
  /** Позиция на карте: расстояние, досягаемость, шаг дистанции, фланкирование, малое укрытие . */
  situation?: RollSituation | null;
  /** Скрытая проверка (признак secret): ответ виден только Ведущему. */
  secret?: boolean;
  /** КС/КБ цели скрыты от игрока. */
  dcHidden?: boolean;
  /** Показывать выбор ШМА (0 / -5 / -10) в самом окне (для многоцелевых атак). */
  showMapPicker?: boolean;
  map?: 0 | 1 | 2;
  /** Варианты заклинания (1/2/3 действия или оверлеи). */
  variants?: SpellVariantView[];
  selectedVariantId?: string | null;
  /** Можно ли и нужно ли списать ячейку/фокус при броске. */
  canSpendSlot?: boolean;
  spendSlot?: boolean;
  /** Пороги КС для «Лечения ран» и «Боевой медицины». */
  treatWoundsTiers?: { dc: 15 | 20 | 30 | 40; label: string; allowed: boolean; bonus: number; reason?: string }[];
  /** Предупреждение о временном иммунитете цели к «Лечению ран» или «Боевой медицине». */
  medicineImmunity?: {
    kind: 'treat-wounds' | 'battle-medicine';
    targetName: string;
    remaining: string;
    targets?: { id: string; name: string; remaining: string }[];
    medicBypassAvailable: boolean;
    medicBypassUsed?: boolean;
    medicBypassCooldown?: string | null;
  } | null;
  /** Не показывать выбор вариантов (например, при доборном броске урона после уже выбранного варианта атаки). */
  hideVariants?: boolean;
  /** Варианты выступления (для «Выступить» / «Завораживающего выступления»). */
  performVariants?: { slug: string; label: string; virtuosic?: boolean }[];
  selectedPerformVariant?: string | null;
  /** Сведения о критической специализации (при критическом уроне). */
  critSpec?: CritSpecInfo | null;
  /** Максимум целей для этого броска (если задано заклинанием без отдельных вариантов по действиям). */
  maxTargets?: number | null;
  /** Распределение снарядов («Шквал силы»): общее число стрел и параметры одной стрелы. */
  shardDistribution?: { total: number; perAction: number; diceFaces: number; flatPerShard: number } | null;
  /** Автоматические чистые проверки сокрытия и помех (часть 10.1). */
  flatChecks?: FlatCheckPrompt[];
  /** Опции выбора навыка/Знаний для «Вспомнить знания» (часть 10.2). */
  recallKnowledgeOptions?: {
    mode: 'auto' | 'manual';
    hasTarget: boolean;
    /** Подсказка только для Ведущего — телефоны её не получают. */
    autoSkillLabel?: string | null;
    skills: { slug: string; label: string; mod: number; lore: boolean; rank: number }[];
  } | null;
  /** Предупреждение о 10-минутном иммунитете цели к Деморализации от этого героя. */
  actionImmunity?: {
    kind: 'demoralize';
    targetName: string;
    remaining: string;
    targets?: { id: string; name: string; remaining: string }[];
  } | null;
  /** Предупреждение о 1-минутной настороженности наблюдателя к «Отвлечению внимания» (+4 к КС). */
  diversionAlertness?: { targetName: string; remaining: string; dcBonus: number } | null;
  /** Выбор навыка, Восприятия или Знания для действия «Помощь». */
  aidStatistics?: { slug: string; label: string; mod: number; rank: number }[];
  selectedAidStatistic?: string | null;
  /** Выбор повреждённого щита для действия «Починить». */
  repairTargets?: { ownerId: string; ownerName: string; itemId: string; name: string; hp: number; maxHp: number; dc: number }[];
  selectedRepairItemId?: string | null;
  /** Доступные получатели зелья/эликсира/масла («Себя» + союзники, Блок 3.3). */
  recipientOptions?: { id: string; name: string }[];
  selectedRecipientId?: string | null;
  /** Предупреждение о разряженном оружии / пустом колчане в мягком режиме (Блок 3.4). */
  ammoWarning?: string | null;
}

export interface RollNote {
  title: string | null;
  text: string;
  /** Ссылка на запись библиотеки (например, для особого боеприпаса в журнале). */
  uuid?: string | null;
}

export interface CheckResult {
  kind: 'check';
  /** Вид проверки в системе: «skill-check», «saving-throw», «attack-roll», «perception-check»… */
  type: string;
  messageId: string | null;
  actorId: string;
  actorName: string;
  title: string;
  total: number;
  formula: string;
  /** Что выпало на d20 (учтённое значение). */
  die: number | null;
  /** Все выпавшие d20: при «удаче» и «неудаче» их два. */
  dice: number[];
  totalModifier: number;
  modifiers: ModifierView[];
  dc: { value: number; label: string | null } | null;
  target: { id: string; name: string } | null;
  outcome: Outcome | null;
  /** Степень успеха до поправок (например, «успех считается критическим»). */
  unadjustedOutcome: Outcome | null;
  outcomeLabel: string | null;
  notes: RollNote[];
  traits: TraitView[];
  /** Для атаки: удар, которым били, — чтобы следом бросить урон. */
  strike: {
    slug: string;
    itemId: string | null;
    finisher?: boolean;
    finisherSuboption?: string | null;
    huntersAim?: boolean;
    consumedToggleOptions?: string[];
    targetedOffGuard?: boolean;
    fallbackDamage?: { formula: string; criticalFormula?: string | null; types?: string[]; label: string } | null;
    deletedWeaponSnapshot?: Record<string, unknown> | null;
  } | null;
  /** Позиция на карте при броске . */
  situation?: RollSituation | null;
  /** Скрытая проверка (признак secret). */
  secret?: boolean;
  /** Урон при провале «Уверенного финишера» (половина точного урона или полный с Точным финишером). */
  finisherFailureDamage?: { formula: string; halve: boolean; types: string[]; title: string; targetId: string | null } | null;
  /** Для атаки заклинанием: сведения, чтобы следом бросить урон. */
  spell?: {
    id: string;
    name: string;
    rank: number;
    overlayId?: string | null;
    actions?: 1 | 2 | 3 | null;
    variantId?: string | null;
    hasDamage: boolean;
    halfOnFailure?: boolean;
    consumedToggleOptions?: string[];
    itemCast?: ItemCastContext | null;
    secondarySave?: {
      statistic: 'fortitude' | 'reflex' | 'will';
      basic: boolean;
      upgradeOnCritHit?: boolean;
      label?: string;
    } | null;
  } | null;
  /** Продолжения удара существа (Хватание, Сбивание с ног, Толчок — Блок 6.1). */
  strikeFollowUps?: StrikeFollowUpSpec[];
  /** Для «Зачарованного удара» Магуса: сведения о связанном заклинании. */
  spellstrike?: {
    spellId: string;
    spellName: string;
    rank: number;
    kind: 'attack' | 'save';
    hasDamage: boolean;
    halfOnFailure?: boolean;
    disrupted?: boolean;
    save?: {
      statistic: 'fortitude' | 'reflex' | 'will';
      dc: number;
      basic: boolean;
      isArea: boolean;
    } | null;
    itemCast?: ItemCastContext | null;
    spellUuid?: string | null;
  } | null;
  /** Критическая специализация оружия (при критическом попадании ударом). */
  critSpec?: CritSpecInfo | null;
  /** Результаты чистых проверок сокрытия/помех, выполненных перед этим броском. */
  flatChecks?: FlatCheckOutcome[];
  /** Если действие/атака остановлено провалом чистой проверки — сведения о провале. */
  flatCheckFailed?: FlatCheckOutcome | null;
  /** Итог скрытой проверки «Вспомнить знания» для карточки Ведущего (часть 10.2). */
  recallKnowledge?: {
    targetName: string | null;
    skillSlug: string;
    skillLabel: string;
    isLore: boolean;
    autoPicked: boolean;
    dcs: { standard: number; unspecificLore: number; specificLore: number } | null;
    standardOutcome?: { outcome: Outcome; label: string } | null;
    unspecificLoreOutcome?: { outcome: Outcome; label: string } | null;
    specificLoreOutcome?: { outcome: Outcome; label: string } | null;
  } | null;
}

export interface DamageInstance {
  /** Тип урона: «slashing», «fire»… */
  type: string;
  label: string;
  total: number;
  formula: string;
  persistent: boolean;
  /** Материалы оружия: «cold-iron», «silver». */
  materials: string[];
  /** Выделенный компонент урона ('precision' или 'splash'), если разбит из общего экземпляра. */
  component?: 'precision' | 'splash' | null;
  /** Выпавшие кубики именно этого типа урона. */
  dice?: { faces: number; results: number[] }[];
}

export interface DamageResult {
  kind: 'damage';
  messageId: string | null;
  actorId: string;
  actorName: string;
  title: string;
  total: number;
  formula: string;
  critical: boolean;
  /** Это лечение, а не урон. */
  healing: boolean;
  /** Простой бросок кубиков (длительность, число целей, перезарядка), не урон и не лечение. */
  plain?: boolean;
  /** Бросок урона от заклинания (для «Стеклянного щита» и подобных реакций). */
  isSpell?: boolean;
  instances: DamageInstance[];
  /** Все выпавшие кубики по порядку. */
  dice: { faces: number; results: number[] }[];
  modifiers: ModifierView[];
  target: { id: string; name: string } | null;
  notes: RollNote[];
  traits: TraitView[];
  /** Критическая специализация оружия (при критическом уроне ударом). */
  critSpec?: CritSpecInfo | null;
  /** Результаты чистых проверок сокрытия/помех (напр. для «Шквала силы» при Ошеломлении/Сокрытии). */
  flatChecks?: FlatCheckOutcome[];
}

export type RollResult = CheckResult | DamageResult;

export interface RollResponse {
  ok: boolean;
  /** Ведущий закрыл окно броска. */
  cancelled?: boolean;
  error?: string;
  result?: RollResult;
}

/** Как применить урон: целиком, половину, двойной; лечение; блок щитом. */
export interface ApplyDamageRequest {
  targetId: string;
  /** Сообщение с броском урона… */
  messageId?: string | null;
  /** Несколько сообщений с бросками урона, складываемых ДО сопротивлений/слабостей/блока щитом (часть 10.4). */
  messageIds?: string[];
  /** …или просто число (ручной урон без типа). */
  amount?: number | null;
  /** 1 — урон, 0.5 — половина, 2 — двойной, 3 — тройной. */
  multiplier?: number;
  /** Вылечить на эту сумму вместо урона. */
  heal?: boolean;
  /** Цель блокирует щитом (щит должен быть поднят). */
  shieldBlock?: boolean;
  /** Поправка к итогу до сопротивлений. */
  addend?: number;
  /** Урон от критического провала спасброска: «При смерти» растёт на 2 (у ударов это видно по броску). */
  critical?: boolean;
  /** Явный признак «Смерть» (мгновенная гибель при падении до 0 ОЗ). */
  deathTrait?: boolean;
  /** Ронять предметы из рук при потере сознания (включается в настройках Путеискателя игрока). */
  dropHeld?: boolean;
  /** Общее ОЗ Призывателя и Эйдолона (Secrets of Magic): сколько уже учтено на партнёре от этого же AoE-события. */
  sharedPoolPrior?: { actorId: string; actorName: string; applied: number } | null;
}

export interface AppliedDamage {
  targetId: string;
  targetName: string;
  messageId: string | null;
  /** Сколько очков здоровья снято (с минусом — вылечено), с учётом временных. */
  applied: number;
  hp: { before: number; after: number; tempBefore: number; tempAfter: number; max: number };
  /** Готовая фраза системы: «Гуль получает 14 урона». */
  text: string;
  /** Что сработало: иммунитеты, слабости, сопротивления, твёрдость. */
  adjustments: { category: string; type: string; adjustment: number }[];
  shield: { absorbed: number; damage: number; broken: boolean; destroyed: boolean } | null;
  /** Продолжительный урон, который цель начала получать. */
  persistent: string[];
  /** Что стало с «При смерти»: «При смерти 2», «Без сознания», «При смерти снято, Ранен 1». */
  dying: string | null;
  /** Точечные эффекты удара (яд, болезнь, споры и т. д.), сработавшие при реальном уроне > 0. */
  triggeredStrikeEffects?: import('./npc-save-outcomes.ts').TriggeredStrikeEffect[];
  /** Применённые автоматически пассивные критические способности без спасброска. */
  autoCriticalNotes?: string[];
  /** Посмертные способности существа (если оно упало с >0 до 0 ОЗ). */
  deathAbilities?: import('./npc-save-outcomes.ts').DeathAbilitySpec[];
  /** Статус регенерации существа после нанесения урона (Блок 6.2). */
  regenerationStatus?: {
    state: 'deactivated' | 'prevented-death' | 'died-deactivated';
    byLabel?: string;
    deactivatedByLabels?: string[];
  } | null;
  /** Как вернуть всё назад: прежние значения полей актёра и созданные состояния. */
  undo: { actorId: string; updates: Record<string, unknown>; shield: { itemId: string; hp: number } | null; createdItems: string[] };
}

// --- Жетоны -----------------------------------------------------------------------------------------

/**
 * Жетон актёра для системы: настоящий, если актёр стоит на открытой карте , иначе условный —
 * по нему система находит цель и подписывает сообщения.
 */
export const tokenOf = (actor: Any): Any => actorToken(actor);

/** «Жетон на холсте», как его ждёт система в параметре target: настоящий с карты или объект с полем document. */
const placeable = (actor: Any): Any => tokenOf(actor)?.object ?? { document: tokenOf(actor), actor, id: actor.id };

// --- Разбор результата ------------------------------------------------------------------------------

/** Вставки в тексте заметок («@UUID[…]{Ничком}», «@Check[…]») — в обычные слова (поддерживает вложенные скобки). */
export function unlink(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '@') {
      const m = /^@(\w+)\[/.exec(text.slice(i));
      if (m) {
        const tag = m[1]!;
        let j = i + m[0].length;
        let depth = 1;
        while (j < text.length && depth > 0) {
          if (text[j] === '[') depth++;
          else if (text[j] === ']') depth--;
          j++;
        }
        if (depth === 0) {
          const inner = text.slice(i + m[0].length, j - 1);
          if (text[j] === '{') {
            const closeBrace = text.indexOf('}', j + 1);
            if (closeBrace !== -1) {
              out += text.slice(j + 1, closeBrace);
              i = closeBrace + 1;
              continue;
            }
          }
          if (tag === 'UUID' || tag === 'Compendium') {
            const dot = inner.lastIndexOf('.');
            out += dot >= 0 ? inner.slice(dot + 1) : inner;
          } else {
            out += inner.split(/[|:]/)[0] ?? inner;
          }
          i = j;
          continue;
        }
      }
    }
    out += text[i]!;
    i++;
  }
  return out;
}

function notesOf(list: Any): RollNote[] {
  if (!Array.isArray(list)) return [];
  return list.map((note) => ({ title: note?.title ? unlink(plain(loc(note.title))) : null, text: unlink(plain(loc(note?.text ?? ''))) })).filter((note) => note.text);
}

function traitsOf(slugs: Any): TraitView[] {
  if (!Array.isArray(slugs)) return [];
  const config = G.CONFIG.PF2E;
  return slugs
    .map((entry) => (typeof entry === 'string' ? entry : (entry?.name ?? entry?.slug)))
    .filter((slug): slug is string => typeof slug === 'string' && slug !== '')
    .map((slug) => ({ slug, label: loc(config.actionTraits?.[slug] ?? config.weaponTraits?.[slug] ?? config.npcAttackTraits?.[slug] ?? config.spellTraits?.[slug] ?? config.featTraits?.[slug] ?? slug), description: null }));
}

function actorByUuid(uuid: Any): Any {
  if (typeof uuid !== 'string') return null;
  const match = /Actor\.([A-Za-z0-9]{16})/.exec(uuid);
  return match ? (G.game.actors.get(match[1]) ?? null) : null;
}

function targetOf(flag: Any, fallback: Any = null): { id: string; name: string } | null {
  const actor = actorByUuid(flag?.actor) ?? fallback;
  return actor ? { id: actor.id, name: actor.name } : null;
}

const asOutcome = (value: Any): Outcome | null => (OUTCOMES.includes(value) ? value : null);

function diceOf(roll: Any): { faces: number; results: number[]; active: number[] }[] {
  const out: { faces: number; results: number[]; active: number[] }[] = [];
  for (const die of roll?.dice ?? []) {
    const results: Any[] = die.results ?? [];
    out.push({ faces: num(die.faces), results: results.map((result) => num(result.result)), active: results.filter((result) => result.active && !result.discarded).map((result) => num(result.result)) });
  }
  return out;
}

function contextIsSecret(context: Any): boolean {
  if (!context) return false;
  if (context.secret === true) return true;
  const traits: unknown[] = Array.isArray(context.traits) ? context.traits : [];
  if (traits.some((t) => String(t).toLowerCase() === 'secret')) return true;
  const opts = context.options;
  if (opts instanceof Set) return opts.has('secret') || opts.has('trait:secret');
  if (Array.isArray(opts)) return opts.includes('secret') || opts.includes('trait:secret');
  return false;
}

export function checkResult(message: Any, roll: Any, actor: Any, strike: CheckResult['strike'] = null, target: Any = null): CheckResult {
  const flags = message?.flags?.pf2e ?? {};
  const context = flags.context ?? {};
  const d20 = diceOf(roll).find((die) => die.faces === 20);
  const outcome = asOutcome(context.outcome);
  const dc = context.dc && typeof context.dc.value === 'number' ? { value: context.dc.value, label: context.dc.label ? plain(loc(context.dc.label, { dc: context.dc.value })) : null } : null;
  const secret = contextIsSecret(context);
  return {
    kind: 'check',
    type: String(context.type ?? 'check'),
    messageId: message?.id ?? null,
    actorId: actor.id,
    actorName: actor.name,
    title: plain(loc(context.title ?? flags.modifierName ?? '')),
    total: num(roll.total),
    formula: String(roll.formula ?? ''),
    die: d20?.active[0] ?? null,
    dice: d20?.results ?? [],
    totalModifier: num(roll.options?.totalModifier),
    modifiers: modifierViews(flags.modifiers, actor),
    dc,
    target: targetOf(context.target, target),
    outcome,
    unadjustedOutcome: asOutcome(context.unadjustedOutcome),
    outcomeLabel: outcome ? OUTCOME_LABELS[outcome] : null,
    notes: notesOf(context.notes),
    traits: traitsOf(context.traits),
    strike,
    ...(secret ? { secret: true } : {}),
  };
}

type DamageComponent = 'precision' | 'splash';

function termComponent(term: Any, inherited: DamageComponent | null): DamageComponent | null {
  const flavors = typeof term?.flavor === 'string' ? term.flavor.split(',').map((s: string) => s.trim()) : [];
  if (flavors.includes('precision')) return 'precision';
  if (flavors.includes('splash')) return 'splash';
  return inherited;
}

function collectComponentDice(
  term: Any,
  inherited: DamageComponent | null,
  buckets: { base: { faces: number; results: number[] }[]; precision: { faces: number; results: number[] }[]; splash: { faces: number; results: number[] }[] },
): void {
  if (!term) return;
  const comp = termComponent(term, inherited);
  if (typeof term.faces === 'number' && Array.isArray(term.results)) {
    buckets[comp ?? 'base'].push({ faces: num(term.faces), results: term.results.map((r: Any) => num(r.result)) });
    return;
  }
  if (term.term) collectComponentDice(term.term, comp, buckets);
  if (Array.isArray(term.operands)) for (const op of term.operands) collectComponentDice(op, comp, buckets);
  if (Array.isArray(term.terms)) for (const sub of term.terms) collectComponentDice(sub, comp, buckets);
}

function collectComponentExprs(
  term: Any,
  comp: DamageComponent,
  out: string[],
): void {
  if (!term) return;
  const selfFlavors = typeof term?.flavor === 'string' ? term.flavor.split(',').map((s: string) => s.trim()) : [];
  if (selfFlavors.includes(comp)) {
    const expr = String(term.expression ?? term.formula ?? '').trim();
    if (expr) out.push(expr);
    return;
  }
  if (term.term) collectComponentExprs(term.term, comp, out);
  if (Array.isArray(term.operands)) for (const op of term.operands) collectComponentExprs(op, comp, out);
  if (Array.isArray(term.terms)) for (const sub of term.terms) collectComponentExprs(sub, comp, out);
}

function splitDamageInstance(instance: Any, flavors: Record<string, Any>, types: Record<string, Any>): DamageInstance[] {
  const rawFormula = String(instance.head?.expression ?? instance.formula ?? '').trim();
  const mult = instance.persistent ? /^\(?\s*(\d+)\s*\*\s*(\d+)\s*\)?$/.exec(rawFormula) : null;
  const mainFormula = mult ? String(Number(mult[1]) * Number(mult[2])) : rawFormula;
  const mainType = String(instance.type ?? 'untyped');
  const mainLabel = loc(flavors[mainType] ?? types[mainType] ?? mainType ?? '');
  const materials = [...(instance.materials ?? [])].map(String);
  const persistent = Boolean(instance.persistent);

  const buckets = {
    base: [] as { faces: number; results: number[] }[],
    precision: [] as { faces: number; results: number[] }[],
    splash: [] as { faces: number; results: number[] }[],
  };
  if (instance.head) collectComponentDice(instance.head, null, buckets);
  else buckets.base = diceOf(instance).map((d) => ({ faces: d.faces, results: d.results }));

  let precTotal = 0;
  let splashTotal = 0;
  if (!persistent && typeof instance.componentTotal === 'function') {
    try {
      precTotal = Math.max(0, num(instance.componentTotal('precision')));
      splashTotal = Math.max(0, num(instance.componentTotal('splash')));
    } catch {
      precTotal = 0;
      splashTotal = 0;
    }
  }
  const hasPrecision = !persistent && (precTotal > 0 || buckets.precision.length > 0);
  const hasSplash = !persistent && (splashTotal > 0 || buckets.splash.length > 0);
  if (!hasPrecision && !hasSplash) {
    return [{ type: mainType, label: mainLabel, total: num(instance.total), formula: mainFormula, persistent, materials, dice: buckets.base }];
  }

  const out: DamageInstance[] = [];
  const baseTotal = Math.max(0, num(instance.total) - (hasPrecision ? precTotal : 0) - (hasSplash ? splashTotal : 0));
  if (baseTotal > 0 || buckets.base.length > 0 || (!hasPrecision && !hasSplash)) {
    out.push({ type: mainType, label: mainLabel, total: baseTotal, formula: mainFormula, persistent, materials, component: null, dice: buckets.base });
  }
  if (hasPrecision) {
    const exprs: string[] = [];
    collectComponentExprs(instance.head, 'precision', exprs);
    const precFormula = exprs.join(' + ') || buckets.precision.map((d) => `${d.results.length}d${d.faces}`).join(' + ') || String(precTotal);
    out.push({
      type: 'precision',
      label: loc(flavors.precision ?? types.precision ?? 'точный'),
      total: precTotal,
      formula: precFormula,
      persistent: false,
      materials,
      component: 'precision',
      dice: buckets.precision,
    });
  }
  if (hasSplash) {
    const exprs: string[] = [];
    collectComponentExprs(instance.head, 'splash', exprs);
    const splashFormula = exprs.join(' + ') || buckets.splash.map((d) => `${d.results.length}d${d.faces}`).join(' + ') || String(splashTotal);
    out.push({
      type: 'splash',
      label: loc(flavors.splash ?? types.splash ?? 'брызги'),
      total: splashTotal,
      formula: splashFormula,
      persistent: false,
      materials,
      component: 'splash',
      dice: buckets.splash,
    });
  }
  return out;
}

export function damageResult(message: Any, roll: Any, actor: Any, title: string, target: Any = null): DamageResult {
  const flags = message?.flags?.pf2e ?? {};
  const context = flags.context ?? {};
  const flavors = G.CONFIG.PF2E.damageRollFlavors ?? {};
  const types = G.CONFIG.PF2E.damageTypes ?? {};
  const instances: DamageInstance[] = (roll.instances ?? []).flatMap((instance: Any) => splitDamageInstance(instance, flavors, types));
  const kinds: Set<string> = roll.kinds instanceof Set ? roll.kinds : new Set();
  const isSpellDmg =
    String(message?.item?.type ?? '') === 'spell' ||
    String(context.sourceType ?? '') === 'spell' ||
    String(context.type ?? '') === 'spell-damage' ||
    (Array.isArray(context.options) && (context.options.includes('item:type:spell') || context.options.includes('origin:item:type:spell')));
  return {
    kind: 'damage',
    messageId: message?.id ?? null,
    actorId: actor?.id ?? '',
    actorName: actor?.name ?? '',
    title,
    total: num(roll.total),
    formula: String(roll.formula ?? ''),
    critical: context.outcome === 'criticalSuccess' || roll.options?.degreeOfSuccess === 3,
    healing: kinds.has('healing') && !kinds.has('damage'),
    ...(isSpellDmg ? { isSpell: true } : {}),
    instances,
    dice: diceOf(roll).map((die) => ({ faces: die.faces, results: die.results })),
    modifiers: [
      ...modifierViews(flags.modifiers, actor),
      ...(Array.isArray(flags.dice) ? flags.dice : []).map((dice: Any) => ({ slug: String(dice.slug ?? ''), label: `${loc(String(dice.label ?? dice.slug ?? ''))} +${dice.diceNumber ?? ''}${dice.dieSize ?? ''}`, value: 0, type: 'dice', enabled: dice.enabled !== false && !dice.ignored, itemId: null })),
    ],
    target: targetOf(flags.target ?? context.target, target),
    notes: notesOf(context.notes),
    traits: traitsOf(context.traits),
  };
}

// --- Окно броска ------------------------------------------------------------------------------------

/** Сведения для окна броска из «окна модификаторов» системы. */
export function checkPreview(app: Any, actor: Any): RollPreview {
  const check = app.check;
  const context = app.context ?? {};
  const targetActor = context.target?.actor ?? null;
  const twice = context.rollTwice === 'keep-higher' || context.rollTwice === 'keep-lower' ? context.rollTwice : false;
  const secret = contextIsSecret(context);
  return {
    kind: 'check',
    actorId: actor?.id ?? '',
    title: plain(loc(context.title ?? app.title ?? check?.slug ?? '')),
    // Все строки, даже те, что сейчас не действуют («против страха», штраф доспеха): Ведущий включает галочкой.
    modifiers: modifierViews(check?.modifiers, actor, true),
    total: num(check?.totalModifier),
    formula: null,
    dc: typeof context.dc?.value === 'number' ? context.dc.value : null,
    dcLabel: context.dc?.label ? plain(loc(context.dc.label, { dc: context.dc.value })) : null,
    target: targetActor ? { id: targetActor.id, name: targetActor.name } : null,
    rollTwice: twice,
    dice: [{ number: twice ? 2 : 1, faces: 20, label: null }],
    ...(secret ? { secret: true } : {}),
  };
}

/** Применяет ответ Ведущего к проверке системы: отключённые строки, свои добавки, удача и неудача, сложность. */
export function applyCheckInput(app: Any, input: RollInput): void {
  const check = app.check;
  const context = app.context ?? {};
  const disabled = new Set(input.disabled ?? []);
  const enabled = new Set(input.enabled ?? []);
  const Predicate = G.game.pf2e.Predicate;
  for (const modifier of check.modifiers ?? []) {
    // Пересчёт итога заново проверяет условия строк: выбор Ведущего закрепляем условием «всегда» или «никогда»,
    // иначе включённое вручную «против страха» снова выключилось бы (и наоборот).
    if (disabled.has(modifier.slug)) {
      modifier.predicate = new Predicate(['lodge:never']);
      modifier.ignored = true;
      modifier.enabled = false;
    } else if (enabled.has(modifier.slug)) {
      modifier.predicate = new Predicate([]);
      modifier.ignored = false;
      modifier.enabled = true;
    }
  }
  check.calculateTotal(context.options);
  const Modifier = G.game.pf2e.Modifier;
  for (const extra of input.extra ?? []) {
    const value = Math.trunc(Number(extra.value));
    if (!value) continue;
    check.push(new Modifier({ label: extra.label.trim() || 'Своя поправка', modifier: value, type: extra.type ?? 'untyped' }));
  }
  if (input.rollTwice !== undefined) context.rollTwice = input.rollTwice;
  if (typeof input.dc === 'number' && Number.isFinite(input.dc)) context.dc = { ...(context.dc ?? {}), value: Math.trunc(input.dc) };
  physicalDice.length = 0;
  physicalDice.push(...(input.dice ?? []));
}

const DIE_FACES: Record<string, number> = { d4: 4, d6: 6, d8: 8, d10: 10, d12: 12, d20: 20 };
const DAMAGE_FACES = [4, 6, 8, 10, 12];

/**
 * Основа урона с заменами кости — как applyDamageDiceOverrides в системе (её функция не видна снаружи).
 * Без этого окно показывало бы старую кость: у «добивающего» d10 при крите — поле «1d6», хотя система
 * бросает d10. Повышение и понижение кости (upgrade / downgrade) — тоже здесь.
 */
function baseWithOverrides(base: Any[], dice: Any[], critical: boolean, maxIncreases: number): Any[] {
  const entries: Any[] = base.map((entry) => G.foundry.utils.deepClone(entry));
  const overrides = dice.filter((entry) => !entry.ignored && entry.enabled !== false && entry.override);
  if (!overrides.length) return entries;
  const step = (faces: number, direction: number): number => DAMAGE_FACES[DAMAGE_FACES.indexOf(faces) + direction] ?? faces;
  for (const entry of entries) {
    const die = Array.isArray(entry.terms) ? entry.terms.find((term: Any) => term?.dice) : null;
    if (Array.isArray(entry.terms) && !die) continue;
    const applicable = overrides.filter((override) => (override.critical === null || override.critical === undefined || (critical && override.critical) || (!critical && !override.critical)) && (!override.damageType || override.damageType === entry.damageType));
    const delta = Math.min(maxIncreases, applicable.filter((override) => override.override?.upgrade).length) - Math.min(maxIncreases, applicable.filter((override) => override.override?.downgrade).length);
    for (let index = 0; index < Math.abs(delta); index++) {
      const direction = delta > 0 ? 1 : -1;
      if (die) die.dice.faces = step(num(die.dice.faces), direction);
      else if (entry.dieSize) entry.dieSize = `d${step(DIE_FACES[String(entry.dieSize)] ?? 0, direction)}`;
    }
    for (const override of applicable) {
      entry.damageType = override.override.damageType ?? entry.damageType;
      if (die) {
        die.dice.number = override.override.diceNumber ?? die.dice.number;
        const faces = Number(/\d{1,2}/.exec(String(override.override.dieSize ?? ''))?.[0]);
        if (DAMAGE_FACES.includes(faces)) die.dice.faces = faces;
      } else {
        entry.dieSize = override.override.dieSize ?? entry.dieSize;
        entry.diceNumber = override.override.diceNumber ?? entry.diceNumber;
      }
    }
  }
  return entries;
}

export function damagePreview(app: Any, actor: Any): RollPreview {
  const data = app.formulaData ?? {};
  const context = app.context ?? {};
  const flavors = G.CONFIG.PF2E.damageRollFlavors ?? {};
  const typeLabel = (type: Any): string => (type ? loc(flavors[type] ?? G.CONFIG.PF2E.damageTypes?.[type] ?? type) : '');
  const base: RollPreview['modifiers'] = [];
  const critical = app.degree === 3;
  const parts = baseWithOverrides(data.base ?? [], data.dice ?? [], critical, num(data.maxIncreases, Infinity));
  const baseType = parts[0]?.damageType ?? null;

  // Группируем кости в том же порядке, в каком PF2e createDamageFormula собирает формулу (typeMap → non-persistent/persistent → non-crit/crit → category),
  // чтобы ручной ввод физических кубиков (напр. Финишер + Проводящее оружие) всегда ложился строго в свои слагаемые.
  type OrderedDie = {
    number: number;
    faces: number;
    label: string | null;
    slug?: string;
    enabled?: boolean;
    category: string | null;
    critical: boolean | null;
  };
  const typeMap = new Map<string, OrderedDie[]>();
  const pushDie = (damageType: string, entry: OrderedDie): void => {
    const list = typeMap.get(damageType) ?? [];
    list.push(entry);
    typeMap.set(damageType, list);
  };

  for (const part of parts) {
    const partType = String(part.damageType ?? 'untyped');
    if (!typeMap.has(partType)) typeMap.set(partType, []);
    const partCat = part.category ? String(part.category) : null;
    // Урон заклинаний описан частями: [{ modifier, dice: { number, faces } }].
    if (Array.isArray(part.terms)) {
      const label = typeLabel(part.damageType);
      const texts: string[] = [];
      let modifier = 0;
      for (const term of part.terms) {
        const count = num(term?.dice?.number);
        const faces = num(term?.dice?.faces);
        if (count > 0 && faces > 0) {
          pushDie(partType, { number: count, faces, label, category: partCat, critical: null });
          texts.push(`${count}d${faces}`);
        }
        modifier += num(term?.modifier);
      }
      if (modifier) texts.push(String(modifier));
      base.push({ slug: 'base', label: `Основа: ${texts.join('+') || '0'} ${label}`.trim(), value: modifier, type: 'base', enabled: true, itemId: null, dice: texts.find((text) => text.includes('d')) ?? null, damageType: part.damageType ?? null });
      continue;
    }
    const count = num(part.diceNumber);
    const faces = DIE_FACES[String(part.dieSize)] ?? 0;
    if (count > 0 && faces) {
      pushDie(partType, { number: count, faces, label: typeLabel(part.damageType), category: partCat, critical: null });
    }
    const text = [count > 0 && faces ? `${count}${part.dieSize}` : null, num(part.modifier) ? String(part.modifier) : null].filter(Boolean).join('+') || '0';
    base.push({ slug: 'base', label: `Основа: ${text} ${typeLabel(part.damageType)}`.trim(), value: num(part.modifier), type: 'base', enabled: true, itemId: null, dice: count > 0 && faces ? `${count}${part.dieSize}` : null, damageType: part.damageType ?? null });
  }
  // Как в окне самой системы: добавки «только при крите» (смертоносное, «критическая» поправка)
  // в окне обычного урона не показываются — система их и не посчитает .
  const visible = (entry: Any): boolean => critical || entry?.critical !== true;
  const modifierRows = modifierViews(data.modifiers, actor)
    .map((modifier, index) => ({ ...modifier, damageType: data.modifiers[index]?.damageType ?? null, shown: visible(data.modifiers[index]) }))
    .filter((modifier) => modifier.shown)
    .map(({ shown: _shown, ...modifier }) => modifier);
  const diceRows: RollPreview['modifiers'] = (data.dice ?? []).filter(visible).map((entry: Any) => {
    const matchingBase = parts.find((p: Any) => p.damageType === entry.damageType) ?? parts[0];
    const baseFaces = (matchingBase ? (DIE_FACES[String(matchingBase.dieSize)] ?? num(matchingBase.terms?.[0]?.dice?.faces)) : 0) || 0;
    const faces = (DIE_FACES[String(entry.dieSize)] ?? 0) || baseFaces;
    const on = entry.enabled !== false && !entry.ignored;
    const slug = String(entry.slug ?? '');
    const effType = String(entry.damageType ?? matchingBase?.damageType ?? baseType ?? 'untyped');
    const catSuffix = entry.category === 'precision' ? ' (точн.)' : entry.category === 'splash' ? ' (брызги)' : '';
    const dieLabel = `${typeLabel(entry.damageType ?? matchingBase?.damageType ?? baseType)}${catSuffix}`.trim() || null;
    if (num(entry.diceNumber) > 0 && faces) {
      pushDie(effType, {
        number: num(entry.diceNumber),
        faces,
        label: dieLabel,
        slug,
        enabled: on,
        category: entry.category ? String(entry.category) : null,
        critical: entry.critical === true ? true : entry.critical === false ? false : null,
      });
    }
    return { slug, label: loc(String(entry.label ?? entry.slug ?? '')), value: 0, type: 'dice', enabled: on, itemId: null, dice: entry.diceNumber && entry.dieSize ? `${entry.diceNumber}${entry.dieSize}` : entry.override ? 'замена кубика' : null, damageType: entry.damageType ?? null };
  });

  const dice: RollPreview['dice'] = [];
  const emitByCategory = (items: OrderedDie[]): void => {
    const byCat = new Map<string, OrderedDie[]>();
    for (const item of items) {
      const k = item.category ?? '';
      const arr = byCat.get(k) ?? [];
      arr.push(item);
      byCat.set(k, arr);
    }
    for (const arr of byCat.values()) {
      for (const item of arr) {
        dice.push({
          number: item.number,
          faces: item.faces,
          label: item.label,
          ...(item.slug !== undefined ? { slug: item.slug } : {}),
          ...(item.enabled !== undefined ? { enabled: item.enabled } : {}),
        });
      }
    }
  };
  for (const persistentPass of [false, true]) {
    for (const list of typeMap.values()) {
      const partials = list.filter((item) => (item.category === 'persistent') === persistentPass);
      if (!partials.length) continue;
      const nonCrit = partials.filter((item) => (critical ? item.critical === null : item.critical !== true));
      emitByCategory(nonCrit);
      if (critical) {
        const critOnly = partials.filter((item) => item.critical === true || item.critical === false);
        emitByCategory(critOnly);
      }
    }
  }

  const targetActor = context.target?.actor ?? null;
  return {
    kind: 'damage',
    actorId: actor?.id ?? '',
    title: plain(app.title ?? ''),
    modifiers: [...base, ...modifierRows, ...diceRows],
    total: null,
    formula: null,
    dc: null,
    dcLabel: null,
    target: targetActor ? { id: targetActor.id, name: targetActor.name } : null,
    rollTwice: false,
    dice,
  };
}

function recalculateDamageModifierStacking(modifiers: Any[]): void {
  const groups = new Map<string, Any[]>();
  for (const modifier of modifiers) {
    const key = `${modifier.damageType ?? ''}|${modifier.damageCategory ?? modifier.category ?? ''}`;
    const list = groups.get(key) ?? [];
    list.push(modifier);
    groups.set(key, list);
  }
  for (const group of groups.values()) {
    const bestBonus = new Map<string, Any>();
    const bestPenalty = new Map<string, Any>();
    for (const modifier of group) {
      if (modifier.ignored) {
        modifier.enabled = false;
        continue;
      }
      const val = Number(modifier.value ?? modifier.modifier ?? 0);
      const type = String(modifier.type ?? 'untyped');
      if (type === 'untyped') {
        modifier.enabled = true;
        continue;
      }
      const map = val < 0 ? bestPenalty : bestBonus;
      const cur = map.get(type);
      const curVal = cur ? Number(cur.value ?? cur.modifier ?? 0) : 0;
      if (!cur || (val < 0 ? val < curVal : val > curVal)) {
        if (cur) cur.enabled = false;
        map.set(type, modifier);
        modifier.enabled = true;
      } else {
        modifier.enabled = false;
      }
    }
  }
}

export function applyDamageInput(app: Any, input: RollInput): void {
  const data = app.formulaData ?? {};
  const disabled = new Set(input.disabled ?? []);
  const enabled = new Set(input.enabled ?? []);
  for (const modifier of data.modifiers ?? []) {
    if (disabled.has(modifier.slug)) {
      modifier.ignored = true;
      modifier.enabled = false;
    } else if (enabled.has(modifier.slug)) {
      modifier.ignored = false;
      modifier.enabled = true;
    }
  }
  for (const dice of data.dice ?? []) {
    if (disabled.has(dice.slug)) {
      dice.ignored = true;
      dice.enabled = false;
    } else if (enabled.has(dice.slug)) {
      dice.ignored = false;
      dice.enabled = true;
    }
  }
  const Modifier = G.game.pf2e.Modifier;
  for (const extra of input.extra ?? []) {
    const value = Math.trunc(Number(extra.value));
    if (!value) continue;
    data.modifiers.push(new Modifier({ label: extra.label.trim() || 'Своя поправка', modifier: value, type: extra.type ?? 'untyped', damageType: extra.damageType ?? null }));
  }
  recalculateDamageModifierStacking(data.modifiers ?? []);
  physicalDice.length = 0;
  physicalDice.push(...(input.dice ?? []));
}

// --- Сами броски ------------------------------------------------------------------------------------

function findStrike(actor: Any, slug: string, itemId?: string | null): Any {
  const strikes: Any[] = actor.system?.actions ?? [];
  if(slug.endsWith('--thrown')){
    const alt=strikes.flatMap(s=>s.altUsages??[]).find(s=>s.item?.isThrown && !s.item?.isMelee && s.slug+'--thrown'===slug && (!itemId || s.item?.id===itemId));
    if(!alt)throw new Error('Нет такого метательного удара');
    return alt;
  }
  const found = strikes.find((strike) => strike.slug === slug && (!itemId || strike.item?.id === itemId)) ?? strikes.find((strike) => itemId && strike.item?.id === itemId);
  if (!found) throw new Error('У актёра нет такого удара');
  return found;
}

function getActor(id: string | null | undefined): Any {
  return id ? (G.game.actors.get(id) ?? null) : null;
}

/** Чем бросают: оружие или атака существа (удар и его урон), заклинание; для проверок — ничего. */
export function rollItem(actor: Any, request: RollRequest): Any {
  try {
    if (request.kind === 'strike' || request.kind === 'damage') return findStrike(actor, request.strike, request.itemId).item ?? null;
    if (request.kind === 'spell-attack' || request.kind === 'spell-damage') {
      if (request.itemCast) return resolveSpellForRequest(actor, request);
      return actor.items.get(request.spellId) ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

/** Разрешает заклинание для броска — обычное из книги актёра или эфемерное с предмета (свиток, палочка, посох, сердце, активация). */
export function resolveSpellForRequest(
  actor: Any,
  request: { spellId?: string | null; rank?: number | null; itemCast?: ItemCastContext | null },
): Any | null {
  const ic = request.itemCast;
  if (ic && ic.spellUuid) {
    const item = actor.items?.get?.(ic.itemId) ?? null;
    const doc = G.fromUuidSync?.(ic.spellUuid);
    if (!doc || doc.type !== 'spell') return null;
    const blockHtml = String(item?.system?.description?.value ?? '');
    const stats = resolveItemSpellStats(actor, item, blockHtml, doc, ic.kind);
    if (typeof ic.dcOverride === 'number' && ic.dcOverride > 0) {
      stats.dc = ic.dcOverride;
      stats.fromItem = true;
    }
    if (typeof ic.attackOverride === 'number') {
      stats.attack = ic.attackOverride;
      stats.fromItem = true;
    }
    const castRank = typeof request.rank === 'number' && request.rank >= 0 ? request.rank : ic.rank;
    return createEphemeralItemSpell(actor, doc.uuid ?? ic.spellUuid, castRank, stats, item ? String(item.name) : String(doc.name));
  }
  return request.spellId ? (actor.items?.get?.(request.spellId) ?? null) : null;
}

const HUNT_PREY_UUID = 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ';

/** Находит эффект «Выслеживать добычу» актёра, если он активен. */
export function findHuntPreyEffect(actor: Any): Any {
  return (actor?.itemTypes?.effect ?? []).find(
    (entry: Any) =>
      entry.slug === 'effect-hunt-prey' ||
      entry.sourceId === HUNT_PREY_UUID ||
      entry._stats?.compendiumSource === HUNT_PREY_UUID,
  ) ?? null;
}

/** Список id целей, отмеченных как «Добыча» актёра. */
export function huntedPreyTargetIds(actor: Any): string[] {
  const effect = findHuntPreyEffect(actor);
  if (!effect) return [];
  const ids = effect.flags?.lodge?.huntedPreyTargetIds;
  return Array.isArray(ids) ? ids.filter((id: Any) => typeof id === 'string' && id.length > 0) : [];
}

/** Проверяет, отмечена ли цель как «Добыча» рейнджера (при прицельной отметке — по списку targetId). */
export function isHuntedPreyTarget(actor: Any, target: Any): boolean {
  if (!actor || !target) return false;
  const effect = findHuntPreyEffect(actor);
  if (!effect) return false;
  const ids = effect.flags?.lodge?.huntedPreyTargetIds;
  if (!Array.isArray(ids) || !ids.length) return true;
  return ids.includes(target.id);
}

/** Есть ли у актёра охотничья особенность «Меткость» (Hunter's Edge: Precision). */
export function actorHasPrecisionEdge(actor: Any): boolean {
  if (!actor) return false;
  if (actor.rollOptions?.all?.['feature:precision']) return true;
  if ((actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'precision')) return true;
  for (const domain of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
    for (const toggle of Object.values(domain) as Any[]) {
      if (toggle?.option === 'precision-hunters-edge') return true;
    }
  }
  return false;
}

/** Текущий ключ раунда активного боя (`combatId:round`) или null, если бой не идёт. */
export function activePrecisionRoundKey(): string | null {
  const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
  if (!combat || !combat.started) return null;
  return `${combat.id}:${Number(combat.round) || 0}`;
}

export function precisionMaxHits(actor: Any): number {
  const hasMasterful = (actor?.itemTypes?.feat ?? []).some(
    (f: Any) => f.slug === 'masterful-hunter' || f.slug === 'masterful-hunter-precision',
  );
  if (!hasMasterful) return 1;
  return Number(actor?.level ?? 0) >= 19 ? 3 : 2;
}

export function precisionUsedHits(actor: Any): number {
  const key = activePrecisionRoundKey();
  if (!key) return 0;
  return actor?.flags?.lodge?.precisionHits?.key === key ? Number(actor.flags.lodge.precisionHits.count ?? 0) : 0;
}

const PRECISION_SUBOPTIONS = [
  'precision-hunters-edge:first-hit',
  'precision-hunters-edge:second-hit',
  'precision-hunters-edge:third-hit',
];

function precisionOptionsForStrike(actor: Any, target: Any): string[] {
  const out: string[] = [];
  const prey = isHuntedPreyTarget(actor, target);
  if (prey) out.push('target:mark:hunted-prey', 'targer:mark:hunted-prey');
  const manual = actor?.flags?.lodge?.manualPrecision;
  if (manual === 'on') {
    if (!prey) out.push('target:mark:hunted-prey', 'targer:mark:hunted-prey');
    out.push('precision-hunters-edge', 'precision-hunters-edge:first-hit');
  } else if (prey && actorHasPrecisionEdge(actor)) {
    const used = precisionUsedHits(actor);
    if (used < precisionMaxHits(actor)) {
      const sub = PRECISION_SUBOPTIONS[Math.min(used, PRECISION_SUBOPTIONS.length - 1)]!;
      out.push('precision-hunters-edge', sub);
    }
  }
  return out;
}

/**
 * Запускает бросок в системе. Возвращает бросок (или null, если бросок не состоялся) и сведения для разбора.
 * cover — малое укрытие цели от существ на пути : на время атаки у копии цели +1 к КБ.
 */
export async function performRoll(actor: Any, request: RollRequest, options: { cover?: { blockers: string[] } | null; stealthOffGuard?: boolean; targetedOffGuardLabel?: string | null } = {}): Promise<{ roll: Any; strike: CheckResult['strike']; title: string; target: Any }> {
  const target = getActor(request.targetId);
  const attack = request.kind === 'strike' || request.kind === 'spell-attack' || (request.kind === 'damage' && Boolean(options.targetedOffGuardLabel));
  return withTarget(target, () =>
    withCover(attack && request.kind !== 'damage' ? target : null, attack && request.kind !== 'damage' ? (options.cover ?? null) : null, () =>
      withStealthOffGuard(attack ? target : null, Boolean(attack && (options.stealthOffGuard || options.targetedOffGuardLabel)), () => performInner(actor, request, target), options.targetedOffGuardLabel),
    ),
  );
}

async function performInner(actor: Any, request: RollRequest, target: Any): Promise<{ roll: Any; strike: CheckResult['strike']; title: string; target: Any }> {
  switch (request.kind) {
    case 'check': {
      const statistic =
        actor.getStatistic(request.statistic) ??
        (request.statistic === 'impulse' ? (actor.getStatistic?.('kineticist') ?? actor.classDC ?? null) : null);
      if (!statistic) throw new Error(`У актёра нет характеристики «${request.statistic}»`);
      const origin = getActor(request.originId);
      const againstSlug = request.against === 'ac' ? 'ac' : request.against;
      const dc = typeof request.dc === 'number' ? { value: Math.trunc(request.dc) } : againstSlug && target ? { slug: againstSlug } : undefined;
      const checkOptions: string[] = [...(request.extraRollOptions ?? [])];
      if (isHuntedPreyTarget(actor, target)) checkOptions.push('target:mark:hunted-prey');
      if (origin && activeExploitTargetId(actor) === origin.id) checkOptions.push('origin:mark:exploit-vulnerability');
      const parameters: Any = {
        dc,
        title: request.title ?? undefined,
        traits: request.traits ?? undefined,
        attackNumber: request.attackNumber ?? undefined,
        ...(checkOptions.length ? { extraRollOptions: checkOptions } : {}),
      };
      if (request.bonus && request.bonus.value && G.game.pf2e?.Modifier) {
        parameters.modifiers = [new G.game.pf2e.Modifier({ label: request.bonus.label, modifier: request.bonus.value, type: request.bonus.type ?? 'circumstance' })];
      }
      // Системе можно назвать либо цель, либо источник: источник — для спасброска против чужого эффекта.
      if (origin) parameters.origin = origin;
      else if (target) parameters.target = target;
      const roll = await statistic.check.roll(parameters);
      return { roll, strike: null, title: request.title ?? '', target };
    }
    case 'strike': {
      const strike = findStrike(actor, request.strike, request.itemId);
      const weaponItem = strike.item;
      if (
        strike.ready === false &&
        weaponItem?.system?.equipped?.carryType === 'held' &&
        Number(weaponItem?.system?.equipped?.handsHeld ?? 0) === 1 &&
        Number(weaponItem?.system?.usage?.hands ?? (weaponItem?.system?.usage?.value === 'held-in-two-hands' ? 2 : 0)) >= 2
      ) {
        throw new Error('Двуручное оружие в одной руке — для удара возьмите его в две руки');
      }
      const variant = strike.variants?.[request.variant ?? 0];
      if (!variant) throw new Error('У этого удара нет такого варианта');
      const extraRollOptions: string[] = [];
      if (target && activeExploitTargetId(actor) === target.id) extraRollOptions.push('target:mark:exploit-vulnerability');
      if (target && activeExploitTargetId(target) === actor.id) extraRollOptions.push('origin:mark:exploit-vulnerability');
      if (isHuntedPreyTarget(target, actor)) extraRollOptions.push('origin:mark:hunted-prey');
      if (request.finisher) {
        extraRollOptions.push('finisher', 'self:effect:panache');
        if (request.finisherSuboption) extraRollOptions.push(`finisher:${request.finisherSuboption}`);
      }
      if (request.huntersAim) extraRollOptions.push('hunters-aim');
      if (request.spellstrike) extraRollOptions.push('spellstrike', 'item:trait:arcane');
      if (request.consumedToggleOptions?.length) extraRollOptions.push(...request.consumedToggleOptions);
      extraRollOptions.push(...precisionOptionsForStrike(actor, target));
      const roll = await variant.roll({
        target: target ? placeable(target) : undefined,
        consumeAmmo: false,
        ...(extraRollOptions.length ? { options: extraRollOptions } : {}),
      });
      return { roll, strike: { slug: String(strike.slug), itemId: strike.item?.id ?? null }, title: '', target };
    }
    case 'damage': {
      const strike = findStrike(actor, request.strike, request.itemId);
      const method = request.critical ? strike.critical : strike.damage;
      if (typeof method !== 'function') throw new Error('У этого удара нет броска урона');
      const extraRollOptions: string[] = request.critical ? ['lodge:critical-weapon-damage'] : [];
      if (target && activeExploitTargetId(actor) === target.id) extraRollOptions.push('target:mark:exploit-vulnerability');
      if (target && activeExploitTargetId(target) === actor.id) extraRollOptions.push('origin:mark:exploit-vulnerability');
      if (isHuntedPreyTarget(target, actor)) extraRollOptions.push('origin:mark:hunted-prey');
      if (request.finisher) {
        extraRollOptions.push('finisher', 'self:effect:panache');
        if (request.finisherSuboption) extraRollOptions.push(`finisher:${request.finisherSuboption}`);
      }
      if (request.consumedToggleOptions?.length) extraRollOptions.push(...request.consumedToggleOptions);
      extraRollOptions.push(...precisionOptionsForStrike(actor, target));
      const roll = await method.call(strike, {
        target: target ? placeable(target) : undefined,
        ...(extraRollOptions.length ? { options: extraRollOptions } : {}),
      });
      return { roll: typeof roll === 'string' ? null : roll, strike: null, title: `${request.critical ? 'Критический урон' : 'Урон'}: ${strike.label ?? strike.item?.name ?? ''}`, target };
    }
    case 'spell-attack': {
      const spell = resolveSpellForRequest(actor, request);
      if (!spell?.isOfType?.('spell')) throw new Error('У актёра нет такого заклинания');
      const castRank = typeof request.rank === 'number' && request.rank > spell.rank ? request.rank : spell.rank;
      const variant =
        request.overlayId || castRank > spell.rank
          ? (spell.loadVariant?.({ castRank, ...(request.overlayId ? { overlayIds: [request.overlayId] } : {}) }) ?? spell)
          : spell;
      const extraRollOptions: string[] = [];
      if (isHuntedPreyTarget(actor, target)) extraRollOptions.push('target:mark:hunted-prey');
      if (isHuntedPreyTarget(target, actor)) extraRollOptions.push('origin:mark:hunted-prey');
      if (target && activeExploitTargetId(target) === actor.id) extraRollOptions.push('origin:mark:exploit-vulnerability');
      if (request.consumedToggleOptions?.length) extraRollOptions.push(...request.consumedToggleOptions);
      let roll: Any = null;
      if (request.itemCast) {
        const item = actor.items?.get?.(request.itemCast.itemId) ?? null;
        const stats = resolveItemSpellStats(actor, item, String(item?.system?.description?.value ?? ''), spell, request.itemCast.kind);
        const atkMod = typeof request.itemCast.attackOverride === 'number' ? request.itemCast.attackOverride : stats.attack;
        const dcVal = typeof request.itemCast.dcOverride === 'number' ? request.itemCast.dcOverride : stats.dc;
        const useDirect = stats.useFixedStats || stats.fromItem || !stats.entry;
        if (!useDirect && typeof variant.rollAttack === 'function') {
          try {
            roll = await variant.rollAttack(
              undefined,
              request.attackNumber ?? 1,
              target ? { target, ...(extraRollOptions.length ? { options: extraRollOptions } : {}) } : extraRollOptions.length ? { options: extraRollOptions } : {},
            );
          } catch {
            roll = null;
          }
        }
        if (!roll) {
          const stat = buildFixedSpellStatistic(actor, item ? String(item.name) : String(spell.name), dcVal, atkMod);
          const spellTraits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
          roll = await stat.check.roll({
            title: `Атака заклинанием: ${spell.name}`,
            traits: spellTraits.includes('attack') ? spellTraits : [...spellTraits, 'attack'],
            attackNumber: request.attackNumber ?? 1,
            dc: target ? { slug: 'ac' } : undefined,
            target: target ?? undefined,
            ...(extraRollOptions.length ? { extraRollOptions } : {}),
          });
        }
      } else {
        roll = await variant.rollAttack(
          undefined,
          request.attackNumber ?? 1,
          target ? { target, ...(extraRollOptions.length ? { options: extraRollOptions } : {}) } : extraRollOptions.length ? { options: extraRollOptions } : {},
        );
      }
      return { roll, strike: null, title: `Атака заклинанием: ${spell.name}`, target };
    }
    case 'spell-damage': {
      const spell = resolveSpellForRequest(actor, request);
      if (!spell?.isOfType?.('spell')) throw new Error('У актёра нет такого заклинания');
      const castRank = typeof request.rank === 'number' && request.rank > spell.rank ? request.rank : spell.rank;
      const variant =
        request.overlayId || castRank > spell.rank
          ? (spell.loadVariant?.({ castRank, ...(request.overlayId ? { overlayIds: [request.overlayId] } : {}) }) ?? spell)
          : spell;
      // Система ждёт здесь нажатие мыши и берёт цель из «выбранных жетонов»: цель задаёт withTargets, нажатие — пустое.
      const extraSpellOpts = request.consumedToggleOptions?.length ? request.consumedToggleOptions : [];
      const roll = await variant.rollDamage({ target: null, ...(extraSpellOpts.length ? { options: extraSpellOpts } : {}) }, 0);
      return { roll, strike: null, title: `${request.critical ? 'Критический урон: ' : ''}${spell.name}`, target };
    }
    case 'inline-damage': {
      throw new Error('inline-damage выполняется через performInlineDamage');
    }
  }
}

/** Форматирует формулу урона в читаемый русский вид без сырых тегов вроде `[vitality]` или `[splash,vitality]`. */
export function formatDamageFormulaRu(formula: string, fallbackTypes: string[] = [], isPlain = false): string {
  const clean = formula.trim();
  if (!clean || isPlain) return clean;
  const flavors = G.CONFIG?.PF2E?.damageRollFlavors ?? {};
  const typesDict = G.CONFIG?.PF2E?.damageTypes ?? {};
  const fallbackRu: Record<string, string> = {
    acid: 'кислотой',
    bleed: 'кровотечением',
    bludgeoning: 'дробящий',
    cold: 'холодом',
    electricity: 'электричеством',
    fire: 'огнём',
    force: 'силой',
    mental: 'ментальный',
    piercing: 'колющий',
    poison: 'ядом',
    precision: 'точный',
    slashing: 'рубящий',
    sonic: 'звуком',
    spirit: 'духовный',
    splash: 'брызги',
    persistent: 'продолж.',
    vitality: 'жизненностью',
    void: 'пустотой',
    positive: 'жизненностью',
    negative: 'пустотой',
    healing: 'лечение',
  };
  const labelForTag = (tag: string): string => {
    const key = tag.trim().toLowerCase();
    if (!key) return '';
    if (key === 'splash') return 'брызги';
    if (key === 'persistent') return 'продолж.';
    if (key === 'precision') return 'точный';
    const fromCfg = flavors[key] ?? typesDict[key];
    if (fromCfg) {
      const l = loc(fromCfg);
      if (l && l !== fromCfg && !/^[a-z]+$/i.test(l)) return l.toLowerCase();
    }
    return fallbackRu[key] ?? key;
  };
  const formatted = clean.replace(
    /(\([^()[\]]+\)|[0-9dD+\-*\s]+)\[([^\]]+)\]/g,
    (_m, exprRaw: string, tagsRaw: string) => {
      const expr = exprRaw.trim().replace(/^\(([^()]+)\)$/, '$1').trim();
      const tags = tagsRaw.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
      const isSplash = tags.includes('splash');
      const isPersist = tags.includes('persistent');
      const isPrecision = tags.includes('precision');
      const coreTypes = tags.filter((t) => t !== 'splash' && t !== 'persistent' && t !== 'precision').map(labelForTag).filter(Boolean);
      const prefix: string[] = [];
      if (isPersist) prefix.push('продолж.');
      if (isSplash) prefix.push('брызги');
      if (isPrecision) prefix.push('точный');
      const suffix = [...prefix, ...coreTypes].join(' ');
      return suffix ? `${expr} ${suffix}` : expr;
    },
  );
  if (formatted !== clean) return formatted.replace(/\s+\+\s+/g, ' + ');
  const fb = fallbackTypes.filter((t) => t && t !== 'persistent').map(labelForTag).filter(Boolean);
  return fb.length ? `${clean} ${fb.join(' ')}` : clean;
}

/** Бросок произвольной формулы урона из текста карточки через системный DamageRoll и окно броска. */
export async function performInlineDamage(
  actor: Any,
  request: Extract<RollRequest, { kind: 'inline-damage' }>,
  target: Any,
  ask: ((preview: RollPreview) => Promise<RollInput | null>) | null,
): Promise<{ cancelled?: boolean; roll?: Any; message?: Any; title: string; target: Any }> {
  const isPlain = Boolean(request.plain);
  const types = isPlain ? [] : (request.types ?? []).filter((t) => t && t !== 'persistent');
  const cleanFormula = request.formula.trim();
  if (!cleanFormula) throw new Error('Пустая формула урона');
  const expr = isPlain || cleanFormula.includes('[') || !types.length ? cleanFormula : `${cleanFormula}[${types.join(',')}]`;
  const DamageRoll = isPlain
    ? G.foundry.dice.Roll
    : G.CONFIG.Dice?.rolls?.find((cls: Any) => cls?.name === 'DamageRoll') ?? G.foundry.dice.Roll;
  const parsed = new DamageRoll(expr);
  const dice: RollPreview['dice'] = [];
  const displayFormula = formatDamageFormulaRu(cleanFormula, types, isPlain);
  const flavors = G.CONFIG.PF2E?.damageRollFlavors ?? {};
  const typeLabel =
    !isPlain && types.length ? loc(flavors[types[0]!] ?? G.CONFIG.PF2E?.damageTypes?.[types[0]!] ?? types[0]!) : null;
  for (const match of cleanFormula.matchAll(/(\d+)\s*d\s*(\d+)/gi)) {
    const number = Math.max(1, Number(match[1]));
    const faces = Math.max(2, Number(match[2]));
    dice.push({ number, faces, label: isPlain ? null : typeLabel });
  }
  const title = request.title?.trim() || (isPlain ? `Бросок: ${displayFormula}` : `Урон: ${displayFormula}`);
  const preview: RollPreview = {
    kind: 'damage',
    actorId: actor?.id ?? '',
    title,
    modifiers: [
      {
        slug: 'base',
        label: isPlain ? `Формула: ${displayFormula}` : `Основа: ${displayFormula}`,
        value: 0,
        type: 'base',
        enabled: true,
        itemId: null,
        dice: displayFormula,
        damageType: isPlain ? null : (types[0] ?? null),
      },
    ],
    total: null,
    formula: displayFormula,
    dc: null,
    dcLabel: null,
    target: target ? { id: target.id, name: target.name } : null,
    rollTwice: false,
    dice,
  };
  const input = ask ? await ask(preview) : {};
  if (input === null) return { cancelled: true, title, target };
  let finalExpr = expr;
  const extraSum = (input.extra ?? []).reduce((sum, entry) => sum + (Math.trunc(Number(entry.value)) || 0), 0);
  if (extraSum !== 0) {
    const sign = extraSum > 0 ? '+' : '-';
    const abs = Math.abs(extraSum);
    const singleTyped = isPlain ? null : /^([^[\]]+)\[([^\]]+)\]$/.exec(cleanFormula);
    finalExpr = singleTyped
      ? `(${singleTyped[1]!.trim()} ${sign} ${abs})[${singleTyped[2]!}]`
      : !isPlain && cleanFormula.includes('[')
        ? `(${expr}) ${sign} ${abs}`
        : !isPlain && types.length
          ? `(${cleanFormula} ${sign} ${abs})[${types.join(',')}]`
          : `${cleanFormula} ${sign} ${abs}`;
  }
  const roll = finalExpr === expr ? parsed : new DamageRoll(finalExpr);
  physicalDice.length = 0;
  physicalDice.push(...(input.dice ?? []));
  await roll.evaluate();
  const message = await G.ChatMessage.create({
    speaker: actor ? G.ChatMessage.getSpeaker({ actor }) : {},
    rolls: [roll],
    flavor: title,
    flags: { pf2e: { context: { target: target ? { actor: target.uuid } : null } } },
  });
  return { roll, message, title, target };
}

/** На время броска делает актёра «выбранной целью» — так цель узнают те броски системы, которым её нельзя передать прямо. */
export async function withTarget<T>(target: Any, action: () => Promise<T>): Promise<T> {
  const user = G.game.user;
  const previous = user.targets;
  const targets: Any = new Set(target ? [placeable(target)] : []);
  targets.first = () => [...targets][0];
  targets.ids = target ? [tokenOf(target)?.id ?? target.id] : [];
  user.targets = targets;
  try {
    return await action();
  } finally {
    user.targets = previous;
  }
}

// --- Применение урона -------------------------------------------------------------------------------

/**
 * Складывает несколько бросков урона в один DamageRoll, объединяя одинаковые типы урона (и материалы)
 * ДО применения сопротивлений, слабостей, иммунитетов и блока щитом (PF2e Remaster, часть 10.4).
 */
async function buildCombinedDamageRoll(rolls: Any[]): Promise<Any> {
  const merged = new Map<string, { type: string; materials: string[]; regular: number; precision: number; splash: number }>();
  const persistentParts: string[] = [];
  for (const roll of rolls) {
    const instances: Any[] = Array.isArray(roll?.instances) && roll.instances.length ? roll.instances : [];
    if (!instances.length) {
      const val = Math.max(0, num(roll?.total));
      if (val > 0) {
        const entry = merged.get('untyped|') ?? { type: 'untyped', materials: [], regular: 0, precision: 0, splash: 0 };
        entry.regular += val;
        merged.set('untyped|', entry);
      }
      continue;
    }
    for (const inst of instances) {
      if (inst.persistent && !inst.options?.evaluatePersistent) {
        const f = String(inst.formula ?? '').trim();
        if (f) persistentParts.push(f);
        continue;
      }
      const type = String(inst.type || 'untyped');
      const mats: string[] =
        inst.materials instanceof Set
          ? [...inst.materials].map(String).filter(Boolean).sort()
          : Array.isArray(inst.materials)
            ? inst.materials.map(String).filter(Boolean).sort()
            : [];
      const total = Math.max(0, num(inst.total));
      const prec = typeof inst.componentTotal === 'function' ? Math.max(0, num(inst.componentTotal('precision'))) : 0;
      const splash = typeof inst.componentTotal === 'function' ? Math.max(0, num(inst.componentTotal('splash'))) : 0;
      const regular = Math.max(0, total - prec - splash);
      if (regular === 0 && prec === 0 && splash === 0) continue;
      const key = `${type}|${mats.join(',')}`;
      const entry = merged.get(key) ?? { type, materials: mats, regular: 0, precision: 0, splash: 0 };
      entry.regular += regular;
      entry.precision += prec;
      entry.splash += splash;
      merged.set(key, entry);
    }
  }
  const exprParts: string[] = [];
  for (const entry of merged.values()) {
    const tags = [entry.type !== 'untyped' ? entry.type : '', ...entry.materials].filter(Boolean);
    const subParts: string[] = [];
    if (entry.regular > 0) subParts.push(String(entry.regular));
    if (entry.precision > 0) subParts.push(`${entry.precision}[precision]`);
    if (entry.splash > 0) subParts.push(`${entry.splash}[splash]`);
    if (!subParts.length) continue;
    if (subParts.length === 1 && entry.regular > 0) {
      exprParts.push(tags.length ? `${entry.regular}[${tags.join(',')}]` : String(entry.regular));
    } else if (subParts.length === 1 && entry.precision > 0) {
      exprParts.push(`${entry.precision}[${['precision', ...tags].join(',')}]`);
    } else if (subParts.length === 1 && entry.splash > 0) {
      exprParts.push(`${entry.splash}[${['splash', ...tags].join(',')}]`);
    } else {
      exprParts.push(tags.length ? `(${subParts.join(' + ')})[${tags.join(',')}]` : `(${subParts.join(' + ')})`);
    }
  }
  for (const p of persistentParts) exprParts.push(p);
  const formula = exprParts.length > 1 ? `{${exprParts.join(', ')}}` : (exprParts[0] ?? '0');
  const DamageRoll = G.CONFIG.Dice?.rolls?.find((cls: Any) => cls?.name === 'DamageRoll') ?? G.foundry.dice.Roll;
  const combined = new DamageRoll(formula);
  await combined.evaluate();
  return combined;
}

/**
 * Применяет урон или лечение к цели — так же, как кнопки «урон / половина / двойной / блок щитом» в Foundry.
 * Иммунитеты, слабости, сопротивления, твёрдость, временное здоровье и щит считает система.
 */
export async function applyDamage(request: ApplyDamageRequest, takeMessages: () => Any[]): Promise<AppliedDamage> {
  const target = getActor(request.targetId);
  if (!target) throw new Error('Цели в кампании уже нет');
  const hpBefore = target.system?.attributes?.hp;
  if (!hpBefore) throw new Error('У цели нет очков здоровья');
  const multiIds = Array.isArray(request.messageIds) ? request.messageIds.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  const messages: Any[] = [];
  if (multiIds.length > 0) {
    for (const mid of multiIds) {
      const m = G.game.messages.get(mid);
      if (!m) throw new Error('Один из бросков урона не найден: журнал уже очищен');
      messages.push(m);
    }
  } else if (request.messageId) {
    const m = G.game.messages.get(request.messageId);
    if (!m) throw new Error('Бросок урона не найден: журнал уже очищен');
    messages.push(m);
  }
  const message = messages[0] ?? null;
  const multiplier = request.heal ? -1 : num(request.multiplier, 1);
  const addend = Math.trunc(num(request.addend));
  const before = { value: num(hpBefore.value), temp: num(hpBefore.temp), max: num(hpBefore.max) };
  const beforeSource = target.toObject();
  const shieldItem = target.heldShield ?? null;
  const shieldBefore = shieldItem ? { itemId: String(shieldItem.id), hp: num(shieldItem._source?.system?.hp?.value) } : null;
  const itemsBefore = new Set<string>(target.items.map((item: Any) => String(item.id)));
  const normFormula = (s: unknown): string => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const existingCritPersistent = new Set<string>(
    (target.items ?? [])
      .filter((entry: Any) => entry?.type === 'condition' && entry.slug === 'persistent-damage' && entry.flags?.lodge?.critSpec)
      .map((entry: Any) => `${String(entry.system?.persistent?.damageType ?? '')}|${normFormula(entry.system?.persistent?.formula)}`),
  );

  let damage: Any;
  let baseDamageTotal = 0;
  let rollOptions = new Set<string>();
  let item: Any = null;
  let outcome: Any = null;
  let clone: Any = target;
  let anyDeathTrait = false;
  let allNonlethal = messages.length > 0;
  if (messages.length > 1) {
    const rolls = messages.map((m) => m.rolls?.[0]).filter((r) => r && typeof r.alter === 'function');
    if (!rolls.length) throw new Error('В выбранных сообщениях нет бросков урона');
    const combined = await buildCombinedDamageRoll(rolls);
    baseDamageTotal = num(combined.total);
    damage = multiplier < 0 ? multiplier * baseDamageTotal + addend : combined.alter(multiplier, addend);
    const mergedOptions: string[] = [];
    const originOptsAll: string[] = [];
    for (const m of messages) {
      const ctx = m.flags?.pf2e?.context ?? {};
      if (ctx.outcome === 'criticalSuccess') outcome = 'criticalSuccess';
      else if (!outcome && ctx.outcome) outcome = ctx.outcome;
      const mOpts: string[] = [...(ctx.options ?? [])];
      const origin = m.actor ?? getActor(m.speaker?.actor);
      if (target.alliance && origin) mOpts.push(`origin:${target.alliance === origin.alliance ? 'ally' : 'enemy'}`);
      const mOrigin = mOpts.filter((o) => o.startsWith('self:')).map((o) => o.replace(/^self\b/, 'origin'));
      originOptsAll.push(...mOrigin);
      const mItem = m.item ?? null;
      if (!item && mItem) item = mItem;
      const effOpts: string[] = mItem?.isOfType?.('affliction', 'condition', 'effect') ? mItem.getRollOptions('item') : [];
      const mItemTraits: string[] = Array.isArray(mItem?.system?.traits?.value) ? mItem.system.traits.value : [];
      const mCtxTraits: string[] = Array.isArray(ctx.traits) ? ctx.traits : [];
      if (mOpts.includes('item:trait:death') || mOpts.includes('death') || mItemTraits.includes('death') || mCtxTraits.includes('death')) {
        anyDeathTrait = true;
      }
      if (!mOpts.includes('item:trait:nonlethal') && !mOpts.includes('nonlethal') && !mItemTraits.includes('nonlethal')) {
        allNonlethal = false;
      }
      mergedOptions.push(...mOpts.filter((o) => !/^(?:self|target)(?::|$)/.test(o)), ...effOpts);
    }
    clone = target.getContextualClone?.(originOptsAll, []) ?? target;
    rollOptions = new Set([...mergedOptions, ...originOptsAll, ...(clone.getSelfRollOptions?.() ?? [])]);
    if (!allNonlethal) {
      rollOptions.delete('item:trait:nonlethal');
      rollOptions.delete('nonlethal');
    }
  } else if (message) {
    const roll = message.rolls?.[0];
    if (!roll || typeof roll.alter !== 'function') throw new Error('В этом сообщении нет броска урона');
    baseDamageTotal = num(roll.total);
    // Лечение: вся сумма с минусом; урон: бросок, пересчитанный на половину или вдвое.
    damage = multiplier < 0 ? multiplier * baseDamageTotal + addend : roll.alter(multiplier, addend);
    const context = message.flags?.pf2e?.context ?? {};
    outcome = context.outcome ?? null;
    const messageOptions: string[] = [...(context.options ?? [])];
    const origin = message.actor ?? getActor(message.speaker?.actor);
    if (target.alliance && origin) messageOptions.push(`origin:${target.alliance === origin.alliance ? 'ally' : 'enemy'}`);
    if (!messageOptions.some((option) => option.startsWith('target'))) messageOptions.push(...(target.getSelfRollOptions?.('target') ?? []));
    const originOptions = messageOptions.filter((option) => option.startsWith('self:')).map((option) => option.replace(/^self\b/, 'origin'));
    item = message.item ?? null;
    const effectOptions: string[] = item?.isOfType?.('affliction', 'condition', 'effect') ? item.getRollOptions('item') : [];
    // Копия цели «в обстоятельствах этого удара»: от них могут зависеть её сопротивления.
    clone = target.getContextualClone?.(originOptions, []) ?? target;
    rollOptions = new Set([...messageOptions.filter((option) => !/^(?:self|target)(?::|$)/.test(option)), ...effectOptions, ...originOptions, ...(clone.getSelfRollOptions?.() ?? [])]);
  } else {
    const amount = Math.abs(Math.trunc(num(request.amount)));
    baseDamageTotal = amount;
    damage = multiplier < 0 ? -amount : Math.floor(amount * multiplier) + addend;
  }

  if (request.shieldBlock && !(target.attributes?.shield?.raised && !target.attributes?.shield?.broken)) {
    throw new Error('Блокировать можно только поднятым щитом: у цели он не поднят');
  }
  const prior =
    request.sharedPoolPrior &&
    request.sharedPoolPrior.applied !== 0 &&
    Boolean(request.heal) === request.sharedPoolPrior.applied < 0
      ? request.sharedPoolPrior
      : null;

  if (prior && request.heal) {
    const priorAbs = Math.abs(prior.applied);
    const candidateAbs = Math.max(0, Math.abs(typeof damage === 'number' ? damage : num(damage.total)));
    const extra = Math.max(0, candidateAbs - priorAbs);
    if (extra === 0) {
      return {
        targetId: target.id,
        targetName: target.name,
        messageId: null,
        applied: 0,
        hp: { before: before.value, after: before.value, tempBefore: before.temp, tempAfter: before.temp, max: before.max },
        text: `Общее ОЗ с ${prior.actorName}: уже применено лечение ${priorAbs} (≥ ${candidateAbs})`,
        adjustments: [],
        shield: null,
        persistent: [],
        dying: null,
        undo: { actorId: target.id, updates: {}, shield: null, createdItems: [] },
      };
    }
    takeMessages();
    await clone.applyDamage({ damage: -extra, token: tokenOf(target), item, skipIWR: true, rollOptions, shieldBlockRequest: false, outcome, final: true });
    takeMessages();
    const live = getActor(request.targetId) ?? target;
    const hpAfter = live.system?.attributes?.hp ?? {};
    const after = { value: num(hpAfter.value), temp: num(hpAfter.temp) };
    const dying = await updateDying(live, before.value, after.value, 0, { critical: false, nonlethal: false, heal: true });
    const createdItems: string[] = live.items.filter((entry: Any) => !itemsBefore.has(String(entry.id))).map((entry: Any) => String(entry.id));
    const sourceHp = (beforeSource.system as Any)?.attributes?.hp ?? {};
    const undoUpdates: Record<string, unknown> = { 'system.attributes.hp.value': sourceHp.value ?? before.value, 'system.attributes.hp.temp': sourceHp.temp ?? before.temp };
    if (sourceHp.sp) undoUpdates['system.attributes.hp.sp.value'] = sourceHp.sp.value;
    return {
      targetId: live.id,
      targetName: live.name,
      messageId: null,
      applied: before.value + before.temp - (after.value + after.temp),
      hp: { before: before.value, after: after.value, tempBefore: before.temp, tempAfter: after.temp, max: before.max },
      text: `Общее ОЗ с ${prior.actorName}: долечено ${extra} (итого ${candidateAbs} вместо ${priorAbs})`,
      adjustments: [],
      shield: null,
      persistent: [],
      dying,
      undo: { actorId: live.id, updates: undoUpdates, shield: null, createdItems },
    };
  }

  takeMessages();
  await clone.applyDamage({ damage, token: tokenOf(target), item, skipIWR: multiplier <= 0, rollOptions, shieldBlockRequest: Boolean(request.shieldBlock), outcome });
  const created = takeMessages();
  const report = created.find((entry) => 'damage-taken' in templatesIn(entry.content)) ?? created[created.length - 1] ?? null;
  const template = report ? (templatesIn(report.content)['damage-taken'] ?? {}) : {};

  const live = getActor(request.targetId) ?? target;
  const hpAfter = live.system?.attributes?.hp ?? {};
  let after = { value: num(hpAfter.value), temp: num(hpAfter.temp) };
  const critical = Boolean(request.critical) || outcome === 'criticalSuccess';
  const nonlethal = rollOptions.has('item:trait:nonlethal') || rollOptions.has('nonlethal');
  const itemTraits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  const ctxTraits: string[] = Array.isArray(message?.flags?.pf2e?.context?.traits) ? message.flags.pf2e.context.traits : [];
  const deathTrait = Boolean(
    request.deathTrait ||
      anyDeathTrait ||
      rollOptions.has('item:trait:death') ||
      rollOptions.has('death') ||
      itemTraits.includes('death') ||
      ctxTraits.includes('death'),
  );
  // Сколько урона дошло до цели после сопротивлений и щита: по тому, кто уже на 0, здоровье не меняется,
  // а «При смерти» от урона растёт. Твёрдость при «Блоке щитом» PF2e не кладёт в iwr.applications — учитываем её отдельно.
  const incoming = messages.length > 0 ? Math.trunc(baseDamageTotal * Math.max(0, multiplier)) + addend : Math.floor(Math.abs(Math.trunc(num(request.amount))) * Math.max(0, multiplier)) + addend;
  const iwr = (template.iwr?.applications ?? []).reduce((sum: number, entry: Any) => sum + num(entry.adjustment), 0);
  const shieldHardness = request.shieldBlock ? num(target.attributes?.shield?.hardness) : 0;
  const shieldAbsorbed = request.shieldBlock && multiplier > 0 ? Math.min(shieldHardness, Math.max(0, incoming + iwr)) : 0;
  let textOverride: string | null = null;
  let dying: string | null = null;
  let extraShared: number | null = null;

  if (prior) {
    const priorAbs = Math.abs(prior.applied);
    const candidateAbs = Math.max(0, incoming + iwr - shieldAbsorbed);
    const extra = Math.max(0, candidateAbs - priorAbs);
    extraShared = extra;
    const tempUsed = Math.min(before.temp, extra);
    const hpUsed = extra - tempUsed;
    const desiredTemp = before.temp - tempUsed;
    const desiredHp = Math.max(0, before.value - hpUsed);
    if (after.value !== desiredHp || after.temp !== desiredTemp) {
      await live.update({ 'system.attributes.hp.value': desiredHp, 'system.attributes.hp.temp': desiredTemp });
      after = { value: desiredHp, temp: desiredTemp };
    }
    if (extra === 0 && request.shieldBlock && shieldBefore && shieldItem) {
      const curShield = live.items.get(shieldBefore.itemId);
      if (curShield && num(curShield._source?.system?.hp?.value) !== shieldBefore.hp) {
        await curShield.update({ 'system.hp.value': shieldBefore.hp });
      }
    }
    const massiveDamage = before.max > 0 && extra >= 2 * before.max;
    if ((extra > 0 && before.value > 0 && after.value === 0) || massiveDamage) {
      dying = await updateDying(live, before.value, after.value, extra, {
        critical,
        nonlethal,
        heal: false,
        deathTrait,
        massiveDamage,
        dropHeld: Boolean(request.dropHeld),
      });
    }
    textOverride =
      extra === 0
        ? `Общее ОЗ с ${prior.actorName}: уже учтено ${priorAbs} (большее из ${priorAbs} и ${candidateAbs})`
        : `Общее ОЗ с ${prior.actorName}: доначислено ${extra} (итого ${candidateAbs} вместо ${priorAbs})`;
  } else {
    const dealt = multiplier < 0 ? 0 : Math.max(before.value + before.temp - (after.value + after.temp), Math.max(0, incoming + iwr - shieldAbsorbed));
    const massiveDamage = !request.heal && multiplier > 0 && before.max > 0 && dealt >= 2 * before.max;
    dying = await updateDying(live, before.value, after.value, dealt, {
      critical,
      nonlethal,
      heal: multiplier < 0,
      deathTrait,
      massiveDamage,
      dropHeld: Boolean(request.dropHeld),
    });
    if (live.type !== 'character' && before.value > 0 && after.value <= 0 && multiplier > 0) {
      await handleFallingUnconscious(live, false);
    }
    // Если массивный урон мгновенно убил героя при временных ОЗ — обновляем after.
    if (massiveDamage && live.type === 'character') {
      const refreshedHp = live.system?.attributes?.hp ?? {};
      after = { value: num(refreshedHp.value), temp: num(refreshedHp.temp) };
    }
  }

  const shieldAfter = shieldBefore ? live.items.get(shieldBefore.itemId) : null;
  const shieldDamage = shieldBefore && shieldAfter ? shieldBefore.hp - num(shieldAfter._source?.system?.hp?.value) : 0;
  const totalApplied = before.value + before.temp - (after.value + after.temp);
  const conjuredNotes = !request.heal && multiplier > 0
    ? await handleConjuredDamageAftermath(live, {
        critical,
        damageDealt: Math.max(0, totalApplied),
        shieldItem: request.shieldBlock ? shieldAfter : null,
      })
    : [];

  // Блок 6.2: Регенерация существ (отключение типом урона, защита от смерти на 0 ОЗ при активной регенерации).
  const prevRegenDeact = (beforeSource.flags as Any)?.lodge?.regenerationDeactivated ?? null;
  let regenStatus: AppliedDamage['regenerationStatus'] = null;
  const regenNotes: string[] = [];
  if (!request.heal && multiplier > 0 && live.type === 'npc') {
    const regenInfo = detectRegenerationInfo(live);
    if (regenInfo) {
      const iwrApps: Any[] = Array.isArray(template.iwr?.applications) ? template.iwr.applications : [];
      const matched = extractDamageDeactivationMatches(messages, rollOptions, regenInfo.deactivatedBy, iwrApps);
      let justDeactivated = false;
      if (matched.length > 0 && (totalApplied > 0 || Math.max(0, incoming + iwr - shieldAbsorbed) > 0)) {
        const combat = G.game?.combat ?? null;
        const isOwnTurn = Boolean(combat?.started && combat.combatant?.actorId === live.id);
        const byLabel = matched.join(', ');
        await live.update({
          'flags.lodge.regenerationDeactivated': { byLabel, skipCurrentTurnEnd: isOwnTurn },
        });
        justDeactivated = true;
      }
      const activeAfter = isRegenerationActive(live);
      const deactNow = readRegenerationDeactivation(live);
      if (activeAfter && after.value <= 0) {
        if (!live.hasCondition?.('unconscious')) {
          await live.increaseCondition?.('unconscious');
        }
        regenStatus = { state: 'prevented-death', deactivatedByLabels: regenInfo.deactivatedByLabels };
        const byHint = regenInfo.deactivatedByLabels.length ? ` (отключает: ${regenInfo.deactivatedByLabels.join(', ')})` : '';
        regenNotes.push(`Регенерация активна — не погибло${byHint}`);
      } else if (!activeAfter && after.value <= 0) {
        regenStatus = { state: 'died-deactivated', byLabel: deactNow?.byLabel };
        regenNotes.push(`Регенерация отключена${deactNow?.byLabel ? ` (${deactNow.byLabel})` : ''} — существо погибло`);
      } else if (justDeactivated && deactNow) {
        regenStatus = { state: 'deactivated', byLabel: deactNow.byLabel };
        regenNotes.push(`Регенерация отключена (${deactNow.byLabel}) до конца следующего хода`);
      }
    }
  }

  // Если продолжительный урон (напр. кровотечение ножа/арбалета) уже повесила авто-критспека на попадании — не дублируем его.
  if (existingCritPersistent.size > 0) {
    const dupIds: string[] = [];
    for (const entry of live.items ?? []) {
      const idStr = String(entry.id);
      if (itemsBefore.has(idStr)) continue;
      if (entry?.type === 'condition' && entry.slug === 'persistent-damage' && !entry.flags?.lodge?.critSpec) {
        const sig = `${String(entry.system?.persistent?.damageType ?? '')}|${normFormula(entry.system?.persistent?.formula)}`;
        if (existingCritPersistent.has(sig)) dupIds.push(idStr);
      }
    }
    if (dupIds.length) {
      await live.deleteEmbeddedDocuments('Item', dupIds);
    }
  }
  const createdItems: string[] = live.items.filter((entry: Any) => !itemsBefore.has(String(entry.id))).map((entry: Any) => String(entry.id));
  const adjustments = (template.iwr?.applications ?? []).map((entry: Any) => ({ category: String(entry.category ?? ''), type: plain(loc(String(entry.type ?? ''))), adjustment: num(entry.adjustment) }));
  const sourceHp = (beforeSource.system as Any)?.attributes?.hp ?? {};
  const undoUpdates: Record<string, unknown> = { 'system.attributes.hp.value': sourceHp.value ?? before.value, 'system.attributes.hp.temp': sourceHp.temp ?? before.temp };
  if (sourceHp.sp) undoUpdates['system.attributes.hp.sp.value'] = sourceHp.sp.value;
  if (regenStatus?.state === 'deactivated' || regenStatus?.state === 'died-deactivated') {
    undoUpdates['flags.lodge.regenerationDeactivated'] = prevRegenDeact;
  }
  const baseText = textOverride ?? plain(template.statements ?? '');
  const fullText = [...[baseText], ...conjuredNotes, ...regenNotes].filter(Boolean).join(' · ');
  return {
    targetId: live.id,
    targetName: live.name,
    messageId: report?.id ?? null,
    applied: totalApplied,
    hp: { before: before.value, after: after.value, tempBefore: before.temp, tempAfter: after.temp, max: before.max },
    text: fullText,
    adjustments,
    shield: request.shieldBlock && shieldBefore && extraShared !== 0 ? { absorbed: Math.abs(num(adjustments.find((entry: Any) => entry.category === 'shield')?.adjustment)) || shieldAbsorbed, damage: shieldDamage, broken: Boolean(shieldAfter?.isBroken), destroyed: Boolean(shieldAfter?.isDestroyed) } : null,
    persistent: (template.persistent ?? []).map(String),
    dying,
    ...(regenStatus ? { regenerationStatus: regenStatus } : {}),
    undo: { actorId: live.id, updates: undoUpdates, shield: shieldDamage > 0 ? shieldBefore : null, createdItems },
  };
}

const RAISE_SHIELD_EFFECT_UUID = 'Compendium.pf2e.equipment-effects.Item.2YgXoHvJfrDHucMr';

/**
 * Потеря сознания (часть 10.3):
 * - Всегда опускает поднятый щит (у героев и существ).
 * - Если включено `dropHeld` (настройка игрока в Путеискателе), роняет предметы в руках (кроме предметов со «свободной рукой»).
 */
export async function handleFallingUnconscious(
  actor: Any,
  dropHeld = false,
): Promise<{ shieldLowered: boolean; droppedItems: string[] }> {
  let shieldLowered = false;
  const droppedItems: string[] = [];
  if (!actor) return { shieldLowered, droppedItems };

  const effects: Any[] = actor.itemTypes?.effect ?? [];
  const raiseIds = effects
    .filter((eff) => {
      const slug = String(eff.slug ?? eff.system?.slug ?? '');
      const src = String(eff._stats?.compendiumSource ?? eff.sourceId ?? eff.flags?.core?.sourceId ?? '');
      return slug === 'raise-a-shield' || slug === 'effect-cover' || src === RAISE_SHIELD_EFFECT_UUID;
    })
    .map((eff) => String(eff.id));
  if (raiseIds.length) {
    await actor.deleteEmbeddedDocuments('Item', raiseIds);
    shieldLowered = true;
  }

  if (dropHeld && actor.type === 'character') {
    const inv: Any[] = actor.inventory?.contents ?? [];
    for (const item of inv) {
      if (item?.system?.equipped?.carryType !== 'held') continue;
      if (isFreeHandItem(item)) continue;
      await item.update({ 'system.equipped.carryType': 'dropped', 'system.equipped.handsHeld': 0 });
      droppedItems.push(String(item.name));
    }
  }
  return { shieldLowered, droppedItems };
}

/**
 * «При смерти» по правилам.
 * Только у персонажей: существа Ведущего при 0 ОЗ обычно гибнут.
 * - Мгновенная гибель: признак «Смерть» при падении до 0 ОЗ или массивный урон (>= 2 × макс. ОЗ) → сразу макс. «При смерти».
 * - Здоровье упало до 0: «При смерти 1» (от крита — 2) плюс значение «Ранен»; несмертельный урон — «Без сознания».
 * - Урон по тому, кто уже при смерти: +1 (от крита +2).
 * - Лечение с 0 ОЗ выше 0: «При смерти» и «Без сознания» снимаются, «Ранен» +1 (если был при смерти).
 *   Лечение персонажа, у которого уже было > 0 ОЗ (например, «Сон»), «Без сознания» не снимает.
 */
export async function updateDying(
  actor: Any,
  hpBefore: number,
  hpAfter: number,
  applied: number,
  options: {
    critical: boolean;
    nonlethal: boolean;
    heal: boolean;
    deathTrait?: boolean;
    massiveDamage?: boolean;
    dropHeld?: boolean;
  },
): Promise<string | null> {
  if (actor?.type !== 'character' || typeof actor.increaseCondition !== 'function') return null;
  const dying = actor.getCondition?.('dying') ?? null;
  const wounded = num(actor.getCondition?.('wounded')?.value);
  const max = num(actor.attributes?.dying?.max, 4) || 4;
  if (options.heal) {
    if (hpAfter <= 0) return null;
    const parts: string[] = [];
    if (dying) {
      await dying.delete();
      await actor.increaseCondition('wounded');
      parts.push(`«При смерти» снято, Ранен ${wounded + 1}`);
    }
    if (hpBefore <= 0) {
      const unc = actor.getCondition?.('unconscious');
      if (unc && !unc.isLocked) {
        await actor.decreaseCondition('unconscious', { forceRemove: true });
        parts.push('«Без сознания» снято');
      }
    }
    return parts.length ? parts.join(' · ') : null;
  }

  const instantDeath = Boolean((options.deathTrait && hpAfter <= 0 && applied > 0) || options.massiveDamage);
  if (instantDeath) {
    if (hpAfter > 0) {
      await actor.update({ 'system.attributes.hp.value': 0 });
    }
    if (dying) {
      await G.game.pf2e.ConditionManager.updateConditionValue(dying.id, actor, max);
    } else {
      await actor.increaseCondition('dying', { value: max, max });
    }
    const unc = await handleFallingUnconscious(actor, Boolean(options.dropHeld));
    const reason = options.massiveDamage ? 'массивный урон' : 'признак «Смерть»';
    const extra: string[] = [];
    if (unc.shieldLowered) extra.push('щит опущен');
    if (unc.droppedItems.length) extra.push(`выронено: ${unc.droppedItems.join(', ')}`);
    return `Мгновенная гибель: ${reason} (При смерти ${max})${extra.length ? ` · ${extra.join(', ')}` : ''}`;
  }

  if (hpAfter > 0 || applied <= 0) return null;
  const step = options.critical ? 2 : 1;
  if (!dying) {
    if (hpBefore <= 0) return null;
    const unc = await handleFallingUnconscious(actor, Boolean(options.dropHeld));
    const extra: string[] = [];
    if (unc.shieldLowered) extra.push('щит опущен');
    if (unc.droppedItems.length) extra.push(`выронено: ${unc.droppedItems.join(', ')}`);
    const extraSuffix = extra.length ? `; ${extra.join(', ')}` : '';
    if (options.nonlethal) {
      if (!actor.hasCondition?.('unconscious')) await actor.increaseCondition('unconscious');
      return `Без сознания (несмертельный урон)${extraSuffix}`;
    }
    const hasMortalis = Boolean((actor.itemTypes?.effect ?? []).some((e: Any) =>
      (e.slug === 'effect-mortalis-coin' || e.system?.slug === 'effect-mortalis-coin' || e.name?.includes('Смертельная монетка')) && !e.isExpired));
    const effectiveStep = hasMortalis && options.critical ? 1 : step;
    const value = Math.min(max, effectiveStep + wounded);
    await actor.increaseCondition('dying', { value, max });
    const moved = await dropInInitiative(actor);
    const mortalisNote = hasMortalis && options.critical ? ' (Смертельная монетка)' : '';
    const text = value >= max ? `При смерти ${value} — погибает` : `При смерти ${value}${wounded ? ` (с учётом «Ранен ${wounded}»)` : ''}${mortalisNote}`;
    return `${text}${moved ? `; ${moved}` : ''}${extraSuffix}`;
  }
  const value = Math.min(max, num(dying.value) + step);
  await actor.increaseCondition('dying', { value: step, max });
  return value >= max ? `При смерти ${value} — погибает` : `При смерти ${value}`;
}

/**
 * Упал до 0 ОЗ в чужой ход — место в порядке инициативы переносится прямо перед тем, чей сейчас ход
 * (Player Core): следующий ход упавшего — проверка восстановления перед этим же участником
 * в следующем раунде. Чей сейчас ход — не меняется. Упал в свой ход — место прежнее. Отложивший ход
 * перестаёт откладывать: у него теперь есть место. Изменение встречи — в той же записи журнала, что урон.
 */
export async function dropInInitiative(actor: Any): Promise<string | null> {
  const combat = G.game?.combat;
  if (!combat?.started) return null;
  const mine = combat.combatants?.find?.((combatant: Any) => combatant.actorId === actor.id);
  const current = combat.combatant;
  if (!mine || !current || current.id === mine.id || typeof current.initiative !== 'number') return null;
  const turns: Any[] = combat.turns ?? [];
  const at = turns.findIndex((combatant) => combatant.id === current.id);
  const delayed = mine.flags?.lodge?.delayed === true;
  if (!delayed && at > 0 && turns[at - 1]?.id === mine.id) return null;
  const priorityOf = (combatant: Any): number => Number(combatant.overridePriority?.(combatant.initiative ?? 0) ?? combatant.actor?.initiative?.tiebreakPriority ?? 3);
  const currentPriority = priorityOf(current);
  // С той же инициативой перед текущим уже кто-то стоит (упал раньше) — встаём между ним и текущим.
  const before = turns
    .filter((combatant) => combatant.id !== mine.id && combatant.initiative === current.initiative && priorityOf(combatant) < currentPriority)
    .map(priorityOf);
  const priority = before.length ? (Math.max(...before) + currentPriority) / 2 : currentPriority - 0.5;
  if (delayed) await mine.update({ 'flags.lodge.delayed': false });
  await combat.setMultipleInitiatives([{ id: mine.id, value: current.initiative, overridePriority: priority, statistic: mine.flags?.pf2e?.initiativeStatistic ?? null }]);
  return `в порядке ходов — прямо перед «${current.name}»`;
}

/** Во сколько раз менять урон при простом спасброске: крит. успех — без урона, успех — половина, провал — полный, крит. провал — двойной. */
export function basicSaveMultiplier(outcome: Outcome | null): number {
  if (outcome === 'criticalSuccess') return 0;
  if (outcome === 'success') return 0.5;
  if (outcome === 'criticalFailure') return 2;
  return 1;
}
