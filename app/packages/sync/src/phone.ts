/**
 * Что Ложа показывает телефону игрока : привязка к персонажу, лист, бой, журнал, часы, карточки.
 * Всё уже посчитано на ноутбуке; телефон только показывает.
 * Числа врагов сюда не попадают вовсе — их скрывает Ложа , а не телефон.
 */
import type {
  BasicActionRequest,
  ClockView,
  CounteractRequest,
  CounteractResult,
  CraftPendingInfo,
  FlatCheckInputMap,
  FlatCheckPrompt,
  PhoneCounteractTarget,
  PhoneSubsystem,
  ReactionReminder,
  RollInput,
  RollPreview,
  RollRequest,
  RollResult,
  SheetView,
  SpellVariantView,
  SustainReminder,
} from '@lodge/core';
import type { CardView } from '@lodge/data';

/** Контекст для переброса проваленной чистой проверки очком героизма без повторной траты ячейки. */
export interface FlatCheckRerollContext {
  /** Номер записи журнала Ложи, породившей провал (для защиты от повторного переброса с телефона и из Ложи). */
  eventId?: number;
  failed: FlatCheckPrompt;
  remaining: FlatCheckPrompt[];
  actionKind: 'roll' | 'basic-action' | 'spell-save' | 'spell-effect' | 'summon' | 'activate-item';
  request?: RollRequest | BasicActionRequest;
  activateItem?: { itemId: string; activationId: string; targetId?: string | null };
  targetId?: string | null;
  targetIds?: string[];
  input?: RollInput;
  entryId?: string | null;
  slot?: number | null;
  spellSave?: {
    spellId: string;
    rank?: number | null;
    overlayId?: string | null;
    actions?: 1 | 2 | 3 | null;
    variantId?: string | null;
    hasDamage?: boolean;
    statistic: 'fortitude' | 'reflex' | 'will';
    dc: number;
    basic: boolean;
    title: string;
    noSave?: boolean;
    degreeShift?: number | null;
    damageInput?: RollInput;
    itemCast?: import('@lodge/core').ItemCastContext | null;
  };
}

/** Куда ведёт ссылка из текста карточки (совпадает с LinkTarget Ложи). */
export interface PhoneLinkTarget {
  uuid: string;
  name: string;
  kind: string;
  page: string | null;
}

/** Карточка предмета, черты, заклинания или записи библиотеки. */
/** Вещь в добыче или у торговца — как её видит игрок (неопознанная — только «странное» название). */
export interface PhoneStashItem {
  id: string;
  name: string;
  img: string | null;
  type: string;
  level: number | null;
  /** Сколько штук; null — у торговца «сколько угодно». */
  quantity: number | null;
  identified: boolean;
  /** Запись библиотеки для описания; у неопознанной — нет. */
  uuid: string | null;
  /** Цена пачки («1 см за 10 шт.»), только у торговца. */
  price: string | null;
  priceCp: number;
  per: number;
}

/** Картинка, показанная игрокам во вкладке «Добыча» (без имени файла). */
export interface PhoneStashImage {
  id: string;
  img: string;
}

/** Добыча, торговец или картинка, показанные этому персонажу (0.1.7). */
export interface PhoneStash {
  id: string;
  kind: 'loot' | 'merchant' | 'image';
  name: string;
  items: PhoneStashItem[];
  /** Монеты в добыче — кучками («30 зм 5 см»): Ведущий может разделить их на доли, игрок — забрать часть. */
  piles: { id: string; text: string; copper: number; coins?: { pp: number; gp: number; sp: number; cp: number } }[];
  /** Что персонаж может продать этому торговцу и за сколько (по правилам — полцены, сокровища — полная). */
  offers: { itemId: string; name: string; quantity: number; price: string; priceCp: number }[];
  /** Показанные картинки (для kind === 'image'). */
  images?: PhoneStashImage[];
}

