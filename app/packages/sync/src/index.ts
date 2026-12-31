/**
 * Протокол связи Ложи (ноутбук Ведущего) и Путеискателя (телефон игрока).
 *
 * Постоянный ключ телефона, привязка к персонажу, лист, бой, журнал и часы.
 * Персонаж синхронизируется в обе стороны: правки игрока на телефоне меняют персонажа в Ложе,
 * правки Ведущего — копию на телефоне; разошедшиеся за время разрыва копии Ведущий сводит выбором версии.
 * Личные броски с телефона остаются локальными.
 */
import type {
  BasicActionRequest,
  BasicActionView,
  CheckResult,
  ChoiceQuestion,
  CraftPendingInfo,
  CounteractRequest,
  CounteractResult,
  FlatCheckInputMap,
  FlatCheckPrompt,
  ItemCastContext,
  RollInput,
  RollRequest,
  RollResult,
} from '@lodge/core';
import type { PatchOp } from './patch.ts';
import type {
  ClockView,
  FlatCheckRerollContext,
  LibraryVersion,
  PhoneBinding,
  PhoneCard,
  PhoneCombat,
  PhoneCounteractPreview,
  PhoneCounteractTarget,
  PhoneEvent,
  PhoneGmRollAsk,
  PhoneLabels,
  PhoneReactionReminder,
  PhoneRollOutcomeItem,
  PhoneRollPreview,
  PhoneStash,
  PhoneSubsystem,
  PhoneSustainReminder,
  SheetView,
} from './phone.ts';
import type { SourceDiff } from './source-sync.ts';

export * from './patch.ts';
export * from './phone.ts';
export * from './source-sync.ts';

/**
 * Номер версии протокола. Не совпал — телефон показывает «обновите приложение».
 * 14 — камера карты: передача кадров с телефона в Ложу для распознавания меток .
 */
export const PROTOCOL_VERSION = 14;

/** Режим работы телефона в роли камеры над картой. */
export type CameraStreamMode = 'capture' | 'paused';

/** Больше этого свой персонаж с телефона не принимается, байт (персонаж 5 уровня — около 100–600 КБ). */
export const MAX_CHARACTER_BYTES = 4 * 1024 * 1024;

/** Что Ложа сделала с присланным персонажем. */
export type CharacterStatus =
  /** Копии в кампании ещё не было — создана, телефон показывает её. */
  | 'created'
  /** Копия есть, а персонаж изменился — ждёт решения Ведущего. */
  | 'pending'
  /** Ничего не изменилось с прошлого раза. */
  | 'same'
  /** Ведущий принял изменения. */
  | 'accepted'
  /** Ведущий оставил прежнюю копию. */
  | 'declined'
  /** Не принят: кампания не открыта, файл не тот, слишком большой. */
  | 'rejected';

/** Порт, который Ложа пытается занять первым. Занят — берёт следующий свободный. */
export const DEFAULT_PORT = 47600;

