/**
 * Конструктор персонажа: что выбрано, что осталось выбрать, команды выбора.
 *
 * Почти всю механику даёт сама система PF2e: класс приносит особенности по уровням, смена уровня добавляет
 * и убирает их, ячейки черт и число повышений атрибутов она считает сама, вопросы «выбери божество»
 * задаёт сама. Конструктор добавляет то, чего в системе нет:
 *  - учёт навыков: сколько можно обучить на 1 уровне и какие повышены на каком уровне;
 *  - проверку предпосылок черт (prerequisites.ts) и правило «одно посвящение за раз»;
 *  - список «что ещё не выбрано» по уровням и что даёт каждый уровень;
 *  - знания от предыстории, языки, строгий режим .
 *
 * Свой учёт лежит в самом персонаже: flags.lodge.build — уходит в файл и на ноутбук вместе с ним.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { detectSpellContainer } from '@lodge/data';
import { listMasterCompanions, type CompanionKind, type CompanionStage, type CompanionView } from './companions.ts';
import { checkPrerequisite, sluggifyText, type PrerequisiteContext, type PrerequisiteStatus } from './prerequisites.ts';
import { customizeItem, equipmentRuneProblems, isCustomizableItem, itemCustomizeInfo, runeOptions, type CustomizeItemKind, type ItemCustomizeInfo, type ItemCustomizeInput, type MaterialGrade, type MaterialGradeOption, type MaterialOption, type RuneTabKind } from './runes.ts';
import { addSpellEntry, bookView, FONT_SPELL_SLUGS, forgetSpell, hasVersatileFont, isFontEntry, learnRitual, learnSpell, prepareSlot, removeSpellEntry, setEntrySlots, setSignature, setTradition, spellsBuildView, syncClassSpellcasting, type SpellsBuildView } from './spellcasting.ts';
import { partialBoosts } from './view.ts';

export type { CustomizeItemKind, ItemCustomizeInfo, ItemCustomizeInput, MaterialGrade, MaterialGradeOption, MaterialOption, RuneTabKind };

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

// --- Каталог: его даёт хозяин движка (пакет data, builder-catalog.ts) ---

export type CatalogKind =
  | 'ancestry'
  | 'heritage'
  | 'background'
  | 'class'
  | 'deity'
  | 'feat'
  | 'equipment'
  | 'spell'
  | 'companion-animal'
  | 'companion-construct'
  | 'companion-eidolon'
  | 'companion-feat'
  | 'familiar-ability'
  | 'specific-familiar';

export interface CatalogQuery {
  kind: CatalogKind;
  categories?: string[];
  traits?: string[];
  maxLevel?: number;
  ancestry?: string | null;
  uuids?: string[];
  /** Только записи с этими служебными именами (например, список рун в окне «Настроить»). */
  slugs?: string[];
  text?: string;
  limit?: number;
  /** Точные английские названия (импорт из Pathbuilder), без учёта регистра. */
  namesEn?: string[];
  /** Заклинания: обычай магии. */
  traditions?: string[];
  /** Заклинания: вид — cantrip, focus, ritual, spell. */
  spellKinds?: string[];
  /** Заклинания: не выше этого ранга. */
  maxRank?: number;
  /** Поиск по названию и описанию (полнотекстовый). */
  search?: string;
}

export interface CatalogEntry {
  uuid: string;
  pack: string;
  slug: string | null;
  type: string;
  name: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  img: string | null;
  remaster: boolean;
  source: string | null;
  category: string | null;
  traits: string[];
  /** Признаки по-русски — для поиска по признаку. */
  traitLabels?: string[];
  prerequisites: { en: string; text: string }[];
  maxTakable: number;
  summary: Json;
}

export interface BuilderCatalog {
  list(query: CatalogQuery): CatalogEntry[];
  slugs(): Map<string, string>;
}

// --- Вид для экрана ---

export type BasicKind = 'ancestry' | 'heritage' | 'background' | 'class' | 'deity';

export interface BuildPick {
  itemId: string;
  uuid: string | null;
  slug: string | null;
  name: string;
  img: string | null;
}

export interface BoostSlotView {
  key: string;
  /** Из чего можно выбрать: str, dex, con, int, wis, cha. */
  options: string[];
  selected: string | null;
  /** Выбора нет: вариант один. */
  locked: boolean;
}

export interface BoostGroupView {
  /** ancestry, ancestry-flaws, background, class, level-1, level-5… */
  id: string;
  label: string;
  /** slots — у каждого повышения свой набор вариантов; free — несколько любых разных атрибутов. */
  kind: 'slots' | 'free';
  flaw: boolean;
  level: number;
  slots: BoostSlotView[];
  allowed: number;
  selected: string[];
  /** Сколько ещё не выбрано. */
  remaining: number;
}

export interface SkillBuildView {
  /** Служебное имя навыка или «lore:<id предмета>». */
  key: string;
  label: string;
  rank: number;
  rankLabel: string;
  /** Ранг, который даёт класс, предыстория и черты — без выборов игрока. */
  auto: number;
  lore: boolean;
  /** Обучен свободным выбором 1 уровня. */
  picked: boolean;
  /** Уровни, на которых навык повышен. */
  increases: number[];
  /** Знание от правила черты («rule:<имя>»): видно, но не выбирается и не переименовывается. */
  fixed?: boolean;
}

export interface PrerequisiteView {
  text: string;
  status: PrerequisiteStatus;
}

export interface FeatBuildView {
  itemId: string;
  uuid: string | null;
  name: string;
  img: string | null;
  level: number | null;
  prerequisites: PrerequisiteView[];
  /** Есть невыполненная предпосылка. */
  invalid: boolean;
  /** Что пришло вместе с чертой (вложенные черты и особенности). */
  grants: string[];
}

export interface FeatSlotBuildView {
  groupId: string;
  slotId: string | null;
  level: number | null;
  label: string;
  feat: FeatBuildView | null;
  /** Ячейку заполняет не игрок (черта предыстории). */
  locked: boolean;
}

export interface FeatGroupBuildView {
  id: string;
  label: string;
  slots: FeatSlotBuildView[];
}

export interface FeatureBuildView {
  itemId: string;
  name: string;
  img: string | null;
  level: number | null;
  /** classfeature или ancestryfeature. */
  category: string;
  /** Выборы внутри особенности: «Учение — Боевое кредо». */
  choices: { prompt: string; value: string }[];
  grants: string[];
}

/** Один подвыбор внутри особенности, черты, наследия или предыстории (включая незаполненные). */
export interface ChoiceEntryView {
  itemId: string;
  ruleIndex: number;
  flag: string | null;
  prompt: string;
  selected: boolean;
  value: string | null;
  mandatory: boolean;
}

/** Допвыбор: предмет, у которого игрок отвечает на вопросы правил (предыстория, наследие, особенность, черта). */
export interface ChoiceRowView {
  itemId: string;
  name: string;
  img: string | null;
  /** ancestry, heritage, background, classfeature, ancestryfeature, feat. */
  kind: string;
  kindLabel: string;
  /** Есть ли хотя бы один незаполненный обязательный выбор. */
  hasMissing: boolean;
  /** Все выборы: свои и того, что пришло вместе с предметом (как сделанные, так и незаполненные). */
  choices: ChoiceEntryView[];
}

export interface LevelPlanView {
  level: number;
  reached: boolean;
  /** Особенности класса этого уровня. */
  features: string[];
  /** Что выбирает игрок: «Черта класса», «Повышение навыка», «4 повышения атрибутов». */
  choices: string[];
}

export interface TodoView {
  level: number;
  /** basic, boost, skill, increase, language, feat, choice. */
  kind: string;
  label: string;
  /** Куда вести игрока: вид выбора, группа, ячейка, элемент выбора. */
  target: { what?: string; groupId?: string; slotId?: string | null; level?: number; itemId?: string; ruleIndex?: number };
}

export interface ClassArchetypeOption {
  uuid: string;
  slug: string;
  name: string;
  note: string;
}

export interface SuggestedCompanion {
  kind: CompanionKind;
  label: string;
  sourceName: string;
}

export interface BuildView {
  actorId: string;
  name: string;
  level: number;
  hp: number;
  strict: boolean;
  freeArchetype: boolean;
  basics: Record<BasicKind, BuildPick | null>;
  classArchetype?: BuildPick | null;
  availableClassArchetypes?: ClassArchetypeOption[];
  attributes: {
    list: { slug: string; label: string; mod: number; partial?: boolean }[];
    groups: BoostGroupView[];
    /** Вместо повышений и изъяна родословной — два любых повышения. */
    alternateAncestryBoosts: boolean;
    /** Атрибуты введены вручную (импорт): повышения не считаются. */
    manual: boolean;
  };
  skills: {
    list: SkillBuildView[];
    trained: { allowed: number; picked: string[]; remaining: number };
    /** adopted — повышение уже учтено в рангах, выставленных мимо конструктора (персонаж из файла). */
    increases: { level: number; key: string | null; maxRank: number; adopted: boolean }[];
  };
  languages: {
    granted: { slug: string; label: string; source: string }[];
    selected: { slug: string; label: string }[];
    max: number;
    remaining: number;
    options: { slug: string; label: string; group: 'ancestry' | 'common' | 'uncommon' | 'rare' }[];
  };
  feats: FeatGroupBuildView[];
  features: FeatureBuildView[];
  /** Все допвыборы: каждый можно сбросить и ответить заново. */
  choices: ChoiceRowView[];
  /** Монеты и снаряжение: покупка на стартовые деньги, своё оружие . */
  equipment: EquipmentBuildView;
  plan: LevelPlanView[];
  /** Колдовство: записи, ячейки, подготовленное, репертуар, фокус, ритуалы (часть 6.4). */
  spells: SpellsBuildView;
  /** Спутники персонажа . */
  companions: CompanionView[];
  /** Боевые спутники, доступные от взятых посвящений. */
  suggestedCompanions?: SuggestedCompanion[];
  /** Что не перенеслось при импорте из Pathbuilder ; пусто — импорта не было. */
  importReport: { kind: string; name: string; note: string }[];
  todo: TodoView[];
  problems: string[];
}

export interface EquipmentBuildView {
  /** Все монеты в медных и словами: «15 зм». */
  copper: number;
  coinsText: string;
  /** Монеты по достоинствам — четыре поля. */
  coins: { pp: number; gp: number; sp: number; cp: number };
  items: { itemId: string; name: string; img: string | null; quantity: number; type: string; priceText: string; custom: boolean; refundable: boolean; customizable: boolean; customize: ItemCustomizeInfo | null }[];
  /** Свои атаки без оружия (клюв, когти): названия и чем убрать. */
  attacks: { itemId: string; name: string; text: string }[];
  /** Из чего собирается своё оружие: типы урона, группы и признаки оружия — с русскими подписями. */
  lists: { damageTypes: { slug: string; label: string }[]; weaponGroups: { slug: string; label: string }[]; weaponTraits: { slug: string; label: string }[] };
}

/** Своё оружие или атака : чего нет в библиотеке. */
export interface CustomWeapon {
  name: string;
  die: 'd4' | 'd6' | 'd8' | 'd10' | 'd12';
  damageType: string;
  /** Владение: простое, воинское, особое или «без оружия» (клюв, когти — всегда готово, в руки не берётся). */
  category: 'simple' | 'martial' | 'advanced' | 'unarmed';
  /** Группа оружия: меч, топор, лук… — по ней идут критические специализации. */
  group?: string | null;
  /** Шаг дистанции в футах; нет — ближний бой. */
  range?: number | null;
  traits?: string[];
}

/** Своё снаряжение — простая заглушка «для памяти» (, часть 7.1, ). */
export interface CustomEquipment {
  name: string;
  bulk: string;
  price: string;
  description: string;
  quantity?: number;
}

export interface BuildOption {
  uuid: string;
  name: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  img: string | null;
  remaster: boolean;
  source: string | null;
  traits: string[];
  /** Признаки по-русски: по ним ищет строка поиска. */
  traitLabels: string[];
  prerequisites: PrerequisiteView[];
  summary: Json;
  /** Можно ли взять в строгом режиме. */
  available: boolean;
  /** Почему нельзя или что стоит проверить самому. */
  reasons: string[];
  /** Уже выбрано в этом месте. */
  current: boolean;
}

export type BuildOptionsRequest = (
  | { what: BasicKind }
  | { what: 'feat'; groupId: string; slotId: string | null }
  | { what: 'bonus-feat' }
  /** Снаряжение: без текста — всё (вкладки окна сужают список сами). */
  | { what: 'equipment'; text?: string }
  /** Заклинания для записи колдовства: rank 0 — чары; у фокуса и врождённых — любые до ранга. */
  /**
   * Заклинания записи колдовства: подготовить в ячейку slot, выучить; book — книга: write — записать по правилам
   * (rank 0 — чары, иначе до этого ранга), curriculum — из учебной программы школы, extra — «Выучить заклинание» сверх счёта.
   * allTradition — для книжных классов при смене из листа показать всю традицию.
   */
  | { what: 'spell'; entryId: string; rank: number; text?: string; slot?: number | null; book?: 'write' | 'curriculum' | 'extra' | null; allTradition?: boolean }
  | { what: 'ritual'; text?: string }
  /** Заклинание для свитка или палочки ранга rank: любого обычая, свой — сверху. */
  | { what: 'scroll-spell'; rank: number; text?: string }
  /** Руны для окна «Настроить» оружия, доспеха или щита. */
  | { what: 'runes'; itemId: string }
  /** Спутники и их способности . */
  | { what: 'companion-animal' }
  | { what: 'companion-construct' }
  | { what: 'companion-eidolon' }
  | { what: 'companion-feat' }
  | { what: 'familiar-ability' }
  | { what: 'specific-familiar' }
) & {
  /** Поиск по описанию (полнотекстовый): только записи, где слова нашлись в названии или тексте. */
  search?: string;
};

export type BuildCommand =
  | { type: 'pick'; what: BasicKind; uuid: string }
  | { type: 'unpick'; what: BasicKind }
  /**
   * Повышение атрибута: нажатие включает и выключает. group — ancestry, ancestry-flaws, background, class, level-N.
   * slot — какая именно строка повышения (экран атрибутов как в Pathbuilder: у каждого повышения своя строка).
   */
  | { type: 'boost'; group: string; attribute: string; slot?: string | null }
  | { type: 'alternateBoosts'; value: boolean }
  /** Свободно обученный навык 1 уровня: key — имя навыка или «lore:<id>». */
  | { type: 'trainSkill'; key: string; value: boolean }
  /** Новое знание свободным выбором: «Знание кузнечного дела». */
  | { type: 'trainLore'; name: string }
  /** Переименовать знание : key — «lore:<id>». */
  | { type: 'renameLore'; key: string; name: string }
  /** Повышение навыка на уровне: key = null снимает выбор. */
  | { type: 'increaseSkill'; level: number; key: string | null }
  | { type: 'language'; slug: string; value: boolean }
  /** Черта в ячейку; uuid = null освобождает ячейку. */
  | { type: 'feat'; groupId: string; slotId: string; uuid: string | null }
  /** Черта вне ячеек — «выдал Ведущий» . */
  | { type: 'bonusFeat'; uuid: string }
  | { type: 'removeFeat'; itemId: string }
  /** Заново ответить на вопросы особенности или черты (при «Отмене» прежний выбор сохраняется!). */
  | { type: 'rechoose'; itemId: string; ruleIndex?: number }
  /** Безопасно выбрать или изменить конкретный выбор (при «Отмене» прежний выбор сохраняется). */
  | { type: 'pickChoice'; itemId: string; ruleIndex?: number }
  /** Очистить выбор и выданные им подпредметы, оставив саму особенность с пометкой «Не выбрано». */
  | { type: 'clearChoice'; itemId: string; ruleIndex?: number }
  | { type: 'level'; value: number }
  | { type: 'rename'; name: string }
  /** Свободный архетип у этого персонажа (на телефоне настройка своя у каждого). */
  | { type: 'freeArchetype'; value: boolean }
  /** Купить предмет из библиотеки за монеты персонажа; free — взять даром. spellUuid — заклинание свитка или палочки. */
  | { type: 'buy'; uuid: string; free?: boolean; spellUuid?: string | null }
  /** Убрать предмет; refund — вернуть за него монеты по полной цене. */
  | { type: 'sell'; itemId: string; refund?: boolean }
  /** Сколько у персонажа монет всего, в медных. */
  | { type: 'setCoins'; copper?: number; coins?: Wallet }
  | { type: 'customWeapon'; weapon: CustomWeapon }
  | { type: 'customEquipment'; item: CustomEquipment }
  /** Настроить руны, драгоценный материал и название оружия, доспеха или щита. */
  | { type: 'customizeItem'; itemId: string; customize: ItemCustomizeInput }
  /** Заклинание в запись колдовства: в репертуар (на ранге rank) или в книгу. */
  | { type: 'learnSpell'; entryId: string; uuid: string; rank?: number | null; extra?: boolean }
  | { type: 'forgetSpell'; itemId: string }
  /** Подготовить в ячейку известное (itemId) или из библиотеки (uuid); оба пустые — освободить. */
  | { type: 'prepareSpell'; entryId: string; rank: number; slot: number; itemId?: string | null; uuid?: string | null; fromTradition?: boolean }
  | { type: 'signatureSpell'; itemId: string; value: boolean }
  | { type: 'spellTradition'; entryId: string; tradition: string }
  | { type: 'addSpellEntry'; kind: 'prepared' | 'spontaneous' | 'focus' | 'innate'; tradition: string; ability?: string | null }
  | { type: 'setEntrySlots'; entryId: string; rank: number; max: number }
  | { type: 'removeSpellEntry'; entryId: string }
  | { type: 'classArchetype'; uuid: string | null }
  | { type: 'learnRitual'; uuid: string }
  | { type: 'addCompanion'; kind: CompanionKind; name?: string; subtypeUuid?: string | null; specificUuid?: string | null; stage?: CompanionStage; abilityUuids?: string[] }
  | { type: 'removeCompanion'; companionId: string }
  | { type: 'companionStage'; companionId: string; stage: CompanionStage }
  | { type: 'companionSubtype'; companionId: string; uuid: string }
  | { type: 'companionAbility'; companionId: string; uuid: string; enabled: boolean }
  | { type: 'toggleManifest'; companionId: string; value: boolean };

export interface BuildSettings {
  /** Строгий конструктор: недоступное взять нельзя . */
  strict: boolean;
}

// --- Мелочи ---

const ATTRIBUTES = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
const BOOST_LEVELS = [1, 5, 10, 15, 20] as const;
const BASIC_LABELS: Record<BasicKind, string> = { ancestry: 'Родословная', heritage: 'Наследие', background: 'Предыстория', class: 'Класс', deity: 'Божество' };
const RANK_LABELS = ['Не обучен', 'Обучен', 'Эксперт', 'Мастер', 'Легенда'];
const GROUP_ORDER = ['ancestry', 'class', 'archetype', 'skill', 'general', 'bonus'];
const GROUP_SLOT_LABELS: Record<string, string> = { ancestry: 'Черта родословной', class: 'Черта класса', archetype: 'Черта архетипа', skill: 'Черта навыка', general: 'Общая черта' };