export interface PhoneCard {
  card: CardView;
  links: Record<string, PhoneLinkTarget | null>;
  page: string | null;
}

/** Подписи для расшифровки вставок в текстах (совпадает с RichLabels пакета ui). */
export interface PhoneLabels {
  checks: Record<string, string>;
  damage: Record<string, string>;
  shapes: Record<string, string>;
  traits: Record<string, { label: string; description: string | null }>;
}

/** Доступная для выбора на телефоне цель (из боя или группы). */
export interface PhoneTargetOption {
  id: string;
  name: string;
  img: string | null;
  alliance: 'party' | 'opposition' | null;
  dead?: boolean;
  inCombat?: boolean;
}

/** К какому персонажу привязан телефон (и его спутники). */
export interface PhoneBinding {
  campaign: { id: string; name: string } | null;
  actor: { id: string; name: string; img: string | null } | null;
  /** Персонаж — копия своего персонажа этого телефона: его номер на телефоне. Нет — лист выдал Ведущий. */
  own?: { ownId: string } | null;
  /** Связанные спутники привязанного персонажа. */
  companions?: { id: string; name: string; kind: 'animal' | 'construct' | 'eidolon' | 'familiar' | 'summon'; img: string | null }[];
  /** Персонажи группы и союзники (для выбора цели вне боя и при лечении/баффах). */
  party?: PhoneTargetOption[];
}

export type PhoneSide = 'party' | 'enemy' | 'other';

export interface PhoneCombatant {
  id: string;
  actorId?: string;
  /** Имя; у нераскрытых врагов — «Неизвестное существо 1». */
  name: string;
  img: string | null;
  side: PhoneSide;
  alliance?: 'party' | 'opposition' | null;
  /** Это персонаж этого телефона. */
  you: boolean;
  current: boolean;
  next: boolean;
  defeated: boolean;
  delayed: boolean;
  /** Инициатива — только у группы: числа врагов игрокам не показываются. */
  initiative: number | null;
  /** Здоровье числами — только у группы. */
  hp: { value: number; max: number; temp: number } | null;
  /** Здоровье словами — у врагов и прочих («ранен», «тяжело ранен»). */
  hpWord: string | null;
  /** «Испуган 2», «Сбит с ног». */
  conditions: string[];
  /** Цель отмечена как «Добыча» участника группы. */
  hunted?: boolean;
}

export interface PhoneCombat {
  id: string;
  name: string;
  started: boolean;
  round: number;
  /** Чей ход — имя уже с учётом скрытия. */
  currentName: string | null;
  yourTurn: boolean;
  youNext: boolean;
  combatants: PhoneCombatant[];
}

