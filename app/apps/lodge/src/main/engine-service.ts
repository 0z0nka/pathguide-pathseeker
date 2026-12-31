import { AsyncLocalStorage } from 'node:async_hooks';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, dialog, nativeImage, shell, type BrowserWindow } from 'electron';
import { campaignDayOf, clockView, defaultShardAllocation, defaultSpellVariant, durationText, Engine, epochDayOf, evaluateFlatChecks, flatCheckFailureMessage, forceBarrageTotalShards, formatFlatCheckLine, isVoidHealingOrUndead, localIsoDate, makeFlatCheckFailedResult, rollFlatD20, spellSaveDamageMultiplier, spellSummonInfo, worldTimeAt, type ActorSummary, type CalendarEra, type CheckResult, type ClockView, type CounteractRequest, type CounteractResult, type CounteractTargetEntry, type EncounterView, type ExchangeDeal, type FlatCheckInputMap, type FlatCheckOutcome, type FlatCheckPrompt, type ItemCustomizeInfo, type ItemCustomizeInput, type LooseItemView, type AppliedDamage, type ApplyDamageRequest, type BasicActionRequest, type BasicActionView, type BuildCommand, type BuildOption, type BuildOptionsRequest, type BuildView, type ChoiceQuestion, type CommandResult, type EncounterCommand, type EngineCommand, type Outcome, type RollInput, type RollPreview, type RollRequest, type RollResponse, type RollResult, type SceneCommand, type SceneResult, type SpellVariantView, type SpellView, type SustainReminder, type UndoRecord } from '@lodge/core';
import { createBuilderCatalog, createEngineSource, fixActorSpells } from '@lodge/data';
import { generateCharacterPdf, generateMarkerSheetPdf, PDF_FONT_FILES, type PdfFontsData } from '@lodge/pdf';
import { DEFAULT_BINDING_PREFS, defaultEnabledEnemyIds, type MarkerSheetConfig, type TokenDef } from '@lodge/core/vision';
import { applySourceDiff, type DiagnosticLog, type FlatCheckRerollContext, type PhoneRollOutcomeItem, type SourceDiff } from '@lodge/sync';
import type { ActionResult, ApplyDamageResponse, AppliedView, CampaignCameraConfig, CampaignSettings, CampaignState, CardResult, ConditionOption, EncounterActionResult, EngineStatus, JournalEvent, MarkersExportResult, PdfExportRequest, PdfExportResult, PhoneChoiceWait, RollAsk, SaveGroup, SaveRequest, SheetResult, WaitingRollsState } from '../shared/types';
import type { CampaignStore } from './campaigns';
import { commandTitle, encounterTitle, journalCommand } from './journal-text';
import { setCampaignAssets, type Library } from './library';
import { CUSTOM_PACK, type CustomTreasureStore } from './custom-treasures';
import { PendingPhoneRolls, type PhoneRollBridge } from './pending-phone-rolls';
import { characterChanges, characterHash, mergeKeepingState, originOf, phoneTaggedName, takeAll, withOrigin, type PhoneOrigin } from './phone-characters';

type Json = Record<string, unknown>;

/** Собранный код системы PF2e и его описание: в собранной программе — в ресурсах; из проекта — рядом с ядром. */
const vendorDir = (): string =>
  app.isPackaged === true ? join(process.resourcesPath, 'vendor') : resolve(app.getAppPath(), '../../packages/core/vendor');
/** Шрифты для генерации интерактивного PDF-листа персонажа . */
const pdfFontsDir = (): string =>
  app.isPackaged === true ? join(process.resourcesPath, 'pdf-fonts') : resolve(app.getAppPath(), '../../packages/pdf/fonts');

/** С этого начинается путь картинки, лежащей в папке кампании; окно берёт её по адресу lodge-asset://campaign/…. */
const CAMPAIGN_ASSET_PREFIX = 'campaign-assets/';

/** Настройки кампании, которые на деле — настройки системы PF2e. */
const FREE_ARCHETYPE_SETTING = 'freeArchetypeVariant';
/** Сколько событий журнала держать в памяти и показывать. */
const JOURNAL_KEPT = 400;

const SAVE_LABELS: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Рефлекс', will: 'Воля' };

/** Объединяет несколько UndoRecord в один. */
function mergeUndos(...list: (UndoRecord | null | undefined)[]): UndoRecord | null {
  const valid = list.filter((u): u is UndoRecord => Boolean(u && (u.docs.length || u.worldTime)));
  if (!valid.length) return null;
  if (valid.length === 1) return valid[0]!;
  return {
    docs: valid.flatMap((u) => u.docs),
    worldTime: valid.find((u) => u.worldTime)?.worldTime ?? null,
  };
}

/** Применённый урон для журнала: без служебных данных отмены. */
function appliedView(applied: AppliedDamage): AppliedView {
  const { undo: _undo, ...rest } = applied;
  return rest;
}

/** Кто ещё следит за кампанией, кроме окна: телефоны игроков . */
export interface EngineObserver {
  actorChanged(id: string): void;
  /** Что-то в кампании изменилось: бой, часы, сама кампания (открыта другая, закрыта). */
  stateChanged(): void;
  journalEvent(event: JournalEvent): void;
  journalReset(actorId?: string | null): void;
  reactionReminder?(reminder: import('@lodge/core').ReactionReminder): void;
  sustainReminder?(reminder: SustainReminder): void;
}

/**
 * Движок правил в главном процессе Ложи: запускает его, держит актёров и встречи открытой кампании,
 * сохраняет каждое изменение в файл кампании, ведёт журнал событий с отменой и сообщает обо всём окну.
 */
export class EngineService {
  private engine: Engine | null = null;
  private starting: Promise<void> | null = null;
  private status: EngineStatus = { ready: false, error: null, version: '', startMs: null };
  private conditions: ConditionOption[] = [];
  private nextQuestion = 1;
  private readonly questions = new Map<number, (index: number | null) => void>();
  private readonly rollQuestions = new Map<number, (input: RollInput | null) => void>();
  private rollAskChain: Promise<void> = Promise.resolve();
  private readonly phoneChoiceCtx = new AsyncLocalStorage<{ deviceId: string; actorName: string }>();
  private readonly remoteChoices = new Map<
    string,
    {
      id: string;
      deviceId: string;
      question: ChoiceQuestion;
      timer: ReturnType<typeof setTimeout>;
      resolve: (index: number | null) => void;
      takeover: () => void;
    }
  >();
  private revealedAfflictions: Record<string, true> = {};
  /** Окно броска показывать не нужно: так самопроверка бросает без участия человека. */
  autoRoll: RollInput | null = null;
  private pushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Журнал событий открытой кампании для окна Ложи (последние JOURNAL_KEPT после очистки). */
  private journal: JournalEvent[] = [];
  /** Все события кампании для телефонов игроков (не зависят от локальной очистки Ложи). */
  private allJournal: JournalEvent[] = [];
  /** Телефоны игроков: им тоже сообщаем об изменениях. */
  observer: EngineObserver | null = null;
  private phoneBridge: PhoneRollBridge | null = null;
  readonly pendingPhoneRolls = new PendingPhoneRolls(
    () => this.phoneBridge,
    (state) => this.pushWaitingRolls(state),
  );
  private damageQueue: Promise<unknown> = Promise.resolve();
  private pdfFonts: PdfFontsData | null = null;
  private activeSaveSession: {
    id: string;
    request: SaveRequest;
    group: SaveGroup;
    damageEvent: JournalEvent | null;
    preSlotUndo: UndoRecord | null;
    itemActUndo: UndoRecord | null;
    heroPointUndos: UndoRecord[];
    flatNotes: string[];
    incapRank: number | null;
    npcIncapLevel: number | null;
    spellSlug: string | null;
    damageMultipliers: Partial<Record<import('@lodge/core').SaveOutcomeKey, number>> | null;
    saveAskIds: Map<string, string>;
    deviceByActor: Map<string, string>;
    heroRerolled: Set<string>;
    phoneWaiting: Set<string>;
    phoneCancelled: Set<string>;
    resolve: (res: ActionResult) => void;
    settled: boolean;
  } | null = null;

  constructor(
    private readonly library: Library,
    private readonly store: CampaignStore,
    private readonly log: DiagnosticLog,
    private readonly window: () => BrowserWindow | null,
    private readonly customTreasures: CustomTreasureStore | null = null,
  ) {
    this.pendingPhoneRolls.onExternalAnswer = (askId, deviceId, input) => this.handleSaveSessionPhoneAnswer(askId, deviceId, input);
  }

  invalidateCustomPack(): void {
    this.engine?.invalidatePack(CUSTOM_PACK);
  }

  setPhoneBridge(bridge: PhoneRollBridge | null): void {
    this.phoneBridge = bridge;
  }

  private pushWaitingRolls(state: WaitingRollsState | null): void {
    const win = this.window();
    if (win && !win.isDestroyed()) win.webContents.send('engine:waiting-rolls', state);
    for (const other of this.others()) if (!other.isDestroyed()) other.webContents.send('engine:waiting-rolls', state);
  }

  overridePhoneRoll(askId: string): void {
    const sess = this.activeSaveSession;
    if (sess) {
      for (const [actorId, aId] of sess.saveAskIds) {
        if (aId === askId && sess.phoneWaiting.has(actorId)) {
          this.phoneBridge?.sendGmRollCancel(sess.deviceByActor.get(actorId) ?? '', askId, 'overridden');
          sess.phoneWaiting.delete(actorId);
          sess.phoneCancelled.delete(actorId);
          sess.saveAskIds.delete(actorId);
          void this.rollSaveTargetForSession(sess, actorId, undefined, true);
          return;
        }
      }
    }
    this.pendingPhoneRolls.override(askId);
  }

  overrideAllPhoneRolls(): void {
    const sess = this.activeSaveSession;
    if (sess && sess.phoneWaiting.size > 0) {
      const pending = [...sess.phoneWaiting];
      void (async () => {
        for (const actorId of pending) {
          if (sess.settled || !sess.phoneWaiting.has(actorId)) continue;
          const askId = sess.saveAskIds.get(actorId);
          if (askId) this.phoneBridge?.sendGmRollCancel(sess.deviceByActor.get(actorId) ?? '', askId, 'overridden');
          sess.phoneWaiting.delete(actorId);
          sess.phoneCancelled.delete(actorId);
          sess.saveAskIds.delete(actorId);
          await this.rollSaveTargetForSession(sess, actorId, undefined, true);
        }
      })();
      return;
    }
    this.pendingPhoneRolls.overrideAll();
  }

  cancelWaitingPhoneRolls(): void {
    if (this.activeSaveSession) {
      void this.cancelActiveSaveSession();
      return;
    }
    this.pendingPhoneRolls.abortAll();
  }

  resendPhoneRoll(askId: string): void {
    const sess = this.activeSaveSession;
    if (sess) {
      for (const [actorId, aId] of sess.saveAskIds) {
        if (aId === askId) {
          const dev = this.phoneBridge?.onlineDeviceForActor(actorId);
          if (!dev) return;
          sess.deviceByActor.set(actorId, dev.deviceId);
          sess.phoneCancelled.delete(actorId);
          sess.phoneWaiting.add(actorId);
          void this.sendSaveAskToPhone(sess, actorId, dev.deviceId, aId);
          this.emitSaveSessionState(sess);
          return;
        }
      }
    }
    this.pendingPhoneRolls.resend(askId);
  }

  skipPhoneRoll(askId: string): void {
    const sess = this.activeSaveSession;
    if (sess) {
      for (const [actorId, aId] of sess.saveAskIds) {
        if (aId === askId) {
          this.phoneBridge?.sendGmRollCancel(sess.deviceByActor.get(actorId) ?? '', askId, 'cancelled');
          sess.phoneWaiting.delete(actorId);
          sess.phoneCancelled.delete(actorId);
          const row = sess.group.targets.find((t) => t.actorId === actorId);
          if (row) {
            row.result = null;
            row.error = 'пропущено';
          }
          this.emitSaveSessionState(sess);
          return;
        }
      }
    }
    this.pendingPhoneRolls.skip(askId);
  }

  async confirmWaitingSaveRolls(): Promise<ActionResult> {
    const sess = this.activeSaveSession;
    if (!sess || sess.settled) return { ok: false, error: 'Нет открытого окна спасброска' };
    const hasPending =
      sess.phoneWaiting.size > 0 ||
      sess.group.targets.some((t) => !t.healing && !t.result && !t.error);
    if (hasPending) return { ok: false, error: 'Ещё не все цели завершили спасбросок' };
    return this.finalizeActiveSaveSession(sess);
  }

  async rerollWaitingSaveTarget(actorId: string, opts: { heroPoint?: boolean } = {}): Promise<ActionResult> {
    const sess = this.activeSaveSession;
    if (!sess || sess.settled || !this.engine) return { ok: false, error: 'Нет открытого окна спасброска' };
    const row = sess.group.targets.find((t) => t.actorId === actorId);
    if (!row || row.healing) return { ok: false, error: 'Цель не найдена в этом спасброске' };
    if (opts.heroPoint) {
      const curHp = this.heroPointsOf(actorId);
      if (curHp <= 0) return { ok: false, error: 'У персонажа нет очков героизма' };
      const spent = await this.engine.command(actorId, { type: 'counter', name: 'heroPoints', value: curHp - 1 });
      if (!spent.ok) return { ok: false, error: spent.error ?? 'Не удалось потратить очко героизма' };
      if (spent.undo) sess.heroPointUndos.push(spent.undo);
      sess.heroRerolled.add(actorId);
      row.heroRerolled = true;
    }
    await this.rollSaveTargetForSession(sess, actorId, undefined, true);
    return { ok: true };
  }

  /** Отдельные окна стат-блоков существ: им тоже идут изменения актёров и кампании. */
  others: () => BrowserWindow[] = () => [];

  /** Окно для вопроса движка: стат-блок, если Ведущий сейчас в нём, иначе главное окно. */
  private askWindow(): BrowserWindow | null {
    const focused = this.others().find((other) => !other.isDestroyed() && other.isFocused());
    return focused ?? this.window();
  }

  getStatus(): EngineStatus {
    return this.status;
  }

  /** Запускает движок. Повторные вызовы ждут того же запуска. */
  start(): Promise<void> {
    return (this.starting ??= this.boot());
  }

  private async boot(): Promise<void> {
    const started = performance.now();
    try {
      const reader = this.library.reader();
      if (!reader) throw new Error('Библиотека не открыта: движку правил неоткуда взять данные.');
      const file = resolve(vendorDir(), 'pf2e.mjs');
      const envFile = resolve(vendorDir(), 'pf2e-env.json');
      if (!existsSync(file) || !existsSync(envFile)) {
        throw new Error('Код системы PF2e не собран. Попроси помощника выполнить: node packages/core/scripts/build-pf2e.mjs');
      }
      const source = createEngineSource(reader, { language: 'ru' });
      const baseCatalog = createBuilderCatalog(reader);
      const custom = this.customTreasures;
      const compendium = custom
        ? {
            packs: () => [
              ...source.compendium.packs(),
              { id: CUSTOM_PACK, name: CUSTOM_PACK, label: 'Свои записи', type: 'Item', packageName: 'lodge' },
            ],
            index: (pack: string) => (pack === CUSTOM_PACK ? custom.compendiumIndex() : source.compendium.index(pack)),
            document: (pack: string, id: string) => (pack === CUSTOM_PACK ? custom.compendiumDocument(id) : source.compendium.document(pack, id)),
            documents: (pack: string) => (pack === CUSTOM_PACK ? custom.compendiumDocuments() : source.compendium.documents(pack)),
            find: (filter: Parameters<typeof source.compendium.find>[0]) => {
              const found = source.compendium.find(filter);
              if (filter.type === 'treasure' && (!filter.pack || filter.pack === CUSTOM_PACK) && !filter.trait && !filter.tag && (!filter.level || filter.level === 0)) {
                return [...custom.compendiumDocuments().map((s) => ({ pack: CUSTOM_PACK, source: s })), ...found];
              }
              return found;
            },
          }
        : source.compendium;
      const catalog = custom
        ? {
            list: (query: Parameters<typeof baseCatalog.list>[0]) => {
              const base = baseCatalog.list(query);
              if (query.kind !== 'equipment') return base;
              const extra = custom.catalogEntries(query);
              if (!extra.length) return base;
              const combined = [...extra, ...base];
              return typeof query.limit === 'number' ? combined.slice(0, Math.max(1, Math.trunc(query.limit))) : combined;
            },
            slugs: () => baseCatalog.slugs(),
          }
        : baseCatalog;
      this.engine = await Engine.start({
        env: JSON.parse(readFileSync(envFile, 'utf8')),
        strings: source.strings(),
        language: 'ru',
        compendium,
        conditions: source.conditions(),
        uuidRedirects: source.uuidRedirects(),
        // Каталог конструктора персонажа : из чего выбирать родословную, класс, черты.
        catalog,
        loadSystem: () => import(/* @vite-ignore */ pathToFileURL(file).href),
        log: (level, message) => {
          if (level !== 'info') this.log.add(level, `Движок: ${message}`);
        },
        ask: (question) => this.ask(question),
        askRoll: (preview) => this.askRoll(preview),
        onActorChanged: (id) => this.onActorChanged(id),
        onActorRemoved: (id) => this.onActorRemoved(id),
        onCombatChanged: (id) => this.onCombatChanged(id),
        onCombatRemoved: (id) => this.onCombatRemoved(id),
        onWorldTimeChanged: (value) => this.onWorldTimeChanged(value),
        onSceneChanged: (id) => this.onSceneChanged(id),
        onSceneRemoved: (id) => this.onSceneRemoved(id),
      });
      this.conditions = this.readConditions();
      this.status = { ready: true, error: null, version: this.engine.version, startMs: Math.round(performance.now() - started) };
      const steps = Object.entries(this.engine.world.timings).map(([step, ms]) => `${step} ${ms}`).join(', ');
      this.log.add('info', `Движок правил запущен за ${this.status.startMs} мс: PF2e ${this.status.version} (${steps})`);
      const problems = this.engine.takeProblems();
      for (const problem of problems.slice(0, 10)) this.log.add('warn', `Движок при запуске: ${problem.where}: ${problem.message}`);
    } catch (error) {
      this.status = { ready: false, error: (error as Error).message, version: '', startMs: null };
      this.log.add('error', `Движок правил не запустился: ${(error as Error).stack ?? (error as Error).message}`);
    }
    this.pushSoon();
  }

  private readConditions(): ConditionOption[] {
    const manager = (this.engine!.world.game as { pf2e: { ConditionManager: { conditions: Map<string, Json> } } }).pf2e.ConditionManager;
    const seen = new Set<string>();
    const result: ConditionOption[] = [];
    for (const [key, condition] of manager.conditions) {
      if (key.startsWith('Compendium.')) continue;
      const slug = String(condition['slug'] ?? key);
      if (seen.has(slug)) continue;
      seen.add(slug);
      const value = (condition['system'] as { value?: { isValued?: boolean } } | undefined)?.value;
      result.push({ slug, name: String(condition['name'] ?? slug), img: typeof condition['img'] === 'string' ? condition['img'] : null, valued: Boolean(value?.isValued) });
    }
    return result.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
  }

  // --- Состояние для окна ---

  async state(): Promise<CampaignState> {
    const campaign = this.store.currentInfo();
    return {
      engine: this.status,
      campaign,
      actors: campaign && this.engine ? this.engine.list() : [],
      settings: this.readSettings(),
      conditions: this.conditions,
      campaigns: await this.store.list(),
      rootDir: this.store.rootDir,
      backups: this.store.backups().length,
      encounter: campaign && this.engine ? this.engine.encounter() : null,
      encounters: campaign && this.engine ? this.engine.encounters() : [],
      scenes: campaign && this.engine ? this.engine.scenes() : [],
      scene: campaign && this.engine ? this.engine.scene() : null,
      clock: campaign && this.engine ? clockView(this.engine.worldTime, this.calendarStart(), this.calendarEra()) : null,
      scout: campaign && this.engine ? this.engine.scoutStatus() : { active: false, bonus: 1 },
    };
  }

  private readSettings(settings: Json = this.store.settings()): CampaignSettings {
    return {
      freeArchetype: settings['freeArchetype'] === true,
      turnAutomation: 'auto',
      creaturesWithoutDialog: settings['creaturesWithoutDialog'] !== false,
      strictBuild: settings['strictBuild'] !== false,
      sustainReminders: settings['sustainReminders'] !== false,
      calendarEra: settings['calendarEra'] === 'ic' ? 'ic' : 'ar',
      trackAmmoReload: settings['trackAmmoReload'] === true,
      strictAmmoReload: settings['strictAmmoReload'] === true,
      keepSpentBombs: settings['keepSpentBombs'] === true,
      autoSpendItemSpells: settings['autoSpendItemSpells'] !== false,
    };
  }

  private shouldAutoSpendItemSpells(actorId: string): boolean {
    if (this.phoneBridge?.onlineDeviceForActor(actorId)) {
      const pref = this.phoneBridge?.rollPrefsForActor?.(actorId)?.autoSpendItemSpells;
      if (typeof pref === 'boolean') return pref;
    }
    return this.readSettings().autoSpendItemSpells !== false;
  }

  /** Настройки кампании, от которых зависит работа движка в бою. */
  private applyOptions(): void {
    if (!this.engine) return;
    const settings = this.readSettings();
    this.engine.options = {
      ...this.engine.options,
      turnAutomation: settings.turnAutomation,
      creaturesWithoutDialog: settings.creaturesWithoutDialog,
      strictBuild: settings.strictBuild,
      deferAutoFlatChecks: true,
      shouldDropHeldOnUnconscious: (actorId) =>
        Boolean(this.phoneBridge?.onlineDeviceForActor(actorId) && this.phoneBridge?.rollPrefsForActor?.(actorId)?.dropHeldOnUnconscious === true),
      ammoReloadModeForActor: (actorId) => {
        const actor = this.engine?.list().find((a) => a.id === actorId);
        if (actor && actor.type !== 'character') {
          return { enabled: false, strict: false };
        }
        if (this.phoneBridge?.onlineDeviceForActor(actorId)) {
          const prefs = this.phoneBridge?.rollPrefsForActor?.(actorId);
          return { enabled: prefs?.trackAmmoReload === true, strict: prefs?.strictAmmoReload === true };
        }
        const cur = this.readSettings();
        return { enabled: cur.trackAmmoReload, strict: cur.strictAmmoReload };
      },
      shouldKeepSpentBombs: (actorId) => {
        if (this.phoneBridge?.onlineDeviceForActor(actorId)) {
          return this.phoneBridge?.rollPrefsForActor?.(actorId)?.keepSpentBombs === true;
        }
        return this.readSettings().keepSpentBombs;
      },
    };
  }

  private pushSoon(): void {
    if (this.pushTimer) return;
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      try {
        this.observer?.stateChanged();
      } catch (error) {
        this.log.add('error', `Телефоны: ${(error as Error).message}`);
      }
      const windows = [this.window(), ...this.others()].filter((item): item is BrowserWindow => Boolean(item && !item.isDestroyed()));
      if (!windows.length) return;
      void this.state().then((state) => {
        for (const item of windows) if (!item.isDestroyed()) item.webContents.send('campaign:state', state);
      });
    }, 30);
  }

  private send(channel: string, payload: unknown): void {
    const window = this.window();
    if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
    if (channel === 'actor:changed') for (const other of this.others()) if (!other.isDestroyed()) other.webContents.send(channel, payload);
    // Телефонам — то же, что окну: изменения актёров и журнал.
    try {
      if (channel === 'actor:changed') this.observer?.actorChanged(String(payload));
      else if (channel === 'journal:event') this.observer?.journalEvent(payload as JournalEvent);
      else if (channel === 'journal:reset') this.observer?.journalReset();
    } catch (error) {
      this.log.add('error', `Телефоны: ${(error as Error).message}`);
    }
  }

  // --- Для телефонов игроков ---

  campaignInfo(): CampaignState['campaign'] {
    return this.store.currentInfo();
  }

  actorList(): ActorSummary[] {
    return this.engine && this.store.openId ? this.engine.list() : [];
  }

  hasActor(id: string): boolean {
    return Boolean(this.engine && this.store.openId && this.engine.has(id));
  }

  /** Данные персонажа целиком — телефону, который показывает его лист . Только персонажи. */
  actorSource(id: string): Json | null {
    if (!this.engine || !this.store.openId || !this.engine.has(id)) return null;
    if (this.engine.summary(id).type !== 'character') return null;
    return this.engine.source(id);
  }

  encounterView(): EncounterView | null {
    return this.engine && this.store.openId ? this.engine.encounter() : null;
  }

  clock(): ClockView | null {
    return this.engine && this.store.openId ? clockView(this.engine.worldTime, this.calendarStart(), this.calendarEra()) : null;
  }

  // --- Кампании ---

  private async guard(action: () => Promise<Omit<ActionResult, 'ok'> | void>): Promise<ActionResult> {
    try {
      const result = await action();
      return { ok: true, ...(result ?? {}) };
    } catch (error) {
      this.log.add('error', `Кампания: ${(error as Error).message}`);
      return { ok: false, error: (error as Error).message };
    } finally {
      this.pushSoon();
    }
  }

  private async ready(): Promise<Engine> {
    await this.start();
    if (!this.engine) throw new Error(this.status.error ?? 'Движок правил не запущен');
    return this.engine;
  }

  createCampaign(name: string, start: string | null = null): Promise<ActionResult> {
    return this.guard(async () => {
      if (start && epochDayOf(start) === null) throw new Error('Первый день кампании не разобран: нужна дата');
      const id = await this.store.create(name);
      this.log.add('info', `Создана кампания «${name}» (${id})`);
      await this.open(id);
      // «День 1» спрашивается при создании ; не тронут — день создания, как раньше.
      if (start && start !== localIsoDate(Date.now())) this.store.setSetting('calendarStart', start);
      return { id };
    });
  }

  openCampaign(id: string): Promise<ActionResult> {
    return this.guard(() => this.open(id));
  }

  private async open(id: string): Promise<void> {
    const engine = await this.ready();
    const started = performance.now();
    const { info, actors, encounters, scenes, activeScene, worldTime, settings } = await this.store.open(id);
    const rawRev = settings['revealedAfflictions'];
    this.revealedAfflictions = rawRev && typeof rawRev === 'object' && !Array.isArray(rawRev) ? { ...(rawRev as Record<string, true>) } : {};
    engine.clear();
    await engine.setSetting(FREE_ARCHETYPE_SETTING, settings['freeArchetype'] === true);
    this.applyOptions();
    // Мировое время — до актёров: по нему эффекты при подготовке узнают, сколько им осталось.
    engine.setWorldTime(worldTime);
    const result = engine.load(actors.map((a) => fixActorSpells(structuredClone(a))));
    for (const failure of result.failed) this.log.add('error', `Актёр «${failure.name}» не загрузился: ${failure.error}`);
    const autoCompanions = await this.ensureAndSaveCompanions();
    if (autoCompanions.length) this.log.add('info', `Восстановлено спутников/фамильяров: ${autoCompanions.length}`);
    // Карты — после актёров (жетоны ссылаются на них), до встреч: участник находит свой жетон на карте.
    const maps = engine.loadScenes(scenes, activeScene);
    for (const failure of maps.failed) this.log.add('error', `Карта «${failure.name}» не загрузилась: ${failure.error}`);
    const combats = engine.loadCombats(encounters);
    for (const failure of combats.failed) this.log.add('error', `Встреча «${failure.name}» не загрузилась: ${failure.error}`);
    this.problems(20);
    setCampaignAssets(this.store.assetsDir());
    this.allJournal = this.store.events(JOURNAL_KEPT).map((row) => ({ ...(row.data as JournalEvent), id: row.id, undone: row.undone, undoable: row.undoable }));
    const floor = this.store.lodgeJournalFloor();
    this.journal = this.allJournal.filter((event) => event.id > floor);
    this.send('journal:reset', this.journal);
    this.log.add('info', `Кампания «${info.name}» открыта: актёров ${result.loaded}, карт ${maps.loaded}, встреч ${combats.loaded}, событий в журнале ${this.journal.length}, ${Math.round(performance.now() - started)} мс`);
  }

  /** Удаляет кампанию: папка переезжает в «_udalennye». Открытая кампания перед этим закрывается. */
  deleteCampaign(id: string): Promise<ActionResult> {
    return this.guard(async () => {
      if (this.store.openId === id) {
        this.engine?.clear();
        setCampaignAssets(null);
        this.revealedAfflictions = {};
        this.journal = [];
        this.allJournal = [];
        this.send('journal:reset', this.journal);
      }
      const moved = this.store.remove(id);
      this.log.add('info', `Кампания «${id}» удалена: папка перенесена в ${moved}`);
    });
  }

  /** Открывает кампанию, с которой работали в прошлый раз. */
  async openLast(): Promise<void> {
    const id = this.store.lastOpened();
    if (!id) return;
    const result = await this.openCampaign(id);
    if (!result.ok) this.log.add('warn', `Прошлая кампания не открылась: ${result.error}`);
  }

  closeCampaign(): void {
    this.engine?.clear();
    this.store.close();
    setCampaignAssets(null);
    this.revealedAfflictions = {};
    this.journal = [];
    this.allJournal = [];
    this.send('journal:reset', this.journal);
    this.pushSoon();
  }

  renameCampaign(name: string): Promise<ActionResult> {
    return this.guard(async () => this.store.rename(name));
  }

  setSetting(key: keyof CampaignSettings, value: boolean | string): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      this.requireCampaign();
      if (key === 'freeArchetype') {
        this.store.setSetting(key, value === true);
        await engine.setSetting(FREE_ARCHETYPE_SETTING, value === true);
        for (const actor of engine.list()) this.send('actor:changed', actor.id);
      } else if (key === 'turnAutomation') {
        this.store.setSetting(key, value === 'prompt' ? 'prompt' : 'auto');
      } else if (
        key === 'creaturesWithoutDialog' ||
        key === 'strictBuild' ||
        key === 'sustainReminders' ||
        key === 'trackAmmoReload' ||
        key === 'strictAmmoReload' ||
        key === 'keepSpentBombs'
      ) {
        this.store.setSetting(key, value === true);
        if (key === 'trackAmmoReload' || key === 'strictAmmoReload' || key === 'keepSpentBombs') {
          for (const actor of engine.list()) this.send('actor:changed', actor.id);
        }
      } else if (key === 'calendarEra') {
        this.store.setSetting(key, value === 'ic' ? 'ic' : 'ar');
      } else {
        throw new Error('Такой настройки нет');
      }
      this.applyOptions();
      this.log.add('info', `Настройка кампании «${key}»: ${String(value)}`);
    });
  }

  // --- Сохранение изменений ---

  private async ensureAndSaveCompanions(masterId?: string): Promise<string[]> {
    if (!this.engine || !this.store.openId) return [];
    const added = await this.engine.ensureCompanions(masterId);
    for (const cid of added) {
      if (this.engine.has(cid)) this.store.saveActor(this.engine.source(cid));
    }
    if (added.length && masterId && this.engine.has(masterId)) {
      this.store.saveActor(this.engine.source(masterId));
    }
    return added;
  }

  private async syncAndSaveCompanions(masterId: string): Promise<void> {
    if (!this.engine || !this.store.openId) return;
    const synced = await this.engine.syncCompanionsFromOwner(masterId);
    for (const cid of [...synced.created, ...synced.updated]) {
      if (this.engine.has(cid)) this.store.saveActor(this.engine.source(cid));
    }
    for (const cid of synced.removed) {
      this.store.deleteActor(cid);
    }
    await this.ensureAndSaveCompanions(masterId);
    if (this.engine.has(masterId)) {
      this.store.saveActor(this.engine.source(masterId));
    }
  }

  private onActorChanged(id: string): void {
    if (!this.engine || !this.store.openId) return;
    try {
      if (this.engine.has(id)) {
        this.store.saveActor(this.engine.source(id));
        const masterId = this.engine.summary(id).masterId;
        if (masterId && this.engine.has(masterId)) this.store.saveActor(this.engine.source(masterId));
      }
    } catch (error) {
      this.log.add('error', `Актёр не сохранён: ${(error as Error).message}`);
    }
    this.send('actor:changed', id);
    this.pushSoon();
  }

  private onActorRemoved(id: string): void {
    if (!this.store.openId) return;
    this.store.deleteActor(id);
    this.send('actor:changed', id);
    this.pushSoon();
  }

  private onCombatChanged(id: string): void {
    if (!this.engine || !this.store.openId) return;
    try {
      const source = this.engine.combatSource(id);
      if (source) this.store.saveEncounter(source);
    } catch (error) {
      this.log.add('error', `Встреча не сохранена: ${(error as Error).message}`);
    }
    this.pushSoon();
  }

  private onCombatRemoved(id: string): void {
    if (!this.store.openId) return;
    this.store.deleteEncounter(id);
    this.pushSoon();
  }

  private onWorldTimeChanged(value: number): void {
    if (this.store.openId) this.store.saveWorldTime(value);
    this.pushSoon();
  }

  private onSceneChanged(id: string): void {
    if (!this.engine || !this.store.openId) return;
    try {
      const source = this.engine.sceneSource(id);
      if (source) this.store.saveScene(source);
    } catch (error) {
      this.log.add('error', `Карта не сохранена: ${(error as Error).message}`);
    }
    this.pushSoon();
  }

  private onSceneRemoved(id: string): void {
    if (!this.store.openId) return;
    this.store.deleteScene(id);
    this.pushSoon();
  }

  private problems(limit = 10): void {
    if (!this.engine) return;
    for (const problem of this.engine.takeProblems().slice(0, limit)) this.log.add('warn', `Движок: ${problem.where}: ${problem.message}`);
  }

  // --- Журнал событий ---

  /** Строки «что изменилось» по записи для отмены: у своего актёра — без имени, у других — с именем. */
  private changeLines(undo: UndoRecord | null | undefined, actorName: string): string[] {
    if (!this.engine) return [];
    return this.engine.describe(undo).flatMap((entry) => entry.changes.map((line) => (entry.name === actorName ? line : `${entry.name}: ${line}`)));
  }

  /** Записывает событие в журнал: в файл кампании и в окно. */
  private record(event: Omit<JournalEvent, 'id' | 'at' | 'undoable' | 'undone' | 'round' | 'lines'> & { lines?: string[] }, undo: UndoRecord | null | undefined): JournalEvent | null {
    if (!this.store.openId) return null;
    const encounter = this.engine?.encounter() ?? null;
    const full: JournalEvent = {
      ...event,
      id: 0,
      at: Date.now(),
      lines: event.lines ?? this.changeLines(undo, event.actorName),
      round: encounter?.started ? encounter.round : null,
      undoable: Boolean(undo),
      undone: false,
    };
    try {
      full.id = this.store.addEvent({ at: full.at, kind: full.kind, actorId: full.actorId, title: full.title, data: full, undo: undo ?? null });
      if (full.flatReroll && !full.flatReroll.eventId) {
        full.flatReroll.eventId = full.id;
        this.store.updateEvent(full.id, full, full.undone);
      }
    } catch (error) {
      this.log.add('error', `Событие не записано в журнал: ${(error as Error).message}`);
      return null;
    }
    this.allJournal.push(full);
    if (this.allJournal.length > JOURNAL_KEPT) this.allJournal.splice(0, this.allJournal.length - JOURNAL_KEPT);
    this.journal.push(full);
    if (this.journal.length > JOURNAL_KEPT) this.journal.splice(0, this.journal.length - JOURNAL_KEPT);
    this.send('journal:event', full);
    return full;
  }

  private updateEvent(event: JournalEvent): void {
    this.store.updateEvent(event.id, event, event.undone);
    this.send('journal:event', event);
  }

  private attachEventUndo(eventId: number | null | undefined, extra: UndoRecord | null): boolean {
    if (!extra || typeof eventId !== 'number' || eventId <= 0) return false;
    const ev = this.findEvent(eventId);
    if (!ev) return false;
    const existing = this.store.eventUndo(eventId) as UndoRecord | null;
    const merged = mergeUndos(extra, existing);
    if (!merged) return false;
    this.store.updateEventUndo(eventId, merged);
    ev.undoable = true;
    this.updateEvent(ev);
    return true;
  }

  private findEvent(id: number | null | undefined): JournalEvent | null {
    return typeof id === 'number' ? (this.allJournal.find((event) => event.id === id) ?? null) : null;
  }

  actorName(id: string | null | undefined): string {
    if (!id || !this.engine?.has(id)) return '';
    return this.engine.summary(id).name;
  }

  journalList(): JournalEvent[] {
    return this.journal;
  }

  playerJournalFloor(actorId: string | null): number {
    if (!this.store.openId) return 0;
    const floors = this.store.playerJournalFloors();
    return Math.max(floors['*'] ?? 0, actorId ? (floors[actorId] ?? 0) : 0);
  }

  phoneJournalEvents(actorId: string | null): JournalEvent[] {
    const floor = this.playerJournalFloor(actorId);
    return this.allJournal.filter((event) => !event.undone && event.id > floor);
  }

  /** Можно ли игроку перебросить эту чистую проверку из журнала за очко героизма. */
  canHeroRerollJournalEvent(event: JournalEvent, actorId: string | null): boolean {
    if (!actorId || event.undone || !event.reroll || event.reroll.heroUsed) return false;
    if (event.actorId !== actorId) return false;
    if (event.roll?.kind !== 'check' || event.roll.secret) return false;
    if (event.roll.outcome !== 'failure' && event.roll.outcome !== 'criticalFailure') return false;
    return this.heroPointsOf(actorId) > 0;
  }

  /**
   * Переброс чистой проверки (восстановление «При смерти» или прекращение продолжительного урона) прямо из журнала:
   * сначала откатывает прежнее изменение состояния (или возвращает снятый продолжительный урон),
   * при необходимости списывает очко героизма, делает новый бросок и применяет новый результат.
   */
  async journalReroll(
    id: number,
    options: { spendHeroPoint?: boolean; dice?: number[]; fromActorId?: string } = {},
  ): Promise<
    ActionResult & {
      result?: RollResult;
      eventId?: number;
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
    }
  > {
    const engine = await this.ready();
    const event = this.findEvent(id);
    if (!event) return { ok: false, error: 'Этого события в журнале уже нет' };
    if (event.undone) return { ok: false, error: 'Событие уже отменено или переброшено' };
    if (!event.reroll || !event.actorId) return { ok: false, error: 'Это событие нельзя перебросить из журнала' };
    const actorId = event.actorId;
    if (!engine.has(actorId)) return { ok: false, error: 'Этого участника в кампании уже нет' };

    let spendHero = Boolean(options.spendHeroPoint);
    if (options.fromActorId) {
      if (options.fromActorId !== actorId) return { ok: false, error: 'Можно перебросить только свою проверку' };
      if (!this.canHeroRerollJournalEvent(event, options.fromActorId)) {
        return { ok: false, error: 'Этот бросок уже нельзя перебросить очком героизма' };
      }
      spendHero = true;
    }

    const currentHp = spendHero ? this.heroPointsOf(actorId) : 0;
    if (spendHero && currentHp <= 0) return { ok: false, error: 'Очки героизма закончились' };

    // 1. Запоминаем снимок состояния до отката, чтобы при ошибке переброса не оставить событие отменённым.
    const prevUndo = this.store.eventUndo(event.id) as UndoRecord | null;
    const restoreSource = prevUndo ? structuredClone(engine.source(actorId)) : null;
    if (prevUndo) {
      const reverted = await engine.undo(prevUndo);
      if (!reverted.ok) return { ok: false, error: reverted.error ?? 'Не удалось откатить прежнее состояние перед перебросом' };
    }

    // 2. Списываем очко героизма (если выбран переброс за очко героизма).
    let hpUndo: UndoRecord | null = null;
    if (spendHero) {
      const spent = await engine.command(actorId, { type: 'counter', name: 'heroPoints', value: currentHp - 1 }, { interactive: false });
      if (!spent.ok) {
        if (restoreSource) await engine.replaceActor(actorId, restoreSource);
        this.problems();
        this.pushSoon();
        return { ok: false, error: spent.error ?? 'Не удалось потратить очко героизма' };
      }
      hpUndo = spent.undo ?? null;
    }

    // 3. Повторный бросок по восстановленному состоянию.
    const meta = event.reroll;
    const validDie = options.dice?.find((d) => typeof d === 'number' && Number.isFinite(d) && d >= 1 && d <= 20);
    const rollInput: RollInput = {
      ...(validDie !== undefined ? { dice: [Math.trunc(validDie)] } : {}),
      ...(typeof meta.dc === 'number' && meta.dc > 0 ? { dc: meta.dc } : {}),
    };
    const res =
      meta.kind === 'overcharge-wand' && meta.itemId && meta.wandSnapshot
        ? await engine.rerollOverchargeWand(actorId, meta.itemId, meta.wandSnapshot, {
            ...(validDie !== undefined ? { die: Math.trunc(validDie) } : {}),
            spendHeroPoint: false,
          })
        : meta.kind === 'drug-activation' && meta.itemId
          ? await engine.applyDrugActivation(actorId, meta.itemId, meta.activationId ?? null, meta.targetId ?? null, {
              interactive: false,
              input: rollInput,
              skipConsume: !prevUndo,
              drugAfflictionSnapshot: meta.drugAfflictionSnapshot ?? null,
              itemName: meta.itemName ?? null,
              itemLevel: meta.itemLevel ?? null,
              itemRarity: meta.itemRarity ?? null,
              itemDescription: meta.itemDescription ?? null,
              replaceAfflictionId: prevUndo ? null : (meta.createdAfflictionId ?? null),
            })
          : meta.kind === 'dying'
            ? await engine.dyingRecovery(actorId, { interactive: false, input: rollInput })
            : meta.conditionId
              ? await engine.recovery(actorId, meta.conditionId, { interactive: false, input: rollInput })
              : { ok: false as const, error: 'Не найден объект для переброса', result: undefined, undo: null };

    if (!res.ok || !res.result) {
      // Если бросок не получился — откатываем потраченное очко героизма и возвращаем прежнее состояние актёра.
      if (hpUndo) await engine.undo(hpUndo);
      if (restoreSource) await engine.replaceActor(actorId, restoreSource);
      this.problems();
      this.pushSoon();
      return { ok: false, error: res.error ?? 'Переброс не состоялся' };
    }

    event.undone = true;
    this.updateEvent(event);

    const undoParts = [hpUndo, res.undo].filter((u): u is UndoRecord => Boolean(u && (u.docs.length > 0 || u.worldTime)));
    const mergedUndo: UndoRecord | null = undoParts.length
      ? {
          docs: undoParts.flatMap((u) => u.docs),
          worldTime: undoParts.find((u) => u.worldTime)?.worldTime ?? null,
        }
      : null;

    const prefix = spendHero ? 'Переброс (очко героизма)' : 'Переброс';
    const prevCreatedAffId = meta.createdAfflictionId ?? null;
    const nextCreatedAffId =
      'createdAfflictionId' in res && (res as { createdAfflictionId?: string | null }).createdAfflictionId !== undefined
        ? ((res as { createdAfflictionId?: string | null }).createdAfflictionId ?? null)
        : prevCreatedAffId;
    const nextEvent = this.record(
      {
        kind: 'roll',
        actorId,
        actorName: this.actorName(actorId),
        title: `${prefix} · ${res.result.title}`,
        roll: res.result,
        parentId: event.parentId ?? null,
        reroll: {
          ...meta,
          createdAfflictionId: nextCreatedAffId,
          heroUsed: Boolean(meta.heroUsed || spendHero),
        },
      },
      mergedUndo,
    );
    const overcharge =
      meta.kind === 'overcharge-wand' && meta.itemId
        ? {
            itemId: meta.itemId,
            itemName: ('itemName' in res && res.itemName) || meta.itemName || 'Палочка',
            broken: Boolean('broken' in res && res.broken),
            destroyed: Boolean('destroyed' in res && res.destroyed),
            spellUuid: ('spellUuid' in res ? (res.spellUuid ?? null) : null) as string | null,
            rank: ('rank' in res && typeof res.rank === 'number' ? res.rank : 1) as number,
            spellView: ('spellView' in res ? (res.spellView ?? null) : null) as import('@lodge/core').ItemSpellFullView | null,
            itemCast: ('itemCast' in res ? (res.itemCast ?? null) : null) as import('@lodge/core').ItemCastContext | null,
          }
        : undefined;
    this.log.add('info', `${prefix}: ${this.actorName(actorId)} — ${res.result.title}: ${res.result.total}`);
    this.problems();
    this.pushSoon();
    return { ok: true, result: res.result, eventId: nextEvent?.id, ...(overcharge ? { overcharge } : {}) };
  }

  /** Отменяет событие журнала. Для спасбросков поддерживает отмену одной цели (`save-target`) или всего испытания целиком. */
  journalUndo(id: number): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      const event = this.findEvent(id);
      if (!event) throw new Error('Этого события в журнале уже нет');
      if (event.undone) throw new Error('Событие уже отменено');

      // Если отменяем родительское испытание целиком — сначала откатываем все не-отменённые дочерние цели в обратном порядке.
      let totalConflicts = 0;
      if (event.kind === 'save' && event.save) {
        const childIds = event.save.targets
          .filter((t) => t.outcomeEventId && !t.undone)
          .map((t) => t.outcomeEventId!)
          .reverse();
        for (const cid of childIds) {
          const childEv = this.findEvent(cid);
          if (!childEv || childEv.undone) continue;
          const childUndo = this.store.eventUndo(cid) as UndoRecord | null;
          if (childUndo) {
            const cRes = await engine.undo(childUndo);
            totalConflicts += cRes.conflicts ?? 0;
          }
          childEv.undone = true;
          this.updateEvent(childEv);
          const matchTarget = event.save.targets.find((t) => t.outcomeEventId === cid);
          if (matchTarget) matchTarget.undone = true;
        }
      }

      const undo = this.store.eventUndo(id) as UndoRecord | null;
      if (!undo && event.kind !== 'save') throw new Error('Это событие ничего не меняло — отменять нечего');
      if (undo) {
        const result = await engine.undo(undo);
        if (!result.ok) throw new Error(result.error ?? 'Не получилось отменить');
        totalConflicts += result.conflicts ?? 0;
        const stash = (undo as UndoRecord & { stash?: unknown }).stash;
        if (stash && this.onStashUndo) await this.onStashUndo(stash);
        const subsystem = (undo as UndoRecord & { subsystem?: unknown }).subsystem;
        if (subsystem && this.onSubsystemUndo) await this.onSubsystemUndo(subsystem);
      }
      event.undone = true;
      this.updateEvent(event);

      // Отмена одной цели спасброска (`save-target`) или урона по испытанию: обновляем строку внутри родительского `save`.
      const parent = this.findEvent(event.parentId);
      if (parent?.save) {
        let changed = false;
        for (const target of parent.save.targets) {
          if (target.outcomeEventId === event.id) {
            target.undone = true;
            changed = true;
          }
          if (target.applied?.eventId === event.id) {
            target.applied = null;
            changed = true;
          }
        }
        if (changed) this.updateEvent(parent);
      }
      this.log.add('info', `Отменено: ${event.actorName ? `${event.actorName} — ` : ''}${event.title}${totalConflicts ? ` (полей, менявшихся позже: ${totalConflicts})` : ''}`);
      if (totalConflicts) return { error: `Отменено, кроме того, что менялось позже. Пропущено: ${totalConflicts} — их оставил как есть.` };
      return;
    });
  }

  journalClear(): void {
    if (!this.store.openId) return;
    this.store.setLodgeJournalFloor(this.store.maxEventId());
    this.journal = [];
    const window = this.window();
    if (window && !window.isDestroyed()) window.webContents.send('journal:reset', this.journal);
  }

  journalClearPlayers(actorId: string | null = null): void {
    if (!this.store.openId) return;
    this.store.setPlayerJournalFloor(actorId, this.store.maxEventId());
    this.observer?.journalReset(actorId);
  }

  // --- Актёры ---

  async sheet(id: string): Promise<SheetResult | null> {
    if (!this.engine?.has(id)) return null;
    const view = await this.engine.sheet(id);
    for (const problem of view.problems) this.log.add('warn', `Лист «${view.name}»: ${problem}`);
    this.problems();
    // Ссылки — и из описаний способностей существа: в стат-блоке они раскрыты.
    for (const list of Object.values(view.actions)) {
      for (const action of list) {
        if (action.description) action.description = this.library.expandText(action.description);
      }
    }
    const abilityTexts = Object.values(view.actions).flatMap((list) => list.map((action) => action.description ?? ''));
    return { view, links: this.library.linksInTexts([...view.texts.map((item) => item.html), ...abilityTexts]) };
  }

  async command(id: string, command: EngineCommand): Promise<CommandResult> {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    if ((command.type === 'itemSpell' && !command.restore) || command.type === 'activateItem') {
      const targetIds = command.type === 'activateItem' && command.targetId ? [command.targetId] : [];
      const activationId = command.type === 'activateItem' ? (command.activationId ?? null) : null;
      const prompts = this.engine.detectItemCastFlatChecks(id, command.itemId, command.type === 'itemSpell', targetIds, activationId);
      if (prompts.length) {
        let input: RollInput | null = {};
        if (this.engine.interactiveFor(id)) {
          const preview: RollPreview = {
            kind: 'check',
            actorId: id,
            title: command.type === 'itemSpell' ? 'Сотворение с предмета' : 'Активация предмета',
            modifiers: [],
            total: null,
            formula: null,
            dc: null,
            dcLabel: null,
            target: targetIds[0] ? { id: targetIds[0], name: this.actorName(targetIds[0]) } : null,
            rollTwice: false,
            dice: [],
            flatChecks: prompts,
          };
          input = await this.askRoll(preview);
          if (input === null) return { ok: false, cancelled: true, canceled: true };
        }
        const evaluated = evaluateFlatChecks(prompts, input.flatChecks);
        const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
        if (failed) {
          let spendUndo: UndoRecord | null = null;
          if (command.type === 'itemSpell') {
            const spent = await this.engine.command(id, command, { interactive: false });
            spendUndo = spent.undo ?? null;
          }
          const title = command.type === 'itemSpell' ? 'Заклинание с предмета' : 'Активация предмета';
          const failedRes = makeFlatCheckFailedResult({ id, name: this.actorName(id) }, title, failed, evaluated.outcomes, command.type === 'itemSpell');
          this.record(
            {
              kind: 'roll',
              actorId: id,
              actorName: failedRes.actorName,
              title: failedRes.title,
              roll: failedRes,
            },
            spendUndo,
          );
          this.problems();
          return { ok: true, note: failedRes.outcomeLabel ?? 'Провалена чистая проверка' };
        }
      }
    }
    const result = await this.engine.command(id, command, { interactive: this.engine.interactiveFor(id) });
    if (result.cancelled) return { ok: false, cancelled: true, canceled: true };
    if (!result.ok) this.log.add('warn', `Команда «${command.type}» не выполнена: ${result.error}`);
    // В журнал — только бой и броски: здоровье, состояния, эффекты, заклинания,
    // фокус и героизм. Вещи, монеты, имя, портрет, уровень, записи, сторона, переключатели — не пишутся.
    if ((result.undo || (result.ok && result.rollResult)) && journalCommand(command)) {
      const conditionName = (slug: string): string => this.conditions.find((condition) => condition.slug === slug)?.name ?? slug;
      let afflictionRef: JournalEvent['afflictionRef'] | undefined;
      if (command.type === 'revealAffliction') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const found = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === command.afflictionId) : undefined;
        if (found) afflictionRef = { actorId: id, afflictionId: command.afflictionId, name: String(found['name'] ?? 'Недуг') };
        this.setAfflictionRevealedFlag(id, command.afflictionId, command.value);
        this.observer?.journalReset(null);
      } else if (command.type === 'applyAffliction') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const last = Array.isArray(affList) ? (affList[affList.length - 1] as Json | undefined) : undefined;
        if (last?.['id']) {
          const affId = String(last['id']);
          if (command.affliction.revealed === true) {
            this.setAfflictionRevealedFlag(id, affId, true);
          }
          afflictionRef = { actorId: id, afflictionId: affId, name: command.affliction.name };
        }
      } else if (command.type === 'afflictionStage') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const found = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === command.afflictionId) : undefined;
        if (found) afflictionRef = { actorId: id, afflictionId: command.afflictionId, name: String(found['name'] ?? 'Недуг') };
      }
      this.record(
        {
          kind: 'command',
          actorId: id,
          actorName: this.actorName(id),
          title: result.note || commandTitle(command, conditionName),
          ...(result.rollResult ? { roll: result.rollResult } : {}),
          ...(afflictionRef ? { afflictionRef } : {}),
        },
        result.undo ?? undefined,
      );
    }
    this.problems();
    return {
      ok: result.ok,
      error: result.error,
      ...(result.note ? { note: result.note } : {}),
      ...(result.openSpellCard ? { openSpellCard: result.openSpellCard } : {}),
      ...(result.craftPending ? { craftPending: result.craftPending } : {}),
      ...(result.sustainSavePrompt ? { sustainSavePrompt: result.sustainSavePrompt } : {}),
    };
  }

  private requireCampaign(): void {
    if (!this.store.openId) throw new Error('Сначала открой кампанию');
  }

  // --- Добыча и торговцы ---

  /** Журнал отменил обмен с добычей или торговцем: вещь и монеты возвращаются туда, откуда пришли. */
  onStashUndo: ((data: unknown) => Promise<void> | void) | null = null;
  onSubsystemUndo: ((data: unknown) => Promise<void> | void) | null = null;

  /** Записывает событие подсистемы в журнал с откатом состояния подсистемы. */
  recordSubsystemEvent(
    data: Omit<JournalEvent, 'id' | 'at' | 'round' | 'undoable' | 'undone'>,
    subsystemUndo: unknown,
  ): JournalEvent | null {
    return this.record(data, { docs: [], subsystem: subsystemUndo } as unknown as UndoRecord);
  }

  /** Проверка навыка подсистемы за героя — в Ложе или запросом на телефон игрока (без показа КС игроку). */
  async runSubsystemCheck(req: {
    actorId: string;
    mode: 'lodge' | 'phone';
    skillSlug: string;
    skillLabel: string;
    dc: number;
    secret: boolean;
    hideDc?: boolean;
    title: string;
  }): Promise<{ ok: boolean; cancelled?: boolean; result?: RollResult; error?: string }> {
    const engine = await this.ready();
    if (!engine.has(req.actorId)) return { ok: false, error: 'Этот персонаж не найден в кампании' };
    const hideDc = Boolean(req.hideDc || req.secret);
    const rollRequest: RollRequest = {
      kind: 'check',
      statistic: req.skillSlug,
      dc: req.dc,
      title: req.title,
    };
    let phoneInput: RollInput | null = null;
    let phoneAskId: string | undefined;
    if (req.mode === 'phone' && this.phoneBridge) {
      const device = this.phoneBridge.onlineDeviceForActor(req.actorId);
      if (device) {
        const preview = await engine.previewRoll(req.actorId, rollRequest, { ignoreMap: true });
        if (preview) {
          const askId = this.pendingPhoneRolls.newAskId('sub');
          const phonePreview = this.phoneBridge.maskPreview(preview, req.actorId, [], {
            dcEditable: false,
            forceSecret: req.secret,
          });
          if (hideDc) {
            phonePreview.dc = null;
            phonePreview.dcLabel = 'КС скрыт';
          }
          const answers = await this.pendingPhoneRolls.waitForBatch(`Проверка сцены: ${req.title}`, [
            {
              askId,
              deviceId: device.deviceId,
              actorId: req.actorId,
              actorName: this.actorName(req.actorId),
              kind: 'subsystem',
              label: req.skillLabel,
              ask: {
                askId,
                actorId: req.actorId,
                actorName: this.actorName(req.actorId),
                kind: 'subsystem',
                preview: phonePreview,
                sourceTitle: req.title,
                secret: req.secret,
              },
            },
          ]);
          const reply = answers.get(req.actorId);
          if (reply === null || reply === 'abort') return { ok: false, cancelled: true };
          if (reply && reply !== 'override') {
            phoneInput = { ...reply, dc: req.dc };
            phoneAskId = askId;
          }
        }
      }
    }
    const rolled = await engine.roll(req.actorId, rollRequest, {
      ...(phoneInput ? { input: phoneInput, interactive: false } : { interactive: engine.interactiveFor(req.actorId) }),
      ignoreMap: true,
      skipFlatChecks: true,
    });
    if (rolled.cancelled) return { ok: false, cancelled: true };
    if (!rolled.ok || !rolled.result || rolled.result.kind !== 'check') {
      return { ok: false, error: rolled.error ?? 'Проверка не состоялась' };
    }
    if (req.secret) rolled.result.secret = true;
    if (phoneAskId && !req.secret) {
      const phoneResult = hideDc
        ? { ...rolled.result, dc: null }
        : rolled.result;
      this.emitGmRollResult(req.actorId, phoneAskId, phoneResult, { kind: 'subsystem', request: rollRequest }, null);
    }
    return { ok: true, result: rolled.result };
  }

  /** Вещь библиотеки — в добычу или торговцу. */
  librarySource(uuid: string): Json | null {
    return this.engine?.librarySource(uuid) ?? null;
  }

  /** Вещь библиотеки (с опциональным заклинанием для свитка/жезла/колоды) — в добычу или торговцу. */
  createLooseItem(uuid: string, spellUuid?: string | null): Json | null {
    return this.engine?.createLooseItem(uuid, spellUuid) ?? null;
  }

  /** Вещь библиотеки с немедленным раскрытием выборов ChoiceSet / типа боеприпаса (для «Добычи»). */
  async createLooseItemWithChoices(
    uuid: string,
    spellUuid?: string | null,
    opts: { resolveChoices?: boolean } = {},
  ): Promise<{ source: Json | null; cancelled?: boolean }> {
    const engine = await this.ready();
    return engine.createLooseItemWithChoices(uuid, spellUuid, opts);
  }

  looseItemCustomizeInfo(source: Json): ItemCustomizeInfo | null {
    return this.engine ? this.engine.looseItemCustomizeInfo(source) : null;
  }

  looseItemRuneOptions(source: Json, search?: string): BuildOption[] {
    return this.engine ? this.engine.looseItemRuneOptions(source, search) : [];
  }

  customizeLooseItem(source: Json, input: ItemCustomizeInput, strict?: boolean): { source: Json; name: string } {
    if (!this.engine) throw new Error('Движок правил не запущен');
    return this.engine.customizeLooseItem(source, input, strict);
  }

  looseItem(source: Json): LooseItemView | null {
    try {
      return this.engine ? this.engine.looseItem(source) : null;
    } catch (error) {
      this.log.add('warn', `Вещь не читается: ${(error as Error).message}`);
      return null;
    }
  }

  /**
   * Обмен персонажа с добычей или торговцем — запись журнала:
   * «Бронн забрал: зелье лечения ×2». Отмена возвращает и персонажа, и добычу (stashUndo).
   */
  async exchange(actorId: string, deal: ExchangeDeal, title: string, stashUndo: unknown): Promise<{ ok: boolean; error?: string; removed?: Json | null }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого персонажа в кампании нет' };
    const result = await this.engine.exchange(actorId, deal);
    if (!result.ok) return { ok: false, error: result.error ?? 'Не получилось' };
    if (result.undo) this.record({ kind: 'command', actorId, actorName: this.actorName(actorId), title }, { ...result.undo, stash: stashUndo } as UndoRecord);
    this.problems();
    return { ok: true, removed: result.removed ?? null };
  }

  /** Персонажи группы — кому показать добычу. */
  partyCharacters(): { id: string; name: string }[] {
    return this.actorList()
      .filter((actor) => actor.type === 'character')
      .map((actor) => ({ id: actor.id, name: actor.name }));
  }

  /** Деньги персонажа в медных: хватит ли на покупку. */
  walletCopper(actorId: string): number {
    const source = this.engine?.has(actorId) ? this.engine.source(actorId) : null;
    if (!source) return 0;
    const items = Array.isArray(source['items']) ? (source['items'] as Json[]) : [];
    const rate: Record<string, number> = { pp: 1000, gp: 100, sp: 10, cp: 1 };
    let total = 0;
    for (const item of items) {
      if (item['type'] !== 'treasure') continue;
      const system = (item['system'] ?? {}) as Json;
      const slug = String((system['slug'] as string | undefined) ?? '');
      const unit = slug === 'platinum-pieces' ? 'pp' : slug === 'gold-pieces' ? 'gp' : slug === 'silver-pieces' ? 'sp' : slug === 'copper-pieces' ? 'cp' : null;
      if (unit) total += (Number(system['quantity'] ?? 0) || 0) * rate[unit]!;
    }
    return total;
  }

  // --- Синхронизация с телефоном ---

  /** Правка листа с телефона: та же команда, что у Ведущего ; в журнале — с пометкой «📱». */
  async phoneCommand(id: string, command: EngineCommand, deviceName: string): Promise<CommandResult> {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого персонажа в кампании уже нет' };
    if ((command.type === 'itemSpell' && !command.restore) || command.type === 'activateItem') {
      const targetIds = command.type === 'activateItem' && command.targetId ? [command.targetId] : [];
      const activationId = command.type === 'activateItem' ? (command.activationId ?? null) : null;
      const prompts = this.engine.detectItemCastFlatChecks(id, command.itemId, command.type === 'itemSpell', targetIds, activationId);
      if (prompts.length) {
        const evaluated = evaluateFlatChecks(prompts, undefined);
        const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
        if (failed) {
          let spendUndo: UndoRecord | null = null;
          if (command.type === 'itemSpell') {
            const spent = await this.engine.command(id, command, { interactive: false });
            spendUndo = spent.undo ?? null;
          }
          const title = command.type === 'itemSpell' ? 'Заклинание с предмета' : 'Активация предмета';
          const failedRes = makeFlatCheckFailedResult({ id, name: this.actorName(id) }, title, failed, evaluated.outcomes, command.type === 'itemSpell');
          const flatReroll: FlatCheckRerollContext = {
            failed,
            remaining: evaluated.remainingAfterCasterFail,
            actionKind: 'roll',
            targetId: targetIds[0] ?? null,
            targetIds,
            input: { skipFlatChecks: true },
          };
          const recEv = this.record(
            {
              kind: 'roll',
              actorId: id,
              actorName: failedRes.actorName,
              title: `📱 ${failedRes.title}`,
              roll: failedRes,
              flatReroll,
            },
            spendUndo,
          );
          if (recEv) flatReroll.eventId = recEv.id;
          this.problems();
          return { ok: true, note: failedRes.outcomeLabel ?? 'Провалена чистая проверка' };
        }
      }
    }
    const result = await this.engine.command(id, command, { interactive: false });
    if (!result.ok) this.log.add('warn', `С телефона «${deviceName}»: «${command.type}» не выполнено — ${result.error}`);
    if ((result.undo || (result.ok && result.rollResult)) && journalCommand(command)) {
      const conditionName = (slug: string): string => this.conditions.find((condition) => condition.slug === slug)?.name ?? slug;
      let phoneAffRef: JournalEvent['afflictionRef'] | undefined;
      if (command.type === 'revealAffliction') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const found = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === command.afflictionId) : undefined;
        if (found) phoneAffRef = { actorId: id, afflictionId: command.afflictionId, name: String(found['name'] ?? 'Недуг') };
        this.setAfflictionRevealedFlag(id, command.afflictionId, command.value);
        this.observer?.journalReset(null);
      } else if (command.type === 'applyAffliction') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const last = Array.isArray(affList) ? (affList[affList.length - 1] as Json | undefined) : undefined;
        if (last?.['id']) {
          const affId = String(last['id']);
          if (command.affliction.revealed === true) this.setAfflictionRevealedFlag(id, affId, true);
          phoneAffRef = { actorId: id, afflictionId: affId, name: command.affliction.name };
        }
      } else if (command.type === 'afflictionStage') {
        const affList = ((this.engine.source(id)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
        const found = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === command.afflictionId) : undefined;
        if (found) phoneAffRef = { actorId: id, afflictionId: command.afflictionId, name: String(found['name'] ?? 'Недуг') };
      }
      this.record(
        {
          kind: 'command',
          actorId: id,
          actorName: this.actorName(id),
          title: `📱 ${result.note || commandTitle(command, conditionName)}`,
          ...(result.rollResult ? { roll: result.rollResult } : {}),
          ...(phoneAffRef ? { afflictionRef: phoneAffRef } : {}),
        },
        result.undo ?? undefined,
      );
    }
    this.problems();
    return {
      ok: result.ok,
      error: result.error,
      ...(result.note ? { note: result.note } : {}),
      ...(result.openSpellCard ? { openSpellCard: result.openSpellCard } : {}),
      ...(result.sustainSavePrompt ? { sustainSavePrompt: result.sustainSavePrompt } : {}),
    };
  }

  /** Сохраняет скрытые от игрока данные Ведущего при слиянии правок с телефона. */
  private preserveGmSecretsOnMerge(prevSource: Json, nextSource: Json): Json {
    const prevLodge = ((prevSource['flags'] as Json | undefined)?.['lodge'] as Json | undefined) ?? null;
    if (!prevLodge) return nextSource;
    const prevAffs = Array.isArray(prevLodge['afflictions']) ? (prevLodge['afflictions'] as Json[]) : [];
    const hiddenAffs = prevAffs.filter((a) => a && a['revealed'] === false);
    const hiddenAffIds = new Set(hiddenAffs.map((a) => String(a['id'] ?? '')).filter(Boolean));
    const hasSecretStealth = 'secretStealth' in prevLodge;
    const hasReactionUsed = 'reactionUsedRound' in prevLodge;
    const prevItems = Array.isArray(prevSource['items']) ? (prevSource['items'] as Json[]) : [];
    const protectedItems = prevItems.filter((it) => {
      const l = (it?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined;
      if (!l) return false;
      if (l['internalAfflictionSpeed'] && l['afflictionHidden']) return true;
      return Boolean(l['afflictionStageEffectId'] && hiddenAffIds.has(String(l['afflictionStageEffectId'])));
    });
    if (!hasSecretStealth && !hasReactionUsed && !hiddenAffs.length && !protectedItems.length) return nextSource;

    const merged = structuredClone(nextSource);
    const flags = ((merged['flags'] ??= {}) as Json);
    const lodge = ((flags['lodge'] ??= {}) as Json);
    if (hasSecretStealth) lodge['secretStealth'] = structuredClone(prevLodge['secretStealth']);
    if (hasReactionUsed) lodge['reactionUsedRound'] = structuredClone(prevLodge['reactionUsedRound']);
    if (hiddenAffs.length) {
      const curAffs = Array.isArray(lodge['afflictions']) ? [...(lodge['afflictions'] as Json[])] : [];
      for (const h of hiddenAffs) {
        const hid = String(h['id'] ?? '');
        const idx = hid ? curAffs.findIndex((a) => a && String(a['id'] ?? '') === hid) : -1;
        if (idx >= 0) curAffs[idx] = structuredClone(h);
        else curAffs.push(structuredClone(h));
      }
      lodge['afflictions'] = curAffs;
    }
    if (protectedItems.length) {
      const curItems = Array.isArray(merged['items']) ? [...(merged['items'] as Json[])] : [];
      for (const pi of protectedItems) {
        const pid = String(pi['_id'] ?? '');
        const idx = pid ? curItems.findIndex((it) => it && String(it['_id'] ?? '') === pid) : -1;
        if (idx >= 0) curItems[idx] = structuredClone(pi);
        else curItems.push(structuredClone(pi));
      }
      merged['items'] = curItems;
    }
    return merged;
  }

  /** Игрок изменил героя в конструкторе: разница ложится на копию кампании поле за полем. */
  async applyPhoneDiff(id: string, diff: SourceDiff): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      if (!engine.has(id)) throw new Error('Этого персонажа в кампании уже нет');
      const prev = engine.source(id);
      const result = await engine.replaceActor(id, this.preserveGmSecretsOnMerge(prev, applySourceDiff(prev, diff)));
      if (!result.ok) throw new Error(result.error ?? 'Изменения с телефона не легли');
      const touchesCompanions =
        Object.keys(diff.set).some((k) => k === 'flags.lodge.ownedCompanions' || k.startsWith('flags.lodge.ownedCompanions.')) ||
        diff.unset.some((k) => k === 'flags.lodge.ownedCompanions' || k.startsWith('flags.lodge.ownedCompanions.'));
      if (touchesCompanions) await this.syncAndSaveCompanions(id);
      else await this.ensureAndSaveCompanions(id);
      this.store.saveActor(engine.source(id));
      this.problems();
    });
  }

  /** Ведущий выбрал версию телефона (п. 14): персонаж кампании становится таким, как у игрока. */
  async replaceWithPhone(id: string, data: Json): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      if (!engine.has(id)) throw new Error('Этого персонажа в кампании уже нет');
      const prev = engine.source(id);
      const result = await engine.replaceActor(id, this.preserveGmSecretsOnMerge(prev, takeAll(prev, data)));
      if (!result.ok) throw new Error(result.error ?? 'Версия с телефона не легла');
      await this.syncAndSaveCompanions(id);
      this.store.saveActor(engine.source(id));
      this.problems();
      this.log.add('info', `«${this.actorName(id)}»: взята версия с телефона`);
    });
  }

  /** Связать копию кампании с героем телефона (откуда копия — без журнала). */
  async setPhoneOrigin(id: string, origin: Omit<PhoneOrigin, 'hash' | 'at'>): Promise<void> {
    const engine = await this.ready();
    if (!engine.has(id)) return;
    await engine.setLodgeFlag(id, 'phoneOrigin', { ...origin, hash: '', at: Date.now() });
    this.store.saveActor(engine.source(id));
  }

  /** Свободный архетип в кампании: у героя на телефоне — так же, пока он в кампании. */
  freeArchetypeOn(): boolean {
    return this.engine?.getSetting('freeArchetypeVariant') === true;
  }

  /** Из библиотеки в кампанию; count — сколько одинаковых сразу (до 10): «Волк 1», «Волк 2»… */
  addFromLibrary(uuid: string, count = 1): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      const ids = await engine.createCopies(uuid, Math.max(1, Math.min(10, Math.trunc(Number(count) || 1))));
      for (const id of ids) this.store.saveActor(engine.source(id));
      this.log.add('info', `Добавлены из библиотеки: ${ids.map((id) => engine.summary(id).name).join(', ')}`);
      return { id: ids[0] };
    });
  }

  /** Добавляет персонажа из файла, выгруженного из Foundry («Export Data»). */
  async importFile(file?: string): Promise<ActionResult> {
    let path = file;
    if (!path) {
      const window = this.window();
      const options = { title: 'Файл персонажа: из Ложи, Путеискателя или Foundry', filters: [{ name: 'Файлы JSON', extensions: ['json'] }], properties: ['openFile' as const] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      path = picked.filePaths[0];
    }
    const chosen = path;
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      let data: Json;
      try {
        data = JSON.parse(readFileSync(chosen, 'utf8').replace(/^﻿/, '')) as Json;
      } catch {
        throw new Error('Файл не читается: это не JSON');
      }
      if ('build' in data && 'success' in data) {
        // Pathbuilder (часть 6.3): персонаж собирается конструктором по файлу, что не перенеслось — в отчёте.
        const { actorId, companionIds, report } = await engine.importPathbuilder(data);
        this.store.saveActor(engine.source(actorId));
        for (const compId of companionIds) this.store.saveActor(engine.source(compId));
        this.problems();
        this.log.add('info', `Импортирован из Pathbuilder: ${engine.summary(actorId).name}${companionIds.length ? `, спутников: ${companionIds.length}` : ''}${report.length ? ` (в отчёте импорта ${report.length})` : ''}`);
        return { id: actorId, report };
      }
      if (typeof data['type'] !== 'string' || typeof data['system'] !== 'object' || !Array.isArray(data['items'])) {
        throw new Error('В файле нет персонажа: нужен файл, сохранённый из Ложи или Путеискателя, либо выгрузка «Export Data» из Foundry.');
      }
      const id = await engine.create(data, { keepId: true });
      await this.ensureAndSaveCompanions(id);
      this.store.saveActor(engine.source(id));
      this.log.add('info', `Импортирован из файла: ${engine.summary(id).name}`);
      return { id };
    });
  }

  /** Сохраняет актёра в файл : тот же вид, что читает «Из файла…» в Ложе и в Путеискателе. */
  async exportFile(id: string, file?: string): Promise<ActionResult> {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const name = this.engine.summary(id).name;
    let path = file;
    if (!path) {
      const window = this.window();
      const safe = name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'personazh';
      const options = { title: 'Сохранить персонажа в файл', defaultPath: join(app.getPath('documents'), `${safe}.json`), filters: [{ name: 'Файлы JSON', extensions: ['json'] }] };
      const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
      path = picked.filePath;
    }
    try {
      writeFileSync(path, JSON.stringify(this.engine.source(id), null, 2), 'utf8');
      this.log.add('info', `Сохранён в файл: ${name} → ${path}`);
      return { ok: true };
    } catch (error) {
      this.log.add('error', `Файл не сохранён: ${(error as Error).message}`);
      return { ok: false, error: `Файл не сохранился: ${(error as Error).message}` };
    }
  }

  private loadPdfFonts(): PdfFontsData {
    if (this.pdfFonts) return this.pdfFonts;
    const dir = pdfFontsDir();
    this.pdfFonts = {
      loraBold: readFileSync(join(dir, PDF_FONT_FILES.loraBold)),
      sansRegular: readFileSync(join(dir, PDF_FONT_FILES.sansRegular)),
      sansBold: readFileSync(join(dir, PDF_FONT_FILES.sansBold)),
      sansItalic: readFileSync(join(dir, PDF_FONT_FILES.sansItalic)),
      sansBoldItalic: readFileSync(join(dir, PDF_FONT_FILES.sansBoldItalic)),
      serifBoldItalic: readFileSync(join(dir, PDF_FONT_FILES.serifBoldItalic)),
    };
    return this.pdfFonts;
  }

  /** Экспортирует чистый лист персонажа игрока в интерактивный PDF  и сразу открывает его. */
  async exportPdf(id: string, options: PdfExportRequest): Promise<PdfExportResult> {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого персонажа в кампании уже нет' };
    const summary = this.engine.summary(id);
    if (summary.type !== 'character' || summary.masterId) {
      return { ok: false, error: 'Экспорт в PDF доступен только для персонажей игроков' };
    }
    try {
      const snapshot = await this.engine.pdfSnapshot(id);
      if (!snapshot) return { ok: false, error: 'Не удалось собрать данные персонажа для PDF' };
      const fonts = this.loadPdfFonts();
      const built = await generateCharacterPdf(
        snapshot,
        {
          style: options.style === 'novichki' ? 'novichki' : 'smeshariki',
          cardSplit: options.cardSplit !== false,
          includeReference: options.includeReference !== false,
        },
        fonts,
      );
      const win = this.window();
      const saveOpts = {
        title: 'Сохранить лист персонажа в PDF',
        defaultPath: join(app.getPath('documents'), built.fileName),
        filters: [{ name: 'Документы PDF', extensions: ['pdf'] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
      writeFileSync(picked.filePath, built.bytes);
      this.log.add('info', `Экспорт PDF: ${summary.name} (${built.pageCount} стр.) → ${picked.filePath}`);
      // Открываем готовый PDF сразу после сохранения, чтобы лист можно было сразу просмотреть или напечатать
      void shell.openPath(picked.filePath);
      return {
        ok: true,
        file: picked.filePath,
        pageCount: built.pageCount,
        droppedTrackers: built.droppedTrackers,
      };
    } catch (error) {
      const msg = (error as Error).message;
      this.log.add('error', `Экспорт PDF не удался: ${msg}`);
      return { ok: false, error: `Не удалось создать PDF: ${msg}` };
    }
  }

  // --- Конструктор персонажа ---

  builderCreate(name: string): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      const id = await engine.createCharacter(name);
      this.store.saveActor(engine.source(id));
      this.log.add('info', `Создан персонаж: ${engine.summary(id).name}`);
      return { id };
    });
  }

  builderView(id: string): BuildView | null {
    if (!this.engine?.has(id)) return null;
    try {
      return this.engine.build(id);
    } catch (error) {
      this.log.add('warn', `Конструктор: ${(error as Error).message}`);
      return null;
    }
  }

  builderOptions(id: string, request: BuildOptionsRequest): BuildOption[] {
    if (!this.engine?.has(id)) return [];
    try {
      return this.engine.buildOptions(id, request);
    } catch (error) {
      this.log.add('warn', `Конструктор, список вариантов: ${(error as Error).message}`);
      return [];
    }
  }

  async builderCommand(id: string, command: BuildCommand): Promise<CommandResult> {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого персонажа в кампании уже нет' };
    const result = await this.engine.buildCommand(id, command);
    if (!result.ok) this.log.add('warn', `Конструктор: «${command.type}» не выполнено — ${result.error}`);
    else {
      if (command.type === 'removeCompanion') this.store.deleteActor(command.companionId);
      else if (this.engine.has(id)) {
        for (const comp of this.engine.companionsOf(id)) this.store.saveActor(this.engine.source(comp.id));
      }
    }
    // Шаги конструктора в журнал не пишутся : журнал — для боя и бросков; в конструкторе есть «×».
    this.problems();
    return { ok: result.ok, error: result.error };
  }

  /**
   * Прикрепляет к актёру свою картинку: файл копируется в папку кампании (assets), в актёре остаётся короткий путь.
   * clear — убрать картинку и вернуть значок.
   */
  async setPortrait(id: string, clear = false, file?: string): Promise<ActionResult> {
    let path = file;
    if (!clear && !path) {
      const window = this.window();
      const options = { title: 'Картинка для портрета', filters: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }], properties: ['openFile' as const] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      path = picked.filePaths[0];
    }
    const chosen = path;
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      if (!engine.has(id)) throw new Error('Этого актёра в кампании уже нет');
      let img = '';
      if (!clear && chosen) {
        const extension = extname(chosen).toLowerCase();
        if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(extension)) throw new Error('Это не картинка: подходят PNG, JPG, WEBP, GIF');
        const dir = this.store.assetsDir()!;
        mkdirSync(dir, { recursive: true });
        // Имя файла — латиницей и новое при каждой замене: окно не покажет старую картинку из памяти.
        const name = `portrait_${id}_${Date.now().toString(36)}${extension}`;
        copyFileSync(chosen, join(dir, name));
        img = `${CAMPAIGN_ASSET_PREFIX}${name}`;
      }
      const result = await this.command(id, { type: 'image', img });
      if (!result.ok) throw new Error(result.error ?? 'Картинка не прикрепилась');
      this.log.add('info', clear ? `Портрет убран: ${engine.summary(id).name}` : `Портрет прикреплён: ${engine.summary(id).name}`);
    });
  }

  /**
   * Копия персонажа: отдельный актёр «Имя (копия)» — чтобы случайно
   * не удалить и не перезаписать правильную версию. Копия ни к какому телефону не привязана.
   */
  duplicateActor(id: string): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      if (!engine.has(id)) throw new Error('Этого актёра в кампании уже нет');
      const source = engine.source(id);
      delete source['_id'];
      const name = `${String(source['name'] ?? 'Персонаж')} (копия)`;
      source['name'] = name;
      source['prototypeToken'] = { ...((source['prototypeToken'] as Json | undefined) ?? {}), name };
      const flags = (source['flags'] ?? {}) as Json;
      const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
      delete lodge['phoneOrigin'];
      source['flags'] = { ...flags, lodge };
      const copy = await engine.create(source);
      this.store.saveActor(engine.source(copy));
      this.log.add('info', `Копия: ${name}`);
      return { id: copy };
    });
  }

  // --- Свои персонажи с телефонов (часть 6.3) ---

  /** Копия в кампании, сделанная из этого персонажа этого телефона; null — такой нет. */
  findPhoneCopy(deviceId: string, ownId: string): string | null {
    if (!this.engine) return null;
    for (const actor of this.engine.list()) {
      const origin = originOf(this.engine.lodgeFlag(actor.id, 'phoneOrigin'));
      if (origin && origin.deviceId === deviceId && origin.ownId === ownId) return actor.id;
    }
    return null;
  }

  /** Откуда копия: телефон и номер персонажа на нём. */
  phoneOrigin(actorId: string): PhoneOrigin | null {
    return this.engine?.has(actorId) ? originOf(this.engine.lodgeFlag(actorId, 'phoneOrigin')) : null;
  }

  /** Первая копия своего персонажа телефона в кампании. */
  async createPhoneCopy(data: Json, origin: Omit<PhoneOrigin, 'hash' | 'at'>): Promise<string> {
    this.requireCampaign();
    const engine = await this.ready();
    const copy = withOrigin(data, { ...origin, hash: characterHash(data), at: Date.now() });
    // Тёзка уже есть в кампании — у копии метка телефона после имени.
    const name = phoneTaggedName(String(data['name'] ?? 'Персонаж'), origin.deviceName, engine.list().map((actor) => actor.name));
    if (name !== String(data['name'] ?? '')) {
      copy['name'] = name;
      const token = copy['prototypeToken'];
      if (token && typeof token === 'object') (token as Json)['name'] = name;
    }
    const id = await engine.create(copy);
    await this.ensureAndSaveCompanions(id);
    this.store.saveActor(engine.source(id));
    this.log.add('info', `С телефона «${origin.deviceName}» — новый персонаж «${engine.summary(id).name}»`);
    return id;
  }

  /** Совпадает ли присланное с тем, что Ведущий принял в последний раз. */
  samePhoneVersion(actorId: string, data: Json): boolean {
    const origin = this.phoneOrigin(actorId);
    return Boolean(origin && origin.hash === characterHash(data));
  }

  /** Что изменилось бы в копии, если принять присланное: строки для оповещения Ведущему. */
  phoneChanges(actorId: string, data: Json): string[] {
    if (!this.engine?.has(actorId)) return [];
    return characterChanges(this.engine.source(actorId), data);
  }

  /**
   * Принять изменённого персонажа с телефона. keep — оставить накопленное за игрой (здоровье, состояния,
   * героизм, опыт, инвентарь); all — взять всё с телефона.
   */
  async acceptFromPhone(actorId: string, data: Json, mode: 'keep' | 'all'): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      if (!engine.has(actorId)) throw new Error('Копии этого персонажа в кампании уже нет');
      const copy = engine.source(actorId);
      const origin = this.phoneOrigin(actorId);
      const next = mode === 'keep' ? mergeKeepingState(copy, data) : takeAll(copy, data);
      if (origin) ((next['flags'] as Json)['lodge'] as Json)['phoneOrigin'] = { ...origin, hash: characterHash(data), at: Date.now() };
      const result = await engine.replaceActor(actorId, next);
      if (!result.ok) throw new Error(result.error ?? 'Не получилось заменить персонажа');
      await this.ensureAndSaveCompanions(actorId);
      this.store.saveActor(engine.source(actorId));
      // В журнал не пишется : журнал — только бой и броски. Страховка — «Копия и принять».
      this.problems();
      this.log.add('info', `Приняты изменения персонажа «${this.actorName(actorId)}» с телефона`);
    });
  }

  /** Включает или снимает «Разведку» (+1 / +2 к инициативе) сразу на всей группе героев и их спутниках. */
  async togglePartyScout(): Promise<ActionResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const result = await engine.togglePartyScout();
    this.problems();
    this.pushSoon();
    if (!result.ok) return { ok: false, error: result.error };
    const bonus = result.bonus ?? 1;
    const names = result.names ?? [];
    const title = result.active
      ? `Разведка (+${bonus} к инициативе)`
      : 'Разведка снята с группы';
    if (result.undo) {
      this.record({ kind: 'command', actorId: null, actorName: '', title, lines: names.length ? [names.join(', ')] : [] }, result.undo);
    }
    this.log.add('info', `${title}${names.length ? `: ${names.join(', ')}` : ''}`);
    return { ok: true, note: title };
  }

  /**
   * Ночной отдых группы: «+8 ч» и восстановление у всех персонажей
   * группы одной записью журнала.
   */
  async restParty(seconds = 8 * 3600): Promise<ActionResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const party = engine.list().filter((actor) => actor.type === 'character' && actor.alliance !== 'opposition').map((actor) => actor.id);
    const before = engine.worldTime;
    const result = await engine.restForTheNight(party, seconds);
    this.problems();
    this.pushSoon();
    if (!result.ok) return { ok: false, error: result.error };
    for (const id of party) this.store.saveActor(engine.source(id));
    const title = `Ночной отдых: ${durationText(engine.worldTime - before)} → ${clockView(engine.worldTime, this.calendarStart(), this.calendarEra()).text}`;
    const lines = [...(result.lines ?? []), ...(result.expired ?? []).map((line) => `Закончилось: ${line}`)];
    this.record({ kind: 'time', actorId: null, actorName: '', title, lines, ...(result.gmLines?.length ? { gmLines: result.gmLines } : {}) }, result.undo);
    this.log.add('info', `${title}; ${lines.join('; ')}`);
    return { ok: true };
  }

  removeActor(id: string): Promise<ActionResult> {
    return this.guard(async () => {
      const engine = await this.ready();
      const summary = engine.has(id) ? engine.summary(id) : null;
      const name = summary?.name ?? id;
      const companionIds = engine.has(id) ? engine.companionsOf(id).map((c) => c.id) : [];
      if (engine.has(id)) await engine.remove(id);
      for (const cid of companionIds) {
        if (engine.has(cid)) await engine.remove(cid);
        this.store.deleteActor(cid);
      }
      if (summary?.masterId && engine.has(summary.masterId)) {
        this.store.saveActor(engine.source(summary.masterId));
      }
      this.store.deleteActor(id);
      this.log.add('info', `Удалён из кампании: ${name}`);
    });
  }

  /** Карточка предмета из листа. rank — у заклинания: открыть его сразу усиленным до этого ранга . */
  itemCard(actorId: string, itemId: string, rank: number | null = null, options: { maskUnidentified?: boolean } = {}): CardResult | null {
    if (!this.engine?.has(actorId)) return null;
    const item = this.engine.item(actorId, itemId);
    if (!item) return null;
    const mask = Boolean(options.maskUnidentified);
    const fctx = this.engine.formulaContext(actorId, itemId);
    const actionEffect = this.engine.actionEffectForItem(actorId, itemId);
    // Заклинание — всегда на своём ранге : без ранга — чары на половине уровня и т. п.
    if (item['type'] === 'spell') {
      const heightened = this.engine.spellAtRank(actorId, itemId, rank);
      if (heightened) return this.library.cardForItem(heightened.source, `Actor.${actorId}.Item.${itemId}`, { rank: heightened.rank, baseRank: heightened.baseRank, damage: heightened.damage }, mask, fctx);
    }
    return this.library.cardForItem(item, `Actor.${actorId}.Item.${itemId}`, null, mask, fctx, actionEffect);
  }

  // --- Броски и урон ---

  private cleanTargets(raw?: string[] | null, fallbackSingle?: string | null): string[] {
    if (!this.engine) return [];
    const list = raw?.length ? raw : fallbackSingle ? [fallbackSingle] : [];
    const out: string[] = [];
    for (const id of list) {
      if (typeof id === 'string' && this.engine.has(id) && !out.includes(id)) out.push(id);
    }
    return out;
  }

  private async findSpellSlot(
    actorId: string,
    spellId: string,
    opts: { entryId?: string | null; rank?: number | null; slot?: number | null } = {},
  ): Promise<{ entryId: string; rank: number; slot: number | null; cantrip: boolean } | null> {
    if (!this.engine?.has(actorId)) return null;
    const view = await this.engine.sheet(actorId);
    for (const entry of view.spellcasting.entries) {
      if (opts.entryId && entry.id !== opts.entryId) continue;
      for (const group of entry.groups) {
        if (typeof opts.rank === 'number' && group.rank !== opts.rank) continue;
        for (let idx = 0; idx < group.spells.length; idx++) {
          const sp = group.spells[idx];
          if (!sp || sp.id !== spellId) continue;
          if (typeof opts.slot === 'number' && idx !== opts.slot) continue;
          if (sp.cantrip) return { entryId: entry.id, rank: group.rank, slot: idx, cantrip: true };
          const hasPrepared = entry.category === 'prepared' && !sp.expended;
          const hasGroupUses = (group.uses?.value ?? 0) > 0;
          const hasSpellUses = (sp.uses?.value ?? 0) > 0;
          const hasFocus = entry.category === 'focus' && (view.spellcasting.focus?.value ?? 0) > 0;
          if (hasPrepared || hasGroupUses || hasSpellUses || hasFocus) {
            return { entryId: entry.id, rank: group.rank, slot: idx, cantrip: false };
          }
        }
      }
    }
    return null;
  }

  private applyRequestVariantAndMap(
    request: RollRequest,
    map: 0 | 1 | 2 | undefined,
    variantChoice: { variantId?: string | null; overlayId?: string | null; actions?: 1 | 2 | 3 | null } | undefined,
    targetId: string | null,
  ): RollRequest {
    let next: RollRequest = { ...request, targetId };
    if (map !== undefined) {
      if (next.kind === 'strike') next = { ...next, variant: map };
      else if (next.kind === 'spell-attack') next = { ...next, attackNumber: map + 1 };
      else if (next.kind === 'check' && next.traits?.includes('attack')) next = { ...next, attackNumber: map + 1 };
    }
    if (variantChoice && (next.kind === 'spell-attack' || next.kind === 'spell-damage')) {
      next = {
        ...next,
        ...(variantChoice.variantId !== undefined ? { variantId: variantChoice.variantId } : {}),
        ...(variantChoice.overlayId !== undefined ? { overlayId: variantChoice.overlayId } : {}),
        ...(variantChoice.actions !== undefined ? { actions: variantChoice.actions } : {}),
      };
    }
    return next;
  }

  private async findItemSpellView(
    actorId: string,
    itemCast: import('@lodge/core').ItemCastContext,
  ): Promise<import('@lodge/core').ItemSpellFullView | null> {
    if (!this.engine?.has(actorId)) return null;
    const sheet = await this.engine.sheet(actorId);
    const it = sheet.spellcasting.items.find((x) => x.itemId === itemCast.itemId);
    const fromItem = it?.spells.find((s) => s.uuid === itemCast.spellUuid && s.rank === itemCast.rank)
      ?? it?.spells.find((s) => s.uuid === itemCast.spellUuid && s.cantrip);
    if (fromItem) return fromItem;
    const act = sheet.itemActivations.find(
      (a) => a.itemId === itemCast.itemId && (!itemCast.activationId || a.activationId === itemCast.activationId),
    );
    if (act?.spell && (!itemCast.spellUuid || act.spell.uuid === itemCast.spellUuid)) return act.spell;
    return null;
  }

  private async resolvePreviewVariant(
    actorId: string,
    request: RollRequest,
    targetsCount: number,
  ): Promise<{ overlayId: string | null; actions: 1 | 2 | 3 | null; variantId: string | null }> {
    if (request.kind !== 'spell-attack' && request.kind !== 'spell-damage') {
      return { overlayId: null, actions: null, variantId: null };
    }
    const variants = request.itemCast
      ? ((await this.findItemSpellView(actorId, request.itemCast))?.variants ?? [])
      : ((await this.findSpellView(actorId, request.spellId, request.rank ?? null))?.variants ?? []);
    if (!variants.length) {
      return {
        overlayId: request.overlayId ?? null,
        actions: request.actions ?? null,
        variantId: request.variantId ?? null,
      };
    }
    if (request.overlayId && variants.some((v) => v.vitality)) {
      return { variantId: request.variantId ?? null, overlayId: request.overlayId, actions: request.actions ?? null };
    }
    const explicit =
      (request.variantId ? variants.find((v) => v.id === request.variantId) : null) ??
      (request.actions ? variants.find((v) => v.actions === request.actions && (!request.overlayId || v.overlayId === request.overlayId)) : null) ??
      (request.overlayId ? variants.find((v) => v.overlayId === request.overlayId) : null) ??
      defaultSpellVariant(variants, targetsCount);
    return {
      overlayId: explicit?.overlayId ?? null,
      actions: explicit?.actions ?? null,
      variantId: explicit?.id ?? null,
    };
  }

  private async findSpellView(actorId: string, spellId: string, rank: number | null): Promise<SpellView | null> {
    if (!this.engine?.has(actorId)) return null;
    const sheet = await this.engine.sheet(actorId);
    for (const entry of sheet.spellcasting.entries) {
      for (const group of entry.groups) {
        if (typeof rank === 'number' && group.rank !== rank) continue;
        for (const sp of group.spells) {
          if (sp && sp.id === spellId) return sp;
        }
      }
    }
    for (const entry of sheet.spellcasting.entries) {
      for (const group of entry.groups) {
        for (const sp of group.spells) {
          if (sp && sp.id === spellId) return sp;
        }
      }
    }
    return null;
  }

  async prepareRollPreview(
    id: string,
    request: RollRequest,
    opts: { targetIds?: string[]; ignoreMap?: boolean; entryId?: string | null; slot?: number | null; spendSlot?: boolean; hideVariants?: boolean } = {},
  ): Promise<RollPreview | null> {
    if (!this.engine?.has(id)) return null;
    const targets = this.cleanTargets(opts.targetIds, 'targetId' in request ? request.targetId : null);
    const firstTarget = targets[0] ?? null;
    const initialMap: 0 | 1 | 2 | undefined =
      request.kind === 'strike'
        ? request.variant ?? 0
        : request.kind === 'spell-attack'
          ? (((Math.max(1, request.attackNumber ?? 1) - 1) as 0 | 1 | 2))
          : request.kind === 'check' && request.traits?.includes('attack')
            ? (((Math.max(1, request.attackNumber ?? 1) - 1) as 0 | 1 | 2))
            : undefined;
    const chosenVariant = await this.resolvePreviewVariant(id, request, targets.length);
    const previewReq = this.applyRequestVariantAndMap(request, initialMap, chosenVariant, firstTarget);
    const isSpell = request.kind === 'spell-attack' || request.kind === 'spell-damage';
    const isFollowUpDamage = Boolean(opts.spendSlot === false && request.kind === 'spell-damage');
    const preview = await this.engine.previewRoll(id, previewReq, { ignoreMap: opts.ignoreMap, isFollowUpDamage });
    if (!preview) return null;

    preview.targets = targets.map((tid) => ({ id: tid, name: this.actorName(tid) }));
    const multiFlat = this.engine.detectRollFlatChecks(id, previewReq, targets, { isFollowUpDamage });
    if (multiFlat.length) preview.flatChecks = multiFlat;
    else delete preview.flatChecks;
    // Выбор ШМА (0 / -5 / -10) в диалоге нужен только для атакующих заклинаний (напр. Пылающая стрела);
    // у ударов оружия в листе уже есть отдельные кнопки 1-й / 2-й / 3-й атаки с учётом «быстрого» оружия.
    if (request.kind === 'spell-attack') {
      preview.showMapPicker = true;
      preview.map = initialMap ?? 0;
    }
    if (opts.hideVariants) preview.hideVariants = true;
    if (request.kind === 'spell-attack' || request.kind === 'spell-damage') {
      if (opts.spendSlot === false) {
        preview.canSpendSlot = false;
        preview.spendSlot = false;
      } else if (request.itemCast) {
        const itemSpell = await this.findItemSpellView(id, request.itemCast);
        const isCantrip = Boolean(itemSpell?.cantrip) || request.itemCast.rank <= 0;
        preview.canSpendSlot = !isCantrip && !request.itemCast.alreadySpent;
        preview.spendSlot = preview.canSpendSlot ? (opts.spendSlot !== undefined ? opts.spendSlot : this.shouldAutoSpendItemSpells(id)) : false;
      } else {
        const slotInfo = await this.findSpellSlot(id, request.spellId, {
          entryId: opts.entryId ?? request.entryId ?? null,
          rank: request.rank ?? null,
          slot: opts.slot ?? request.slot ?? null,
        });
        preview.canSpendSlot = Boolean(slotInfo && !slotInfo.cantrip);
        preview.spendSlot = preview.canSpendSlot && (opts.spendSlot ?? (request.kind === 'spell-attack' || Boolean(request.entryId)));
      }
    }
    return preview;
  }

  async roll(
    id: string,
    request: RollRequest,
    options: {
      interactive?: boolean;
      parentId?: number | null;
      targetIds?: string[];
      input?: RollInput | null;
      ignoreMap?: boolean;
      entryId?: string | null;
      slot?: number | null;
      spendSlot?: boolean;
      hideVariants?: boolean;
    } = {},
  ): Promise<
    RollResponse & {
      eventId?: number;
      multiResults?: PhoneRollOutcomeItem[];
      secret?: boolean;
      canHeroReroll?: boolean;
      flatReroll?: FlatCheckRerollContext | null;
    }
  > {
    if (!this.engine?.has(id)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const targets = this.cleanTargets(options.targetIds, 'targetId' in request ? request.targetId : null);
    const isSpell = request.kind === 'spell-attack' || request.kind === 'spell-damage';
    const needsCustomPreview = targets.length > 1 || isSpell;
    const defaultVariant = isSpell ? await this.resolvePreviewVariant(id, request, targets.length) : undefined;
    const hideVariants = Boolean(
      options.hideVariants ?? (options.spendSlot === false && isSpell && Boolean(request.variantId || request.overlayId)),
    );

    let chosenInput: RollInput | null | undefined = options.input;
    const needsVariant = isSpell && !hideVariants && !request.variantId && !request.overlayId && !request.actions && !!defaultVariant?.variantId;
    const interactive = options.interactive ?? ((needsVariant || this.engine.interactiveFor(id)) && !options.input);

    if (!chosenInput && interactive && needsCustomPreview) {
      const preview = await this.prepareRollPreview(id, request, {
        targetIds: targets,
        ignoreMap: options.ignoreMap,
        entryId: options.entryId ?? (isSpell ? request.entryId : null),
        slot: options.slot ?? (isSpell ? request.slot : null),
        spendSlot: options.spendSlot,
        hideVariants,
      });
      if (preview && (targets.length > 1 || (!hideVariants && (preview.variants?.length ?? 0) > 1) || preview.canSpendSlot || (preview.maxTargets ?? 0) > 1)) {
        chosenInput = await this.askRoll(preview, {
          actorId: id,
          request,
          ...(targets.length ? { targetIds: targets } : {}),
          ...(isSpell ? { entryId: options.entryId ?? request.entryId ?? null, slot: options.slot ?? request.slot ?? null } : {}),
          ...(options.spendSlot !== undefined ? { spendSlot: options.spendSlot } : {}),
        });
        if (chosenInput === null) return { ok: false, cancelled: true };
      }
    }

    const mapChoice: 0 | 1 | 2 | undefined = chosenInput?.map;
    const variantChoice =
      !hideVariants && chosenInput && (chosenInput.variantId !== undefined || chosenInput.overlayId !== undefined || chosenInput.actions !== undefined)
        ? { variantId: chosenInput.variantId, overlayId: chosenInput.overlayId, actions: chosenInput.actions }
        : defaultVariant;

    let spellView: SpellView | null = null;
    let itemSpellView: import('@lodge/core').ItemSpellFullView | null = null;
    let matchedSpellVariant: SpellVariantView | null = null;
    if (isSpell) {
      if (request.itemCast) {
        itemSpellView = await this.findItemSpellView(id, request.itemCast);
      } else {
        spellView = await this.findSpellView(id, request.spellId, request.rank ?? null);
      }
      const variants = itemSpellView?.variants ?? spellView?.variants ?? [];
      matchedSpellVariant =
        (variantChoice?.variantId ? variants.find((v) => v.id === variantChoice.variantId) : null) ??
        (variantChoice?.actions
          ? variants.find((v) => v.actions === variantChoice.actions && (!variantChoice.overlayId || v.overlayId === variantChoice.overlayId))
          : null) ??
        (variantChoice?.overlayId ? variants.find((v) => v.overlayId === variantChoice.overlayId) : null) ??
        null;
      const effectiveMaxTargets = matchedSpellVariant ? matchedSpellVariant.maxTargets : itemSpellView?.maxTargets ?? spellView?.maxTargets ?? null;
      const effectiveSlug = itemSpellView?.slug ?? spellView?.slug ?? null;
      const isForceBarrageDamage = request.kind === 'spell-damage' && effectiveSlug === 'force-barrage';
      if (
        !isForceBarrageDamage &&
        effectiveMaxTargets &&
        targets.length > effectiveMaxTargets
      ) {
        return {
          ok: false,
          error: `Выбрано ${targets.length} целей, а этот вариант рассчитан максимум на ${effectiveMaxTargets}`,
        };
      }
    }

    const effectiveMaxTargets = matchedSpellVariant ? matchedSpellVariant.maxTargets : itemSpellView?.maxTargets ?? spellView?.maxTargets ?? null;
    const noTargetRayCount =
      request.kind === 'spell-attack' &&
      targets.length === 0 &&
      effectiveMaxTargets &&
      effectiveMaxTargets > 1
        ? Math.max(
            1,
            Math.min(
              effectiveMaxTargets,
              Math.trunc(Number(chosenInput?.rayCount ?? matchedSpellVariant?.actions ?? effectiveMaxTargets) || 1),
            ),
          )
        : 0;

    // Распределение стрел «Шквала силы» при 2+ выбранных целях: стрелы в одну цель складываются в один бросок.
    let forceBarragePlan: { targetId: string; shards: number }[] | null = null;
    if (request.kind === 'spell-damage' && (itemSpellView?.slug ?? spellView?.slug) === 'force-barrage' && targets.length >= 2) {
      const castRank = Math.max(1, Number(request.rank ?? itemSpellView?.rank ?? spellView?.rank ?? 1) || 1);
      const fbActions =
        variantChoice?.actions === 1 || variantChoice?.actions === 2 || variantChoice?.actions === 3
          ? variantChoice.actions
          : request.actions === 1 || request.actions === 2 || request.actions === 3
            ? request.actions
            : 1;
      const totalShards = forceBarrageTotalShards(castRank, fbActions);
      const alloc = chosenInput?.shardAllocation ?? defaultShardAllocation(targets, totalShards);
      let sum = 0;
      const entries: { targetId: string; shards: number }[] = [];
      for (const tid of targets) {
        const cnt = Math.max(0, Math.trunc(Number(alloc[tid] ?? 0) || 0));
        sum += cnt;
        if (cnt > 0) entries.push({ targetId: tid, shards: cnt });
      }
      if (sum !== totalShards || !entries.length) {
        return {
          ok: false,
          error: `Нужно распределить ровно ${totalShards} стрел по целям (сейчас ${sum})`,
        };
      }
      forceBarragePlan = entries;
    }

    const effectiveTargets: (string | null)[] = forceBarragePlan
      ? forceBarragePlan.map((e) => e.targetId)
      : targets.length > 0
        ? targets
        : noTargetRayCount > 1
          ? Array.from({ length: noTargetRayCount }, () => null)
          : [null];
    if (!forceBarragePlan && effectiveTargets.length === 1 && chosenInput === undefined) {
      const singleReq = this.applyRequestVariantAndMap(request, mapChoice, variantChoice, effectiveTargets[0]!);
      const isFollowUpDamage = Boolean(options.spendSlot === false && request.kind === 'spell-damage');
      const response = await this.engine.roll(id, singleReq, {
        interactive,
        ignoreMap: options.ignoreMap,
        isFollowUpDamage,
      });
      let slotUndo: UndoRecord | null = null;
      if (response.ok && response.result) {
        const spendSlotFlag =
          options.spendSlot ?? (request.kind === 'spell-attack' || (isSpell && Boolean(request.itemCast)));
        if (spendSlotFlag && isSpell) {
          if (request.itemCast) {
            const consumed = await this.engine.consumeItemCast(id, request.itemCast);
            if (!consumed.ok) {
              return { ok: false, error: consumed.error ?? 'Не удалось потратить заряд предмета' };
            }
            if (consumed.undo) slotUndo = consumed.undo;
          } else {
            const slotInfo = await this.findSpellSlot(id, request.spellId, {
              entryId: options.entryId ?? request.entryId ?? null,
              rank: request.rank ?? null,
              slot: options.slot ?? request.slot ?? null,
            });
            if (slotInfo && !slotInfo.cantrip) {
              const castRes = await this.engine.command(
                id,
                { type: 'castSpell', entryId: slotInfo.entryId, spellId: request.spellId, rank: slotInfo.rank, slot: slotInfo.slot },
                { interactive: false },
              );
              if (castRes.undo) slotUndo = castRes.undo;
            }
          }
        }
      }
      let eventId: number | undefined;
      let flatReroll: FlatCheckRerollContext | null = null;
      if (response.ok && response.result) {
        const result = response.result;
        const secret = result.kind === 'check' && Boolean(result.secret);
        const inlineDamage = request.kind === 'inline-damage';
        if (response.flatCheckFailed) {
          flatReroll = {
            failed: {
              id: response.flatCheckFailed.id,
              kind: response.flatCheckFailed.kind,
              dc: response.flatCheckFailed.dc,
              reason: response.flatCheckFailed.reason,
              targetId: response.flatCheckFailed.targetId ?? effectiveTargets[0] ?? null,
              targetName: response.flatCheckFailed.targetName ?? (effectiveTargets[0] ? this.actorName(effectiveTargets[0]) : null),
            },
            remaining: response.flatCheckRemaining ?? [],
            actionKind: 'roll',
            request: singleReq,
            targetId: effectiveTargets[0] ?? null,
            targetIds: effectiveTargets[0] ? [effectiveTargets[0]] : [],
            entryId: options.entryId ?? (isSpell ? request.entryId ?? null : null),
            slot: options.slot ?? (isSpell ? request.slot ?? null : null),
          };
        }
        this.log.add('info', `Бросок: ${result.actorName} — ${result.title}: ${result.total}${result.kind === 'check' && result.outcomeLabel ? ` (${result.outcomeLabel})` : ''}`);
        const rollEvent = this.record(
          {
            kind: 'roll',
            actorId: id,
            actorName: result.actorName,
            title: result.title,
            roll: result,
            ...(secret ? { secret: true } : {}),
            ...(inlineDamage ? { inlineDamage: true } : {}),
            ...(flatReroll ? { flatReroll } : {}),
            parentId: options.parentId ?? null,
          },
          mergeUndos(slotUndo, response.undo),
        );
        eventId = rollEvent?.id;
        if (await this.applyCritSpecIfNeeded(id, result, eventId ?? null)) {
          if (rollEvent) this.updateEvent(rollEvent);
        }
        if (result.kind === 'check') {
          this.emitReactionReminders(
            this.engine.detectCheckReactions(id, result, {
              targetId: effectiveTargets[0] ?? null,
              statistic: request.kind === 'check' ? request.statistic : null,
            }),
          );
        }
      } else if (!response.cancelled && response.error) {
        this.log.add('warn', `Бросок не состоялся: ${response.error}`);
      }
      this.problems();
      const { undo: _undo, ...rest } = response;
      const secret = Boolean(rest.result?.kind === 'check' && rest.result.secret);
      const canHeroReroll = this.canActorHeroReroll(id, rest.result);
      return { ...rest, eventId, secret, canHeroReroll, ...(flatReroll ? { flatReroll } : {}) };
    }

    const isFollowUpDamage = Boolean(options.spendSlot === false && request.kind === 'spell-damage');
    const detectedFlatChecks = chosenInput?.skipFlatChecks
      ? []
      : this.engine.detectRollFlatChecks(
          id,
          this.applyRequestVariantAndMap(request, mapChoice, variantChoice, effectiveTargets[0] ?? null),
          targets,
          { isFollowUpDamage },
        );
    const casterFlatPrompts = detectedFlatChecks.filter((p) => p.kind === 'stupefied' || p.kind === 'grabbed');
    const targetingFlatPrompts = detectedFlatChecks.filter((p) => p.kind === 'targeting');
    const casterFlatEval = casterFlatPrompts.length
      ? evaluateFlatChecks(casterFlatPrompts, chosenInput?.flatChecks)
      : { outcomes: [] as FlatCheckOutcome[], casterFailed: null as FlatCheckOutcome | null, failedTargets: new Map<string, FlatCheckOutcome>(), remainingAfterCasterFail: [] as FlatCheckPrompt[] };

    const spendSpellSlotNow = async (): Promise<{ undo: UndoRecord | null; error?: string }> => {
      const spendSlot = chosenInput?.spendSlot ?? options.spendSlot ?? (request.kind === 'spell-attack' || (isSpell && Boolean(request.itemCast)));
      if (!spendSlot || !isSpell) return { undo: null };
      if (request.itemCast) {
        if (request.itemCast.alreadySpent) return { undo: null };
        const ic = chosenInput?.staffPayMode
          ? { ...request.itemCast, staffPayMode: chosenInput.staffPayMode, spontaneousEntryId: chosenInput.spontaneousEntryId ?? request.itemCast.spontaneousEntryId ?? null }
          : request.itemCast;
        const consumed = await this.engine!.consumeItemCast(id, ic);
        if (!consumed.ok) return { undo: null, error: consumed.error ?? 'Не удалось потратить заряд предмета' };
        return { undo: consumed.undo ?? null };
      }
      const slotInfo = await this.findSpellSlot(id, request.spellId, {
        entryId: options.entryId ?? request.entryId ?? null,
        rank: request.rank ?? null,
        slot: options.slot ?? request.slot ?? null,
      });
      if (!slotInfo || slotInfo.cantrip) return { undo: null };
      const castRes = await this.engine!.command(
        id,
        { type: 'castSpell', entryId: slotInfo.entryId, spellId: request.spellId, rank: slotInfo.rank, slot: slotInfo.slot },
        { interactive: false },
      );
      return { undo: castRes.undo ?? null };
    };

    if (casterFlatEval.casterFailed) {
      const spent = await spendSpellSlotNow();
      if (spent.error) return { ok: false, error: spent.error };
      const slotUndo = spent.undo;
      const failed = casterFlatEval.casterFailed;
      const actTitle = itemSpellView?.name ?? spellView?.name ?? (request.kind === 'check' ? (request.title ?? 'Проверка') : 'Атака');
      const failedResult = makeFlatCheckFailedResult(
        { id, name: this.actorName(id) },
        actTitle,
        failed,
        casterFlatEval.outcomes,
        isSpell,
        targets.length === 1 ? { id: targets[0]!, name: this.actorName(targets[0]!) } : null,
      );
      const enabledTargeting = targetingFlatPrompts.filter((p) => chosenInput?.flatChecks?.[p.id]?.enabled !== false);
      const flatReroll: FlatCheckRerollContext = {
        failed: { id: failed.id, kind: failed.kind, dc: failed.dc, reason: failed.reason, targetId: null, targetName: null },
        remaining: [...casterFlatEval.remainingAfterCasterFail, ...enabledTargeting],
        actionKind: 'roll',
        request,
        targetId: targets[0] ?? null,
        targetIds: targets,
        input: chosenInput ? { ...chosenInput, spendSlot: false } : { spendSlot: false },
        entryId: options.entryId ?? (isSpell ? request.entryId ?? null : null),
        slot: options.slot ?? (isSpell ? request.slot ?? null : null),
      };
      const event = this.record(
        {
          kind: 'roll',
          actorId: id,
          actorName: failedResult.actorName,
          title: failedResult.title,
          roll: failedResult,
          flatReroll,
          parentId: options.parentId ?? null,
        },
        slotUndo,
      );
      this.log.add('info', `Чистая проверка провалена: ${failedResult.actorName} — ${failedResult.outcomeLabel}`);
      this.problems();
      const canHeroReroll = this.canActorHeroReroll(id, failedResult);
      return { ok: true, result: failedResult, eventId: event?.id, canHeroReroll, flatReroll };
    }

    if (request.kind === 'strike' && effectiveTargets.length > 1) {
      const ammoMode = this.engine.options.ammoReloadModeForActor?.(id) ?? { enabled: false, strict: false };
      if (ammoMode.enabled && ammoMode.strict) {
        const sh = await this.engine.sheet(id);
        const strikeView = sh.strikes.find((s) => s.slug === request.strike || (request.itemId && s.itemId === request.itemId));
        const ac = strikeView?.ammoControl;
        if (ac) {
          if (ac.unloaded) {
            return { ok: false, error: `${strikeView?.label ?? 'Оружие'}: ${ac.repeating ? 'магазин пуст — перезаряди' : 'оружие разряжено'}` };
          }
          if (!ac.repeating && !(ac.capacity && ac.capacity > 1) && (ac.reload ?? 0) > 0 && effectiveTargets.length > 1) {
            return {
              ok: false,
              error: `${strikeView?.label ?? 'Оружие'}: однозарядное (перезарядка ${ac.reload}) — нельзя выстрелить сразу по ${effectiveTargets.length} целям`,
            };
          }
          const loaded = ac.capacity && ac.capacity > 1 ? (ac.loaded ?? 0) : null;
          if (loaded !== null && loaded < effectiveTargets.length) {
            return { ok: false, error: `${strikeView?.label ?? 'Оружие'}: загружено ${loaded} из ${effectiveTargets.length} выстрелов` };
          }
          const selectedOpt = ac.options.find((o) => o.id === ac.selectedAmmoId) ?? ac.options[0] ?? null;
          const avail = ac.repeating
            ? (selectedOpt?.uses?.value ?? 0)
            : ac.options.reduce((sum, o) => sum + Math.max(0, Number(o.quantity) || 0), 0);
          if (avail < effectiveTargets.length) {
            return { ok: false, error: `${strikeView?.label ?? 'Оружие'}: недостаточно боеприпасов (${avail} из ${effectiveTargets.length})` };
          }
        }
      }
    }

    const multiResults: PhoneRollOutcomeItem[] = [];
    const targetUndos: (UndoRecord | null | undefined)[] = [];
    for (let index = 0; index < effectiveTargets.length; index++) {
      const targetId = effectiveTargets[index] ?? null;
      const shardCount = forceBarragePlan?.[index]?.shards ?? null;
      const targetKey = targetId ?? (noTargetRayCount > 1 ? `ray:${index}` : 'none');
      let targetReq = this.applyRequestVariantAndMap(request, mapChoice, variantChoice, targetId);
      if (shardCount !== null && targetReq.kind === 'spell-damage') {
        targetReq = { ...targetReq, shards: shardCount };
      }
      const baseTargetName = targetId ? this.actorName(targetId) : noTargetRayCount > 1 ? `Луч ${index + 1}` : null;
      const targetFlatPrompt = targetId
        ? targetingFlatPrompts.find((p) => p.targetId === targetId) ?? (effectiveTargets.length === 1 ? targetingFlatPrompts[0] : undefined)
        : targetingFlatPrompts.find((p) => !p.targetId);
      let targetFlatOutcomes: FlatCheckOutcome[] = [];
      if (targetFlatPrompt) {
        const tEval = evaluateFlatChecks([targetFlatPrompt], chosenInput?.flatChecks);
        targetFlatOutcomes = tEval.outcomes;
        const tFailed = [...tEval.failedTargets.values()][0] ?? null;
        if (tFailed) {
          const actTitle = spellView?.name ?? (request.kind === 'strike' ? 'Удар' : request.kind === 'check' ? (request.title ?? 'Проверка') : 'Атака');
          const failedRes = makeFlatCheckFailedResult(
            { id, name: this.actorName(id) },
            actTitle,
            tFailed,
            [...casterFlatEval.outcomes, ...targetFlatOutcomes],
            isSpell,
            targetId ? { id: targetId, name: this.actorName(targetId) } : null,
          );
          const itemFlatReroll: FlatCheckRerollContext = {
            failed: { ...targetFlatPrompt },
            remaining: [],
            actionKind: 'roll',
            request: targetReq,
            targetId,
            targetIds: targetId ? [targetId] : [],
            input: chosenInput ? { ...chosenInput, spendSlot: false, skipFlatChecks: true } : { spendSlot: false, skipFlatChecks: true },
          };
          multiResults.push({
            targetId,
            targetName: shardCount !== null && baseTargetName ? `${baseTargetName} (${shardCount} сн.)` : baseTargetName,
            result: failedRes,
            ...(this.canActorHeroReroll(id, failedRes) ? { canHeroReroll: true } : {}),
            flatReroll: itemFlatReroll,
          });
          continue;
        }
      }
      const diceForTarget = chosenInput?.perTargetDice?.[targetKey] ?? (index === 0 ? chosenInput?.dice : undefined);
      const targetInput: RollInput = {
        ...(chosenInput ?? {}),
        ...(diceForTarget ? { dice: diceForTarget } : { dice: undefined }),
        skipFlatChecks: true,
      };
      const response = await this.engine.roll(id, targetReq, {
        input: targetInput,
        interactive: false,
        ignoreMap: options.ignoreMap,
        skipFlatChecks: true,
        isFollowUpDamage,
      });
      if (response.cancelled) return { ok: false, cancelled: true };
      if (!response.ok || !response.result) {
        if (multiResults.length === 0) {
          this.log.add('warn', `Бросок не состоялся: ${response.error}`);
          return { ok: false, error: response.error };
        }
        continue;
      }
      const combinedFlat = [...casterFlatEval.outcomes, ...targetFlatOutcomes];
      if (combinedFlat.length) response.result.flatChecks = combinedFlat;
      if (response.undo) targetUndos.push(response.undo);
      multiResults.push({
        targetId,
        targetName: shardCount !== null && baseTargetName ? `${baseTargetName} (${shardCount} сн.)` : baseTargetName,
        result: response.result,
        ...(this.canActorHeroReroll(id, response.result) ? { canHeroReroll: true } : {}),
      });
    }

    if (!multiResults.length) return { ok: false, error: 'Бросок не состоялся' };

    const spent = await spendSpellSlotNow();
    if (spent.error) return { ok: false, error: spent.error };
    const slotUndo = spent.undo;
    const combinedUndo = mergeUndos(slotUndo, ...targetUndos);

    const primary = multiResults[0]!.result;
    const primaryFlatReroll = multiResults.length === 1 ? (multiResults[0]!.flatReroll ?? null) : null;
    const secret = primary.kind === 'check' && Boolean(primary.secret);
    const inlineDamage = request.kind === 'inline-damage';
    const lines =
      multiResults.length > 1
        ? multiResults.map((item, idx) => {
            const name = item.targetName ?? (noTargetRayCount > 1 ? `Луч ${idx + 1}` : 'Без цели');
            if (item.result.kind === 'check') {
              return `${name}: ${item.result.total}${item.result.outcomeLabel ? ` (${item.result.outcomeLabel})` : ''}`;
            }
            return `${name}: ${item.result.total}`;
          })
        : [];
    const title =
      multiResults.length > 1
        ? `${primary.title} (${noTargetRayCount > 1 ? `${multiResults.length} луч.` : `${multiResults.length} ц.`})`
        : primary.title;
    const event = this.record(
      {
        kind: 'roll',
        actorId: id,
        actorName: primary.actorName,
        title,
        roll: primary,
        ...(multiResults.length > 1 ? { multiResults } : {}),
        ...(lines.length ? { lines } : {}),
        ...(secret ? { secret: true } : {}),
        ...(inlineDamage ? { inlineDamage: true } : {}),
        ...(primaryFlatReroll ? { flatReroll: primaryFlatReroll } : {}),
        parentId: options.parentId ?? null,
      },
      combinedUndo,
    );
    let anyCritSpecApplied = false;
    for (const item of multiResults) {
      if (await this.applyCritSpecIfNeeded(id, item.result, event?.id ?? null)) {
        anyCritSpecApplied = true;
      }
      if (item.result.kind === 'check') {
        this.emitReactionReminders(
          this.engine.detectCheckReactions(id, item.result, {
            targetId: item.targetId,
            statistic: request.kind === 'check' ? request.statistic : null,
          }),
        );
      }
    }
    if (anyCritSpecApplied && event) this.updateEvent(event);
    this.log.add('info', `Бросок: ${primary.actorName} — ${title}: ${primary.total}`);
    this.problems();
    const canHeroReroll = multiResults.some((item) => item.canHeroReroll);
    return {
      ok: true,
      result: primary,
      ...(multiResults.length > 1 ? { multiResults } : {}),
      eventId: event?.id,
      secret,
      canHeroReroll,
      ...(primaryFlatReroll ? { flatReroll: primaryFlatReroll } : {}),
    };
  }

  private async applyCritSpecIfNeeded(actorId: string, result: RollResult, parentEventId: number | null): Promise<boolean> {
    if (!this.engine || result.kind !== 'check') return false;
    if (result.outcome !== 'criticalSuccess') return false;
    const cs = result.critSpec;
    if (!cs || !cs.automated || !result.target?.id) return false;
    const applied = await this.engine.applyCriticalSpecialization(actorId, result.target.id, cs);
    if (!applied.ok || !applied.execution) return false;
    const exec = applied.execution;
    cs.execution = exec;
    this.log.add('info', `Критспека (${cs.groupLabel}): ${exec.targetName} — ${exec.summary}`);
    this.record(
      {
        kind: 'action',
        actorId: exec.targetId,
        actorName: exec.targetName,
        title: `Критспека (${cs.groupLabel}): ${exec.summary}`,
        lines: [cs.description],
        parentId: parentEventId,
        critSpec: { ...cs, execution: exec },
      },
      applied.undo ?? null,
    );
    return true;
  }

  private heroPointsOf(actorId: string): number {
    if (!this.engine?.has(actorId)) return 0;
    const summary = this.engine.summary(actorId);
    if (summary.type !== 'character') return 0;
    const src = this.engine.source(actorId) as Json;
    const sys = (src['system'] ?? {}) as Json;
    const res = (sys['resources'] ?? {}) as Json;
    const hp = (res['heroPoints'] ?? {}) as Json;
    const val = Number(hp['value'] ?? 0);
    return Number.isFinite(val) ? Math.max(0, Math.trunc(val)) : 0;
  }

  private canActorHeroReroll(actorId: string, result?: RollResult | null): boolean {
    if (!this.engine?.has(actorId) || !result || result.kind !== 'check' || result.secret) return false;
    if (result.outcome !== 'failure' && result.outcome !== 'criticalFailure') return false;
    return this.heroPointsOf(actorId) > 0;
  }

  private emitGmRollResult(
    actorId: string,
    askId: string | undefined,
    result: RollResult | null | undefined,
    gmContext: { kind: import('@lodge/sync').PhoneGmRollAsk['kind']; request?: RollRequest; afflictionId?: string; conditionId?: string; saveSessionId?: string },
    note?: string | null,
  ): void {
    if (!askId || !this.phoneBridge?.sendGmRollResult || !result || result.kind !== 'check' || result.secret) return;
    const dev = this.phoneBridge.onlineDeviceForActor(actorId);
    if (!dev) return;
    this.phoneBridge.sendGmRollResult(dev.deviceId, {
      t: 'gm-roll-result',
      askId,
      actorId,
      result,
      canHeroReroll: this.canActorHeroReroll(actorId, result),
      ...(note ? { note } : {}),
      gmContext,
    });
  }

  async rollInlineDamage(
    actorId: string | null,
    request: { formula: string; types: string[]; title: string; targetId?: string | null; halve?: boolean; plain?: boolean },
  ): Promise<RollResponse & { eventId?: number }> {
    const engine = await this.ready();
    const id = actorId && engine.has(actorId) ? actorId : null;
    const response = await engine.rollInlineDamage(id, request, id ? { interactive: engine.interactiveFor(id) } : { interactive: false });
    let eventId: number | undefined;
    if (response.ok && response.result) {
      const result = response.result;
      const actorName = result.actorName || 'Библиотека';
      this.log.add('info', `Бросок урона: ${actorName} — ${result.title}: ${result.total}`);
      if (this.store.openId) {
        eventId = this.record({ kind: 'roll', actorId: id, actorName, title: result.title, roll: result, inlineDamage: true }, response.undo)?.id;
      }
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Бросок урона не состоялся: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  async repairShield(
    actorId: string,
    itemId: string,
    dc?: number,
    opts: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { eventId?: number; repaired?: number; shieldDamage?: number; shieldHpAfter?: number; destroyed?: boolean }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.repairShieldCheck(actorId, itemId, {
      ...(typeof dc === 'number' ? { dc } : {}),
      ...(opts.input ? { input: opts.input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
    });
    let eventId: number | undefined;
    if (response.ok && response.result) {
      const result = response.result;
      const note =
        response.repaired && response.repaired > 0
          ? `восстановлено +${response.repaired} ОЗ (стало ${response.shieldHpAfter})`
          : response.shieldDamage && response.shieldDamage > 0
            ? `урон щиту −${response.shieldDamage}${response.destroyed ? ', щит уничтожен!' : ` (стало ${response.shieldHpAfter})`}`
            : 'без изменений';
      const outcomeSuffix = result.kind === 'check' && result.outcomeLabel ? ` (${result.outcomeLabel})` : '';
      this.log.add('info', `Починка щита: ${result.actorName} — ${result.title}: ${result.total}${outcomeSuffix}, ${note}`);
      eventId = this.record(
        { kind: 'roll', actorId, actorName: result.actorName, title: `${result.title} (${note})`, roll: result },
        response.undo,
      )?.id;
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Починка щита не состоялась: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  async afflictionSave(
    actorId: string,
    afflictionId: string,
    parentId: number | null = null,
    opts: { input?: RollInput | null; interactive?: boolean; bypassPhone?: boolean } = {},
  ): Promise<RollResponse & { eventId?: number; outcomeNote?: string; cured?: boolean }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    let input = opts.input ?? null;
    let phoneAskId: string | undefined;
    if (!input && !opts.bypassPhone && this.phoneBridge) {
      const device = this.phoneBridge.onlineDeviceForActor(actorId);
      if (device) {
        const sheet = await this.engine.sheet(actorId);
        const aff = sheet.afflictions?.find((a) => a.id === afflictionId);
        if (aff) {
          const title = aff.revealed ? `Недуг «${aff.name}»` : 'Испытание: Неизвестный недуг';
          const preview = await this.engine.previewRoll(actorId, {
            kind: 'check',
            statistic: aff.save,
            dc: aff.dc,
            title,
          }, { ignoreMap: true });
          if (preview) {
            const askId = this.pendingPhoneRolls.newAskId('aff');
            // По правилам PF2e испытание от нераскрытого недуга — ОТКРЫТОЕ, но без названия, КС, стадий и заразности.
            const phonePreview = this.phoneBridge.maskPreview(preview, actorId, [], { dcEditable: false, forceSecret: false });
            if (!aff.revealed) {
              phonePreview.dc = null;
              phonePreview.dcLabel = null;
              phonePreview.dcHidden = true;
            }
            const answers = await this.pendingPhoneRolls.waitForBatch(`Спасбросок от недуга: ${this.actorName(actorId)}`, [
              {
                askId,
                deviceId: device.deviceId,
                actorId,
                actorName: this.actorName(actorId),
                kind: 'affliction',
                label: title,
                ask: { askId, actorId, actorName: this.actorName(actorId), kind: 'affliction', preview: phonePreview, sourceTitle: title, secret: false },
              },
            ]);
            const reply = answers.get(actorId);
            if (reply === null || reply === 'abort') return { ok: false, cancelled: true };
            if (reply && reply !== 'override') {
              input = reply;
              phoneAskId = askId;
            }
          }
        }
      }
    }
    const response = await this.engine.afflictionSave(actorId, afflictionId, {
      ...(input ? { input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
    });
    let eventId: number | undefined;
    if (response.ok && response.result) {
      const result = response.result;
      const affVisible = this.isAfflictionVisibleToPhone(actorId, afflictionId);
      const rawAffName = /^Недуг «(.+)»$/.exec(result.title)?.[1] ?? result.title;
      const suffix = response.outcomeNote ? ` (${response.outcomeNote})` : '';
      const outcomeSuffix = result.kind === 'check' && result.outcomeLabel ? ` (${result.outcomeLabel})` : '';
      this.log.add('info', `Недуг: ${result.actorName} — ${result.title}: ${result.total}${outcomeSuffix}${suffix}`);
      eventId = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: result.actorName,
          title: `${result.title}${suffix}`,
          roll: result,
          afflictionRef: { actorId, afflictionId, name: rawAffName },
          parentId,
        },
        response.undo,
      )?.id;
      const phoneResult =
        !affVisible && result.kind === 'check'
          ? { ...result, title: 'Испытание: Неизвестный недуг', dc: null, notes: [] }
          : result;
      const phoneOutcomeNote = affVisible ? (response.outcomeNote ?? null) : (result.kind === 'check' ? (result.outcomeLabel ?? null) : null);
      this.emitGmRollResult(actorId, phoneAskId, phoneResult, { kind: 'affliction', afflictionId }, phoneOutcomeNote);
      if (result.kind === 'check') {
        this.emitReactionReminders(
          this.engine.detectCheckReactions(actorId, result, {
            saveLabel: affVisible ? result.title : 'Спасбросок от «Неизвестный недуг»',
          }),
        );
      }
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Испытание недуга не состоялось: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  async afflictionDamage(
    actorId: string,
    afflictionId: string,
    formula: string,
    title?: string | null,
    parentId: number | null = null,
  ): Promise<RollResponse & { eventId?: number; note?: string }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.afflictionDamage(actorId, afflictionId, formula, title, {
      interactive: this.engine.interactiveFor(actorId),
    });
    let eventId: number | undefined;
    let note: string | undefined;
    if (response.ok && response.result) {
      const result = response.result;
      const applied = response.applied;
      note = applied ? `Урон ${applied.applied} (ОЗ ${applied.hp.before} → ${applied.hp.after})` : `Урон ${result.total}`;
      const affList = ((this.engine.source(actorId)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
      const foundAff = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === afflictionId) : undefined;
      const affName = String(foundAff?.['name'] ?? title?.split('(')[0]?.trim() ?? 'Недуг');
      this.log.add('info', `Урон от недуга: ${result.actorName} — ${result.title}: ${note}`);
      eventId = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: result.actorName,
          title: `${result.title} — ${note}`,
          roll: result,
          afflictionRef: { actorId, afflictionId, name: affName },
          parentId,
        },
        response.undo,
      )?.id;
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Урон от недуга не состоялся: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, applied: _applied, ...rest } = response;
    return { ...rest, eventId, note };
  }

  async treatAffliction(
    actorId: string,
    afflictionId: string,
    opts: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { eventId?: number; bonus?: number }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.treatAffliction(actorId, afflictionId, {
      ...(opts.input ? { input: opts.input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
    });
    let eventId: number | undefined;
    if (response.ok && response.result) {
      const result = response.result;
      const note = response.bonus ? `бонус к следующему испытанию: ${response.bonus > 0 ? `+${response.bonus}` : response.bonus}` : 'без бонуса';
      const outcomeSuffix = result.kind === 'check' && result.outcomeLabel ? ` (${result.outcomeLabel})` : '';
      const rawAffName = /^Лечить болезнь:\s*(.+)$/.exec(result.title)?.[1] ?? result.title;
      this.log.add('info', `Лечить болезнь: ${result.actorName} — ${result.title}: ${result.total}${outcomeSuffix}, ${note}`);
      eventId = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: result.actorName,
          title: `${result.title} (${note})`,
          roll: result,
          afflictionRef: { actorId, afflictionId, name: rawAffName },
        },
        response.undo,
      )?.id;
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Лечение болезни не состоялось: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  async exploitVulnerability(
    actorId: string,
    targetId: string,
    prefer: 'auto' | 'mortal' | 'antithesis' = 'auto',
    opts: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<CommandResult & { applied?: 'mortal' | 'antithesis' | 'crit-fail' | 'fail'; value?: number; eventId?: number }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.exploitVulnerability(actorId, targetId, prefer, {
      ...(opts.input ? { input: opts.input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
    });
    let eventId: number | undefined;
    if (response.ok && response.undo) {
      eventId = this.record(
        {
          kind: 'command',
          actorId,
          actorName: this.actorName(actorId),
          title: response.note || 'Эксплуатировать уязвимость',
          ...(response.rollResult ? { roll: response.rollResult } : {}),
        },
        response.undo,
      )?.id;
      if (response.note) this.log.add('info', response.note);
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Эксплуатация уязвимости не состоялась: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  /** Зачарованный удар Магуса (Spellstrike): удар оружием + заклинание 1–2 действия. */
  async magusSpellstrike(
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
    opts: { input?: RollInput | null; interactive?: boolean; skipConsume?: boolean; ignoreMap?: boolean; fromPhone?: boolean } = {},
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
  > {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.magusSpellstrike(actorId, request, {
      ...(opts.input ? { input: opts.input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
      ...(opts.skipConsume ? { skipConsume: true } : {}),
      ...(opts.ignoreMap ? { ignoreMap: true } : {}),
    });
    let eventId: number | undefined;
    if (response.ok && response.rollResult) {
      const prefix = opts.fromPhone ? '📱 ' : '';
      eventId = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: `${prefix}${response.rollResult.title || 'Зачарованный удар'}`,
          roll: response.rollResult,
        },
        response.undo ?? undefined,
      )?.id;
      if (response.note) this.log.add('info', response.note);
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Зачарованный удар не состоялся: ${response.error}`);
    }
    this.problems();
    this.pushSoon();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  /** Проверяет, какие чистые проверки нужны для сотворения заклинания (для окон спасброска/призыва). */
  detectSpellFlatChecks(actorId: string, spellId: string, targetIds: string[] = [], isAreaOnly?: boolean): FlatCheckPrompt[] {
    if (!this.engine?.has(actorId)) return [];
    return this.engine.detectSpellCastFlatChecks(actorId, spellId, targetIds, isAreaOnly);
  }

  /** Проверяет, какие чистые проверки нужны для активации предмета (захват/воздействие, ошеломление/сокрытие). */
  detectItemFlatChecks(
    actorId: string,
    itemId: string,
    activationId?: string | null,
    targetIds: string[] = [],
    isSpellCast = false,
    spellUuid: string | null = null,
  ): FlatCheckPrompt[] {
    if (!this.engine?.has(actorId)) return [];
    return this.engine.detectItemCastFlatChecks(actorId, itemId, isSpellCast, targetIds, activationId ?? null, spellUuid);
  }

  /** Переброс проваленной чистой проверки сокрытия/помех очком героизма (часть 10.1). */
  async rerollFlatCheck(
    eventId: number,
    options: { spendHeroPoint?: boolean; dice?: number[]; actorIdOverride?: string; contextOverride?: FlatCheckRerollContext } = {},
  ): Promise<ActionResult & { result?: RollResult; eventId?: number; canHeroReroll?: boolean; flatReroll?: FlatCheckRerollContext | null }> {
    const engine = await this.ready();
    const resolvedEventId = eventId > 0 ? eventId : (options.contextOverride?.eventId ?? 0);
    const origEvent = resolvedEventId > 0 ? this.findEvent(resolvedEventId) : null;
    const ctx = options.contextOverride ?? origEvent?.flatReroll ?? null;
    const actorId = options.actorIdOverride ?? origEvent?.actorId ?? null;
    if (!ctx || !actorId || !engine.has(actorId)) {
      return { ok: false, error: 'Не удалось найти проваленную чистую проверку для переброса' };
    }
    if (origEvent?.flatRerollUsed) {
      return { ok: false, error: 'Эта чистая проверка уже была переброшена' };
    }
    let heroUndo: UndoRecord | null = null;
    if (options.spendHeroPoint !== false) {
      const currentHp = this.heroPointsOf(actorId);
      if (currentHp <= 0) return { ok: false, error: 'У героя нет очков героизма' };
      const spent = await engine.command(actorId, { type: 'counter', name: 'heroPoints', value: currentHp - 1 }, { interactive: false });
      if (!spent.ok) return { ok: false, error: spent.error ?? 'Не удалось потратить очко героизма' };
      heroUndo = spent.undo ?? null;
    }
    if (origEvent) {
      origEvent.flatRerollUsed = true;
      this.updateEvent(origEvent);
    }

    const die = rollFlatD20(options.dice?.[0] ?? null);
    const passed = die >= ctx.failed.dc;
    const rerolledOutcome: FlatCheckOutcome = {
      id: ctx.failed.id,
      kind: ctx.failed.kind,
      dc: ctx.failed.dc,
      reason: ctx.failed.reason,
      die,
      passed,
      ...(ctx.failed.targetId !== undefined ? { targetId: ctx.failed.targetId } : {}),
      ...(ctx.failed.targetName !== undefined ? { targetName: ctx.failed.targetName } : {}),
      heroRerolled: true,
    };
    const isSpell =
      ctx.actionKind === 'spell-save' ||
      ctx.actionKind === 'spell-effect' ||
      ctx.actionKind === 'summon' ||
      (ctx.actionKind === 'roll' &&
        Boolean(ctx.request && 'kind' in ctx.request && (ctx.request.kind === 'spell-attack' || ctx.request.kind === 'spell-damage')));

    if (!passed) {
      const failedRes = makeFlatCheckFailedResult(
        { id: actorId, name: this.actorName(actorId) },
        'Переброс чистой проверки',
        rerolledOutcome,
        [rerolledOutcome],
        isSpell,
        ctx.targetId ? { id: ctx.targetId, name: this.actorName(ctx.targetId) } : null,
      );
      const ev = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: failedRes.actorName,
          title: `Переброс очком героизма · ${failedRes.title}`,
          roll: failedRes,
          lines: [formatFlatCheckLine(rerolledOutcome)],
        },
        heroUndo,
      );
      this.problems();
      return { ok: true, result: failedRes, eventId: ev?.id, canHeroReroll: false, note: failedRes.outcomeLabel ?? undefined };
    }

    // Проверяем оставшиеся чистые проверки, если они были (напр. Ошеломлён перебросили, теперь Скрыт).
    const allOutcomes: FlatCheckOutcome[] = [rerolledOutcome];
    if (ctx.remaining.length) {
      const remEval = evaluateFlatChecks(ctx.remaining, ctx.input?.flatChecks);
      allOutcomes.push(...remEval.outcomes);
      const nextFailed = remEval.casterFailed ?? [...remEval.failedTargets.values()][0] ?? null;
      if (nextFailed) {
        const failedRes = makeFlatCheckFailedResult(
          { id: actorId, name: this.actorName(actorId) },
          'Чистая проверка',
          nextFailed,
          allOutcomes,
          isSpell,
          nextFailed.targetId ? { id: nextFailed.targetId, name: nextFailed.targetName ?? this.actorName(nextFailed.targetId) } : null,
        );
        const { eventId: _prevEventId, ...ctxWithoutEvent } = ctx;
        const nextReroll: FlatCheckRerollContext = {
          ...ctxWithoutEvent,
          failed: {
            id: nextFailed.id,
            kind: nextFailed.kind,
            dc: nextFailed.dc,
            reason: nextFailed.reason,
            targetId: nextFailed.targetId ?? null,
            targetName: nextFailed.targetName ?? null,
          },
          remaining: remEval.remainingAfterCasterFail,
        };
        const ev = this.record(
          {
            kind: 'roll',
            actorId,
            actorName: failedRes.actorName,
            title: failedRes.title,
            roll: failedRes,
            flatReroll: nextReroll,
            lines: allOutcomes.map(formatFlatCheckLine),
          },
          heroUndo,
        );
        this.problems();
        return {
          ok: true,
          result: failedRes,
          eventId: ev?.id,
          canHeroReroll: this.canActorHeroReroll(actorId, failedRes),
          flatReroll: nextReroll,
          note: failedRes.outcomeLabel ?? undefined,
        };
      }
    }

    // Все чистые проверки пройдены — выполняем исходное действие БЕЗ повторной траты ячейки!
    if (ctx.actionKind === 'spell-save' && ctx.spellSave) {
      const ss = ctx.spellSave;
      const saveRes = await this.saveRoll(
        {
          targets: ctx.targetIds ?? [],
          statistic: ss.statistic,
          dc: ss.dc,
          basic: ss.basic,
          title: ss.title,
          originId: actorId,
          ...(ss.noSave ? { noSave: true } : {}),
          ...(ss.degreeShift ? { degreeShift: ss.degreeShift } : {}),
          skipFlatChecks: true,
          spell: {
            actorId,
            spellId: ss.spellId,
            rank: ss.rank ?? null,
            overlayId: ss.overlayId ?? null,
            actions: ss.actions ?? null,
            variantId: ss.variantId ?? null,
            ...(ss.hasDamage !== undefined ? { hasDamage: ss.hasDamage } : {}),
            ...(ss.itemCast ? { itemCast: ss.itemCast } : {}),
          },
        },
        { spellInteractive: false, ...(ss.damageInput ? { damageInput: ss.damageInput } : {}) },
      );
      if (heroUndo) {
        this.record(
          {
            kind: 'action',
            actorId,
            actorName: this.actorName(actorId),
            title: `Переброс чистой проверки очком героизма — успех (${die} против КС ${ctx.failed.dc})`,
            lines: allOutcomes.map(formatFlatCheckLine),
          },
          heroUndo,
        );
      }
      return { ok: saveRes.ok, error: saveRes.error, note: `Чистая проверка переброшена (${die} ≥ ${ctx.failed.dc}) — заклинание сработало` };
    }

    if (ctx.actionKind === 'basic-action' && ctx.request) {
      const req = { ...(ctx.request as BasicActionRequest), ...(ctx.targetId !== undefined ? { targetId: ctx.targetId } : {}) };
      const res = await this.basicAction(actorId, req, {
        interactive: false,
        input: { ...(ctx.input ?? {}), skipFlatChecks: true },
        ignoreMap: true,
      });
      const resEventId = res.id ? Number(res.id) : undefined;
      if (res.result) {
        res.result.flatChecks = [...allOutcomes, ...(res.result.flatChecks ?? [])];
        const ev = resEventId ? this.findEvent(resEventId) : null;
        if (ev) this.updateEvent(ev);
      }
      if (heroUndo && !this.attachEventUndo(resEventId, heroUndo)) {
        this.record(
          {
            kind: 'action',
            actorId,
            actorName: this.actorName(actorId),
            title: `Переброс чистой проверки очком героизма — успех (${die} против КС ${ctx.failed.dc})`,
            lines: allOutcomes.map(formatFlatCheckLine),
          },
          heroUndo,
        );
      }
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(resEventId ? { eventId: resEventId } : {}),
        canHeroReroll: false,
        note: `Чистая проверка пройдена перебросом (${die} ≥ ${ctx.failed.dc})`,
        ...(res.error ? { error: res.error } : {}),
      };
    }

    if (ctx.actionKind === 'activate-item' && ctx.activateItem) {
      const ai = ctx.activateItem;
      const res = await engine.command(
        actorId,
        { type: 'activateItem', itemId: ai.itemId, activationId: ai.activationId, ...(ai.targetId ? { targetId: ai.targetId } : {}) },
        { input: { ...(ctx.input ?? {}), skipFlatChecks: true }, interactive: false },
      );
      if (res.rollResult) {
        res.rollResult.flatChecks = [...allOutcomes, ...(res.rollResult.flatChecks ?? [])];
      }
      const mergedUndo: UndoRecord | null =
        heroUndo || res.undo
          ? {
              docs: [...(heroUndo?.docs ?? []), ...(res.undo?.docs ?? [])],
              worldTime: res.undo?.worldTime ?? heroUndo?.worldTime ?? null,
            }
          : null;
      const ev = this.record(
        {
          kind: res.rollResult ? 'roll' : 'command',
          actorId,
          actorName: this.actorName(actorId),
          title: `Переброс чистой проверки очком героизма · ${res.note || 'Активация предмета'}`,
          ...(res.rollResult ? { roll: res.rollResult } : {}),
          lines: allOutcomes.map(formatFlatCheckLine),
        },
        mergedUndo,
      );
      this.problems();
      return {
        ok: res.ok,
        ...(res.rollResult ? { result: res.rollResult } : {}),
        ...(ev ? { eventId: ev.id } : {}),
        canHeroReroll: false,
        note: res.note ?? `Чистая проверка пройдена перебросом (${die} ≥ ${ctx.failed.dc})`,
        ...(res.error ? { error: res.error } : {}),
      };
    }

    if (ctx.actionKind === 'roll' && ctx.request) {
      const res = await this.roll(actorId, ctx.request as RollRequest, {
        interactive: false,
        input: { ...(ctx.input ?? {}), spendSlot: false, skipFlatChecks: true },
        ignoreMap: true,
        targetIds: ctx.targetIds?.length ? ctx.targetIds : ctx.targetId ? [ctx.targetId] : [],
        entryId: ctx.entryId ?? null,
        slot: ctx.slot ?? null,
        spendSlot: false,
      });
      if (res.result) {
        res.result.flatChecks = [...allOutcomes, ...(res.result.flatChecks ?? [])];
        const ev = res.eventId ? this.findEvent(res.eventId) : null;
        if (ev) this.updateEvent(ev);
      }
      if (heroUndo && !this.attachEventUndo(res.eventId, heroUndo)) {
        this.record(
          {
            kind: 'action',
            actorId,
            actorName: this.actorName(actorId),
            title: `Переброс чистой проверки очком героизма — успех (${die} против КС ${ctx.failed.dc})`,
            lines: allOutcomes.map(formatFlatCheckLine),
          },
          heroUndo,
        );
      }
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(res.eventId ? { eventId: res.eventId } : {}),
        canHeroReroll: false,
        note: `Чистая проверка пройдена перебросом (${die} ≥ ${ctx.failed.dc})`,
        ...(res.error ? { error: res.error } : {}),
      };
    }

    return { ok: false, error: 'Неподдерживаемый тип переброса чистой проверки' };
  }

  async summonCreature(
    actorId: string,
    req: { spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string; flatChecks?: FlatCheckInputMap; skipFlatChecks?: boolean; itemCast?: import('@lodge/core').ItemCastContext | null },
  ): Promise<CommandResult & { summonId?: string }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    if (!req.skipFlatChecks) {
      const prompts = req.itemCast
        ? this.engine.detectItemCastFlatChecks(actorId, req.itemCast.itemId, true, [], req.itemCast.activationId ?? null, req.itemCast.spellUuid)
        : this.engine.detectSpellCastFlatChecks(actorId, req.spellId, [], true);
      if (prompts.length) {
        let flatInput = req.flatChecks;
        if (!flatInput && this.engine.interactiveFor(actorId)) {
          const preview: RollPreview = {
            kind: 'check',
            actorId,
            title: 'Призыв существа',
            modifiers: [],
            total: null,
            formula: null,
            dc: null,
            dcLabel: null,
            target: null,
            rollTwice: false,
            dice: [],
            flatChecks: prompts,
          };
          const ans = await this.askRoll(preview);
          if (ans === null) return { ok: false, cancelled: true, canceled: true };
          flatInput = ans.flatChecks;
        }
        const evaluated = evaluateFlatChecks(prompts, flatInput);
        if (evaluated.casterFailed) {
          let slotUndo: UndoRecord | null = null;
          if (req.spendSlot !== false && !req.itemCast?.alreadySpent) {
            if (req.itemCast) {
              const consumed = await this.engine.consumeItemCast(actorId, req.itemCast);
              slotUndo = consumed.undo ?? null;
            } else if (req.entryId) {
              const castRes = await this.engine.command(
                actorId,
                { type: 'castSpell', entryId: req.entryId, spellId: req.spellId, rank: req.castRank, slot: req.slot ?? null },
                { interactive: false },
              );
              slotUndo = castRes.undo ?? null;
            }
          }
          const failedRes = makeFlatCheckFailedResult(
            { id: actorId, name: this.actorName(actorId) },
            'Призыв существа',
            evaluated.casterFailed,
            evaluated.outcomes,
            true,
          );
          const flatReroll: FlatCheckRerollContext = {
            failed: evaluated.casterFailed,
            remaining: evaluated.remainingAfterCasterFail,
            actionKind: 'summon',
            input: { skipFlatChecks: true },
          };
          const recEv = this.record(
            { kind: 'roll', actorId, actorName: failedRes.actorName, title: failedRes.title, roll: failedRes, flatReroll },
            slotUndo,
          );
          if (recEv) flatReroll.eventId = recEv.id;
          this.problems();
          return { ok: true, note: failedRes.outcomeLabel ?? 'Призыв сорван чистой проверкой' };
        }
      }
    }
    const response = await this.engine.summonCreature(actorId, req);
    if (response.ok && response.summonId) {
      if (this.store.openId && this.engine.has(response.summonId)) {
        this.store.saveActor(this.engine.source(response.summonId));
      }
      if (response.undo) {
        this.record(
          {
            kind: 'command',
            actorId,
            actorName: this.actorName(actorId),
            title: response.note || 'Призыв существа',
          },
          response.undo,
        );
      }
      if (response.note) this.log.add('info', response.note);
      this.pushSoon();
    } else if (response.error) {
      this.log.add('warn', `Призыв не состоялся: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return rest;
  }

  applyDamage(request: ApplyDamageRequest, parentEventId: number | null = null, combinedParentIds?: number[]): Promise<ApplyDamageResponse & { eventId?: number }> {
    const run = this.damageQueue.catch(() => undefined).then(() => this.applyDamageInner(request, parentEventId, combinedParentIds));
    this.damageQueue = run;
    return run;
  }

  private async applyDamageInner(
    request: ApplyDamageRequest,
    parentEventId: number | null = null,
    combinedParentIds?: number[],
  ): Promise<ApplyDamageResponse & { eventId?: number }> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    let finalRequest = request;
    const effectiveParentId = parentEventId ?? combinedParentIds?.[0] ?? null;
    if (effectiveParentId !== null && request.sharedPoolPrior === undefined) {
      const partnerId = this.engine.eidolonPartner(request.targetId);
      if (partnerId) {
        const wantHeal = Boolean(request.heal);
        const priorTotal = this.journal
          .filter((e) => !e.undone && e.kind === 'damage' && e.parentId === effectiveParentId && e.actorId === partnerId && e.applied && wantHeal === e.applied.applied < 0)
          .reduce((sum, e) => sum + (e.applied?.applied ?? 0), 0);
        if (priorTotal !== 0) {
          finalRequest = { ...request, sharedPoolPrior: { actorId: partnerId, actorName: this.actorName(partnerId), applied: priorTotal } };
        }
      }
    }
    const preShieldState = this.engine.snapshotShieldBlockState?.(finalRequest.targetId) ?? null;
    const response = await this.engine.applyDamage(finalRequest);
    let eventId: number | undefined;
    if (response.ok && response.result) {
      const applied = response.result;
      this.log.add('info', `Урон: ${applied.text || `${applied.targetName} ${applied.applied}`}`);
      const baseTitle = applied.text || (applied.applied < 0 ? `Лечение ${-applied.applied}` : `Урон ${applied.applied}`);
      const comboCount = combinedParentIds && combinedParentIds.length > 1 ? combinedParentIds.length : 0;
      const title = comboCount > 0 ? `${baseTitle} (сумма ${comboCount} бросков)` : baseTitle;
      const undoToStore =
        applied.applied === 0 && !applied.dying && !applied.shield && !applied.regenerationStatus && !applied.deathAbilities?.length && !applied.autoCriticalNotes?.length
          ? null
          : response.undo;
      const event = this.record(
        {
          kind: 'damage',
          actorId: applied.targetId,
          actorName: applied.targetName,
          title,
          applied: appliedView(applied),
          parentId: effectiveParentId,
          ...(comboCount > 0 ? { combinedParentIds } : {}),
          ...(applied.autoCriticalNotes?.length ? { lines: applied.autoCriticalNotes } : {}),
          ...(applied.deathAbilities?.length ? { deathAbilities: applied.deathAbilities } : {}),
          ...(applied.triggeredStrikeEffects?.length ? { triggeredStrikeEffects: applied.triggeredStrikeEffects } : {}),
        },
        undoToStore,
      );
      eventId = event?.id;
      const parent = this.findEvent(effectiveParentId);
      if (parent?.save && event) {
        const target = parent.save.targets.find((entry) => entry.actorId === applied.targetId);
        if (target) {
          target.applied = { text: title, applied: applied.applied, eventId: event.id, dying: applied.dying };
          this.updateEvent(parent);
        }
      }
      const damageTypes =
        parent?.roll?.kind === 'damage' ? parent.roll.instances.map((i) => i.type) : [];
      const fromSpellOrMagic = Boolean(
        parent?.save ||
          parent?.kind === 'save' ||
          (parent?.roll?.kind === 'damage' && (parent.roll.isSpell || /заклинан|spell|маг/i.test(parent.roll.title))),
      );
      const fromPersistent = Boolean(parent?.title && /продолж/i.test(parent.title));
      this.emitReactionReminders(
        this.engine.detectDamageReactions(applied.targetId, applied, {
          damageTypes,
          fromSpellOrMagic,
          fromPersistent,
          preState: preShieldState,
        }),
      );
    } else {
      this.log.add('warn', `Урон не применён: ${response.error}`);
    }
    this.problems();
    const { undo: _undo, ...rest } = response;
    return {
      ...rest,
      eventId,
      ...(response.ok && response.result?.triggeredStrikeEffects?.length
        ? { triggeredStrikeEffects: response.result.triggeredStrikeEffects }
        : {}),
      ...(response.ok && response.result?.deathAbilities?.length
        ? { deathAbilities: response.result.deathAbilities }
        : {}),
    };
  }

  /** Тайный массовый бросок Восприятия за всех живых персонажей группы (часть 10.5). */
  async rollPartyPerception(): Promise<ActionResult & { eventId?: number }> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const heroes = engine
      .list()
      .filter((a) => a.type === 'character' && a.alliance === 'party' && !a.masterId);
    if (!heroes.length) return { ok: false, error: 'В кампании нет персонажей группы' };
    const rows: import('../shared/types').PartyPerceptionRow[] = [];
    for (const hero of heroes) {
      const sheet = await engine.sheet(hero.id);
      if (sheet.dying && sheet.dying.value >= sheet.dying.max) continue;
      const res = await engine.roll(
        hero.id,
        { kind: 'check', statistic: 'perception', title: 'Восприятие' },
        { interactive: false, ignoreMap: true, skipFlatChecks: true },
      );
      if (!res.ok || res.result?.kind !== 'check') continue;
      rows.push({
        actorId: hero.id,
        actorName: hero.name,
        total: res.result.total,
        die: res.result.die ?? 0,
        modifier: res.result.totalModifier,
        senses: sheet.perception?.senses ?? [],
      });
    }
    if (!rows.length) return { ok: false, error: 'В группе нет живых персонажей для проверки Восприятия' };
    rows.sort((a, b) => b.total - a.total || b.modifier - a.modifier || a.actorName.localeCompare(b.actorName, 'ru'));
    const ev = this.record(
      {
        kind: 'roll',
        actorId: null,
        actorName: 'Группа',
        title: 'Тайное Восприятие группы',
        secret: true,
        partyPerception: { rows },
      },
      null,
    );
    this.log.add('info', `Тайное Восприятие группы: ${rows.map((r) => `${r.actorName} ${r.total}`).join(', ')}`);
    return { ok: true, eventId: ev?.id };
  }

  async undoDamage(undo: AppliedDamage['undo']): Promise<CommandResult> {
    if (!this.engine) return { ok: false, error: 'Движок правил не запущен' };
    const result = await this.engine.undoDamage(undo);
    this.log.add(result.ok ? 'info' : 'warn', result.ok ? 'Урон отменён' : `Урон не отменён: ${result.error}`);
    return result;
  }

  // --- Действия ---

  async basicActions(actorId: string): Promise<BasicActionView[]> {
    if (!this.engine?.has(actorId)) return [];
    return this.engine.basicActions(actorId);
  }

  async basicAction(
    actorId: string,
    request: BasicActionRequest,
    options: { interactive?: boolean; input?: RollInput | null; ignoreMap?: boolean } = {},
  ): Promise<ActionResult & { result?: RollResult; multiResults?: PhoneRollOutcomeItem[]; secret?: boolean; canHeroReroll?: boolean; flatReroll?: FlatCheckRerollContext | null; notes?: string[] }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const targets = this.cleanTargets(request.targetIds, request.targetId ?? null);
    const [slug] = request.key.split('|');

    if ((slug === 'shove' || slug === 'reposition') && targets.length > 0) {
      this.emitReactionReminders(
        engine.detectForcedMoveReactions(targets, this.actorName(actorId), slug === 'shove' ? 'Толкнуть' : 'Переместить'),
      );
    }

    let chosenInput: RollInput | null | undefined = options.input;
    const interactive = options.interactive ?? (engine.interactiveFor(actorId) && !options.input);
    const isStealthSingle = slug === 'hide' || slug === 'sneak' || slug === 'seek';
    if (!chosenInput && interactive && ((targets.length > 1 && !isStealthSingle) || slug === 'perform')) {
      const preview = await engine.previewBasicAction(
        actorId,
        { ...request, targetId: targets[0] ?? null, ...(targets.length ? { targetIds: targets } : {}) },
        { ignoreMap: options.ignoreMap },
      );
      if (preview) {
        if (targets.length > 1) preview.targets = targets.map((tid) => ({ id: tid, name: this.actorName(tid) }));
        const multiFlat = engine.detectBasicActionFlatChecks(actorId, request, targets);
        if (multiFlat.length) preview.flatChecks = multiFlat;
        const actionView = engine.basicActions(actorId).find((a) => a.key === request.key);
        void actionView;
        chosenInput = await this.askRoll(preview);
        if (chosenInput === null) return { ok: false, canceled: true };
      }
    }

    const effectiveMap = chosenInput?.map ?? request.map;
    const singleRollAction = slug === 'perform' || slug === 'recall-knowledge' || slug === 'hide' || slug === 'sneak' || slug === 'seek';
    if (targets.length <= 1 || singleRollAction) {
      const singleReq: BasicActionRequest = {
        ...request,
        targetId: targets[0] ?? null,
        ...((slug === 'perform' || slug === 'hide' || slug === 'sneak' || slug === 'seek') && targets.length ? { targetIds: targets } : {}),
        ...(effectiveMap !== undefined ? { map: effectiveMap } : {}),
      };
      const response = await engine.basicAction(actorId, singleReq, {
        interactive: chosenInput ? false : interactive,
        input: chosenInput ?? null,
        ignoreMap: options.ignoreMap,
        skipFlatChecks: Boolean(chosenInput?.skipFlatChecks),
      });
      this.problems();
      if (response.cancelled) return { ok: false, canceled: true };
      if (!response.ok) return { ok: false, error: response.error };
      const name = this.actorName(actorId);
      const title = response.result?.title || response.title || 'Действие';
      const lines = [...(response.note ? [response.note] : []), ...(response.notes ?? [])];
      const secret = Boolean(response.result?.kind === 'check' && response.result.secret);
      const flatReroll: FlatCheckRerollContext | null = response.flatCheckFailed
        ? {
            failed: {
              id: response.flatCheckFailed.id,
              kind: response.flatCheckFailed.kind,
              dc: response.flatCheckFailed.dc,
              reason: response.flatCheckFailed.reason,
              targetId: response.flatCheckFailed.targetId ?? targets[0] ?? null,
              targetName: response.flatCheckFailed.targetName ?? (targets[0] ? this.actorName(targets[0]) : null),
            },
            remaining: response.flatCheckRemaining ?? [],
            actionKind: 'basic-action',
            request: singleReq,
            targetId: targets[0] ?? null,
            targetIds: targets,
            input: chosenInput ?? {},
          }
        : null;
      const event = response.result
        ? this.record({ kind: 'roll', actorId, actorName: name, title, roll: response.result, ...(secret ? { secret: true } : {}), ...(flatReroll ? { flatReroll } : {}), ...(lines.length ? { lines } : {}) }, response.undo)
        : this.record({ kind: 'action', actorId, actorName: name, title, ...(lines.length ? { lines } : {}) }, response.undo);
      this.log.add('info', `Действие: ${name} — ${title}${lines.length ? ` (${lines.join('; ')})` : ''}`);
      if (response.bonusDamage) {
        await this.rollInlineDamage(actorId, response.bonusDamage);
      }
      if (response.result?.kind === 'check') {
        const statSlug =
          chosenInput?.aidStatistic ||
          request.statistic ||
          request.key.split('|')[2] ||
          null;
        this.emitReactionReminders(
          engine.detectCheckReactions(actorId, response.result, { targetId: targets[0] ?? null, statistic: statSlug }),
        );
      }
      return {
        ok: true,
        id: event ? String(event.id) : undefined,
        result: response.result,
        secret,
        canHeroReroll: this.canActorHeroReroll(actorId, response.result),
        ...(flatReroll ? { flatReroll } : {}),
        note: response.note ?? undefined,
        notes: lines,
      };
    }

    const detectedMultiFlat = chosenInput?.skipFlatChecks ? [] : engine.detectBasicActionFlatChecks(actorId, request, targets);
    const casterMultiPrompts = detectedMultiFlat.filter((p) => p.kind === 'stupefied' || p.kind === 'grabbed');
    const targetMultiPrompts = detectedMultiFlat.filter((p) => p.kind === 'targeting');
    const casterMultiEval = casterMultiPrompts.length
      ? evaluateFlatChecks(casterMultiPrompts, chosenInput?.flatChecks)
      : { outcomes: [] as FlatCheckOutcome[], casterFailed: null as FlatCheckOutcome | null, failedTargets: new Map<string, FlatCheckOutcome>(), remainingAfterCasterFail: [] as FlatCheckPrompt[] };
    if (casterMultiEval.casterFailed) {
      const failed = casterMultiEval.casterFailed;
      const failedRes = makeFlatCheckFailedResult({ id: actorId, name: this.actorName(actorId) }, 'Действие', failed, casterMultiEval.outcomes, false);
      const flatReroll: FlatCheckRerollContext = {
        failed: { id: failed.id, kind: failed.kind, dc: failed.dc, reason: failed.reason, targetId: null, targetName: null },
        remaining: [...casterMultiEval.remainingAfterCasterFail, ...targetMultiPrompts.filter((p) => chosenInput?.flatChecks?.[p.id]?.enabled !== false)],
        actionKind: 'basic-action',
        request,
        targetId: targets[0] ?? null,
        targetIds: targets,
        input: chosenInput ?? {},
      };
      const ev = this.record({ kind: 'roll', actorId, actorName: failedRes.actorName, title: failedRes.title, roll: failedRes, flatReroll }, null);
      return { ok: true, id: ev ? String(ev.id) : undefined, result: failedRes, canHeroReroll: this.canActorHeroReroll(actorId, failedRes), flatReroll };
    }

    const multiResults: PhoneRollOutcomeItem[] = [];
    const allLines: string[] = [];
    let firstUndo: UndoRecord | null | undefined = null;
    let firstTitle = 'Действие';
    for (let i = 0; i < targets.length; i++) {
      const targetId = targets[i]!;
      const tPrompt = targetMultiPrompts.find((p) => p.targetId === targetId);
      let tOutcomes: FlatCheckOutcome[] = [];
      if (tPrompt) {
        const tEval = evaluateFlatChecks([tPrompt], chosenInput?.flatChecks);
        tOutcomes = tEval.outcomes;
        const tFail = [...tEval.failedTargets.values()][0] ?? null;
        if (tFail) {
          const failedRes = makeFlatCheckFailedResult(
            { id: actorId, name: this.actorName(actorId) },
            firstTitle,
            tFail,
            [...casterMultiEval.outcomes, ...tOutcomes],
            false,
            { id: targetId, name: this.actorName(targetId) },
          );
          const itemFlatReroll: FlatCheckRerollContext = {
            failed: { ...tPrompt },
            remaining: [],
            actionKind: 'basic-action',
            request: { ...request, targetId, ...(effectiveMap !== undefined ? { map: effectiveMap } : {}) },
            targetId,
            targetIds: [targetId],
            input: { ...(chosenInput ?? {}), skipFlatChecks: true },
          };
          multiResults.push({
            targetId,
            targetName: this.actorName(targetId),
            result: failedRes,
            ...(this.canActorHeroReroll(actorId, failedRes) ? { canHeroReroll: true } : {}),
            flatReroll: itemFlatReroll,
          });
          allLines.push(`${this.actorName(targetId)}: ${failedRes.outcomeLabel}`);
          continue;
        }
      }
      const dice = chosenInput?.perTargetDice?.[targetId] ?? (i === 0 ? chosenInput?.dice : undefined);
      const targetInput: RollInput = { ...(chosenInput ?? {}), ...(dice ? { dice } : { dice: undefined }), skipFlatChecks: true };
      const singleReq: BasicActionRequest = { ...request, targetId, ...(effectiveMap !== undefined ? { map: effectiveMap } : {}) };
      const response = await engine.basicAction(actorId, singleReq, {
        interactive: false,
        input: targetInput,
        ignoreMap: options.ignoreMap,
        skipFlatChecks: true,
      });
      if (response.cancelled) return { ok: false, canceled: true };
      if (!response.ok) {
        if (!multiResults.length) return { ok: false, error: response.error };
        continue;
      }
      if (!firstUndo && response.undo) firstUndo = response.undo;
      if (response.result) {
        const combFlat = [...casterMultiEval.outcomes, ...tOutcomes];
        if (combFlat.length) response.result.flatChecks = combFlat;
        firstTitle = response.result.title || response.title || firstTitle;
        multiResults.push({
          targetId,
          targetName: this.actorName(targetId),
          result: response.result,
          ...(this.canActorHeroReroll(actorId, response.result) ? { canHeroReroll: true } : {}),
        });
        if (response.result.kind === 'check') {
          allLines.push(`${this.actorName(targetId)}: ${response.result.total}${response.result.outcomeLabel ? ` (${response.result.outcomeLabel})` : ''}`);
        }
      }
      if (response.notes?.length) {
        allLines.push(...response.notes);
      }
      if (response.bonusDamage) {
        await this.rollInlineDamage(actorId, response.bonusDamage);
      }
    }
    this.problems();
    if (!multiResults.length) return { ok: false, error: 'Действие не выполнено' };
    const primary = multiResults[0]!.result;
    const secret = primary.kind === 'check' && Boolean(primary.secret);
    const canHeroReroll = multiResults.some((item) => item.canHeroReroll);
    const name = this.actorName(actorId);
    const event = this.record(
      {
        kind: 'roll',
        actorId,
        actorName: name,
        title: `${firstTitle} (${multiResults.length} ц.)`,
        roll: primary,
        multiResults,
        ...(secret ? { secret: true } : {}),
        ...(allLines.length ? { lines: allLines } : {}),
      },
      firstUndo,
    );
    this.log.add('info', `Действие: ${name} — ${firstTitle} (${allLines.join('; ')})`);
    const multiStatSlug = request.statistic ?? request.key.split('|')[2] ?? null;
    for (const item of multiResults) {
      if (item.result.kind === 'check') {
        this.emitReactionReminders(
          engine.detectCheckReactions(actorId, item.result, { targetId: item.targetId, statistic: multiStatSlug }),
        );
      }
    }
    return { ok: true, id: event ? String(event.id) : undefined, result: primary, multiResults, secret, canHeroReroll, notes: allLines };
  }

  async useAction(
    actorId: string,
    itemId: string,
    targetIds?: string[],
    opts: { interactive?: boolean; unstableDie?: number } = {},
  ): Promise<ActionResult> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await engine.useAction(actorId, itemId, {
      ...(targetIds?.length ? { targetIds } : {}),
      interactive: opts.interactive ?? engine.interactiveFor(actorId),
      ...(typeof opts.unstableDie === 'number' ? { unstableDie: opts.unstableDie } : {}),
    });
    this.problems();
    if (response.cancelled) return { ok: false, canceled: true };
    if (!response.ok || !response.use) return { ok: false, error: response.error };
    const use = response.use;
    const name = this.actorName(actorId);
    const lines = [...(use.selfEffect ? [`+ ${use.selfEffect}`] : []), ...(use.frequency ? [`осталось: ${use.frequency}`] : []), ...(use.hint ? [use.hint] : [])];
    const event = this.record({ kind: 'action', actorId, actorName: name, title: use.name, use, lines }, response.undo);
    this.log.add('info', `Использовано: ${name} — ${use.name}`);
    const noteText = lines.length ? `${use.name}: ${lines.join(' · ')}` : use.name;
    return { ok: true, id: event ? String(event.id) : undefined, note: noteText };
  }

  /**
   * Испытание для нескольких целей: каждая цель бросает спасбросок (персонажи — с окном, существа — по настройке);
   * урон бросается один раз и применяется каждой цели по её результату.
   */
  async saveRoll(
    request: SaveRequest,
    opts: { spellInteractive?: boolean; damageInput?: RollInput | null; preSlotUndo?: UndoRecord | null } = {},
  ): Promise<ActionResult & { result?: RollResult; canHeroReroll?: boolean; flatReroll?: FlatCheckRerollContext | null }> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    let targets = [...new Set(request.targets)].filter((id) => engine.has(id));
    if (!targets.length) {
      if (opts.preSlotUndo) await engine.undo(opts.preSlotUndo);
      return { ok: false, error: 'Выбери хотя бы одну цель' };
    }
    if(request.triggeredStrikeRef) {
      const ref=request.triggeredStrikeRef;
      const parent=this.findEvent(ref.eventId);
      const effect=parent?.triggeredStrikeEffects?.find(e=>e.gear?.key===ref.key);
      if(parent?.undone || parent?.triggeredStrikeDoneIds?.includes(ref.key))return {ok:false,error:'Этот удар уже обработан или отменён'};
      if(effect?.gear?.arc && parent){
        targets=targets.filter(t=>t!==effect.targetId);
        if(!targets.length||targets.length>2)return {ok:false,error:'Выберите одну или две соседние цели'};
        for(const targetId of targets){
          const res=await engine.applySaveTargetOutcome({targetId,gearTrigger:effect,outcome:'failure'});
          if(!res.ok)return {ok:false,error:res.error};
          this.record({kind:'damage',parentId:parent.id,actorId:targetId,actorName:this.actorName(targetId),title:effect.name+' · '+res.appliedDamage?.text},res.undo);
        }
        parent.triggeredStrikeDoneIds=[...(parent.triggeredStrikeDoneIds??[]),ref.key]; this.updateEvent(parent);
        return {ok:true};
      }
    }
    // Чистые проверки сотворения заклинания (Ошеломлён, Схвачен + Манипуляция, Сокрытие для не-областных заклинаний).
    const flatNotes: string[] = [];
    let preSlotUndo: UndoRecord | null = opts.preSlotUndo ?? null;
    const source = request.spell;
    const actions = source?.actions ?? 1;
    const vitality = source ? engine.vitalityCast(source.actorId, source.spellId, source.itemCast?.spellUuid ?? null, actions, targets) : null;
    if (vitality && source) {
      if (actions !== 3 && targets.length !== 1) {
        if (preSlotUndo) await engine.undo(preSlotUndo);
        return { ok: false, error: 'За одно или два действия выбери одну цель' };
      }
      if (!vitality.damage.length && !vitality.healing.length) {
        if (preSlotUndo) await engine.undo(preSlotUndo);
        return { ok: false, error: 'Заклинание действует только на живых и нежить' };
      }
      targets = targets.filter((id) => !vitality.immune.includes(id));
      for (const id of vitality.immune) flatNotes.push(this.actorName(id) + ' — нет воздействия');
      request = { ...request, noSave: false, basic: true, statistic: 'fortitude',
        spell: { ...source, hasDamage: true, actions, variantId: 'actions:' + actions, overlayId: vitality.overlayId } };
    }
    if (source?.spendSlot && !source.itemCast && !preSlotUndo) {
      const slotInfo = await this.findSpellSlot(source.actorId, source.spellId, {
        entryId: source.entryId ?? null, rank: source.rank ?? null, slot: source.slot ?? null,
      });
      if (!slotInfo) return { ok: false, error: 'Не найдена ячейка заклинания' };
      if (!slotInfo.cantrip) {
        const used = await engine.command(source.actorId, {
          type: 'castSpell', entryId: slotInfo.entryId, spellId: source.spellId, rank: slotInfo.rank, slot: slotInfo.slot,
        }, { interactive: false });
        if (!used.ok) return { ok: false, error: used.error ?? 'Не удалось потратить ячейку' };
        preSlotUndo = used.undo ?? null;
      }
    }
    if (request.spell?.itemCast && !request.spell.itemCast.alreadySpent && !preSlotUndo && engine.has(request.spell.actorId)) {
      const shouldSpend = request.spell.spendItemCast !== undefined ? Boolean(request.spell.spendItemCast) : this.shouldAutoSpendItemSpells(request.spell.actorId);
      if (shouldSpend) {
        const consumed = await engine.consumeItemCast(request.spell.actorId, request.spell.itemCast);
        if (!consumed.ok) return { ok: false, error: consumed.error ?? 'Не удалось потратить заряд предмета' };
        preSlotUndo = consumed.undo ?? null;
        if (consumed.note) flatNotes.push(consumed.note);
      }
    }
    if (!request.skipFlatChecks && request.spell && engine.has(request.spell.actorId)) {
      const casterId = request.spell.actorId;
      const spellPrompts = request.spell.itemCast
        ? engine.detectItemCastFlatChecks(
            casterId,
            request.spell.itemCast.itemId,
            true,
            vitality && actions === 3 ? [] : targets,
            request.spell.itemCast.activationId ?? null,
            request.spell.itemCast.spellUuid,
            vitality ? actions === 3 : undefined,
          )
        : engine.detectSpellCastFlatChecks(casterId, request.spell.spellId, targets, vitality ? actions === 3 : undefined);
      if (spellPrompts.length) {
        const evalRes = evaluateFlatChecks(spellPrompts, request.flatChecks);
        for (const o of evalRes.outcomes) flatNotes.push(formatFlatCheckLine(o));
        if (evalRes.casterFailed) {
          const failed = evalRes.casterFailed;
          const failedRes = makeFlatCheckFailedResult(
            { id: casterId, name: this.actorName(casterId) },
            request.title,
            failed,
            evalRes.outcomes,
            true,
          );
          const flatReroll: FlatCheckRerollContext = {
            failed: { id: failed.id, kind: failed.kind, dc: failed.dc, reason: failed.reason, targetId: null, targetName: null },
            remaining: evalRes.remainingAfterCasterFail,
            actionKind: 'spell-save',
            targetIds: targets,
            spellSave: {
              spellId: request.spell.spellId,
              rank: request.spell.rank ?? null,
              overlayId: request.spell.overlayId ?? null,
              actions: request.spell.actions ?? null,
              variantId: request.spell.variantId ?? null,
              ...(request.spell.hasDamage !== undefined ? { hasDamage: request.spell.hasDamage } : {}),
              statistic: request.statistic,
              dc: request.dc,
              basic: request.basic,
              title: request.title,
              noSave: request.noSave,
              degreeShift: request.degreeShift ?? null,
              ...(opts.damageInput ? { damageInput: opts.damageInput } : {}),
              ...(request.spell.itemCast ? { itemCast: request.spell.itemCast } : {}),
            },
          };
          const ev = this.record(
            {
              kind: 'roll',
              actorId: casterId,
              actorName: failedRes.actorName,
              title: failedRes.title,
              roll: failedRes,
              flatReroll,
            },
            preSlotUndo ?? null,
          );
          this.log.add('info', `Заклинание сорвано чистой проверкой: ${failedRes.actorName} — ${failedRes.outcomeLabel}`);
          return {
            ok: true,
            id: ev ? String(ev.id) : undefined,
            result: failedRes,
            canHeroReroll: this.canActorHeroReroll(casterId, failedRes),
            flatReroll,
            note: failedRes.outcomeLabel ?? undefined,
          };
        }
        if (evalRes.failedTargets.size > 0) {
          const allInitialTargets = [...targets];
          const missedNames: string[] = [];
          targets = targets.filter((tid) => {
            const fail = evalRes.failedTargets.get(tid) ?? (allInitialTargets.length === 1 ? evalRes.failedTargets.get('__single__') : undefined);
            if (!fail) return true;
            missedNames.push(`${this.actorName(tid)} (${flatCheckFailureMessage(fail, true)})`);
            return false;
          });
          if (!targets.length) {
            const firstFail = [...evalRes.failedTargets.values()][0]!;
            const failedRes = makeFlatCheckFailedResult(
              { id: casterId, name: this.actorName(casterId) },
              request.title,
              firstFail,
              evalRes.outcomes,
              true,
              firstFail.targetId ? { id: firstFail.targetId, name: this.actorName(firstFail.targetId) } : null,
            );
            const flatReroll: FlatCheckRerollContext = {
              failed: {
                id: firstFail.id,
                kind: firstFail.kind,
                dc: firstFail.dc,
                reason: firstFail.reason,
                targetId: firstFail.targetId ?? allInitialTargets[0] ?? null,
                targetName: firstFail.targetName ?? (allInitialTargets[0] ? this.actorName(allInitialTargets[0]) : null),
              },
              remaining: [],
              actionKind: 'spell-save',
              targetId: firstFail.targetId ?? allInitialTargets[0] ?? null,
              targetIds: firstFail.targetId ? [firstFail.targetId] : allInitialTargets,
              spellSave: {
                spellId: request.spell.spellId,
                rank: request.spell.rank ?? null,
                overlayId: request.spell.overlayId ?? null,
                actions: request.spell.actions ?? null,
                variantId: request.spell.variantId ?? null,
                ...(request.spell.hasDamage !== undefined ? { hasDamage: request.spell.hasDamage } : {}),
                statistic: request.statistic,
                dc: request.dc,
                basic: request.basic,
                title: request.title,
                noSave: request.noSave,
                degreeShift: request.degreeShift ?? null,
                ...(opts.damageInput ? { damageInput: opts.damageInput } : {}),
                ...(request.spell.itemCast ? { itemCast: request.spell.itemCast } : {}),
              },
            };
            const ev = this.record(
              {
                kind: 'roll',
                actorId: casterId,
                actorName: failedRes.actorName,
                title: failedRes.title,
                roll: failedRes,
                flatReroll,
                lines: missedNames,
              },
              preSlotUndo ?? null,
            );
            return {
              ok: true,
              id: ev ? String(ev.id) : undefined,
              result: failedRes,
              canHeroReroll: this.canActorHeroReroll(casterId, failedRes),
              flatReroll,
              note: failedRes.outcomeLabel ?? undefined,
            };
          }
        }
      }
    }
    // Вариант заклинания без спасброска (напр. 3-действенный «Силовой дождь», лечение «Исцелением»): сразу бросаем урон/лечение по целям.
    const statistic = ['fortitude', 'reflex', 'will'].includes(request.statistic) ? request.statistic : 'reflex';
    const directDamage = Boolean(request.noSave && request.spell);
    const healing = targets.filter((tid) => directDamage || vitality?.healing.includes(tid));
    targets = targets.filter((tid) => !healing.includes(tid));
    const dc = Math.trunc(Number(request.dc));
    if (targets.length && (!Number.isFinite(dc) || dc <= 0)) {
      if (preSlotUndo) await this.engine?.undo(preSlotUndo);
      return { ok: false, error: 'Укажи сложность (КС) спасброска' };
    }
    let damageEvent = this.findEvent(request.damageEventId);
    let itemActUndo: UndoRecord | null = null;
    if (request.itemActivation && engine.has(request.itemActivation.actorId)) {
      const ia = request.itemActivation;
      const snapshot=engine.getItemActivation(ia.actorId,ia.itemId,ia.activationId);
      if(!snapshot?.save || !snapshot.ready || snapshot.exhausted)return {ok:false,error:snapshot?.readyHint??'Предмет недоступен'};
      request={...request,itemActivation:{...ia,snapshot},affliction:snapshot.save.affliction??null,statistic:snapshot.save.statistic,dc:snapshot.save.dc,basic:snapshot.save.basic};
      if (!request.skipFlatChecks) {
        const itemPrompts = engine.detectItemCastFlatChecks(ia.actorId, ia.itemId, false, targets, ia.activationId);
        if (itemPrompts.length) {
          let flatMap = request.flatChecks;
          if (!flatMap && opts.spellInteractive !== false && engine.interactiveFor(ia.actorId)) {
            const preview: RollPreview = {
              kind: 'check',
              actorId: ia.actorId,
              title: request.title,
              modifiers: [],
              total: null,
              formula: null,
              dc: null,
              dcLabel: null,
              target: targets[0] ? { id: targets[0], name: this.actorName(targets[0]) } : null,
              rollTwice: false,
              dice: [],
              flatChecks: itemPrompts,
            };
            const ans = await this.askRoll(preview);
            if (ans === null) return { ok: false, canceled: true };
            flatMap = ans.flatChecks;
          }
          const evalRes = evaluateFlatChecks(itemPrompts, flatMap);
          for (const o of evalRes.outcomes) flatNotes.push(formatFlatCheckLine(o));
          if (evalRes.casterFailed) {
            const failed = evalRes.casterFailed;
            const failedRes = makeFlatCheckFailedResult(
              { id: ia.actorId, name: this.actorName(ia.actorId) },
              request.title,
              failed,
              evalRes.outcomes,
              false,
            );
            const ev = this.record(
              {
                kind: 'roll',
                actorId: ia.actorId,
                actorName: failedRes.actorName,
                title: failedRes.title,
                roll: failedRes,
              },
              preSlotUndo,
            );
            preSlotUndo = null;
            this.log.add('info', `Активация предмета сорвана чистой проверкой: ${failedRes.actorName} — ${failedRes.outcomeLabel}`);
            return {
              ok: true,
              id: ev ? String(ev.id) : undefined,
              result: failedRes,
              canHeroReroll: false,
              note: failedRes.outcomeLabel ?? undefined,
            };
          }
          if (evalRes.failedTargets.size > 0) {
            const allInitialTargets = [...targets];
            const missedNames: string[] = [];
            targets = targets.filter((tid) => {
              const fail = evalRes.failedTargets.get(tid) ?? (allInitialTargets.length === 1 ? evalRes.failedTargets.get('__single__') : undefined);
              if (!fail) return true;
              missedNames.push(`${this.actorName(tid)} (${flatCheckFailureMessage(fail, true)})`);
              return false;
            });
            if (!targets.length) {
              const firstFail = [...evalRes.failedTargets.values()][0]!;
              const failedRes = makeFlatCheckFailedResult(
                { id: ia.actorId, name: this.actorName(ia.actorId) },
                request.title,
                firstFail,
                evalRes.outcomes,
                false,
                firstFail.targetId ? { id: firstFail.targetId, name: this.actorName(firstFail.targetId) } : null,
              );
              const ev = this.record(
                {
                  kind: 'roll',
                  actorId: ia.actorId,
                  actorName: failedRes.actorName,
                  title: failedRes.title,
                  roll: failedRes,
                  lines: missedNames,
                },
                preSlotUndo,
              );
              preSlotUndo = null;
              return {
                ok: true,
                id: ev ? String(ev.id) : undefined,
                result: failedRes,
                canHeroReroll: false,
                note: failedRes.outcomeLabel ?? undefined,
              };
            }
          }
        }
      }
      const actRes = await engine.command(
        ia.actorId,
        { type: 'activateItem', itemId: ia.itemId, activationId: ia.activationId },
        {
          interactive: opts.damageInput ? false : opts.spellInteractive === false ? false : engine.interactiveFor(ia.actorId),
          ...(opts.damageInput ? { input: opts.damageInput } : {}),
        },
      );
      if (actRes.cancelled) {
        if (preSlotUndo) await this.engine?.undo(preSlotUndo);
        return { ok: false, canceled: true };
      }
      if (!actRes.ok) {
        if (preSlotUndo) await this.engine?.undo(preSlotUndo);
        return { ok: false, error: actRes.error ?? 'Активация предмета не выполнена' };
      }
      itemActUndo = actRes.undo ?? null;
      if (actRes.note) flatNotes.push(actRes.note);
      if (!damageEvent && actRes.rollResult?.kind === 'damage') {
        const dmgEv = this.record(
          {
            kind: 'roll',
            actorId: ia.actorId,
            actorName: this.actorName(ia.actorId),
            title: actRes.rollResult.title || request.title,
            roll: actRes.rollResult,
          },
          null,
        );
        damageEvent = dmgEv ?? null;
      }
    }
    if (!damageEvent && request.spell && request.spell.hasDamage !== false && engine.has(request.spell.actorId) && engine.spellNeedsInitialRoll(request.spell.actorId, request.spell.spellId, request.spell.itemCast?.spellUuid)) {
      const rolled = await this.roll(
        request.spell.actorId,
        {
          kind: 'spell-damage',
          spellId: request.spell.spellId,
          rank: request.spell.rank ?? null,
          overlayId: request.spell.overlayId ?? null,
          actions: request.spell.actions ?? null,
          variantId: request.spell.variantId ?? null,
          ...(request.spell.itemCast ? { itemCast: request.spell.itemCast } : {}),
        },
        opts.damageInput
          ? { interactive: false, input: { ...opts.damageInput, skipFlatChecks: true }, hideVariants: true, spendSlot: false }
          : opts.spellInteractive === false
            ? { interactive: false, input: { skipFlatChecks: true }, hideVariants: true, spendSlot: false }
            : { hideVariants: true, spendSlot: false },
      );
      if (rolled.cancelled || !rolled.ok) {
        if (itemActUndo) await this.engine?.undo(itemActUndo);
        if (preSlotUndo) await this.engine?.undo(preSlotUndo);
        if (rolled.cancelled) return { ok: false, canceled: true };
        return { ok: false, error: rolled.error ?? 'Бросок урона не состоялся' };
      }
      damageEvent = this.findEvent(rolled.eventId);
    }
    if (!damageEvent && request.npcAura && engine.has(request.npcAura.sourceActorId)) {
      const auraSpec = engine.getNpcAuraSpec(request.npcAura.sourceActorId, request.npcAura.actionId);
      if (auraSpec?.npcSave.damageFormula) {
        const dmgRes = await engine.roll(
          request.npcAura.sourceActorId,
          {
            kind: 'inline-damage',
            formula: auraSpec.npcSave.damageFormula,
            types: auraSpec.npcSave.damageTypes,
            title: `${request.title}: урон`,
            targetId: null,
          },
          {
            interactive: opts.damageInput ? false : opts.spellInteractive === false ? false : engine.interactiveFor(request.npcAura.sourceActorId),
            ...(opts.damageInput ? { input: opts.damageInput } : {}),
            ignoreMap: true,
            skipFlatChecks: true,
          },
        );
        if (dmgRes.cancelled) {
          if (itemActUndo) await this.engine?.undo(itemActUndo);
          if (preSlotUndo) await this.engine?.undo(preSlotUndo);
          return { ok: false, canceled: true };
        }
        if (dmgRes.ok && dmgRes.result?.kind === 'damage') {
          damageEvent = this.record(
            {
              kind: 'roll',
              actorId: request.npcAura.sourceActorId,
              actorName: this.actorName(request.npcAura.sourceActorId),
              title: dmgRes.result.title || `${request.title}: урон`,
              roll: dmgRes.result,
            },
            null,
          );
        }
      }
    }
    const damage = damageEvent?.roll?.kind === 'damage' ? damageEvent.roll : null;
    const originId = request.originId && engine.has(request.originId) ? request.originId : (request.spell?.actorId ?? request.npcAura?.sourceActorId ?? damageEvent?.actorId ?? null);
    const group: SaveGroup = {
      statistic,
      label: SAVE_LABELS[statistic] ?? statistic,
      dc,
      basic: Boolean(request.basic),
      originId,
      originName: originId ? this.actorName(originId) : null,
      damageMessageId: damage?.messageId ?? null,
      damageTotal: damage?.total ?? null,
      damageEventId: damageEvent?.id ?? null,
      targets: [],
    };

    const dedupRollTitle = this.saveTitleFor(request, group.label);

    const incapRank =
      request.spell && engine.has(request.spell.actorId)
        ? engine.spellIncapacitationRank(request.spell.actorId, request.spell.spellId, request.spell.rank ?? null, request.spell.itemCast?.spellUuid ?? null)
        : null;
    const npcIncapLevel =
      request.npcAction && engine.has(request.npcAction.actorId)
        ? engine.npcActionIncapacitationLevel(request.npcAction.actorId, request.npcAction.actionId)
        : request.itemActivation?.snapshot?.incapacitationLevel ??
          (request.triggeredStrikeRef?this.findEvent(request.triggeredStrikeRef.eventId)?.triggeredStrikeEffects?.find(x=>x.gear?.key===request.triggeredStrikeRef?.key)?.gear?.incapacitationLevel:null)??null;
    const spellSlug = (() => {
      if (!request.spell || !engine.has(request.spell.actorId)) return null;
      const src = engine.source(request.spell.actorId) as Json;
      const items = Array.isArray(src['items']) ? (src['items'] as Json[]) : [];
      const found = items.find((it) => it?.['_id'] === request.spell?.spellId);
      const sys = (found?.['system'] ?? {}) as Json;
      const slug = String(sys['slug'] ?? found?.['slug'] ?? '').toLowerCase();
      return slug || null;
    })();
    const damageMultipliers =
      request.spell && engine.has(request.spell.actorId)
        ? engine.spellSaveDamageMultipliers(request.spell.actorId, request.spell.spellId, request.spell.rank ?? null, {
            overlayId: request.spell.overlayId ?? null,
            variantId: request.spell.variantId ?? null,
            spellUuid: request.spell.itemCast?.spellUuid ?? null,
          })
        : null;
    if (damageMultipliers) group.damageMultipliers = damageMultipliers;

    // Единое живое окно спасбросков для ВСЕХ испытаний (и с телефонами, и только по NPC).
    const sessionId = `save-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    const sess: NonNullable<EngineService['activeSaveSession']> = {
      id: sessionId,
      request,
      group,
      damageEvent,
      preSlotUndo,
      itemActUndo,
      heroPointUndos: [],
      flatNotes,
      incapRank,
      npcIncapLevel,
      spellSlug,
      damageMultipliers,
      saveAskIds: new Map(),
      deviceByActor: new Map(),
      heroRerolled: new Set(),
      phoneWaiting: new Set(),
      phoneCancelled: new Set(),
      resolve: () => undefined,
      settled: false,
    };
    for (const targetId of targets) {
      group.targets.push({
        actorId: targetId,
        name: this.actorName(targetId),
        result: null,
        error: null,
        applied: null,
      });
    }
    for (const actorId of healing) {
      group.targets.push({ actorId, name: this.actorName(actorId), ...(directDamage ? { directDamage: true } : { healing: true }), result: null, error: null, applied: null });
    }
    this.activeSaveSession = sess;
    if (!targets.length) return this.finalizeActiveSaveSession(sess);

    return await new Promise<ActionResult>((resolveFinal) => {
      sess.resolve = resolveFinal;
      void (async () => {
        // 1. Для онлайн-игроков рассылаем запросы на телефоны.
        for (const targetId of targets) {
          const dev = this.phoneBridge?.onlineDeviceForActor(targetId);
          if (!dev) continue;
          const askId = this.pendingPhoneRolls.newAskId('save');
          sess.saveAskIds.set(targetId, askId);
          sess.deviceByActor.set(targetId, dev.deviceId);
          sess.phoneWaiting.add(targetId);
          await this.sendSaveAskToPhone(sess, targetId, dev.deviceId, askId, dedupRollTitle);
        }
        this.emitSaveSessionState(sess);

        // 2. Все NPC и офлайн-персонажи бросают сразу (без ожидания телефонов).
        for (const targetId of targets) {
          if (sess.settled) return;
          if (sess.deviceByActor.has(targetId)) continue;
          await this.rollSaveTargetForSession(sess, targetId, undefined, true, dedupRollTitle);
        }
        this.emitSaveSessionState(sess);
      })();
    });
  }

  private itemSaveOptions(request:SaveRequest):string[]{
    const traits=new Set(request.itemActivation?.snapshot?.traits??[]);
    if(request.affliction)traits.add('affliction');
    if(request.affliction)traits.add(request.affliction.kind==='drug'?'poison':request.affliction.kind);
    return [...traits].map(t=>'item:trait:'+t);
  }

  private saveTitleFor(request: SaveRequest, label: string): string {
    const t = request.title.trim();
    const l = label.trim();
    if (!t || t.toLowerCase() === l.toLowerCase()) return l;
    if (t.toLowerCase().startsWith(`${l.toLowerCase()}:`)) return t;
    return `${l}: ${t}`;
  }

  private async sendSaveAskToPhone(
    sess: NonNullable<typeof this.activeSaveSession>,
    targetId: string,
    deviceId: string,
    askId: string,
    titleOverride?: string,
  ): Promise<void> {
    if (!this.engine || !this.phoneBridge) return;
    const rollTitle = titleOverride ?? this.saveTitleFor(sess.request, sess.group.label);
    const preview = await this.engine.previewRoll(
      targetId,
      { kind: 'check', extraRollOptions:this.itemSaveOptions(sess.request), statistic: sess.group.statistic, dc: sess.group.dc, originId: sess.group.originId, title: rollTitle },
      { ignoreMap: true },
    );
    if (sess.settled || sess.saveAskIds.get(targetId) !== askId) return;
    if (!preview) {
      sess.saveAskIds.delete(targetId);
      sess.phoneWaiting.delete(targetId);
      await this.rollSaveTargetForSession(sess, targetId, undefined, true, rollTitle);
      return;
    }
    const masked = this.phoneBridge.maskPreview(preview, targetId, sess.group.originId ? [sess.group.originId] : [], { dcEditable: false });
    this.phoneBridge.sendGmRollAsk(deviceId, {
      askId,
      actorId: targetId,
      actorName: this.actorName(targetId),
      kind: 'save',
      preview: masked,
      sourceTitle: sess.request.title,
    });
  }

  private handleSaveSessionPhoneAnswer(askId: string, deviceId: string, input: RollInput | null): boolean {
    const sess = this.activeSaveSession;
    if (!sess || sess.settled) return false;
    let matchedActorId: string | null = null;
    for (const [actorId, aId] of sess.saveAskIds) {
      if (aId === askId) {
        matchedActorId = actorId;
        break;
      }
    }
    if (!matchedActorId || !sess.phoneWaiting.has(matchedActorId)) return false;
    const expectedDev = sess.deviceByActor.get(matchedActorId);
    if (expectedDev && deviceId && expectedDev !== deviceId) return false;
    if (input === null) {
      sess.phoneCancelled.add(matchedActorId);
      this.emitSaveSessionState(sess);
      return true;
    }
    sess.phoneWaiting.delete(matchedActorId);
    sess.phoneCancelled.delete(matchedActorId);
    void this.rollSaveTargetForSession(sess, matchedActorId, input, false).then(() => {
      const row = sess.group.targets.find((t) => t.actorId === matchedActorId);
      if (row?.result) {
        const checkReq: RollRequest = {
          kind: 'check',
          statistic: sess.group.statistic,
          extraRollOptions:this.itemSaveOptions(sess.request),
          dc: sess.group.dc,
          originId: sess.group.originId,
          title: this.saveTitleFor(sess.request, sess.group.label),
        };
        this.emitGmRollResult(matchedActorId!, askId, row.result, {
          kind: 'save',
          request: checkReq,
          saveSessionId: sess.id,
        });
      }
      this.emitSaveSessionState(sess);
    });
    return true;
  }

  private adjustSaveOutcome(
    sess: NonNullable<typeof this.activeSaveSession>,
    targetId: string,
    checkResultVal: CheckResult | null,
  ): void {
    if (!checkResultVal || !checkResultVal.outcome || !this.engine) return;
    const order: Outcome[] = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
    const outcomeLabels: Record<Outcome, string> = {
      criticalFailure: 'Критический провал',
      failure: 'Провал',
      success: 'Успех',
      criticalSuccess: 'Критический успех',
    };
    if (typeof sess.request.degreeShift === 'number' && sess.request.degreeShift !== 0) {
      const oldIdx = order.indexOf(checkResultVal.outcome);
      const nextIdx = Math.max(0, Math.min(order.length - 1, oldIdx + Math.trunc(sess.request.degreeShift)));
      if (nextIdx !== oldIdx) {
        checkResultVal.unadjustedOutcome = checkResultVal.unadjustedOutcome ?? checkResultVal.outcome;
        checkResultVal.outcome = order[nextIdx]!;
        checkResultVal.outcomeLabel = outcomeLabels[checkResultVal.outcome];
        checkResultVal.notes = [
          ...(checkResultVal.notes ?? []),
          {
            title: sess.request.title,
            text: sess.request.degreeShift > 0 ? 'Степень успеха повышена на 1 (вариант за 1 действие)' : 'Степень успеха понижена на 1',
          },
        ];
      }
    }
    const targetLevel = this.engine.actorLevel(targetId);
    if (sess.incapRank !== null && targetLevel > sess.incapRank * 2) {
      const oldIdx = order.indexOf(checkResultVal.outcome);
      const nextIdx = Math.min(order.length - 1, oldIdx + 1);
      if (nextIdx !== oldIdx) {
        checkResultVal.unadjustedOutcome = checkResultVal.unadjustedOutcome ?? checkResultVal.outcome;
        checkResultVal.outcome = order[nextIdx]!;
        checkResultVal.outcomeLabel = outcomeLabels[checkResultVal.outcome];
      }
      checkResultVal.notes = [
        ...(checkResultVal.notes ?? []),
        { title: 'Недееспособность', text: `Уровень цели (${targetLevel}) > ${sess.incapRank * 2}: степень успеха повышена на 1` },
      ];
    } else if (sess.npcIncapLevel !== null && targetLevel > sess.npcIncapLevel) {
      const oldIdx = order.indexOf(checkResultVal.outcome);
      const nextIdx = Math.min(order.length - 1, oldIdx + 1);
      if (nextIdx !== oldIdx) {
        checkResultVal.unadjustedOutcome = checkResultVal.unadjustedOutcome ?? checkResultVal.outcome;
        checkResultVal.outcome = order[nextIdx]!;
        checkResultVal.outcomeLabel = outcomeLabels[checkResultVal.outcome];
      }
      checkResultVal.notes = [
        ...(checkResultVal.notes ?? []),
        { title: 'Недееспособность', text: `Уровень цели (${targetLevel}) > ${sess.npcIncapLevel}: степень успеха повышена на 1` },
      ];
    }
  }

  private async rollSaveTargetForSession(
    sess: NonNullable<typeof this.activeSaveSession>,
    targetId: string,
    input: RollInput | undefined,
    fromGm: boolean,
    titleOverride?: string,
  ): Promise<void> {
    if (!this.engine || sess.settled) return;
    const row = sess.group.targets.find((t) => t.actorId === targetId);
    if (!row) return;
    const checkReq: RollRequest = {
      kind: 'check',
      statistic: sess.group.statistic,
      extraRollOptions:this.itemSaveOptions(sess.request),
      dc: sess.group.dc,
      originId: sess.group.originId,
      title: titleOverride ?? this.saveTitleFor(sess.request, sess.group.label),
    };
    const response =
      input !== undefined
        ? await this.engine.roll(targetId, checkReq, { input, interactive: false, ignoreMap: true })
        : await this.engine.roll(targetId, checkReq, { interactive: fromGm ? this.engine.interactiveFor(targetId) : false, ignoreMap: true });
    const checkResultVal = response.ok && response.result?.kind === 'check' ? response.result : null;
    this.adjustSaveOutcome(sess, targetId, checkResultVal);
    row.result = checkResultVal;
    row.error = response.cancelled ? 'бросок отменён' : response.ok ? null : (response.error ?? 'бросок не состоялся');
    this.emitSaveSessionState(sess);
  }

  private emitSaveSessionState(sess: NonNullable<typeof this.activeSaveSession>): void {
    if (sess.settled || !this.engine) {
      this.pushWaitingRolls(null);
      return;
    }
    const items: import('../shared/types').WaitingRollItem[] = sess.group.targets.map((t) => {
      const isPhone = sess.saveAskIds.has(t.actorId);
      const isWaiting = sess.phoneWaiting.has(t.actorId) || (!t.healing && !t.result && !t.error);
      const isCancelled = sess.phoneCancelled.has(t.actorId);
      const outcome = t.result?.outcome ?? null;
      let projectedDamage: string | null = null;
      let projectedEffects: string[] = [];
      if (outcome) {
        if (sess.group.damageMessageId && sess.group.damageTotal !== null) {
          const mult = spellSaveDamageMultiplier(sess.spellSlug, sess.group.basic, outcome, sess.damageMultipliers);
          if (mult <= 0) projectedDamage = 'без урона';
          else if (mult === 0.5) projectedDamage = `${Math.floor(sess.group.damageTotal * 0.5)} (половина)`;
          else if (mult === 2) projectedDamage = `${sess.group.damageTotal * 2} (двойной)`;
          else projectedDamage = `${sess.group.damageTotal} урона`;
        }
        projectedEffects = this.engine!.previewSaveTargetOutcome({
          targetId: t.actorId,
          outcome,
          spell: sess.request.spell
            ? {
                actorId: sess.request.spell.actorId,
                spellId: sess.request.spell.spellId,
                rank: sess.request.spell.rank ?? 1,
                overlayId: sess.request.spell.overlayId,
                variantId: sess.request.spell.variantId,
                itemCast: sess.request.spell.itemCast,
              }
            : null,
          itemActivation: sess.request.itemActivation ?? null,
          npcAction: sess.request.npcAction ?? null,
          npcAura: sess.request.npcAura ?? null,
          affliction: sess.request.affliction ?? null,
        });
      }
      return {
        askId: sess.saveAskIds.get(t.actorId) ?? `gm-${t.actorId}`,
        actorId: t.actorId,
        actorName: t.name,
        kind: 'save',
        label: this.saveTitleFor(sess.request, sess.group.label),
        status: isCancelled ? 'cancelled' : isWaiting ? 'waiting' : 'done',
        source: isPhone ? 'phone' : 'gm',
        total: t.result?.total ?? null,
        die: t.result?.die ?? null,
        modifier: t.result?.totalModifier ?? null,
        outcome,
        outcomeLabel: t.result?.outcomeLabel ?? null,
        heroRerolled: Boolean(t.heroRerolled || sess.heroRerolled.has(t.actorId)),
        projectedDamage,
        projectedEffects,
        canGmReroll: !t.healing && !isWaiting && !isPhone,
        summary: t.healing ? 'Лечение ' + sess.group.damageTotal + ' ОЗ без спасброска' : isCancelled ? 'отмена на телефоне' : isWaiting ? null : (t.result?.outcomeLabel ?? t.error ?? 'готово'),
      };
    });
    const phase: 'rolling' | 'ready' =
      sess.phoneWaiting.size > 0 ||
      sess.group.targets.some((t) => !t.healing && !t.result && !t.error)
        ? 'rolling'
        : 'ready';
    this.pushWaitingRolls({
      title: `Испытание: ${sess.request.title}`,
      mode: 'save-confirm',
      phase,
      saveSummary: {
        statistic: sess.group.statistic,
        label: sess.group.label,
        dc: sess.group.dc,
        basic: sess.group.basic,
        damageTotal: sess.group.damageTotal,
      },
      items,
    });
  }

  private async cancelActiveSaveSession(): Promise<void> {
    const sess = this.activeSaveSession;
    if (!sess || sess.settled) return;
    sess.settled = true;
    this.activeSaveSession = null;
    for (const [actorId, askId] of sess.saveAskIds) {
      this.phoneBridge?.sendGmRollCancel(sess.deviceByActor.get(actorId) ?? '', askId, 'cancelled');
    }
    if (this.engine) {
      for (let i = sess.heroPointUndos.length - 1; i >= 0; i--) {
        await this.engine.undo(sess.heroPointUndos[i]!);
      }
      if (sess.itemActUndo) await this.engine.undo(sess.itemActUndo);
      if (sess.preSlotUndo) await this.engine.undo(sess.preSlotUndo);
    }
    this.pushWaitingRolls(null);
    this.pushSoon();
    sess.resolve({ ok: false, canceled: true });
  }

  private async finalizeActiveSaveSession(sess: NonNullable<typeof this.activeSaveSession>): Promise<ActionResult> {
    if (!this.engine || sess.settled) return { ok: false, error: 'Сессия спасброска уже закрыта' };
    const engine = this.engine;
    sess.settled = true;
    this.activeSaveSession = null;
    // Закрываем активные кнопки переброса на телефонах.
    for (const [actorId, askId] of sess.saveAskIds) {
      this.phoneBridge?.sendGmRollCancel(sess.deviceByActor.get(actorId) ?? '', askId, 'completed');
    }
    this.pushWaitingRolls(null);

    const request = sess.request;
    const group = sess.group;
    const flatNotes = [...sess.flatNotes];
    const casterUndo = mergeUndos(sess.preSlotUndo, sess.itemActUndo, ...sess.heroPointUndos);
    const parentEvent = this.record(
      {
        kind: 'save',
        actorId: group.originId,
        actorName: group.originName ?? '',
        title: group.targets.every((t) => t.healing || t.directDamage) ? request.title : 'Испытание: ' + request.title,
        save: group,
        parentId: request.triggeredStrikeRef?.eventId ?? sess.damageEvent?.id ?? null,
        lines: flatNotes,
      },
      casterUndo,
    );

    const parentDmgRoll = sess.damageEvent?.roll?.kind === 'damage' ? sess.damageEvent.roll : null;
    const dmgTypes = parentDmgRoll ? parentDmgRoll.instances.map((i) => i.type) : [];
    const fromSpellOrMagic = Boolean(request.spell || parentDmgRoll?.isSpell);

    for (const t of group.targets) {
      const outcome = t.result?.outcome;
      if ((t.healing || t.directDamage) && group.damageMessageId) {
        const restored = await engine.applyDamage({ targetId: t.actorId, messageId: group.damageMessageId, heal: Boolean(t.healing) });
        if (!restored.ok || !restored.result) {
          flatNotes.push(t.name + ' — ' + (restored.error ?? 'не удалось изменить ОЗ'));
          continue;
        }
        const hp = restored.result;
        const text = t.name + (t.healing ? ' — лечение ' : ' — урон ') + Math.abs(hp.applied) + ' ОЗ';
        const child = this.record({ kind: 'save-target', actorId: t.actorId, actorName: t.name, title: text,
          parentId: parentEvent?.id ?? null, applied: appliedView(hp) }, restored.undo ?? null);
        t.outcomeEventId = child?.id ?? null;
        t.applied = { text, applied: hp.applied, eventId: child?.id ?? 0, dying: hp.dying };
        flatNotes.push(text);
        continue;
      }
      if (!outcome) continue;
      const mult = group.damageMessageId ? spellSaveDamageMultiplier(sess.spellSlug, group.basic, outcome, sess.damageMultipliers) : 0;
      const dmgReq: ApplyDamageRequest | null =
        group.damageMessageId && mult > 0
          ? {
              targetId: t.actorId,
              messageId: group.damageMessageId,
              multiplier: mult,
              critical: outcome === 'criticalFailure',
            }
          : null;
      const appliedTarget = await engine.applySaveTargetOutcome({
        targetId: t.actorId,
        outcome,
        damage: dmgReq,
        casterDc: group.dc,
        spell: request.spell
          ? {
              actorId: request.spell.actorId,
              spellId: request.spell.spellId,
              rank: request.spell.rank ?? 1,
              overlayId: request.spell.overlayId,
              variantId: request.spell.variantId,
              itemCast: request.spell.itemCast,
            }
          : null,
        itemActivation: request.itemActivation ?? null,
        gearTrigger:request.triggeredStrikeRef?this.findEvent(request.triggeredStrikeRef.eventId)?.triggeredStrikeEffects?.find(e=>e.gear?.key===request.triggeredStrikeRef?.key) : null,
        npcAction: request.npcAction ?? null,
        npcAura: request.npcAura ?? null,
        affliction: request.affliction ?? null,
      });
      if (appliedTarget.ok) {
        const dmg = appliedTarget.appliedDamage;
        const hasChange = Boolean(dmg || appliedTarget.effectNotes.length);
        if (hasChange && appliedTarget.undo && parentEvent) {
          const childTitleParts: string[] = [];
          if (dmg?.text) childTitleParts.push(dmg.text);
          if (appliedTarget.effectNotes.length) childTitleParts.push(appliedTarget.effectNotes.join(', '));
          const childEv = this.record(
            {
              kind: 'save-target',
              actorId: t.actorId,
              actorName: t.name,
              title: `${request.title}: ${childTitleParts.join(' · ') || 'последствия'}`,
              parentId: parentEvent.id,
              ...(dmg ? { applied: appliedView(dmg) } : {}),
              lines: appliedTarget.effectNotes,
            },
            appliedTarget.undo,
          );
          t.outcomeEventId = childEv?.id ?? null;
          t.undone = false;
        }
        if (dmg) {
          t.applied = {
            text: dmg.text || (dmg.applied < 0 ? `Лечение ${-dmg.applied}` : `Урон ${dmg.applied}`),
            applied: dmg.applied,
            eventId: t.outcomeEventId ?? 0,
            dying: dmg.dying,
          };
          if (dmg.deathAbilities?.length) t.deathAbilities = dmg.deathAbilities;
          this.emitReactionReminders(
            engine.detectDamageReactions(t.actorId, dmg, {
              damageTypes: dmgTypes,
              fromSpellOrMagic,
              fromPersistent: false,
            }),
          );
        }
        if (appliedTarget.effectNotes.length) {
          t.effectsApplied = appliedTarget.effectNotes;
          flatNotes.push(`${t.name}: ${appliedTarget.effectNotes.join(', ')}`);
        }
      } else if (appliedTarget.error) {
        flatNotes.push(`${t.name}: ошибка — ${appliedTarget.error}`);
      }
    }

    if (parentEvent) {
      parentEvent.save = group;
      parentEvent.lines = flatNotes;
      this.updateEvent(parentEvent);
    }
    this.problems();
    const anyRolled = group.targets.some((t) => Boolean(t.result));
    if (anyRolled && request.triggeredStrikeRef) {
      const dmgEv = this.findEvent(request.triggeredStrikeRef.eventId);
      if (dmgEv && !dmgEv.undone && !(dmgEv.triggeredStrikeDoneIds ?? []).includes(request.triggeredStrikeRef.key)) {
        dmgEv.triggeredStrikeDoneIds = [...(dmgEv.triggeredStrikeDoneIds ?? []), request.triggeredStrikeRef.key];
        this.updateEvent(dmgEv);
      }
    }
    if (anyRolled && request.turnItemRef) {
      const turnEv = this.findEvent(request.turnItemRef.eventId);
      if (turnEv && !turnEv.undone && !(turnEv.doneItems ?? []).includes(request.turnItemRef.index)) {
        turnEv.doneItems = [...(turnEv.doneItems ?? []), request.turnItemRef.index];
        this.updateEvent(turnEv);
      }
    }
    if (anyRolled && request.npcAura) {
      const rolledTargetIds = new Set(group.targets.filter((t) => Boolean(t.result)).map((t) => t.actorId));
      const lastTurnEv = [...this.allJournal].reverse().find((ev) => ev.kind === 'turn' && !ev.undone && ev.report);
      if (lastTurnEv?.report) {
        let changed = false;
        const done = new Set(lastTurnEv.doneItems ?? []);
        lastTurnEv.report.items.forEach((it, idx) => {
          if (
            it.action?.type === 'aura-save' &&
            it.action.sourceActorId === request.npcAura!.sourceActorId &&
            it.action.actionId === request.npcAura!.actionId &&
            rolledTargetIds.has(it.action.targetId) &&
            !done.has(idx)
          ) {
            done.add(idx);
            changed = true;
          }
        });
        if (changed) {
          lastTurnEv.doneItems = [...done];
          this.updateEvent(lastTurnEv);
        }
      }
    }
    this.log.add('info', `Испытание «${request.title}»: ${group.targets.map((target) => `${target.name} ${target.result?.total ?? '—'} (${target.result?.outcomeLabel ?? target.error})`).join(', ')}`);
    for (const t of group.targets) {
      if (t.result?.kind === 'check') {
        this.emitReactionReminders(engine.detectCheckReactions(t.actorId, t.result, { saveLabel: group.label }));
      }
    }
    const res: ActionResult = {
      ok: true,
      id: parentEvent ? String(parentEvent.id) : undefined,
      ...(flatNotes.length ? { note: flatNotes.join(' · ') } : {}),
    };
    sess.resolve(res);
    return res;
  }

  /**
   * Заклинание по области без спасброска («Гимн отваги»): готовый эффект заклинания получают союзники
   * заклинателя в области — одной записью журнала, отменяется целиком.
   */
  async spellEffect(casterId: string, spellId: string, insideIds: string[], rank: number | null, side: 'allies' | 'enemies' | 'all' | 'auto'): Promise<ActionResult> {
    const engine = await this.ready();
    if (!engine.has(casterId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const prompts = engine.detectSpellCastFlatChecks(casterId, spellId, [], true);
    if (prompts.length) {
      let flatInput: FlatCheckInputMap | undefined;
      if (engine.interactiveFor(casterId)) {
        const preview: RollPreview = {
          kind: 'check',
          actorId: casterId,
          title: 'Эффект заклинания',
          modifiers: [],
          total: null,
          formula: null,
          dc: null,
          dcLabel: null,
          target: null,
          rollTwice: false,
          dice: [],
          flatChecks: prompts,
        };
        const ans = await this.askRoll(preview);
        if (ans === null) return { ok: false, canceled: true };
        flatInput = ans.flatChecks;
      }
      const evaluated = evaluateFlatChecks(prompts, flatInput);
      if (evaluated.casterFailed) {
        const failedRes = makeFlatCheckFailedResult(
          { id: casterId, name: this.actorName(casterId) },
          'Эффект заклинания',
          evaluated.casterFailed,
          evaluated.outcomes,
          true,
        );
        const ev = this.record({ kind: 'roll', actorId: casterId, actorName: failedRes.actorName, title: failedRes.title, roll: failedRes }, null);
        return { ok: true, id: ev ? String(ev.id) : undefined, note: failedRes.outcomeLabel ?? 'Заклинание сорвано' };
      }
    }
    const response = await engine.spellAreaEffect(casterId, spellId, insideIds, rank, side);
    this.problems();
    if (!response.ok) {
      this.log.add('warn', `Эффект заклинания не наложен: ${response.error}`);
      return { ok: false, error: response.error };
    }
    const targets = response.targets ?? [];
    const chosen = response.side ?? (side === 'auto' ? 'allies' : side);
    const whom = chosen === 'enemies' ? 'врагов' : chosen === 'all' ? 'существ' : chosen === 'self' ? 'заклинателя' : 'союзников';
    if (!targets.length) return { ok: true, error: `«${response.spell}»: в области нет ${whom} — эффект никому не достался.` };
    const name = this.actorName(casterId);
    const lines = [`+ ${response.effect}: ${targets.join(', ')}`, ...(response.aura ? ['Дальше действует аура: кто вошёл в неё — получает эффект, кто вышел — теряет.'] : [])];
    const event = this.record({ kind: 'action', actorId: casterId, actorName: name, title: `${response.spell}: эффект`, lines }, response.undo);
    this.log.add('info', `Эффект заклинания: ${name} — ${response.spell}: ${targets.join(', ')}`);
    return { ok: true, id: event ? String(event.id) : undefined };
  }

  /** Активные эффекты и недуги цели, которым можно противодействовать (Блок 4.3). */
  /**
   * Единый прямой запуск заклинания без броска атаки/спасброска (эффекты, превращения, TempHP, выборы,
   * Incarnate, сюжетные заклинания с подсказкой для стола) — с записью в журнал и полным Undo.
   */
  async castSpellDirect(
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
  ): Promise<ActionResult & { eventId?: number }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    if (!params.skipFlatChecks && (params.itemCast || params.spellId)) {
      const prompts = params.itemCast
        ? engine.detectItemCastFlatChecks(
            actorId,
            params.itemCast.itemId,
            true,
            params.targetIds ?? [],
            params.itemCast.activationId ?? null,
            params.itemCast.spellUuid,
          )
        : params.spellId
          ? engine.detectSpellCastFlatChecks(actorId, params.spellId, params.targetIds ?? [])
          : [];
      if (prompts.length) {
        let flatInput = params.flatChecks;
        if (!flatInput && engine.interactiveFor(actorId)) {
          const preview: RollPreview = {
            kind: 'check',
            actorId,
            title: params.spellName ? `Сотворение: ${params.spellName}` : 'Сотворение заклинания',
            modifiers: [],
            total: null,
            formula: null,
            dc: null,
            dcLabel: null,
            target: null,
            rollTwice: false,
            dice: [],
            flatChecks: prompts,
          };
          const ans = await this.askRoll(preview);
          if (ans === null) return { ok: false, canceled: true };
          flatInput = ans.flatChecks;
        }
        const evaluated = evaluateFlatChecks(prompts, flatInput);
        const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
        if (failed) {
          let spendUndo: UndoRecord | null = null;
          if (params.spendSlot !== false && !params.itemCast?.alreadySpent) {
            if (params.itemCast) {
              const consumed = await engine.consumeItemCast(actorId, params.itemCast);
              spendUndo = consumed.undo ?? null;
            } else if (params.entryId && params.spellId) {
              const spent = await engine.command(
                actorId,
                { type: 'castSpell', entryId: params.entryId, spellId: params.spellId, rank: params.rank ?? 1, slot: params.slot ?? null },
                { interactive: false },
              );
              spendUndo = spent.undo ?? null;
            }
          }
          const failedRes = makeFlatCheckFailedResult(
            { id: actorId, name: this.actorName(actorId) },
            params.spellName ? `Сотворение: ${params.spellName}` : 'Сотворение заклинания',
            failed,
            evaluated.outcomes,
            true,
          );
          const ev = this.record(
            { kind: 'roll', actorId, actorName: failedRes.actorName, title: failedRes.title, roll: failedRes },
            spendUndo,
          );
          this.problems();
          this.pushSoon();
          return { ok: true, note: failedRes.outcomeLabel ?? 'Заклинание сорвано чистой проверкой', ...(ev ? { eventId: ev.id } : {}) };
        }
      }
    }
    const res = await engine.applySpellDirect(actorId, params);
    if (res.cancelled) return { ok: false, canceled: true };
    if (!res.ok) return { ok: false, error: res.error ?? 'Не удалось сотворить заклинание' };
    const label = params.spellName ?? 'Заклинание';
    const title = `Сотворено: ${label}`;
    const lines = [...res.notes];
    if (res.tabletopHint) lines.push(`За столом: ${res.tabletopHint}`);
    const ev = this.record(
      {
        kind: 'command',
        actorId,
        actorName: this.actorName(actorId),
        title,
        lines,
      },
      res.undo ?? undefined,
    );
    this.log.add('info', `${this.actorName(actorId)}: ${title}${lines.length ? ` — ${lines.join('; ')}` : ''}`);
    this.problems();
    this.pushSoon();
    return {
      ok: true,
      note: lines.join(' · ') || `Сотворено «${label}»`,
      ...(ev ? { eventId: ev.id } : {}),
    };
  }

  async counteractTargets(actorId: string): Promise<CounteractTargetEntry[]> {
    const engine = await this.ready();
    return engine.counteractTargets(actorId);
  }

  /** Превью проверки Противодействия (Блок 4.3). */
  async counteractPreview(casterId: string, req: CounteractRequest): Promise<ReturnType<Engine['previewCounteract']>> {
    const engine = await this.ready();
    return engine.previewCounteract(casterId, req);
  }

  /** Выполняет проверку Противодействия, пишет её в журнал с отменой и возвращает результат. */
  async counteractRun(
    casterId: string,
    req: CounteractRequest,
    options: { interactive?: boolean; input?: RollInput | null } = {},
  ): Promise<ActionResult & {
    result?: RollResult;
    counteract?: CounteractResult;
    removedTarget?: string | null;
    secretDc?: boolean;
    eventId?: number;
  }> {
    const engine = await this.ready();
    if (!engine.has(casterId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const interactive = options.interactive ?? engine.interactiveFor(casterId);
    let counteractAffRef: JournalEvent['afflictionRef'] | undefined;
    if (req.targetEffect?.kind === 'affliction' && req.targetActorId) {
      const affList = ((engine.source(req.targetActorId)?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined)?.['afflictions'];
      const foundAff = Array.isArray(affList) ? (affList as Json[]).find((a) => String(a?.['id']) === req.targetEffect!.id) : undefined;
      if (foundAff) {
        counteractAffRef = { actorId: req.targetActorId, afflictionId: req.targetEffect.id, name: String(foundAff['name'] ?? 'Недуг') };
      }
    }
    const res = await engine.performCounteract(casterId, req, { interactive, input: options.input ?? null });
    this.problems();
    this.pushSoon();
    if (res.cancelled) return { ok: false, canceled: true };
    if (!res.ok || !res.result) return { ok: false, error: res.error ?? 'Противодействие не состоялось' };

    const lines: string[] = [];
    if (res.counteract) lines.push(res.counteract.summary);
    if (res.removedTarget) lines.push(`Снято: ${res.removedTarget}`);
    const gmLines: string[] = [];
    if (res.secretDc && res.result.kind === 'check' && res.result.dc) {
      gmLines.push(`Скрытый КС цели (${res.result.dc.label}): ${res.result.dc.value}`);
    }
    const ev = this.record(
      {
        kind: 'roll',
        actorId: casterId,
        actorName: this.actorName(casterId),
        title: res.result.title,
        roll: res.result,
        lines,
        ...(gmLines.length ? { gmLines } : {}),
        ...(counteractAffRef ? { afflictionRef: counteractAffRef } : {}),
      },
      res.undo ?? null,
    );
    this.log.add('info', `Противодействие: ${this.actorName(casterId)} — ${res.counteract?.summary ?? res.result.title}`);
    return {
      ok: true,
      result: res.result,
      counteract: res.counteract,
      removedTarget: res.removedTarget ?? null,
      secretDc: res.secretDc,
      ...(ev ? { eventId: ev.id } : {}),
      note: res.removedTarget ? `Снято: ${res.removedTarget}` : res.counteract?.summary,
    };
  }

  /** Выполняет подсказку хода: применить продолжительный урон или лечение, бросить восстановление, снизить испуг, недуги, поддержание. */
  async turnItem(eventId: number, index: number, mode: 'sustain' | 'stop' = 'sustain'): Promise<ActionResult> {
    const engine = await this.ready();
    const event = this.findEvent(eventId);
    const item = event?.report?.items[index];
    if (!event || !item?.action) return { ok: false, error: 'Этой подсказки уже нет' };
    if (event.doneItems?.includes(index)) return { ok: false, error: 'Уже сделано' };
    const action = item.action;
    let ok = false;
    let error: string | undefined;
    let note: string | undefined;
    let sustainSavePrompt: CommandResult['sustainSavePrompt'] = null;
    if (action.type === 'apply') {
      const response = await this.applyDamage({ targetId: item.actorId, messageId: action.messageId, heal: action.heal === true }, event.id);
      ok = response.ok;
      error = response.error;
    } else if (action.type === 'recovery' || action.type === 'dying') {
      const flatRes = await this.executeInteractiveFlatCheck(event, item);
      if (flatRes.canceled) return { ok: false, canceled: true };
      ok = flatRes.ok;
      error = flatRes.error;
    } else if (action.type === 'frightened') {
      const response = await this.command(item.actorId, { type: 'condition', slug: 'frightened', action: 'decrease' });
      ok = response.ok;
      error = response.error;
    } else if (action.type === 'affliction-damage') {
      const response = await this.afflictionDamage(item.actorId, action.afflictionId, action.formula, action.title, event.id);
      if (response.cancelled) return { ok: false, canceled: true };
      ok = response.ok;
      error = response.error;
      note = response.note;
    } else if (action.type === 'affliction') {
      const response = await this.afflictionSave(item.actorId, action.afflictionId, event.id);
      if (response.cancelled) return { ok: false, canceled: true };
      ok = response.ok;
      error = response.error;
      if (response.ok && response.result) {
        const res = response.result;
        const outcomeSuffix = res.kind === 'check' && res.outcomeLabel ? ` (${res.outcomeLabel})` : '';
        note = `${res.total}${outcomeSuffix}${response.outcomeNote ? ` — ${response.outcomeNote}` : ''}`;
      }
    } else if (action.type === 'recurring-tick') {
      const tickRes = await this.executeRecurringTick(event, item);
      if (tickRes.canceled) return { ok: false, canceled: true };
      ok = tickRes.ok;
      error = tickRes.error;
      note = tickRes.note;
    } else if (action.type === 'sustain-missed') {
      const response = await this.command(item.actorId, {
        type: 'sustainSpell',
        spellId: action.spellId,
        name: action.name,
        active: mode !== 'stop',
        action: mode === 'stop' ? 'stop' : 'sustain',
      });
      ok = response.ok;
      error = response.error;
      note = response.note ?? undefined;
      if (response.sustainSavePrompt) sustainSavePrompt = response.sustainSavePrompt;
      if (ok && mode !== 'stop' && engine.has(item.actorId)) {
        const extraTicks = engine.getSustainedRecurringItems(item.actorId, action.spellId);
        for (const tickAct of extraTicks) {
          if (tickAct.type !== 'recurring-tick') continue;
          const synthItem: import('@lodge/core').TurnItem = {
            kind: tickAct.kind === 'healing' ? 'healing' : 'persistent',
            actorId: tickAct.targetId,
            actorName: tickAct.targetName,
            text:
              tickAct.kind === 'healing'
                ? `${tickAct.spellName}: лечение ${tickAct.formula} (конец хода)`
                : `${tickAct.spellName}: урон жизненностью ${tickAct.formula}${tickAct.doubled ? ' (×2)' : ''} (конец хода)`,
            done: false,
            action: tickAct,
          };
          await this.executeRecurringTick(event, synthItem);
        }
      }
    }
    if (ok) {
      event.doneItems = [...(event.doneItems ?? []), index];
      this.updateEvent(event);
    }
    // При смерти действовать нельзя: после проверки восстановления ход сам переходит дальше .
    const view = engine.encounter();
    const currentActor = view?.combatants.find((combatant) => combatant.id === view.currentId)?.actorId ?? null;
    if (ok && action.type === 'dying' && view?.started && currentActor === item.actorId) {
      await this.encounterCommand({ type: 'next' });
    }
    return ok ? { ok: true, ...(note ? { note } : {}), ...(sustainSavePrompt ? { sustainSavePrompt } : {}) } : { ok: false, error: error ?? 'Не получилось' };
  }

  // --- Встречи ---

  async encounterCommand(command: EncounterCommand, autoSkipDepth = 0): Promise<EncounterActionResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const view = engine.encounter();
    const names = (id: string): string => view?.combatants.find((entry) => entry.id === id)?.name ?? (this.actorName(id) || id);
    const title = encounterTitle(command, names);
    let effectiveCommand = command;
    const liveRolls: CheckResult[] = [];
    const liveUndos: UndoRecord[] = [];
    const alreadyRolled = new Set<string>();
    const skippedCombatants = new Set<string>();
    let chosenAll: { id: string; actorId: string; name: string }[] | null = null;
    if (command.type === 'rollInitiative' && !command.inputs && view && this.phoneBridge) {
      const chosen = command.combatantIds?.length
        ? view.combatants.filter((c) => command.combatantIds!.includes(c.id))
        : view.combatants.filter((c) =>
            command.which === 'npc'
              ? c.type !== 'character'
              : command.which === 'unrolled'
                ? typeof c.initiative !== 'number'
                : true,
          );
      chosenAll = chosen.map((c) => ({ id: c.id, actorId: c.actorId, name: c.name }));
      const asks: {
        askId: string;
        deviceId: string;
        actorId: string;
        actorName: string;
        combatantId: string;
        kind: 'initiative';
        label: string;
        ask: import('@lodge/sync').PhoneGmRollAsk;
      }[] = [];
      for (const c of chosen) {
        const dev = this.phoneBridge.onlineDeviceForActor(c.actorId);
        if (!dev) continue;
        const preview = await engine.previewInitiative(c.id);
        if (!preview) continue;
        const askId = this.pendingPhoneRolls.newAskId('init');
        const phonePreview = this.phoneBridge.maskPreview(preview, c.actorId, [], { dcEditable: false });
        asks.push({
          askId,
          deviceId: dev.deviceId,
          actorId: c.actorId,
          actorName: c.name,
          combatantId: c.id,
          kind: 'initiative',
          label: `Инициатива (${c.initiativeStatistic ?? 'Восприятие'})`,
          ask: {
            askId,
            actorId: c.actorId,
            actorName: c.name,
            kind: 'initiative',
            preview: phonePreview,
            sourceTitle: 'Бросок инициативы',
          },
        });
      }
      if (asks.length) {
        const askById = new Map(asks.map((a) => [a.askId, a]));
        let evalQueue = Promise.resolve();
        const answers = await this.pendingPhoneRolls.waitForBatch('Бросок инициативы', asks, {
          onAnswer: (askId, _actorId, input) => {
            const req = askById.get(askId);
            if (!req) return;
            let resultSummary: string | undefined;
            const job = evalQueue.then(async () => {
              const single = await engine.encounterCommand({
                type: 'rollInitiative',
                combatantIds: [req.combatantId],
                inputs: { [req.combatantId]: input },
              });
              if (single.ok && single.rolls?.[0]) {
                const rolled = single.rolls[0];
                liveRolls.push(rolled);
                if (single.undo) liveUndos.push(single.undo);
                alreadyRolled.add(req.combatantId);
                this.pushSoon();
                this.emitGmRollResult(req.actorId, req.askId, rolled, { kind: 'initiative' });
                const mod = rolled.totalModifier >= 0 ? `+${rolled.totalModifier}` : `−${Math.abs(rolled.totalModifier)}`;
                resultSummary = `${rolled.total} (кубик ${rolled.die ?? '?'} ${mod})`;
              }
            });
            evalQueue = job.catch(() => undefined);
            return job.then(() => resultSummary);
          },
        });
        const inputs: Record<string, RollInput | null> = {};
        if ([...answers.values()].includes('abort')) {
          await evalQueue;
          for (let k = liveUndos.length - 1; k >= 0; k--) {
            await engine.undo(liveUndos[k]!);
          }
          this.pushSoon();
          return { ok: false, canceled: true };
        }
        for (const ask of asks) {
          if (alreadyRolled.has(ask.combatantId)) continue;
          const dec = answers.get(ask.actorId);
          if (dec === null) skippedCombatants.add(ask.combatantId);
          else if (dec !== undefined && dec !== 'override' && dec !== 'abort') inputs[ask.combatantId] = dec;
        }
        const remainingIds = chosen
          .map((c) => c.id)
          .filter((id) => !alreadyRolled.has(id) && !skippedCombatants.has(id));
        if (remainingIds.length === 0) {
          // Все выбранные участники уже бросили в живом режиме или пропущены.
          effectiveCommand = { type: 'rollInitiative', combatantIds: [] };
        } else {
          effectiveCommand = {
            type: 'rollInitiative',
            combatantIds: remainingIds,
            ...(Object.keys(inputs).length ? { inputs } : {}),
          };
        }
      }
    }
    const skipEngineRoll =
      effectiveCommand.type === 'rollInitiative' &&
      Array.isArray(effectiveCommand.combatantIds) &&
      effectiveCommand.combatantIds.length === 0 &&
      (liveRolls.length > 0 || skippedCombatants.size > 0);
    const response: Awaited<ReturnType<typeof engine.encounterCommand>> = skipEngineRoll
      ? { ok: true, rolls: [], undo: null }
      : await engine.encounterCommand(effectiveCommand);
    this.problems();
    this.pushSoon();
    if (!response.ok) {
      this.log.add('warn', `Встреча: ${title} — ${response.error}`);
      return { ok: false, error: response.error };
    }
    let event: JournalEvent | null = null;
    if (command.type === 'rollInitiative') {
      const mergedRolls = [...liveRolls, ...(response.rolls ?? [])];
      if (chosenAll && mergedRolls.length > 1) {
        const order = new Map(chosenAll.map((c, idx) => [c.actorId, idx]));
        mergedRolls.sort((a, b) => (order.get(a.actorId) ?? 999) - (order.get(b.actorId) ?? 999));
      }
      const allUndos = [...liveUndos, ...(response.undo ? [response.undo] : [])];
      const mergedUndo: UndoRecord | null = allUndos.length
        ? {
            docs: allUndos.flatMap((u) => u.docs),
            worldTime: allUndos.find((u) => u.worldTime)?.worldTime ?? null,
          }
        : null;
      if (mergedRolls.length) {
        event = this.record(
          {
            kind: 'initiative',
            actorId: null,
            actorName: '',
            title,
            rolls: mergedRolls,
            lines: mergedRolls.map((roll) => `${roll.actorName}: ${roll.total}`),
          },
          mergedUndo,
        );
      }
    } else if (response.report) {
      const report = response.report;
      const who = report.started?.name ?? '—';
      const turnTitle = command.type === 'start' ? `Бой начался · раунд 1 · ход: ${who}` : command.type === 'next' ? `Раунд ${report.round} · ход: ${who}` : `${title} · ход: ${who}`;
      event = this.record({ kind: 'turn', actorId: report.started?.actorId ?? null, actorName: '', title: turnTitle, report, lines: [] }, response.undo);
    } else if (command.type !== 'activate' && command.type !== 'previous' && response.undo) {
      // «◀» (ход назад) в журнал не пишется : это поправка Ведущего, а не событие боя.
      event = this.record({ kind: 'encounter', actorId: null, actorName: '', title }, response.undo);
    }
    if (command.type === 'start' || command.type === 'next' || command.type === 'end') this.log.add('info', `Встреча: ${event?.title ?? title}`);
    if (event?.report && this.readSettings().turnAutomation === 'auto') {
      await this.runAutoTurnFlatChecks(event, autoSkipDepth);
    }
    if (response.sustainReminder) {
      const rem = response.sustainReminder;
      const onlineDev = this.phoneBridge?.onlineDeviceForActor(rem.actorId) ?? null;
      if (onlineDev) {
        this.observer?.sustainReminder?.(rem);
      } else if (this.readSettings().sustainReminders !== false) {
        this.send('engine:sustain-reminder', rem);
      }
    }
    return { ok: true, id: response.encounterId, eventId: event?.id, ...(response.report?.afflictionPrompts?.length ? { afflictionPrompts: response.report.afflictionPrompts } : {}) };
  }

  /**
   * Запускает интерактивную чистую проверку хода («При смерти» или прекращение продолжительного урона):
   * отправляет запрос на телефон игрока (если подключён) или открывает окно броска в Ложе.
   */
  private async executeInteractiveFlatCheck(
    turnEvent: JournalEvent,
    item: import('@lodge/core').TurnItem,
  ): Promise<{ ok: boolean; canceled?: boolean; error?: string }> {
    const engine = this.engine;
    const action = item.action;
    if (!engine || !action || (action.type !== 'recovery' && action.type !== 'dying')) {
      return { ok: false, error: 'Неизвестная проверка' };
    }
    if (!engine.has(item.actorId)) return { ok: false, error: 'Этого участника уже нет' };

    if (action.type === 'recovery') {
      let ok = false;
      let error: string | undefined;
      let phoneInput: RollInput | null | 'override' | 'abort' | undefined;
      if (this.phoneBridge) {
        const dev = this.phoneBridge.onlineDeviceForActor(item.actorId);
        if (dev) {
          const askId = this.pendingPhoneRolls.newAskId('rec');
          const preview: RollPreview = {
            kind: 'check',
            actorId: item.actorId,
            title: 'Восстановление (продолжительный урон)',
            modifiers: [],
            total: 0,
            formula: null,
            dc: action.dc,
            dcLabel: 'чистая проверка',
            target: null,
            rollTwice: false,
            dice: [{ number: 1, faces: 20, label: null }],
          };
          const phonePreview = this.phoneBridge.maskPreview(preview, item.actorId, [], { dcEditable: true });
          const replies = await this.pendingPhoneRolls.waitForBatch(`Восстановление: ${item.actorName}`, [
            {
              askId,
              deviceId: dev.deviceId,
              actorId: item.actorId,
              actorName: item.actorName,
              kind: 'recovery',
              label: `Восстановление (КС ${action.dc})`,
              ask: { askId, actorId: item.actorId, actorName: item.actorName, kind: 'recovery', preview: phonePreview },
            },
          ]);
          phoneInput = replies.get(item.actorId);
          if (phoneInput === 'abort') return { ok: false, canceled: true };
          if (phoneInput && phoneInput !== 'override') {
            await engine.recovery(item.actorId, action.conditionId, { input: phoneInput, interactive: false }).then((r) => {
              if (r.cancelled) return;
              ok = r.ok;
              error = r.error;
              if (r.ok && r.result) {
                this.record(
                  {
                    kind: 'roll',
                    actorId: item.actorId,
                    actorName: item.actorName,
                    title: r.result.title,
                    roll: r.result,
                    parentId: turnEvent.id,
                    reroll: { kind: 'recovery', conditionId: action.conditionId, dc: action.dc },
                  },
                  r.undo,
                );
                this.emitGmRollResult(item.actorId, askId, r.result, { kind: 'recovery', conditionId: action.conditionId });
              }
            });
            phoneInput = undefined;
          }
        }
      }
      if (phoneInput === null) return { ok: false, canceled: true };
      if (!ok && !error) {
        const response = await engine.recovery(item.actorId, action.conditionId, engine.interactiveFor(item.actorId));
        if (response.cancelled) return { ok: false, canceled: true };
        ok = response.ok;
        error = response.error;
        if (response.ok && response.result) {
          this.record(
            {
              kind: 'roll',
              actorId: item.actorId,
              actorName: item.actorName,
              title: response.result.title,
              roll: response.result,
              parentId: turnEvent.id,
              reroll: { kind: 'recovery', conditionId: action.conditionId, dc: action.dc },
            },
            response.undo,
          );
        }
      }
      return { ok, ...(error ? { error } : {}) };
    }

    let phoneInput: RollInput | null | 'override' | 'abort' | undefined;
    let dyingAskId: string | undefined;
    if (this.phoneBridge) {
      const dev = this.phoneBridge.onlineDeviceForActor(item.actorId);
      if (dev) {
        const askId = this.pendingPhoneRolls.newAskId('die');
        const preview: RollPreview = {
          kind: 'check',
          actorId: item.actorId,
          title: 'Восстановление (при смерти)',
          modifiers: [],
          total: 0,
          formula: null,
          dc: action.dc,
          dcLabel: 'чистая проверка',
          target: null,
          rollTwice: false,
          dice: [{ number: 1, faces: 20, label: null }],
        };
        const phonePreview = this.phoneBridge.maskPreview(preview, item.actorId, [], { dcEditable: true });
        const replies = await this.pendingPhoneRolls.waitForBatch(`При смерти: ${item.actorName}`, [
          {
            askId,
            deviceId: dev.deviceId,
            actorId: item.actorId,
            actorName: item.actorName,
            kind: 'dying',
            label: `При смерти (КС ${action.dc})`,
            ask: { askId, actorId: item.actorId, actorName: item.actorName, kind: 'dying', preview: phonePreview },
          },
        ]);
        phoneInput = replies.get(item.actorId);
        if (phoneInput === 'abort') return { ok: false, canceled: true };
        if (phoneInput && phoneInput !== 'override') dyingAskId = askId;
      }
    }
    if (phoneInput === null) return { ok: false, canceled: true };
    const response =
      phoneInput && phoneInput !== 'override' && phoneInput !== 'abort'
        ? await engine.dyingRecovery(item.actorId, { input: phoneInput, interactive: false })
        : await engine.dyingRecovery(item.actorId, engine.interactiveFor(item.actorId));
    if (response.cancelled) return { ok: false, canceled: true };
    if (response.ok && response.result) {
      this.record(
        {
          kind: 'roll',
          actorId: item.actorId,
          actorName: item.actorName,
          title: response.result.title,
          roll: response.result,
          parentId: turnEvent.id,
          reroll: { kind: 'dying', dc: action.dc },
        },
        response.undo,
      );
      this.emitGmRollResult(item.actorId, dyingAskId, response.result, { kind: 'dying' });
    }
    return { ok: response.ok, ...(response.error ? { error: response.error } : {}) };
  }

  /**
   * Запускает бросок периодического тика поддерживаемого заклинания (напр. «Позитивная настройка» Nd8):
   * если кастер — игрок с телефоном, запрос куба уходит на его телефон; затем лечение/урон сразу применяется.
   */
  private async executeRecurringTick(
    turnEvent: JournalEvent,
    item: import('@lodge/core').TurnItem,
  ): Promise<{ ok: boolean; canceled?: boolean; error?: string; note?: string }> {
    const engine = this.engine;
    const action = item.action;
    if (!engine || !action || action.type !== 'recurring-tick') return { ok: false, error: 'Неизвестный тик' };
    if (action.kind === 'reminder' || action.kind === 'save' || action.kind === 'attack') {
      const note = action.note || item.text;
      item.text = note;
      item.done = true;
      this.log.add('info', note);
      return { ok: true, note };
    }
    if (!engine.has(action.casterId) || !engine.has(action.targetId)) return { ok: false, error: 'Участник уже удалён' };

    const m = /^(\d+)d(\d+)$/i.exec(action.formula.trim());
    const diceCount = m ? Math.max(1, Number(m[1])) : 1;
    const faces = m ? Math.max(2, Number(m[2])) : 8;
    const kindLabel = action.kind === 'healing' ? 'лечение' : action.kind === 'temp-hp' ? 'временные ОЗ' : 'урон';

    let dice: number[] | undefined;
    const dev = this.phoneBridge?.onlineDeviceForActor(action.casterId);
    if (dev && this.phoneBridge && (action.kind !== 'temp-hp' || Boolean(m))) {
      const askId = this.pendingPhoneRolls.newAskId('tick');
      const preview: RollPreview = {
        kind: 'damage',
        actorId: action.casterId,
        title: `${action.spellName} (${kindLabel} · ${action.targetName})`,
        modifiers: [],
        total: 0,
        formula: action.doubled ? `2 × ${action.formula}` : action.formula,
        dc: null,
        dcLabel: null,
        target: { id: action.targetId, name: action.targetName },
        rollTwice: false,
        dice: [{ number: diceCount, faces, label: kindLabel }],
      };
      const phonePreview = this.phoneBridge.maskPreview(preview, action.casterId, [action.targetId], { dcEditable: false });
      this.pushSoon();
      const replies = await this.pendingPhoneRolls.waitForBatch(`${action.spellName}: ${action.targetName}`, [
        {
          askId,
          deviceId: dev.deviceId,
          actorId: action.casterId,
          actorName: action.casterName,
          kind: 'damage',
          label: `${kindLabel} ${action.formula}${action.doubled ? ' ×2' : ''}`,
          ask: {
            askId,
            actorId: action.casterId,
            actorName: action.casterName,
            kind: 'damage',
            preview: phonePreview,
            sourceTitle: action.spellName,
          },
        },
      ]);
      const reply = replies.get(action.casterId);
      if (reply === 'abort' || reply === null) return { ok: false, canceled: true };
      if (reply && reply !== 'override' && Array.isArray(reply.dice) && reply.dice.length > 0) {
        dice = reply.dice;
      }
    }

    const res = await engine.applyRecurringTick({
      casterId: action.casterId,
      targetId: action.targetId,
      spellName: action.spellName,
      kind: action.kind,
      formula: action.formula,
      damageType: action.damageType,
      doubled: action.doubled,
      ...(action.note ? { note: action.note } : {}),
      ...(dice ? { dice } : {}),
    });
    if (action.kind === 'temp-hp') {
      if (!res.ok) return { ok: false, error: res.error ?? 'Не удалось выдать временные ОЗ' };
      const note = res.note ?? `${action.spellName}: временные ОЗ`;
      this.record(
        {
          kind: 'command',
          actorId: action.targetId,
          actorName: action.targetName,
          title: note,
          parentId: turnEvent.id,
        },
        res.undo ?? undefined,
      );
      item.text = note;
      item.done = true;
      this.log.add('info', note);
      return { ok: true, note };
    }
    if (!res.ok || !res.roll || !res.applied) return { ok: false, error: res.error ?? 'Не удалось выполнить тик' };
    const total = res.roll.kind === 'damage' ? res.roll.total : Math.abs(res.applied.applied);
    const note =
      action.kind === 'healing'
        ? `${action.spellName}: ${action.targetName} восстановлено ${Math.abs(res.applied.applied)} ОЗ (бросок ${total})`
        : `${action.spellName}: ${res.applied.targetName || action.targetName} получает ${res.applied.applied} урона жизненностью${action.doubled ? ' (×2)' : ''}`;
    this.record(
      {
        kind: 'damage',
        actorId: res.applied.targetId,
        actorName: res.applied.targetName,
        title: note,
        roll: res.roll,
        applied: appliedView(res.applied),
        parentId: turnEvent.id,
      },
      res.undo,
    );
    item.text = note;
    item.done = true;
    this.log.add('info', note);
    return { ok: true, note };
  }

  /**
   * В режиме «Автомат» обрабатывает чистые проверки хода (прекращение продолжительного урона и восстановление
   * «При смерти»). Если к герою подключён телефон и игрок снял у себя в Путеискателе соответствующую галочку
   * автопроверки, Ложа не бросает проверку молча, а сразу отправляет запрос на телефон игрока. Для существ,
   * героев без подключённого телефона и игроков с включённой галочкой проверка бросается автоматически в журнал.
   * После проверки «При смерти» ход переходит к следующему участнику.
   */
  private async runAutoTurnFlatChecks(turnEvent: JournalEvent, autoSkipDepth: number): Promise<void> {
    const engine = this.engine;
    const report = turnEvent.report;
    if (!engine || !report) return;
    let dyingAutoActorId: string | null = null;
    let updatedTurn = false;
    for (let index = 0; index < report.items.length; index++) {
      const item = report.items[index]!;
      if (item.done || turnEvent.doneItems?.includes(index) || !item.action) continue;
      if (item.action.type !== 'recovery' && item.action.type !== 'dying') continue;
      if (!engine.has(item.actorId)) continue;

      const phonePrefs = this.phoneBridge?.rollPrefsForActor?.(item.actorId) ?? null;
      const shouldPromptPlayer =
        phonePrefs !== null &&
        (item.action.type === 'recovery'
          ? !phonePrefs.autoPersistentRecovery
          : !phonePrefs.autoDyingRecovery);

      if (shouldPromptPlayer) {
        // Сначала обновим состояние боя на экранах и телефонах, затем сразу запросим бросок у игрока.
        this.pushSoon();
        const interactiveRes = await this.executeInteractiveFlatCheck(turnEvent, item);
        if (interactiveRes.ok) {
          turnEvent.doneItems = [...(turnEvent.doneItems ?? []), index];
          item.done = true;
          updatedTurn = true;
          if (item.action.type === 'dying') dyingAutoActorId = item.actorId;
        }
        continue;
      }

      if (item.action.type === 'recovery') {
        const r = await engine.recovery(item.actorId, item.action.conditionId, { interactive: false });
        if (r.ok && r.result) {
          turnEvent.doneItems = [...(turnEvent.doneItems ?? []), index];
          item.done = true;
          updatedTurn = true;
          this.record(
            {
              kind: 'roll',
              actorId: item.actorId,
              actorName: item.actorName,
              title: r.result.title,
              roll: r.result,
              parentId: turnEvent.id,
              reroll: { kind: 'recovery', conditionId: item.action.conditionId, dc: item.action.dc },
            },
            r.undo,
          );
          this.log.add('info', `Чистая проверка (авто): ${item.actorName} — ${r.result.title}: ${r.result.total}`);
        }
      } else if (item.action.type === 'dying') {
        const r = await engine.dyingRecovery(item.actorId, { interactive: false });
        if (r.ok && r.result) {
          turnEvent.doneItems = [...(turnEvent.doneItems ?? []), index];
          item.done = true;
          updatedTurn = true;
          dyingAutoActorId = item.actorId;
          this.record(
            {
              kind: 'roll',
              actorId: item.actorId,
              actorName: item.actorName,
              title: r.result.title,
              roll: r.result,
              parentId: turnEvent.id,
              reroll: { kind: 'dying', dc: item.action.dc },
            },
            r.undo,
          );
          this.log.add('info', `Чистая проверка (авто): ${item.actorName} — ${r.result.title}: ${r.result.total}`);
        }
      }
    }
    if (updatedTurn) {
      this.updateEvent(turnEvent);
      this.problems();
      this.pushSoon();
    }
    // Автозапуск периодических тиков конца хода (напр. «Позитивная настройка»): для игрока запрос куба Nd8 уходит на телефон.
    for (let index = 0; index < report.items.length; index++) {
      const item = report.items[index]!;
      if (item.done || turnEvent.doneItems?.includes(index) || !item.action) continue;
      if (item.action.type !== 'recurring-tick') continue;
      const tickRes = await this.executeRecurringTick(turnEvent, item);
      if (tickRes.ok) {
        turnEvent.doneItems = [...(turnEvent.doneItems ?? []), index];
        item.done = true;
        this.updateEvent(turnEvent);
        this.problems();
        this.pushSoon();
      }
    }
    if (dyingAutoActorId) {
      const view = engine.encounter();
      const maxSkips = Math.max(1, view?.combatants.length ?? 1);
      const currentActor = view?.combatants.find((c) => c.id === view.currentId)?.actorId ?? null;
      if (view?.started && currentActor === dyingAutoActorId && autoSkipDepth < maxSkips) {
        await this.encounterCommand({ type: 'next' }, autoSkipDepth + 1);
      }
    }
  }

  /** Существа из библиотеки во встречу: несколько одинаковых, каждое со своим здоровьем. */
  async encounterAddFromLibrary(uuid: string, count: number): Promise<ActionResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const response = await engine.addToEncounter(uuid, Math.max(1, Math.min(20, Math.trunc(Number(count) || 1))));
    this.problems();
    this.pushSoon();
    if (!response.ok) return { ok: false, error: response.error };
    const added = (response.actorIds ?? []).map((id) => this.actorName(id));
    this.record({ kind: 'encounter', actorId: null, actorName: '', title: `Во встречу: ${added.join(', ')}` }, response.undo);
    this.log.add('info', `Во встречу добавлены из библиотеки: ${added.join(', ')}`);
    return { ok: true, id: response.actorIds?.[0] };
  }

  // --- Карты ---

  async sceneCommand(command: SceneCommand): Promise<SceneResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const result = await engine.sceneCommand(command);
    this.problems();
    if (!result.ok) {
      this.log.add('warn', `Карта: «${command.type}» не выполнено — ${result.error}`);
    } else if (command.type === 'create' || command.type === 'activate' || command.type === 'remove') {
      this.store.saveActiveScene(engine.activeSceneId);
      if (command.type !== 'activate') this.log.add('info', command.type === 'create' ? `Карта создана: «${command.name}»` : 'Карта удалена');
    }
    this.pushSoon();
    return result;
  }

  /** Картинка карты: файл копируется в папку кампании, размер картинки берётся из самого файла. */
  async sceneBackground(sceneId: string, clear = false, file?: string): Promise<ActionResult> {
    let path = file;
    if (!clear && !path) {
      const window = this.window();
      const options = { title: 'Картинка карты', filters: [{ name: 'Картинки', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'] }], properties: ['openFile' as const] };
      const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
      if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
      path = picked.filePaths[0];
    }
    const chosen = path;
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      if (clear || !chosen) {
        const result = await engine.sceneCommand({ type: 'background', sceneId, src: null });
        if (!result.ok) throw new Error(result.error ?? 'Картинка не убрана');
        return;
      }
      const extension = extname(chosen).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif'].includes(extension)) throw new Error('Это не картинка: подходят PNG, JPG, WEBP, GIF');
      const size = nativeImage.createFromPath(chosen).getSize();
      if (!size.width || !size.height) throw new Error('Картинка не читается');
      const dir = this.store.assetsDir()!;
      mkdirSync(dir, { recursive: true });
      const name = `map_${sceneId}_${Date.now().toString(36)}${extension}`;
      copyFileSync(chosen, join(dir, name));
      const result = await engine.sceneCommand({ type: 'background', sceneId, src: `${CAMPAIGN_ASSET_PREFIX}${name}`, width: size.width, height: size.height });
      if (!result.ok) throw new Error(result.error ?? 'Картинка не прикрепилась');
      this.log.add('info', `Картинка карты: ${size.width}×${size.height}`);
    });
  }

  /** Сохраняет выровненное фото карты (PNG или JPEG dataUrl) и сразу выставляет сетку 1:1 без сдвига. */
  async sceneApplyAlignedBackground(
    sceneId: string,
    payload: { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number },
  ): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      const engine = await this.ready();
      const match = /^data:image\/(png|jpeg);base64,(.+)$/.exec(payload.dataUrl ?? '');
      if (!match?.[1] || !match?.[2]) throw new Error('Некорректный формат выровненного изображения');
      const ext = match[1] === 'jpeg' ? 'jpg' : 'png';
      const buf = Buffer.from(match[2], 'base64');
      const dir = this.store.assetsDir()!;
      mkdirSync(dir, { recursive: true });
      const name = `map_aligned_${sceneId}_${Date.now().toString(36)}.${ext}`;
      writeFileSync(join(dir, name), buf);
      const w = Math.max(1, Math.round(payload.width));
      const h = Math.max(1, Math.round(payload.height));
      const cell = Math.max(4, Number(payload.cell) || 32);
      const cols = Math.max(2, Math.min(200, Math.round(payload.cols)));
      const rows = Math.max(2, Math.min(200, Math.round(payload.rows)));
      const bgRes = await engine.sceneCommand({ type: 'background', sceneId, src: `${CAMPAIGN_ASSET_PREFIX}${name}`, width: w, height: h });
      if (!bgRes.ok) throw new Error(bgRes.error ?? 'Выровненная картинка не сохранилась');
      const gridRes = await engine.sceneCommand({ type: 'grid', sceneId, cell, offsetX: 0, offsetY: 0, cols, rows });
      if (!gridRes.ok) throw new Error(gridRes.error ?? 'Сетка не обновилась');
      this.pushSoon();
      this.log.add('info', `Фото карты выровнено: ${cols}×${rows} кл., ${w}×${h} пикс. (шаг ${cell})`);
    });
  }

  /** Чтение настроек камеры текущей кампании с безопасными значениями по умолчанию. */
  cameraConfigGet(): CampaignCameraConfig {
    const raw = this.store.openId ? this.store.cameraConfig() : {};
    const rawPrefs = (raw['bindingPrefs'] ?? {}) as Partial<CampaignCameraConfig['bindingPrefs']>;
    const rawHeroes = (raw['heroBindings'] ?? {}) as Record<string, unknown>;
    const heroBindings: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawHeroes)) {
      if (typeof v === 'string' && v) heroBindings[k] = v;
    }
    return {
      sizeMode: raw['sizeMode'] === 'camera' ? 'camera' : 'lodge',
      backgroundMode: raw['backgroundMode'] === 'existing' ? 'existing' : 'camera',
      captureIntervalMs: Math.max(800, Math.min(5000, Number(raw['captureIntervalMs']) || 1500)),
      missingFramesToPark: Math.max(1, Math.min(10, Math.round(Number(raw['missingFramesToPark']) || 3))),
      autoGrid: raw['autoGrid'] === true,
      gridOriginCol: Math.round(Number(raw['gridOriginCol']) || 0),
      gridOriginRow: Math.round(Number(raw['gridOriginRow']) || 0),
      gridCols: typeof raw['gridCols'] === 'number' && raw['gridCols'] >= 4 ? Math.round(raw['gridCols']) : 39,
      gridRows: typeof raw['gridRows'] === 'number' && raw['gridRows'] >= 4 ? Math.round(raw['gridRows']) : 27,
      detectHeroPads: raw['detectHeroPads'] === true,
      enabledClassIcons: Array.isArray(raw['enabledClassIcons']) ? raw['enabledClassIcons'].map(String) : [],
      enabledEnemyIds: Array.isArray(raw['enabledEnemyIds'])
        ? [...new Set(raw['enabledEnemyIds'].map(Number).filter((n) => Number.isInteger(n) && n >= 0))]
        : defaultEnabledEnemyIds(),
      heroBindings,
      bindingPrefs: {
        groupPriority: Array.isArray(rawPrefs.groupPriority) && rawPrefs.groupPriority.length
          ? rawPrefs.groupPriority.map(String)
          : [...DEFAULT_BINDING_PREFS.groupPriority],
        crownToBoss: rawPrefs.crownToBoss !== false,
      },
    };
  }

  cameraConfigSave(patch: Partial<CampaignCameraConfig>): ActionResult & { config?: CampaignCameraConfig } {
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    try {
      const prev = this.cameraConfigGet();
      const next: CampaignCameraConfig = {
        ...prev,
        ...patch,
        enabledClassIcons: Array.isArray(patch.enabledClassIcons) ? [...new Set(patch.enabledClassIcons.map(String))] : prev.enabledClassIcons,
        enabledEnemyIds: Array.isArray(patch.enabledEnemyIds)
          ? [...new Set(patch.enabledEnemyIds.map(Number).filter((n) => Number.isInteger(n) && n >= 0))]
          : prev.enabledEnemyIds,
        heroBindings: patch.heroBindings ? { ...patch.heroBindings } : prev.heroBindings,
        bindingPrefs: patch.bindingPrefs
          ? {
              groupPriority: [...patch.bindingPrefs.groupPriority],
              crownToBoss: patch.bindingPrefs.crownToBoss,
            }
          : prev.bindingPrefs,
      };
      this.store.saveCameraConfig(next as unknown as Record<string, unknown>);
      return { ok: true, config: next };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  /** Генерация печатного листа наклеек-меток A4 (масштаб 1:1) прямо из Ложи. */
  async exportMarkerSheetPdf(config: MarkerSheetConfig): Promise<MarkersExportResult & { customTokens?: TokenDef[] }> {
    try {
      const fonts = this.loadPdfFonts();
      const built = await generateMarkerSheetPdf(config, fonts);
      const win = this.window();
      const saveOpts = {
        title: 'Сохранить лист наклеек-меток (A4, масштаб 1:1)',
        defaultPath: join(app.getPath('documents'), built.fileName),
        filters: [{ name: 'Документы PDF', extensions: ['pdf'] }],
      };
      const picked = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
      writeFileSync(picked.filePath, built.bytes);
      this.log.add('info', `Лист наклеек PDF: ${built.allocated.totalUsed} жетонов, ${built.pageCount} стр. → ${picked.filePath}`);
      void shell.openPath(picked.filePath);
      return {
        ok: true,
        file: picked.filePath,
        pageCount: built.pageCount,
        customTokens: built.allocated.customTokens,
      };
    } catch (error) {
      const msg = (error as Error).message;
      this.log.add('error', `Генерация листа наклеек не удалась: ${msg}`);
      return { ok: false, error: `Не удалось создать PDF наклеек: ${msg}` };
    }
  }

  /** Бросок продолжения удара существа (Хватание, Сбивание с ног, Толчок — Блок 6.1). */
  async runStrikeFollowUp(
    actorId: string,
    spec: import('@lodge/core').StrikeFollowUpSpec,
    targetId?: string | null,
    opts: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<CommandResult & { notes?: string[]; targetName?: string; eventId?: number }> {
    if (!this.engine?.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const response = await this.engine.runStrikeFollowUp(actorId, spec, {
      targetId: targetId ?? spec.targetId,
      ...(opts.input ? { input: opts.input, interactive: false } : { interactive: opts.interactive ?? this.engine.interactiveFor(actorId) }),
    });
    let eventId: number | undefined;
    if (response.ok) {
      const label = response.rollResult?.title || spec.label;
      eventId = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: label,
          ...(response.rollResult ? { roll: response.rollResult } : {}),
          ...(response.notes?.length ? { lines: response.notes } : {}),
        },
        response.undo ?? null,
      )?.id;
      if (response.note) this.log.add('info', `${this.actorName(actorId)}: ${label} — ${response.note}`);
    } else if (!response.cancelled && response.error) {
      this.log.add('warn', `Продолжение удара не состоялось: ${response.error}`);
    }
    this.problems();
    this.pushSoon();
    const { undo: _undo, ...rest } = response;
    return { ...rest, eventId };
  }

  /** Посмертная способность существа (напр. «Зелёный взрыв»): в один клик из журнала. */
  async triggerDeathAbility(actorId: string, abilityId: string, targetIds?: string[]): Promise<ActionResult & { eventId?: number }> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    let spec: import('@lodge/core').DeathAbilitySpec | null = null;
    for (let i = this.allJournal.length - 1; i >= 0; i--) {
      const ev = this.allJournal[i]!;
      if (ev.actorId !== actorId || !ev.deathAbilities?.length) continue;
      const hit = ev.deathAbilities.find((a) => a.id === abilityId);
      if (hit) {
        spec = hit;
        break;
      }
    }
    if (!spec) return { ok: false, error: 'Посмертная способность не найдена' };
    const lines: string[] = [];
    if (spec.difficultTerrain) lines.push('Область становится сложной местностью.');
    if (spec.targetTraitLabel) lines.push(`Действует только на существ с признаком: ${spec.targetTraitLabel}.`);
    const mergedUndos: UndoRecord[] = [];

    if (spec.healFormula) {
      const rolled = await engine.roll(
        actorId,
        {
          kind: 'inline-damage',
          formula: spec.healFormula,
          types: ['healing'],
          title: `${spec.name} (лечение)`,
          targetId: null,
        },
        { interactive: false, ignoreMap: true, skipFlatChecks: true },
      );
      if (!rolled.ok || rolled.result?.kind !== 'damage') {
        return { ok: false, error: rolled.error ?? 'Бросок лечения не состоялся' };
      }
      const healTotal = Math.max(0, rolled.result.total);
      lines.unshift(`Лечение: ${spec.healFormula} → ${healTotal} ОЗ`);
      const rawRecipients = (targetIds ?? []).filter((id) => engine.has(id));
      const reqTrait = spec.targetTrait?.trim().toLowerCase() ?? '';
      const recipients = reqTrait
        ? rawRecipients.filter((id) => {
            const actorTraits = engine.actorTraits?.(id) ?? [];
            return actorTraits.some((t) => t.toLowerCase() === reqTrait || (reqTrait === 'fungus' && t.toLowerCase() === 'fungi'));
          })
        : rawRecipients;
      for (const tid of recipients) {
        const applied = await engine.applyDamage({
          targetId: tid,
          amount: healTotal,
          heal: true,
          multiplier: 1,
        });
        if (applied.ok && applied.result) {
          lines.push(`${applied.result.targetName}: +${Math.abs(applied.result.applied)} ОЗ (${applied.result.hp.before} → ${applied.result.hp.after})`);
          if (applied.undo) mergedUndos.push(applied.undo);
        }
      }
      const event = this.record(
        {
          kind: 'action',
          actorId,
          actorName: this.actorName(actorId),
          title: spec.name,
          lines,
        },
        mergeUndos(...mergedUndos),
      );
      this.pushSoon();
      return { ok: true, eventId: event?.id, note: lines.join(' · ') };
    }

    if (spec.damageFormula) {
      const rolled = await engine.roll(
        actorId,
        {
          kind: 'inline-damage',
          formula: spec.damageFormula,
          types: spec.damageTypes,
          title: spec.name,
          targetId: null,
        },
        { interactive: false, ignoreMap: true, skipFlatChecks: true },
      );
      if (!rolled.ok || rolled.result?.kind !== 'damage') {
        return { ok: false, error: rolled.error ?? 'Бросок урона не состоялся' };
      }
      const event = this.record(
        {
          kind: 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: spec.name,
          roll: rolled.result,
          lines,
        },
        null,
      );
      this.pushSoon();
      return { ok: true, eventId: event?.id, note: `${spec.name}: ${rolled.result.total}` };
    }

    const event = this.record({ kind: 'action', actorId, actorName: this.actorName(actorId), title: spec.name, lines: [spec.description, ...lines].filter(Boolean) }, null);
    this.pushSoon();
    return { ok: true, eventId: event?.id };
  }

  // --- Часы кампании ---

  /** Часы вперёд: истёкшее снимается само, в журнал — запись с отменой. */
  async timeAdvance(seconds: number): Promise<ActionResult> {
    const engine = await this.ready();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const before = engine.worldTime;
    const result = await engine.advanceTime(seconds);
    this.problems();
    this.pushSoon();
    if (!result.ok) return { ok: false, error: result.error };
    const title = `Время ${durationText(engine.worldTime - before)} → ${clockView(engine.worldTime, this.calendarStart(), this.calendarEra()).text}`;
    const lines = (result.expired ?? []).map((line) => `Закончилось: ${line}`);
    this.record({ kind: 'time', actorId: null, actorName: '', title, lines, ...(result.gmLines?.length ? { gmLines: result.gmLines } : {}) }, result.undo);
    this.log.add('info', `${title}${lines.length ? `; ${lines.join('; ')}` : ''}`);
    return { ok: true };
  }

  /** Поставить часы на день и время: только вперёд (назад — отменой в журнале). */
  async timeSet(day: number, hours: number, minutes: number): Promise<ActionResult> {
    const engine = await this.ready();
    const target = worldTimeAt(day, hours, minutes);
    const delta = target - engine.worldTime;
    if (delta <= 0) return { ok: false, error: 'Часы идут только вперёд. Вернуть время назад можно отменой в журнале.' };
    return this.timeAdvance(delta);
  }

  /**
   * Первый день кампании («День 1») земной датой: по ней часы показывают календарь Голариона.
   * Пока Ведущий его не задал — день, когда кампанию создали (так же делает система PF2e).
   */
  calendarStart(): string {
    const saved = this.store.settings()['calendarStart'];
    if (typeof saved === 'string' && epochDayOf(saved) !== null) return saved;
    const created = this.store.currentInfo()?.createdAt;
    return localIsoDate(created && created > 0 ? created : Date.now());
  }

  calendarEra(): CalendarEra {
    return this.store.settings()['calendarEra'] === 'ic' ? 'ic' : 'ar';
  }

  /** Поставить часы на дату Голариона и время: только вперёд. */
  async timeSetDate(year: number, month: number, day: number, hours: number, minutes: number): Promise<ActionResult> {
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const number = campaignDayOf(this.calendarStart(), year, month, day, this.calendarEra());
    if (number === null) return { ok: false, error: 'Этот день раньше первого дня кампании. Первый день можно поменять внизу календаря.' };
    return this.timeSet(number, hours, minutes);
  }

  /**
   * Меняет первый день кампании: весь календарь сдвигается, а мировое время и эффекты остаются как есть.
   * Это настройка, а не ход времени, поэтому в журнал событий не пишется.
   */
  setCalendarStart(iso: string): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      if (epochDayOf(iso) === null) throw new Error('Дата не разобрана');
      this.store.setSetting('calendarStart', iso);
      this.log.add('info', `Первый день кампании: ${iso}`);
    });
  }

  setCalendarEra(era: CalendarEra): Promise<ActionResult> {
    return this.guard(async () => {
      this.requireCampaign();
      const next: CalendarEra = era === 'ic' ? 'ic' : 'ar';
      this.store.setSetting('calendarEra', next);
      this.log.add('info', `Эра календаря: ${next === 'ic' ? 'Имперский Тянь-Ся (ОИ)' : 'Абсаломское (О.А.)'}`);
    });
  }

  // --- Окна для движка ---

  private askRoll(preview: RollPreview, context?: RollAsk['context']): Promise<RollInput | null> {
    if (this.autoRoll) return Promise.resolve(this.autoRoll);
    const run = async (): Promise<RollInput | null> => {
      const window = this.askWindow();
      // Окна нет — бросает программа, без поправок.
      if (!window || window.isDestroyed()) return {};
      const id = this.nextQuestion++;
      return new Promise((resolvePromise) => {
        this.rollQuestions.set(id, resolvePromise);
        window.webContents.send('engine:ask-roll', { id, preview, ...(context ? { context } : {}) });
      });
    };
    const next = this.rollAskChain.then(run, run);
    this.rollAskChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  answerRoll(id: number, input: RollInput | null): void {
    const resolvePromise = this.rollQuestions.get(id);
    if (!resolvePromise) return;
    this.rollQuestions.delete(id);
    resolvePromise(input);
  }

  isAfflictionVisibleToPhone(actorId: string, afflictionId: string): boolean {
    const key = `${actorId}:${afflictionId}`;
    const live = this.engine?.has(actorId) ? this.engine.source(actorId) : null;
    const lodge = (live?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined;
    const list = Array.isArray(lodge?.['afflictions']) ? (lodge['afflictions'] as Json[]) : [];
    const found = list.find((a) => String(a?.['id'] ?? '') === afflictionId);
    if (found) return found['revealed'] === true;
    return Boolean(this.revealedAfflictions[key]);
  }

  private setAfflictionRevealedFlag(actorId: string, afflictionId: string, revealed: boolean): void {
    const key = `${actorId}:${afflictionId}`;
    if (revealed) this.revealedAfflictions[key] = true;
    else delete this.revealedAfflictions[key];
    if (this.store.openId) {
      try {
        this.store.setSetting('revealedAfflictions', this.revealedAfflictions);
      } catch {
        // ignore if campaign closed
      }
    }
  }

  runWithPhoneContext<T>(deviceId: string, actorName: string, fn: () => Promise<T>): Promise<T> {
    return this.phoneChoiceCtx.run({ deviceId, actorName }, fn);
  }

  resolveRemoteChoice(deviceId: string, id: string, choice: number | null): void {
    const entry = this.remoteChoices.get(id);
    if (!entry || entry.deviceId !== deviceId) return;
    this.remoteChoices.delete(id);
    clearTimeout(entry.timer);
    this.send('phone:choice-wait', null);
    entry.resolve(typeof choice === 'number' && Number.isInteger(choice) && choice >= 0 ? choice : null);
  }

  cancelRemoteChoice(id: string): void {
    const entry = this.remoteChoices.get(id);
    if (!entry) return;
    this.remoteChoices.delete(id);
    clearTimeout(entry.timer);
    this.phoneBridge?.cancelChoice?.(entry.deviceId, entry.id, 'cancelled');
    this.send('phone:choice-wait', null);
    entry.resolve(null);
  }

  takeoverRemoteChoice(id: string): void {
    const entry = this.remoteChoices.get(id);
    if (!entry) return;
    this.remoteChoices.delete(id);
    clearTimeout(entry.timer);
    this.phoneBridge?.cancelChoice?.(entry.deviceId, entry.id, 'overridden');
    this.send('phone:choice-wait', null);
    entry.takeover();
  }

  cancelRemoteChoicesForDevice(deviceId: string): void {
    for (const [id, entry] of [...this.remoteChoices.entries()]) {
      if (entry.deviceId !== deviceId) continue;
      this.remoteChoices.delete(id);
      clearTimeout(entry.timer);
      this.send('phone:choice-wait', null);
      entry.resolve(null);
    }
  }

  private ask(question: ChoiceQuestion): Promise<number | null> {
    const ctx = this.phoneChoiceCtx.getStore();
    if (ctx && this.phoneBridge?.askChoice) {
      const id = `ch_${this.nextQuestion++}_${Date.now()}`;
      return new Promise((resolvePromise) => {
        const sent = this.phoneBridge!.askChoice!(ctx.deviceId, id, question);
        if (!sent) {
          resolvePromise(null);
          return;
        }
        const wait: PhoneChoiceWait = {
          id,
          deviceId: ctx.deviceId,
          actorName: ctx.actorName,
          title: question.title || 'Выбор варианта',
          prompt: question.prompt,
          item: question.item ?? null,
        };
        this.send('phone:choice-wait', wait);
        const timer = setTimeout(() => {
          this.cancelRemoteChoice(id);
        }, 60_000);
        this.remoteChoices.set(id, {
          id,
          deviceId: ctx.deviceId,
          question,
          timer,
          resolve: resolvePromise,
          takeover: () => {
            const win = this.window();
            if (!win || win.isDestroyed()) {
              resolvePromise(null);
              return;
            }
            const qId = this.nextQuestion++;
            this.questions.set(qId, resolvePromise);
            win.webContents.send('engine:ask', { id: qId, question });
          },
        });
      });
    }
    // Вопрос выбора правил (божество, клановый кинжал и т. п.) слушает только главное окно (Campaign.svelte).
    const window = this.window();
    if (!window || window.isDestroyed()) return Promise.resolve(null);
    const id = this.nextQuestion++;
    return new Promise((resolvePromise) => {
      this.questions.set(id, resolvePromise);
      window.webContents.send('engine:ask', { id, question });
    });
  }

  answer(id: number, index: number | null): void {
    const resolvePromise = this.questions.get(id);
    if (!resolvePromise) return;
    this.questions.delete(id);
    resolvePromise(typeof index === 'number' && Number.isInteger(index) && index >= 0 ? index : null);
  }

  // --- Двусторонние броски и действия с телефона ---

  async previewBasicActionForPhone(actorId: string, request: BasicActionRequest, targetIds?: string[]): Promise<RollPreview | null> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return null;
    const targets = this.cleanTargets(targetIds, request.targetId ?? null);
    const preview = await engine.previewBasicAction(
      actorId,
      { ...request, targetId: targets[0] ?? null, ...(targets.length ? { targetIds: targets } : {}) },
      { ignoreMap: true },
    );
    if (!preview) return null;
    const [baSlug] = request.key.split('|');
    if (baSlug !== 'hide' && baSlug !== 'sneak' && baSlug !== 'seek') {
      preview.targets = targets.map((tid) => ({ id: tid, name: this.actorName(tid) }));
    }
    const multiFlat = engine.detectBasicActionFlatChecks(actorId, request, targets);
    if (multiFlat.length) preview.flatChecks = multiFlat;
    else delete preview.flatChecks;
    const actionView = engine.basicActions(actorId).find((a) => a.key === request.key);
    if (actionView?.secret) preview.secret = true;
    return preview;
  }

  async cardEffectFromPhone(
    actorId: string,
    msg: {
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
    },
    deviceName: string,
  ): Promise<{ ok: boolean; note?: string; error?: string }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const targets = this.cleanTargets(msg.targetIds);
    const receivers = targets.length ? targets : [actorId];
    const appliedTo: string[] = [];
    for (const targetId of receivers) {
      let cmd: EngineCommand;
      if ((msg.kind === 'effect' || msg.kind === 'condition') && msg.uuid && (msg.uuid.startsWith('Compendium.') || msg.uuid.startsWith('Actor.'))) {
        cmd = { type: 'applyEffect', uuid: msg.uuid, originId: actorId, rank: msg.rank ?? null, spellId: msg.spellId ?? null };
      } else if (msg.kind === 'condition' && msg.slug) {
        cmd = {
          type: 'condition',
          slug: msg.slug,
          action: typeof msg.value === 'number' && msg.value > 0 ? 'set' : 'increase',
          ...(typeof msg.value === 'number' && msg.value > 0 ? { value: msg.value } : {}),
        };
      } else if (msg.kind === 'persistent' && msg.formula && msg.damageType) {
        cmd = { type: 'persistent', formula: msg.formula, damageType: msg.damageType, ...(typeof msg.dc === 'number' ? { dc: msg.dc } : {}) };
      } else {
        return { ok: false, error: 'Неполные данные эффекта' };
      }
      const res = await this.phoneCommand(targetId, cmd, deviceName);
      if (!res.ok) return { ok: false, error: res.error };
      appliedTo.push(this.actorName(targetId));
    }
    return { ok: true, note: `Наложено: ${appliedTo.join(', ')}` };
  }

  async spellSaveFromPhone(
    actorId: string,
    msg: {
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
      itemCast?: import('@lodge/core').ItemCastContext | null;
    },
  ): Promise<ActionResult & { result?: RollResult; canHeroReroll?: boolean; flatReroll?: FlatCheckRerollContext | null }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const itemSpellView = msg.itemCast ? await this.findItemSpellView(actorId, msg.itemCast) : null;
    const spellView = msg.itemCast ? null : await this.findSpellView(actorId, msg.spellId, msg.rank);
    const title = itemSpellView?.name ?? spellView?.name ?? (msg.itemCast ? 'Заклинание с предмета' : 'Заклинание');
    const variants = itemSpellView?.variants ?? spellView?.variants ?? [];
    const matchedVariant =
      (msg.variantId ? variants.find((v) => v.id === msg.variantId) : null) ??
      (msg.actions ? variants.find((v) => v.actions === msg.actions && (!msg.overlayId || v.overlayId === msg.overlayId)) : null) ??
      (msg.overlayId ? variants.find((v) => v.overlayId === msg.overlayId) : null) ??
      null;
    const effectiveMaxTargets = matchedVariant ? matchedVariant.maxTargets : itemSpellView?.maxTargets ?? spellView?.maxTargets ?? null;
    if (effectiveMaxTargets && msg.targetIds.length > effectiveMaxTargets) {
      return {
        ok: false,
        error: `Выбрано ${msg.targetIds.length} целей, а этот вариант рассчитан максимум на ${effectiveMaxTargets}`,
      };
    }
    const effectiveNoSave = matchedVariant ? matchedVariant.hasSave === false : Boolean(msg.noSave);
    const hasDamage = matchedVariant ? matchedVariant.hasDamage : Boolean(itemSpellView?.damage ?? spellView?.damage ?? (msg.itemCast?.alreadySpent && this.engine?.spellNeedsInitialRoll(actorId, msg.spellId, msg.itemCast.spellUuid)));
    if (effectiveNoSave && !hasDamage) {
      return { ok: false, error: 'Этот вариант не требует спасброска и не наносит урон' };
    }
    const rawStat = matchedVariant?.save?.statistic ?? msg.saveStatistic;
    const statistic = (['fortitude', 'reflex', 'will'].includes(rawStat) ? rawStat : 'reflex') as 'fortitude' | 'reflex' | 'will';
    const basic = matchedVariant?.save ? matchedVariant.save.basic : msg.basic;
    const degreeShift = msg.degreeShift ?? matchedVariant?.degreeShift ?? null;
    return this.saveRoll(
      {
        targets: msg.targetIds,
        statistic,
        dc: msg.dc,
        basic,
        title,
        originId: actorId,
        ...(effectiveNoSave ? { noSave: true } : {}),
        ...(degreeShift ? { degreeShift } : {}),
        ...(msg.flatChecks ? { flatChecks: msg.flatChecks } : {}),
        spell: {
          actorId,
          spellId: msg.spellId,
          entryId: msg.entryId ?? undefined, slot: msg.slot ?? null,
          spendSlot: Boolean(msg.spendSlot), spendItemCast: Boolean(msg.spendSlot),
          rank: msg.rank,
          overlayId: msg.overlayId ?? matchedVariant?.overlayId ?? null,
          actions: msg.actions ?? matchedVariant?.actions ?? null,
          variantId: msg.variantId ?? matchedVariant?.id ?? null,
          hasDamage,
          ...(msg.itemCast ? { itemCast: msg.itemCast } : {}),
        },
      },
      { spellInteractive: false, ...(msg.damageInput ? { damageInput: msg.damageInput } : {}) },
    );
  }

  async itemActivationSaveFromPhone(
    actorId: string,
    msg: { itemId: string; activationId: string; targetIds: string[]; damageInput?: RollInput; flatChecks?: FlatCheckInputMap },
  ): Promise<ActionResult & { result?: RollResult; canHeroReroll?: boolean; flatReroll?: FlatCheckRerollContext | null }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const act = engine.getItemActivation(actorId, msg.itemId, msg.activationId);
    if (!act) return { ok: false, error: 'Эта активация предмета не найдена' };
    if (!act.ready) return { ok: false, error: act.readyHint ?? 'Предмет нельзя активировать сейчас' };
    if (act.exhausted) return { ok: false, error: 'Использования этой активации исчерпаны' };
    if (!act.save) return { ok: false, error: 'Эта активация не требует спасброска' };
    const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
    return this.saveRoll(
      {
        targets: msg.targetIds,
        statistic: act.save.statistic,
        dc: act.save.dc,
        basic: act.save.basic,
        title,
        originId: actorId,
        ...(msg.flatChecks ? { flatChecks: msg.flatChecks } : {}),
        itemActivation: { actorId, itemId: msg.itemId, activationId: msg.activationId },
      },
      { spellInteractive: false, ...(msg.damageInput ? { damageInput: msg.damageInput } : {}) },
    );
  }

  async heroRerollFromPhone(
    actorId: string,
    msg: {
      checkKind: 'roll' | 'basic-action' | 'special' | 'gm-ask' | 'flat-check';
      request?: RollRequest | BasicActionRequest;
      specialKind?: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'repair-wand' | 'drug-activation' | 'overcharge-wand' | 'magus-spellstrike';
      specialPayload?: Record<string, unknown>;
      flatReroll?: FlatCheckRerollContext | null;
      gmContext?: {
        kind: import('@lodge/sync').PhoneGmRollAsk['kind'];
        request?: RollRequest;
        afflictionId?: string;
        conditionId?: string;
        saveSessionId?: string;
      };
      targetId?: string | null;
      input?: RollInput;
    },
  ): Promise<{
    ok: boolean;
    result?: RollResult;
    secret?: boolean;
    canHeroReroll?: boolean;
    flatReroll?: FlatCheckRerollContext | null;
    craftPending?: import('@lodge/core').CraftPendingInfo | null;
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
    note?: string | null;
    notes?: string[];
    error?: string;
  }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    if (msg.checkKind === 'flat-check' && msg.flatReroll) {
      const res = await this.rerollFlatCheck(0, {
        spendHeroPoint: true,
        dice: msg.input?.dice,
        actorIdOverride: actorId,
        contextOverride: msg.flatReroll,
      });
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        canHeroReroll: Boolean(res.canHeroReroll),
        ...(res.flatReroll ? { flatReroll: res.flatReroll } : {}),
        ...(res.note ? { note: res.note } : {}),
        ...(res.error ? { error: res.error } : {}),
      };
    }
    if (msg.checkKind === 'gm-ask' && (msg.gmContext?.kind === 'dying' || msg.gmContext?.kind === 'recovery')) {
      const kind = msg.gmContext.kind;
      const condId = msg.gmContext.conditionId;
      const matching = [...this.journal]
        .reverse()
        .find(
          (ev) =>
            !ev.undone &&
            ev.actorId === actorId &&
            ev.reroll?.kind === kind &&
            (!condId || ev.reroll.conditionId === condId),
        );
      if (matching) {
        const res = await this.journalReroll(matching.id, { spendHeroPoint: true, dice: msg.input?.dice, fromActorId: actorId });
        return {
          ok: res.ok,
          ...(res.result ? { result: res.result } : {}),
          ...(res.overcharge ? { overcharge: res.overcharge } : {}),
          canHeroReroll: false,
          note: 'Переброс очком героизма',
          ...(res.error ? { error: res.error } : {}),
        };
      }
    }
    if (msg.checkKind === 'special' && (msg.specialKind === 'overcharge-wand' || msg.specialKind === 'drug-activation')) {
      const targetItemId = String(msg.specialPayload?.['itemId'] ?? '');
      const matching = [...this.journal]
        .reverse()
        .find(
          (ev) =>
            !ev.undone &&
            ev.actorId === actorId &&
            ev.reroll?.kind === msg.specialKind &&
            (!targetItemId || ev.reroll?.itemId === targetItemId),
        );
      if (matching) {
        const res = await this.journalReroll(matching.id, { spendHeroPoint: true, dice: msg.input?.dice, fromActorId: actorId });
        return {
          ok: res.ok,
          ...(res.result ? { result: res.result } : {}),
          ...(res.overcharge ? { overcharge: res.overcharge } : {}),
          canHeroReroll: false,
          note: 'Переброс очком героизма',
          ...(res.error ? { error: res.error } : {}),
        };
      }
    }
    const currentHp = this.heroPointsOf(actorId);
    if (currentHp <= 0) return { ok: false, error: 'Очки героизма закончились' };

    // Если открыто живое окно спасброска для этого героя — тратим очко героизма в его отмене и перебрасываем прямо в нём
    // (БЕЗ создания отдельной лишней записи в журнале!).
    if (msg.checkKind === 'gm-ask' && msg.gmContext?.kind === 'save' && msg.gmContext.request) {
      const sess = this.activeSaveSession;
      if (sess && !sess.settled && (!msg.gmContext.saveSessionId || msg.gmContext.saveSessionId === sess.id)) {
        const row = sess.group.targets.find((t) => t.actorId === actorId);
        if (row) {
          const spentLive = await engine.command(actorId, { type: 'counter', name: 'heroPoints', value: currentHp - 1 });
          if (!spentLive.ok) return { ok: false, error: spentLive.error ?? 'Не удалось потратить очко героизма' };
          if (spentLive.undo) sess.heroPointUndos.push(spentLive.undo);
          sess.heroRerolled.add(actorId);
          row.heroRerolled = true;
          this.pushSoon();
          await this.rollSaveTargetForSession(sess, actorId, msg.input ?? {}, false);
          return {
            ok: true,
            ...(row.result ? { result: row.result } : {}),
            canHeroReroll: false,
            note: 'Переброс очком героизма (обновлено в окне спасброска)',
          };
        }
      }
    }

    const spent = await this.command(actorId, { type: 'counter', name: 'heroPoints', value: currentHp - 1 });
    if (!spent.ok) return { ok: false, error: spent.error ?? 'Не удалось потратить очко героизма' };

    if (msg.checkKind === 'special' && msg.specialKind) {
      const payload =
        msg.specialKind === 'drug-activation' || msg.specialKind === 'magus-spellstrike'
          ? { ...(msg.specialPayload ?? {}), skipConsume: true }
          : (msg.specialPayload ?? {});
      const res = await this.specialRollFromPhone(actorId, {
        kind: msg.specialKind,
        payload,
        input: msg.input ?? {},
      });
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(res.result?.kind === 'check' && res.result.secret ? { secret: true } : {}),
        canHeroReroll: false,
        ...(res.craftPending ? { craftPending: res.craftPending } : {}),
        note: res.note ? `Переброс очком героизма · ${res.note}` : 'Переброс очком героизма',
        ...(res.error ? { error: res.error } : {}),
      };
    }

    if (msg.checkKind === 'gm-ask' && msg.gmContext) {
      const ctx = msg.gmContext;
      if (ctx.kind === 'save' && ctx.request) {
        const res = await this.roll(actorId, ctx.request, { interactive: false, input: msg.input ?? {}, ignoreMap: true });
        return {
          ok: res.ok,
          ...(res.result ? { result: res.result } : {}),
          ...(res.secret ? { secret: true } : {}),
          canHeroReroll: false,
          note: 'Переброс очком героизма',
          ...(res.error ? { error: res.error } : {}),
        };
      }
      if (ctx.kind === 'affliction' && ctx.afflictionId) {
        const res = await this.afflictionSave(actorId, ctx.afflictionId, null, { input: msg.input ?? {}, interactive: false, bypassPhone: true });
        const affVisible = this.isAfflictionVisibleToPhone(actorId, ctx.afflictionId);
        const maskedResult =
          !affVisible && res.result?.kind === 'check'
            ? { ...res.result, title: 'Испытание: Неизвестный недуг', dc: null, notes: [] }
            : res.result;
        const safeNote = affVisible ? res.outcomeNote : (res.result?.kind === 'check' ? res.result.outcomeLabel : null);
        return {
          ok: res.ok,
          ...(maskedResult ? { result: maskedResult } : {}),
          canHeroReroll: false,
          note: safeNote ? `Переброс очком героизма · ${safeNote}` : 'Переброс очком героизма',
          ...(res.error ? { error: res.error } : {}),
        };
      }
      if (ctx.kind === 'recovery' && ctx.conditionId) {
        const res = await engine.recovery(actorId, ctx.conditionId, { input: msg.input ?? {}, interactive: false });
        if (res.ok && res.result) this.record({ kind: 'roll', actorId, actorName: this.actorName(actorId), title: `Переброс очком героизма · ${res.result.title}`, roll: res.result }, res.undo);
        this.problems();
        return { ok: res.ok, ...(res.result ? { result: res.result } : {}), canHeroReroll: false, note: 'Переброс очком героизма', ...(res.error ? { error: res.error } : {}) };
      }
      if (ctx.kind === 'dying') {
        const res = await engine.dyingRecovery(actorId, { input: msg.input ?? {}, interactive: false });
        if (res.ok && res.result) this.record({ kind: 'roll', actorId, actorName: this.actorName(actorId), title: `Переброс очком героизма · ${res.result.title}`, roll: res.result }, res.undo);
        this.problems();
        return { ok: res.ok, ...(res.result ? { result: res.result } : {}), canHeroReroll: false, note: 'Переброс очком героизма', ...(res.error ? { error: res.error } : {}) };
      }
    }

    if (msg.checkKind === 'basic-action' && msg.request) {
      const req = { ...(msg.request as BasicActionRequest), ...(msg.targetId !== undefined ? { targetId: msg.targetId } : {}) };
      const res = await this.basicAction(actorId, req, { interactive: false, input: msg.input ?? {}, ignoreMap: true });
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(res.secret ? { secret: true } : {}),
        canHeroReroll: false,
        ...(res.note ? { note: `Переброс очком героизма · ${res.note}` } : { note: 'Переброс очком героизма' }),
        ...(res.notes ? { notes: res.notes } : {}),
        ...(res.error ? { error: res.error } : {}),
      };
    }

    if (!msg.request) return { ok: false, error: 'Нечего перебрасывать' };
    const req = msg.request as RollRequest;
    const res = await this.roll(actorId, req, {
      interactive: false,
      input: msg.input ?? {},
      ignoreMap: true,
      ...(msg.targetId ? { targetIds: [msg.targetId] } : {}),
      spendSlot: false,
    });
    return {
      ok: res.ok,
      ...(res.result ? { result: res.result } : {}),
      ...(res.secret ? { secret: true } : {}),
      canHeroReroll: false,
      note: 'Переброс очком героизма',
      ...(res.error ? { error: res.error } : {}),
    };
  }

  /** Отправляет напоминания о реакциях на телефоны игроков и записывает их Ведущему в журнал Ложи. */
  emitReactionReminders(reminders: import('@lodge/core').ReactionReminder[]): void {
    if (!reminders.length) return;
    for (const reminder of reminders) {
      const kindLabel = reminder.freeAction ? 'Свободное действие' : 'Реакция';
      this.record({
        kind: 'action',
        actorId: reminder.actorId,
        actorName: reminder.actorName,
        title: `⚡ ${kindLabel}: ${reminder.title}`,
        lines: [reminder.triggerText, reminder.effectText],
        gmOnly: true,
      }, null);
      this.observer?.reactionReminder?.(reminder);
    }
  }

  /** Отмечает реакцию героя потраченной до начала следующего хода (по кнопке в Путеискателе). */
  async markReactionUsed(actorId: string, used: boolean): Promise<boolean> {
    if (!this.engine?.has(actorId)) return false;
    const ok = await this.engine.setReactionUsed(actorId, used);
    if (ok && used) {
      this.record({
        kind: 'action',
        actorId,
        actorName: this.actorName(actorId),
        title: '⚡ Реакция потрачена до начала следующего хода',
        lines: [],
        gmOnly: true,
      }, null);
    }
    return ok;
  }

  private async resolveIdentifyTarget(
    actorId: string,
    payload: Record<string, unknown>,
  ): Promise<{
    itemId: string | null;
    displayName: string;
    realName: string;
    alchemical: boolean;
    dc: number;
    skills: string[];
    chosenSkill: string;
    skillLabel: string;
    trained: boolean;
    alreadyIdentified: boolean;
  }> {
    const SKILL_NAMES: Record<string, string> = {
      arcana: 'Аркана',
      nature: 'Природа',
      occultism: 'Оккультизм',
      religion: 'Религия',
      crafting: 'Ремесло',
    };
    const engine = await this.ready();
    const sheet = await engine.sheet(actorId);
    const wantedId = typeof payload['itemId'] === 'string' && payload['itemId'] ? payload['itemId'] : null;
    const fallbackName = String(payload['name'] ?? 'Предмет');
    const findRow = (rows: import('@lodge/core').ItemRowView[]): import('@lodge/core').ItemRowView | null => {
      for (const row of rows) {
        if (wantedId && row.id === wantedId) return row;
        const inside = findRow(row.children ?? []);
        if (inside) return inside;
      }
      return null;
    };
    let found: import('@lodge/core').ItemRowView | null = null;
    if (wantedId && sheet.inventory) {
      for (const sec of sheet.inventory.sections) {
        found = findRow(sec.items);
        if (found) break;
      }
    }
    const check = found?.identify ?? {
      skills: ['arcana', 'nature', 'occultism', 'religion'],
      dc: typeof payload['dc'] === 'number' ? payload['dc'] : 15,
      alchemical: false,
    };
    const skillMap = new Map(sheet.skills.map((s) => [s.slug, s]));
    const requested = typeof payload['statistic'] === 'string' && check.skills.includes(payload['statistic']) ? payload['statistic'] : null;
    const ranked = [...check.skills].sort((a, b) => {
      const sa = skillMap.get(a);
      const sb = skillMap.get(b);
      const trA = (sa?.rank ?? 0) >= 1 ? 1 : 0;
      const trB = (sb?.rank ?? 0) >= 1 ? 1 : 0;
      if (trB !== trA) return trB - trA;
      return (sb?.value ?? -99) - (sa?.value ?? -99);
    });
    const chosenSkill = requested ?? ranked[0] ?? 'arcana';
    const stat = skillMap.get(chosenSkill);
    const skillLabel = stat?.label ?? SKILL_NAMES[chosenSkill] ?? chosenSkill;
    return {
      itemId: found?.id ?? wantedId,
      displayName: found?.name ?? fallbackName,
      realName: found?.realName ?? found?.name ?? fallbackName,
      alchemical: check.alchemical,
      dc: check.dc,
      skills: check.skills,
      chosenSkill,
      skillLabel,
      trained: (stat?.rank ?? 0) >= 1,
      alreadyIdentified: Boolean(found && found.identified),
    };
  }

  async specialRollFromPhone(
    actorId: string,
    msg: {
      kind: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'inventor-explode' | 'identify' | 'activate-item' | 'overcharge-wand' | 'repair-wand' | 'drug-activation' | 'magus-spellstrike';
      payload: Record<string, unknown>;
      input?: RollInput;
      previewOnly?: boolean;
    },
  ): Promise<{
    ok: boolean;
    preview?: RollPreview;
    result?: RollResult;
    note?: string;
    error?: string;
    canHeroReroll?: boolean;
    flatReroll?: FlatCheckRerollContext | null;
    craftPending?: import('@lodge/core').CraftPendingInfo | null;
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
  }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const p = msg.payload ?? {};

    if (msg.previewOnly) {
      if (msg.kind === 'magus-spellstrike') {
        const res = await engine.magusSpellstrike(
          actorId,
          {
            strikeIndex: Number(p['strikeIndex'] ?? 0) || 0,
            entryId: typeof p['entryId'] === 'string' ? p['entryId'] : null,
            spellId: String(p['spellId'] ?? ''),
            rank: Number(p['rank'] ?? 1) || 1,
            slotIndex: typeof p['slotIndex'] === 'number' ? p['slotIndex'] : null,
            targetId: typeof p['targetId'] === 'string' && p['targetId'] ? p['targetId'] : null,
            map: Math.min(2, Math.max(0, Math.trunc(Number(p['map'] ?? 0) || 0))) as 0 | 1 | 2,
            itemCast: (p['itemCast'] as import('@lodge/core').ItemCastContext | null | undefined) ?? null,
          },
          { previewOnly: true, ignoreMap: true, skipConsume: p['skipConsume'] === true },
        );
        if (!res.ok || !res.preview) return { ok: false, error: res.error ?? 'Не удалось подготовить «Зачарованный удар»' };
        return { ok: true, preview: res.preview };
      }
      if (msg.kind === 'activate-item') {
        const itemId = String(p['itemId'] ?? '');
        const activationId = typeof p['activationId'] === 'string' && p['activationId'] ? p['activationId'] : 'desc-0';
        const targetId = typeof p['targetId'] === 'string' && p['targetId'] ? p['targetId'] : null;
        const act = engine.getItemActivation(actorId, itemId, activationId);
        if (!act) return { ok: false, error: 'Активация предмета не найдена' };
        if (!act.ready) return { ok: false, error: act.readyHint ?? 'Предмет нельзя активировать сейчас' };
        if (act.exhausted) return { ok: false, error: 'Использования этой активации исчерпаны' };
        const flatChecks = engine.detectItemCastFlatChecks(actorId, itemId, false, targetId ? [targetId] : [], activationId);
        const hasRoll = Boolean(act.roll && !act.roll.fullRestore);
        const allowAlly = Boolean(act.allowAllyTarget);
        const allies = allowAlly
          ? engine
              .list()
              .filter((a) => a.id === actorId || (a.alliance !== 'opposition' && (a.alliance === 'party' || a.type === 'character' || a.masterId === actorId)))
              .map((a) => ({ id: a.id, name: a.id === actorId ? `${a.name} (себя)` : a.name }))
          : [];
        const smartRecipient = allowAlly
          ? (targetId && allies.some((a) => a.id === targetId && a.id !== actorId) ? targetId : actorId)
          : (targetId ?? actorId);
        if (!hasRoll && !flatChecks.length && !(allowAlly && p['forceDialog'] && allies.length > 1)) return { ok: true };
        const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
        if (hasRoll && act.roll) {
          const request=engine.activationRollRequest(actorId,itemId,act.itemName,act.roll,smartRecipient);
          const preview = await this.prepareRollPreview(
            actorId, request,
            { ignoreMap: true, ...(request.kind!=='check' && smartRecipient ? { targetIds: [smartRecipient] } : {}) },
          );
          if (!preview) return { ok: false, error: 'Не удалось подготовить бросок активации' };
          if (flatChecks.length) preview.flatChecks = flatChecks;
          if (allies.length > 1) {
            preview.recipientOptions = allies;
            preview.selectedRecipientId = smartRecipient;
          }
          return { ok: true, preview };
        }
        return {
          ok: true,
          preview: {
            kind: 'check',
            actorId,
            title,
            modifiers: [],
            total: null,
            formula: null,
            dc: null,
            dcLabel: null,
            target: smartRecipient ? { id: smartRecipient, name: this.actorName(smartRecipient) } : null,
            rollTwice: false,
            dice: [],
            flatChecks,
            ...(allies.length > 1 ? { recipientOptions: allies, selectedRecipientId: smartRecipient } : {}),
          },
        };
      }
      if (msg.kind === 'overcharge-wand') {
        const itemId = String(p['itemId'] ?? '');
        const sheet = await engine.sheet(actorId);
        const wand = sheet.spellcasting.items.find((it) => it.itemId === itemId);
        if (!wand) return { ok: false, error: 'Палочка не найдена' };
        return {
          ok: true,
          preview: {
            kind: 'check',
            actorId,
            title: `Перегрузка: ${wand.name} (КС 10)`,
            modifiers: [{ slug: 'flat', label: 'Чистая проверка', value: 0, type: 'untyped', enabled: true, itemId: null }],
            total: 0,
            formula: null,
            dc: 10,
            dcLabel: 'Успех — сломана, провал — уничтожена',
            target: null,
            rollTwice: false,
            dice: [{ number: 1, faces: 20, label: null }],
          },
        };
      }
      let checkReq: RollRequest | null = null;
      if (msg.kind === 'repair-wand') {
        const itemId = String(p['itemId'] ?? '');
        const sheet = await engine.sheet(actorId);
        const wand = sheet.spellcasting.items.find((it) => it.itemId === itemId);
        if (!wand) return { ok: false, error: 'Палочка не найдена' };
        const dc = wand.repairDc ?? 14;
        checkReq = { kind: 'check', statistic: 'crafting', dc, title: `Починка палочки: ${wand.name}` };
      } else if (msg.kind === 'drug-activation') {
        const itemId = String(p['itemId'] ?? '');
        const activationId = typeof p['activationId'] === 'string' && p['activationId'] ? p['activationId'] : 'desc-0';
        const act = engine.getItemActivation(actorId, itemId, activationId);
        if (!act?.drugAffliction) return { ok: false, error: 'Испытание препарата не найдено' };
        const dc = act.drugAffliction.dc ?? 14;
        checkReq = { kind: 'check', statistic: act.drugAffliction.save, dc, title: `Препарат: ${act.itemName}` };
      } else if (msg.kind === 'repair-shield') {
        const sheet = await engine.sheet(actorId);
        const itemId = String(p['itemId'] ?? '');
        let dc = typeof p['dc'] === 'number' ? p['dc'] : undefined;
        if (dc === undefined && sheet.inventory) {
          for (const sec of sheet.inventory.sections) {
            const found = sec.items.find((it) => it.id === itemId);
            if (found?.hp) dc = found.hp.repairDc;
          }
        }
        checkReq = { kind: 'check', statistic: 'crafting', dc: dc ?? 14, title: 'Починка щита' };
      } else if (msg.kind === 'affliction-save') {
        const sheet = await engine.sheet(actorId);
        const aff = sheet.afflictions?.find((a) => a.id === String(p['afflictionId'] ?? ''));
        if (!aff) return { ok: false, error: 'Недуг не найден' };
        checkReq = {
          kind: 'check',
          statistic: aff.save,
          dc: aff.dc,
          title: aff.revealed ? `Недуг «${aff.name}»` : 'Испытание: Неизвестный недуг',
          ...(aff.treatBonus ? { bonus: { label: 'Лечение болезни', value: aff.treatBonus, type: 'circumstance' as const } } : {}),
        };
        const preview = await this.prepareRollPreview(actorId, checkReq, { ignoreMap: true });
        if (preview && !aff.revealed) {
          preview.dc = null;
          preview.dcLabel = null;
          preview.dcHidden = true;
        }
        return preview ? { ok: true, preview } : { ok: false, error: 'Не удалось подготовить бросок' };
      } else if (msg.kind === 'treat-affliction') {
        const sheet = await engine.sheet(actorId);
        const aff = sheet.afflictions?.find((a) => a.id === String(p['afflictionId'] ?? ''));
        if (!aff) return { ok: false, error: 'Недуг не найден' };
        checkReq = { kind: 'check', statistic: 'medicine', dc: aff.dc, title: aff.revealed ? `Лечить: ${aff.name}` : 'Лечить болезнь' };
        const preview = await this.prepareRollPreview(actorId, checkReq, { ignoreMap: true });
        if (preview && !aff.revealed) {
          preview.dc = null;
          preview.dcLabel = null;
          preview.dcHidden = true;
        }
        return preview ? { ok: true, preview } : { ok: false, error: 'Не удалось подготовить бросок' };
      } else if (msg.kind === 'exploit-vulnerability') {
        const targetId = String(p['targetId'] ?? '');
        const sheet = await engine.sheet(actorId);
        const skillSlug = sheet.thaumaturge?.esotericSkill?.slug ?? 'occultism';
        checkReq = { kind: 'check', statistic: skillSlug, targetId, title: `Эксплуатировать уязвимость: ${this.actorName(targetId)}` };
      } else if (msg.kind === 'craft-item') {
        const uuid = String(p['uuid'] ?? '');
        const hasFormula = typeof p['hasFormula'] === 'boolean' ? p['hasFormula'] : undefined;
        let dc = typeof p['dc'] === 'number' ? p['dc'] : undefined;
        let itemName = String(p['name'] ?? 'Предмет');
        try {
          const check = await engine.previewCraftRequirements?.(actorId, uuid, {
            hasFormula,
            quantity: typeof p['quantity'] === 'number' ? p['quantity'] : undefined,
            spendCoins: typeof p['spendCoins'] === 'boolean' ? p['spendCoins'] : undefined,
          });
          if (check) {
            dc = check.craftDc;
            itemName = check.name;
          }
        } catch (err) {
          return { ok: false, error: (err as Error).message };
        }
        checkReq = { kind: 'check', statistic: 'crafting', dc: dc ?? 14, title: `Ремесло: ${itemName}` };
      } else if (msg.kind === 'inventor-overdrive') {
        checkReq = { kind: 'check', statistic: 'crafting', title: 'Перегрузка (Изобретатель)' };
      } else if (msg.kind === 'inventor-explode') {
        const sheet = await engine.sheet(actorId);
        const formula = sheet.crafting?.inventor?.explodeDamage ?? '2d6';
        checkReq = { kind: 'inline-damage', formula, types: ['fire'], title: `Взрыв (${formula} огня)` };
      } else if (msg.kind === 'identify') {
        const info = await this.resolveIdentifyTarget(actorId, p);
        checkReq = {
          kind: 'check',
          statistic: info.chosenSkill,
          dc: info.dc,
          title: `${info.alchemical ? 'Опознать алхимию' : 'Опознать магию'}: ${info.displayName} (${info.skillLabel})`,
        };
      }
      if (!checkReq) return { ok: false, error: 'Неизвестный тип броска' };
      const preview = await this.prepareRollPreview(actorId, checkReq, { ignoreMap: true });
      return preview ? { ok: true, preview } : { ok: false, error: 'Не удалось подготовить бросок' };
    }

    const input = msg.input ?? {};
    if (msg.kind === 'magus-spellstrike') {
      const res = await this.magusSpellstrike(
        actorId,
        {
          strikeIndex: Number(p['strikeIndex'] ?? 0) || 0,
          entryId: typeof p['entryId'] === 'string' ? p['entryId'] : null,
          spellId: String(p['spellId'] ?? ''),
          rank: Number(p['rank'] ?? 1) || 1,
          slotIndex: typeof p['slotIndex'] === 'number' ? p['slotIndex'] : null,
          targetId: typeof p['targetId'] === 'string' && p['targetId'] ? p['targetId'] : null,
          map: Math.min(2, Math.max(0, Math.trunc(Number(p['map'] ?? 0) || 0))) as 0 | 1 | 2,
          itemCast: (p['itemCast'] as import('@lodge/core').ItemCastContext | null | undefined) ?? null,
        },
        { input, interactive: false, ignoreMap: true, fromPhone: true, skipConsume: p['skipConsume'] === true },
      );
      return {
        ok: res.ok,
        ...(res.rollResult ? { result: res.rollResult } : {}),
        ...(res.note ? { note: res.note } : {}),
        ...(res.saveSpec ? { saveSpec: res.saveSpec } : {}),
        canHeroReroll: res.ok ? this.canActorHeroReroll(actorId, res.rollResult ?? undefined) : false,
        ...(res.error ? { error: res.error } : {}),
      };
    }
    if (msg.kind === 'repair-shield') {
      const res = await this.repairShield(actorId, String(p['itemId'] ?? ''), typeof p['dc'] === 'number' ? p['dc'] : undefined, { input, interactive: false });
      return { ok: res.ok, result: res.result, error: res.error, canHeroReroll: this.canActorHeroReroll(actorId, res.result) };
    }
    if (msg.kind === 'affliction-save') {
      const affId = String(p['afflictionId'] ?? '');
      const res = await this.afflictionSave(actorId, affId, null, { input, interactive: false, bypassPhone: true });
      const affVisible = this.isAfflictionVisibleToPhone(actorId, affId);
      const maskedResult =
        !affVisible && res.result?.kind === 'check'
          ? { ...res.result, title: 'Испытание: Неизвестный недуг', dc: null, notes: [] }
          : res.result;
      const safeNote = affVisible ? res.outcomeNote : (res.result?.kind === 'check' ? (res.result.outcomeLabel ?? undefined) : undefined);
      return { ok: res.ok, result: maskedResult, note: safeNote, error: res.error, canHeroReroll: this.canActorHeroReroll(actorId, maskedResult) };
    }
    if (msg.kind === 'treat-affliction') {
      const res = await this.treatAffliction(actorId, String(p['afflictionId'] ?? ''), { input, interactive: false });
      return { ok: res.ok, result: res.result, error: res.error, canHeroReroll: this.canActorHeroReroll(actorId, res.result) };
    }
    if (msg.kind === 'exploit-vulnerability') {
      const prefer = p['prefer'] === 'mortal' || p['prefer'] === 'antithesis' ? p['prefer'] : 'auto';
      const res = await this.exploitVulnerability(actorId, String(p['targetId'] ?? ''), prefer, { input, interactive: false });
      return {
        ok: res.ok,
        result: res.rollResult ?? undefined,
        note: res.note ?? undefined,
        canHeroReroll: this.canActorHeroReroll(actorId, res.rollResult ?? undefined),
        error: res.error,
      };
    }
    if (msg.kind === 'craft-item') {
      const cmd: EngineCommand = {
        type: 'craftItem',
        uuid: String(p['uuid'] ?? ''),
        ...(typeof p['quantity'] === 'number' ? { quantity: p['quantity'] } : {}),
        ...(typeof p['extraDays'] === 'number' ? { extraDays: p['extraDays'] } : {}),
        ...(typeof p['spendCoins'] === 'boolean' ? { spendCoins: p['spendCoins'] } : {}),
        ...(typeof p['hasFormula'] === 'boolean' ? { hasFormula: p['hasFormula'] } : {}),
        ...(typeof p['spellUuid'] === 'string' && p['spellUuid'] ? { spellUuid: p['spellUuid'] } : {}),
        ...(p['step'] === 'check' || p['step'] === 'finish' ? { step: p['step'] } : {}),
        ...(typeof p['outcome'] === 'string' ? { outcome: p['outcome'] as 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' } : {}),
      };
      const res = await engine.command(actorId, cmd, { input, interactive: false });
      if (res.undo || (res.ok && res.rollResult)) {
        this.record(
          {
            kind: 'command',
            actorId,
            actorName: this.actorName(actorId),
            title: `📱 ${res.note || 'Ремесло'}`,
            ...(res.rollResult ? { roll: res.rollResult } : {}),
          },
          res.undo ?? undefined,
        );
      }
      this.problems();
      return {
        ok: res.ok,
        result: res.rollResult ?? undefined,
        note: res.note ?? undefined,
        ...(res.craftPending ? { craftPending: res.craftPending } : {}),
        canHeroReroll: res.ok && !res.craftPending ? this.canActorHeroReroll(actorId, res.rollResult ?? undefined) : false,
        error: res.error,
      };
    }
    if (msg.kind === 'inventor-overdrive') {
      const res = await engine.command(actorId, { type: 'inventorOverdrive' }, { input, interactive: false });
      if (res.undo || (res.ok && res.rollResult)) {
        this.record(
          { kind: 'command', actorId, actorName: this.actorName(actorId), title: `📱 ${res.note || 'Перегрузка'}`, ...(res.rollResult ? { roll: res.rollResult } : {}) },
          res.undo ?? undefined,
        );
      }
      this.problems();
      return {
        ok: res.ok,
        result: res.rollResult ?? undefined,
        note: res.note ?? undefined,
        canHeroReroll: this.canActorHeroReroll(actorId, res.rollResult ?? undefined),
        error: res.error,
      };
    }
    if (msg.kind === 'inventor-explode') {
      const targetIds = Array.isArray(p['targetIds']) ? p['targetIds'].map(String) : undefined;
      const unstableDie = typeof p['unstableDie'] === 'number' && Number.isFinite(p['unstableDie']) ? Math.trunc(p['unstableDie']) : undefined;
      const res = await engine.command(
        actorId,
        { type: 'inventorExplode', ...(targetIds ? { targetIds } : {}) },
        { input, interactive: false, ...(unstableDie !== undefined ? { unstableDie } : {}) },
      );
      if (res.undo || (res.ok && res.rollResult)) {
        this.record(
          { kind: 'command', actorId, actorName: this.actorName(actorId), title: `📱 ${res.note || 'Взрыв'}`, ...(res.rollResult ? { roll: res.rollResult } : {}) },
          res.undo ?? undefined,
        );
      }
      this.problems();
      return { ok: res.ok, result: res.rollResult ?? undefined, note: res.note ?? undefined, error: res.error };
    }
    if (msg.kind === 'overcharge-wand') {
      const itemId = String(p['itemId'] ?? '');
      const res = await this.overchargeWand(actorId, itemId, { input, interactive: false, fromPhone: true });
      return {
        ok: res.ok,
        ...(res.result ? { result: res.result } : {}),
        ...(res.overcharge ? { overcharge: res.overcharge } : {}),
        note: res.note ?? undefined,
        error: res.error,
        canHeroReroll: Boolean(res.ok && res.result && this.canActorHeroReroll(actorId, res.result)),
      };
    }
    if (msg.kind === 'repair-wand') {
      const itemId = String(p['itemId'] ?? '');
      const res = await this.repairWand(actorId, itemId, { input, interactive: false, fromPhone: true });
      return { ok: res.ok, result: res.result, note: res.note ?? undefined, error: res.error, canHeroReroll: this.canActorHeroReroll(actorId, res.result) };
    }
    if (msg.kind === 'drug-activation') {
      const itemId = String(p['itemId'] ?? '');
      const activationId = typeof p['activationId'] === 'string' && p['activationId'] ? p['activationId'] : null;
      const targetId = typeof p['targetId'] === 'string' && p['targetId'] ? p['targetId'] : null;
      const skipConsume = p['skipConsume'] === true;
      const voluntaryFail = p['voluntaryFail'] === true;
      const res = await this.drugActivation(actorId, itemId, activationId, targetId, { input, interactive: false, fromPhone: true, skipConsume, voluntaryFail });
      return { ok: res.ok, result: res.result, note: res.note ?? undefined, error: res.error, canHeroReroll: !voluntaryFail && this.canActorHeroReroll(actorId, res.result) };
    }
    if (msg.kind === 'activate-item') {
      const itemId = String(p['itemId'] ?? '');
      const activationId = typeof p['activationId'] === 'string' && p['activationId'] ? p['activationId'] : 'desc-0';
      const targetId = (typeof input.recipientId === 'string' && input.recipientId)
        ? input.recipientId
        : (typeof p['targetId'] === 'string' && p['targetId'] ? p['targetId'] : null);
      const act = engine.getItemActivation(actorId, itemId, activationId);
      if (!act) return { ok: false, error: 'Активация предмета не найдена' };
      if (!act.ready) return { ok: false, error: act.readyHint ?? 'Предмет нельзя активировать сейчас' };
      if (act.exhausted) return { ok: false, error: 'Использования этой активации исчерпаны' };
      const flatPrompts = input.skipFlatChecks
        ? []
        : engine.detectItemCastFlatChecks(actorId, itemId, false, targetId ? [targetId] : [], activationId);
      if (flatPrompts.length) {
        const evaluated = evaluateFlatChecks(flatPrompts, input.flatChecks);
        const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
        if (failed) {
          const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
          const failedRes = makeFlatCheckFailedResult(
            { id: actorId, name: this.actorName(actorId) },
            title,
            failed,
            evaluated.outcomes,
            false,
            targetId ? { id: targetId, name: this.actorName(targetId) } : null,
          );
          const flatReroll: FlatCheckRerollContext = {
            failed,
            remaining: evaluated.remainingAfterCasterFail,
            actionKind: 'activate-item',
            targetId,
            targetIds: targetId ? [targetId] : [],
            input: { ...(input ?? {}), skipFlatChecks: true },
            activateItem: { itemId, activationId, targetId },
          };
          const recEv = this.record(
            {
              kind: 'roll',
              actorId,
              actorName: failedRes.actorName,
              title: `📱 ${failedRes.title}`,
              roll: failedRes,
              flatReroll,
            },
            null,
          );
          if (recEv) flatReroll.eventId = recEv.id;
          this.problems();
          return {
            ok: true,
            result: failedRes,
            note: failedRes.outcomeLabel ?? 'Провалена чистая проверка',
            canHeroReroll: this.canActorHeroReroll(actorId, failedRes),
            flatReroll,
          };
        }
      }
      const res = await engine.command(
        actorId,
        { type: 'activateItem', itemId, activationId, ...(targetId ? { targetId } : {}) },
        { input, interactive: false },
      );
      if (res.undo || (res.ok && res.rollResult)) {
        this.record(
          {
            kind: 'command',
            actorId,
            actorName: this.actorName(actorId),
            title: `📱 ${res.note || act.itemName}`,
            ...(res.rollResult ? { roll: res.rollResult } : {}),
          },
          res.undo ?? undefined,
        );
      }
      this.problems();
      return { ok: res.ok, result: res.rollResult ?? undefined, note: res.note ?? undefined, error: res.error };
    }
    if (msg.kind === 'identify') {
      const info = await this.resolveIdentifyTarget(actorId, p);
      if (info.alreadyIdentified) {
        return { ok: true, note: `«${info.realName}» уже опознан` };
      }
      const actionTitle = `${info.alchemical ? 'Опознать алхимию' : 'Опознать магию'}: ${info.displayName}`;
      const res = await engine.roll(
        actorId,
        { kind: 'check', statistic: info.chosenSkill, dc: info.dc, title: `${actionTitle} (${info.skillLabel})` },
        { input, interactive: false, ignoreMap: true },
      );
      if (!res.ok || !res.result) {
        return { ok: false, error: res.error ?? 'Проверка опознания не состоялась' };
      }
      const checkRes = res.result.kind === 'check' ? res.result : null;
      const outcome = checkRes?.outcome ?? null;
      const succeeded = outcome === 'success' || outcome === 'criticalSuccess';
      const untrainedNote = info.trained ? '' : ` (внимание: персонаж не обучен навыку «${info.skillLabel}»)`;
      if (succeeded) {
        let identifyUndo: UndoRecord | null = null;
        if (info.itemId) {
          const cmdRes = await this.engine!.command(actorId, { type: 'identify', itemId: info.itemId, value: true }, { interactive: false });
          identifyUndo = cmdRes.undo ?? null;
        }
        this.record(
          {
            kind: 'roll',
            actorId,
            actorName: this.actorName(actorId),
            title: `📱 ${actionTitle} → ${info.realName}`,
            lines: [`Предмет опознан: ${info.realName}${untrainedNote}`],
            roll: checkRes ?? res.result,
          },
          identifyUndo ?? undefined,
        );
        this.problems();
        const phoneRes: RollResult = checkRes ? { ...checkRes, dc: null } : res.result;
        return {
          ok: true,
          result: phoneRes,
          note: `Предмет опознан: ${info.realName}`,
          canHeroReroll: false,
        };
      }
      const gmLine =
        outcome === 'criticalFailure'
          ? `⚠ Критический провал опознания «${info.realName}» (КС ${info.dc}): ошибочное опознание — назови игроку неверное свойство.${untrainedNote}`
          : outcome === 'failure'
            ? `Провал опознания «${info.realName}» (КС ${info.dc}): снова не раньше чем через день.${untrainedNote}`
            : `Опознание «${info.realName}» (КС ${info.dc}): реши сам.${untrainedNote}`;
      this.record({
        kind: 'roll',
        actorId,
        actorName: this.actorName(actorId),
        title: `📱 ${actionTitle} (${info.realName})`,
        lines: [gmLine],
        secret: true,
        roll: checkRes ? { ...checkRes, secret: true } : res.result,
      }, null);
      this.problems();
      const maskedPhoneRes: RollResult = checkRes
        ? { ...checkRes, dc: null, outcome: null, outcomeLabel: null, notes: [] }
        : res.result;
      return {
        ok: true,
        result: maskedPhoneRes,
        note: 'Итог опознания передан Ведущему',
        canHeroReroll: false,
      };
    }
    return { ok: false, error: 'Неизвестная операция' };
  }

  async overchargeWand(
    actorId: string,
    itemId: string,
    opts: { input?: RollInput | null; interactive?: boolean; fromPhone?: boolean } = {},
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
  }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    let input = opts.input ?? null;
    if (!input && opts.interactive !== false && engine.interactiveFor(actorId)) {
      const sheet = await engine.sheet(actorId);
      const wand = sheet.spellcasting.items.find((it) => it.itemId === itemId);
      input = await this.askRoll({
        kind: 'check',
        actorId,
        title: `Перегрузка: ${wand?.name ?? 'Палочка'} (КС 10)`,
        modifiers: [{ slug: 'flat', label: 'Чистая проверка', value: 0, type: 'untyped', enabled: true, itemId: null }],
        total: 0,
        formula: null,
        dc: 10,
        dcLabel: 'Успех — сломана, провал — уничтожена',
        target: null,
        rollTwice: false,
        dice: [{ number: 1, faces: 20, label: null }],
      });
      if (input === null) return { ok: false, canceled: true };
    }
    const res = await engine.overchargeWand(actorId, itemId, { input });
    if (res.ok && res.undo) {
      this.record(
        {
          kind: 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: `${opts.fromPhone ? '📱 ' : ''}${res.note || 'Перегрузка палочки'}`,
          ...(res.result ? { roll: res.result } : {}),
          reroll: {
            kind: 'overcharge-wand',
            dc: 10,
            itemId,
            itemName: res.itemName ?? 'Палочка',
            wandSnapshot: res.wandSnapshot,
          },
        },
        res.undo,
      );
    }
    this.problems();
    return {
      ok: res.ok,
      outcome: res.outcome,
      die: res.die,
      broken: res.broken,
      destroyed: res.destroyed,
      spellUuid: res.spellUuid,
      rank: res.rank,
      result: res.result,
      overcharge: res.ok
        ? {
            itemId,
            itemName: res.itemName ?? 'Палочка',
            broken: Boolean(res.broken),
            destroyed: Boolean(res.destroyed),
            spellUuid: res.spellUuid ?? null,
            rank: res.rank ?? 1,
            spellView: res.spellView ?? null,
            itemCast: res.itemCast ?? null,
          }
        : undefined,
      note: res.note,
      error: res.error,
    };
  }

  async repairWand(
    actorId: string,
    itemId: string,
    opts: { input?: RollInput | null; interactive?: boolean; fromPhone?: boolean } = {},
  ): Promise<{ ok: boolean; repaired?: boolean; result?: RollResult; note?: string; error?: string; canceled?: boolean }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const res = await engine.repairWandCheck(actorId, itemId, { interactive: opts.interactive, input: opts.input });
    if (res.cancelled) return { ok: false, canceled: true };
    if (res.ok && (res.undo || res.result)) {
      this.record(
        {
          kind: res.undo ? 'command' : 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: `${opts.fromPhone ? '📱 ' : ''}${res.note || 'Починка палочки'}`,
          ...(res.result ? { roll: res.result } : {}),
        },
        res.undo ?? undefined,
      );
    }
    this.problems();
    return { ok: res.ok, repaired: res.repaired, result: res.result, note: res.note, error: res.error };
  }

  async drugActivation(
    actorId: string,
    itemId: string,
    activationId: string | null = null,
    targetId: string | null = null,
    opts: { input?: RollInput | null; interactive?: boolean; fromPhone?: boolean; skipConsume?: boolean; voluntaryFail?: boolean } = {},
  ): Promise<{ ok: boolean; result?: RollResult; note?: string; error?: string; canceled?: boolean }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const res = await engine.applyDrugActivation(actorId, itemId, activationId, targetId, {
      interactive: opts.interactive,
      input: opts.input,
      skipConsume: opts.skipConsume,
      voluntaryFail: opts.voluntaryFail,
    });
    if (res.cancelled) return { ok: false, canceled: true };
    if (res.ok && (res.undo || res.result)) {
      this.record(
        {
          kind: 'roll',
          actorId,
          actorName: this.actorName(actorId),
          title: `${opts.fromPhone ? '📱 ' : ''}${res.note || 'Препарат'}`,
          ...(res.result ? { roll: res.result } : {}),
          ...(!opts.voluntaryFail && res.drugAfflictionSnapshot
            ? {
                reroll: {
                  kind: 'drug-activation' as const,
                  itemId,
                  activationId,
                  targetId,
                  itemName: res.itemName ?? 'Препарат',
                  itemLevel: res.itemLevel,
                  itemRarity: res.itemRarity,
                  itemDescription: res.itemDescription,
                  drugAfflictionSnapshot: res.drugAfflictionSnapshot,
                  createdAfflictionId: res.createdAfflictionId ?? null,
                },
              }
            : {}),
        },
        res.undo ?? undefined,
      );
    }
    this.problems();
    return { ok: res.ok, result: res.result, note: res.note, error: res.error };
  }

  async summonSearchForPhone(
    actorId: string,
    spellId: string,
    castRank: number,
    query?: string,
    itemCast?: import('@lodge/core').ItemCastContext | null,
  ): Promise<{ ok: boolean; items?: { uuid: string; name: string; level: number; traits: string[]; img: string | null }[]; error?: string }> {
    const engine = await this.ready();
    if (!engine.has(actorId)) return { ok: false, error: 'Этого актёра в кампании уже нет' };
    const spell = itemCast ? null : await this.findSpellView(actorId, spellId, castRank);
    const item = itemCast ? await this.findItemSpellView(actorId, itemCast) : null;
    const info = item?.summon ?? spell?.summon ?? spellSummonInfo(this.engine?.item(actorId, spellId), castRank);
    if (!info) return { ok: false, error: 'Это заклинание не призывает существо' };
    if (info.creatureUuid) {
      const row = this.library.reader()?.prepare("SELECT uuid, name, img FROM documents WHERE uuid = ? AND kind = 'creature'")
        .get(info.creatureUuid) as { uuid: string; name: string; img: string | null } | undefined;
      if (!row) return { ok: false, error: 'Призванное существо отсутствует в справочнике' };
      return { ok: true, items: [{ ...row, level: info.maxLevel, traits: info.traits }] };
    }
    const text = query?.trim() || undefined;
    const lists = info.traits.length
      ? await Promise.all(
          info.traits.map((tr) =>
            this.library.list({ tab: 'creature', text, levelMax: info.maxLevel, traits: [tr], limit: 60, offset: 0 }),
          ),
        )
      : [await this.library.list({ tab: 'creature', text, levelMax: info.maxLevel, limit: 80, offset: 0 })];
    const map = new Map<string, { uuid: string; name: string; level: number; traits: string[]; img: string | null }>();
    for (const list of lists) {
      for (const row of list.rows) {
        if (!map.has(row.uuid)) {
          map.set(row.uuid, {
            uuid: row.uuid,
            name: row.name,
            level: row.level ?? 0,
            traits: [],
            img: row.img ?? null,
          });
        }
      }
    }
    const items = [...map.values()].sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, 'ru')).slice(0, 80);
    return { ok: true, items };
  }

  /** Сведения для отчёта Ложи. */
  report(): { status: EngineStatus; campaign: string | null; actors: number; encounter: string | null; journal: number } {
    const encounter = this.engine && this.store.openId ? this.engine.encounter() : null;
    return {
      status: this.status,
      campaign: this.store.currentInfo()?.name ?? null,
      actors: this.engine && this.store.openId ? this.engine.list().length : 0,
      encounter: encounter ? `${encounter.name}: ${encounter.started ? `раунд ${encounter.round}` : 'не начата'}, участников ${encounter.combatants.length}` : null,
      journal: this.journal.length,
    };
  }

  stop(): void {
    for (const resolvePromise of this.questions.values()) resolvePromise(null);
    this.questions.clear();
    for (const resolvePromise of this.rollQuestions.values()) resolvePromise(null);
    this.rollQuestions.clear();
    this.store.close();
  }
}