const loc = (key: Any, data?: Any): string => (typeof key !== 'string' ? String(key ?? '') : data ? G.game.i18n.format(key, data) : G.game.i18n.localize(key));
const sluggify = (text: string): string => G.game?.pf2e?.system?.sluggify?.(text) ?? sluggifyText(text);
const slugOf = (item: Any): string => String(item?.slug ?? item?.system?.slug ?? sluggify(String(item?.name ?? '')));
const fail = (message: string): never => {
  throw new Error(message);
};

function skillSlugs(): string[] {
  return Object.keys(G.CONFIG.PF2E.skills ?? {});
}

function skillLabel(slug: string): string {
  const entry = G.CONFIG.PF2E.skills?.[slug];
  return loc(typeof entry === 'string' ? entry : (entry?.label ?? slug));
}

function attributeLabel(slug: string): string {
  return loc(G.CONFIG.PF2E.abilities?.[slug] ?? slug);
}

function languageLabel(slug: string): string {
  return loc(G.CONFIG.PF2E.languages?.[slug] ?? slug);
}

/** Наибольший ранг навыка, который можно получить повышением на этом уровне. */
function maxRankAt(level: number): number {
  return level >= 15 ? 4 : level >= 7 ? 3 : 2;
}

interface BuildFlags {
  /** Свободно обученные навыки 1 уровня. */
  trained: string[];
  /** Навыки 1 уровня, временно перекрытые автоматическим обучением (например, от архетипа): возвращаются при откате. */
  overlapped?: string[];
  /** Уровень → повышенный навык. */
  increases: Record<string, string>;
  /** Ранги без выборов игрока: что дают класс, предыстория и черты. */
  auto: Record<string, number>;
  /**
   * Ранги, выставленные мимо конструктора: персонаж из файла Foundry или собранный до конструктора.
   * Запоминаются при первом обращении конструктора и дальше считаются данностью — конструктор их не трогает.
   */
  base: Record<string, number>;
}

function flagsOf(actor: Any): BuildFlags {
  const raw = actor.flags?.lodge?.build ?? {};
  return {
    trained: Array.isArray(raw.trained) ? raw.trained.filter((item: Any) => typeof item === 'string') : [],
    overlapped: Array.isArray(raw.overlapped) ? raw.overlapped.filter((item: Any) => typeof item === 'string') : [],
    increases: raw.increases && typeof raw.increases === 'object' ? { ...raw.increases } : {},
    auto: raw.auto && typeof raw.auto === 'object' ? { ...raw.auto } : {},
    base: raw.base && typeof raw.base === 'object' ? { ...raw.base } : {},
  };
}

/** Монеты словами: 1525 → «15 зм 2 см 5 мм». */
export function coinsText(copper: number): string {
  const total = Math.max(0, Math.round(copper));
  const parts = [
    [Math.floor(total / 100), 'зм'],
    [Math.floor((total % 100) / 10), 'см'],
    [total % 10, 'мм'],
  ] as const;
  return parts.filter(([count]) => count > 0).map(([count, unit]) => `${count} ${unit}`).join(' ') || '0 зм';
}

function coinsOf(copper: number): { gp: number; sp: number; cp: number } {
  const total = Math.max(0, Math.round(copper));
  return { gp: Math.floor(total / 100), sp: Math.floor((total % 100) / 10), cp: total % 10 };
}

export type Wallet = { pp?: number; gp?: number; sp?: number; cp?: number };

/**
 * Ставит в кошельке ровно столько монет каждого достоинства: без размена и без пересчёта
 * в золотые — по правилам 1000 монет любого достоинства весят 1, и число монет важно само по себе.
 */
export async function setWallet(actor: Any, want: Wallet): Promise<void> {
  const coins = actor.inventory?.coins ?? {};
  const add: Record<string, number> = {};
  const remove: Record<string, number> = {};
  for (const key of ['pp', 'gp', 'sp', 'cp'] as const) {
    if (want[key] === undefined || want[key] === null) continue;
    const target = Math.max(0, Math.min(10_000_000, Math.trunc(Number(want[key]) || 0)));
    const have = Math.max(0, Math.trunc(Number(coins[key] ?? 0) || 0));
    if (target > have) add[key] = target - have;
    else if (target < have) remove[key] = have - target;
  }
  if (Object.keys(remove).length) await actor.inventory.removeCoins(remove, { byValue: false });
  if (Object.keys(add).length) await actor.inventory.addCoins(add);
}

function walletCopper(actor: Any): number {
  return Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
}

const isCoin = (item: Any): boolean => item.type === 'treasure' && (item.isCoinage === true || item.system?.stackGroup === 'coins');

/** Цена того, что лежит одной строкой (стопка стрел — за всю стопку), в медных. */
function stackCopper(item: Any): number {
  const price = Number(item.price?.value?.copperValue ?? 0) || 0;
  const per = Number(item.system?.price?.per ?? 1) || 1;
  const quantity = Number(item.system?.quantity ?? item.quantity ?? 1) || 1;
  return Math.round((price * quantity) / per);
}

const CUSTOM_DAMAGE_TYPES = ['bludgeoning', 'piercing', 'slashing', 'acid', 'cold', 'electricity', 'fire', 'sonic', 'force', 'mental', 'poison', 'spirit', 'vitality', 'void'];

function labelled(dictionary: Any, slugs: string[]): { slug: string; label: string }[] {
  return slugs.filter((slug) => slug in (dictionary ?? {})).map((slug) => ({ slug, label: loc(dictionary[slug]) }));
}

function equipmentView(actor: Any, catalog: BuilderCatalog | null): EquipmentBuildView {
  const items: Any[] = (actor.inventory?.contents ?? []).filter((item: Any) => !isCoin(item));
  const copper = walletCopper(actor);
  const attacks = (actor.itemTypes?.feat ?? [])
    .filter((item: Any) => item.flags?.lodge?.customAttack === true)
    .map((item: Any) => ({ itemId: String(item.id), name: String(item.name), text: String(item.flags.lodge.customText ?? '') }));
  const wallet = actor.inventory?.coins ?? {};
  const coinCount = (key: string): number => Math.max(0, Math.trunc(Number(wallet[key] ?? 0) || 0));
  return {
    copper,
    coinsText: coinsText(copper),
    coins: { pp: coinCount('pp'), gp: coinCount('gp'), sp: coinCount('sp'), cp: coinCount('cp') },
    items: items.map((item) => {
      const customizable = isCustomizableItem(item);
      return {
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        quantity: Number(item.system?.quantity ?? 1) || 1,
        type: String(item.type),
        priceText: stackCopper(item) > 0 ? coinsText(stackCopper(item)) : '—',
        custom: item.flags?.lodge?.custom === true,
        // Выданное бесплатно (клановый кинжал дварфа) за монеты не возвращается.
        refundable: stackCopper(item) > 0 && !item.flags?.pf2e?.grantedBy,
        customizable,
        customize: customizable ? itemCustomizeInfo(item, catalog) : null,
      };
    }),
    attacks,
    lists: {
      damageTypes: labelled(G.CONFIG.PF2E.damageTypes, CUSTOM_DAMAGE_TYPES),
      weaponGroups: labelled(G.CONFIG.PF2E.weaponGroups, Object.keys(G.CONFIG.PF2E.weaponGroups ?? {})).sort((a, b) => a.label.localeCompare(b.label, 'ru')),
      // Все признаки оружия системы: выбираются списком с поиском.
      weaponTraits: labelled(G.CONFIG.PF2E.weaponTraits, Object.keys(G.CONFIG.PF2E.weaponTraits ?? {})).sort((a, b) => a.label.localeCompare(b.label, 'ru')),
    },
  };
}

function pickOf(item: Any): BuildPick | null {
  if (!item) return null;
  return { itemId: item.id, uuid: item.sourceId ?? null, slug: slugOf(item), name: item.name, img: typeof item.img === 'string' ? item.img : null };
}

function loreItems(actor: Any): Any[] {
  return actor.itemTypes?.lore ?? [];
}

function loreKey(item: Any): string {
  return `lore:${item.id}`;
}

/** Знание, которое создал свободный выбор игрока, а не предыстория или черта. */
function isPickedLore(item: Any): boolean {
  return item.flags?.lodge?.buildPick === true;
}

/** Знание-заготовка от черты «Дополнительные знания» : его переименовывают в своё. */
function isFeatLore(item: Any): boolean {
  return typeof item.flags?.lodge?.featLore === 'string';
}

/** Черты, которые дают знание по выбору игрока без правила в данных системы. */
const LORE_FEATS = new Set(['additional-lore']);
export const LORE_PLACEHOLDER = 'Знание (переименуй)';

/** Ранг заготовки по тексту «Дополнительных знаний»: обучен, эксперт с 3, мастер с 7, легенда с 15 уровня. */
function featLoreRank(actor: Any): number {
  const level = Number(actor.level) || 1;
  return level >= 15 ? 4 : level >= 7 ? 3 : level >= 3 ? 2 : 1;
}

/** Конкретные названия Знаний для черт и посвящений, выдающих additional-lore без правила. */
const GRANTER_LORE_NAMES: Record<string, string> = {
  'pirate-dedication': 'Знание мореплавания',
  'viking-dedication': 'Знание мореплавания',
  'gladiator-dedication': 'Знание гладиаторских боёв',
  'dandy-dedication': 'Знание светских сплетен',
  'archaeologist-dedication': 'Знание археологии',
  'herbalist-dedication': 'Знание травоведения',
  'scout-dedication': 'Знание разведки',
};

/** Новая черта «Дополнительные знания» — в навыки заготовку знания; убранная черта уносит свою заготовку. */
async function syncFeatLore(actor: Any, newFeats: Set<string> | null): Promise<void> {
  const feats = (actor.itemTypes?.feat ?? []).filter((item: Any) => LORE_FEATS.has(slugOf(item)));
  const ids = new Set(feats.map((item: Any) => item.id));
  const stale = loreItems(actor).filter((item) => isFeatLore(item) && !ids.has(item.flags.lodge.featLore)).map((item) => item.id);
  if (stale.length) await actor.deleteEmbeddedDocuments('Item', stale);
  if (!newFeats) return;
  const sources: Json[] = [];
  const names = new Set(loreItems(actor).map((item) => item.name));
  for (const feat of feats) {
    if (!newFeats.has(feat.id) || loreItems(actor).some((item) => item.flags?.lodge?.featLore === feat.id)) continue;
    // Выдана чертой, которая сама называет знание и даёт его правилом («Знания тэнгу» → «Знание тэнгу»):
    // это знание уже есть в навыках, заготовка была бы лишней.
    const granter = actor.items.get(feat.flags?.pf2e?.grantedBy?.id ?? '');
    if ((granter?.system?.rules ?? []).some((rule: Any) => typeof rule?.path === 'string' && /^system\.skills\.[\w-]+-lore(?:\.rank)?$/.test(rule.path))) continue;
    const granterSlug = granter ? slugOf(granter) : '';
    const baseName = GRANTER_LORE_NAMES[granterSlug] ?? LORE_PLACEHOLDER;
    let name = baseName;
    for (let n = 2; names.has(name); n++) name = `${baseName} ${n}`;
    names.add(name);
    sources.push({ type: 'lore', name, img: 'systems/pf2e/icons/default-icons/lore.svg', system: { proficient: { value: featLoreRank(actor) } }, flags: { lodge: { featLore: feat.id } } });
  }
  if (sources.length) await actor.createEmbeddedDocuments('Item', sources);
}

function isBackgroundLore(item: Any): boolean {
  return typeof item.flags?.lodge?.backgroundLore === 'string';
}

// --- Навыки ---

/** Сколько навыков игрок обучает на 1 уровне сам: «N + модификатор Интеллекта» класса плюс совпадения класса и предыстории. */
function trainedAllowed(actor: Any): number {
  const cls = actor.class;
  if (!cls) return 0;
  // Каждый источник, который сам обучает навыку: класс (данные и его правила — Природа следопыта), предыстория,
  // навык божества жреца и чемпиона, черты и особенности («Эльфийские знания»: Аркана и Природа).
  // По правилам (Player Core) навык, которому обучили дважды, заменяется любым другим навыком на выбор:
  // каждый повтор — ещё один свободный навык.
  const grants: string[] = [...(cls.system.trainedSkills?.value ?? []), ...(actor.background?.system?.trainedSkills?.value ?? []), ...deitySkills(actor), ...ruleTrainedSkills(actor)];
  const counts = new Map<string, number>();
  for (const slug of grants) if (typeof slug === 'string') counts.set(slug, (counts.get(slug) ?? 0) + 1);
  let overlap = 0;
  for (const count of counts.values()) overlap += Math.max(0, count - 1);
  const intelligence = Number(actor.abilities?.int?.mod ?? 0) || 0;
  return Math.max(0, (Number(cls.system.trainedSkills?.additional ?? 0) || 0) + intelligence + overlap);
}

/**
 * Навыки, которым обучают правила предметов персонажа: «повысить ранг навыка до обученного»
 * (класс, особенности, черты, наследие). Навык из выбора («Акробатика или Атлетика» воина) — по ответу.
 */
function ruleTrainedSkills(actor: Any): string[] {
  const skills = G.CONFIG.PF2E.skills ?? {};
  const result: string[] = [];
  let options: Set<string> | null = null;
  for (const item of actor.items?.contents ?? []) {
    if (!['class', 'feat', 'heritage', 'ancestry', 'background'].includes(item.type)) continue;
    // Дедуплицируем навыки внутри одного предмета: дубль в «Природном навыке» не должен дарить фальшивый +1 слот!
    const seenInItem = new Set<string>();
    for (const rule of item.rules ?? []) {
      if (rule?.key !== 'ActiveEffectLike' || rule.mode !== 'upgrade' || rule.ignored) continue;
      if (Number(rule.value) !== 1) continue;
      let path = String(rule.path ?? '');
      try {
        if (path.includes('{') && typeof rule.resolveInjectedProperties === 'function') path = String(rule.resolveInjectedProperties(path));
      } catch {
        continue;
      }
      const slug = /^system\.skills\.([a-z-]+)\.rank$/.exec(path)?.[1];
      if (!slug || !(slug in skills) || seenInItem.has(slug)) continue;
      try {
        options ??= new Set<string>(actor.getRollOptions?.() ?? []);
        if (rule.predicate?.length && typeof rule.predicate.test === 'function' && !rule.predicate.test(options)) continue;
      } catch {
        // условие не проверить — считаем, что правило действует
      }
      seenInItem.add(slug);
      result.push(slug);
    }
  }
  return result;
}

/** Навыки, которые получили только улучшение (value >= 2, например Медик/Акробат/Борец) — БЕЗ отдельного обучения rank=1. */
function ruleUpgradeOnlySkills(actor: Any): Set<string> {
  const skills = G.CONFIG.PF2E.skills ?? {};
  const trainedSet = new Set<string>([
    ...(actor.class?.system?.trainedSkills?.value ?? []),
    ...(actor.background?.system?.trainedSkills?.value ?? []),
    ...deitySkills(actor),
    ...ruleTrainedSkills(actor),
  ]);
  const upgradeOnly = new Set<string>();
  let options: Set<string> | null = null;
  for (const item of actor.items?.contents ?? []) {
    if (!['class', 'feat', 'heritage', 'ancestry', 'background'].includes(item.type)) continue;
    for (const rule of item.rules ?? []) {
      if (rule?.key !== 'ActiveEffectLike' || rule.mode !== 'upgrade' || rule.ignored) continue;
      if (!(Number(rule.value) >= 2)) continue;
      let path = String(rule.path ?? '');
      try {
        if (path.includes('{') && typeof rule.resolveInjectedProperties === 'function') path = String(rule.resolveInjectedProperties(path));
      } catch {
        continue;
      }
      const slug = /^system\.skills\.([a-z-]+)\.rank$/.exec(path)?.[1];
      if (!slug || !(slug in skills) || trainedSet.has(slug)) continue;
      try {
        options ??= new Set<string>(actor.getRollOptions?.() ?? []);
        if (rule.predicate?.length && typeof rule.predicate.test === 'function' && !rule.predicate.test(options)) continue;
      } catch {
        // ignore
      }
      upgradeOnly.add(slug);
    }
  }
  return upgradeOnly;
}

/** Классы и посвящения, которым божество даёт свой навык обученным (Player Core: жрец; Player Core 2: чемпион). */
const DEITY_SKILL_CLASSES = new Set(['cleric', 'champion']);
const DEITY_SKILL_DEDICATIONS = new Set(['cleric-dedication', 'champion-dedication']);

/**
 * Навык божества, которым жрец и чемпион (или их посвящения) обучены сами.
 */
function deitySkills(actor: Any): string[] {
  const hasClass = DEITY_SKILL_CLASSES.has(String(actor.class?.slug ?? ''));
  const hasDed = ((actor.itemTypes?.feat ?? []) as Any[]).some((f) => DEITY_SKILL_DEDICATIONS.has(slugOf(f)));
  if (!hasClass && !hasDed) return [];
  const skills: unknown = actor.deity?.system?.skill;
  const list = (Array.isArray(skills) ? skills : typeof skills === 'string' ? [skills] : []).filter((slug): slug is string => typeof slug === 'string' && slug in (G.CONFIG.PF2E.skills ?? {}));
  return list.length === 1 ? list : [];
}

function increaseLevels(actor: Any): number[] {
  const levels: number[] = actor.class?.system?.skillIncreaseLevels?.value ?? [];
  return [...new Set(levels)].filter((level) => level <= actor.level).sort((a, b) => a - b);
}

/**
 * Приводит ранги навыков в данных персонажа в соответствие с выборами игрока.
 * Ранги «без выборов» берутся с пробной копии, у которой свои ранги обнулены: так видно, что дают класс,
 * предыстория и правила черт. Вызывается после каждой команды конструктора.
 */