/** Сообщения от Ложи к телефону. */
export type ServerMessage =
  /** Приветствие: постоянный ключ телефона (при сопряжении — новый), имя ноутбука. */
  | { t: 'welcome'; protocol: number; lodgeName: string; lodgeId: string; deviceId: string; key: string; appVersion: string; at: number }
  /** Кого показывает телефон: кампания и персонаж (или никого). */
  | { t: 'binding'; binding: PhoneBinding }
  /** Лист целиком. rev — номер версии листа на ноутбуке. */
  | { t: 'sheet'; actorId: string; rev: number; view: SheetView; links: Record<string, PhoneCard['links'][string]> }
  /** Лист не менялся с той версии, что у телефона. */
  | { t: 'sheet-same'; actorId: string; rev: number }
  /** Изменения листа от версии base к версии rev. */
  | { t: 'sheet-patch'; actorId: string; base: number; rev: number; ops: PatchOp[]; links?: Record<string, PhoneCard['links'][string]> }
  /** Бой: порядок ходов, раунд, «твой ход». null — боя нет. */
  | { t: 'combat'; combat: PhoneCombat | null }
  /** Журнал целиком (последние события) и новые или изменившиеся события по одному. */
  | { t: 'journal'; events: PhoneEvent[] }
  | { t: 'journal-event'; event: PhoneEvent }
  | { t: 'journal-remove'; id: number }
  | { t: 'clock'; clock: ClockView | null }
  /** Подписи для текстов карточек. version — чтобы не слать их при каждом подключении. */
  | { t: 'labels'; version: string; labels: PhoneLabels }
  /**
   * Ответ на присланного своего персонажа (req — номер просьбы; 0 — решение Ведущего пришло позже).
   * actorId — копия в кампании. message — что сказать игроку.
   */
  | { t: 'character'; req: number; ownId: string; status: CharacterStatus; actorId: string | null; message: string }
  /** Ответ на просьбу показать карточку. */
  | { t: 'card'; req: number; card: PhoneCard | null }
  /** Персонаж, чей лист показывает телефон, целиком — чтобы игрок сохранил его себе ; null — не привязан. */
  | { t: 'export'; req: number; actor: Record<string, unknown> | null }
  /** На ноутбуке данные правил новее: телефон скачивает их по этому адресу. */
  | { t: 'library-update'; version: LibraryVersion; path: string; bytes: number }
  /** Добыча и торговцы, которых Ведущий показал этому персонажу; пусто — ничего не показано. */
  | { t: 'stashes'; stashes: PhoneStash[] }
  /** Показанные игрокам подсистемы PF2e (часть 10.6, без КС и спойлеров). */
  | { t: 'subsystems'; subsystems: PhoneSubsystem[] }
  /** Ответ на «Забрать», «Купить», «Продать». */
  | { t: 'stash-result'; req: number; ok: boolean; error?: string; message?: string }
  /**
   * Привязанный персонаж целиком: телефон кладёт его в «Герои» (ownId null — новой записью)
   * или заменяет им свою копию (Ведущий выбрал версию Ложи). campaign — подпись «из кампании …».
   */
  | { t: 'actor-source'; actorId: string; ownId: string | null; actor: Record<string, unknown>; hash: string; campaign: string; freeArchetype: boolean }
  /** Ведущий изменил привязанного персонажа: разница к той копии, что у телефона; hash — отпечаток после. */
  | { t: 'actor-diff'; actorId: string; diff: SourceDiff; hash: string }
  /** Состояние связи копий: ok — одинаковы; wait — разошлись, Ведущий выбирает версию (п. 14). */
  | { t: 'sync-state'; actorId: string; state: 'ok' | 'wait'; message?: string }
  /** Пришли своего героя целиком: копии разошлись, Ведущему нужно увидеть отличия. */
  | { t: 'want-full'; actorId: string }
  /** Ответ на правку листа с телефона. */
  | {
      t: 'command';
      req: number;
      ok: boolean;
      error?: string;
      note?: string;
      openSpellCard?: { uuid: string; rank: number | null } | null;
      sustainSavePrompt?: {
        rank?: number;
        hasDamage?: boolean;
        itemCast?: ItemCastContext;
        spellId: string;
        title: string;
        statistic: 'fortitude' | 'reflex' | 'will';
        dc: number;
        basic: boolean;
        targetIds: string[];
      } | null;
    }
  /** Ответы на запросы бросков, базовых действий и призыва с телефона. */
  | { t: 'roll-preview-result'; id: string; ok: boolean; preview?: PhoneRollPreview; error?: string }
  | {
      t: 'roll-result';
      id: string;
      ok: boolean;
      result?: RollResult;
      multiResults?: PhoneRollOutcomeItem[];
      note?: string | null;
      notes?: string[];
      secret?: boolean;
      canHeroReroll?: boolean;
      flatReroll?: FlatCheckRerollContext | null;
      craftPending?: CraftPendingInfo | null;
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
  | { t: 'basic-actions'; id: string; ok: boolean; actions?: BasicActionView[]; error?: string }
  | { t: 'spell-flat-checks-result'; id: string; flatChecks: FlatCheckPrompt[] }
  | {
      t: 'summon-options';
      id: string;
      ok: boolean;
      items?: { uuid: string; name: string; level: number; traits: string[]; img: string | null }[];
      error?: string;
    }
  /** Входящая просьба Ведущего сделать бросок на телефоне. */
  | { t: 'gm-roll-ask'; ask: PhoneGmRollAsk }
  /** Итог броска, сделанного по просьбе Ведущего (для просмотра и переброса очком героизма). */
  | {
      t: 'gm-roll-result';
      askId: string;
      actorId: string;
      result: CheckResult;
      canHeroReroll?: boolean;
      note?: string | null;
      gmContext?: {
        kind: PhoneGmRollAsk['kind'];
        request?: RollRequest;
        afflictionId?: string;
        conditionId?: string;
        saveSessionId?: string;
      };
    }
  /** Отмена или перехват Ведущим входящего запроса. */
  | { t: 'gm-roll-cancel'; askId: string; reason: 'overridden' | 'completed' | 'cancelled' }
  /** Запрос выбора варианта (ChoiceSet) на телефоне игрока. */
  | { t: 'choice-ask'; id: string; question: ChoiceQuestion }
  /** Отмена/перехват запроса выбора варианта. */
  | { t: 'choice-cancel'; id: string; reason?: string }
  /** Напоминание о сработавшей реакции / свободном действии героя. */
  | { t: 'reaction-reminder'; reminder: PhoneReactionReminder }
  /** Напоминание о поддержании заклинания в начале хода героя. */
  | { t: 'sustain-reminder'; reminder: PhoneSustainReminder }
  /** Список целей противодействия (без КС и ранга) и результат/превью противодействия. */
  | { t: 'counteract-targets-result'; id: string; ok: boolean; targets?: PhoneCounteractTarget[]; error?: string }
  | { t: 'counteract-preview-result'; id: string; ok: boolean; preview?: PhoneCounteractPreview; error?: string }
  | { t: 'counteract-result'; id: string; ok: boolean; result?: RollResult; counteract?: CounteractResult; removedTarget?: string | null; note?: string; error?: string }
  | { t: 'pong'; at: number; echo: number }
  | { t: 'report-saved'; id: string }
  | { t: 'rejected'; reason: RejectReason; serverProtocol?: number; serverVersion?: string }
  /** Управление режимом «Камера карты» на телефоне: настройка (живое видео), захват, пауза или разовый снимок. */
  | { t: 'camera-control'; mode: CameraStreamMode; intervalMs?: number; maxSide?: number; requestShot?: boolean };

/**
 * Почему Ложа не пустила телефон: неверный код сессии, другая версия, непонятное сообщение,
 * неизвестный ключ (Ведущий отключил этот телефон или это другой ноутбук).
 */
export type RejectReason = 'bad-code' | 'protocol-mismatch' | 'bad-message' | 'unknown-device';

/** Настройки чистых проверок хода конкретного игрока (передаются с телефона в Ложу). */
export interface PhoneRollPrefs {
  /** Автоматически кидать чистую проверку прекращения продолжительного урона (в конце хода). */
  autoPersistentRecovery: boolean;
  /** Автоматически кидать чистую проверку восстановления «При смерти» (в начале хода). */
  autoDyingRecovery: boolean;
  /** Автоматически ронять предметы из рук при потере сознания (часть 10.3). */
  dropHeldOnUnconscious?: boolean;
  /** Показывать всплывающее напоминание о поддержании заклинания в начале хода. */
  sustainReminders?: boolean;
  /** Учитывать боеприпасы и перезарядку оружия (Блок 3.4, выключено по умолчанию). */
  trackAmmoReload?: boolean;
  /** Строгий режим боеприпасов: блокировать выстрел без патронов или при разряженном оружии. */
  strictAmmoReload?: boolean;
  /** Оставлять потраченные алхимические бомбы в инвентаре с пометкой «0 шт.». */
  keepSpentBombs?: boolean;
  /** Автоматически списывать свитки, палочки и посохи при сотворении заклинания с предмета. */
  autoSpendItemSpells?: boolean;
}

/** Сообщения от телефона к Ложе. */
export type ClientMessage =
  /**
   * Приветствие. Первый раз — с кодом сессии из QR-кода, дальше — с постоянным ключом.
   * sheet — какой лист и какой версии уже есть у телефона: если он не менялся, Ложа не шлёт его заново.
   */
  | {
      t: 'hello';
      protocol: number;
      deviceName: string;
      appVersion: string;
      code?: string;
      deviceId?: string;
      key?: string;
      sheet?: { actorId: string; rev: number } | null;
      labelsVersion?: string | null;
      library?: LibraryVersion | null;
      rollPrefs?: PhoneRollPrefs;
    }
  | { t: 'ping'; at: number }
  | { t: 'report'; id: string; report: PhoneReport }
  /** Покажи карточку: предмета из листа (itemId, при необходимости actorId спутника) или записи библиотеки по ссылке (uuid); rank — заклинание на этом ранге. */
  | { t: 'card'; req: number; actorId?: string; itemId?: string; uuid?: string; rank?: number }
  /** Изменения не легли на лист телефона — пришли лист целиком. */
  | { t: 'resync' }
  /** Пришли персонажа, чей лист я показываю, целиком: игрок сохраняет его себе . */
  | { t: 'export'; req: number }
  /**
   * Мой персонаж : на ноутбуке — его копия. ownId — его номер на телефоне: по нему Ложа
   * узнаёт, что это тот же персонаж, и предлагает Ведущему принять изменения, а не делает вторую копию.
   */
  | { t: 'character'; req: number; ownId: string; name: string; actor: Record<string, unknown> }
  /**
   * После привязки (п. 12–14): какая копия этого персонажа у телефона. ownId null — копии нет, пришли целиком.
   * hash — отпечаток копии телефона: не совпал с Ложей — Ведущий выбирает версию.
   */
  | { t: 'sync'; actorId: string; ownId: string | null; hash: string | null }
  /** Телефон положил присланного персонажа в «Героев» под этим номером. */
  | { t: 'link'; actorId: string; ownId: string }
  /** Игрок изменил своего героя (конструктор): разница к прежней копии; hash — отпечаток после. */
  | { t: 'actor-diff'; actorId: string; diff: SourceDiff; hash: string }
  /** Свой герой целиком — по просьбе Ложи (want-full). */
  | { t: 'full'; actorId: string; ownId: string; actor: Record<string, unknown> }
  /** Правка листа с телефона (п. 2): та же команда, что у Ведущего. Ложа меняет персонажа и отвечает. */
  | { t: 'command'; req: number; actorId: string; command: Record<string, unknown> }
  /**
   * Добыча и торговец (п. 8, 9): забрать вещь или кучку монет, купить вещь, продать свою (itemId — вещь
   * персонажа). Кто нажал первым, тот и забрал: Ложа выполняет просьбы по очереди.
   */
  | {
      t: 'stash';
      req: number;
      action: 'take' | 'buy' | 'sell';
      stashId: string;
      itemId?: string;
      pileId?: string;
      quantity?: number;
      coins?: { pp?: number; gp?: number; sp?: number; cp?: number };
    }
  /** Превью броска и сам бросок с телефона. */
  | { t: 'roll-preview'; id: string; actorId: string; request: RollRequest; targetIds?: string[]; entryId?: string; slot?: number | null }
  | { t: 'roll'; id: string; actorId: string; request: RollRequest; targetIds?: string[]; input?: RollInput; entryId?: string; slot?: number | null; spendSlot?: boolean }
  | { t: 'basic-actions-list'; id: string; actorId: string }
  | { t: 'basic-action-preview'; id: string; actorId: string; request: BasicActionRequest; targetIds?: string[] }
  | { t: 'basic-action'; id: string; actorId: string; request: BasicActionRequest; targetIds?: string[]; input?: RollInput }
  | { t: 'use-action'; id: string; actorId: string; itemId: string; targetIds?: string[]; unstableDie?: number }
  | {
      t: 'card-effect';
      id: string;
      actorId: string;
      kind: 'effect' | 'condition' | 'persistent';
      uuid?: string;
      slug?: string;
      value?: number | null;
      formula?: string;
      damageType?: string;
      dc?: number;
      targetIds?: string[];
      spellId?: string | null;
      rank?: number | null;
    }
  | {
      t: 'spell-save';
      id: string;
      actorId: string;
      spellId: string;
      entryId?: string;
      rank: number;
      slot?: number | null;
      spendSlot?: boolean;
      overlayId?: string | null;
      actions?: 1 | 2 | 3 | null;
      variantId?: string | null;
      targetIds: string[];
      saveStatistic: string;
      basic: boolean;
      dc: number;
      noSave?: boolean;
      degreeShift?: number | null;
      damageInput?: RollInput;
      flatChecks?: FlatCheckInputMap;
      itemCast?: ItemCastContext | null;
    }
  | {
      t: 'activate-item-save';
      id: string;
      actorId: string;
      itemId: string;
      activationId: string;
      targetIds: string[];
      damageInput?: RollInput;
      flatChecks?: FlatCheckInputMap;
      itemCast?: ItemCastContext | null;
    }
  | {
      t: 'hero-reroll';
      id: string;
      actorId: string;
      checkKind: 'roll' | 'basic-action' | 'special' | 'gm-ask' | 'flat-check';
      request?: RollRequest | BasicActionRequest;
      specialKind?: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'repair-wand' | 'drug-activation' | 'overcharge-wand' | 'magus-spellstrike';
      specialPayload?: Record<string, unknown>;
      flatReroll?: FlatCheckRerollContext | null;
      gmContext?: {
        kind: PhoneGmRollAsk['kind'];
        request?: RollRequest;
        afflictionId?: string;
        conditionId?: string;
        saveSessionId?: string;
      };
      targetId?: string | null;
      input?: RollInput;
    }
  | {
      t: 'special-roll';
      id: string;
      actorId: string;
      kind: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'inventor-explode' | 'identify' | 'activate-item' | 'overcharge-wand' | 'repair-wand' | 'drug-activation' | 'magus-spellstrike';
      payload: Record<string, unknown>;
      input?: RollInput;
      previewOnly?: boolean;
    }
  | { t: 'summon-search'; id: string; actorId: string; spellId: string; castRank: number; query?: string; itemCast?: ItemCastContext | null }
  | { t: 'spell-flat-checks'; id: string; actorId: string; spellId?: string; itemId?: string; activationId?: string; targetIds?: string[]; itemCast?: ItemCastContext | null }
  | { t: 'summon-create'; id: string; actorId: string; spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string; itemCast?: ItemCastContext | null }
  | { t: 'journal-reroll'; id: string; actorId: string; eventId: number; input?: RollInput }
  | { t: 'gm-roll-reply'; askId: string; input: RollInput | null }
  /** Ответ игрока на запрос выбора варианта (ChoiceSet). */
  | { t: 'choice-reply'; id: string; choice: number | null }
  /** Игрок отметил в напоминании, что потратил реакцию до начала следующего хода. */
  | { t: 'reaction-used'; actorId: string }
  | { t: 'roll-prefs'; prefs: PhoneRollPrefs }
  /** Противодействие с телефона (Блок 4.3). */
  | { t: 'counteract-targets'; id: string; actorId: string; targetActorId: string }
  | { t: 'counteract-preview'; id: string; actorId: string; request: CounteractRequest }
  | { t: 'counteract'; id: string; actorId: string; request: CounteractRequest; input?: RollInput }
  /** Прямое сотворение заклинания единым каркасом (v0.5.4). */
  | {
      t: 'cast-spell-direct';
      id: string;
      actorId: string;
      spellId?: string | null;
      spellUuid?: string | null;
      spellName?: string | null;
      entryId?: string | null;
      slot?: number | null;
      rank?: number | null;
      targetIds?: string[];
      spendSlot?: boolean;
      itemCast?: ItemCastContext | null;
    }
  /** Режим «Камера карты»: состояние и JPEG-кадры, которые телефон просто передаёт в Ложу без распознавания. */
  | { t: 'camera-status'; active: boolean; mode?: CameraStreamMode; width?: number; height?: number; error?: string }
  | { t: 'camera-frame'; seq: number; at: number; width: number; height: number; dataUrl: string };

/** Строка журнала диагностики: что и когда произошло в приложении. */
export interface DiagnosticEvent {
  /** Время, мс с начала эпохи. */
  at: number;
  kind: 'info' | 'warn' | 'error';
  text: string;
}

export type ReportFacts = Record<string, string | number | boolean | null>;

/** Служебный отчёт телефона: замеры и журнал. Нужен разработке вместо снимков экрана. */
export interface PhoneReport {
  createdAt: number;
  appVersion: string;
  /** Модель, версия Android, версия встроенного браузера, экран. */
  device: ReportFacts;
  /** Состояние связи с Ложей и статистика задержки. */
  link: ReportFacts;
  /** Замеры скорости. */
  metrics: ReportFacts;
  /** Результат последней проверки базы данных, если запускалась. */
  dbProbe: unknown;
  events: DiagnosticEvent[];
}

/** Больше этого отчёт телефона не принимается, байт. */
export const MAX_REPORT_BYTES = 256 * 1024;

/**
 * Журнал диагностики: хранит последние события, старые вытесняются.
 * onChange вызывается после каждой записи — телефон в этот момент сохраняет журнал на диск.
 */
export class DiagnosticLog {
  private items: DiagnosticEvent[];

  constructor(
    private readonly limit = 300,
    initial: unknown[] = [],
    private readonly onChange?: (items: DiagnosticEvent[]) => void,
  ) {
    this.items = initial.filter(isDiagnosticEvent).slice(-limit);
  }

  add(kind: DiagnosticEvent['kind'], text: string): void {
    this.items.push({ at: Date.now(), kind, text: text.slice(0, 500) });
    if (this.items.length > this.limit) this.items.splice(0, this.items.length - this.limit);
    this.onChange?.(this.items);
  }

  list(): DiagnosticEvent[] {
    return [...this.items];
  }
}

function isDiagnosticEvent(value: unknown): value is DiagnosticEvent {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Partial<DiagnosticEvent>;
  return (
    typeof item.at === 'number' &&
    typeof item.text === 'string' &&
    (item.kind === 'info' || item.kind === 'warn' || item.kind === 'error')
  );
}

/** Проверяет отчёт, пришедший по сети: чужим данным не доверяем. Негодный — null. */
export function sanitizeReport(value: unknown): PhoneReport | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const events = Array.isArray(raw['events']) ? raw['events'].filter(isDiagnosticEvent).slice(-500) : [];
  return {
    createdAt: typeof raw['createdAt'] === 'number' ? raw['createdAt'] : Date.now(),
    appVersion: typeof raw['appVersion'] === 'string' ? raw['appVersion'].slice(0, 40) : '?',
    device: toFacts(raw['device']),
    link: toFacts(raw['link']),
    metrics: toFacts(raw['metrics']),
    dbProbe: typeof raw['dbProbe'] === 'object' ? raw['dbProbe'] : null,
    events: events.map((e) => ({ at: e.at, kind: e.kind, text: e.text.slice(0, 500) })),
  };
}

