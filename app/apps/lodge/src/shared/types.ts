/** Типы, общие для главного процесса Ложи и её окна. */
import type { AfflictionCatalogEntry, AfflictionKind, CardView, LibraryQuery, LibraryRow, TraitInfo } from '@lodge/data';

/** Состояние базы библиотеки. */
export interface LibraryStatus {
  ok: boolean;
  /** Почему библиотека недоступна; null — всё в порядке. */
  error: string | null;
  file: string;
  documents: number;
  pf2eVersion: string;
  translationVersion: string;
  builtAt: string;
}

export interface LibraryList {
  /** Сколько записей подходит под запрос всего. */
  total: number;
  rows: LibraryRow[];
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

/** Что можно выбрать в фильтрах раздела. */
export interface LibraryFacets {
  total: number;
  levelMin: number | null;
  levelMax: number | null;
  rarities: FacetOption[];
  categories: FacetOption[];
  weaponCategories?: FacetOption[];
  traits: FacetOption[];
  traditions: FacetOption[];
  /** Размеры существ; у других разделов пусто. */
  sizes?: FacetOption[];
  sources: { id: number; title: string; remaster: boolean; count: number }[];
}

/** Куда ведёт ссылка из текста. */
export interface LinkTarget {
  uuid: string;
  name: string;
  kind: string;
  /** Название страницы журнала, если ссылка на страницу. */
  page: string | null;
}

/** Подписи для расшифровки вставок в текстах (совпадает с RichLabels из пакета ui). */
export interface LibraryLabels {
  checks: Record<string, string>;
  damage: Record<string, string>;
  shapes: Record<string, string>;
  traits: Record<string, { label: string; description: string | null }>;
}

export interface CardResult {
  card: CardView;
  /** Ссылки из текстов карточки: как записана в тексте → куда ведёт (null — такой записи нет). */
  links: Record<string, LinkTarget | null>;
  page: string | null;
}

export type { CardView, LibraryQuery, LibraryRow, TraitInfo };

/** Запомненный телефон для экрана «Связь» . */
export interface PhoneDeviceView {
  id: string;
  name: string;
  online: boolean;
  address: string;
  /** Когда подключился сейчас, мс с начала эпохи; null — не на связи. */
  since: number | null;
  /** Когда был на связи в последний раз. */
  lastSeenAt: number;
  appVersion: string;
  /** Персонаж открытой кампании, которого показывает телефон. */
  actorId: string | null;
  actorName: string | null;
}

/**
 * Копии персонажа в Ложе и на телефоне разошлись за время разрыва: Ведущий выбирает,
 * какую версию оставить. Одно оповещение — один персонаж на одном телефоне.
 */
export interface PhoneCharacterNotice {
  key: string;
  deviceName: string;
  /** Персонаж кампании. */
  actorId: string;
  actorName: string;
  /** Как зовут персонажа на телефоне. */
  name: string;
  at: number;
  /** Чем версия телефона отличается от версии Ложи: «Уровень 3 → 4», «ОЗ: в Ложе 22, на телефоне 30». */
  changes: string[];
  /** Версия телефона пришла: можно выбрать её. */
  ready: boolean;
  /** Телефон на связи. */
  online: boolean;
}

/** Чья версия персонажа становится общей. */
export type PhoneCharacterDecision = 'lodge' | 'phone';

/** Подсказка по сети: что видно с ноутбука и что переключить. */
export interface NetworkHint {
  level: 'ok' | 'info' | 'warn' | 'bad';
  text: string;
  /** Что сделать; null — делать ничего не нужно. */
  fix: string | null;
}

export interface NetworkReport {
  checkedAt: number;
  hints: NetworkHint[];
}

export interface LodgeMetrics {
  /** От старта процесса до готового окна, мс. Пока окно не готово — null. */
  startupMs: number | null;
  /** Память всех процессов Ложи, МБ. */
  memoryMb: number;
}

/** Отчёт, который прислал телефон и который уже лежит файлом в папке отчётов. */
export interface ReceivedReport {
  device: string;
  /** Когда пришёл, мс с начала эпохи. */
  at: number;
  /** Имя файла в папке отчётов. */
  file: string;
}

export interface LodgeState {
  /** Код сессии, который вводит игрок. */
  code: string;
  port: number;
  /** Адреса ноутбука в локальной сети. */
  hosts: string[];
  /** Готовая картинка QR-кода (SVG). */
  qrSvg: string;
  /** Запомненные телефоны: сначала те, что на связи. */
  phones: PhoneDeviceView[];
  /** Персонажи открытой кампании, к которым можно привязать телефон. */
  characters: { id: string; name: string }[];
  /** Персонажи, которых прислали телефоны изменёнными: ждут решения Ведущего (часть 6.3). */
  phoneCharacters: PhoneCharacterNotice[];
  /** Открытая кампания: привязки телефонов — свои в каждой кампании. */
  campaignName: string | null;
  network: NetworkReport;
  metrics: LodgeMetrics;
  /** Текст ошибки сервера, если он не запустился. */
  serverError: string | null;
  /** Папка, куда складываются отчёты. */
  reportsDir: string;
  /** Отчёты с телефонов за этот запуск, новые — первыми. */
  receivedReports: ReceivedReport[];
}

export interface CameraDeviceView {
  deviceId: string;
  deviceName: string;
  active: boolean;
  mode: 'capture' | 'paused';
  width: number;
  height: number;
  error: string | null;
  lastFrameAt: number | null;
}

export interface CameraFrameEvent {
  deviceId: string;
  deviceName: string;
  seq: number;
  at: number;
  width: number;
  height: number;
  dataUrl: string;
}

export interface CameraControlRequest {
  deviceId: string;
  mode: 'capture' | 'paused';
  intervalMs?: number;
  maxSide?: number;
  requestShot?: boolean;
}

/** Настройки камеры карты, сохраняемые внутри каждой кампании. */
export interface CampaignCameraConfig {
  sizeMode: import('@lodge/core/vision').CameraSizeMode;
  backgroundMode: import('@lodge/core/vision').CameraBackgroundMode;
  captureIntervalMs: number;
  missingFramesToPark: number;
  autoGrid: boolean;
  gridOriginCol: number;
  gridOriginRow: number;
  gridCols: number | null;
  gridRows: number | null;
  /** Включать ли поиск 5 цветных подложек под миниатюры (по умолчанию выключено). */
  detectHeroPads: boolean;
  /** Список классов (`icon`), которые разрешено искать среди круглых жетонов. */
  enabledClassIcons: string[];
  /** Список ID врагов/нейтралов, которые разрешено искать среди круглых жетонов. */
  enabledEnemyIds: number[];
  /** Постоянные привязки героев кампании (`'token:<id>'` или `'pad:<key>'` → `actorId`). */
  heroBindings: Record<string, string>;
  bindingPrefs: import('@lodge/core/vision').BindingPrefs;
}

/** Живое состояние камеры для отображения в главном и отдельном окнах карты. */
export interface CameraLiveSnapshot {
  deviceId: string | null;
  deviceName: string | null;
  connected: boolean;
  capturing: boolean;
  captureState: 'stopped' | 'capturing' | 'paused';
  mode: 'capture' | 'paused';
  cornersFound: number;
  usedFallback: boolean;
  tokensFound: number;
  padsFound: number;
  boundCount: number;
  warning: string | null;
  lastFrameAt: number | null;
  elapsedMs: number;
  intervalMs: number;
  sizeMode: import('@lodge/core/vision').CameraSizeMode;
  bindingsCount: number;
  activeBindings?: Record<string, string>;
}

export type CameraLiveAction =
  | { type: 'start-capture' }
  | { type: 'pause-capture' }
  | { type: 'stop-capture' }
  | { type: 'set-interval'; intervalMs: number }
  | { type: 'set-size-mode'; sizeMode: import('@lodge/core/vision').CameraSizeMode }
  | { type: 'request-shot' }
  | { type: 'apply-bindings'; bindings: Record<string, string>; saveHeroes: boolean; prefs?: import('@lodge/core/vision').BindingPrefs }
  | { type: 'notify-manual-move'; actorId: string }
  | { type: 'reload-calibration' };

export interface MapTrailSyncPayload {
  sceneId: string | null;
  trails: import('@lodge/core/map').MapTrailEntry[];
  settings: import('@lodge/core/map').MapTrailSettings;
}

export interface MarkersExportResult {
  ok: boolean;
  canceled?: boolean;
  file?: string;
  pageCount?: number;
  error?: string;
}

export interface SaveReportResult {
  ok: boolean;
  /** Полный путь сохранённого файла. */
  file?: string;
  error?: string;
}

/** Что окно Ложи может попросить у главного процесса. */
export interface LodgeApi extends CampaignApi {
  getState(): Promise<LodgeState>;
  newCode(): Promise<void>;
  /** Привязать телефон к персонажу открытой кампании (null — отвязать). */
  phoneBind(deviceId: string, actorId: string | null): Promise<ActionResult>;
  /** Отключить телефон и забыть его ключ. */
  phoneForget(deviceId: string): Promise<ActionResult>;
  /** Решение по изменённому персонажу с телефона: принять (накопленное — из кампании), принять всё, копия и принять, отклонить. */
  phoneCharacterDecide(key: string, decision: PhoneCharacterDecision): Promise<ActionResult>;
  /** Открыть лист существа, NPC или ловушки в отдельном окне. */
  openStatblock(actorId: string, name: string): Promise<void>;
  /** Открыть краткий статблок группы в отдельном окне. */
  openPartyStatblock(): Promise<void>;
  /** Открыть карту в отдельном окне . */
  openMapWindow(): Promise<void>;
  /** Синхронизация выбранного актёра, следов, подсказок аур и шаблонов между главным и отдельным окнами карты. */
  selectMapActor(actorId: string | null): void;
  onMapSelected(listener: (actorId: string | null) => void): () => void;
  openMapActorSheet(actorId: string): void;
  onOpenMapActorSheet(listener: (actorId: string) => void): () => void;
  syncMapTrails(payload: MapTrailSyncPayload): void;
  onMapTrails(listener: (payload: MapTrailSyncPayload) => void): () => void;
  syncMapAuraPrompts(prompts: MapAuraPrompt[]): void;
  onMapAuraPrompts(listener: (prompts: MapAuraPrompt[]) => void): () => void;
  notifyPendingTemplateDone(): void;
  onPendingTemplateDone(listener: () => void): () => void;
  /** Настройки камеры текущей кампании (постоянные герои, режим фона, интервал, приоритет групп). */
  cameraConfigGet(): Promise<CampaignCameraConfig>;
  cameraConfigSave(patch: Partial<CampaignCameraConfig>): Promise<ActionResult>;
  onCameraConfig(listener: (config: CampaignCameraConfig) => void): () => void;
  /** Пользовательский словарь расширенных меток (из генератора наклеек PDF). */
  customMarkersList(): Promise<import('@lodge/core/vision').TokenDef[]>;
  customMarkersSave(tokens: import('@lodge/core/vision').TokenDef[]): Promise<ActionResult>;
  onCustomMarkers(listener: (tokens: import('@lodge/core/vision').TokenDef[]) => void): () => void;
  /** Экспорт конструктора наклеек-меток в печатный PDF A4 (1:1). */
  markersExportPdf(config: import('@lodge/core/vision').MarkerSheetConfig): Promise<MarkersExportResult>;
  /** Живое состояние камеры и команды из отдельного окна карты в единый контроллер главного окна. */
  cameraLivePublish(snapshot: CameraLiveSnapshot): void;
  cameraLiveGet(): Promise<CameraLiveSnapshot | null>;
  onCameraLive(listener: (snapshot: CameraLiveSnapshot) => void): () => void;
  cameraLiveAction(action: CameraLiveAction): void;
  onCameraLiveAction(listener: (action: CameraLiveAction) => void): () => void;
  /** Цель, выбранная в главном окне (и доп. цели для эффектов) — для бросков из окна стат-блока. */
  setTarget(actorId: string | null, extraIds?: string[]): void;
  getTarget(): Promise<string | null>;
  getTargets(): Promise<{ primary: string | null; extras: string[] }>;
  onTargetsChanged(listener: (targets: { primary: string | null; extras: string[] }) => void): () => void;
  /** Передать шаблон заклинания на карту главного окна (из окна стат-блока). */
  placeTemplate(template: PendingTemplate): void;
  onPlaceTemplate(listener: (template: PendingTemplate) => void): () => void;
  /** Проверить сеть заново. */
  networkCheck(): Promise<void>;
  /** Сохранить отчёт Ложи файлом в папку отчётов. */
  saveReport(): Promise<SaveReportResult>;
  /** Открыть папку отчётов в Проводнике. */
  openReports(): Promise<void>;
  /** Полноэкранный режим окна Ложи: переключить; ответ — включён ли он теперь. */
  toggleFullScreen(): Promise<boolean>;
  /** Окно вошло в полноэкранный режим или вышло из него (F11, Esc, кнопка). */
  onFullScreen(listener: (full: boolean) => void): () => void;
  libraryStatus(): Promise<LibraryStatus>;
  libraryList(query: LibraryQuery): Promise<LibraryList>;
  libraryFacets(tab: string): Promise<LibraryFacets>;
  libraryLabels(): Promise<LibraryLabels>;
  libraryAfflictions(filter?: { text?: string; kind?: AfflictionKind | 'all'; limit?: number }): Promise<AfflictionCatalogEntry[]>;
  /** Карточка по ссылке (uuid записи или ссылка из текста); rank — усиление заклинания. */
  libraryCard(reference: string, rank?: number | null): Promise<CardResult | null>;
  customTreasuresList(): Promise<CustomTreasureRecord[]>;
  customTreasureSave(input: CustomTreasureInput): Promise<{ ok: boolean; error?: string; treasure?: CustomTreasureRecord }>;
  customTreasureDelete(id: string): Promise<{ ok: boolean; error?: string }>;
  rendererReady(): void;
  onState(listener: (state: LodgeState) => void): () => void;
  /** Список телефонов в режиме «Камера карты» . */
  cameraDevices(): Promise<CameraDeviceView[]>;
  /** Управление режимом камеры на телефоне (живое видео, захват, пауза, разовый снимок). */
  cameraControl(request: CameraControlRequest): Promise<void>;
  /** Выбрать фото с диска для проверки распознавания меток без телефона. */
  cameraLoadFile(): Promise<{ ok: boolean; canceled?: boolean; dataUrl?: string; name?: string; error?: string }>;
  onCameraDevices(listener: (devices: CameraDeviceView[]) => void): () => void;
  onCameraFrame(listener: (frame: CameraFrameEvent) => void): () => void;
}

// --- Кампании и листы ----------------------------------------------------------------------

import type {
  ActionUse,
  ActorSummary,
  AppliedDamage,
  ApplyDamageRequest,
  BasicActionRequest,
  BasicActionView,
  BuildCommand,
  BuildOption,
  BuildOptionsRequest,
  BuildView,
  CalendarEra,
  ItemCustomizeInfo,
  ItemCustomizeInput,
  MapAuraPrompt,
  CheckResult,
  ChoiceQuestion,
  ClockView,
  CommandResult,
  CounteractRequest,
  CounteractResult,
  CounteractTargetEntry,
  CritSpecInfo,
  EncounterBrief,
  EncounterCommand,
  EncounterView,
  EngineCommand,
  FlatCheckInputMap,
  FlatCheckOutcome,
  FlatCheckPrompt,
  RollInput,
  RollPreview,
  RollRequest,
  RollResponse,
  RollResult,
  RollSituation,
  SceneBrief,
  SceneCommand,
  SceneResult,
  SceneView,
  SheetView,
  StrikeFollowUpSpec,
  SustainReminder,
  TemplateData,
  TokenView,
  TurnAfflictionPrompt,
  TurnItem,
  TurnReport,
} from '@lodge/core';

export type {
  ActionUse,
  ActorSummary,
  AppliedDamage,
  ApplyDamageRequest,
  BasicActionRequest,
  BasicActionView,
  BuildOption,
  CheckResult,
  ChoiceQuestion,
  ClockView,
  CommandResult,
  CounteractRequest,
  CounteractResult,
  CounteractTargetEntry,
  CritSpecInfo,
  EncounterBrief,
  EncounterCommand,
  EncounterView,
  EngineCommand,
  FlatCheckInputMap,
  FlatCheckOutcome,
  FlatCheckPrompt,
  ItemCustomizeInfo,
  ItemCustomizeInput,
  MapAuraPrompt,
  RollInput,
  RollPreview,
  RollRequest,
  RollResponse,
  RollResult,
  RollSituation,
  SceneBrief,
  SceneCommand,
  SceneResult,
  SceneView,
  SheetView,
  StrikeFollowUpSpec,
  SustainReminder,
  TemplateData,
  TokenView,
  TurnAfflictionPrompt,
  TurnItem,
  TurnReport,
};

export interface CustomTreasureRecord {
  id: string;
  name: string;
  price: CoinFields;
  bulk: string;
  description: string;
  updatedAt: number;
}

export interface CustomTreasureInput {
  id?: string | null;
  name: string;
  price: Partial<CoinFields>;
  bulk: string;
  description: string;
}

/** Применённый урон без служебных данных для отмены (отмена — через журнал). */
export type AppliedView = Omit<AppliedDamage, 'undo'>;

/** Испытание для нескольких целей: у каждой свой спасбросок и свой урон. */
export interface SaveTarget {
  healing?: boolean;
  directDamage?: boolean;
  actorId: string;
  name: string;
  result: CheckResult | null;
  error: string | null;
  /** Переброшено ли очком героизма прямо в окне спасброска. */
  heroRerolled?: boolean;
  /** Что применено этой цели (урон). */
  applied: { text: string; applied: number; eventId: number; dying?: string | null } | null;
  /** Какие состояния / эффекты / недуги применены этой цели. */
  effectsApplied?: string[];
  /** Дочернее событие журнала с атомарной отменой (урон + состояния) только для этой цели. */
  outcomeEventId?: number | null;
  /** Отменены ли последствия именно для этой цели. */
  undone?: boolean;
  /** Посмертные способности NPC, если он погиб от этого спасброска. */
  deathAbilities?: import('@lodge/core').DeathAbilitySpec[];
}

export interface SaveGroup {
  statistic: string;
  /** «Реакция», «Стойкость», «Воля». */
  label: string;
  dc: number;
  /** Простой спасбросок: крит. успех — без урона, успех — половина, провал — весь, крит. провал — двойной. */
  basic: boolean;
  /** Разобранные множители урона по степеням успеха (для не-простых спасбросков вроде «Взрыва звука»). */
  damageMultipliers?: Partial<Record<import('@lodge/core').SaveOutcomeKey, number>> | null;
  originId: string | null;
  originName: string | null;
  /** Бросок урона, который делится по целям. */
  damageMessageId: string | null;
  damageTotal: number | null;
  damageEventId: number | null;
  targets: SaveTarget[];
}

export interface SaveRequest {
  targets: string[];
  statistic: 'fortitude' | 'reflex' | 'will';
  dc: number;
  basic: boolean;
  title: string;
  originId?: string | null;
  /** Урон уже брошен: событие журнала с этим броском. */
  damageEventId?: number | null;
  /** Урон ещё не брошен: заклинание, урон которого бросить первым. */
  spell?: { actorId: string; spellId: string; entryId?: string; slot?: number | null; spendSlot?: boolean; rank?: number | null; overlayId?: string | null; actions?: 1 | 2 | 3 | null; variantId?: string | null; hasDamage?: boolean; itemCast?: import('@lodge/core').ItemCastContext | null; spendItemCast?: boolean } | null;
  /** Активация предмета со спасброском: тратит заряд, накладывает само-эффект и состояния по степеням успеха. */
  itemActivation?: { actorId: string; itemId: string; activationId: string; snapshot?:import('@lodge/core').ItemActivationView } | null;
  /** Вариант заклинания без спасброска (напр. 3-действенный «Силовой дождь»): сразу бросить урон по целям. */
  noSave?: boolean;
  /** Сдвиг степени успеха спасброска цели (напр. +1 у 1-действенного «Направить гордыню»). */
  degreeShift?: number | null;
  /** Ответы по чистым проверкам сокрытия/помех при сотворении заклинания. */
  flatChecks?: FlatCheckInputMap;
  /** Пропустить чистые проверки (уже пройдены при перебросе). */
  skipFlatChecks?: boolean;
  /** Действие NPC, породившее этот спасбросок (для автоналожения последствий вроде «Облака спор»). */
  npcAction?: { actorId: string; actionId: string } | null;
  /** Боевая аура NPC (Блок 6.4): накладывает последствия по степеням успеха и временный иммунитет. */
  npcAura?: { sourceActorId: string; actionId: string } | null;
  /** Недуг с яда/расходника без собственного действия у атакующего (для срабатывания при ударе). */
  affliction?: import('@lodge/data').ParsedAffliction | null;
  /** Ссылка на кнопку эффекта удара в журнале, чтобы отметить её выполненной после спасброска. */
  triggeredStrikeRef?: { eventId: number; key: string } | null;
  /** Ссылка на подсказку в событии хода, чтобы отметить её выполненной после броска спасброска. */
  turnItemRef?: { eventId: number; index: number } | null;
}

/** Ожидаемый бросок от телефона игрока (спасбросок, инициатива, восстановление, недуг, тик урона/лечения). */
export interface WaitingRollItem {
  askId: string;
  actorId: string;
  actorName: string;
  kind: 'save' | 'initiative' | 'dying' | 'recovery' | 'affliction' | 'subsystem' | 'damage';
  label: string;
  status: 'waiting' | 'done' | 'overridden' | 'cancelled';
  summary?: string | null;
  /** Живое окно спасбросков: откуда бросок — с телефона или от Ведущего (NPC/офлайн). */
  source?: 'phone' | 'gm';
  total?: number | null;
  die?: number | null;
  modifier?: number | null;
  outcome?: import('@lodge/core').Outcome | null;
  outcomeLabel?: string | null;
  heroRerolled?: boolean;
  /** Предварительный расчёт урона/лечения до подтверждения. */
  projectedDamage?: string | null;
  /** Предварительный список состояний/эффектов/недугов до подтверждения. */
  projectedEffects?: string[];
  canGmReroll?: boolean;
}

export interface WaitingRollsState {
  title: string;
  items: WaitingRollItem[];
  mode?: 'rolls' | 'save-confirm';
  phase?: 'rolling' | 'ready';
  saveSummary?: {
    statistic: string;
    label: string;
    dc: number;
    basic: boolean;
    damageTotal: number | null;
    isHeal?: boolean;
  };
}

/** Шаблон, который ждёт, пока его поставят на карту: из заклинания в листе . */
export interface PendingTemplate {
  type: 'burst' | 'cone' | 'line' | 'emanation';
  size: number;
  label: string;
  origin: TemplateData['origin'];
  /** Есть спасбросок: после установки сразу испытание. Нет («Благословение») — только «В области» . */
  save: boolean;
  /** Спасброска нет, но есть готовый эффект («Гимн отваги»): после установки он сам ложится на союзников в области. */
  effect: boolean;
  /** Дистанция заклинания в футах — для счётчика «от заклинателя» при установке. */
  range: number | null;
}

export type JournalKind ='roll' | 'damage' | 'command' | 'turn' | 'encounter' | 'initiative' | 'action' | 'save' | 'save-target' | 'time';

/** Метаданные для переброса чистой проверки / перегрузки / препарата из журнала с откатом прежнего состояния. */
export interface JournalRerollMeta {
  kind: 'dying' | 'recovery' | 'overcharge-wand' | 'drug-activation';
  conditionId?: string;
  dc?: number;
  heroUsed?: boolean;
  itemId?: string;
  itemName?: string;
  itemLevel?: number;
  itemRarity?: string;
  itemDescription?: string;
  wandSnapshot?: Record<string, unknown>;
  drugAfflictionSnapshot?: import('@lodge/core').AfflictionInput | null;
  createdAfflictionId?: string | null;
  targetId?: string | null;
  activationId?: string | null;
}

export interface PhoneChoiceWait {
  id: string;
  deviceId: string;
  actorName: string;
  title: string;
  prompt: string;
  item: string | null;
}

export interface ProtocolMismatchNotice {
  address: string;
  clientProtocol: number;
  clientVersion: string;
  serverProtocol: number;
  serverVersion: string;
  at: number;
}

/** Событие журнала: бросок, урон, изменение листа, ход, действие. */
export interface PartyPerceptionRow {
  actorId: string;
  actorName: string;
  total: number;
  die: number;
  modifier: number;
  senses: string[];
}

export interface JournalEvent {
  id: number;
  at: number;
  kind: JournalKind;
  actorId: string | null;
  actorName: string;
  title: string;
  /** Что изменилось: «ОЗ 94 → 80», «+ Испуган 2». */
  lines: string[];
  /** События только для Ведущего (скрытые недуги): на телефоны игроков не уходят. */
  gmLines?: string[];
  /** Раунд боя, если шёл бой. */
  round: number | null;
  roll?: RollResult;
  /** Результаты по каждой цели в многоцелевом броске (атака, заклинание, навык). */
  multiResults?: { targetId: string | null; targetName: string | null; result: RollResult }[];
  /** Скрытая проверка: подробности скрыты от телефонов игроков. */
  secret?: boolean;
  /** Кликабельный бросок урона из описания: у врагов, ловушек и библиотеки скрывается от игроков. */
  inlineDamage?: boolean;
  applied?: AppliedView;
  report?: TurnReport;
  save?: SaveGroup;
  use?: ActionUse;
  rolls?: CheckResult[];
  /** К какому событию относится (урон — к броску). */
  parentId?: number | null;
  /** Все события бросков урона, объединённые в это единое применение урона (часть 10.4). */
  combinedParentIds?: number[];
  /** Событие видно только Ведущему в журнале Ложи (напр., напоминания о реакциях). */
  gmOnly?: boolean;
  /** Тайная таблица «Восприятие группы» (часть 10.5, видна только Ведущему). */
  partyPerception?: { rows: PartyPerceptionRow[] };
  /** Номера подсказок хода, которые уже выполнены. */
  doneItems?: number[];
  /** Чистая проверка, которую можно перебросить с откатом состояния прямо из журнала. */
  reroll?: JournalRerollMeta;
  /** Проваленная чистая проверка сокрытия/помех, которую можно перебросить очком героизма. */
  flatReroll?: import('@lodge/sync').FlatCheckRerollContext | null;
  /** Переброс очком героизма для этой чистой проверки уже выполнен. */
  flatRerollUsed?: boolean;
  /** Автоматически применённая критическая специализация оружия. */
  critSpec?: CritSpecInfo | null;
  /** Привязка к недугу для динамической маскировки/раскрытия на телефонах. */
  afflictionRef?: { actorId: string; afflictionId: string; name: string };
  /** Посмертные способности существа, сработавшие при падении ОЗ до 0 (напр. «Зелёный взрыв»). */
  deathAbilities?: import('@lodge/core').DeathAbilitySpec[];
  /** Эффекты и пассивные крит-способности удара существа, требующие спасброска (напр. «Проклятие мудреца», «Критическая драка»). */
  triggeredStrikeEffects?: import('@lodge/core').TriggeredStrikeEffect[];
  /** Идентификаторы/ключи уже запрошенных спасбросков по эффектам этого удара. */
  triggeredStrikeDoneIds?: string[];
  undoable: boolean;
  undone: boolean;
}

export interface EncounterActionResult extends ActionResult {
  eventId?: number;
  afflictionPrompts?: TurnAfflictionPrompt[];
}

/** Движок просит показать окно броска. */
export interface RollAsk {
  id: number;
  preview: RollPreview;
  context?: {
    actorId: string;
    request: RollRequest;
    targetIds?: string[];
    entryId?: string | null;
    slot?: number | null;
    spendSlot?: boolean;
  };
}

export interface ApplyDamageResponse {
  ok: boolean;
  error?: string;
  result?: AppliedDamage;
  eventId?: number;
  triggeredStrikeEffects?: import('@lodge/core').TriggeredStrikeEffect[];
  deathAbilities?: import('@lodge/core').DeathAbilitySpec[];
}

export interface CampaignInfo {
  /** Имя папки кампании: латиницей. */
  id: string;
  /** Название, как его ввёл Ведущий. */
  name: string;
  actors: number;
  updatedAt: number;
  createdAt: number;
  /** Почему кампанию нельзя открыть; null — всё в порядке. */
  error: string | null;
}

export interface EngineStatus {
  ready: boolean;
  /** Почему движок правил не запустился; null — всё в порядке или он ещё запускается. */
  error: string | null;
  /** Версия системы PF2e, код которой считает правила. */
  version: string;
  startMs: number | null;
}

/** Состояние, которое можно повесить на актёра. */
export interface ConditionOption {
  slug: string;
  name: string;
  img: string | null;
  /** У состояния есть значение: «Испуган 2». */
  valued: boolean;
}

export interface CampaignSettings {
  /** Вариантное правило «Свободный архетип». */
  freeArchetype: boolean;
  /** Начало и конец хода: «auto» — продолжительный урон, быстрое лечение и испуг сами; «prompt» — подсказкой. */
  turnAutomation: 'auto' | 'prompt';
  /** Существа бросают сразу, без окна броска. */
  creaturesWithoutDialog: boolean;
  /** Строгий конструктор: недоступное взять нельзя . */
  strictBuild: boolean;
  /** Показывать напоминание о поддержании заклинания в начале хода (для офлайн-игроков и NPC). */
  sustainReminders: boolean;
  /** Эра календаря кампании: «ar» — Абсаломское (О.А.), «ic» — Имперский Тянь-Ся (ОИ). */
  calendarEra: CalendarEra;
  /** Учёт боеприпасов и перезарядки для героев без телефона (Блок 3.4). */
  trackAmmoReload: boolean;
  /** Строгий режим боеприпасов (блокировать выстрел без патронов/перезарядки). */
  strictAmmoReload: boolean;
  /** Оставлять потраченные бомбы в списке с пометкой «0 шт.». */
  keepSpentBombs: boolean;
  /** Автоматически тратить свитки, палочки и посохи при сотворении (для героев без телефона). */
  autoSpendItemSpells: boolean;
}

export interface CampaignState {
  engine: EngineStatus;
  /** Открытая кампания; null — никакая не открыта. */
  campaign: CampaignInfo | null;
  actors: ActorSummary[];
  settings: CampaignSettings;
  conditions: ConditionOption[];
  /** Все кампании в папке — для выбора. */
  campaigns: CampaignInfo[];
  /** Папка, где лежат кампании. */
  rootDir: string;
  backups: number;
  /** Идущая встреча и список всех встреч кампании. */
  encounter: EncounterView | null;
  encounters: EncounterBrief[];
  /** Карты кампании и открытая карта . */
  scenes: SceneBrief[];
  scene: SceneView | null;
  /** Часы кампании ; null — кампания не открыта. */
  clock: ClockView | null;
  /** Состояние групповой разведки (+1 / +2 к инициативе). */
  scout?: { active: boolean; bonus: 1 | 2 };
}

export interface SheetResult {
  view: SheetView;
  links: Record<string, LinkTarget | null>;
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  /** Идентификатор созданного (актёра, кампании). */
  id?: string;
  /** Краткое пояснение результата (например, для всплывающих окон хода). */
  note?: string;
  canceled?: boolean;
  /** Если поддержание ауры (напр. «Проклятие» / «Злословие») задело новых врагов — окно спасброска. */
  sustainSavePrompt?: CommandResult['sustainSavePrompt'];
  /** Импорт из Pathbuilder: что не перенеслось . */
  report?: { kind: string; name: string; note: string }[];
}

export interface ChoiceRequest {
  id: number;
  question: ChoiceQuestion;
}

/** Что окно может попросить у главного процесса по кампаниям и листам. */
// --- Добыча и торговцы ---------------------------------------------------------

export interface CoinFields {
  pp: number;
  gp: number;
  sp: number;
  cp: number;
}

export type StashKind = 'loot' | 'merchant' | 'image';

export interface StashImageView {
  id: string;
  img: string;
  visible: boolean;
  visibleTo: string[] | null;
}

/** Вещь в добыче или у торговца — как её видит Ведущий. */
export interface StashItemView {
  id: string;
  /** Как видит игрок (неопознанная — «странное» название). */
  name: string;
  realName: string;
  img: string | null;
  type: string;
  level: number;
  rarity: string;
  /** null — у торговца «сколько угодно». */
  quantity: number | null;
  identified: boolean;
  /** Можно ли настраивать рунами и драгоценными материалами. */
  customizable: boolean;
  /** Цена пачки по книге и своя цена торговца (null — как в книге). */
  bookPrice: string;
  price: CoinFields | null;
  per: number;
  /** Запись библиотеки — описание. */
  uuid: string | null;
}

export interface StashView {
  id: string;
  kind: StashKind;
  name: string;
  /** Показано игрокам: всем или выбранным персонажам. */
  shown: boolean;
  audience: 'all' | string[];
  /** Торговец покупает всё по полной цене . */
  fullPrice: boolean;
  items: StashItemView[];
  piles: { id: string; coins: CoinFields; text: string }[];
  images: StashImageView[];
}

/** Правка добычи, торговца или картинки Ведущим. */
export type StashEdit =
  | { op: 'create'; kind: StashKind; name: string }
  | { op: 'remove'; stashId: string }
  | { op: 'update'; stashId: string; name?: string; shown?: boolean; audience?: 'all' | string[]; fullPrice?: boolean }
  | { op: 'add-item'; stashId: string; uuid: string; quantity?: number; spellUuid?: string | null }
  | { op: 'item'; stashId: string; itemId: string; quantity?: number | null; price?: CoinFields | null; identified?: boolean }
  | { op: 'customize-item'; stashId: string; itemId: string; input: ItemCustomizeInput; strict?: boolean }
  | { op: 'remove-item'; stashId: string; itemId: string }
  | { op: 'split-item'; stashId: string; itemId: string; count: number }
  | { op: 'pile'; stashId: string; pileId?: string | null; coins: CoinFields }
  | { op: 'remove-pile'; stashId: string; pileId: string }
  | { op: 'split-pile'; stashId: string; pileId: string; parts: number }
  | { op: 'remove-image'; stashId: string; imageId: string }
  | { op: 'image-visibility'; stashId: string; imageIds: string[]; visible: boolean; visibleTo: string[] | null }
  | { op: 'give'; stashId: string; actorId: string; itemId?: string; pileId?: string };

/** Действия с подсистемами PF2e GM Core Remaster (часть 10.6). */
export type SubsystemEdit =
  | { type: 'create'; kind: import('@lodge/core').SubsystemKind; name?: string }
  | { type: 'update'; scene: import('@lodge/core').SubsystemScene }
  | { type: 'duplicate'; id: string }
  | { type: 'toggleShown'; id: string; shown: boolean }
  | { type: 'toggleCompleted'; id: string; completed: boolean }
  | { type: 'delete'; id: string }
  | { type: 'nextRound'; sceneId: string }
  | { type: 'spendEdge'; sceneId: string; note?: string }
  | {
      type: 'adjust';
      sceneId: string;
      targetId?: string | null;
      targetKind?: 'awareness' | 'edge' | 'default';
      participantId?: string | null;
      actorId?: string | null;
      delta?: number;
      outcome?: import('@lodge/core').Outcome;
      spendEdge?: boolean;
      reason?: string;
    };

/** Запрос проверки подсистемы за героя (в Ложе или на телефон игрока). */
export interface SubsystemRollRequest {
  sceneId: string;
  actorId: string;
  mode: 'lodge' | 'phone';
  skillSlug: string;
  skillLabel: string;
  dc: number;
  secret?: boolean;
  targetKind: 'victory-counter' | 'chase-obstacle' | 'influence-discovery' | 'influence-npc' | 'research-source' | 'infiltration-objective' | 'generic';
  targetId?: string | null;
  participantId?: string | null;
  title?: string;
}

export interface PdfExportRequest {
  style: 'novichki' | 'smeshariki';
  cardSplit: boolean;
  includeReference: boolean;
}

export interface PdfExportResult extends ActionResult {
  file?: string;
  pageCount?: number;
  droppedTrackers?: string[];
}

/** Информация о свежем выпуске на GitHub. */
export interface UpdateReleaseInfo {
  version: string;
  title: string;
  notes: string;
  url: string;
  publishedAt: string | null;
}

export type UpdateManualStatus = 'idle' | 'up-to-date' | 'available' | 'offline' | 'no-releases';

/** Состояние тихой проверки обновлений «Ложи». */
export interface UpdateState {
  currentVersion: string;
  autoCheck: boolean;
  checking: boolean;
  checkedAt: number | null;
  available: UpdateReleaseInfo | null;
  dismissed: boolean;
  manualStatus: UpdateManualStatus;
}

export interface CampaignApi {
  /** Добыча, торговцы и картинки открытой кампании. */
  stashList(): Promise<StashView[]>;
  stashEdit(edit: StashEdit): Promise<ActionResult>;
  stashCustomizeInfo(stashId: string, itemId: string): Promise<ItemCustomizeInfo | null>;
  stashRuneOptions(stashId: string, itemId: string, search?: string): Promise<BuildOption[]>;
  stashAddImages(stashId: string): Promise<ActionResult>;
  stashPasteImage(stashId: string, data?: { bytes: number[]; mime: 'image/png' | 'image/jpeg' } | null): Promise<ActionResult>;
  onStashes(listener: (stashes: StashView[]) => void): () => void;
  /** Подсистемы PF2e открытой кампании (часть 10.6). */
  subsystemList(): Promise<import('@lodge/core').SubsystemScene[]>;
  subsystemEdit(edit: SubsystemEdit): Promise<ActionResult>;
  subsystemRoll(request: SubsystemRollRequest): Promise<ActionResult & { note?: string }>;
  onSubsystems(listener: (list: import('@lodge/core').SubsystemScene[]) => void): () => void;
  campaignState(): Promise<CampaignState>;
  /** start — «День 1» земной датой (ГГГГ-ММ-ДД); не задан — сегодня. */
  campaignCreate(name: string, start?: string | null): Promise<ActionResult>;
  campaignOpen(id: string): Promise<ActionResult>;
  campaignClose(): Promise<void>;
  campaignRename(name: string): Promise<ActionResult>;
  /** Удалить кампанию: её папка переезжает в «_udalennye». */
  campaignDelete(id: string): Promise<ActionResult>;
  campaignSetting(key: keyof CampaignSettings, value: boolean | string): Promise<ActionResult>;
  /** Открыть папку кампаний в Проводнике. */
  campaignFolder(): Promise<void>;
  actorSheet(id: string): Promise<SheetResult | null>;
  actorCommand(id: string, command: EngineCommand): Promise<CommandResult>;
  /** Добавить существо, ловушку или готового персонажа из библиотеки. */
  actorAdd(uuid: string, count?: number): Promise<ActionResult>;
  /** Добавить персонажа из файла: сохранённого из Ложи или Путеискателя либо выгруженного из Foundry. */
  actorImport(): Promise<ActionResult>;
  /** Сохранить персонажа в файл : откроется выбор места. */
  actorExport(id: string): Promise<ActionResult>;
  /** Экспортировать лист персонажа в интерактивный PDF . */
  actorExportPdf(id: string, options: PdfExportRequest): Promise<PdfExportResult>;
  /** Конструктор : новый пустой персонаж 1 уровня. */
  builderCreate(name: string): Promise<ActionResult>;
  builderView(id: string): Promise<BuildView | null>;
  builderOptions(id: string, request: BuildOptionsRequest): Promise<BuildOption[]>;
  builderCommand(id: string, command: BuildCommand): Promise<CommandResult>;
  actorRemove(id: string): Promise<ActionResult>;
  /** Прикрепить к актёру свою картинку (откроется выбор файла); clear — убрать её. */
  actorPortrait(id: string, clear?: boolean): Promise<ActionResult>;
  /** Карточка предмета из листа актёра; rank — заклинание сразу усиленным до этого ранга . */
  actorItem(actorId: string, itemId: string, rank?: number | null): Promise<CardResult | null>;
  /** Копия персонажа в кампании: «Имя (копия)». */
  actorDuplicate(id: string): Promise<ActionResult>;
  /** Ночной отдых группы: «+8 ч» и восстановление . */
  restParty(): Promise<ActionResult>;
  /** Включить или снять «Разведку» (+1 / +2 к инициативе) на всю группу и спутников. */
  togglePartyScout(): Promise<ActionResult>;
  answerChoice(id: number, index: number | null): void;
  /** Бросок: проверка, удар, урон. Перед броском придёт запрос окна броска (onRollAsk). Бросок попадает в журнал. */
  actorRoll(
    id: string,
    request: RollRequest,
    options?: { targetIds?: string[]; entryId?: string; slot?: number | null; spendSlot?: boolean },
  ): Promise<RollResponse & { eventId?: number }>;
  previewRoll(
    id: string,
    request: RollRequest,
    options?: { targetIds?: string[]; entryId?: string; slot?: number | null; spendSlot?: boolean; hideVariants?: boolean },
  ): Promise<RollPreview | null>;
  /** Произвольный бросок урона по формуле (из описания, библиотеки или стат-блока). */
  rollInlineDamage(
    actorId: string | null,
    request: { formula: string; types: string[]; title: string; targetId?: string | null; halve?: boolean; plain?: boolean },
  ): Promise<RollResponse & { eventId?: number }>;
  /** Починка щита проверкой Ремесла (часть 7.1). */
  repairShield(
    actorId: string,
    itemId: string,
    dc?: number,
  ): Promise<RollResponse & { eventId?: number; repaired?: number; shieldDamage?: number; shieldHpAfter?: number; destroyed?: boolean }>;
  overchargeWand(
    actorId: string,
    itemId: string,
  ): Promise<{
    ok: boolean;
    outcome?: 'success' | 'failure';
    die?: number;
    broken?: boolean;
    destroyed?: boolean;
    spellUuid?: string | null;
    rank?: number;
    result?: RollResult;
    overcharge?: {
      itemId: string;
      itemName: string;
      broken: boolean;
      destroyed: boolean;
      spellUuid: string | null;
      rank: number;
      spellView: import('@lodge/core').ItemSpellFullView | null;
      itemCast: import('@lodge/core').ItemCastContext | null;
    };
    note?: string;
    error?: string;
    canceled?: boolean;
  }>;
  repairWand(
    actorId: string,
    itemId: string,
  ): Promise<{ ok: boolean; repaired?: boolean; result?: RollResult; note?: string; error?: string; canceled?: boolean }>;
  drugActivation(
    actorId: string,
    itemId: string,
    activationId?: string | null,
    targetId?: string | null,
    opts?: { voluntaryFail?: boolean },
  ): Promise<{ ok: boolean; result?: RollResult; note?: string; error?: string; canceled?: boolean }>;
  /** Спасбросок от недуга и лечение болезни . */
  afflictionSave(
    actorId: string,
    afflictionId: string,
  ): Promise<RollResponse & { eventId?: number; outcomeNote?: string; cured?: boolean }>;
  afflictionDamage(
    actorId: string,
    afflictionId: string,
    formula: string,
    title?: string | null,
  ): Promise<RollResponse & { eventId?: number; note?: string }>;
  treatAffliction(
    actorId: string,
    afflictionId: string,
  ): Promise<RollResponse & { eventId?: number; bonus?: number }>;
  /** Эксплуатировать уязвимость (Тауматург). */
  actorExploitVulnerability(
    actorId: string,
    targetId: string,
    prefer?: 'auto' | 'mortal' | 'antithesis',
  ): Promise<CommandResult & { applied?: 'mortal' | 'antithesis' | 'crit-fail' | 'fail'; value?: number; eventId?: number }>;
  actorMagusSpellstrike(
    actorId: string,
    request: {
      strikeIndex: number;
      entryId?: string | null;
      spellId: string;
      rank: number;
      slotIndex?: number | null;
      targetId?: string | null;
      map?: 0 | 1 | 2;
      itemCast?: import('@lodge/core').ItemCastContext | null;
    },
  ): Promise<
    CommandResult & {
      strikeOutcome?: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null;
      spellDisrupted?: boolean;
      spellNeedsSave?: boolean;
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
      eventId?: number;
    }
  >;
  /** Призвать существо по заклинанию («Summon...»). */
  actorSummonCreature(
    actorId: string,
    req: { spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string; itemCast?: import('@lodge/core').ItemCastContext | null },
  ): Promise<CommandResult & { summonId?: string }>;
  /** Прямое сотворение заклинания единым каркасом (эффекты, превращения, врем. ОЗ, выборы, Incarnate, сюжетные). */
  castSpellDirect(
    actorId: string,
    params: {
      spellId?: string | null;
      spellUuid?: string | null;
      spellName?: string | null;
      entryId?: string | null;
      slot?: number | null;
      rank?: number | null;
      targetIds?: string[];
      spendSlot?: boolean;
      skipFlatChecks?: boolean;
      flatChecks?: FlatCheckInputMap;
      itemCast?: import('@lodge/core').ItemCastContext | null;
    },
  ): Promise<ActionResult & { eventId?: number }>;
  /** Ответ окна броска; input = null — бросок отменён. */
  answerRoll(id: number, input: RollInput | null): void;
  /** Применить урон; parentEventId — событие броска (или испытания), к которому относится урон. */
  damageApply(request: ApplyDamageRequest, parentEventId?: number | null, combinedParentIds?: number[]): Promise<ApplyDamageResponse>;
  /** Бросить тайное Восприятие за всех живых героев группы (часть 10.5). */
  rollPartyPerception(): Promise<ActionResult & { eventId?: number }>;
  damageUndo(undo: AppliedDamage['undo']): Promise<CommandResult>;
  /** «Использовать» действие или реакцию из листа. */
  actorUse(actorId: string, itemId: string, targetIds?: string[]): Promise<ActionResult>;
  /** Базовые действия для окна «Действия». */
  basicActions(actorId: string): Promise<BasicActionView[]>;
  basicAction(actorId: string, request: BasicActionRequest): Promise<ActionResult>;
  /** Испытание для нескольких целей. */
  saveRoll(request: SaveRequest): Promise<ActionResult>;
  /** Заклинание по области без спасброска: его эффект — союзникам заклинателя в области (side: кому). */
  spellEffect(casterId: string, spellId: string, insideIds: string[], rank?: number | null, side?: 'allies' | 'enemies' | 'all' | 'auto'): Promise<ActionResult>;
  /** Подсказка хода (продолжительный урон, проверка восстановления, испуг, поддержание): выполнить. */
  turnItem(eventId: number, index: number, mode?: 'sustain' | 'stop'): Promise<ActionResult>;
  /** Противодействие: цели, предпросмотр и выполнение проверки (Блок 4.3). */
  counteractTargets(actorId: string): Promise<CounteractTargetEntry[]>;
  counteractPreview(casterId: string, req: CounteractRequest): Promise<{
    title: string;
    statisticLabel: string;
    modifier: number;
    counteractRank: number;
    dc: number | null;
    targetRank: number | null;
    targetName: string | null;
    canSpendSlot: boolean;
  }>;
  counteractRun(
    casterId: string,
    req: CounteractRequest,
    options?: { interactive?: boolean; input?: RollInput | null },
  ): Promise<ActionResult & {
    result?: RollResult;
    counteract?: CounteractResult;
    removedTarget?: string | null;
    secretDc?: boolean;
    eventId?: number;
  }>;
  onSustainReminder(listener: (reminder: SustainReminder) => void): () => void;
  encounterCommand(command: EncounterCommand): Promise<EncounterActionResult>;
  /** Добавить во встречу существ из библиотеки: count одинаковых. */
  encounterAddFromLibrary(uuid: string, count: number): Promise<ActionResult>;
  journalList(): Promise<JournalEvent[]>;
  /** Отменить событие журнала. */
  journalUndo(id: number): Promise<ActionResult>;
  journalReroll(id: number, options?: { spendHeroPoint?: boolean; dice?: number[] }): Promise<ActionResult & { result?: RollResult; eventId?: number }>;
  rerollFlatCheck(eventId: number, options?: { spendHeroPoint?: boolean; dice?: number[] }): Promise<ActionResult & { result?: RollResult; eventId?: number }>;
  detectSpellFlatChecks(actorId: string, spellId: string, targetIds?: string[], isAreaOnly?: boolean): Promise<FlatCheckPrompt[]>;
  journalClear(): Promise<void>;
  /** Очистить журнал только на телефонах игроков (у всех или у выбранного персонажа). */
  journalClearPlayers(actorId?: string | null): Promise<void>;
  /** Новое или изменившееся событие журнала. */
  onJournal(listener: (event: JournalEvent) => void): () => void;
  /** Журнал целиком (открыли другую кампанию, очистили). */
  onJournalReset(listener: (events: JournalEvent[]) => void): () => void;
  /** Команда карты: создать, передвинуть жетон, стены, шаблоны. */
  sceneCommand(command: SceneCommand): Promise<SceneResult>;
  /** Картинка карты: откроется выбор файла; clear — убрать картинку. */
  sceneBackground(sceneId: string, clear?: boolean): Promise<ActionResult>;
  /** Сохранить выровненное фото карты и сразу выставить сетку 1:1. */
  sceneApplyAlignedBackground(
    sceneId: string,
    payload: { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number },
  ): Promise<ActionResult>;
  /** Часы кампании: вперёд на столько-то секунд. */
  timeAdvance(seconds: number): Promise<ActionResult>;
  /** Часы кампании: поставить день и время (только вперёд). */
  timeSet(day: number, hours: number, minutes: number): Promise<ActionResult>;
  /** Часы кампании: поставить дату Голариона и время (только вперёд). */
  timeSetDate(year: number, month: number, day: number, hours: number, minutes: number): Promise<ActionResult>;
  /** Первый день кампании земной датой «ГГГГ-ММ-ДД»: от него считается календарь. */
  calendarStart(iso: string): Promise<ActionResult>;
  /** Переключить эру календаря кампании: «ar» (О.А.) или «ic» (Тянь-Ся, ОИ). */
  calendarEra(era: CalendarEra): Promise<ActionResult>;
  onRollAsk(listener: (request: RollAsk) => void): () => void;
  onWaitingRolls(listener: (state: WaitingRollsState | null) => void): () => void;
  overridePhoneRoll(askId: string): Promise<void>;
  overrideAllPhoneRolls(): Promise<void>;
  cancelWaitingPhoneRolls(): Promise<void>;
  confirmWaitingSaveRolls(): Promise<ActionResult>;
  rerollWaitingSaveTarget(actorId: string, opts?: { heroPoint?: boolean }): Promise<ActionResult>;
  /** Посмертная способность существа (напр. «Зелёный взрыв»): применить из журнала в один клик. */
  triggerDeathAbility(actorId: string, abilityId: string, targetIds?: string[]): Promise<ActionResult & { eventId?: number }>;
  runStrikeFollowUp(actorId: string, spec: StrikeFollowUpSpec, targetId?: string | null): Promise<CommandResult & { notes?: string[]; targetName?: string; eventId?: number }>;
  resendPhoneRoll(askId: string): Promise<void>;
  skipPhoneRoll(askId: string): Promise<void>;
  onCampaign(listener: (state: CampaignState) => void): () => void;
  onActorChanged(listener: (id: string) => void): () => void;
  onChoice(listener: (request: ChoiceRequest) => void): () => void;
  onPhoneChoiceWait(listener: (wait: PhoneChoiceWait | null) => void): () => void;
  onProtocolMismatch(listener: (notice: ProtocolMismatchNotice) => void): () => void;
  cancelPhoneChoice(id: string): Promise<void>;
  takeoverPhoneChoice(id: string): Promise<void>;
  updatesGet(): Promise<UpdateState>;
  updatesCheck(): Promise<UpdateState>;
  updatesSetAuto(enabled: boolean): Promise<UpdateState>;
  updatesDismiss(version: string): Promise<UpdateState>;
  updatesOpenDownload(): Promise<void>;
  openProjectUrl(url: string): Promise<void>;
  onUpdates(listener: (state: UpdateState) => void): () => void;
}