export async function reconcileBuild(actor: Any): Promise<void> {
  if (actor.type !== 'character') return;
  await syncBackgroundLore(actor, false);
  await syncFeatLore(actor, null);
  await syncClassSpellcasting(actor);
  const flags = flagsOf(actor);
  // Конструктор видит этого персонажа впервые: то, что в нём уже выставлено, берём как данность.
  const adopting = actor.flags?.lodge?.build === undefined;
  const slugs = skillSlugs();
  const lores = loreItems(actor);

  const clone = actor.clone({ system: { skills: Object.fromEntries(slugs.map((slug) => [slug, { rank: 0 }])) } }, { keepId: true });
  const auto: Record<string, number> = {};
  for (const slug of slugs) auto[slug] = Number(clone.system.skills?.[slug]?.rank ?? 0) || 0;
  for (const lore of lores) auto[loreKey(lore)] = isPickedLore(lore) ? 0 : isFeatLore(lore) ? featLoreRank(actor) : 1;
  // Что ставит сама система (без навыка божества): выше этого ранг записывается в данные персонажа.
  const systemAuto: Record<string, number> = { ...auto };
  for (const slug of deitySkills(actor)) auto[slug] = Math.max(auto[slug] ?? 0, 1);

  const known = new Set([...slugs, ...lores.map((lore: Any) => loreKey(lore))]);
  const base: Record<string, number> = {};
  if (adopting) {
    for (const slug of slugs) {
      const rank = Number(actor._source.system.skills?.[slug]?.rank ?? 0) || 0;
      if (rank > (auto[slug] ?? 0)) base[slug] = rank;
    }
    for (const lore of lores) {
      const rank = Number(lore.system?.proficient?.value ?? 0) || 0;
      if (rank > (auto[loreKey(lore)] ?? 0)) base[loreKey(lore)] = rank;
    }
  } else {
    for (const [key, rank] of Object.entries(flags.base)) if (known.has(key) && Number(rank) > (auto[key] ?? 0)) base[key] = Number(rank);
  }
  const upgradeOnly = ruleUpgradeOnlySkills(actor);
  const floor = (key: string): number => Math.max(auto[key] ?? 0, base[key] ?? 0);
  // Честное перекрытие — только обучение 1-го ранга (НЕ посвящения-апгрейды вроде Медика/Акробата!).
  const isOverlapping = (key: string): boolean => !upgradeOnly.has(key) && floor(key) > 0;
  // Навыки 1-го уровня, временно перекрытые архетипом/чертой, сохраняются в overlapped и возвращаются при откате!
  const prevOverlapped = (flags.overlapped ?? []).filter((key) => known.has(key));
  const nextTrained: string[] = [];
  const nextOverlapped: string[] = [];
  for (const key of flags.trained) {
    if (!known.has(key)) continue;
    if (isOverlapping(key)) {
      if (!nextOverlapped.includes(key)) nextOverlapped.push(key);
    } else if (!nextTrained.includes(key)) {
      nextTrained.push(key);
    }
  }
  const allowedLimit = trainedAllowed(actor);
  const increasedKeys = new Set(Object.values(flags.increases));
  for (const key of prevOverlapped) {
    if (isOverlapping(key)) {
      if (!nextOverlapped.includes(key)) nextOverlapped.push(key);
    } else if (!nextTrained.includes(key) && (nextTrained.length < allowedLimit || increasedKeys.has(key))) {
      nextTrained.push(key);
    }
  }
  const trained = nextTrained;
  const overlapped = nextOverlapped;
  const increases: Record<string, string> = {};
  for (const [level, key] of Object.entries(flags.increases)) if (known.has(key)) increases[level] = key;

  const desired: Record<string, number> = {};
  for (const key of known) desired[key] = floor(key);
  for (const key of trained) desired[key] = Math.max(desired[key] ?? 0, 1);
  for (const level of increaseLevels(actor)) {
    const key = increases[String(level)];
    if (!key) continue;
    // Для upgrade-only навыка (Медик/Акробат) повышение считается от ранга 1 (до апгрейда).
    const curRank = desired[key] ?? 0;
    desired[key] = Math.min(4, Math.min(maxRankAt(level), curRank + 1));
  }

  const changes: Json = {};
  for (const slug of slugs) {
    const want = (desired[slug] ?? 0) > (systemAuto[slug] ?? 0) ? desired[slug]! : 0;
    const have = Number(actor._source.system.skills?.[slug]?.rank ?? 0) || 0;
    if (want !== have) changes[`system.skills.${slug}.rank`] = want;
  }
  const next: BuildFlags = { trained, ...(overlapped.length ? { overlapped } : {}), increases, auto, base };
  // Целиком, а не слиянием: иначе убранные ключи остались бы в данных.
  if (JSON.stringify(next) !== JSON.stringify(actor.flags?.lodge?.build ?? null)) changes['flags.lodge.build'] = G._replace(G.foundry.utils.deepClone(next));
  if (Object.keys(changes).length) await actor.update(changes);

  const loreUpdates = lores
    .map((lore: Any) => ({ _id: lore.id, 'system.proficient.value': Math.max(1, desired[loreKey(lore)] ?? 1) }))
    .filter((update: Any) => update['system.proficient.value'] !== Number(actor.items.get(update._id)?.system?.proficient?.value ?? 0));
  if (loreUpdates.length) await actor.updateEmbeddedDocuments('Item', loreUpdates);
}

/**
 * Ранги навыков «как в файле» (импорт из Pathbuilder): раскладывает их на выборы конструктора —
 * свободные навыки 1 уровня, повышения по уровням (с пределом ранга на уровне); что не уложилось,
 * остаётся «как есть» (base). Ключ навыка — служебное имя или «lore:<id>».
 */
export async function adoptSkillRanks(actor: Any, targets: Record<string, number>): Promise<void> {
  // Сперва конструктор считает, что даёт сам класс, предыстория и черты.
  await actor.update({ 'flags.lodge.build': G._replace({ trained: [], increases: {}, auto: {}, base: {} }) });
  await reconcileBuild(actor);
  const flags = flagsOf(actor);
  const lores = loreItems(actor);
  const current: Record<string, number> = {};
  const keys = [...skillSlugs(), ...lores.map((lore) => loreKey(lore))];
  for (const key of keys) current[key] = key.startsWith('lore:') ? (isPickedLore(actor.items.get(key.slice(5))) ? 0 : 1) : (flags.auto[key] ?? 0);
  const trained: string[] = [];
  let allowed = trainedAllowed(actor);
  // Навыки, которые надо обучить, — от самых высоких рангов: так повышения уровней достанутся тем, кому нужнее.
  const order = keys.filter((key) => (targets[key] ?? 0) > 0).sort((a, b) => (targets[b] ?? 0) - (targets[a] ?? 0));
  for (const key of order) {
    if (allowed <= 0) break;
    if ((current[key] ?? 0) === 0) {
      trained.push(key);
      current[key] = 1;
      allowed--;
    }
  }
  const increases: Record<string, string> = {};
  for (const level of increaseLevels(actor)) {
    const candidates = keys.filter((key) => (current[key] ?? 0) < (targets[key] ?? 0) && (current[key] ?? 0) >= 1 && (current[key] ?? 0) + 1 <= maxRankAt(level));
    const untrained = keys.filter((key) => (current[key] ?? 0) === 0 && (targets[key] ?? 0) > 0);
    const key = candidates.sort((a, b) => (targets[b]! - current[b]!) - (targets[a]! - current[a]!))[0] ?? untrained[0];
    if (!key) continue;
    increases[String(level)] = key;
    current[key] = (current[key] ?? 0) + 1;
  }
  const base: Record<string, number> = {};
  for (const key of keys) if ((targets[key] ?? 0) > (current[key] ?? 0)) base[key] = targets[key]!;
  await actor.update({ 'flags.lodge.build': G._replace({ trained, increases, auto: flags.auto, base }) });
  await reconcileBuild(actor);
}

/**
 * Знания от предыстории: система их в лист не кладёт. Создаём, когда предысторию выбрали в конструкторе
 * (create), убираем при её смене. У персонажа из файла знания уже записаны — там ничего не создаём.
 */
async function syncBackgroundLore(actor: Any, create: boolean): Promise<void> {
  const background = actor.background;
  const wanted: string[] = background?.system?.trainedSkills?.lore ?? [];
  const existing = loreItems(actor).filter((item) => isBackgroundLore(item));
  const stale = existing.filter((item) => item.flags.lodge.backgroundLore !== background?.id).map((item) => item.id);
  if (stale.length) await actor.deleteEmbeddedDocuments('Item', stale);
  if (!background || !create) return;
  const have = new Set(loreItems(actor).map((item) => item.name));
  const sources = wanted
    .filter((name) => typeof name === 'string' && name.trim() && !have.has(name))
    .map((name) => ({ type: 'lore', name, img: 'systems/pf2e/icons/default-icons/lore.svg', system: { proficient: { value: 1 } }, flags: { lodge: { backgroundLore: background.id } } }));
  if (sources.length && !existing.some((item) => item.flags.lodge.backgroundLore === background.id)) await actor.createEmbeddedDocuments('Item', sources);
}

// --- Предпосылки ---

function prerequisiteContext(actor: Any, catalog: BuilderCatalog | null): PrerequisiteContext {
  const have = new Set<string>();
  for (const item of actor.items.contents) {
    if (['feat', 'heritage', 'ancestry', 'class', 'background', 'action', 'deity', 'spell'].includes(item.type)) have.add(slugOf(item));
  }
  const lores = loreItems(actor);
  // Знания от правил черт («Знания тэнгу» → «tengu-lore») предмета-знания не имеют — они только в навыках системы.
  const ruleLores = (Object.entries(actor.system.skills ?? {}) as [string, Any][])
    .filter(([slug, data]) => slug.endsWith('-lore') && !data?.itemId)
    .map(([slug, data]) => ({ slug, rank: Number(data?.rank ?? 0) || 0 }));
  const loreRank = (slug: string): number => {
    if (slug === 'lore') return Math.max(0, ...lores.map((item) => Number(item.system?.proficient?.value ?? 0) || 0), ...ruleLores.map((item) => item.rank));
    const found = lores.find((item) => slugOf(item) === slug || sluggify(item.name) === slug);
    if (found) return Number(found.system?.proficient?.value ?? 0) || 0;
    return ruleLores.find((item) => item.slug === slug)?.rank ?? 0;
  };
  const entries: Any[] = actor.spellcasting?.contents ?? [];
  const traditions = new Set<string>();
  let slots = false;
  for (const entry of entries) {
    const tradition = entry.tradition ?? entry.system?.tradition?.value;
    if (typeof tradition === 'string' && tradition) traditions.add(tradition);
    if (['prepared', 'spontaneous'].includes(entry.category ?? entry.system?.prepared?.value)) slots = true;
  }
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const traditionFromFeats = (pred: (f: Any) => boolean): string | null => {
    for (const f of feats) {
      if (!pred(f)) continue;
      const text = JSON.stringify(f._source?.system?.rules ?? []);
      const m = /spellcasting:tradition:(arcane|divine|occult|primal)|bloodline:tradition:(arcane|divine|occult|primal)|"tradition"\s*:\s*"(arcane|divine|occult|primal)"/.exec(text);
      if (m) return m[1] ?? m[2] ?? m[3] ?? null;
    }
    return null;
  };
  const bloodlineTradition = traditionFromFeats((f) => String(f.slug ?? '').startsWith('bloodline-'));
  const patronTradition = traditionFromFeats((f) => /patron/i.test(String(f.slug ?? '')) || /patron/i.test(String(f.name ?? '')));
  const eidolonTradition = traditionFromFeats((f) => /eidolon/i.test(String(f.slug ?? '')) || /eidolon/i.test(String(f.name ?? '')));
  const classHpRaw = Number(actor.class?.system?.hp ?? 0);
  const classHp = actor.class && classHpRaw > 0 ? classHpRaw : null;
  const masterCompanions = listMasterCompanions(G.game?.actors?.contents ?? [], actor.id);
  const hasFamiliar = masterCompanions.some((c) => c.kind === 'familiar') || feats.some((f) => /familiar/i.test(slugOf(f)));
  const hasCompanion = masterCompanions.some((c) => c.kind === 'animal' || c.kind === 'construct' || c.kind === 'eidolon') || feats.some((f) => /^(animal-companion|beastmaster-dedication|cavalier-dedication|undead-master-dedication|mammoth-lord-dedication)$/.test(slugOf(f)));
  const hasRitual = ((actor.itemTypes?.spell ?? []) as Any[]).some((s) => Boolean(s.isRitual));
  const hasSpellcastingClassFeature = entries.some((e) => Boolean(e.flags?.lodge?.classCasting) && ['prepared', 'spontaneous'].includes(String(e.system?.prepared?.value ?? '')));
  const proficiencies = actor.system.proficiencies ?? {};
  const known = catalog?.slugs() ?? null;
  return {
    level: actor.level,
    skillRank: (slug) => (slug === 'lore' || slug.endsWith('-lore') ? loreRank(slug) : Number(actor.system.skills?.[slug]?.rank ?? 0) || 0),
    bestSkillRank: () => Math.max(0, ...skillSlugs().map((slug) => Number(actor.system.skills?.[slug]?.rank ?? 0) || 0)),
    attribute: (slug) => Number(actor.abilities?.[slug]?.mod ?? 0) || 0,
    proficiency: (slug) => {
      if (slug === 'perception') return Number(actor.system.perception?.rank ?? 0) || 0;
      if (['fortitude', 'reflex', 'will'].includes(slug)) return Number(actor.system.saves?.[slug]?.rank ?? 0) || 0;
      if (slug in (proficiencies.defenses ?? {})) return Number(proficiencies.defenses[slug]?.rank ?? 0) || 0;
      if (slug in (proficiencies.attacks ?? {})) return Number(proficiencies.attacks[slug]?.rank ?? 0) || 0;
      if (slug === 'spellcasting') return Number(proficiencies.spellcasting?.rank ?? 0) || 0;
      return null;
    },
    has: (slug) => have.has(slug),
    knows: (slug) => Boolean(known?.has(slug)),
    // Признаки персонажа: родословная, «считается как», освящение (святой, нечестивый) — всё, что система отдаёт как self:trait.
    traits: new Set<string>([...(actor.traits ?? []), ...(actor.system.details?.ancestry?.countsAs ?? []), ...selfTraits(actor)].map(String)),
    senses: new Set<string>((actor.system.perception?.senses ?? []).map((sense: Any) => String(sense.type))),
    spellcasting: { slots, focus: (Number(actor.system.resources?.focus?.max ?? 0) || 0) > 0, any: entries.length > 0, traditions },
    classHp,
    bloodlineTradition,
    patronTradition,
    eidolonTradition,
    hasFamiliar,
    hasCompanion,
    hasRitual,
    hasSpellcastingClassFeature,
    deity: actor.deity ? slugOf(actor.deity) : null,
  };
}

function selfTraits(actor: Any): string[] {
  try {
    return (actor.getRollOptions?.() ?? []).filter((option: string) => option.startsWith('self:trait:')).map((option: string) => option.slice('self:trait:'.length));
  } catch {
    return [];
  }
}

function checkEntry(entry: CatalogEntry, context: PrerequisiteContext): PrerequisiteView[] {
  return entry.prerequisites.map((item) => ({ text: item.text, status: checkPrerequisite(item.en, context) }));
}

/** Записи каталога для черт, которые уже есть у персонажа: по ним проверяются предпосылки и правило посвящений. */
function takenEntries(actor: Any, catalog: BuilderCatalog | null): Map<string, CatalogEntry> {
  const uuids = [...new Set((actor.itemTypes.feat as Any[]).map((feat) => feat.sourceId).filter((uuid): uuid is string => typeof uuid === 'string'))];
  const map = new Map<string, CatalogEntry>();
  if (!catalog || uuids.length === 0) return map;
  for (const entry of catalog.list({ kind: 'feat', uuids })) map.set(entry.uuid, entry);
  return map;
}

/** Индекс «дополнительных черт» из журнала Archetypes (88 страниц): dedicationUuid -> [{ uuid, level }]. */
let additionalFeatsCache: Map<string, { uuid: string; level: number }[]> | null = null;
function additionalFeatsIndex(): Map<string, { uuid: string; level: number }[]> {
  if (additionalFeatsCache) return additionalFeatsCache;
  const map = new Map<string, { uuid: string; level: number }[]>();
  try {
    let journal = G.fromUuidSync?.('Compendium.pf2e.journals.JournalEntry.vx5FGEG34AxI2dow');
    if (!journal) {
      const journals = G.game?.packs?.get?.('pf2e.journals');
      const entries = [...(journals?.index?.values?.() ?? journals?.index ?? [])];
      const entry = entries.find((e: Any) => /archetype|архетип/i.test(String(e?.name ?? e?.name_en ?? '')));
      if (entry?.uuid) journal = G.fromUuidSync?.(entry.uuid);
    }
    const rawPages = journal?.pages;
    const pages: Any[] = Array.isArray(rawPages) ? rawPages : [...(rawPages?.values?.() ?? rawPages ?? [])];
    for (const page of pages) {
      const content = String(page?.text?.content ?? '');
      // В переведённом журнале заголовок «Дополнительные способности:», в английском — «Additional Feats:».
      const addMatch = /(?:Additional Feats|Дополнительные способности|Дополнительные черты)[\s\S]*?(?:<h2|$)/i.exec(content);
      if (!addMatch) continue;
      // Первая ссылка в заголовке <h2> — это сама черта посвящения.
      const dedMatch = /<h2[^>]*>\s*@UUID\[(Compendium\.pf2e\.feats-srd\.Item\.[^\]]+)\]/i.exec(content);
      if (!dedMatch) continue;
      const dedUuid = dedMatch[1]!;
      const list: { uuid: string; level: number }[] = [];
      let curLevel = 2;
      const tokenRe = /<strong>\s*(\d+)(?:-й|st|nd|rd|th)?:?\s*<\/strong>|@UUID\[(Compendium\.pf2e\.feats-srd\.Item\.[^\]]+)\]/gi;
      let m: RegExpExecArray | null;
      while ((m = tokenRe.exec(addMatch[0]))) {
        if (m[1]) curLevel = Number(m[1]) || curLevel;
        else if (m[2] && m[2] !== dedUuid) list.push({ uuid: m[2], level: curLevel });
      }
      if (list.length) map.set(dedUuid, list);
    }
  } catch {
    // ignore if journal not loaded yet
  }
  if (map.size > 0) additionalFeatsCache = map;
  return map;
}

/** Официальные исключения из правила «Одно посвящение за раз» (PF2e Remaster / Lost Omens). */
const DEDICATION_REQUIRED_COUNT: Record<string, number> = {
  'juggler-dedication': 1,
};
const DEDICATION_ALLOW_EARLY: Record<string, string[]> = {
  'eagle-knight-dedication': ['golden-legionnaire-dedication', 'steel-falcon-dedication', 'twilight-talon-dedication'],
  'familiar-master-dedication': ['familiar-sage-dedication'],
  'magaambyan-attendant-dedication': ['halcyon-speaker-dedication'],
  'spellshot-dedication': ['beast-gunner-dedication'],
  'snarecrafter-dedication': ['trapsmith-dedication'],
  'student-of-perfection-dedication': ['jalmeri-heavenseeker-dedication'],
  'jalmeri-heavenseeker-dedication': ['student-of-perfection-dedication'],
};

/**
 * «Одно посвящение за раз»: транзитивный зачёт всех черт архетипа (включая многошаговые вроде
 * Breadth / Expert / Master / Advanced), подсчёт повторно взятых экземпляров, учёт Additional Feats
 * и официальных исключений.
 */
const dedicationBelongCache = new WeakMap<BuilderCatalog, Map<string, Set<string>>>();
let allArchCatalogCache: WeakMap<BuilderCatalog, CatalogEntry[]> = new WeakMap();

function getArchCatalogEntries(catalog: BuilderCatalog): CatalogEntry[] {
  const cached = allArchCatalogCache.get(catalog);
  if (cached) return cached;
  const list = catalog.list({ kind: 'feat', categories: ['class', 'skill'], traits: ['archetype'] });
  allArchCatalogCache.set(catalog, list);
  return list;
}