function toFacts(value: unknown): ReportFacts {
  const facts: ReportFacts = {};
  if (typeof value !== 'object' || value === null) return facts;
  for (const [key, item] of Object.entries(value).slice(0, 60)) {
    if (item === null || typeof item === 'number' || typeof item === 'boolean') facts[key.slice(0, 60)] = item;
    else if (typeof item === 'string') facts[key.slice(0, 60)] = item.slice(0, 400);
  }
  return facts;
}

/** Что зашито в QR-код на экране Ведущего. */
export interface PairingInfo {
  /** Адреса ноутбука в локальной сети; телефон пробует по очереди. */
  hosts: string[];
  port: number;
  /** Код сессии с экрана Ведущего. */
  code: string;
}

const PAIRING_PREFIX = 'LODGE1';

/** `LODGE1|<код>|<порт>|<адрес>,<адрес>` — коротко, чтобы QR был крупным и читался издалека. */
export function encodePairing(info: PairingInfo): string {
  return [PAIRING_PREFIX, info.code, String(info.port), info.hosts.join(',')].join('|');
}

export function decodePairing(text: string): PairingInfo | null {
  const parts = text.trim().split('|');
  if (parts.length !== 4 || parts[0] !== PAIRING_PREFIX) return null;
  const [, code, portText, hostsText] = parts as [string, string, string, string];
  const port = Number(portText);
  const hosts = hostsText.split(',').map((h) => h.trim()).filter(isIPv4);
  if (!/^\d{4,8}$/.test(code) || !Number.isInteger(port) || port < 1 || port > 65535 || hosts.length === 0) {
    return null;
  }
  return { hosts, port, code };
}

export function isIPv4(text: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  return m !== null && m.slice(1).every((n) => Number(n) <= 255);
}

export function parseMessage<T extends ServerMessage | ClientMessage>(raw: string): T | null {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value === 'object' && value !== null && typeof (value as { t?: unknown }).t === 'string') {
      return value as T;
    }
  } catch {
    // не JSON — игнорируем
  }
  return null;
}
