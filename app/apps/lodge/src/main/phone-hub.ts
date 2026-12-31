import { applySourceDiff, diff, diffIsEmpty, hpWord, MAX_CHARACTER_BYTES, sourceDiff, sourceHash, type ClientMessage, type DiagnosticLog, type PatchOp, type PhoneBinding, type PhoneCard, type PhoneCombat, type PhoneCombatant, type PhoneEvent, type PhoneGmRollAsk, type PhoneRollPrefs, type PhoneRollPreview, type PhoneTargetOption, type ServerMessage } from '@lodge/sync';
import { toPhoneCounteractTargets, type ActorSummary, type ChoiceQuestion, type EncounterView, type EngineCommand, type ReactionReminder, type RollPreview, type SheetView, type SustainReminder } from '@lodge/core';
import type { ActionResult, JournalEvent, PhoneCharacterDecision, PhoneCharacterNotice, PhoneDeviceView } from '../shared/types';
import { isCharacterData, versionDifferences } from './phone-characters';
import type { DeviceRecord, DeviceRegistry } from './devices';
import type { EngineService } from './engine-service';
import type { PhoneRollBridge } from './pending-phone-rolls';
import type { Library } from './library';
import type { StashService } from './stashes';
import type { SubsystemsService } from './subsystems';
import type { LodgeServer, OnlineDevice, PhoneActionMessage } from './server';
import type { PhoneLibrary } from './phone-library';

/** Сколько последних событий журнала видит телефон. */
const JOURNAL_ON_PHONE = 80;
/** Изменения листа собираются столько мс, прежде чем уйти на телефоны: одно действие Ведущего — одна посылка. */
const SHEET_DELAY_MS = 40;
const UNKNOWN = 'Неизвестное существо';

/** Лист персонажа, каким его видит телефон: без заметок Ведущего, служебных строк и тайн неопознанных вещей. */
export function phoneSheet(view: SheetView, maskTarget?: (id: string, fallback: string) => string): SheetView {
  // Настоящее название и свойства неопознанной вещи игроку не показываются .
  type Row = NonNullable<SheetView['inventory']>['sections'][number]['items'][number];
  const unidentifiedNames = new Map<string, string>();
  const unidentifiedIds = new Set<string>();
  const hide = (row: Row): Row => {
    if (!row.identified) {
      unidentifiedIds.add(row.id);
      unidentifiedNames.set(row.id, row.name);
    }
    return {
      ...row,
      realName: null,
      ...(!row.identified
        ? {
            identify: null,
            affliction: undefined,
            isSpellheart: false,
            affixedToId: null,
            affixedToName: null,
            wandBroken: false,
            wandRepairDc: null,
            invested: null,
            level: 0,
            price: null,
            carryChoices: (row.carryChoices ?? []).filter((c) => !c.value.startsWith('affix:')),
          }
        : {}),
      children: row.children.map(hide),
    };
  };
  const inventory = view.inventory
    ? {
        ...view.inventory,
        ...(unidentifiedIds.size > 0 ? { wealth: '—' } : {}),
        sections: view.inventory.sections.map((section) => ({ ...section, items: section.items.map(hide) })),
      }
    : view.inventory;
  const strikes = (view.strikes ?? []).map((s) => {
    if (!s.itemId || !unidentifiedIds.has(s.itemId)) return s;
    const maskedName = unidentifiedNames.get(s.itemId) ?? 'Неопознанное оружие';
    return {
      ...s,
      label: maskedName,
      damage: null,
      critical: null,
      damageFormula: null,
      criticalFormula: null,
      breakdown: '',
      effects: [],
      traits: [],
      gearLabels: [],
      ammoControl: null,
    };
  });
  const shield =
    view.shield &&
    ((view.shield.itemId && unidentifiedIds.has(view.shield.itemId)) ||
      (view.shield as { identified?: boolean }).identified === false)
      ? {
          ...view.shield,
          name: (view.shield.itemId && unidentifiedNames.get(view.shield.itemId)) || view.shield.name || 'Неопознанный щит',
          ac: 0,
          hardness: 0,
          hp: { value: 0, max: 0 },
          brokenThreshold: 0,
          broken: false,
          destroyed: false,
          repairDc: 0,
        }
      : view.shield;
  const itemActivations = (view.itemActivations ?? []).filter((act) => !unidentifiedIds.has(act.itemId));
  const spellcasting = view.spellcasting
    ? { ...view.spellcasting, items: (view.spellcasting.items ?? []).filter((item) => !unidentifiedIds.has(item.itemId)) }
    : view.spellcasting;
  // Скрытые недуги (по умолчанию) отправляются на телефон только с кнопкой спасброска и КС: без названия, стадий и сроков.
  const hiddenAfflictionNames = new Set(
    (view.afflictions ?? []).filter((a) => !a.revealed && a.name && a.name !== 'Неизвестный недуг').map((a) => a.name),
  );
  const speeds = hiddenAfflictionNames.size
    ? (view.speeds ?? []).map((sp) => {
        let bd = sp.breakdown ?? '';
        for (const name of hiddenAfflictionNames) {
          if (bd.includes(name)) bd = bd.split(name).join('Неизвестный недуг');
        }
        return bd === sp.breakdown ? sp : { ...sp, breakdown: bd };
      })
    : view.speeds;
  const afflictions = (view.afflictions ?? []).map((a) =>
    a.revealed
      ? a
      : {
          ...a,
          name: 'Неизвестный недуг',
          kind: 'disease' as const,
          kindLabel: 'Недуг',
          dc: 0,
          stage: 0,
          stageCount: 0,
          stageText: '',
          nextSaveText: '',
          maxDurationText: '',
          sourceUuid: null,
          virulent: false,
        },
  );
  const effects = (view.effects ?? [])
    .filter((e) => !e.gmOnly)
    .map((e) => {
      const { targetIds, ...rest } = e;
      if (!targetIds?.length || !maskTarget) return rest;
      const baseName = e.name.includes(': ') ? e.name.split(': ')[0]! : e.name;
      const maskedNames = targetIds.map((id) => maskTarget(id, e.name)).filter(Boolean);
      return maskedNames.length ? { ...rest, name: `${baseName}: ${maskedNames.join(', ')}` } : rest;
    });
  return { ...view, recallKnowledge: null, inventory, strikes, shield, speeds, effects, itemActivations, spellcasting, afflictions, texts: view.texts.filter((item) => !item.gm), problems: [] };
}

type Json = Record<string, unknown>;