function getBelongSetForDedication(dedication: CatalogEntry, catalog: BuilderCatalog | null, fallbackEntries: CatalogEntry[]): Set<string> {
  if (catalog) {
    let perCat = dedicationBelongCache.get(catalog);
    if (!perCat) {
      perCat = new Map();
      dedicationBelongCache.set(catalog, perCat);
    }
    const cached = perCat.get(dedication.uuid);
    if (cached) return cached;
  }
  const addIndex = additionalFeatsIndex();
  const allArch = catalog ? getArchCatalogEntries(catalog) : fallbackEntries;
  const dedNameLower = dedication.nameEn.toLowerCase();
  const belongUuids = new Set<string>();
  const belongNames = new Set<string>();

  for (const addItem of addIndex.get(dedication.uuid) ?? []) belongUuids.add(addItem.uuid);
  for (const e of allArch) {
    if (e.uuid === dedication.uuid) continue;
    if (e.prerequisites.some((p) => p.en.toLowerCase().includes(dedNameLower))) {
      belongUuids.add(e.uuid);
      belongNames.add(e.nameEn.toLowerCase());
    }
  }
  for (let iter = 0; iter < 4; iter++) {
    let added = false;
    for (const e of allArch) {
      if (e.uuid === dedication.uuid || belongUuids.has(e.uuid)) continue;
      if (e.prerequisites.some((p) => {
        const low = p.en.toLowerCase();
        for (const bn of belongNames) if (low.includes(bn)) return true;
        return false;
      })) {
        belongUuids.add(e.uuid);
        belongNames.add(e.nameEn.toLowerCase());
        added = true;
      }
    }
    if (!added) break;
  }
  if (catalog) dedicationBelongCache.get(catalog)!.set(dedication.uuid, belongUuids);
  return belongUuids;
}

function dedicationLock(actor: Any, taken: Map<string, CatalogEntry>, catalog: BuilderCatalog | null, candidateSlug?: string): { name: string; missing: number } | null {
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const entries = [...taken.values()];
  const dedEntries = entries.filter((entry) => entry.traits.includes('dedication'));
  if (!dedEntries.length) return null;

  for (const dedication of dedEntries) {
    // Посвящение, выданное наследием Древнего эльфа, не блокирует выбор других посвящений (по правилам Ancient Elf).
    const dedFeatDoc = feats.find((f) => f.sourceId === dedication.uuid);
    const granter = dedFeatDoc?.flags?.pf2e?.grantedBy?.id ? actor.items.get(dedFeatDoc.flags.pf2e.grantedBy.id) : null;
    if (granter && slugOf(granter) === 'ancient-elf') continue;

    const dedSlug = dedication.slug ?? '';
    // Разрешённое раннее парное посвящение (например, Магаамбийский послушник → Говорящий на Халкионе).
    if (candidateSlug && dedSlug && DEDICATION_ALLOW_EARLY[dedSlug]?.includes(candidateSlug)) continue;
    // Особое правило для клятв Кавалера.
    if (dedSlug === 'cavalier-dedication' && feats.some((f) => slugOf(f) === 'cavaliers-pledge')) continue;

    const req = (dedSlug ? DEDICATION_REQUIRED_COUNT[dedSlug] : undefined) ?? 2;
    const belongUuids = getBelongSetForDedication(dedication, catalog, entries);

    // Считаем фактические экземпляры черт на актёре (повторно взятые считаются отдельно!).
    const dedId = dedFeatDoc?.id ?? null;
    let count = 0;
    for (const feat of feats) {
      if (dedId && (feat.id === dedId || feat.flags?.pf2e?.grantedBy?.id === dedId)) continue;
      if (typeof feat.sourceId === 'string' && belongUuids.has(feat.sourceId)) count++;
    }
    if (count < req) return { name: dedication.name, missing: req - count };
  }
  return null;
}

// --- Вид ---

function boostGroups(actor: Any): BoostGroupView[] {
  const groups: BoostGroupView[] = [];
  const build = actor.system.build?.attributes;
  if (!build) return groups;
  const slotsOf = (value: Any): BoostSlotView[] =>
    Object.entries(value ?? {})
      .filter(([, slot]: [string, Any]) => Array.isArray(slot?.value) && slot.value.length > 0)
      .map(([key, slot]: [string, Any]) => ({ key, options: [...slot.value], selected: slot.selected ?? (slot.value.length === 1 ? slot.value[0] : null), locked: slot.value.length === 1 }));
  const slotGroup = (id: string, label: string, slots: BoostSlotView[], flaw = false): BoostGroupView => ({ id, label, kind: 'slots', flaw, level: 1, slots, allowed: slots.length, selected: slots.map((slot) => slot.selected).filter((item): item is string => Boolean(item)), remaining: slots.filter((slot) => !slot.selected).length });

  const ancestry = actor.ancestry;
  if (ancestry) {
    const alternate: string[] | null = ancestry.system.alternateAncestryBoosts ?? null;
    if (alternate) {
      groups.push({ id: 'ancestry', label: `Родословная: ${ancestry.name} — два любых`, kind: 'free', flaw: false, level: 1, slots: [], allowed: 2, selected: [...alternate], remaining: Math.max(0, 2 - alternate.length) });
    } else {
      groups.push(slotGroup('ancestry', `Родословная: ${ancestry.name}`, slotsOf(ancestry.system.boosts)));
      const flaws = slotsOf(ancestry.system.flaws);
      if (flaws.length) groups.push(slotGroup('ancestry-flaws', `Изъян родословной: ${ancestry.name}`, flaws, true));
    }
  }
  if (actor.background) groups.push(slotGroup('background', `Предыстория: ${actor.background.name}`, slotsOf(actor.background.system.boosts)));
  if (actor.class) {
    const options: string[] = actor.class.system.keyAbility?.value ?? [];
    const selected: string | null = actor.class.system.keyAbility?.selected ?? null;
    if (options.length) groups.push(slotGroup('class', `Ключевой атрибут: ${actor.class.name}`, [{ key: 'key', options: [...options], selected, locked: options.length === 1 }]));
  }
  for (const level of BOOST_LEVELS) {
    if (level > actor.level) continue;
    const selected: string[] = [...(build.boosts?.[level] ?? [])];
    const allowed = Number(build.allowedBoosts?.[level] ?? 0) || 0;
    if (allowed === 0 && selected.length === 0) continue;
    groups.push({ id: `level-${level}`, label: level === 1 ? 'Четыре свободных повышения' : `Повышения ${level} уровня`, kind: 'free', flaw: false, level, slots: [], allowed, selected, remaining: Math.max(0, allowed - selected.length) });
  }
  return groups;
}

function skillsView(actor: Any): BuildView['skills'] {
  const flags = flagsOf(actor);
  const increasesBy = (key: string): number[] =>
    Object.entries(flags.increases)
      .filter(([level, value]) => value === key && Number(level) <= actor.level)
      .map(([level]) => Number(level))
      .sort((a, b) => a - b);
  const list: SkillBuildView[] = skillSlugs().map((slug) => {
    const rank = Number(actor.system.skills?.[slug]?.rank ?? 0) || 0;
    return { key: slug, label: skillLabel(slug), rank, rankLabel: RANK_LABELS[rank] ?? String(rank), auto: Math.max(flags.auto[slug] ?? 0, flags.base[slug] ?? 0), lore: false, picked: flags.trained.includes(slug), increases: increasesBy(slug) };
  });
  for (const lore of loreItems(actor)) {
    const key = loreKey(lore);
    const rank = Number(lore.system?.proficient?.value ?? 0) || 0;
    list.push({ key, label: lore.name, rank, rankLabel: RANK_LABELS[rank] ?? String(rank), auto: Math.max(isPickedLore(lore) ? 0 : isFeatLore(lore) ? featLoreRank(actor) : 1, flags.base[key] ?? 0), lore: true, picked: flags.trained.includes(key), increases: increasesBy(key) });
  }
  // Знания, которые черта даёт правилом системы («Знания тэнгу» → «Знание тэнгу»): предмета-знания у них нет,
  // ранг ставит само правило — видны в списке, выбирать и переименовывать их не нужно.
  for (const [slug, data] of Object.entries(actor.system.skills ?? {}) as [string, Any][]) {
    // Знание-предмет тоже лежит в навыках системы — у него есть itemId, оно уже в списке выше.
    if (skillSlugs().includes(slug) || !slug.endsWith('-lore') || data?.itemId) continue;
    const rank = Number(data.rank ?? 0) || 0;
    if (rank <= 0) continue;
    list.push({ key: `rule:${slug}`, label: String(data.label ?? slug), rank, rankLabel: RANK_LABELS[rank] ?? String(rank), auto: rank, lore: true, picked: false, increases: [], fixed: true });
  }
  const allowed = trainedAllowed(actor);
  // Навыки, выставленные мимо конструктора, занимают свои места: обученные — из свободных навыков 1 уровня,
  // ранги выше «обучен» — из повышений (с младших уровней).
  let adoptedTrained = 0;
  let adoptedIncreases = 0;
  for (const [key, rank] of Object.entries(flags.base)) {
    const auto = key.startsWith('lore:') ? 0 : (flags.auto[key] ?? 0);
    if (auto === 0 && rank >= 1) adoptedTrained++;
    adoptedIncreases += Math.max(0, rank - Math.max(auto, 1));
  }
  return {
    list,
    trained: { allowed, picked: [...flags.trained], remaining: Math.max(0, allowed - flags.trained.length - adoptedTrained) },
    increases: increaseLevels(actor).map((level) => {
      const key = flags.increases[String(level)] ?? null;
      const adopted = !key && adoptedIncreases > 0;
      if (adopted) adoptedIncreases--;
      return { level, key, maxRank: maxRankAt(level), adopted };
    }),
  };
}

function languagesView(actor: Any): BuildView['languages'] {
  const build = actor.system.build?.languages ?? { value: 0, max: 0, granted: [] };
  const granted: { slug: string; label: string; source: string }[] = (build.granted ?? []).map((item: Any) => ({ slug: String(item.slug), label: languageLabel(String(item.slug)), source: String(item.source ?? '') }));
  const grantedSlugs = new Set(granted.map((item) => item.slug));
  const source: string[] = actor._source.system.details?.languages?.value ?? [];
  const selected = source.filter((slug) => !grantedSlugs.has(slug)).map((slug) => ({ slug, label: languageLabel(slug) }));
  const max = Number(build.max ?? 0) || 0;
  const fromAncestry = new Set<string>(actor.ancestry?.system?.additionalLanguages?.value ?? []);
  const rarities = G.game.pf2e?.settings?.campaign?.languages ?? {};
  const has = (set: Any, slug: string): boolean => (set instanceof Set ? set.has(slug) : Array.isArray(set) ? set.includes(slug) : false);
  const options = Object.keys(G.CONFIG.PF2E.languages ?? {})
    .filter((slug) => !grantedSlugs.has(slug) && !has(rarities.secret, slug) && !has(rarities.unavailable, slug))
    .map((slug) => {
      const group: 'ancestry' | 'common' | 'uncommon' | 'rare' = fromAncestry.has(slug) ? 'ancestry' : has(rarities.rare, slug) ? 'rare' : has(rarities.uncommon, slug) ? 'uncommon' : 'common';
      return { slug, label: languageLabel(slug), group };
    })
    .sort((a, b) => a.label.localeCompare(b.label, 'ru'));
  return { granted, selected, max, remaining: Math.max(0, max - selected.length), options };
}

function collectNestedFeats(slot: Any): Any[] {
  const out: Any[] = [];
  for (const child of (slot?.children ?? []) as Any[]) {
    if (child?.feat) out.push(child.feat);
    out.push(...collectNestedFeats(child));
  }
  return out;
}

function grantsOf(slot: Any): string[] {
  return collectNestedFeats(slot).map((feat: Any) => String(feat?.name ?? '')).filter(Boolean);
}

function featView(slot: Any, taken: Map<string, CatalogEntry>, context: PrerequisiteContext): FeatBuildView | null {
  const feat = slot?.feat;
  if (!feat) return null;
  const entry = typeof feat.sourceId === 'string' ? taken.get(feat.sourceId) : undefined;
  const prerequisites = entry ? checkEntry(entry, context) : [];
  return {
    itemId: feat.id,
    uuid: feat.sourceId ?? null,
    name: feat.name,
    img: typeof feat.img === 'string' ? feat.img : null,
    level: typeof feat.level === 'number' ? feat.level : null,
    prerequisites,
    invalid: prerequisites.some((item) => item.status === 'unmet'),
    grants: grantsOf(slot),
  };
}

function featGroups(actor: Any, taken: Map<string, CatalogEntry>, context: PrerequisiteContext): FeatGroupBuildView[] {
  const groups: FeatGroupBuildView[] = [];
  const feats = actor.feats;
  if (!feats) return groups;
  const backgroundId = actor.background?.id ?? null;
  for (const id of GROUP_ORDER) {
    const group = id === 'bonus' ? feats.bonus : feats.get(id);
    if (!group) continue;
    const slots: FeatSlotBuildView[] = (group.feats as Any[]).map((slot) => ({
      groupId: id,
      slotId: typeof slot.id === 'string' ? slot.id : null,
      level: typeof slot.level === 'number' ? slot.level : null,
      label: slot.id && slot.id === backgroundId ? 'Предыстория' : typeof slot.level === 'number' ? `${slot.level} ур.` : '',
      feat: featView(slot, taken, context),
      locked: Boolean(slot.id && slot.id === backgroundId),
    }));
    if (id === 'bonus' && slots.length === 0) continue;
    groups.push({ id, label: id === 'bonus' ? 'Черты вне ячеек' : loc(group.label), slots });
  }
  return groups;
}

function choiceLabel(value: Any): string {
  if (typeof value !== 'string') return String(value ?? '');
  if (value.startsWith('Compendium.') || value.startsWith('Actor.')) return String(G.fromUuidSync(value)?.name ?? value);
  if (value in (G.CONFIG.PF2E.skills ?? {})) return skillLabel(value);
  if (value in (G.CONFIG.PF2E.abilities ?? {})) return attributeLabel(value);
  for (const dictionary of ['damageTypes', 'languages', 'weaponGroups', 'baseWeaponTypes', 'creatureTraits', 'featTraits', 'magicTraditions', 'deityDomains']) {
    const label = G.CONFIG.PF2E[dictionary]?.[value];
    if (typeof label === 'string') return loc(label);
    // Домены божеств записаны объектом с подписью: «protection» → «Защита».
    if (label && typeof label === 'object' && typeof label.label === 'string') return loc(label.label);
  }
  return value;
}

function choiceRuleIsActive(actor: Any, rule: Any): boolean {
  if (!rule?.predicate || (Array.isArray(rule.predicate) && !rule.predicate.length)) return true;
  try {
    const Predicate = G.game?.pf2e?.Predicate;
    if (!Predicate) return true;
    const rawOpts = actor?.getRollOptions?.('all') ?? actor?.rollOptions?.all ?? {};
    const opts = Array.isArray(rawOpts) ? rawOpts : Object.keys(rawOpts).filter((k) => rawOpts[k]);
    return new Predicate(rule.predicate).test(opts);
  } catch {
    return true;
  }
}

function choicesOf(item: Any, actor?: Any): ChoiceEntryView[] {
  const result: ChoiceEntryView[] = [];
  const rawRules: Any[] = Array.isArray(item?._source?.system?.rules)
    ? item._source.system.rules
    : Array.isArray(item?.rules)
      ? item.rules
      : [];
  const liveRules: Any[] = Array.isArray(item?.rules) ? item.rules : rawRules;
  for (let i = 0; i < rawRules.length; i++) {
    const raw = rawRules[i];
    if (!raw || raw.key !== 'ChoiceSet') continue;
    if (actor && !choiceRuleIsActive(actor, raw)) continue;
    const live = liveRules[i] ?? raw;
    const selection = live.selection !== undefined ? live.selection : raw.selection;
    const hasSelection = selection !== null && selection !== undefined && selection !== '';
    const listed = hasSelection && Array.isArray(raw.choices)
      ? (raw.choices as Any[]).find((choice) => choice?.value === selection && typeof choice?.label === 'string')
      : null;
    const flag = typeof raw.flag === 'string' && raw.flag ? raw.flag : null;
    const promptRaw = raw.prompt ?? live.prompt ?? '';
    const promptText = promptRaw ? loc(promptRaw) : '';
    const cleanPrompt =
      promptText && !/^PF2E\.SpecificRule\.Prompt\./i.test(promptText)
        ? promptText
        : flag
          ? choiceLabel(flag)
          : '';
    result.push({
      itemId: String(item.id),
      ruleIndex: i,
      flag,
      prompt: cleanPrompt,
      selected: hasSelection,
      value: hasSelection ? (listed ? loc(listed.label) : choiceLabel(selection)) : null,
      mandatory: !Boolean(raw.allowNoSelection),
    });
  }
  return result;
}

function featureViews(actor: Any): FeatureBuildView[] {
  const result: FeatureBuildView[] = [];
  for (const id of ['ancestryfeature', 'classfeature']) {
    const group = actor.feats?.get(id);
    for (const slot of (group?.feats ?? []) as Any[]) {
      const feat = slot.feat;
      if (!feat) continue;
      // Выборы вложенных особенностей («Божество» внутри «Жреца») показываем вместе с родителем рекурсивно.
      const nested: Any[] = collectNestedFeats(slot);
      result.push({
        itemId: feat.id,
        name: feat.name,
        img: typeof feat.img === 'string' ? feat.img : null,
        level: typeof feat.level === 'number' ? feat.level : null,
        category: id,
        choices: [feat, ...nested]
          .flatMap((item) => choicesOf(item, actor))
          .filter((c) => c.selected && c.value !== null)
          .map((c) => ({ prompt: c.prompt, value: c.value! })),
        grants: grantsOf(slot),
      });
    }
  }
  return result;
}

const CHOICE_KINDS: Record<string, { order: number; label: string }> = {
  ancestry: { order: 0, label: 'Родословная' },
  heritage: { order: 1, label: 'Наследие' },
  background: { order: 2, label: 'Предыстория' },
  ancestryfeature: { order: 3, label: 'Особенность родословной' },
  classfeature: { order: 4, label: 'Особенность класса' },
  feat: { order: 5, label: 'Черта' },
};

/**
 * Все допвыборы персонажа: включая незаполненные («Не выбрано»)!
 * Ответы того, что пришло вместе с чертой (вложенные черты), показываются в строке черты.
 */