export interface PhoneEvent {
  id: number;
  at: number;
  round: number | null;
  kind: string;
  /** Главная строка: «Валерос: Удар — 23, попадание». */
  text: string;
  /** Подробности: «ОЗ 94 → 80». */
  lines: string[];
  /** Степень успеха главной проверки, если это бросок d20 или испытание. */
  outcome?: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null;
  /** Степень успеха для соответствующих строк подробностей (спасброски и т.д.). */
  lineOutcomes?: (('criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null)[]) | null;
  /** Событие касается персонажа этого телефона. */
  mine: boolean;
  /** Скрытая проверка: подробности скрыты для игрока. */
  secret?: boolean;
  /** Можно перебросить чистую проверку прямо из журнала за очко героизма. */
  canHeroReroll?: boolean;
  /** Вид чистой проверки для кнопки переброса в журнале. */
  rerollKind?: 'dying' | 'recovery' | 'overcharge-wand' | 'drug-activation';
}

/** Превью броска для телефона: без КБ/КС врагов и без подсказок карты . */
export interface PhoneRollPreview extends Omit<RollPreview, 'situation'> {
  dcHidden?: boolean;
  secret?: boolean;
  targets?: { id: string; name: string }[];
  variants?: SpellVariantView[];
  selectedVariantId?: string | null;
  showMapPicker?: boolean;
  map?: 0 | 1 | 2;
  canSpendSlot?: boolean;
  spendSlot?: boolean;
  hideVariants?: boolean;
  performVariants?: { slug: string; label: string; virtuosic?: boolean }[];
  selectedPerformVariant?: string | null;
  maxTargets?: number | null;
  shardDistribution?: { total: number; perAction: number; diceFaces: number; flatPerShard: number } | null;
  recipientOptions?: { id: string; name: string }[];
  selectedRecipientId?: string | null;
  ammoWarning?: string | null;
}

/** Результат по одной цели в многоцелевом броске. */
export interface PhoneRollOutcomeItem {
  targetId: string | null;
  targetName: string | null;
  result: RollResult;
  canHeroReroll?: boolean;
  flatReroll?: FlatCheckRerollContext | null;
}

/** Ответ телефона на запрос броска или действия. */
export interface PhoneRollActionResponse {
  ok: boolean;
  result?: RollResult;
  multiResults?: PhoneRollOutcomeItem[];
  note?: string | null;
  notes?: string[];
  secret?: boolean;
  canHeroReroll?: boolean;
  flatReroll?: FlatCheckRerollContext | null;
  craftPending?: CraftPendingInfo | null;
  /** Для «Зачарованного удара» Магуса (если заклинание со спасброском). */
  saveSpec?: {
    spellId: string;
    rank: number;
    title: string;
    statistic: 'fortitude' | 'reflex' | 'will';
    dc: number;
    basic: boolean;
    hasDamage: boolean;
    targetIds: string[];
    isArea: boolean;
    itemCast?: import('@lodge/core').ItemCastContext | null;
    spellUuid?: string | null;
  } | null;
  /** Для overcharge-wand: данные заклинания, чтобы сразу запустить его после перегрузки. */
  overcharge?: {
    itemId: string;
    itemName: string;
    broken: boolean;
    destroyed: boolean;
    spellUuid: string | null;
    rank: number;
    spellView: import('@lodge/core').ItemSpellFullView | null;
    itemCast: import('@lodge/core').ItemCastContext | null;
  } | null;
  error?: string;
}

/** Входящий запрос от Ведущего на бросок (спасбросок, инициатива, восстановление, недуг). */
export interface PhoneGmRollAsk {
  askId: string;
  actorId: string;
  actorName: string;
  kind: 'save' | 'initiative' | 'dying' | 'recovery' | 'affliction' | 'subsystem' | 'damage';
  preview: PhoneRollPreview;
  sourceTitle?: string | null;
  secret?: boolean;
}

/** Сведения о данных правил: по ним телефон понимает, что на ноутбуке данные новее. */
export interface LibraryVersion {
  /** Когда собрана база: ISO-строка. */
  builtAt: string;
  pf2e: string;
  translation: string;
  /** Устройство базы телефона (player-db.ts, PLAYER_DB_FORMAT); нет — 1. */
  format?: number;
}

/** Здоровье словами по порогам . */
export function hpWord(value: number, max: number, defeated = false): string {
  if (defeated) return 'выбыл';
  if (!(max > 0)) return '—';
  if (value <= 0) return 'повержен';
  const share = value / max;
  if (share >= 1) return 'невредим';
  if (share > 0.75) return 'слегка ранен';
  if (share > 0.5) return 'ранен';
  if (share > 0.25) return 'тяжело ранен';
  return 'едва держится';
}

export type PhoneReactionReminder = ReactionReminder;
export type PhoneSustainReminder = SustainReminder;

export interface PhoneCounteractPreview {
  title: string;
  statisticLabel: string;
  modifier: number;
  counteractRank: number;
  targetName: string | null;
  canSpendSlot: boolean;
}

export type { ClockView, CounteractRequest, CounteractResult, FlatCheckInputMap, PhoneCounteractTarget, PhoneSubsystem, SheetView };