function stripGmFlagsFromSource(source: Json | null): Json | null {
  if (!source) return null;
  const flags = source['flags'];
  const lodge = flags && typeof flags === 'object' && !Array.isArray(flags) ? ((flags as Json)['lodge'] as Json | undefined) : undefined;
  const hasSecret = Boolean(lodge && ('secretStealth' in lodge || 'reactionUsedRound' in lodge));
  const rawAff = lodge && Array.isArray(lodge['afflictions']) ? (lodge['afflictions'] as Json[]) : [];
  const hasHiddenAff = rawAff.some((a) => a && a['revealed'] === false);
  const hiddenAffIds = new Set(
    rawAff.filter((a) => a && a['revealed'] === false && a['id']).map((a) => String(a['id'])),
  );
  const rawItems = Array.isArray(source['items']) ? (source['items'] as Json[]) : [];
  const hasHiddenSpeedEff = rawItems.some((it) => {
    const itLodge = (it?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined;
    if (!itLodge) return false;
    if (itLodge['internalAfflictionSpeed'] && itLodge['afflictionHidden']) return true;
    const stageEffId = itLodge['afflictionStageEffectId'];
    return Boolean(stageEffId && hiddenAffIds.has(String(stageEffId)));
  });
  if (!hasSecret && !hasHiddenAff && !hasHiddenSpeedEff) return source;
  const copy = structuredClone(source);
  const copyLodge = ((copy['flags'] as Json)['lodge'] as Json);
  if (copyLodge) {
    delete copyLodge['secretStealth'];
    delete copyLodge['reactionUsedRound'];
    if (Array.isArray(copyLodge['afflictions'])) {
      copyLodge['afflictions'] = (copyLodge['afflictions'] as Json[]).map((a) =>
        a && a['revealed'] === false
          ? {
              ...a,
              name: 'Неизвестный недуг',
              dc: 0,
              virulent: false,
              onsetSeconds: null,
              onsetText: '',
              maxDurationSeconds: null,
              maxDurationText: '',
              stages: [],
              stage: Number(a['stage'] ?? 0) > 0 ? 1 : 0,
              sourceUuid: null,
            }
          : a,
      );
    }
  }
  if (Array.isArray(copy['items'])) {
    copy['items'] = (copy['items'] as Json[]).map((it) => {
      const itLodge = (it?.['flags'] as Json | undefined)?.['lodge'] as Json | undefined;
      const isHiddenStageEff = Boolean(itLodge?.['afflictionStageEffectId'] && hiddenAffIds.has(String(itLodge['afflictionStageEffectId'])));
      if ((itLodge?.['internalAfflictionSpeed'] && itLodge['afflictionHidden']) || isHiddenStageEff) {
        const sys = (it['system'] as Json | undefined) ?? {};
        const rules = Array.isArray(sys['rules'])
          ? (sys['rules'] as Json[]).map((r) => ({ ...r, label: 'Неизвестный недуг' }))
          : [];
        return { ...it, name: 'Неизвестный недуг', system: { ...sys, rules } };
      }
      return it;
    });
  }
  return copy;
}

/** Правки Ведущего собираются столько мс, прежде чем уйти копии на телефоне: одна посылка на серию правок. */
const SOURCE_DELAY_MS = 1200;

/**
 * Связь привязанного персонажа с копией на телефоне.
 * linking — телефону послан персонаж целиком, ждём, под каким номером он его сохранил;
 * ok — копии одинаковы, правки ходят разницей; wait — разошлись, Ведущий выбирает версию.
 */
interface SyncState {
  actorId: string;
  ownId: string | null;
  /** Что сейчас у телефона, насколько знает Ложа: от этого считается разница. */
  synced: Json | null;
  state: 'linking' | 'ok' | 'wait';
}

/** Разошедшиеся копии (п. 14–15): ждут выбора Ведущего. phone — версия телефона, когда пришла. */
interface Conflict {
  key: string;
  deviceId: string;
  deviceName: string;
  actorId: string;
  ownId: string;
  phone: Json | null;
  at: number;
}

type CharacterAnswer = Omit<Extract<ServerMessage, { t: 'character' }>, 't' | 'req'>;

interface SheetCache {
  rev: number;
  view: SheetView;
  links: Record<string, PhoneCard['links'][string]>;
}

/** Свежий лист и как он получился из прежнего: base — прежняя версия, ops — разница (null — прежнего не было). */
interface SheetBuild {
  entry: SheetCache;
  base: number | null;
  ops: PatchOp[] | null;
  newLinks: Record<string, PhoneCard['links'][string]>;
}

/** Кто есть кто для журнала и боя: группа, раскрытые имена, скрытые участники. */
interface Audience {
  actors: Map<string, ActorSummary>;
  revealed: Set<string>;
  hidden: Set<string>;
  /** Номера нераскрытых врагов в бою: «Неизвестное существо 2». */
  numbers: Map<string, number>;
}

/**
 * Телефоны игроков : что каждому показать и когда.
 *
 * Лист привязанного персонажа уходит целиком при подключении, дальше — только изменения (по разнице
 * «до/после» готового вида листа). Бой и журнал собираются для игроков: имена нераскрытых врагов скрыты,
 * их здоровье — словами, их броски — без чисел . Ноутбук считает, телефон показывает.
 */
export class PhoneHub implements PhoneRollBridge {
  /** Последний собранный для телефонов вид листа каждого актёра: от него считается разница. */
  private readonly sheets = new Map<string, SheetCache>();
  /** Актёры, чей лист изменился и ещё не пересобран. */
  private readonly stale = new Set<string>();
  /** Какой лист какой версии уже у телефона (`${deviceId}:${actorId}` → rev). */
  private readonly sent = new Map<string, number>();
  private readonly sentBindings = new Map<string, string>();
  private readonly pendingSheets = new Set<string>();
  private sheetTimer: ReturnType<typeof setTimeout> | null = null;
  /** Последнее отправленное: бой и часы (по телефону), чтобы не слать одно и то же. */
  private readonly sentCombat = new Map<string, string>();
  private sentClock = '';
  private campaignId: string | null = null;
  /** Номер версии листа: от времени запуска, чтобы не совпасть с версиями прошлого запуска Ложи. */
  private nextRev = Date.now();
  private readonly building = new Map<string, Promise<SheetBuild | null>>();
  /** Связь персонажей с копиями на телефонах: по телефону. */
  private readonly syncs = new Map<string, SyncState>();
  /** Разошедшиеся копии — ждут выбора Ведущего. Ключ — телефон и персонаж кампании. */
  private readonly conflicts = new Map<string, Conflict>();
  /** Версия телефона, которую Ложа только что взяла себе (копия создана с телефона или Ведущий выбрал её). */
  private readonly adopted = new Map<string, { hash: string; source: Json }>();
  /** Ведущий выбрал версию Ложи, пока телефона не было на связи: при встрече телефон получит её. */
  private readonly forcedLodge = new Set<string>();
  private readonly sourceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** Добыча и торговцы; что каждому телефону уже послано. */
  stashes: StashService | null = null;
  private readonly sentStashes = new Map<string, string>();
  /** Подсистемы PF2e (часть 10.6); что каждому телефону уже послано. */
  subsystems: SubsystemsService | null = null;
  private readonly sentSubsystems = new Map<string, string>();
  /** Очередь сообщений синхронизации и отложенной отправки разницы: по телефону. */
  private readonly syncQueues = new Map<string, Promise<unknown>>();
  /** Настройки чистых проверок хода каждого подключённого телефона (deviceId → prefs). */
  private readonly deviceRollPrefs = new Map<string, PhoneRollPrefs>();
  /** Привязка или список телефонов изменились: экран «Связь» и значки в списке кампании обновляются. */
  onDevicesChanged: () => void = () => undefined;
  /** Настройки бросков/боеприпасов игрока сменились: обновить листы в Ложе. */
  onActorPrefsChanged: (actorId: string) => void = () => undefined;

  constructor(
    private readonly engine: EngineService,
    private readonly server: () => LodgeServer,
    private readonly registry: DeviceRegistry,
    private readonly library: Library,
    private readonly phoneLibrary: PhoneLibrary,
    private readonly log: DiagnosticLog,
  ) {
    this.engine.setPhoneBridge?.(this);
  }

  // --- Что видит Ведущий на экране «Связь» ---

  devices(): PhoneDeviceView[] {
    const campaign = this.engine.campaignInfo();
    const actors = new Map(this.engine.actorList().map((actor) => [actor.id, actor]));
    const online = new Map(this.server().onlineList.map((item) => [item.device.id, item]));
    return this.registry
      .list()
      .map((device) => {
        const actorId = campaign ? (device.bindings[campaign.id] ?? null) : null;
        const now = online.get(device.id);
        return {
          id: device.id,
          name: device.name,
          online: Boolean(now),
          address: now?.address ?? device.lastAddress,
          since: now?.since ?? null,
          lastSeenAt: device.lastSeenAt,
          appVersion: device.appVersion,
          actorId: actorId && actors.has(actorId) ? actorId : null,
          actorName: actorId ? (actors.get(actorId)?.name ?? null) : null,
        };
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || b.lastSeenAt - a.lastSeenAt);
  }

  /** Персонажи открытой кампании, к которым можно привязать телефон. */
  characters(): { id: string; name: string }[] {
    return this.engine
      .actorList()
      .filter((actor) => actor.type === 'character')
      .map((actor) => ({ id: actor.id, name: actor.name }));
  }

  bind(deviceId: string, actorId: string | null): { ok: boolean; error?: string } {
    const campaign = this.engine.campaignInfo();
    if (!campaign) return { ok: false, error: 'Сначала открой кампанию' };
    if (actorId && !this.engine.actorList().some((actor) => actor.id === actorId)) return { ok: false, error: 'Этого персонажа в кампании нет' };
    const device = this.registry.bind(deviceId, campaign.id, actorId);
    if (!device) return { ok: false, error: 'Этого телефона уже нет в списке' };
    this.log.add('info', `Телефон «${device.name}» ${actorId ? `привязан к «${this.engine.actorName(actorId)}»` : 'отвязан'}`);
    this.clearSent(deviceId);
    this.dropSync(deviceId);
    this.sentCombat.delete(deviceId);
    void this.sendAll(device);
    this.onDevicesChanged();
    return { ok: true };
  }

  /** Отключить телефон: связь обрывается, ключ стирается — подключиться снова можно только по QR-коду. */
  forget(deviceId: string): { ok: boolean; error?: string } {
    const device = this.registry.get(deviceId);
    if (!device) return { ok: false, error: 'Этого телефона уже нет в списке' };
    this.server().disconnect(deviceId, 'unknown-device');
    this.registry.remove(deviceId);
    this.clearSent(deviceId);
    this.dropSync(deviceId);
    this.sentCombat.delete(deviceId);
    this.log.add('info', `Телефон «${device.name}» отключён Ведущим и забыт`);
    this.onDevicesChanged();
    return { ok: true };
  }

  /** Отправляет запрос выбора варианта (ChoiceSet) на телефон игрока. */
  askChoice(deviceId: string, id: string, question: ChoiceQuestion): boolean {
    if (!this.server().onlineList.some((item) => item.device.id === deviceId)) return false;
    this.send(deviceId, { t: 'choice-ask', id, question });
    return true;
  }

  /** Отменяет ожидающий запрос выбора варианта на телефоне игрока. */
  cancelChoice(deviceId: string, id: string, reason?: string): void {
    this.send(deviceId, { t: 'choice-cancel', id, ...(reason ? { reason } : {}) });
  }

  /** Напоминание о сработавшей реакции — шлём на телефон(ы) привязанного героя. */
  reactionReminder(reminder: ReactionReminder): void {
    for (const item of this.online()) {
      const allowed = this.deviceActorIds(item.device);
      if (allowed.includes(reminder.actorId)) {
        this.send(item.device.id, { t: 'reaction-reminder', reminder });
      }
    }
  }

  /** Напоминание о поддержании заклинания в начале хода героя (учитывает настройку на телефоне). */
  sustainReminder(reminder: SustainReminder): void {
    for (const item of this.online()) {
      const allowed = this.deviceActorIds(item.device);
      if (!allowed.includes(reminder.actorId)) continue;
      const prefs = this.deviceRollPrefs.get(item.device.id);
      if (prefs?.sustainReminders === false) continue;
      this.send(item.device.id, { t: 'sustain-reminder', reminder });
    }
  }

  // --- События сервера ---

  /** Связь копий этого телефона начинается заново: привязка сменилась, телефон забыт или переподключился. */
  private dropSync(deviceId: string): void {
    this.syncs.delete(deviceId);
    const timer = this.sourceTimers.get(deviceId);
    if (timer) clearTimeout(timer);
    this.sourceTimers.delete(deviceId);
  }

  private setDeviceRollPrefs(deviceId: string, raw?: Partial<PhoneRollPrefs> | null): void {
    const prev = this.deviceRollPrefs.get(deviceId);
    const next: PhoneRollPrefs = {
      autoPersistentRecovery: raw?.autoPersistentRecovery !== false,
      autoDyingRecovery: raw?.autoDyingRecovery !== false,
      dropHeldOnUnconscious: raw?.dropHeldOnUnconscious === true,
      sustainReminders: raw?.sustainReminders !== false,
      trackAmmoReload: raw?.trackAmmoReload === true,
      strictAmmoReload: raw?.strictAmmoReload === true,
      keepSpentBombs: raw?.keepSpentBombs === true,
    };
    this.deviceRollPrefs.set(deviceId, next);
    if (
      prev &&
      (prev.trackAmmoReload !== next.trackAmmoReload ||
        prev.strictAmmoReload !== next.strictAmmoReload ||
        prev.keepSpentBombs !== next.keepSpentBombs)
    ) {
      const dev = this.registry.get(deviceId);
      if (dev) {
        for (const aid of this.deviceActorIds(dev)) {
          this.actorChanged(aid);
          this.onActorPrefsChanged(aid);
        }
      }
    }
  }

  onOnline(online: OnlineDevice): void {
    this.setDeviceRollPrefs(online.device.id, online.hello.rollPrefs);
    this.dropSync(online.device.id);
    for (const key of [...this.sent.keys()]) {
      if (key === online.device.id || key.startsWith(`${online.device.id}:`)) this.sent.delete(key);
    }
    const known = online.hello.sheet;
    // Телефон назвал, какой лист у него есть: если он не менялся, второй раз его не шлём.
    if (known && typeof known.actorId === 'string' && typeof known.rev === 'number') {
      this.sent.set(`${online.device.id}:${known.actorId}`, known.rev);
    }
    this.sentCombat.delete(online.device.id);
    const labelsVersion = this.library.getStatus().builtAt;
    if (labelsVersion && online.hello.labelsVersion !== labelsVersion) this.send(online.device.id, { t: 'labels', version: labelsVersion, labels: this.library.labels() });
    const update = this.phoneLibrary.updateFor(online.hello.library ?? null);
    if (update) this.send(online.device.id, update);
    void this.sendAll(online.device);
  }

  onResync(device: DeviceRecord): void {
    for (const key of [...this.sent.keys()]) {
      if (key === device.id || key.startsWith(`${device.id}:`)) this.sent.delete(key);
    }
    void this.sendSheet(device);
  }

  /** Персонаж, привязанный к телефону, целиком: игрок сохраняет его себе в «свои персонажи» . */
  onExport(device: DeviceRecord): Record<string, unknown> | null {
    const actorId = this.boundActor(device);
    if (!actorId) return null;
    const source = stripGmFlagsFromSource(this.engine.actorSource(actorId));
    if (source) this.log.add('info', `«${device.name}» сохранил себе персонажа «${String(source['name'] ?? '')}»`);
    return source;
  }

  async onCard(device: DeviceRecord, request: { itemId?: string; uuid?: string; rank?: number; actorId?: string }): Promise<PhoneCard | null> {
    if (request.itemId) {
      const allowed = this.deviceActorIds(device);
      const actorId = request.actorId && allowed.includes(request.actorId) ? request.actorId : this.boundActor(device);
      return actorId ? this.engine.itemCard(actorId, request.itemId, request.rank ?? null, { maskUnidentified: true }) : null;
    }
    if (request.uuid) {
      const actorItemMatch = /^Actor\.([^.]+)\.Item\.([^.]+)$/.exec(request.uuid);
      if (actorItemMatch) {
        const card = this.engine.itemCard(actorItemMatch[1]!, actorItemMatch[2]!, request.rank ?? null, { maskUnidentified: true });
        if (card) return card;
      }
      return this.library.card(request.uuid, request.rank ?? null);
    }
    return null;
  }

  // --- Свои персонажи с телефонов (часть 6.3) ---

  /**
   * Телефон прислал своего персонажа. Первый раз — копия в открытой кампании, и телефон показывает её.
   * Копия уже есть, а персонаж изменился — изменения ждут решения Ведущего (принять или оставить прежнюю).
   */
  async onCharacter(device: DeviceRecord, message: Extract<ClientMessage, { t: 'character' }>): Promise<CharacterAnswer> {
    const ownId = message.ownId;
    const rejected = (text: string): CharacterAnswer => ({ ownId, status: 'rejected', actorId: null, message: text });
    const campaign = this.engine.campaignInfo();
    if (!campaign) return rejected('Ведущий ещё не открыл кампанию — пришли персонажа, когда откроет.');
    const actor = message.actor;
    if (!isCharacterData(actor)) return rejected('В присланном нет персонажа.');
    if (JSON.stringify(actor).length > MAX_CHARACTER_BYTES) return rejected('Персонаж слишком большой для передачи.');
    const name = typeof message.name === 'string' && message.name.trim() ? message.name.trim().slice(0, 60) : String(actor['name'] ?? 'Персонаж');
    const existing = this.engine.findPhoneCopy(device.id, ownId);
    if (!existing) {
      const id = await this.engine.createPhoneCopy(actor, { deviceId: device.id, deviceName: device.name, ownId });
      // Копия сделана из этой версии телефона: при сверке они одинаковы, даже если движок что-то дописал.
      this.adopted.set(`${device.id}:${id}`, { hash: sourceHash(actor), source: structuredClone(actor) });
      this.bindQuietly(device, id);
      this.log.add('info', `«${device.name}» подключил своего персонажа «${name}»`);
      return { ownId, status: 'created', actorId: id, message: `«${name}» теперь в кампании «${campaign.name}»: Ведущий видит его, правки идут в обе стороны.` };
    }
    // Копия уже есть: дальше Ложа и телефон держат её вместе , сверка — после привязки.
    this.bindQuietly(device, existing);
    return { ownId, status: 'same', actorId: existing, message: 'Персонаж уже в кампании: правки идут в обе стороны.' };
  }

  // --- Синхронизация персонажа ---

  /**
   * Сообщения синхронизации с телефона; ответ уходит этому телефону. С одного телефона — строго по очереди:
   * правка игрока, пришедшая раньше просьбы «пришли копию целиком», ляжет в персонажа до того, как копия уйдёт.
   */
  private enqueueSync<T>(deviceId: string, job: () => Promise<T>): Promise<T> {
    const previous = this.syncQueues.get(deviceId) ?? Promise.resolve(null);
    const run = previous.catch(() => null).then(job);
    this.syncQueues.set(deviceId, run);
    const done = (): void => {
      if (this.syncQueues.get(deviceId) === run) this.syncQueues.delete(deviceId);
    };
    run.then(done, done);
    return run;
  }

  onSync(device: DeviceRecord, message: Extract<ClientMessage, { t: 'sync' | 'link' | 'actor-diff' | 'full' | 'command' }>): Promise<ServerMessage | null> {
    return this.enqueueSync(device.id, () => this.handleSync(device, message));
  }

  private async handleSync(device: DeviceRecord, message: Extract<ClientMessage, { t: 'sync' | 'link' | 'actor-diff' | 'full' | 'command' }>): Promise<ServerMessage | null> {
    const actorId = this.boundActor(device);
    if (message.t === 'command') {
      const req = Number(message.req) || 0;
      const allowed = this.deviceActorIds(device);
      if (!allowed.includes(message.actorId)) return { t: 'command', req, ok: false, error: 'Этот лист телефону больше не показывается' };
      if (message.actorId === actorId && this.syncs.get(device.id)?.state === 'wait') return { t: 'command', req, ok: false, error: 'Ведущий выбирает, какую версию персонажа оставить: подожди его решения' };
      const actorName = this.engine.actorName(message.actorId);
      const result = await this.engine.runWithPhoneContext(device.id, actorName, () =>
        this.engine.phoneCommand(message.actorId, message.command as unknown as EngineCommand, device.name),
      );
      return {
        t: 'command',
        req,
        ok: result.ok,
        ...(result.error ? { error: result.error } : {}),
        ...(result.note ? { note: result.note } : {}),
        ...(result.openSpellCard ? { openSpellCard: result.openSpellCard } : {}),
        ...(result.sustainSavePrompt ? { sustainSavePrompt: result.sustainSavePrompt } : {}),
      };
    }
    if (!actorId || message.actorId !== actorId) return null;
    const key = `${device.id}:${actorId}`;
    const source = this.engine.actorSource(actorId);
    if (!source) return null;
    switch (message.t) {
      case 'sync':
        return this.compare(device, actorId, source, message.ownId, message.hash);
      case 'link': {
        const sync = this.syncs.get(device.id);
        if (!sync || sync.actorId !== actorId || typeof message.ownId !== 'string' || !message.ownId) return null;
        sync.ownId = message.ownId.slice(0, 40);
        sync.state = 'ok';
        await this.engine.setPhoneOrigin(actorId, { deviceId: device.id, deviceName: device.name, ownId: sync.ownId });
        this.log.add('info', `«${device.name}» сохранил себе «${this.engine.actorName(actorId)}»: правки идут в обе стороны`);
        this.schedulePush(device.id);
        this.onDevicesChanged();
        return null;
      }
      case 'actor-diff': {
        const sync = this.syncs.get(device.id);
        if (!sync || sync.actorId !== actorId || sync.state !== 'ok') return null;
        // Сбрасываем отложенную отправку на телефон до применения его разницы, чтобы не ушла устаревшая копия.
        const pendingTimer = this.sourceTimers.get(device.id);
        if (pendingTimer) {
          clearTimeout(pendingTimer);
          this.sourceTimers.delete(device.id);
        }
        // Что теперь у телефона — прежняя копия с его правками; разницу кладём на копию кампании поле за полем.
        sync.synced = applySourceDiff(sync.synced ?? source, message.diff);
        const result = await this.engine.applyPhoneDiff(actorId, message.diff);
        if (!result.ok) {
          this.log.add('warn', `Правки «${device.name}» не легли: ${result.error}`);
          // Не легли — пусть телефон возьмёт копию Ложи целиком, чтобы копии не разошлись молча.
          return this.sourceMessage(device, actorId, sync.ownId);
        }
        this.schedulePush(device.id);
        return null;
      }
      case 'full': {
        const conflict = this.conflicts.get(key);
        if (!conflict || !isCharacterData(message.actor) || JSON.stringify(message.actor).length > MAX_CHARACTER_BYTES) return null;
        conflict.phone = message.actor;
        this.onDevicesChanged();
        return null;
      }
    }
    return null;
  }

  /**
   * Сверка копий после привязки (п. 14): одинаковы — правки ходят разницей; копии у телефона нет — посылаем
   * персонажа целиком; разошлись — при любом отличии решает Ведущий .
   */
  private compare(device: DeviceRecord, actorId: string, rawSource: Json, ownId: string | null, hash: string | null): ServerMessage | null {
    const key = `${device.id}:${actorId}`;
    const source = stripGmFlagsFromSource(rawSource) ?? rawSource;
    const lodgeHash = sourceHash(source);
    if (!ownId) {
      this.syncs.set(device.id, { actorId, ownId: null, synced: source, state: 'linking' });
      return this.sourceMessage(device, actorId, null, source);
    }
    // hash нет — телефон просит копию Ложи целиком вместо своей (его копия не сошлась с присланной разницей).
    const wasForced = this.forcedLodge.has(key);
    if (!hash || wasForced) {
      this.forcedLodge.delete(key);
      this.conflicts.delete(key);
      this.syncs.set(device.id, { actorId, ownId, synced: source, state: 'ok' });
      this.onDevicesChanged();
      if (wasForced) this.send(device.id, { t: 'sync-state', actorId, state: 'ok', message: 'Ведущий оставил версию из Ложи.' });
      return this.sourceMessage(device, actorId, ownId, source);
    }
    const adopted = this.adopted.get(key);
    if (hash === lodgeHash || (adopted && adopted.hash === hash)) {
      this.adopted.delete(key);
      this.conflicts.delete(key);
      // Совпало с версией, которую Ложа взяла у телефона: отличия только от пересчёта движком — уйдут разницей.
      this.syncs.set(device.id, { actorId, ownId, synced: hash === lodgeHash ? source : adopted!.source, state: 'ok' });
      if (this.engine.phoneOrigin(actorId)?.ownId !== ownId) void this.engine.setPhoneOrigin(actorId, { deviceId: device.id, deviceName: device.name, ownId });
      if (hash !== lodgeHash) this.schedulePush(device.id);
      this.onDevicesChanged();
      return { t: 'sync-state', actorId, state: 'ok' };
    }
    this.syncs.set(device.id, { actorId, ownId, synced: null, state: 'wait' });
    const before = this.conflicts.get(key);
    this.conflicts.set(key, { key, deviceId: device.id, deviceName: device.name, actorId, ownId, phone: null, at: before?.at ?? Date.now() });
    this.log.add('info', `«${this.engine.actorName(actorId)}»: копии в Ложе и на «${device.name}» разошлись — выбирает Ведущий`);
    this.send(device.id, { t: 'sync-state', actorId, state: 'wait', message: 'Персонаж в Ложе и на телефоне различается: Ведущий выбирает, какую версию оставить.' });
    this.onDevicesChanged();
    return { t: 'want-full', actorId };
  }

  /** Персонаж целиком для телефона: с подписью кампании и свободным архетипом кампании. */
  private sourceMessage(device: DeviceRecord, actorId: string, ownId: string | null, rawSource = this.engine.actorSource(actorId)): ServerMessage | null {
    const source = stripGmFlagsFromSource(rawSource);
    if (!source) return null;
    const sync = this.syncs.get(device.id);
    if (sync && sync.actorId === actorId) sync.synced = source;
    return { t: 'actor-source', actorId, ownId, actor: source, hash: sourceHash(source), campaign: this.engine.campaignInfo()?.name ?? '', freeArchetype: this.engine.freeArchetypeOn() };
  }

  /** Правки Ведущего — на телефон разницей, чуть погодя (одной посылкой на серию правок). */
  private schedulePush(deviceId: string): void {
    if (this.sourceTimers.has(deviceId)) return;
    this.sourceTimers.set(
      deviceId,
      setTimeout(() => {
        this.sourceTimers.delete(deviceId);
        void this.enqueueSync(deviceId, async () => {
          this.pushSource(deviceId);
          return null;
        });
      }, SOURCE_DELAY_MS),
    );
  }

  private pushSource(deviceId: string): void {
    const sync = this.syncs.get(deviceId);
    const online = this.online().find((item) => item.device.id === deviceId);
    if (!sync || sync.state !== 'ok' || !online || this.boundActor(online.device) !== sync.actorId) return;
    const source = stripGmFlagsFromSource(this.engine.actorSource(sync.actorId));
    if (!source) return;
    if (!sync.synced) {
      const message = this.sourceMessage(online.device, sync.actorId, sync.ownId, source);
      if (message) this.send(deviceId, message);
      return;
    }
    const change = sourceDiff(sync.synced, source);
    if (diffIsEmpty(change)) return;
    sync.synced = source;
    this.send(deviceId, { t: 'actor-diff', actorId: sync.actorId, diff: change, hash: sourceHash(source) });
  }

  /** Выбор Ведущего по разошедшимся копиям (п. 14): чья версия становится общей. */
  async decideCharacter(key: string, decision: PhoneCharacterDecision): Promise<ActionResult> {
    const initial = this.conflicts.get(key);
    if (!initial) return { ok: false, error: 'Это оповещение уже решено' };
    return this.enqueueSync(initial.deviceId, async () => {
      const conflict = this.conflicts.get(key);
      if (!conflict) return { ok: false, error: 'Это оповещение уже решено' };
      const online = this.online().find((item) => item.device.id === conflict.deviceId);
      const bound = Boolean(online && this.boundActor(online.device) === conflict.actorId);
      if (decision === 'phone') {
        if (!conflict.phone) return { ok: false, error: 'Версия телефона ещё не пришла: телефон должен быть на связи' };
        const phoneVersion = conflict.phone;
        // Снимаем конфликт и запоминаем принятую версию до replaceWithPhone (она синхронно дергает actorChanged).
        this.conflicts.delete(key);
        this.adopted.set(key, { hash: sourceHash(phoneVersion), source: phoneVersion });
        const result = await this.engine.replaceWithPhone(conflict.actorId, phoneVersion);
        if (!result.ok) {
          this.conflicts.set(key, conflict);
          this.adopted.delete(key);
          return result;
        }
        if (online && bound) {
          this.adopted.delete(key);
          this.syncs.set(conflict.deviceId, { actorId: conflict.actorId, ownId: conflict.ownId, synced: phoneVersion, state: 'ok' });
          this.send(conflict.deviceId, { t: 'sync-state', actorId: conflict.actorId, state: 'ok', message: 'Ведущий оставил версию с телефона.' });
          this.schedulePush(conflict.deviceId);
        }
        this.onDevicesChanged();
        return { ok: true };
      }
      this.conflicts.delete(key);
      if (online && bound) {
        this.syncs.set(conflict.deviceId, { actorId: conflict.actorId, ownId: conflict.ownId, synced: null, state: 'ok' });
        const message = this.sourceMessage(online.device, conflict.actorId, conflict.ownId);
        if (message) this.send(conflict.deviceId, message);
        this.send(conflict.deviceId, { t: 'sync-state', actorId: conflict.actorId, state: 'ok', message: 'Ведущий оставил версию из Ложи.' });
      } else {
        this.forcedLodge.add(key);
      }
      this.log.add('info', `«${this.engine.actorName(conflict.actorId)}»: Ведущий оставил версию из Ложи`);
      this.onDevicesChanged();
      return { ok: true };
    });
  }

  /** Разошедшиеся копии — окно оповещений Ведущего (п. 15): по одному на персонажа и телефон. */
  characterNotices(): PhoneCharacterNotice[] {
    const onlineIds = new Set(this.online().map((item) => item.device.id));
    return [...this.conflicts.values()]
      .filter((item) => this.engine.hasActor(item.actorId))
      .map((item) => {
        const source = this.engine.actorSource(item.actorId);
        return {
          key: item.key,
          deviceName: item.deviceName,
          actorId: item.actorId,
          actorName: this.engine.actorName(item.actorId),
          name: String(item.phone?.['name'] ?? this.engine.actorName(item.actorId)),
          at: item.at,
          changes: item.phone && source ? versionDifferences(source, item.phone) : [],
          ready: Boolean(item.phone),
          online: onlineIds.has(item.deviceId),
        };
      })
      .sort((a, b) => a.at - b.at);
  }

  /** Привязать телефон к копии его персонажа (если ещё не привязан) и прислать её лист. */
  private bindQuietly(device: DeviceRecord, actorId: string): void {
    const campaign = this.engine.campaignInfo();
    if (!campaign || this.boundActor(device) === actorId) return;
    this.registry.bind(device.id, campaign.id, actorId);
    this.clearSent(device.id);
    this.dropSync(device.id);
    void this.sendAll(device);
    this.onDevicesChanged();
  }

  // --- События движка ---

  /** Изменился актёр: листы, привязанные к нему, уходят на телефоны чуть погодя (одной посылкой). */
  actorChanged(id: string): void {
    if (this.sheets.has(id)) this.stale.add(id);
    // Вещи и монеты персонажа изменились — у торговца другое «что продать».
    if (this.stashes) for (const item of this.online()) if (this.boundActor(item.device) === id) this.sendStashes(item.device);
    // Копия на телефоне: правки Ведущего по герою и его спутникам (и пересчёт после правок игрока) уходят разницей (п. 13).
    const changedActor = this.engine.actorList().find((actor) => actor.id === id);
    const ownerId = changedActor?.masterId ?? id;
    for (const [deviceId, sync] of this.syncs) if ((sync.actorId === id || sync.actorId === ownerId) && sync.state === 'ok') this.schedulePush(deviceId);
    // Обновляем привязку, если у привязанного персонажа изменился список/имена спутников.
    for (const item of this.online()) {
      const bound = this.binding(item.device);
      const encoded = JSON.stringify(bound);
      if (this.sentBindings.get(item.device.id) !== encoded) {
        this.sentBindings.set(item.device.id, encoded);
        this.send(item.device.id, { t: 'binding', binding: bound });
        void this.sendSheet(item.device);
      }
    }
    if (!this.online().some((item) => this.deviceActorIds(item.device).includes(id))) return;
    this.stale.add(id);
    this.pendingSheets.add(id);
    if (this.sheetTimer) return;
    this.sheetTimer = setTimeout(() => {
      this.sheetTimer = null;
      const ids = [...this.pendingSheets];
      this.pendingSheets.clear();
      for (const actorId of ids) void this.pushSheet(actorId);
    }, SHEET_DELAY_MS);
  }

  /** Что-то в кампании изменилось (бой, часы, сама кампания): телефонам — только то, что у них стало другим. */
  stateChanged(): void {
    const campaign = this.engine.campaignInfo();
    if ((campaign?.id ?? null) !== this.campaignId) {
      this.campaignId = campaign?.id ?? null;
      for (const deviceId of [...this.syncs.keys()]) this.dropSync(deviceId);
      this.conflicts.clear();
      this.adopted.clear();
      this.forcedLodge.clear();
      this.sheets.clear();
      this.stale.clear();
      this.sent.clear();
      this.sentCombat.clear();
      for (const item of this.online()) void this.sendAll(item.device);
      return;
    }
    this.pushCombat();
    this.pushClock();
  }

  journalEvent(event: JournalEvent): void {
    const audience = this.audience();
    for (const item of this.online()) {
      if (event.undone) {
        this.send(item.device.id, { t: 'journal-remove', id: event.id });
        continue;
      }
      const phone = this.phoneEvent(event, audience, this.boundActor(item.device));
      if (phone) this.send(item.device.id, { t: 'journal-event', event: phone });
    }
  }

  journalReset(actorId?: string | null): void {
    for (const item of this.online()) {
      if (actorId && this.boundActor(item.device) !== actorId) continue;
      this.sendJournal(item.device);
    }
  }

  // --- Отправка ---

  private online(): OnlineDevice[] {
    return this.server().onlineList;
  }

  private send(deviceId: string, message: ServerMessage): void {
    this.server().send(deviceId, message);
  }

  private clearSent(deviceId: string): void {
    const prefix = `${deviceId}:`;
    for (const key of [...this.sent.keys()]) if (key.startsWith(prefix)) this.sent.delete(key);
    this.sentBindings.delete(deviceId);
  }

  private boundActor(device: DeviceRecord): string | null {
    const campaign = this.engine.campaignInfo();
    const id = campaign ? (device.bindings[campaign.id] ?? null) : null;
    return id && this.engine.hasActor(id) ? id : null;
  }

  private deviceActorIds(device: DeviceRecord): string[] {
    const masterId = this.boundActor(device);
    if (!masterId) return [];
    const compIds = this.engine
      .actorList()
      .filter((actor) => actor.masterId === masterId)
      .map((actor) => actor.id);
    return [masterId, ...compIds];
  }

  private binding(device: DeviceRecord): PhoneBinding {
    const campaign = this.engine.campaignInfo();
    const actorId = this.boundActor(device);
    const list = this.engine.actorList();
    const actor = actorId ? list.find((item) => item.id === actorId) : null;
    const origin = actorId ? this.engine.phoneOrigin(actorId) : null;
    const companions = actorId
      ? list
          .filter((item) => item.masterId === actorId && item.companionKind)
          .map((item) => ({ id: item.id, name: item.name, kind: item.companionKind!, img: item.img }))
      : [];
    const party: PhoneTargetOption[] = list
      .filter((item) => this.isPartyActor(item))
      .map((item) => ({
        id: item.id,
        name: item.name,
        img: item.img,
        alliance: (item.alliance === 'party' ? 'party' : null),
        dead: Boolean(item.hp && item.hp.max > 0 && item.hp.value <= 0),
      }));
    return {
      campaign: campaign ? { id: campaign.id, name: campaign.name } : null,
      actor: actor ? { id: actor.id, name: actor.name, img: actor.img } : null,
      own: origin && origin.deviceId === device.id ? { ownId: origin.ownId } : null,
      ...(companions.length ? { companions } : {}),
      ...(party.length ? { party } : {}),
    };
  }

  private isPartyActor(actor: ActorSummary): boolean {
    return actor.alliance === 'party' || (actor.type === 'character' && actor.alliance !== 'opposition');
  }

  onlineDeviceForActor(actorId: string): { deviceId: string; deviceName: string } | null {
    for (const item of this.online()) {
      if (this.deviceActorIds(item.device).includes(actorId)) {
        return { deviceId: item.device.id, deviceName: item.device.name };
      }
    }
    return null;
  }

  rollPrefsForActor(actorId: string): PhoneRollPrefs | null {
    const dev = this.onlineDeviceForActor(actorId);
    if (!dev) return null;
    return this.deviceRollPrefs.get(dev.deviceId) ?? { autoPersistentRecovery: true, autoDyingRecovery: true, dropHeldOnUnconscious: false };
  }

  sendGmRollAsk(deviceId: string, ask: PhoneGmRollAsk): void {
    this.send(deviceId, { t: 'gm-roll-ask', ask });
  }

  sendGmRollCancel(deviceId: string, askId: string, reason: 'overridden' | 'completed' | 'cancelled'): void {
    this.send(deviceId, { t: 'gm-roll-cancel', askId, reason });
  }

  sendGmRollResult(deviceId: string, msg: Extract<ServerMessage, { t: 'gm-roll-result' }>): void {
    const audience = this.audience();
    this.send(deviceId, { ...msg, result: this.maskResultForPhone(msg.result, audience) });
  }

  maskPreview(
    preview: RollPreview,
    _actorId: string,
    targetIds?: string[],
    opts: { dcEditable?: boolean; forceSecret?: boolean; showMapPicker?: boolean; map?: 0 | 1 | 2 } = {},
  ): PhoneRollPreview {
    const audience = this.audience();
    const { situation: _situation, ...rest } = preview;
    const rawTargetIds = targetIds?.length
      ? targetIds
      : preview.targets?.length
        ? preview.targets.map((t) => t.id)
        : preview.target?.id
          ? [preview.target.id]
          : [];
    const hasNonPartyTarget = rawTargetIds.some((id) => !this.isParty(id, audience));
    const isRk = Boolean(preview.recallKnowledgeOptions);
    const secret = Boolean(opts.forceSecret || preview.secret || isRk);
    const dcHidden = !preview.treatWoundsTiers?.length && (hasNonPartyTarget || secret || opts.dcEditable === false);

    const target = preview.target
      ? { id: preview.target.id, name: this.nameOf(preview.target.id, preview.target.name, audience) }
      : null;
    const targets = preview.targets?.map((t) => ({ id: t.id, name: this.nameOf(t.id, t.name, audience) }));
    const flatChecks = preview.flatChecks?.map((fc) => ({
      ...fc,
      reason: /\(тайно\)/i.test(fc.reason) ? 'помеха' : fc.reason,
      ...(fc.targetId ? { targetName: this.nameOf(fc.targetId, fc.targetName ?? '', audience) } : {}),
    }));
    const recallKnowledgeOptions = preview.recallKnowledgeOptions
      ? { ...preview.recallKnowledgeOptions, autoSkillLabel: null }
      : undefined;
    const hideAutoMods = Boolean(recallKnowledgeOptions && recallKnowledgeOptions.mode === 'auto');

    return {
      ...rest,
      ...(hideAutoMods ? { modifiers: [], total: null } : {}),
      target,
      ...(targets ? { targets } : {}),
      ...(flatChecks ? { flatChecks } : {}),
      ...(recallKnowledgeOptions ? { recallKnowledgeOptions } : {}),
      dc: dcHidden ? null : preview.dc,
      dcLabel: dcHidden ? null : preview.dcLabel,
      dcHidden,
      secret,
      ...(opts.showMapPicker !== undefined ? { showMapPicker: opts.showMapPicker } : {}),
      ...(opts.map !== undefined ? { map: opts.map } : {}),
    };
  }

  onOffline(device: DeviceRecord): void {
    this.engine.pendingPhoneRolls.cancelForDevice(device.id);
    this.engine.cancelRemoteChoicesForDevice?.(device.id);
  }

  async onPhoneAction(device: DeviceRecord, message: PhoneActionMessage): Promise<ServerMessage | null> {
    if (message.t === 'choice-reply') {
      this.engine.resolveRemoteChoice?.(device.id, message.id, message.choice);
      return null;
    }
    if (message.t === 'gm-roll-reply') {
      this.engine.pendingPhoneRolls.answer(message.askId, device.id, message.input);
      return null;
    }
    if (message.t === 'roll-prefs') {
      this.setDeviceRollPrefs(device.id, message.prefs);
      return null;
    }
    if (message.t === 'reaction-used') {
      const allowedForReact = this.deviceActorIds(device);
      if (allowedForReact.includes(message.actorId)) {
        await this.engine.markReactionUsed(message.actorId, true);
      }
      return null;
    }

    const allowed = this.deviceActorIds(device);
    if (!allowed.includes(message.actorId)) {
      if (message.t === 'roll-preview' || message.t === 'basic-action-preview') {
        return { t: 'roll-preview-result', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      if (message.t === 'basic-actions-list') {
        return { t: 'basic-actions', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      if (message.t === 'summon-search') {
        return { t: 'summon-options', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      if (message.t === 'counteract-targets') {
        return { t: 'counteract-targets-result', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      if (message.t === 'counteract-preview') {
        return { t: 'counteract-preview-result', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      if (message.t === 'counteract') {
        return { t: 'counteract-result', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
      }
      return { t: 'roll-result', id: message.id, ok: false, error: 'Этот персонаж не привязан к телефону' };
    }

    const phoneActorName = this.engine.actorName(message.actorId);
    return this.engine.runWithPhoneContext(device.id, phoneActorName, () => this.dispatchPhoneAction(device, message));
  }

  private async dispatchPhoneAction(device: DeviceRecord, message: Exclude<PhoneActionMessage, { t: 'gm-roll-reply' | 'choice-reply' | 'roll-prefs' | 'reaction-used' }>): Promise<ServerMessage | null> {
    switch (message.t) {
      case 'roll-preview': {
        const preview = await this.engine.prepareRollPreview(message.actorId, message.request, {
          targetIds: message.targetIds,
          ignoreMap: true,
          entryId: message.entryId,
          slot: message.slot,
        });
        if (!preview) return { t: 'roll-preview-result', id: message.id, ok: false, error: 'Не удалось подготовить бросок' };
        return {
          t: 'roll-preview-result',
          id: message.id,
          ok: true,
          preview: this.maskPreview(preview, message.actorId, message.targetIds),
        };
      }
      case 'roll': {
        const res = await this.engine.roll(message.actorId, message.request, {
          targetIds: message.targetIds,
          input: message.input ?? {},
          interactive: false,
          ignoreMap: true,
          entryId: message.entryId,
          slot: message.slot,
          spendSlot: message.spendSlot,
        });
        const audience = this.audience();
        const secret = Boolean(res.secret);
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(secret
            ? { secret: true }
            : {
                ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
                ...(res.multiResults
                  ? {
                      multiResults: res.multiResults.map((item) => ({
                        targetId: item.targetId,
                        targetName: item.targetId ? this.nameOf(item.targetId, item.targetName ?? '', audience) : null,
                        result: this.maskResultForPhone(item.result, audience),
                        ...(item.canHeroReroll ? { canHeroReroll: true } : {}),
                        ...(item.flatReroll ? { flatReroll: item.flatReroll } : {}),
                      })),
                    }
                  : {}),
              }),
          ...(res.canHeroReroll && !secret ? { canHeroReroll: true } : {}),
          ...(res.flatReroll && !secret ? { flatReroll: res.flatReroll } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'basic-actions-list': {
        const actions = await this.engine.basicActions(message.actorId);
        return { t: 'basic-actions', id: message.id, ok: true, actions };
      }
      case 'basic-action-preview': {
        const preview = await this.engine.previewBasicActionForPhone(message.actorId, message.request, message.targetIds);
        if (!preview) return { t: 'roll-preview-result', id: message.id, ok: false, error: 'Действие без проверки' };
        return {
          t: 'roll-preview-result',
          id: message.id,
          ok: true,
          preview: this.maskPreview(preview, message.actorId, message.targetIds),
        };
      }
      case 'basic-action': {
        const res = await this.engine.basicAction(
          message.actorId,
          { ...message.request, ...(message.targetIds ? { targetIds: message.targetIds } : {}) },
          { interactive: false, input: message.input ?? {}, ignoreMap: true },
        );
        const audience = this.audience();
        const secret = Boolean(res.secret);
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(secret
            ? { secret: true }
            : {
                ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
                ...(res.multiResults
                  ? {
                      multiResults: res.multiResults.map((item) => ({
                        targetId: item.targetId,
                        targetName: item.targetId ? this.nameOf(item.targetId, item.targetName ?? '', audience) : null,
                        result: this.maskResultForPhone(item.result, audience),
                        ...(item.canHeroReroll ? { canHeroReroll: true } : {}),
                        ...(item.flatReroll ? { flatReroll: item.flatReroll } : {}),
                      })),
                    }
                  : {}),
                ...(res.note ? { note: res.note } : {}),
                ...(res.notes ? { notes: res.notes.filter((n) => !/скрытность спала/i.test(n)) } : {}),
              }),
          ...(res.canHeroReroll && !secret ? { canHeroReroll: true } : {}),
          ...(res.flatReroll && !secret ? { flatReroll: res.flatReroll } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'use-action': {
        const res = await this.engine.useAction(message.actorId, message.itemId, message.targetIds, {
          interactive: false,
          ...(typeof message.unstableDie === 'number' ? { unstableDie: message.unstableDie } : {}),
        });
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(res.note ? { note: res.note } : {}),
          ...(res.canceled ? { error: '' } : res.error ? { error: res.error } : {}),
        };
      }
      case 'card-effect': {
        const res = await this.engine.cardEffectFromPhone(message.actorId, message, device.name);
        return { t: 'roll-result', id: message.id, ok: res.ok, ...(res.note ? { note: res.note } : {}), ...(res.error ? { error: res.error } : {}) };
      }
      case 'spell-flat-checks': {
        const audience = this.audience();
        const prompts = message.itemCast
          ? this.engine.detectItemFlatChecks(
              message.actorId,
              message.itemCast.itemId,
              message.itemCast.activationId ?? null,
              message.targetIds ?? [],
              true,
              message.itemCast.spellUuid,
            )
          : message.itemId
            ? this.engine.detectItemFlatChecks(message.actorId, message.itemId, message.activationId ?? null, message.targetIds ?? [])
            : message.spellId
              ? this.engine.detectSpellFlatChecks(message.actorId, message.spellId, message.targetIds ?? [])
              : [];
        const masked = prompts.map((fc) =>
          fc.targetId ? { ...fc, targetName: this.nameOf(fc.targetId, fc.targetName ?? '', audience) } : fc,
        );
        return { t: 'spell-flat-checks-result', id: message.id, flatChecks: masked };
      }
      case 'spell-save': {
        const res = await this.engine.spellSaveFromPhone(message.actorId, message);
        const audience = this.audience();
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
          ...(res.canHeroReroll ? { canHeroReroll: true } : {}),
          ...(res.flatReroll ? { flatReroll: res.flatReroll } : {}),
          ...(res.note ? { note: res.note } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'activate-item-save': {
        const res = await this.engine.itemActivationSaveFromPhone(message.actorId, message);
        const audience = this.audience();
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
          ...(res.canHeroReroll ? { canHeroReroll: true } : {}),
          ...(res.flatReroll ? { flatReroll: res.flatReroll } : {}),
          ...(res.note ? { note: res.note } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'journal-reroll': {
        const res = await this.engine.journalReroll(message.eventId, {
          spendHeroPoint: true,
          dice: message.input?.dice,
          fromActorId: message.actorId,
        });
        const audience = this.audience();
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'hero-reroll': {
        const res = await this.engine.heroRerollFromPhone(message.actorId, message);
        const audience = this.audience();
        const secret = Boolean(res.secret);
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(secret
            ? { secret: true }
            : {
                ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
                ...(res.canHeroReroll ? { canHeroReroll: true } : {}),
                ...(res.flatReroll ? { flatReroll: res.flatReroll } : {}),
                ...(res.note ? { note: res.note } : {}),
                ...(res.notes ? { notes: res.notes.filter((n) => !/скрытность спала/i.test(n)) } : {}),
                ...(res.craftPending ? { craftPending: res.craftPending } : {}),
                ...(res.overcharge ? { overcharge: res.overcharge } : {}),
              }),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'cast-spell-direct': {
        const res = await this.engine.castSpellDirect(message.actorId, {
          spellId: message.spellId ?? null,
          spellUuid: message.spellUuid ?? null,
          spellName: message.spellName ?? null,
          entryId: message.entryId ?? null,
          slot: message.slot ?? null,
          rank: message.rank ?? null,
          targetIds: message.targetIds ?? [],
          spendSlot: message.spendSlot,
          itemCast: message.itemCast ?? null,
        });
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(res.note ? { note: res.note } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'special-roll': {
        if (message.previewOnly) {
          const res = await this.engine.specialRollFromPhone(message.actorId, message);
          if (!res.ok) {
            return { t: 'roll-preview-result', id: message.id, ok: false, error: res.error ?? 'Не удалось подготовить бросок' };
          }
          if (!res.preview) {
            return { t: 'roll-preview-result', id: message.id, ok: true };
          }
          const targetId = typeof message.payload?.['targetId'] === 'string' ? [message.payload['targetId']] : [];
          return {
            t: 'roll-preview-result',
            id: message.id,
            ok: true,
            preview: this.maskPreview(res.preview, message.actorId, targetId, {
              ...(message.kind === 'identify' ? { dcEditable: false } : {}),
            }),
          };
        }
        const res = await this.engine.specialRollFromPhone(message.actorId, message);
        const audience = this.audience();
        const secret = Boolean(res.result?.kind === 'check' && res.result.secret);
        return {
          t: 'roll-result',
          id: message.id,
          ok: res.ok,
          ...(secret
            ? { secret: true }
            : {
                ...(res.result ? { result: this.maskResultForPhone(res.result, audience) } : {}),
                ...(res.note ? { note: res.note } : {}),
              }),
          ...(res.canHeroReroll && !secret ? { canHeroReroll: true } : {}),
          ...(res.flatReroll && !secret ? { flatReroll: res.flatReroll } : {}),
          ...(res.craftPending && !secret ? { craftPending: res.craftPending } : {}),
          ...(res.overcharge && !secret ? { overcharge: res.overcharge } : {}),
          ...(res.saveSpec && !secret ? { saveSpec: res.saveSpec } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
      case 'summon-search': {
        const res = await this.engine.summonSearchForPhone(message.actorId, message.spellId, message.castRank, message.query, message.itemCast ?? null);
        return { t: 'summon-options', id: message.id, ok: res.ok, ...(res.items ? { items: res.items } : {}), ...(res.error ? { error: res.error } : {}) };
      }
      case 'summon-create': {
        const res = await this.engine.summonCreature(message.actorId, message);
        return { t: 'roll-result', id: message.id, ok: res.ok, ...(res.note ? { note: res.note } : {}), ...(res.error ? { error: res.error } : {}) };
      }
      case 'counteract-targets': {
        const audience = this.audience();
        const raw = await this.engine.counteractTargets(message.targetActorId);
        const safe = toPhoneCounteractTargets(raw).map((entry) => ({
          ...entry,
          actorName: this.nameOf(entry.actorId, entry.actorName, audience),
        }));
        return { t: 'counteract-targets-result', id: message.id, ok: true, targets: safe };
      }
      case 'counteract-preview': {
        const p = await this.engine.counteractPreview(message.actorId, message.request);
        const hiddenTargetAff =
          message.request.targetEffect?.kind === 'affliction' &&
          message.request.targetActorId &&
          !this.engine.isAfflictionVisibleToPhone(message.request.targetActorId, message.request.targetEffect.id);
        return {
          t: 'counteract-preview-result',
          id: message.id,
          ok: true,
          preview: {
            title: p.title,
            statisticLabel: p.statisticLabel,
            modifier: p.modifier,
            counteractRank: p.counteractRank,
            targetName: hiddenTargetAff ? 'Неизвестный недуг' : p.targetName,
            canSpendSlot: p.canSpendSlot,
          },
        };
      }
      case 'counteract': {
        const res = await this.engine.counteractRun(message.actorId, message.request, {
          interactive: false,
          input: message.input ?? {},
        });
        const audience = this.audience();
        const secretDc = Boolean(res.secretDc);
        let maskedResult = res.result ? this.maskResultForPhone(res.result, audience) : undefined;
        let maskedCounteract = res.counteract;
        if (secretDc) {
          if (maskedCounteract) {
            const cleanSummary = maskedCounteract.summary
              .replace(/\s*[≥<]\s*ранга\s+цели\s+\d+/i, '')
              .replace(/\(нужен\s+ранг\s+ниже\s+\d+\)/i, '')
              .trim();
            maskedCounteract = { ...maskedCounteract, summary: cleanSummary };
          }
          if (maskedResult?.kind === 'check') {
            maskedResult = {
              ...maskedResult,
              dc: null,
              notes: maskedResult.notes.map((n) =>
                n.title === 'Противодействие' && maskedCounteract ? { ...n, text: maskedCounteract.summary } : n,
              ),
            };
          }
        }
        let maskedRemovedTarget = res.removedTarget;
        const targetAff = message.request.targetEffect?.kind === 'affliction' && message.request.targetActorId
          ? { actorId: message.request.targetActorId, id: message.request.targetEffect.id }
          : null;
        if (targetAff && !this.engine.isAfflictionVisibleToPhone(targetAff.actorId, targetAff.id)) {
          if (maskedRemovedTarget) maskedRemovedTarget = 'Неизвестный недуг';
          if (maskedResult?.kind === 'check') {
            maskedResult = {
              ...maskedResult,
              notes: maskedResult.notes.map((n) =>
                n.title === 'Снято' ? { ...n, text: 'Неизвестный недуг снят с цели' } : n,
              ),
            };
          }
        }
        const maskedNote = maskedRemovedTarget
          ? `Снято: ${maskedRemovedTarget}`
          : (maskedCounteract?.summary ?? res.note);
        return {
          t: 'counteract-result',
          id: message.id,
          ok: res.ok,
          ...(maskedResult ? { result: maskedResult } : {}),
          ...(maskedCounteract ? { counteract: maskedCounteract } : {}),
          ...(maskedRemovedTarget !== undefined ? { removedTarget: maskedRemovedTarget } : {}),
          ...(maskedNote ? { note: maskedNote } : {}),
          ...(res.error ? { error: res.error } : {}),
        };
      }
    }
    return null;
  }

  private maskCritSpecForPhone(
    cs: import('@lodge/core').CritSpecInfo | null | undefined,
    audience: Audience,
  ): import('@lodge/core').CritSpecInfo | null | undefined {
    if (!cs) return cs;
    if (!cs.execution) return cs;
    const exec = cs.execution;
    const targetIsParty = this.isParty(exec.targetId, audience);
    const targetName = this.nameOf(exec.targetId, exec.targetName, audience);
    if (targetIsParty || !exec.save) {
      return { ...cs, execution: { ...exec, targetName } };
    }
    // Для врага скрываем его точный бросок спасброска (число/модификатор), оставляя степень успеха и итог эффекта.
    const maskedSummary = exec.summary.replace(
      new RegExp(`${exec.save.label}:\\s*\\d+\\s+против\\s+КС\\s+\\d+\\s*\\(([^)]+)\\)`),
      `${exec.save.label}: $1`,
    );
    return {
      ...cs,
      execution: {
        ...exec,
        targetName,
        summary: maskedSummary,
        save: { ...exec.save, total: 0, die: null, modifier: 0 },
      },
    };
  }

  private maskResultForPhone<T extends import('@lodge/core').RollResult>(result: T, audience: Audience): T {
    if (result.kind === 'check') {
      const target = result.target
        ? { id: result.target.id, name: this.nameOf(result.target.id, result.target.name, audience) }
        : null;
      const targetIsParty = result.target ? this.isParty(result.target.id, audience) : true;
      return {
        ...result,
        target,
        dc: targetIsParty ? result.dc : null,
        ...(result.critSpec ? { critSpec: this.maskCritSpecForPhone(result.critSpec, audience) } : {}),
      };
    }
    const target = result.target
      ? { id: result.target.id, name: this.nameOf(result.target.id, result.target.name, audience) }
      : null;
    return { ...result, target };
  }

  /** Добыча и торговцы, показанные персонажу этого телефона; шлём, только если стало другим. */
  private sendStashes(device: DeviceRecord, force = false): void {
    const actorId = this.boundActor(device);
    const stashes = actorId && this.stashes ? this.stashes.phoneView(actorId) : [];
    const text = JSON.stringify(stashes);
    if (!force && this.sentStashes.get(device.id) === text) return;
    this.sentStashes.set(device.id, text);
    this.send(device.id, { t: 'stashes', stashes });
  }

  /** Ведущий поменял добычу или торговцев: каждому телефону — его часть. */
  pushStashes(): void {
    for (const item of this.online()) this.sendStashes(item.device);
  }

  /** Показанные подсистемы PF2e (без КС и спойлеров); шлём только при изменении. */
  private sendSubsystems(device: DeviceRecord, force = false): void {
    const subsystems = this.subsystems ? this.subsystems.phoneView() : [];
    const text = JSON.stringify(subsystems);
    if (!force && this.sentSubsystems.get(device.id) === text) return;
    this.sentSubsystems.set(device.id, text);
    this.send(device.id, { t: 'subsystems', subsystems });
  }

  pushSubsystems(): void {
    for (const item of this.online()) this.sendSubsystems(item.device);
  }

  /** «Забрать», «Купить», «Продать» с телефона. */
  async onStash(device: DeviceRecord, message: Extract<ClientMessage, { t: 'stash' }>): Promise<ServerMessage> {
    const req = Number(message.req) || 0;
    const actorId = this.boundActor(device);
    if (!actorId || !this.stashes) return { t: 'stash-result', req, ok: false, error: 'Телефон не привязан к персонажу' };
    if (!['take', 'buy', 'sell'].includes(message.action)) return { t: 'stash-result', req, ok: false, error: 'Непонятная просьба' };
    const part =
      typeof message.quantity === 'number' || (message.coins && typeof message.coins === 'object')
        ? {
            ...(typeof message.quantity === 'number' && Number.isFinite(message.quantity) ? { quantity: Math.trunc(message.quantity) } : {}),
            ...(message.coins && typeof message.coins === 'object' ? { coins: message.coins } : {}),
          }
        : undefined;
    const stashes = this.stashes;
    const actorName = this.engine.actorName(actorId);
    const result = await this.engine.runWithPhoneContext(device.id, actorName, () =>
      stashes.phoneRequest(
        actorId,
        message.action,
        String(message.stashId ?? ''),
        typeof message.itemId === 'string' ? message.itemId : null,
        typeof message.pileId === 'string' ? message.pileId : null,
        device.name,
        part,
      ),
    );
    this.pushStashes();
    return { t: 'stash-result', req, ok: result.ok, ...(result.error ? { error: result.error } : {}), ...(result.message ? { message: result.message } : {}) };
  }

  private async sendAll(device: DeviceRecord): Promise<void> {
    const binding = this.binding(device);
    this.sentBindings.set(device.id, JSON.stringify(binding));
    this.send(device.id, { t: 'binding', binding });
    this.sendStashes(device, true);
    this.sendSubsystems(device, true);
    await this.sendSheet(device);
    this.sendCombat(device, this.audience());
    this.sendJournal(device);
    this.send(device.id, { t: 'clock', clock: this.engine.clock() });
  }

  /** Лист для телефонов: прежний, если актёр не менялся, иначе — пересобранный, с разницей от прежнего. */
  private current(actorId: string): Promise<SheetBuild | null> {
    const running = this.building.get(actorId);
    if (running) return running.then((built) => (this.stale.has(actorId) ? this.current(actorId) : built));
    const job = (async (): Promise<SheetBuild | null> => {
      const last = this.sheets.get(actorId);
      if (last && !this.stale.has(actorId)) return { entry: last, base: null, ops: null, newLinks: {} };
      this.stale.delete(actorId);
      const started = performance.now();
      const result = await this.engine.sheet(actorId);
      if (!result) return null;
      const needsAudience = result.view.effects.some((e) => e.targetIds?.length);
      const audience = needsAudience ? this.audience() : null;
      const view = phoneSheet(
        result.view,
        audience ? (id, fallback) => this.nameOf(id, fallback, audience, true) : undefined,
      );
      const ms = Math.round(performance.now() - started);
      if (ms > 300) this.log.add('warn', `Лист «${view.name}» для телефонов собирался ${ms} мс`);
      if (!last) {
        const entry: SheetCache = { rev: this.nextRev++, view, links: result.links };
        this.sheets.set(actorId, entry);
        return { entry, base: null, ops: null, newLinks: {} };
      }
      const ops = diff(last.view, view);
      if (!ops.length) {
        // Для игрока ничего не изменилось (например, поменялось то, что видит только Ведущий).
        last.links = result.links;
        return { entry: last, base: last.rev, ops: [], newLinks: {} };
      }
      const entry: SheetCache = { rev: this.nextRev++, view, links: result.links };
      this.sheets.set(actorId, entry);
      const newLinks = Object.fromEntries(Object.entries(result.links).filter(([key]) => !(key in last.links)));
      return { entry, base: last.rev, ops, newLinks };
    })().finally(() => this.building.delete(actorId));
    this.building.set(actorId, job);
    return job;
  }

  /** Отправляет телефону лист: «не менялся», разницу от его версии или целиком. */
  private deliver(deviceId: string, actorId: string, built: SheetBuild): void {
    const { entry } = built;
    const key = `${deviceId}:${actorId}`;
    const knownRev = this.sent.get(key);
    if (knownRev === entry.rev) {
      this.send(deviceId, { t: 'sheet-same', actorId, rev: entry.rev });
      return;
    }
    if (built.ops?.length && built.base !== null && knownRev === built.base) {
      this.send(deviceId, { t: 'sheet-patch', actorId, base: built.base, rev: entry.rev, ops: built.ops, ...(Object.keys(built.newLinks).length ? { links: built.newLinks } : {}) });
    } else {
      this.send(deviceId, { t: 'sheet', actorId, rev: entry.rev, view: entry.view, links: entry.links });
    }
    this.sent.set(key, entry.rev);
  }

  private async sendSheet(device: DeviceRecord): Promise<void> {
    for (const actorId of this.deviceActorIds(device)) {
      const built = await this.current(actorId);
      if (built) this.deliver(device.id, actorId, built);
    }
  }

  /** Лист изменился: телефонам с прошлой версией — разница, остальным — целиком. */
  private async pushSheet(actorId: string): Promise<void> {
    const built = await this.current(actorId);
    if (!built || (built.ops && built.ops.length === 0)) return;
    for (const item of this.online()) {
      if (!this.deviceActorIds(item.device).includes(actorId)) continue;
      const knownRev = this.sent.get(`${item.device.id}:${actorId}`);
      // Телефону, у которого уже эта версия, «не менялся» не шлём — он и так её показывает.
      if (knownRev === built.entry.rev) continue;
      this.deliver(item.device.id, actorId, built);
    }
  }

  private sendJournal(device: DeviceRecord): void {
    const audience = this.audience();
    const actorId = this.boundActor(device);
    const events = this.engine
      .phoneJournalEvents(actorId)
      .filter((event) => !event.undone)
      .map((event) => this.phoneEvent(event, audience, actorId))
      .filter((event): event is PhoneEvent => event !== null)
      .slice(-JOURNAL_ON_PHONE);
    this.send(device.id, { t: 'journal', events });
  }

  private pushCombat(): void {
    const audience = this.audience();
    for (const item of this.online()) this.sendCombat(item.device, audience);
  }

  private sendCombat(device: DeviceRecord, audience: Audience): void {
    const combat = this.phoneCombat(this.engine.encounterView(), audience, this.boundActor(device));
    const text = JSON.stringify(combat);
    if (this.sentCombat.get(device.id) === text) return;
    this.sentCombat.set(device.id, text);
    this.send(device.id, { t: 'combat', combat });
  }

  private pushClock(): void {
    const clock = this.engine.clock();
    const text = JSON.stringify(clock);
    if (text === this.sentClock) return;
    this.sentClock = text;
    for (const item of this.online()) this.send(item.device.id, { t: 'clock', clock });
  }

  // --- Что видят игроки ---

  private audience(): Audience {
    const actors = new Map(this.engine.actorList().map((actor) => [actor.id, actor]));
    const revealed = new Set<string>();
    const hidden = new Set<string>();
    const numbers = new Map<string, number>();
    const encounter = this.engine.encounterView();
    let counter = 0;
    for (const combatant of encounter?.combatants ?? []) {
      if (combatant.hidden) hidden.add(combatant.actorId);
      if (combatant.revealed) revealed.add(combatant.actorId);
      if (!combatant.hidden && this.masked(combatant.actorId, { actors, revealed, hidden, numbers }, combatant.revealed)) numbers.set(combatant.actorId, ++counter);
    }
    return { actors, revealed, hidden, numbers };
  }

  /** Своя сторона: персонажи и союзники группы. Их числа игрокам видны. */
  private isParty(actorId: string | null | undefined, audience: Audience): boolean {
    const actor = actorId ? audience.actors.get(actorId) : null;
    return Boolean(actor && (actor.alliance === 'party' || (actor.type === 'character' && actor.alliance !== 'opposition')));
  }

  /** Имя скрыто: не своя сторона, не персонаж и Ведущий его не раскрыл. */
  private masked(actorId: string, audience: Audience, revealed = audience.revealed.has(actorId)): boolean {
    const actor = audience.actors.get(actorId);
    if (!actor) return true;
    return !revealed && !this.isParty(actorId, audience) && actor.type !== 'character';
  }

  private nameOf(actorId: string | null | undefined, fallback: string, audience: Audience, numbered = false): string {
    if (!actorId) return fallback || UNKNOWN;
    if (!this.masked(actorId, audience)) return audience.actors.get(actorId)?.name ?? fallback;
    const number = numbered ? audience.numbers.get(actorId) : undefined;
    return number && audience.numbers.size > 1 ? `${UNKNOWN} ${number}` : UNKNOWN;
  }

  private phoneCombat(view: EncounterView | null, audience: Audience, you: string | null): PhoneCombat | null {
    if (!view || !view.started) return null;
    const combatants: PhoneCombatant[] = [];
    for (const combatant of view.combatants) {
      if (combatant.hidden) continue;
      const party = this.isParty(combatant.actorId, audience);
      const side = party ? 'party' : combatant.alliance === 'opposition' || combatant.alliance === null ? 'enemy' : 'other';
      combatants.push({
        id: combatant.id,
        actorId: combatant.actorId,
        name: this.nameOf(combatant.actorId, combatant.name, audience, true),
        img: this.masked(combatant.actorId, audience) ? null : combatant.img,
        side,
        alliance: combatant.alliance === 'party' || combatant.alliance === 'opposition' ? combatant.alliance : null,
        you: Boolean(you && combatant.actorId === you),
        current: combatant.id === view.currentId,
        next: combatant.id === view.nextId,
        defeated: combatant.defeated,
        delayed: combatant.delayed,
        initiative: party ? combatant.initiative : null,
        hp: party ? combatant.hp : null,
        hpWord: !party && combatant.hp ? hpWord(combatant.hp.value, combatant.hp.max, combatant.defeated) : null,
        // У состояний значение обычно уже в названии («Напуган 2»): второй раз не дописываем. Тайные статусы Ведущего скрываем.
        conditions: combatant.conditions
          .filter((condition) => !condition.gmOnly)
          .map((condition) => (condition.value && !condition.name.trim().endsWith(String(condition.value)) ? `${condition.name} ${condition.value}` : condition.name)),
        hunted: Boolean(combatant.huntedBy?.some((id) => this.isParty(id, audience))),
      });
    }
    const current = combatants.find((item) => item.current) ?? null;
    const next = combatants.find((item) => item.next) ?? null;
    return {
      id: view.id,
      name: view.name,
      started: view.started,
      round: view.round,
      currentName: current?.name ?? null,
      yourTurn: Boolean(current?.you),
      youNext: Boolean(next?.you),
      combatants,
    };
  }

  /** Событие журнала для игрока: числа и имена врагов скрыты, события скрытых участников и скрытых недугов не видны. */
  private phoneEvent(event: JournalEvent, audience: Audience, you: string | null): PhoneEvent | null {
    if (event.undone) return null;
    if (event.gmOnly) return null;
    if (event.partyPerception) return null;
    if (event.id <= this.engine.playerJournalFloor(you)) return null;
    if (event.actorId && audience.hidden.has(event.actorId)) return null;
    // Не отправляем на телефоны служебную запись о скрытии недуга Ведущим.
    if (event.kind === 'command' && event.title === 'Недуг скрыт от игрока') return null;
    const affRef = event.afflictionRef;
    const affVisible = affRef ? this.engine.isAfflictionVisibleToPhone?.(affRef.actorId, affRef.afflictionId) !== false : true;
    const maskAffText = (text: string): string => {
      if (!affRef || affVisible || !text) return text;
      return text.split(affRef.name).join('Неизвестный недуг');
    };
    const party = this.isParty(event.actorId, audience);
    const who = this.nameOf(event.actorId, event.actorName, audience);
    const base = { id: event.id, at: event.at, round: event.round, kind: event.kind };
    const mine = (id: string | null | undefined): boolean => Boolean(you && id === you);
    const outcome = (label: string | null | undefined): string => (label ? ` (${label})` : '');
    switch (event.kind) {
      case 'roll': {
        const roll = event.roll;
        if (!roll) return null;
        if (event.inlineDamage && !party) return null;
        if (event.secret) {
          if (!mine(event.actorId)) return null;
          return {
            ...base,
            secret: true,
            text: `${who}: 🔒 Скрытая проверка (${roll.title}) — результат отправлен Ведущему`,
            lines: [],
            mine: true,
          };
        }
        if (event.multiResults?.length && event.multiResults.length > 1) {
          const lines = event.multiResults
            .filter((item) => !item.targetId || !audience.hidden.has(item.targetId))
            .map((item) => {
              const tName = item.targetId ? this.nameOf(item.targetId, item.targetName ?? '', audience) : 'Без цели';
              if (item.result.kind === 'check') {
                const resPart = party
                  ? `${item.result.total}${outcome(item.result.outcomeLabel)}`
                  : (item.result.outcomeLabel ?? '—');
                return `${tName}: ${resPart}`;
              }
              return `${tName}: ${party ? item.result.total : 'бросок'}`;
            });
          const lineOutcomes = event.multiResults
            .filter((item) => !item.targetId || !audience.hidden.has(item.targetId))
            .map((item) => (item.result.kind === 'check' ? (item.result.outcome ?? null) : null));
          return {
            ...base,
            text: `${who}: ${event.title}`,
            lines,
            lineOutcomes,
            mine: mine(event.actorId) || event.multiResults.some((item) => mine(item.targetId)),
          };
        }
        const target = roll.target ? ` → ${this.nameOf(roll.target.id, roll.target.name, audience)}` : '';
        if (roll.kind === 'check') {
          const isMaskedAff = Boolean(affRef && !affVisible);
          const isSecretStealthFlatFail = Boolean(
            roll.flatCheckFailed && /\(тайно\)/i.test(String(roll.flatCheckFailed.reason ?? '')),
          );
          const result = roll.flatCheckFailed
            ? isSecretStealthFlatFail
              ? ' — Промах'
              : ` — ${roll.outcomeLabel ?? 'Чистая проверка провалена'}`
            : party
              ? ` — ${roll.total}${outcome(roll.outcomeLabel)}`
              : roll.outcomeLabel
                ? ` — ${roll.outcomeLabel}`
                : '';
          const flatLines = party && roll.flatChecks?.length
            ? roll.flatChecks
                .filter((fc) => !/\(тайно\)/i.test(String(fc.reason ?? '')))
                .map((fc) => {
                  const tName = fc.targetId ? ` (${this.nameOf(fc.targetId, fc.targetName ?? '', audience)})` : '';
                  return `${fc.passed ? '✓' : '✕'} Чистая проверка (${fc.reason}${tName}): ${fc.die} против КС ${fc.dc}`;
                })
            : [];
          const canHeroReroll = this.engine.canHeroRerollJournalEvent(event, you);
          const maskedTitle = isMaskedAff ? maskAffText(roll.title).replace(/\s*(?:КС|DC)\s*\d+/gi, '') : roll.title;
          return {
            ...base,
            text: `${who}: ${maskedTitle}${target}${result}`,
            lines: isMaskedAff ? [] : flatLines,
            ...(roll.outcome ? { outcome: roll.outcome } : {}),
            ...(canHeroReroll && event.reroll ? { canHeroReroll: true, rerollKind: event.reroll.kind } : {}),
            mine: mine(event.actorId) || mine(roll.target?.id),
          };
        }
        const amount = party
          ? ` — ${roll.total}${roll.plain ? '' : roll.healing ? ' лечения' : ' урона'}${roll.critical ? ', критический' : ''}`
          : '';
        const flatDmgLines = party && roll.flatChecks?.length
          ? roll.flatChecks.map((fc) => {
              const tName = fc.targetId ? ` (${this.nameOf(fc.targetId, fc.targetName ?? '', audience)})` : '';
              return `${fc.passed ? '✓' : '✕'} Чистая проверка (${fc.reason}${tName}): ${fc.die} против КС ${fc.dc}`;
            })
          : [];
        const damageLines = [...flatDmgLines, ...(party && roll.instances.length > 1 ? roll.instances.map((inst) => `${inst.label}: ${inst.total}`) : [])];
        const maskedDmgTitle = affRef && !affVisible ? maskAffText(roll.title).replace(/\s*\(?\s*стадия\s*\d+[^)]*\)?/gi, '') : roll.title;
        return { ...base, text: `${who}: ${maskedDmgTitle}${target}${amount}`, lines: damageLines, mine: mine(event.actorId) || mine(roll.target?.id) };
      }
      case 'damage': {
        const applied = event.applied;
        if (!applied) return null;
        if (party) {
          const lines = [`ОЗ ${applied.hp.before} → ${applied.hp.after}${applied.hp.tempBefore !== applied.hp.tempAfter ? `, временные ${applied.hp.tempBefore} → ${applied.hp.tempAfter}` : ''}`];
          if (applied.shield) lines.push(`Щит принял ${applied.shield.absorbed}${applied.shield.broken ? ', сломан' : ''}`);
          for (const persistent of applied.persistent) lines.push(`Продолжительный: ${persistent}`);
          return { ...base, text: `${who}: ${applied.applied < 0 ? `лечение ${-applied.applied}` : `урон ${applied.applied}`}`, lines, mine: mine(event.actorId) };
        }
        const state = hpWord(applied.hp.after, applied.hp.max);
        return { ...base, text: `${who}: ${applied.applied < 0 ? 'вылечен' : 'получил урон'} — ${state}`, lines: [], mine: false };
      }
      case 'command':
        // Правки Ведущего видны только у своей стороны: у врагов в них числа (здоровье, бонусы).
        if (!party) return null;
        if (affRef && !affVisible) {
          return { ...base, text: `${who}: ${maskAffText(event.title).replace(/\s*\(?\s*стадия\s*\d+[^)]*\)?/gi, '').replace(/\s*(?:КС|DC)\s*\d+/gi, '')}`, lines: [], mine: mine(event.actorId) };
        }
        return { ...base, text: `${who}: ${event.title}`, lines: event.lines, mine: mine(event.actorId) };
      case 'action':
        if (event.critSpec) {
          const maskedCs = this.maskCritSpecForPhone(event.critSpec, audience);
          const summary = maskedCs?.execution?.summary ?? event.title;
          return {
            ...base,
            text: `${who}: Критспека (${event.critSpec.groupLabel}) — ${summary}`,
            lines: [event.critSpec.description],
            mine: mine(event.actorId),
          };
        }
        return { ...base, text: `${who}: ${event.title}`, lines: party ? event.lines : [], mine: mine(event.actorId) };
      case 'turn': {
        const report = event.report;
        if (report?.started && audience.hidden.has(report.started.actorId)) return null;
        const whose = report?.started ? this.nameOf(report.started.actorId, report.started.name, audience, true) : '—';
        const lines = (report?.items ?? [])
          .filter((item) => {
            if (!this.isParty(item.actorId, audience)) return false;
            if (item.afflictionId) {
              return this.engine.isAfflictionVisibleToPhone?.(item.actorId, item.afflictionId) === true;
            }
            return !item.hidden;
          })
          .map((item) => `${item.actorName}: ${item.text}`);
        const head = event.title.startsWith('Бой начался') ? 'Бой начался · ' : '';
        return { ...base, text: `${head}Раунд ${report?.round ?? event.round ?? '?'} · ход: ${whose}`, lines, mine: mine(report?.started?.actorId) };
      }
      case 'initiative': {
        const rolls = (event.rolls ?? []).filter((roll) => this.isParty(roll.actorId, audience));
        return { ...base, text: 'Броски инициативы', lines: rolls.map((roll) => `${roll.actorName}: ${roll.total}`), mine: rolls.some((roll) => mine(roll.actorId)) };
      }
      case 'save': {
        const save = event.save;
        if (!save) return null;
        const visibleTargets = save.targets.filter((target) => !audience.hidden.has(target.actorId));
        const lines = visibleTargets.map((target) => {
          const name = this.nameOf(target.actorId, target.name, audience);
          if (target.healing) return name + ' — лечение' + (this.isParty(target.actorId, audience) && target.applied ? ' ' + Math.abs(target.applied.applied) + ' ОЗ' : '');
          if (!this.isParty(target.actorId, audience)) return `${name}: ${target.result?.outcomeLabel ?? target.error ?? '—'}`;
          const result = target.result ? `${target.result.total}${outcome(target.result.outcomeLabel)}` : (target.error ?? '—');
          return `${name}: ${result}${target.applied ? ` — ${target.applied.applied < 0 ? `лечение ${-target.applied.applied}` : `урон ${target.applied.applied}`}` : ''}`;
        });
        const lineOutcomes = visibleTargets.map((target) => target.result?.outcome ?? null);
        const origin = save.originId ? ` (${this.nameOf(save.originId, save.originName ?? '', audience)})` : '';
        return { ...base, text: `${event.title}${origin} · ${save.targets.every((t) => t.healing) ? 'Лечение' : save.label}`, lines, lineOutcomes, mine: save.targets.some((target) => mine(target.actorId)) };
      }
      case 'time': {
        const names = [...audience.actors.values()].filter((actor) => this.isParty(actor.id, audience)).map((actor) => actor.name);
        return { ...base, text: event.title, lines: event.lines.filter((line) => names.some((name) => line.includes(name))), mine: false };
      }
      case 'encounter':
        // Сбор встречи игрокам не показываем: состав врагов — до начала боя сюрприз.
        return event.title === 'Бой окончен' ? { ...base, text: 'Бой окончен', lines: [], mine: false } : null;
    }
    return null;
  }
}