function choiceRows(actor: Any): ChoiceRowView[] {
  const items: Any[] = (actor.items?.contents ?? []).filter((item: Any) => ['ancestry', 'heritage', 'background', 'feat'].includes(item.type));
  const parentOf = (item: Any): Any => {
    const id = item.flags?.pf2e?.grantedBy?.id;
    return typeof id === 'string' ? actor.items.get(id) : null;
  };
  const nested = (item: Any): boolean => parentOf(item)?.type === 'feat';
  const children = new Map<string, Any[]>();
  for (const item of items) {
    if (!nested(item)) continue;
    const id = parentOf(item).id as string;
    children.set(id, [...(children.get(id) ?? []), item]);
  }
  const tree = (item: Any, depth = 0): Any[] => (depth > 6 ? [item] : [item, ...(children.get(item.id) ?? []).flatMap((child) => tree(child, depth + 1))]);
  const rows: ChoiceRowView[] = [];
  for (const item of items) {
    if (nested(item) || item.flags?.lodge?.customAttack) continue;
    const choices = tree(item).flatMap((entry) => choicesOf(entry, actor));
    if (!choices.length) continue;
    const kind = item.type === 'feat' ? (item.category === 'classfeature' || item.category === 'ancestryfeature' ? item.category : 'feat') : item.type;
    const hasMissing = choices.some((c) => c.mandatory && !c.selected);
    rows.push({
      itemId: item.id,
      name: item.name,
      img: typeof item.img === 'string' ? item.img : null,
      kind,
      kindLabel: CHOICE_KINDS[kind]?.label ?? '',
      hasMissing,
      choices,
    });
  }
  const level = (row: ChoiceRowView): number => Number(actor.items.get(row.itemId)?.level ?? 0) || 0;
  return rows.sort(
    (a, b) =>
      Number(b.hasMissing) - Number(a.hasMissing) ||
      (CHOICE_KINDS[a.kind]?.order ?? 9) - (CHOICE_KINDS[b.kind]?.order ?? 9) ||
      level(a) - level(b) ||
      a.name.localeCompare(b.name, 'ru'),
  );
}

function planView(actor: Any, freeArchetype: boolean): LevelPlanView[] {
  const cls = actor.class;
  if (!cls) return [];
  const features = new Map<number, string[]>();
  for (const entry of Object.values(cls.system.items ?? {}) as Any[]) {
    const level = Number(entry.level ?? 1) || 1;
    const name = String(G.fromUuidSync(entry.uuid)?.name ?? entry.name ?? '');
    if (name) features.set(level, [...(features.get(level) ?? []), name]);
  }
  const at = (list: Any, level: number): boolean => Array.isArray(list) && list.includes(level);
  const plan: LevelPlanView[] = [];
  for (let level = 1; level <= 20; level++) {
    const choices: string[] = [];
    if (at(cls.system.ancestryFeatLevels?.value, level)) choices.push(GROUP_SLOT_LABELS['ancestry']!);
    if (at(cls.system.classFeatLevels?.value, level)) choices.push(GROUP_SLOT_LABELS['class']!);
    if (freeArchetype && level % 2 === 0) choices.push(GROUP_SLOT_LABELS['archetype']!);
    if (at(cls.system.skillFeatLevels?.value, level)) choices.push(GROUP_SLOT_LABELS['skill']!);
    if (at(cls.system.generalFeatLevels?.value, level)) choices.push(GROUP_SLOT_LABELS['general']!);
    if (at(cls.system.skillIncreaseLevels?.value, level)) choices.push('Повышение навыка');
    if ((BOOST_LEVELS as readonly number[]).includes(level)) choices.push('4 повышения атрибутов');
    plan.push({ level, reached: level <= actor.level, features: (features.get(level) ?? []).sort((a, b) => a.localeCompare(b, 'ru')), choices });
  }
  return plan;
}

function todoView(view: Omit<BuildView, 'todo' | 'problems'>): TodoView[] {
  const todo: TodoView[] = [];
  for (const what of ['ancestry', 'heritage', 'background', 'class'] as const) {
    if (!view.basics[what] && (what !== 'heritage' || view.basics.ancestry)) todo.push({ level: 1, kind: 'basic', label: `${BASIC_LABELS[what]} не выбрана`.replace('Класс не выбрана', 'Класс не выбран').replace('Наследие не выбрана', 'Наследие не выбрано'), target: { what } });
  }
  if (!view.attributes.manual) {
    for (const group of view.attributes.groups) {
      if (group.remaining > 0 && !group.flaw) todo.push({ level: group.level, kind: 'boost', label: `${group.label}: осталось выбрать ${group.remaining}`, target: { what: 'boost', groupId: group.id, level: group.level } });
    }
  }
  if (view.skills.trained.remaining > 0) todo.push({ level: 1, kind: 'skill', label: `Обучить навыков: ещё ${view.skills.trained.remaining}`, target: { what: 'skill', level: 1 } });
  for (const increase of view.skills.increases) {
    if (!increase.key && !increase.adopted) todo.push({ level: increase.level, kind: 'increase', label: `Повышение навыка ${increase.level} уровня`, target: { what: 'increase', level: increase.level } });
  }
  if (view.languages.remaining > 0) todo.push({ level: 1, kind: 'language', label: `Выбрать языков: ещё ${view.languages.remaining}`, target: { what: 'language' } });
  for (const entry of view.spells.entries) {
    if (entry.font) continue;
    // Книга: сколько ещё записать по правилам; уровень −1 — «записать в книгу».
    if (entry.book && entry.book.remaining > 0) todo.push({ level: 1, kind: 'spell', label: `${entry.book.label}: записать ещё ${entry.book.remaining}`, target: { what: 'spell', groupId: entry.id, level: -1 } });
    for (const rank of entry.ranks) {
      if (rank.remaining > 0) todo.push({ level: 1, kind: 'spell', label: `${entry.name}: ${rank.rank === 0 ? 'чары' : `${rank.rank} ранг`} — ещё ${rank.remaining}`, target: { what: 'spell', groupId: entry.id, level: rank.rank } });
    }
  }
  for (const group of view.feats) {
    for (const slot of group.slots) {
      if (!slot.feat && slot.slotId && !slot.locked) todo.push({ level: slot.level ?? 1, kind: 'feat', label: `${GROUP_SLOT_LABELS[group.id] ?? group.label} ${slot.level ?? ''} уровня`.replace('  ', ' '), target: { what: 'feat', groupId: group.id, slotId: slot.slotId, level: slot.level ?? 1 } });
    }
  }
  for (const row of view.choices) {
    for (const c of row.choices) {
      if (!c.mandatory || c.selected) continue;
      todo.push({
        level: 1,
        kind: 'choice',
        label: `Выбор: ${row.name}${c.prompt ? ` — ${c.prompt}` : ''}`,
        target: { what: 'choice', itemId: c.itemId, ruleIndex: c.ruleIndex },
      });
    }
  }
  return todo.sort((a, b) => a.level - b.level);
}

/** Классовые архетипы 1-го уровня (официальные особенности из PF2e). */
const CLASS_ARCHETYPES: { slug: string; uuid: string; name: string; classes?: string[]; casterKind?: 'prepared' | 'spontaneous'; traditions?: string[]; note: string }[] = [
  { slug: 'bloodrager', uuid: 'Compendium.pf2e.classfeatures.Item.qwvO0B9t7LgQCVbV', name: 'Кровопийца (Варвар)', classes: ['barbarian'], note: 'Варвар с кровной магией' },
  { slug: 'way-of-the-spellshot', uuid: 'Compendium.pf2e.classfeatures.Item.OmgtSDV1FubDUqWR', name: 'Путь магического стрелка (Стрелок)', classes: ['gunslinger'], note: 'Стрелок с книгой арканы' },
  { slug: 'palatine-detective', uuid: 'Compendium.pf2e.classfeatures.Item.ppGGpc3Iv2NpAhys', name: 'Детектив Княжьего Ока (Сыщик)', classes: ['investigator'], note: 'Сыщик с оккультно-божественной магией' },
  { slug: 'warrior-of-legend', uuid: 'Compendium.pf2e.classfeatures.Item.HssOCNIpcsmoeQ8T', name: 'Воин легенды (Воин)', classes: ['fighter'], note: 'Воин с мифическим проклятием' },
  { slug: 'seneschal', uuid: 'Compendium.pf2e.classfeatures.Item.DFDonF73QRMkEPu7', name: 'Сенешаль (Ведьма)', classes: ['witch'], note: 'Ведьма без обычного покровителя' },
  { slug: 'flexible-spell-preparation', uuid: 'Compendium.pf2e.classfeatures.Item.Upf1LXtWNJ6eB5sm', name: 'Гибкий заклинатель', casterKind: 'prepared', note: '−1 ячейка каждого ранга, гибкая подготовка как у спонтанного' },
  { slug: 'wellspring-magic', uuid: 'Compendium.pf2e.classfeatures.Item.mRvyq7G0rqRP1EAr', name: 'Маг истока', casterKind: 'spontaneous', note: '−1 ячейка каждого ранга, всплески магии истока' },
  { slug: 'elementalist-dedication', uuid: 'Compendium.pf2e.feats-srd.Item.tx9pkrpmtqe4FnvS', name: 'Элементалист', traditions: ['arcane', 'primal'], note: 'Заменяет список традиции на стихийный' },
];

const CLASS_ARCHETYPE_SLUGS = new Set(CLASS_ARCHETYPES.map((a) => a.slug));

function availableClassArchetypesFor(actor: Any): ClassArchetypeOption[] {
  const clsSlug = actor.class ? slugOf(actor.class) : '';
  if (!clsSlug) return [];
  const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
  const classEntry = entries.find((e) => e.flags?.lodge?.classCasting === clsSlug && e.flags?.lodge?.role !== 'font');
  const casterKind = classEntry ? String(classEntry.system?.prepared?.value ?? '') : '';
  const tradition = classEntry ? String(classEntry.system?.tradition?.value ?? '') : '';
  return CLASS_ARCHETYPES.filter((a) => {
    if (a.classes && !a.classes.includes(clsSlug)) return false;
    if (a.casterKind && casterKind !== a.casterKind) return false;
    if (a.traditions && (!tradition || !a.traditions.includes(tradition))) return false;
    return true;
  }).map(({ uuid, slug, name, note }) => ({ uuid, slug, name, note }));
}

/** Боевые спутники, предлагаемые взятыми посвящениями (кнопка создания во вкладке «Спутники»). */
const ARCHETYPE_COMPANION_PROMPTS: Record<string, { kind: CompanionKind; label: string }> = {
  'summoner-dedication': { kind: 'eidolon', label: 'Эйдолон' },
  'beastmaster-dedication': { kind: 'animal', label: 'Зверь-компаньон' },
  'cavalier-dedication': { kind: 'animal', label: 'Скакун (зверь-компаньон)' },
  'undead-master-dedication': { kind: 'animal', label: 'Нежить-компаньон' },
  'mammoth-lord-dedication': { kind: 'animal', label: 'Мегафауна (зверь-компаньон)' },
  'animal-trainer-dedication': { kind: 'animal', label: 'Зверь-компаньон' },
  'drake-rider-dedication': { kind: 'animal', label: 'Дрейк (зверь-компаньон)' },
  'unicorn-rider-dedication': { kind: 'animal', label: 'Единорог (зверь-компаньон)' },
  'clockwork-reanimator-dedication': { kind: 'construct', label: 'Конструкт-компаньон' },
};

function suggestedCompanionsFor(actor: Any, existing: CompanionView[]): SuggestedCompanion[] {
  const out: SuggestedCompanion[] = [];
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const haveKinds = new Set(existing.map((c) => c.kind));
  for (const feat of feats) {
    const prompt = ARCHETYPE_COMPANION_PROMPTS[slugOf(feat)];
    if (!prompt || haveKinds.has(prompt.kind)) continue;
    haveKinds.add(prompt.kind);
    out.push({ kind: prompt.kind, label: prompt.label, sourceName: String(feat.name) });
  }
  return out;
}

export function buildView(actor: Any, catalog: BuilderCatalog | null, settings: BuildSettings): BuildView {
  if (actor.type !== 'character') fail('Конструктор работает только с персонажами');
  const freeArchetype = Boolean(G.game.pf2e?.settings?.variants?.fa);
  const taken = takenEntries(actor, catalog);
  const context = prerequisiteContext(actor, catalog);
  const build = actor.system.build?.attributes;
  const partials = partialBoosts(actor);
  const companions = listMasterCompanions(G.game?.actors?.contents ?? [], actor.id);
  const activeClassArch = ((actor.itemTypes?.feat ?? []) as Any[]).find((f) => f.flags?.lodge?.classArchetype === true || CLASS_ARCHETYPE_SLUGS.has(slugOf(f)));
  const base: Omit<BuildView, 'todo' | 'problems'> = {
    actorId: actor.id,
    name: actor.name,
    level: actor.level,
    hp: Number(actor.system.attributes?.hp?.max ?? 0) || 0,
    strict: settings.strict,
    freeArchetype,
    basics: { ancestry: pickOf(actor.ancestry), heritage: pickOf(actor.heritage), background: pickOf(actor.background), class: pickOf(actor.class), deity: pickOf(actor.deity) },
    classArchetype: pickOf(activeClassArch),
    availableClassArchetypes: availableClassArchetypesFor(actor),
    attributes: {
      list: ATTRIBUTES.map((slug) => ({ slug, label: attributeLabel(slug), mod: Number(actor.abilities?.[slug]?.mod ?? 0) || 0, partial: partials.has(slug) })),
      groups: boostGroups(actor),
      alternateAncestryBoosts: Boolean(actor.ancestry?.system?.alternateAncestryBoosts),
      manual: Boolean(build?.manual),
    },
    skills: skillsView(actor),
    languages: languagesView(actor),
    feats: featGroups(actor, taken, context),
    features: featureViews(actor),
    choices: choiceRows(actor),
    equipment: equipmentView(actor, catalog),
    plan: planView(actor, freeArchetype),
    spells: spellsBuildView(actor),
    companions,
    suggestedCompanions: suggestedCompanionsFor(actor, companions),
    importReport: Array.isArray(actor.flags?.lodge?.importReport) ? (actor.flags.lodge.importReport as Any[]).map((item) => ({ kind: String(item?.kind ?? ''), name: String(item?.name ?? ''), note: String(item?.note ?? '') })) : [],
  };
  const problems: string[] = [];
  // Предупреждение для старых сохранённых героев с дублем навыка внутри одной черты (НЕ чиним молча!).
  for (const feat of (actor.itemTypes?.feat ?? []) as Any[]) {
    const seenSkills = new Set<string>();
    const dupSkills = new Set<string>();
    for (const rule of feat.rules ?? []) {
      if (rule?.key !== 'ChoiceSet' || typeof rule.selection !== 'string') continue;
      if (!(rule.selection in (G.CONFIG.PF2E.skills ?? {}))) continue;
      if (seenSkills.has(rule.selection)) dupSkills.add(rule.selection);
      seenSkills.add(rule.selection);
    }
    for (const dup of dupSkills) {
      problems.push(`«${feat.name}»: навык «${skillLabel(dup)}» выбран дважды — нажми «Изменить» в разделе «Основа → Выборы»`);
    }
  }
  for (const row of base.choices) {
    for (const c of row.choices) {
      if (c.mandatory && !c.selected) {
        problems.push(`Не сделан обязательный выбор: «${row.name}»${c.prompt ? ` (${c.prompt})` : ''}`);
      }
    }
  }
  for (const group of base.feats) {
    for (const slot of group.slots) {
      if (!slot.feat) continue;
      if (slot.feat.invalid) problems.push(`«${slot.feat.name}»: не выполнено — ${slot.feat.prerequisites.filter((item) => item.status === 'unmet').map((item) => item.text).join('; ')}`);
      if (slot.level !== null && slot.feat.level !== null && slot.feat.level > slot.level) problems.push(`«${slot.feat.name}» — черта ${slot.feat.level} уровня в ячейке ${slot.level} уровня`);
    }
  }
  if (actor.class && base.skills.trained.picked.length > base.skills.trained.allowed) problems.push(`Обучено навыков по выбору: ${base.skills.trained.picked.length}, а можно ${base.skills.trained.allowed}`);
  if (base.languages.selected.length > base.languages.max) problems.push(`Выбрано языков: ${base.languages.selected.length}, а можно ${base.languages.max}`);
  for (const group of base.attributes.groups) {
    if (group.kind === 'free' && group.selected.length > group.allowed) problems.push(`${group.label}: выбрано ${group.selected.length}, а можно ${group.allowed}`);
  }
  if (base.basics.heritage && base.basics.ancestry) {
    const heritageAncestry = actor.heritage?.system?.ancestry?.slug ?? null;
    if (heritageAncestry && heritageAncestry !== base.basics.ancestry.slug) problems.push(`Наследие «${base.basics.heritage.name}» не подходит родословной «${base.basics.ancestry.name}»`);
  }
  problems.push(...equipmentRuneProblems(actor, catalog));
  return { ...base, todo: todoView(base), problems };
}

// --- Варианты выбора ---

function featQuery(actor: Any, groupId: string, slotLevel: number | null): CatalogQuery | null {
  const maxLevel = slotLevel ?? actor.level;
  const classTrait = actor.class ? slugOf(actor.class) : null;
  switch (groupId) {
    case 'ancestry': {
      const traits = new Set<string>(actor.system.details?.ancestry?.countsAs ?? []);
      const heritageTrait = actor.system.details?.heritage?.trait;
      if (typeof heritageTrait === 'string' && heritageTrait) traits.add(heritageTrait);
      if (traits.size === 0) return null;
      return { kind: 'feat', categories: ['ancestry'], traits: [...traits], maxLevel };
    }
    case 'class':
      return { kind: 'feat', categories: ['class'], traits: [...(classTrait ? [classTrait] : []), 'archetype'], maxLevel };
    case 'archetype':
      return { kind: 'feat', categories: ['class'], traits: ['archetype'], maxLevel };
    case 'skill':
      return { kind: 'feat', categories: ['skill'], maxLevel };
    case 'general':
      return { kind: 'feat', categories: ['general', 'skill'], maxLevel };
    case 'bonus':
      return { kind: 'feat', categories: ['ancestry', 'class', 'skill', 'general', 'bonus'], maxLevel: actor.level };
    default:
      return null;
  }
}

function featOption(actor: Any, entry: CatalogEntry, context: PrerequisiteContext, taken: Map<string, CatalogEntry>, currentUuid: string | null, free: boolean, catalog: BuilderCatalog | null = null, fromAdditionalFeats = false): BuildOption {
  const prerequisites = checkEntry(entry, context).map((item) => {
    // Дополнительная черта архетипа (например, «Бьющий исподтишка» у Ассасина): требование чужого «* Dedication» выполнено.
    if (fromAdditionalFeats && item.status === 'unmet' && /dedication|посвящени/i.test(item.text)) {
      return { ...item, status: 'met' as PrerequisiteStatus };
    }
    return item;
  });
  const reasons: string[] = [];
  let available = true;
  const current = currentUuid === entry.uuid;
  const unmet = prerequisites.filter((item) => item.status === 'unmet');
  if (unmet.length && !free) {
    available = false;
    reasons.push(`Не выполнено: ${unmet.map((item) => item.text).join('; ')}`);
  }
  const unknown = prerequisites.filter((item) => item.status === 'unknown');
  if (unknown.length) reasons.push(`Проверь сам: ${unknown.map((item) => item.text).join('; ')}`);
  const count = (actor.itemTypes.feat as Any[]).filter((feat) => feat.sourceId === entry.uuid).length;
  if (!current && count >= entry.maxTakable) {
    available = false;
    reasons.push(entry.maxTakable > 1 ? `Уже взята ${count} раз — больше нельзя` : 'Уже взята');
  }
  if (!current && !free && entry.traits.includes('dedication')) {
    const lock = dedicationLock(actor, taken, catalog, entry.slug ?? undefined);
    if (lock) {
      available = false;
      reasons.push(`Сначала ещё ${lock.missing === 1 ? 'одна черта' : 'две черты'} архетипа «${lock.name.replace(/^Посвящение /, '')}»`);
    }
  }
  return { uuid: entry.uuid, name: entry.name, nameEn: entry.nameEn, level: entry.level, rarity: entry.rarity, img: entry.img, remaster: entry.remaster, source: entry.source, traits: entry.traits, traitLabels: entry.traitLabels ?? [], prerequisites, summary: entry.summary, available, reasons, current };
}

/**
 * Мастерство персонажа в оружии из библиотеки: по категории (простое, воинское, особое) и по особым
 * владениям из черт («Знакомство с оружием дварфов»: оружие дварфов — как простое или воинское).
 */
function weaponRank(actor: Any, summary: Json, traits: string[]): number {
  const attacks = actor.system?.proficiencies?.attacks ?? {};
  const category = String(summary['subtype'] ?? '');
  let rank = Number(attacks[category]?.rank ?? 0) || 0;
  const options = new Set<string>(['item:type:weapon', `item:category:${category}`, ...traits.map((trait) => `item:trait:${trait}`)]);
  if (summary['group']) options.add(`item:group:${summary['group']}`);
  if (summary['baseItem']) options.add(`item:base:${summary['baseItem']}`);
  options.add(summary['range'] ? 'item:ranged' : 'item:melee');
  for (const proficiency of Object.values(attacks) as Any[]) {
    if (!proficiency?.definition || typeof proficiency.definition.test !== 'function') continue;
    try {
      if (!proficiency.definition.test(options)) continue;
    } catch {
      continue;
    }
    const value = proficiency.sameAs ? Number(attacks[proficiency.sameAs]?.rank ?? 0) || 0 : Number(proficiency.rank ?? 0) || 0;
    rank = Math.max(rank, value);
  }
  return rank;
}

/** Мастерство в доспехе: лёгкие, средние, тяжёлые, без доспеха. У щита своего мастерства нет. */
function armorRank(actor: Any, summary: Json): number | null {
  const category = String(summary['subtype'] ?? '');
  const defenses = actor.system?.proficiencies?.defenses ?? {};
  return category in defenses ? Number(defenses[category]?.rank ?? 0) || 0 : null;
}

const DAMAGE_SHORT: Record<string, string> = { piercing: 'к.', slashing: 'р.', bludgeoning: 'д.' };

/** «1d4 к.»: кость и тип урона оружия для строки списка. */
function damageText(damage: Any): string | null {
  if (!damage?.die) return null;
  const type = String(damage.type ?? '');
  const label = DAMAGE_SHORT[type] ?? (type ? `${loc(G.CONFIG.PF2E.damageTypes?.[type] ?? type).slice(0, 4).toLowerCase()}.` : '');
  return `${Number(damage.dice ?? 1) || 1}${damage.die}${label ? ` ${label}` : ''}`;
}

function costOf(summary: Json): number {
  const price = (summary['price'] ?? {}) as Record<string, number>;
  const each = (Number(price['pp'] ?? 0) || 0) * 1000 + (Number(price['gp'] ?? 0) || 0) * 100 + (Number(price['sp'] ?? 0) || 0) * 10 + (Number(price['cp'] ?? 0) || 0);
  return Math.round((each * (Number(summary['quantity'] ?? 1) || 1)) / (Number(summary['per'] ?? 1) || 1));
}

export function buildOptions(actor: Any, catalog: BuilderCatalog | null, request: BuildOptionsRequest): BuildOption[] {
  if (!catalog) fail('Каталог конструктора не подключён');
  const plain = (entry: CatalogEntry, currentUuid: string | null): BuildOption => ({ uuid: entry.uuid, name: entry.name, nameEn: entry.nameEn, level: entry.level, rarity: entry.rarity, img: entry.img, remaster: entry.remaster, source: entry.source, traits: entry.traits, traitLabels: entry.traitLabels ?? [], prerequisites: [], summary: entry.summary, available: true, reasons: [], current: currentUuid === entry.uuid });
  const search = request.search?.trim() || undefined;
  if (request.what === 'feat' || request.what === 'bonus-feat') {
    const groupId = request.what === 'feat' ? request.groupId : 'bonus';
    const group = groupId === 'bonus' ? actor.feats?.bonus : actor.feats?.get(groupId);
    if (!group) fail('У персонажа нет такой группы черт');
    const slot = request.what === 'feat' && request.slotId ? group.slots?.[request.slotId] : null;
    if (request.what === 'feat' && request.slotId && !slot) fail('У персонажа нет такой ячейки');
    const query = featQuery(actor, groupId, typeof slot?.level === 'number' ? slot.level : null);
    if (!query) return [];
    const context = prerequisiteContext(actor, catalog);
    const taken = takenEntries(actor, catalog);
    // Черта, которая уже стоит в этой ячейке, сама себе не мешает (правило посвящений, «уже взята»).
    const currentUuid: string | null = slot?.feat?.sourceId ?? null;
    if (currentUuid) taken.delete(currentUuid);
    const maxLevel = typeof slot?.level === 'number' ? slot.level : actor.level;
    const baseEntries = catalog!.list({ ...query, search });
    const seenUuids = new Set(baseEntries.map((e) => e.uuid));

    const addIndex = groupId === 'class' || groupId === 'archetype' ? additionalFeatsIndex() : null;
    const additionalUuidSet = new Set<string>();
    const extraLevel = new Map<string, number>();
    if (addIndex) {
      for (const ded of taken.values()) {
        if (!ded.traits.includes('dedication')) continue;
        for (const item of addIndex.get(ded.uuid) ?? []) {
          if (item.level <= maxLevel) {
            additionalUuidSet.add(item.uuid);
            extraLevel.set(item.uuid, Math.min(extraLevel.get(item.uuid) ?? item.level, item.level));
          }
        }
      }
    }

    const options = baseEntries.map((entry) => featOption(actor, entry, context, taken, currentUuid, groupId === 'bonus', catalog, additionalUuidSet.has(entry.uuid)));

    // Для ячеек класса и Свободного архетипа: подмешиваем 114 навыковых черт архетипов и Additional Feats из журнала Archetypes.
    if (groupId === 'class' || groupId === 'archetype') {
      const skillArch = catalog!.list({ kind: 'feat', categories: ['skill'], traits: ['archetype'], maxLevel, search });
      for (const entry of skillArch) {
        if (seenUuids.has(entry.uuid)) continue;
        seenUuids.add(entry.uuid);
        options.push(featOption(actor, entry, context, taken, currentUuid, false, catalog, additionalUuidSet.has(entry.uuid)));
      }
      const extraUuids = [...additionalUuidSet].filter((u) => !seenUuids.has(u));
      if (extraUuids.length) {
        const extraEntries = catalog!.list({ kind: 'feat', uuids: extraUuids, search });
        for (const entry of extraEntries) {
          if (seenUuids.has(entry.uuid)) continue;
          seenUuids.add(entry.uuid);
          const adjLevel = extraLevel.get(entry.uuid) ?? entry.level;
          const adjusted = adjLevel !== entry.level ? { ...entry, level: adjLevel } : entry;
          options.push(featOption(actor, adjusted, context, taken, currentUuid, false, catalog, true));
        }
      }
    }
    return options;
  }
  if (request.what === 'equipment') {
    // Всё снаряжение сразу: вкладки окна сужают список, текст — тоже на стороне окна.
    const text = request.text?.trim() || undefined;
    const have = walletCopper(actor);
    return catalog!.list({ kind: 'equipment', text, search }).map((entry) => {
      const summary = entry.summary as Json;
      const cost = costOf(summary);
      const reasons: string[] = [];
      if (cost > have) reasons.push(`Не хватает монет: стоит ${coinsText(cost)}, есть ${coinsText(have)}`);
      if ((entry.level ?? 0) > actor.level) reasons.push(`Предмет ${entry.level} уровня — выше уровня персонажа`);
      const type = String(summary['itemType'] ?? entry.type);
      // Буква мастерства перед названием: Н, О, Э, М, Л.
      const rank = type === 'weapon' ? weaponRank(actor, summary, entry.traits) : type === 'armor' ? armorRank(actor, summary) : null;
      return { ...plain(entry, null), summary: { ...summary, cost, costText: cost > 0 ? coinsText(cost) : 'даром', rank, damageText: type === 'weapon' ? damageText(summary['damage']) : null }, available: cost <= have, reasons };
    });
  }
  if (request.what === 'spell' || request.what === 'ritual' || request.what === 'scroll-spell') return spellOptions(actor, catalog!, request);
  if (request.what === 'runes') return runeOptions(actor, request.itemId, catalog!, search);
  if (
    request.what === 'companion-animal' ||
    request.what === 'companion-construct' ||
    request.what === 'companion-eidolon' ||
    request.what === 'companion-feat' ||
    request.what === 'familiar-ability' ||
    request.what === 'specific-familiar'
  ) {
    return catalog!.list({ kind: request.what, search }).map((entry) => plain(entry, null));
  }
  const what = request.what;
  const currentUuid: string | null = (actor[what] as Any)?.sourceId ?? null;
  if (what === 'heritage') {
    const ancestry = actor.ancestry ? slugOf(actor.ancestry) : null;
    if (!ancestry) fail('Сначала выбери родословную');
    return catalog!.list({ kind: 'heritage', ancestry, search }).map((entry) => plain(entry, currentUuid));
  }
  return catalog!.list({ kind: what, search }).map((entry) => plain(entry, currentUuid));
}

/** Заклинания для записи колдовства: по обычаю, виду и рангу; уже известные — отмечены. */
function spellOptions(actor: Any, catalog: BuilderCatalog, request: Extract<BuildOptionsRequest, { what: 'spell' | 'ritual' | 'scroll-spell' }>): BuildOption[] {
  const text = request.text?.trim() || undefined;
  const search = request.search?.trim() || undefined;
  const known = new Set(((actor.itemTypes?.spell ?? []) as Any[]).map((spell) => spell.sourceId).filter(Boolean));
  let query: CatalogQuery;
  let entryId: string | null = null;
  if (request.what === 'scroll-spell') {
    // Колода чар (rank === 0) → чары; свиток или палочка ранга R → заклинания до R ранга; свой обычай сверху.
    const cantrip = request.rank === 0;
    const rank = cantrip ? 1 : Math.max(1, Math.min(10, Math.trunc(request.rank)));
    const own = new Set<string>(((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).map((entry) => String(entry.system?.tradition?.value ?? '')).filter(Boolean));
    const list = catalog.list({ kind: 'spell', spellKinds: cantrip ? ['cantrip'] : ['spell'], maxRank: rank, text, search });
    const score = (entry: CatalogEntry): number => {
      const traditions = ((entry.summary as Json)['traditions'] as string[] | undefined) ?? [];
      return (traditions.some((tradition) => own.has(tradition)) ? 0 : 2) + ((entry.level ?? 0) === rank ? 0 : 1);
    };
    return list
      .map((entry, index) => ({ entry, index, score: score(entry) }))
      .sort((a, b) => a.score - b.score || a.index - b.index)
      .map(({ entry }) => ({ uuid: entry.uuid, name: entry.name, nameEn: entry.nameEn, level: entry.level, rarity: entry.rarity, img: entry.img, remaster: entry.remaster, source: entry.source, traits: entry.traits, traitLabels: entry.traitLabels ?? [], prerequisites: [], summary: entry.summary, available: true, reasons: entry.rarity && entry.rarity !== 'common' ? ['Необычное или редкое: нужен доступ — проверь сам'] : [], current: false }));
  }
  if (request.what === 'ritual') {
    query = { kind: 'spell', spellKinds: ['ritual'], maxRank: Math.max(1, Math.ceil(actor.level / 2)), text, search };
  } else {
    const entry = actor.items.get(request.entryId);
    if (!entry || entry.type !== 'spellcastingEntry') fail('Этой записи колдовства у персонажа уже нет');
    entryId = entry.id;
    const category = String(entry.system?.prepared?.value ?? '');
    const tradition = String(entry.system?.tradition?.value ?? '');
    const rank = Math.max(0, Math.min(10, Math.trunc(request.rank)));
    // Без предела: «Все» — значит все заклинания обычая.
    if (request.book) query = { kind: 'spell', spellKinds: rank === 0 ? ['cantrip'] : request.book === 'curriculum' ? ['spell', 'cantrip'] : ['spell'], traditions: tradition ? [tradition] : undefined, maxRank: rank === 0 ? undefined : rank, text, search };
    else if (category === 'focus') query = { kind: 'spell', spellKinds: ['focus'], text, search };
    else if (rank === 0) query = { kind: 'spell', spellKinds: ['cantrip'], traditions: tradition ? [tradition] : undefined, text, search };
    else query = { kind: 'spell', spellKinds: category === 'innate' ? ['spell', 'cantrip'] : ['spell'], traditions: tradition ? [tradition] : undefined, maxRank: rank, text, search };
  }
  const own = ((actor.itemTypes?.spell ?? []) as Any[]).filter((spell) => !entryId || spell.system?.location?.value === entryId);
  const inEntry = new Set(own.map((spell) => spell.sourceId).filter(Boolean));
  // «Уже выбрано» — только то, что стоит именно здесь: подготовленное заклинание можно
  // подготовить в несколько ячеек, в том числе старшего ранга, а спонтанное — держать в репертуаре на разных рангах.
  let here: Set<string> = inEntry;
  if (request.what === 'spell' && entryId) {
    const entry = actor.items.get(entryId);
    const category = String(entry?.system?.prepared?.value ?? '');
    const rank = Math.max(0, Math.min(10, Math.trunc(request.rank)));
    if (request.book) {
      here = inEntry;
    } else if (category === 'prepared') {
      const slot = typeof request.slot === 'number' ? entry.system?.slots?.[`slot${rank}`]?.prepared?.[request.slot] : null;
      const spell = slot?.id ? actor.items.get(slot.id) : null;
      here = new Set(spell?.sourceId ? [spell.sourceId] : []);
    } else if (category === 'spontaneous' && rank > 0) {
      here = new Set(own.filter((spell) => !spell.isCantrip && Number(spell.system?.location?.heightenedLevel ?? spell.baseRank ?? 1) === rank).map((spell) => spell.sourceId).filter(Boolean));
    }
  }
  // Книга: готовят только записанное, в ячейку школы — только программу; пишут — пока есть место.
  const bookEntry = request.what === 'spell' && entryId ? actor.items.get(entryId) : null;
  if (bookEntry && isFontEntry(bookEntry) && !hasVersatileFont(actor)) return [];
  const book = bookEntry ? bookView(actor, bookEntry) : null;
  const school = book?.school ? new Set(book.school.ranks.flatMap((item) => item.uuids)) : null;
  const preparing = request.what === 'spell' && typeof request.slot === 'number' && !request.book;
  const curriculumSlot = preparing && book ? Boolean(spellsBuildView(actor).entries.find((item) => item.id === entryId)?.ranks.find((item) => item.rank === Math.trunc(request.rank))?.prepared?.[request.slot as number]?.curriculum) : false;
  let list = catalog.list(query);
  if (bookEntry && isFontEntry(bookEntry)) {
    list = list.filter((entry) => FONT_SPELL_SLUGS.has(String((entry.summary as Json)['slug'] ?? '')) || entry.nameEn === 'Heal' || entry.nameEn === 'Harm');
  } else if (book && preparing && !request.allTradition) list = list.filter((entry) => inEntry.has(entry.uuid) && (!curriculumSlot || Boolean(school?.has(entry.uuid))));
  else if (book && preparing && curriculumSlot) list = list.filter((entry) => Boolean(school?.has(entry.uuid)));
  if (book && request.what === 'spell' && request.book === 'curriculum') list = list.filter((entry) => school?.has(entry.uuid));
  const left = (option: CatalogEntry): boolean => {
    if (!book || request.what !== 'spell' || !request.book || request.book === 'extra') return true;
    const cantrip = (option.summary as Json)['cantrip'] === true;
    const rank = cantrip ? 0 : Number(option.level ?? 1) || 1;
    return book.buckets.some((bucket) => bucket.used < bucket.total && bucketFits(bucket.id, { cantrip, rank, uuid: option.uuid }, school));
  };
  return list.map((entry) => {
    const reasons: string[] = [];
    if (entry.rarity && entry.rarity !== 'common') reasons.push('Необычное или редкое: нужен доступ — проверь сам');
    if (known.has(entry.uuid) && !inEntry.has(entry.uuid)) reasons.push('Уже есть в другой записи колдовства');
    const room = inEntry.has(entry.uuid) || left(entry);
    if (!room) reasons.push('В книге нет места по правилам — найденное или купленное заклинание: «Выучить сверх счёта»');
    return { uuid: entry.uuid, name: entry.name, nameEn: entry.nameEn, level: entry.level, rarity: entry.rarity, img: entry.img, remaster: entry.remaster, source: entry.source, traits: entry.traits, traitLabels: entry.traitLabels ?? [], prerequisites: [], summary: entry.summary, available: room, reasons, current: here.has(entry.uuid) };
  });
}

/** Подходит ли заклинание в счёт книги (те же правила, что в spellcasting.ts: программа — по своему рангу). */
function bucketFits(id: string, spell: { cantrip: boolean; rank: number; uuid: string }, school: Set<string> | null): boolean {
  if (id === 'cantrips') return spell.cantrip;
  if (id === 'patron') return true;
  if (id === 'first' || id === 'unified') return !spell.cantrip && spell.rank === 1;
  if (id.startsWith('curriculum-')) return !spell.cantrip && spell.rank === Number(id.slice('curriculum-'.length)) && Boolean(school?.has(spell.uuid));
  return !spell.cantrip;
}

// --- Команды ---

async function documentOf(uuid: string, type: string): Promise<Any> {
  const document = await G.fromUuid(uuid);
  if (!document || document.documentName !== 'Item' || document.type !== type) fail('В библиотеке нет такой записи');
  return document;
}

function slotsOfItem(item: Any, path: 'boosts' | 'flaws'): [string, Any][] {
  return Object.entries(item.system[path] ?? {}).filter(([, slot]: [string, Any]) => Array.isArray(slot?.value) && slot.value.length > 0) as [string, Any][];
}

/** Повышение в предмете со своими наборами вариантов (родословная, предыстория): нажатие включает и выключает. */
async function toggleSlotBoost(item: Any, path: 'boosts' | 'flaws', attribute: string, slotKey: string | null = null): Promise<void> {
  const slots = slotsOfItem(item, path);
  if (slotKey) {
    // Нажали кружок в своей строке: эта строка и меняется.
    const target = slots.find(([key]) => key === slotKey) ?? fail('Такого повышения нет');
    const [key, slot] = target!;
    if (slot.value.length === 1) fail(`${attributeLabel(slot.value[0])} здесь задан заранее`);
    if (!slot.value.includes(attribute)) fail(`${attributeLabel(attribute)} здесь выбрать нельзя`);
    if (slot.selected === attribute) {
      await item.update({ [`system.${path}.${key}.selected`]: null });
      return;
    }
    const other = slots.find(([otherKey, otherSlot]) => otherKey !== key && (otherSlot.selected ?? (otherSlot.value.length === 1 ? otherSlot.value[0] : null)) === attribute);
    if (other) fail(`${attributeLabel(attribute)} уже повышен в соседней строке — один атрибут дважды из одного источника не повышается`);
    await item.update({ [`system.${path}.${key}.selected`]: attribute });
    return;
  }
  const taken = slots.find(([, slot]) => (slot.selected ?? (slot.value.length === 1 ? slot.value[0] : null)) === attribute);
  if (taken) {
    if (taken[1].value.length === 1) fail(`${attributeLabel(attribute)} здесь задан заранее — убрать его нельзя`);
    await item.update({ [`system.${path}.${taken[0]}.selected`]: null });
    return;
  }
  // Самая узкая свободная ячейка, где этот атрибут разрешён.
  const open = slots.filter(([, slot]) => !slot.selected && slot.value.length > 1 && slot.value.includes(attribute)).sort((a, b) => a[1].value.length - b[1].value.length)[0];
  if (!open) fail(slots.some(([, slot]) => slot.value.includes(attribute)) ? 'Свободных повышений здесь не осталось — сначала сними одно' : `${attributeLabel(attribute)} здесь выбрать нельзя`);
  await item.update({ [`system.${path}.${open![0]}.selected`]: attribute });
}

function collectGrantedDescendants(actor: Any, rootId: string): Set<string> {
  const grantedIds = new Set<string>();
  const walk = (curId: string): void => {
    const root = actor.items.get(curId);
    if (!root) return;
    for (const grant of Object.values(root.flags?.pf2e?.itemGrants ?? {}) as Any[]) {
      if (typeof grant?.id === 'string' && grant.id !== rootId && !grantedIds.has(grant.id)) {
        grantedIds.add(grant.id);
        walk(grant.id);
      }
    }
    for (const other of actor.items?.contents ?? []) {
      if (other.id !== rootId && other.flags?.pf2e?.grantedBy?.id === curId && !grantedIds.has(other.id)) {
        grantedIds.add(other.id);
        walk(other.id);
      }
    }
  };
  walk(rootId);
  return grantedIds;
}

async function removeBonusDuplicatesOfGranted(actor: Any): Promise<void> {
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const granted = feats.filter((f) => Boolean(f.flags?.pf2e?.grantedBy?.id) && typeof f.sourceId === 'string');
  if (!granted.length) return;
  const dupIds: string[] = [];
  for (const g of granted) {
    const gSel = JSON.stringify(g.flags?.pf2e?.rulesSelections ?? {});
    for (const f of feats) {
      if (f.id === g.id || f.flags?.pf2e?.grantedBy?.id || f.sourceId !== g.sourceId) continue;
      if (String(f.system?.location ?? '') !== '' && f.system?.category !== 'bonus') continue;
      const fSel = JSON.stringify(f.flags?.pf2e?.rulesSelections ?? {});
      if (fSel === gSel) dupIds.push(f.id);
    }
  }
  if (dupIds.length) await actor.deleteEmbeddedDocuments('Item', [...new Set(dupIds)]);
}

async function recreate(actor: Any, item: Any): Promise<void> {
  const old = item.toObject();
  const uuid = item.sourceId ?? old._stats?.compendiumSource ?? old.flags?.core?.sourceId ?? null;
  let source: Any = null;

  if (typeof uuid === 'string' && uuid.startsWith('Compendium.')) {
    const originDoc = await G.fromUuid(uuid);
    if (originDoc && originDoc.documentName === 'Item' && originDoc.type === item.type) {
      source = originDoc.toObject();
      delete source._id;
      source._stats = { ...(source._stats ?? {}), compendiumSource: originDoc.uuid };
      // Сохраняем выбранные игроком повышения атрибутов, ячейку черты и флаги Ложи, не относящиеся к ChoiceSet.
      if (item.type === 'ancestry') {
        if (old.system?.boosts) source.system.boosts = structuredClone(old.system.boosts);
        if (old.system?.flaws) source.system.flaws = structuredClone(old.system.flaws);
        if ('alternateAncestryBoosts' in (old.system ?? {})) {
          source.system.alternateAncestryBoosts = structuredClone(old.system.alternateAncestryBoosts);
        }
      } else if (item.type === 'background') {
        if (old.system?.boosts) source.system.boosts = structuredClone(old.system.boosts);
      } else if (item.type === 'feat') {
        if (old.system?.location !== undefined) source.system.location = old.system.location;
        if (old.system?.level?.taken !== undefined) source.system.level = { ...(source.system.level ?? {}), taken: old.system.level.taken };
        if (old.flags?.pf2e?.grantedBy) source.flags = { ...(source.flags ?? {}), pf2e: { ...(source.flags?.pf2e ?? {}), grantedBy: structuredClone(old.flags.pf2e.grantedBy) } };
      }
      if (old.flags?.lodge) source.flags = { ...(source.flags ?? {}), lodge: structuredClone(old.flags.lodge) };
    }
  }

  if (!source) {
    source = structuredClone(old);
    delete source._id;
    // Для самодельных записей без оригинала в библиотеке убираем прежние суффиксы «(Вариант)» из названия.
    for (const rule of item.rules ?? []) {
      if (rule?.key !== 'ChoiceSet' || rule.selection === null || rule.selection === undefined) continue;
      const listed = Array.isArray(rule.choices) ? (rule.choices as Any[]).find((c) => c?.value === rule.selection && typeof c?.label === 'string') : null;
      const label = listed ? loc(listed.label) : choiceLabel(rule.selection);
      if (label && typeof source.name === 'string') {
        const suffix = ` (${label})`;
        if (source.name.includes(suffix)) source.name = source.name.replace(suffix, '').trim();
      }
    }
    for (const rule of source.system?.rules ?? []) delete rule.selection;
    if (source.flags?.pf2e) {
      delete source.flags.pf2e.itemGrants;
      delete source.flags.pf2e.rulesSelections;
    }
  }

  const grantedIds = collectGrantedDescendants(actor, item.id);

  await item.delete();
  const lingering = [...grantedIds].filter((id) => actor.items.has(id));
  if (lingering.length) await actor.deleteEmbeddedDocuments('Item', lingering);

  const [created] = await actor.createEmbeddedDocuments('Item', [source]);
  await removeBonusDuplicatesOfGranted(actor);
  const granterId = old.flags?.pf2e?.grantedBy?.id;
  const granter = typeof granterId === 'string' ? actor.items.get(granterId) : null;
  if (granter && created) {
    const grants = { ...(granter.flags?.pf2e?.itemGrants ?? {}) } as Record<string, Any>;
    let updated = false;
    for (const [key, val] of Object.entries(grants)) {
      if (val?.id === old._id) {
        grants[key] = { ...val, id: created.id };
        updated = true;
      }
    }
    if (updated) await granter.update({ 'flags.pf2e.itemGrants': grants });
  }
}

export async function runBuildCommand(actor: Any, command: BuildCommand, catalog: BuilderCatalog | null, settings: BuildSettings): Promise<void> {
  if (actor.type !== 'character') fail('Конструктор работает только с персонажами');
  // Черты, появившиеся этой командой (и выданные ими: «Знания тэнгу» → «Дополнительные знания»), получают заготовку знания.
  const featsBefore = new Set<string>((actor.itemTypes?.feat ?? []).map((item: Any) => item.id));
  await runCommand(actor, command, catalog, settings);
  const added = new Set<string>((actor.itemTypes?.feat ?? []).map((item: Any) => item.id).filter((id: string) => !featsBefore.has(id)));
  if (added.size) await syncFeatLore(actor, added);
}

async function runCommand(actor: Any, command: BuildCommand, catalog: BuilderCatalog | null, settings: BuildSettings): Promise<void> {
  const strict = settings.strict;
  switch (command.type) {
    case 'pick': {
      const document = await documentOf(command.uuid, command.what);
      if (command.what === 'heritage') {
        if (!actor.ancestry) fail('Сначала выбери родословную');
        const needs = document.system?.ancestry?.slug ?? null;
        if (strict && needs && needs !== slugOf(actor.ancestry)) fail(`Наследие «${document.name}» не подходит родословной «${actor.ancestry.name}»`);
      }
      const source = document.toObject();
      delete source._id;
      source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
      await actor.createEmbeddedDocuments('Item', [source]);
      if (command.what === 'background') await syncBackgroundLore(actor, true);
      // Наследие прежней родословной новой не подходит.
      if (command.what === 'ancestry') {
        const heritage = actor.heritage;
        const needs = heritage?.system?.ancestry?.slug ?? null;
        if (heritage && needs && needs !== slugOf(actor.ancestry)) await heritage.delete();
      }
      break;
    }
    case 'unpick': {
      // Убирается сразу, вместе со всем, что этот выбор дал : особенности уходят с родословной
      // и классом сами (их дал сам предмет), а здесь — наследие и черты, которые без него не имеют смысла.
      const item = actor[command.what];
      if (!item) break;
      const ids = new Set<string>([item.id]);
      const slotted = (groupId: string): void => {
        for (const slot of (actor.feats?.get(groupId)?.feats ?? []) as Any[]) if (slot?.feat?.id) ids.add(slot.feat.id);
        for (const feat of (actor.itemTypes?.feat ?? []) as Any[]) {
          const loc = String(feat.system?.location ?? '');
          if (loc === groupId || loc.startsWith(`${groupId}-`)) ids.add(feat.id);
        }
      };
      if (command.what === 'ancestry') {
        if (actor.heritage) ids.add(actor.heritage.id);
        slotted('ancestry');
      }
      // Черты класса и то, что стоит в их ячейках (архетип), а также классовый архетип 1-го уровня, другому классу не подходят.
      if (command.what === 'class') {
        slotted('class');
        for (const f of (actor.itemTypes?.feat ?? []) as Any[]) {
          if (f.flags?.lodge?.classArchetype === true) ids.add(f.id);
        }
      }
      await actor.deleteEmbeddedDocuments('Item', [...ids].filter((id) => actor.items.has(id)));
      break;
    }
    case 'classArchetype': {
      // Удаляем прежний классовый архетип 1-го уровня
      const old = ((actor.itemTypes?.feat ?? []) as Any[]).filter((f) => f.flags?.lodge?.classArchetype === true);
      for (const f of old) {
        const descIds = [...collectGrantedDescendants(actor, f.id)].filter((id) => actor.items.has(id));
        await f.delete();
        if (descIds.length) await actor.deleteEmbeddedDocuments('Item', descIds.filter((id) => actor.items.has(id)));
      }
      if (!command.uuid) break;
      const meta = CLASS_ARCHETYPES.find((a) => a.uuid === command.uuid);
      if (!meta) fail('Неизвестный классовый архетип');
      const doc = await G.fromUuid(command.uuid);
      if (!doc || doc.documentName !== 'Item') fail('Классовый архетип не найден в библиотеке');
      const src = doc.toObject();
      delete src._id;
      src._stats = { ...(src._stats ?? {}), compendiumSource: doc.uuid };
      src.flags = { ...(src.flags ?? {}), lodge: { ...(src.flags?.lodge ?? {}), classArchetype: true } };
      await actor.createEmbeddedDocuments('Item', [src]);
      break;
    }
    case 'boost': {
      const attribute = command.attribute;
      if (!(ATTRIBUTES as readonly string[]).includes(attribute)) fail('Нет такого атрибута');
      if (command.group === 'ancestry' || command.group === 'ancestry-flaws') {
        const ancestry = actor.ancestry ?? fail('Сначала выбери родословную');
        const alternate: string[] | null = ancestry.system.alternateAncestryBoosts ?? null;
        if (alternate) {
          if (command.group === 'ancestry-flaws') fail('С двумя свободными повышениями изъяна нет');
          const next = alternate.includes(attribute) ? alternate.filter((item) => item !== attribute) : [...alternate, attribute];
          if (next.length > 2) fail('Повышений два — сначала сними одно');
          await ancestry.update({ 'system.alternateAncestryBoosts': next });
        } else await toggleSlotBoost(ancestry, command.group === 'ancestry' ? 'boosts' : 'flaws', attribute, command.slot ?? null);
      } else if (command.group === 'background') {
        await toggleSlotBoost(actor.background ?? fail('Сначала выбери предысторию'), 'boosts', attribute, command.slot ?? null);
      } else if (command.group === 'class') {
        const cls = actor.class ?? fail('Сначала выбери класс');
        const options: string[] = cls.system.keyAbility?.value ?? [];
        if (!options.includes(attribute)) fail(`Ключевым атрибутом у класса «${cls.name}» может быть: ${options.map((slug) => attributeLabel(slug)).join(', ')}`);
        await cls.update({ 'system.keyAbility.selected': attribute });
      } else {
        const level = Number(/^level-(\d+)$/.exec(command.group)?.[1]);
        if (!(BOOST_LEVELS as readonly number[]).includes(level)) fail('Нет такой группы повышений');
        if (level > actor.level) fail(`Повышения ${level} уровня появятся на ${level} уровне`);
        const source = G.foundry.utils.mergeObject(actor.toObject().system.build ?? {}, { attributes: { boosts: {} } });
        const boosts: string[] = (source.attributes.boosts[level] ??= []);
        if (boosts.includes(attribute)) boosts.splice(boosts.indexOf(attribute), 1);
        else {
          const allowed = Number(actor.system.build.attributes.allowedBoosts?.[level] ?? 4) || 0;
          if (strict && boosts.length >= allowed) fail(`Все повышения этого уровня (${allowed}) уже выбраны — сначала сними одно`);
          boosts.push(attribute);
        }
        await actor.update({ 'system.build': source });
      }
      break;
    }
    case 'alternateBoosts': {
      const ancestry = actor.ancestry ?? fail('Сначала выбери родословную');
      await ancestry.update({ 'system.alternateAncestryBoosts': command.value ? [] : null });
      break;
    }
    case 'trainSkill': {
      const flags = flagsOf(actor);
      const known = new Set([...skillSlugs(), ...loreItems(actor).map((item) => loreKey(item))]);
      if (!known.has(command.key)) fail('Нет такого навыка');
      if (command.value) {
        if (flags.trained.includes(command.key)) break;
        const rank = command.key.startsWith('lore:') ? 1 : Number(actor.system.skills?.[command.key]?.rank ?? 0) || 0;
        if (rank > 0) fail('Этот навык уже обучен');
        if (strict && flags.trained.length >= trainedAllowed(actor)) fail(`Свободных навыков больше нет: можно обучить ${trainedAllowed(actor)}`);
        flags.trained.push(command.key);
      } else {
        if (!flags.trained.includes(command.key)) break;
        flags.trained = flags.trained.filter((key) => key !== command.key);
        const nextOver = (flags.overlapped ?? []).filter((key) => key !== command.key);
        // Повышения навыка, который перестал быть обученным, остаются: первое из них и обучит его.
        const lore = command.key.startsWith('lore:') ? actor.items.get(command.key.slice(5)) : null;
        if (lore && isPickedLore(lore)) await lore.delete();
        await actor.update({ 'flags.lodge.build.trained': flags.trained, 'flags.lodge.build.overlapped': nextOver });
        break;
      }
      await actor.update({ 'flags.lodge.build.trained': flags.trained });
      break;
    }
    case 'trainLore': {
      const name = command.name.trim();
      if (!name) fail('Назови знание: например, «Знание кузнечного дела»');
      if (loreItems(actor).some((item) => item.name.toLowerCase() === name.toLowerCase())) fail('Такое знание уже есть');
      const flags = flagsOf(actor);
      if (strict && flags.trained.length >= trainedAllowed(actor)) fail(`Свободных навыков больше нет: можно обучить ${trainedAllowed(actor)}`);
      const [created] = await actor.createEmbeddedDocuments('Item', [{ type: 'lore', name, img: 'systems/pf2e/icons/default-icons/lore.svg', system: { proficient: { value: 1 } }, flags: { lodge: { buildPick: true } } }]);
      if (!created) fail('Знание не создалось');
      await actor.update({ 'flags.lodge.build.trained': [...flags.trained, loreKey(created)] });
      break;
    }
    case 'renameLore': {
      const name = command.name.trim();
      const lore = command.key.startsWith('lore:') ? actor.items.get(command.key.slice(5)) : null;
      if (!lore || lore.type !== 'lore') fail('Это не знание — переименовать можно только знание');
      if (!name) fail('Назови знание: например, «Знание растений»');
      if (loreItems(actor).some((item) => item.id !== lore.id && item.name.toLowerCase() === name.toLowerCase())) fail('Такое знание уже есть');
      if (name !== lore.name) await lore.update({ name });
      break;
    }
    case 'increaseSkill': {
      const level = Math.trunc(command.level);
      if (!increaseLevels(actor).includes(level)) fail(`На ${level} уровне повышения навыка нет`);
      const flags = flagsOf(actor);
      if (command.key === null) {
        if (!(String(level) in flags.increases)) break;
        await actor.update({ [`flags.lodge.build.increases.-=${level}`]: null });
        break;
      }
      const lore = command.key.startsWith('lore:') ? actor.items.get(command.key.slice(5)) : null;
      if (!lore && !skillSlugs().includes(command.key)) fail('Нет такого навыка');
      // Ранг навыка перед этим повышением: то, что есть без него.
      const now = lore ? Number(lore.system?.proficient?.value ?? 0) || 0 : Number(actor.system.skills?.[command.key]?.rank ?? 0) || 0;
      const laterOrSame = Object.entries(flags.increases).filter(([at, key]) => key === command.key && Number(at) >= level && Number(at) <= actor.level).length;
      const before = Math.max(0, now - laterOrSame);
      if (strict && before + 1 > maxRankAt(level)) fail(`На ${level} уровне навык можно поднять не выше, чем до «${RANK_LABELS[maxRankAt(level)]}»`);
      if (before >= 4) fail('Навык уже легендарный');
      await actor.update({ [`flags.lodge.build.increases.${level}`]: command.key });
      break;
    }
    case 'language': {
      if (!(command.slug in (G.CONFIG.PF2E.languages ?? {}))) fail('Нет такого языка');
      const source: string[] = [...(actor._source.system.details?.languages?.value ?? [])];
      const granted = new Set<string>((actor.system.build?.languages?.granted ?? []).map((item: Any) => String(item.slug)));
      if (command.value) {
        if (source.includes(command.slug) || granted.has(command.slug)) fail('Этот язык персонаж уже знает');
        const max = Number(actor.system.build?.languages?.max ?? 0) || 0;
        if (strict && source.filter((slug) => !granted.has(slug)).length >= max) fail(`Языков больше выбрать нельзя: можно ${max}`);
        source.push(command.slug);
      } else if (source.includes(command.slug)) source.splice(source.indexOf(command.slug), 1);
      else break;
      await actor.update({ 'system.details.languages.value': source });
      break;
    }
    case 'feat': {
      const group = actor.feats?.get(command.groupId) ?? fail('У персонажа нет такой группы черт');
      const slot = group.slots?.[command.slotId] ?? fail('У персонажа нет такой ячейки');
      if (slot.id === actor.background?.id) fail('Эту черту даёт предыстория — она меняется вместе с ней');
      const old = slot.feat ?? null;
      if (command.uuid === null) {
        if (old) {
          const descIds = [...collectGrantedDescendants(actor, old.id)].filter((id) => actor.items.has(id));
          await old.delete();
          if (descIds.length) await actor.deleteEmbeddedDocuments('Item', descIds.filter((id) => actor.items.has(id)));
        }
        break;
      }
      if (old?.sourceId === command.uuid) break;
      if (strict) {
        if (!catalog) fail('Каталог конструктора не подключён');
        const option = buildOptions(actor, catalog, { what: 'feat', groupId: command.groupId, slotId: command.slotId }).find((item) => item.uuid === command.uuid);
        if (!option) fail('Эта черта не подходит для этой ячейки');
        if (!option!.available) fail(option!.reasons.filter((reason) => !reason.startsWith('Проверь сам')).join('. ') || 'Эту черту сейчас взять нельзя');
      }
      const document = await documentOf(command.uuid, 'feat');
      if (old) {
        const descIds = [...collectGrantedDescendants(actor, old.id)].filter((id) => actor.items.has(id));
        await old.delete();
        if (descIds.length) await actor.deleteEmbeddedDocuments('Item', descIds.filter((id) => actor.items.has(id)));
      }
      const refreshed = actor.feats.get(command.groupId);
      const created = await refreshed.insertFeat(document, command.slotId);
      if (!created?.length) fail(`«${document.name}» не подходит для этой ячейки`);
      break;
    }
    case 'bonusFeat': {
      const document = await documentOf(command.uuid, 'feat');
      const created = await actor.feats.bonus.insertFeat(document, null);
      if (!created?.length) fail(`«${document.name}» не добавилась`);
      break;
    }
    case 'removeFeat': {
      const item = actor.items.get(command.itemId);
      if (!item || item.type !== 'feat') fail('Этой черты у персонажа уже нет');
      if (item.category === 'classfeature' || item.category === 'ancestryfeature') fail('Особенности класса и родословной уходят вместе с ними');
      const descIds = [...collectGrantedDescendants(actor, item.id)].filter((id) => actor.items.has(id));
      await item.delete();
      if (descIds.length) await actor.deleteEmbeddedDocuments('Item', descIds.filter((id) => actor.items.has(id)));
      break;
    }
    case 'rechoose':
    case 'pickChoice': {
      const item = actor.items.get(command.itemId);
      if (!item) fail('Этой записи у персонажа уже нет');
      const wasBackground = item.type === 'background' ? item.id : null;
      await recreate(actor, item);
      if (wasBackground && actor.background) {
        const lores = loreItems(actor).filter((lore) => lore.flags?.lodge?.backgroundLore === wasBackground);
        if (lores.length) await actor.updateEmbeddedDocuments('Item', lores.map((lore) => ({ _id: lore.id, 'flags.lodge.backgroundLore': actor.background.id })));
        else await syncBackgroundLore(actor, true);
      }
      break;
    }
    case 'clearChoice': {
      const item = actor.items.get(command.itemId);
      if (!item) fail('Этой записи у персонажа уже нет');
      const rawRules: Any[] = Array.isArray(item._source?.system?.rules) ? structuredClone(item._source.system.rules) : [];
      const targetIdx = typeof command.ruleIndex === 'number' ? command.ruleIndex : null;
      const clearedFlags = new Set<string>();
      let changed = false;
      for (let i = 0; i < rawRules.length; i++) {
        const r = rawRules[i];
        if (!r || r.key !== 'ChoiceSet') continue;
        if (targetIdx !== null && i !== targetIdx) continue;
        if (r.selection !== undefined && r.selection !== null) {
          delete r.selection;
          changed = true;
        }
        if (typeof r.flag === 'string' && r.flag) clearedFlags.add(r.flag);
      }
      if (!changed && !clearedFlags.size) break;
      const patch: Json = { 'system.rules': rawRules };
      // Если выбор менял название предмета («Наследие (Вариант)») — возвращаем базовое название.
      let nextName = String(item.name ?? '');
      for (let i = 0; i < rawRules.length; i++) {
        const origRule = item._source?.system?.rules?.[i];
        if (!origRule || origRule.key !== 'ChoiceSet') continue;
        if (targetIdx !== null && i !== targetIdx) continue;
        if (origRule.selection === undefined || origRule.selection === null) continue;
        if (origRule.adjustName === false) continue;
        const listed = Array.isArray(origRule.choices)
          ? (origRule.choices as Any[]).find((c) => c?.value === origRule.selection && typeof c?.label === 'string')
          : null;
        const oldLabel = listed ? loc(listed.label) : choiceLabel(origRule.selection);
        if (oldLabel && nextName.endsWith(` (${oldLabel})`)) {
          nextName = nextName.slice(0, -(` (${oldLabel})`.length)).trim();
        }
      }
      if (nextName && nextName !== item.name) patch['name'] = nextName;
      const curSel = (item._source?.flags?.pf2e?.rulesSelections ?? {}) as Record<string, unknown>;
      for (const fl of clearedFlags) {
        if (fl in curSel) patch[`flags.pf2e.rulesSelections.-=${fl}`] = null;
      }
      await item.update(patch);
      // Удаляем только подпредметы, явно выданные этим выбором (саму особенность/черту НЕ удаляем!).
      const itemGrants = (item._source?.flags?.pf2e?.itemGrants ?? {}) as Record<string, { id?: string }>;
      const toDelete = new Set<string>();
      if (targetIdx === null) {
        for (const id of collectGrantedDescendants(actor, item.id)) toDelete.add(id);
      } else {
        for (const [grantKey, grantVal] of Object.entries(itemGrants)) {
          if (!grantVal?.id || !actor.items.has(grantVal.id)) continue;
          const grantedItem = actor.items.get(grantVal.id);
          const srcRuleFlag = String(grantedItem?.flags?.pf2e?.grantedBy?.origin?.rollOption ?? '');
          const matchesFlag = [...clearedFlags].some((fl) => grantKey.includes(fl) || srcRuleFlag.includes(fl));
          if (matchesFlag) {
            toDelete.add(String(grantVal.id));
            for (const sub of collectGrantedDescendants(actor, String(grantVal.id))) toDelete.add(sub);
          }
        }
      }
      const delIds = [...toDelete].filter((id) => id !== item.id && actor.items.has(id));
      if (delIds.length) await actor.deleteEmbeddedDocuments('Item', delIds);
      await reconcileBuild(actor);
      break;
    }
    case 'level': {
      const value = Math.max(1, Math.min(20, Math.trunc(command.value)));
      await actor.update({ 'system.details.level.value': value });
      break;
    }
    case 'rename': {
      const name = command.name.trim();
      if (!name) fail('Имя не может быть пустым');
      await actor.update({ name, 'prototypeToken.name': name });
      break;
    }
    case 'freeArchetype': {
      await actor.update({ 'flags.lodge.freeArchetype': command.value === true });
      break;
    }
    case 'buy': {
      const document = await G.fromUuid(command.uuid);
      const kit = document?.type === 'kit';
      if (!document || document.documentName !== 'Item' || !(kit || document.isOfType?.('physical'))) fail('Это не предмет снаряжения');
      if (!command.free) {
        const cost = stackCopper(document);
        const have = walletCopper(actor);
        if (cost > have) fail(`Не хватает монет: «${document.name}» стоит ${coinsText(cost)}, а есть ${coinsText(have)}`);
        if (cost > 0 && (await actor.inventory.removeCoins({ cp: cost })) === false) fail('Монеты не списались');
      }
      if (kit) {
        // Набор раскладывается на предметы; вещи в рюкзаке ссылаются на него по идентификатору — их сохраняем.
        const granted: Any[] = await document.createGrantedItems({ size: actor.size });
        if (!granted.length) fail('Набор «' + document.name + '» не раскрылся: в библиотеке нет его предметов');
        await actor.createEmbeddedDocuments('Item', granted.map((item) => item.toObject()), { keepId: true });
      } else if (command.spellUuid) {
        const spell = await G.fromUuid(command.spellUuid);
        if (!spell || spell.type !== 'spell') fail('В библиотеке нет такого заклинания');
        const source = embedSpellIntoItem(document, spell, command.spellUuid);
        await actor.createEmbeddedDocuments('Item', [source]);
      } else await actor.inventory.add(document, { stack: true });
      break;
    }
    case 'sell': {
      const item = actor.items.get(command.itemId);
      if (!item) fail('Этого предмета у персонажа уже нет');
      const refund = command.refund && !item.flags?.pf2e?.grantedBy ? stackCopper(item) : 0;
      await item.delete();
      if (refund > 0) await actor.inventory.addCoins(coinsOf(refund));
      break;
    }
    case 'setCoins': {
      if (command.coins) {
        await setWallet(actor, command.coins);
        break;
      }
      const want = Math.max(0, Math.min(100_000_000, Math.round(Number(command.copper) || 0)));
      const have = walletCopper(actor);
      if (want > have) await actor.inventory.addCoins(coinsOf(want - have));
      else if (want < have) await actor.inventory.removeCoins({ cp: have - want });
      break;
    }
    case 'customWeapon': {
      const weapon = command.weapon;
      const name = String(weapon.name ?? '').trim();
      if (!name) fail('Назови оружие или атаку: например, «Клюв»');
      if (!['d4', 'd6', 'd8', 'd10', 'd12'].includes(weapon.die)) fail('Кость урона — от d4 до d12');
      if (!(weapon.damageType in (G.CONFIG.PF2E.damageTypes ?? {}))) fail('Неизвестный тип урона');
      const group = weapon.group && weapon.group in (G.CONFIG.PF2E.weaponGroups ?? {}) ? weapon.group : null;
      const range = Number(weapon.range) > 0 ? Math.round(Number(weapon.range) / 5) * 5 : null;
      const traits = (weapon.traits ?? []).filter((trait) => trait in (G.CONFIG.PF2E.weaponTraits ?? {}));
      const dieLabel = `1${weapon.die} ${loc(G.CONFIG.PF2E.damageTypes[weapon.damageType])}`;
      if (weapon.category === 'unarmed') {
        // Атака без оружия (клюв, когти): правило Strike в черте вне ячеек — всегда готова, в руки не берётся.
        const slug = sluggify(name) || 'custom-attack';
        await actor.createEmbeddedDocuments('Item', [
          {
            type: 'feat',
            name: `Своя атака: ${name}`,
            img: 'systems/pf2e/icons/default-icons/melee.svg',
            system: {
              category: 'bonus',
              level: { value: 0 },
              traits: { value: [], rarity: 'common' },
              description: { value: `<p>Своя атака без оружия: ${name}, ${dieLabel}.</p>` },
              rules: [{ key: 'Strike', slug, label: name, category: 'unarmed', group: group ?? 'brawling', range: range ? { increment: range } : null, traits: [...new Set(['unarmed', ...traits])], damage: { base: { damageType: weapon.damageType, dice: 1, die: weapon.die } } }],
            },
            flags: { lodge: { customAttack: true, customText: dieLabel } },
          },
        ]);
      } else {
        if (!['simple', 'martial', 'advanced'].includes(weapon.category)) fail('Владение: простое, воинское или особое');
        await actor.createEmbeddedDocuments('Item', [
          {
            type: 'weapon',
            name,
            img: 'systems/pf2e/icons/default-icons/weapon.svg',
            system: {
              category: weapon.category,
              group,
              baseItem: null,
              damage: { dice: 1, die: weapon.die, damageType: weapon.damageType },
              range,
              traits: { value: traits, rarity: 'common' },
              usage: { value: 'held-in-one-hand' },
              bulk: { value: 1 },
              quantity: 1,
              description: { value: '<p>Своё оружие: в библиотеке такого нет.</p>' },
            },
            flags: { lodge: { custom: true } },
          },
        ]);
      }
      break;
    }
    case 'customEquipment': {
      const entry = command.item;
      const name = String(entry.name ?? '').trim();
      if (!name) fail('Назови предмет: например, «Талисман гильдии»');
      const bulkRaw = String(entry.bulk ?? '').trim().toLowerCase();
      let bulkValue = 0;
      if (bulkRaw === 'l' || bulkRaw === 'л') bulkValue = 0.1;
      else if (bulkRaw && bulkRaw !== '-' && bulkRaw !== '—') {
        const parsed = Number(bulkRaw.replace(',', '.'));
        if (Number.isFinite(parsed) && parsed >= 0) bulkValue = parsed;
      }
      const priceValue = parseCustomPrice(String(entry.price ?? ''));
      const desc = String(entry.description ?? '').trim();
      const quantity = Math.max(1, Math.trunc(Number(entry.quantity ?? 1) || 1));
      const escaped = desc.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br />');
      await actor.createEmbeddedDocuments('Item', [
        {
          type: 'equipment',
          name,
          img: 'systems/pf2e/icons/default-icons/equipment.svg',
          system: {
            level: { value: 0 },
            traits: { value: [], rarity: 'common' },
            usage: { value: 'carried' },
            bulk: { value: bulkValue },
            price: { value: priceValue },
            quantity,
            description: { value: escaped ? `<p>${escaped}</p>` : '<p>Своё снаряжение (для памяти).</p>' },
          },
          flags: { lodge: { custom: true, customEquipment: true } },
        },
      ]);
      break;
    }
    case 'learnSpell':
      await learnSpell(actor, command.entryId, command.uuid, command.rank ?? null, { extra: command.extra === true });
      break;
    case 'forgetSpell':
      await forgetSpell(actor, command.itemId);
      break;
    case 'prepareSpell':
      await prepareSlot(actor, command.entryId, command.rank, Math.trunc(command.slot), { itemId: command.itemId ?? null, uuid: command.uuid ?? null, fromTradition: command.fromTradition === true });
      break;
    case 'signatureSpell':
      await setSignature(actor, command.itemId, command.value);
      break;
    case 'spellTradition':
      await setTradition(actor, command.entryId, command.tradition);
      break;
    case 'addSpellEntry':
      await addSpellEntry(actor, command.kind, command.tradition, command.ability ?? null);
      break;
    case 'setEntrySlots':
      await setEntrySlots(actor, command.entryId, command.rank, command.max);
      break;
    case 'removeSpellEntry':
      await removeSpellEntry(actor, command.entryId);
      break;
    case 'learnRitual':
      await learnRitual(actor, command.uuid);
      break;
    case 'customizeItem':
      await customizeItem(actor, command.itemId, command.customize, catalog, strict);
      break;
  }
  await reconcileBuild(actor);
}

/** Встраивает заклинание в копию свитка, палочки или колоды чар по правилам PF2e. */
export function embedSpellIntoItem(itemDoc: Any, spellDoc: Any, spellUuid: string): Json {
  const slug = String(itemDoc.slug ?? itemDoc.system?.slug ?? '');
  const subtype = String(itemDoc.category ?? itemDoc.system?.category ?? '');
  const level = Number(itemDoc.level ?? itemDoc.system?.level?.value ?? 1) || 1;
  const spec = detectSpellContainer({
    slug,
    type: String(itemDoc.type ?? ''),
    subtype,
    level,
    hasSpell: Boolean(itemDoc.system?.spell || itemDoc.flags?.lodge?.embeddedSpell),
  });
  const baseRank = Number(spellDoc.baseRank ?? spellDoc.system?.level?.value ?? 1) || 1;
  const cantrip = Boolean(spellDoc.isCantrip || (spellDoc.system?.traits?.value ?? []).includes('cantrip'));
  if (spec?.cantripOnly && !cantrip) fail('В колоду чар можно положить только чары (0 ранг)');
  const maxRank = spec?.maxRank ?? (cantrip ? 0 : baseRank);
  if (!spec?.cantripOnly && !cantrip && baseRank > maxRank) fail(`«${spellDoc.name}» — заклинание выше ${maxRank} ранга`);

  const source = typeof itemDoc.toObject === 'function' ? itemDoc.toObject() : structuredClone(itemDoc);
  delete source._id;
  if (itemDoc.uuid) source._stats = { ...(source._stats ?? {}), compendiumSource: itemDoc.uuid };

  const spellSource = typeof spellDoc.toObject === 'function' ? spellDoc.toObject() : structuredClone(spellDoc);
  delete spellSource._id;
  spellSource._stats = { ...(spellSource._stats ?? {}), compendiumSource: spellUuid };
  const targetRank = spec?.cantripOnly ? baseRank : maxRank;
  spellSource.system = { ...(spellSource.system ?? {}), location: { value: null, heightenedLevel: targetRank } };

  const isWand = subtype === 'wand' || /wand/i.test(slug);
  const rankNote = !spec?.cantripOnly && targetRank > baseRank ? ` (${targetRank} ранг)` : '';
  if (subtype === 'scroll') source.name = `Свиток: ${spellDoc.name}${rankNote}`;
  else if (/^magic-wand-/.test(slug)) source.name = `Волшебная палочка: ${spellDoc.name}${rankNote}`;
  else source.name = `${String(source.name ?? itemDoc.name)}: ${spellDoc.name}${rankNote}`;

  if (source.type === 'consumable') {
    source.system = { ...(source.system ?? {}), spell: spellSource };
  } else {
    source.flags = {
      ...(source.flags ?? {}),
      lodge: {
        ...(source.flags?.lodge ?? {}),
        embeddedSpell: { uuid: spellUuid, name: String(spellDoc.name), rank: targetRank, kind: isWand ? 'wand' : 'scroll', uses: 1, max: 1 },
      },
    };
  }
  return source;
}

function parseCustomPrice(text: string): { pp?: number; gp?: number; sp?: number; cp?: number } {
  const clean = text.trim().toLowerCase();
  if (!clean) return {};
  const out: { pp?: number; gp?: number; sp?: number; cp?: number } = {};
  const matchAll = [...clean.matchAll(/(\d+)\s*(пм|pp|зм|gp|см|sp|мм|cp)/gi)];
  if (matchAll.length) {
    for (const m of matchAll) {
      const num = Math.max(0, Math.trunc(Number(m[1])));
      const u = m[2]!.toLowerCase();
      if (u === 'пм' || u === 'pp') out.pp = (out.pp ?? 0) + num;
      else if (u === 'зм' || u === 'gp') out.gp = (out.gp ?? 0) + num;
      else if (u === 'см' || u === 'sp') out.sp = (out.sp ?? 0) + num;
      else if (u === 'мм' || u === 'cp') out.cp = (out.cp ?? 0) + num;
    }
    return out;
  }
  const plain = Number(clean.replace(',', '.'));
  if (Number.isFinite(plain) && plain > 0) return { gp: Math.trunc(plain) };
  return {};
}
