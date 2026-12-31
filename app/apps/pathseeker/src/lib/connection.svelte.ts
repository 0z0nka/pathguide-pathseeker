import { APP_VERSION } from '@lodge/core/version';
import { setAssetUrl } from '@lodge/ui';
import type { BasicActionRequest, BasicActionView, CounteractRequest, CounteractResult, FlatCheckInputMap, FlatCheckPrompt, ItemCastContext, RollInput, RollRequest, RollResult } from '@lodge/core';
import {
  MAX_CHARACTER_BYTES,
  MAX_REPORT_BYTES,
  PROTOCOL_VERSION,
  isIPv4,
  parseMessage,
  type CharacterStatus,
  type ClientMessage,
  type FlatCheckRerollContext,
  type PairingInfo,
  type PhoneCard,
  type PhoneCounteractPreview,
  type PhoneCounteractTarget,
  type PhoneGmRollAsk,
  type PhoneReport,
  type PhoneRollActionResponse,
  type PhoneRollPrefs,
  type PhoneRollPreview,
  type PhoneSubsystem,
  type ReportFacts,
  type ServerMessage,
} from '@lodge/sync';
import { buzz, deviceName } from './device';
import { log } from './diagnostics';
import { game, type GameSignal } from './game.svelte';
import { library } from './library.svelte';
import { background, network } from './native';

export type LinkStatus = 'idle' | 'connecting' | 'online' | 'offline' | 'rejected';

/** Что с отчётом: не отправлялся, ждёт связи, ушёл, Ложа подтвердила приём. */
export type ReportStatus = 'none' | 'queued' | 'sent' | 'delivered';

/** Запомненная Ложа: адреса, порт и постоянный ключ этого телефона. */
interface SavedLodge {
  hosts: string[];
  port: number;
  /** Код сессии: нужен только до первого подключения. */
  code?: string;
  deviceId?: string;
  key?: string;
  lodgeId?: string;
  lodgeName?: string;
}

const STORAGE_KEY = 'pathseeker.pairing';
const PENDING_REPORT_KEY = 'pathseeker.pendingReport';
const CONNECT_TIMEOUT_MS = 3000;
const PING_EVERY_MS = 4000;
const SILENCE_LIMIT_MS = 10_000;
const LATENCY_SAMPLES = 100;
/** После стольких неудачных кругов по запомненным адресам телефон ищет ноутбук по всей сети Wi-Fi. */
const SCAN_AFTER_ROUNDS = 2;
const SCAN_PARALLEL = 24;
const SCAN_TIMEOUT_MS = 1500;

const STATUS_NAMES: Record<LinkStatus, string> = {
  idle: 'не подключено',
  connecting: 'подключается',
  online: 'на связи',
  offline: 'нет связи, пробует снова',
  rejected: 'подключение отклонено',
};

interface PendingReport {
  id: string;
  report: PhoneReport;
}

/**
 * Связь с Ложей . Первый раз — по QR-коду с кодом сессии; Ложа выдаёт постоянный ключ,
 * и дальше телефон подключается сам. Держит соединение, сама переподключается после обрыва,
 * а если адрес ноутбука сменился — ищет его в той же сети Wi-Fi.
 */
class Connection {
  status = $state<LinkStatus>('idle');
  lodgeName = $state('');
  host = $state('');
  /** Задержка «туда-обратно» до ноутбука, мс. */
  latencyMs = $state<number | null>(null);
  message = $state('');
  /** Что сейчас делается для подключения: «ищу ноутбук в сети…». */
  activity = $state('');
  reportStatus = $state<ReportStatus>(loadPending() ? 'queued' : 'none');
  /** Когда Ложа подтвердила приём отчёта. */
  reportDeliveredAt = $state(0);
  /** Обновление приложения нужно: версии не совпали. */
  outdated = $state(false);
  serverProtocol = $state<number | null>(null);
  serverVersion = $state<string | null>(null);
  /** Входящий запрос выбора варианта (ChoiceSet) от Ложи. */
  pendingChoice = $state<{ id: string; question: import('@lodge/core').ChoiceQuestion } | null>(null);

  // Реактивное поле: по нему экран решает, показывать ли подключение. Обычное поле
  // экран не замечал, и после «Отключиться» оставался прежний экран — будто кнопка ничего не сделала.
  private saved = $state.raw<SavedLodge | null>(loadSaved());
  private socket: WebSocket | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  /** Когда ушёл самый старый «пинг», на который Ложа ещё ничем не ответила; 0 — таких нет. */
  private unansweredSince = 0;
  private attempt = 0;
  /** Идёт круг попыток подключения: второй одновременно не запускается. */
  private trying = false;
  /** Номер круга попыток: новое подключение и отключение делают прежние круги недействительными. */
  private run = 0;
  private name = 'Телефон';
  private latencies: number[] = [];
  private drops = 0;
  private onlineSince = 0;
  private nextCardRequest = 1;
  private readonly cardWaiters = new Map<number, (card: PhoneCard | null) => void>();
  private readonly exportWaiters = new Map<number, (actor: Record<string, unknown> | null) => void>();
  private readonly characterWaiters = new Map<number, (answer: CharacterAnswer) => void>();
  private readonly rpcWaiters = new Map<string, (message: ServerMessage) => void>();
  private nextRpc = 1;
  onGmRollAsk: ((ask: PhoneGmRollAsk) => void) | null = null;
  onGmRollResult: ((msg: Extract<ServerMessage, { t: 'gm-roll-result' }>) => void) | null = null;
  onGmRollCancel: ((askId: string, reason: 'overridden' | 'completed' | 'cancelled') => void) | null = null;
  /** Управление режимом «Камера карты» от Ложи (настройка / захват / пауза / разовый кадр). */
  onCameraControl: ((msg: Extract<ServerMessage, { t: 'camera-control' }>) => void) | null = null;
  /** Ответ Ложи о своём персонаже, пришедший сам (решение Ведущего): его ловит workshop. */
  onCharacter: ((answer: CharacterAnswer) => void) | null = null;
  /**
   * Синхронизация героя: сообщения Ложи о копии персонажа, смена привязки
   * и обрыв связи. Их ловит hero-sync.
   */
  onSync: ((message: SyncMessage) => void) | null = null;
  onBinding: (() => void) | null = null;
  onLost: (() => void) | null = null;
  /** Добыча и торговцы: их ловит stashes. */
  onStash: ((message: Extract<ServerMessage, { t: 'stashes' | 'stash-result' }>) => void) | null = null;
  /** Показанные игрокам сцены подсистем PF2e (часть 10.6): их ловит subsystems. */
  onSubsystems: ((subsystems: PhoneSubsystem[]) => void) | null = null;
  /** Номер подключения: растёт с каждым «добро пожаловать» — после обрыва копии сверяются заново. */
  session = $state(0);
  private scanning = false;
  /** Идентификатор отчёта, уже отправленного по текущему соединению: повторно в него же не шлём. */
  private sentReportId: string | null = null;

  constructor() {
    // Коммерческие иконки Foundry исключены: телефон получает у Ложи только собственные картинки кампании.
    setAssetUrl((set, path) => {
      if (set !== 'campaign') return null;
      const saved = this.saved;
      const host = this.host || saved?.hosts[0];
      if (!saved || !host) return null;
      const base = `http://${host}:${saved.port}/asset/campaign/${path.split('/').map(encodeURIComponent).join('/')}`;
      return `${base}?d=${encodeURIComponent(saved.deviceId ?? '')}&k=${encodeURIComponent(saved.key ?? '')}`;
    });
    network.onChange((state) => log.add('info', state.wifi ? `Wi-Fi: ${state.ip ?? '?'}${state.bound ? ', связь привязана к Wi-Fi' : ''}` : 'Wi-Fi пропал'));
    game.onRollPrefsChange = (prefs) => this.sendRollPrefs(prefs);
  }

  get hasSavedPairing(): boolean {
    return this.saved !== null;
  }

  /** Какая Ложа запомнена (и без связи): по ней телефон находит своих героев из её кампаний. */
  get lodgeId(): string | null {
    return this.saved?.lodgeId ?? null;
  }

  get savedLodgeName(): string {
    return this.saved?.lodgeName ?? this.lodgeName;
  }

  /** Сообщает Ложе состояние режима «Камера карты» на этом телефоне. */
  sendCameraStatus(status: { active: boolean; mode?: 'capture' | 'paused'; width?: number; height?: number; error?: string }): boolean {
    return this.sendMessage({ t: 'camera-status', ...status });
  }

  /** Отправляет готовый JPEG-кадр в Ложу без распознавания. Если сокет занят — пропускает кадр. */
  sendCameraFrame(frame: { seq: number; at: number; width: number; height: number; dataUrl: string }): boolean {
    if (this.status !== 'online' || this.socket?.readyState !== WebSocket.OPEN) return false;
    if (this.socket.bufferedAmount > 512_000) return false;
    this.socket.send(JSON.stringify({ t: 'camera-frame', ...frame }));
    return true;
  }

  /** Отправить Ложе сообщение; false — связи нет. */
  sendMessage(message: ClientMessage): boolean {
    if (this.status !== 'online' || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  /** Подключиться к Ложе, которую помним с прошлого раза. */
  async resume(): Promise<void> {
    if (!this.saved || this.socket || this.trying) return;
    log.add('info', `Подключаюсь к запомненной Ложе: ${this.saved.hosts.join(', ')}`);
    await this.start(this.saved);
  }

  /** Подключиться по QR-коду или по адресу, введённому вручную. */
  async connect(pairing: PairingInfo): Promise<void> {
    // Тот же ноутбук, но новый код — ключ (если он есть) остаётся: Ложа узнает телефон и без кода.
    const keep = this.saved && this.saved.port === pairing.port && this.saved.hosts.some((host) => pairing.hosts.includes(host)) ? this.saved : null;
    await this.start({ ...(keep ?? {}), hosts: pairing.hosts, port: pairing.port, code: pairing.code });
  }

  private async start(saved: SavedLodge): Promise<void> {
    this.stop();
    this.saved = saved;
    this.name = await deviceName();
    this.attempt = 0;
    this.message = '';
    this.outdated = false;
    this.serverProtocol = null;
    this.serverVersion = null;
    this.pendingChoice = null;
    this.setStatus('connecting');
    // Соединения — через Wi-Fi, даже если в нём нет интернета (точка доступа без мобильных данных).
    void network.bindWifi(true);
    void this.tryHosts();
  }

  /** Отключиться и забыть Ложу. */
  forget(): void {
    this.stop();
    this.saved = null;
    localStorage.removeItem(STORAGE_KEY);
    log.add('info', 'Отключение по кнопке');
    this.setStatus('idle');
    this.latencyMs = null;
    this.message = '';
    game.reset();
    this.onLost?.();
    this.onStash?.({ t: 'stashes', stashes: [] });
    this.onSubsystems?.([]);
    void background.stop();
    void network.bindWifi(false);
  }

  /** Просит у Ложи карточку предмета из листа или записи по ссылке. Нет связи — из памяти телефона. */
  async card(request: { itemId?: string; uuid?: string; slug?: string; rank?: number; actorId?: string }): Promise<PhoneCard | null> {
    const key = game.cardKey(request);
    if (this.status === 'online' && this.socket?.readyState === WebSocket.OPEN) {
      const req = this.nextCardRequest++;
      const answer = new Promise<PhoneCard | null>((resolve) => {
        this.cardWaiters.set(req, resolve);
        setTimeout(() => {
          if (this.cardWaiters.delete(req)) resolve(null);
        }, 5000);
      });
      this.send({ t: 'card', req, itemId: request.itemId, uuid: request.uuid, rank: request.rank, actorId: request.actorId });
      const card = await answer;
      if (card) {
        game.rememberCard(key, card);
        return card;
      }
    }
    return (
      game.cachedCard(key) ??
      (request.uuid ? await library.card(request.uuid, request.rank ?? null) : null) ??
      (request.slug ? await library.cardBySlug(request.slug) : null)
    );
  }

  /**
   * Просит у Ложи персонажа, чей лист показывает телефон, целиком — чтобы сохранить его себе .
   * null — связи нет, телефон ни к кому не привязан или Ложа старая и такой просьбы не знает.
   */
  exportActor(): Promise<Record<string, unknown> | null> {
    if (this.status !== 'online' || this.socket?.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    const req = this.nextCardRequest++;
    const answer = new Promise<Record<string, unknown> | null>((resolve) => {
      this.exportWaiters.set(req, resolve);
      setTimeout(() => {
        if (this.exportWaiters.delete(req)) resolve(null);
      }, 8000);
    });
    this.send({ t: 'export', req });
    return answer;
  }

  /**
   * Свой персонаж — на ноутбук (часть 6.3): первый раз в кампании появляется его копия; изменённого заново
   * Ведущий принимает или нет. Ответ — что сделала Ложа; нет связи или старая Ложа — rejected.
   */
  sendCharacter(ownId: string, name: string, actor: Record<string, unknown>): Promise<CharacterAnswer> {
    const fail = (message: string): CharacterAnswer => ({ ownId, status: 'rejected', actorId: null, message });
    if (this.status !== 'online' || this.socket?.readyState !== WebSocket.OPEN) return Promise.resolve(fail('Нет связи с Ложей: подключись к ноутбуку Ведущего на вкладке «Связь».'));
    const text = JSON.stringify(actor);
    if (text.length > MAX_CHARACTER_BYTES) return Promise.resolve(fail('Персонаж слишком большой для передачи.'));
    const req = this.nextCardRequest++;
    const answer = new Promise<CharacterAnswer>((resolve) => {
      this.characterWaiters.set(req, resolve);
      setTimeout(() => {
        if (this.characterWaiters.delete(req)) resolve(fail('Ложа не ответила: нужна Ложа 0.0.8 или новее.'));
      }, 20_000);
    });
    this.send({ t: 'character', req, ownId, name, actor });
    log.add('info', `Свой персонаж «${name}» отправлен Ложе (${Math.round(text.length / 1024)} КБ)`);
    return answer;
  }

  answerChoice(choice: number | null): void {
    const cur = this.pendingChoice;
    if (!cur) return;
    this.pendingChoice = null;
    this.send({ t: 'choice-reply', id: cur.id, choice });
  }

  private rpc(payload: Record<string, unknown>, timeoutMs = 15_000): Promise<ServerMessage | null> {
    if (this.status !== 'online' || this.socket?.readyState !== WebSocket.OPEN) return Promise.resolve(null);
    const id = `r-${this.nextRpc++}`;
    return new Promise<ServerMessage | null>((resolve) => {
      let timer: ReturnType<typeof setTimeout>;
      const arm = (ms: number): void => {
        timer = setTimeout(() => {
          if (this.pendingChoice) {
            arm(5_000);
            return;
          }
          if (this.rpcWaiters.delete(id)) resolve(null);
        }, ms);
      };
      arm(timeoutMs);
      this.rpcWaiters.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      this.send({ ...payload, id } as ClientMessage);
    });
  }

  async requestRollPreview(
    actorId: string,
    request: RollRequest,
    opts: { targetIds?: string[]; entryId?: string; slot?: number | null } = {},
  ): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    const res = await this.rpc({
      t: 'roll-preview',
      actorId,
      request,
      ...(opts.targetIds?.length ? { targetIds: opts.targetIds } : {}),
      ...(opts.entryId ? { entryId: opts.entryId } : {}),
      ...(opts.slot !== undefined ? { slot: opts.slot } : {}),
    });
    if (!res || res.t !== 'roll-preview-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, preview: res.preview, error: res.error };
  }

  async executeRoll(
    actorId: string,
    request: RollRequest,
    opts: { targetIds?: string[]; input?: RollInput; entryId?: string; slot?: number | null; spendSlot?: boolean } = {},
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc(
      {
        t: 'roll',
        actorId,
        request,
        ...(opts.targetIds?.length ? { targetIds: opts.targetIds } : {}),
        ...(opts.input ? { input: opts.input } : {}),
        ...(opts.entryId ? { entryId: opts.entryId } : {}),
        ...(opts.slot !== undefined ? { slot: opts.slot } : {}),
        ...(opts.spendSlot !== undefined ? { spendSlot: opts.spendSlot } : {}),
      },
      25_000,
    );
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async requestBasicActions(actorId: string): Promise<{ ok: boolean; actions: BasicActionView[]; error?: string }> {
    const res = await this.rpc({ t: 'basic-actions-list', actorId });
    if (!res || res.t !== 'basic-actions') return { ok: false, actions: [], error: 'Нет ответа от Ложи' };
    return { ok: res.ok, actions: res.actions ?? [], error: res.error };
  }

  async requestBasicActionPreview(actorId: string, request: BasicActionRequest, targetIds?: string[]): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    const res = await this.rpc({ t: 'basic-action-preview', actorId, request, ...(targetIds?.length ? { targetIds } : {}) });
    if (!res || res.t !== 'roll-preview-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, preview: res.preview, error: res.error };
  }

  async executeBasicAction(actorId: string, request: BasicActionRequest, targetIds?: string[], input?: RollInput): Promise<PhoneRollActionResponse> {
    const res = await this.rpc(
      { t: 'basic-action', actorId, request, ...(targetIds?.length ? { targetIds } : {}), ...(input ? { input } : {}) },
      25_000,
    );
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async useAction(actorId: string, itemId: string, targetIds?: string[], unstableDie?: number): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({
      t: 'use-action',
      actorId,
      itemId,
      ...(targetIds?.length ? { targetIds } : {}),
      ...(typeof unstableDie === 'number' ? { unstableDie } : {}),
    });
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async applyCardEffect(
    actorId: string,
    payload: {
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
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'card-effect', actorId, ...payload }, 120_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async castSpellSave(
    actorId: string,
    payload: {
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
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'spell-save', actorId, ...payload }, 120_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async activateItemSave(
    actorId: string,
    payload: { itemId: string; activationId: string; targetIds: string[]; damageInput?: RollInput; flatChecks?: FlatCheckInputMap },
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'activate-item-save', actorId, ...payload }, 120_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async detectSpellFlatChecks(actorId: string, spellId: string, targetIds: string[], itemCast?: import('@lodge/core').ItemCastContext | null): Promise<FlatCheckPrompt[]> {
    const res = await this.rpc({ t: 'spell-flat-checks', actorId, spellId, targetIds, ...(itemCast ? { itemCast } : {}) });
    if (!res || res.t !== 'spell-flat-checks-result') return [];
    return res.flatChecks ?? [];
  }

  async detectItemFlatChecks(actorId: string, itemId: string, activationId: string, targetIds: string[]): Promise<FlatCheckPrompt[]> {
    const res = await this.rpc({ t: 'spell-flat-checks', actorId, itemId, activationId, targetIds });
    if (!res || res.t !== 'spell-flat-checks-result') return [];
    return res.flatChecks ?? [];
  }

  async rerollJournal(actorId: string, eventId: number, input?: RollInput): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'journal-reroll', actorId, eventId, ...(input ? { input } : {}) }, 25_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async heroReroll(
    actorId: string,
    payload: {
      checkKind: 'roll' | 'basic-action' | 'special' | 'gm-ask' | 'flat-check';
      request?: RollRequest | BasicActionRequest;
      specialKind?: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'overcharge-wand' | 'repair-wand' | 'drug-activation' | 'magus-spellstrike';
      specialPayload?: Record<string, unknown>;
      flatReroll?: FlatCheckRerollContext | null;
      gmContext?: {
        kind: PhoneGmRollAsk['kind'];
        request?: RollRequest;
        afflictionId?: string;
        conditionId?: string;
      };
      targetId?: string | null;
      input?: RollInput;
    },
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'hero-reroll', actorId, ...payload }, 25_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async specialRollPreview(
    actorId: string,
    kind: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'inventor-explode' | 'identify' | 'activate-item' | 'overcharge-wand' | 'repair-wand' | 'drug-activation' | 'magus-spellstrike',
    payload: Record<string, unknown>,
  ): Promise<{ ok: boolean; preview?: PhoneRollPreview; error?: string }> {
    const res = await this.rpc({ t: 'special-roll', actorId, kind, payload, previewOnly: true });
    if (!res || res.t !== 'roll-preview-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, preview: res.preview, error: res.error };
  }

  async executeSpecialRoll(
    actorId: string,
    kind: 'repair-shield' | 'affliction-save' | 'treat-affliction' | 'exploit-vulnerability' | 'craft-item' | 'inventor-overdrive' | 'inventor-explode' | 'identify' | 'activate-item' | 'overcharge-wand' | 'repair-wand' | 'drug-activation' | 'magus-spellstrike',
    payload: Record<string, unknown>,
    input?: RollInput,
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'special-roll', actorId, kind, payload, ...(input ? { input } : {}) }, 25_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async summonSearch(actorId: string, spellId: string, castRank: number, query?: string, itemCast?: import('@lodge/core').ItemCastContext | null): Promise<{ ok: boolean; items?: { uuid: string; name: string; level: number; traits: string[]; img: string | null }[]; error?: string }> {
    const res = await this.rpc({ t: 'summon-search', actorId, spellId, castRank, ...(query ? { query } : {}), ...(itemCast ? { itemCast } : {}) });
    if (!res || res.t !== 'summon-options') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, items: res.items, error: res.error };
  }

  async summonCreate(
    actorId: string,
    payload: { spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string; itemCast?: import('@lodge/core').ItemCastContext | null },
  ): Promise<PhoneRollActionResponse> {
    const res = await this.rpc({ t: 'summon-create', actorId, ...payload }, 25_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  async counteractTargets(actorId: string, targetActorId: string): Promise<{ ok: boolean; targets?: PhoneCounteractTarget[]; error?: string }> {
    const res = await this.rpc({ t: 'counteract-targets', actorId, targetActorId });
    if (!res || res.t !== 'counteract-targets-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, targets: res.targets, error: res.error };
  }

  async counteractPreview(actorId: string, request: CounteractRequest): Promise<{ ok: boolean; preview?: PhoneCounteractPreview; error?: string }> {
    const res = await this.rpc({ t: 'counteract-preview', actorId, request });
    if (!res || res.t !== 'counteract-preview-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, preview: res.preview, error: res.error };
  }

  async counteract(
    actorId: string,
    request: CounteractRequest,
    input?: RollInput,
  ): Promise<{ ok: boolean; result?: RollResult; counteract?: CounteractResult; removedTarget?: string | null; note?: string; error?: string }> {
    const res = await this.rpc({ t: 'counteract', actorId, request, ...(input ? { input } : {}) }, 25_000);
    if (!res || res.t !== 'counteract-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return res;
  }

  /** Прямое сотворение заклинания единым каркасом через Ложу (v0.5.4). */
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
      itemCast?: ItemCastContext | null;
    },
  ): Promise<{ ok: boolean; note?: string | null; error?: string }> {
    const res = await this.rpc({ t: 'cast-spell-direct', actorId, ...params }, 25_000);
    if (!res || res.t !== 'roll-result') return { ok: false, error: 'Нет ответа от Ложи' };
    return { ok: res.ok, ...(res.note ? { note: res.note } : {}), ...(res.error ? { error: res.error } : {}) };
  }

  replyGmRoll(askId: string, input: RollInput | null): void {
    this.send({ t: 'gm-roll-reply', askId, input });
  }

  sendRollPrefs(prefs: PhoneRollPrefs): void {
    if (this.status !== 'online') return;
    this.send({ t: 'roll-prefs', prefs });
  }

  /** Сообщает Ложе, что игрок потратил реакцию в этом раунде (не напоминать до следующего хода). */
  markReactionUsed(actorId: string): void {
    if (this.status !== 'online') return;
    this.send({ t: 'reaction-used', actorId });
  }

  /**
   * Отправить отчёт Ложе. Нет связи — отчёт ждёт на телефоне и уйдёт сам при подключении.
   * Возвращает false, если отчёт слишком большой для отправки.
   */
  sendReport(report: PhoneReport): boolean {
    const pending: PendingReport = { id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`, report };
    let text = JSON.stringify(pending);
    // Слишком длинный журнал — оставляем его свежую половину.
    while (text.length * 3 > MAX_REPORT_BYTES && pending.report.events.length > 10) {
      pending.report.events = pending.report.events.slice(Math.ceil(pending.report.events.length / 2));
      text = JSON.stringify(pending);
    }
    if (text.length * 3 > MAX_REPORT_BYTES) return false;
    try {
      localStorage.setItem(PENDING_REPORT_KEY, text);
    } catch {
      // не сохранился — попробуем отправить сразу, без очереди
    }
    this.reportStatus = 'queued';
    if (this.status === 'online') this.flushReport(pending);
    else log.add('info', 'Отчёт ждёт связи с Ложей');
    return true;
  }

  /** Сводка о связи для отчёта. */
  facts(): ReportFacts {
    const sorted = [...this.latencies].sort((a, b) => a - b);
    const sum = sorted.reduce((total, item) => total + item, 0);
    return {
      'Состояние': STATUS_NAMES[this.status],
      'Ложа': this.lodgeName || null,
      'Адрес Ложи': this.host || null,
      'Персонаж': game.binding?.actor?.name ?? null,
      'Кампания': game.binding?.campaign?.name ?? null,
      'Служба в фоне': background.running,
      'На связи без обрыва, с': this.status === 'online' ? Math.round((Date.now() - this.onlineSince) / 1000) : null,
      'Обрывов с запуска приложения': this.drops,
      'Задержка сейчас, мс': this.latencyMs,
      'Замеров задержки': sorted.length,
      'Задержка: меньшая, мс': sorted[0] ?? null,
      'Задержка: средняя, мс': sorted.length ? Math.round(sum / sorted.length) : null,
      'Задержка: типичная (медиана), мс': sorted[Math.floor(sorted.length / 2)] ?? null,
      'Задержка: большая, мс': sorted[sorted.length - 1] ?? null,
      'Данные правил': library.version ? `${library.version.builtAt} (PF2e ${library.version.pf2e})` : library.state,
    };
  }

  /** Текст для уведомления в шторке и для «Твой ход» в фоне. */
  noticeText(): { title: string; text: string } {
    const sheet = game.mainSheet ?? game.sheet;
    const hp = sheet?.hp ? `${sheet.hp.value}/${sheet.hp.max} ОЗ` : '';
    const who = [game.binding?.actor?.name ?? sheet?.name, hp].filter(Boolean).join(' · ');
    if (this.status !== 'online') return { title: 'Путеискатель · нет связи', text: who || 'Пробую подключиться к Ложе…' };
    const combat = game.combat;
    const turn = combat ? (combat.yourTurn ? ' · твой ход!' : combat.youNext ? ' · ты следующий' : '') : '';
    return { title: `На связи с Ложей${turn}`, text: who || 'Ведущий ещё не выбрал персонажа' };
  }

  private flushReport(pending: PendingReport | null = loadPending()): void {
    if (!pending || this.socket?.readyState !== WebSocket.OPEN || this.sentReportId === pending.id) return;
    this.sentReportId = pending.id;
    this.send({ t: 'report', id: pending.id, report: pending.report });
    this.reportStatus = 'sent';
    log.add('info', 'Отчёт отправлен Ложе');
  }

  private setStatus(next: LinkStatus): void {
    if (next === this.status) return;
    if (this.status === 'online' && next === 'offline') {
      this.drops++;
      log.add('warn', `Связь оборвалась (держалась ${Math.round((Date.now() - this.onlineSince) / 1000)} с)`);
    }
    this.status = next;
    const notice = this.noticeText();
    void background.update(notice.title, notice.text);
  }

  private stop(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.retryTimer = null;
    this.pingTimer = null;
    // Круг попыток, который сейчас ждёт ответа, станет недействительным и сам закроет то, что открыл.
    this.run++;
    this.trying = false;
    this.sentReportId = null;
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }

  /**
   * Пробует адреса ноутбука по очереди, пока один не ответит. Одновременно идёт только один круг:
   * иначе каждое возвращение в приложение без связи добавляло бы ещё один, и они множились бы.
   */
  private async tryHosts(): Promise<void> {
    const saved = this.saved;
    if (!saved || this.trying) return;
    const run = ++this.run;
    this.trying = true;
    // Пока пробовали, пользователь выбрал другое или отключился.
    const stale = (): boolean => this.run !== run || this.saved !== saved;
    try {
      for (const host of saved.hosts) {
        if (stale()) return;
        const started = Date.now();
        const socket = await open(`ws://${host}:${saved.port}`, CONNECT_TIMEOUT_MS);
        if (!socket) {
          // Первые попытки записываем все, дальше — каждую десятую, чтобы не забить журнал.
          if (!stale() && (this.attempt < 3 || this.attempt % 10 === 0)) {
            log.add('warn', `${host}:${saved.port} не отвечает (${Date.now() - started} мс, попытка ${this.attempt + 1})`);
          }
          continue;
        }
        if (stale()) return socket.close();
        log.add('info', `Соединение с ${host}:${saved.port} открыто за ${Date.now() - started} мс`);
        this.attach(socket, host, saved);
        return;
      }
      // Запомненные адреса молчат: может быть, ноутбук получил в сети другой адрес. Ищем его.
      if (saved.key && this.attempt >= SCAN_AFTER_ROUNDS && this.attempt % 5 === SCAN_AFTER_ROUNDS % 5 && (await this.scan(saved, stale))) return;
      if (!stale()) this.scheduleRetry();
    } finally {
      if (this.run === run) this.trying = false;
    }
  }

  /**
   * Ищет Ложу во всей сети Wi-Fi телефона: пробует каждый адрес текущей подсети на том же порту.
   * Нашёл — запоминает новый адрес и подключается.
   */
  private async scan(saved: SavedLodge, stale: () => boolean): Promise<boolean> {
    if (this.scanning) return false;
    const info = await network.info();
    if (!info?.ip || !isIPv4(info.ip)) return false;
    const prefix = info.prefix ?? 24;
    if (prefix < 22) return false; // сеть больше тысячи адресов — перебирать долго
    this.scanning = true;
    this.activity = 'Ищу ноутбук в сети Wi-Fi…';
    log.add('info', `Ищу Ложу в сети ${info.ip}/${prefix}`);
    const started = Date.now();
    const candidates = subnetHosts(info.ip, Math.max(prefix, 24)).filter((host) => host !== info.ip && !saved.hosts.includes(host));
    // Шлюз и ближайшие к телефону адреса — первыми: ноутбук часто где-то рядом.
    const own = Number(info.ip.split('.')[3]);
    candidates.sort((a, b) => (a === info.gateway ? -1 : b === info.gateway ? 1 : Math.abs(Number(a.split('.')[3]) - own) - Math.abs(Number(b.split('.')[3]) - own)));
    let found: { host: string; socket: WebSocket } | null = null;
    for (let i = 0; i < candidates.length && !found && !stale(); i += SCAN_PARALLEL) {
      const batch = candidates.slice(i, i + SCAN_PARALLEL);
      const sockets = await Promise.all(batch.map((host) => open(`ws://${host}:${saved.port}`, SCAN_TIMEOUT_MS).then((socket) => ({ host, socket }))));
      for (const item of sockets) {
        if (item.socket && !found) found = { host: item.host, socket: item.socket };
        else item.socket?.close();
      }
    }
    this.scanning = false;
    this.activity = '';
    if (!found || stale()) {
      found?.socket.close();
      if (!found) log.add('info', `Ложа в сети не нашлась (${Math.round((Date.now() - started) / 1000)} с)`);
      return false;
    }
    log.add('info', `Ложа нашлась по новому адресу ${found.host} за ${Math.round((Date.now() - started) / 1000)} с`);
    this.attach(found.socket, found.host, saved);
    return true;
  }

  private attach(socket: WebSocket, host: string, saved: SavedLodge): void {
    // Прежнее соединение и его проверка (если вдруг остались) новому не нужны.
    if (this.pingTimer) clearInterval(this.pingTimer);
    const previous = this.socket;
    if (previous && previous !== socket) {
      previous.onmessage = null;
      previous.onclose = null;
      previous.close();
    }
    this.socket = socket;
    this.host = host;
    this.unansweredSince = 0;
    this.sentReportId = null;
    const known = game.known;
    this.send({
      t: 'hello',
      protocol: PROTOCOL_VERSION,
      deviceName: this.name,
      appVersion: APP_VERSION,
      ...(saved.key && saved.deviceId ? { deviceId: saved.deviceId, key: saved.key } : {}),
      ...(saved.code ? { code: saved.code } : {}),
      sheet: known.sheet,
      labelsVersion: known.labelsVersion,
      library: library.version,
      rollPrefs: game.rollPrefs,
    });

    socket.onmessage = (event) => {
      const message = parseMessage<ServerMessage>(String(event.data));
      if (!message || this.socket !== socket) return;
      this.unansweredSince = 0;
      this.handle(message, host, saved);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      if (this.status !== 'rejected') log.add('info', `Соединение закрыто (код ${event.code})`);
      this.lost(socket);
    };

    // Тишину меряем от «пинга» без ответа, а не от последнего сообщения: когда приложение свёрнуто,
    // Android придерживает таймеры (до раза в минуту), и долгая пауза между проверками сама по себе
    // не значит, что ноутбук пропал.
    this.pingTimer = setInterval(() => {
      const now = Date.now();
      if (this.unansweredSince && now - this.unansweredSince > SILENCE_LIMIT_MS) {
        log.add('warn', `Ложа молчит больше ${SILENCE_LIMIT_MS / 1000} с — переподключаюсь`);
        return this.lost(socket);
      }
      if (!this.unansweredSince) this.unansweredSince = now;
      this.send({ t: 'ping', at: now });
    }, PING_EVERY_MS);
  }

  /**
   * Соединение пропало (закрылось или замолчало). Бросаем его сразу: если ноутбук исчез из сети молча,
   * встроенный браузер закрывает соединение до минуты, и всё это время телефон считал бы себя на связи.
   */
  private lost(socket: WebSocket): void {
    if (this.socket !== socket) return;
    this.socket = null;
    this.sentReportId = null;
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
    socket.onmessage = null;
    socket.onclose = null;
    try {
      socket.close();
    } catch {
      // уже закрыто
    }
    for (const resolve of this.cardWaiters.values()) resolve(null);
    this.cardWaiters.clear();
    for (const resolve of this.exportWaiters.values()) resolve(null);
    this.exportWaiters.clear();
    for (const [req, resolve] of this.characterWaiters) {
      this.characterWaiters.delete(req);
      resolve({ ownId: '', status: 'rejected', actorId: null, message: 'Связь с Ложей оборвалась — пришли персонажа ещё раз.' });
    }
    for (const [id, resolve] of this.rpcWaiters) {
      this.rpcWaiters.delete(id);
      resolve({ t: 'roll-result', id, ok: false, error: 'Связь с Ложей оборвалась' });
    }
    this.onLost?.();
    if (this.status === 'rejected') return;
    this.scheduleRetry();
  }

  private handle(message: ServerMessage, host: string, saved: SavedLodge): void {
    switch (message.t) {
      case 'welcome': {
        this.onlineSince = Date.now();
        this.attempt = 0;
        this.lodgeName = message.lodgeName;
        log.add('info', `На связи с «${message.lodgeName}» (${host})`);
        game.setLodge(message.lodgeId);
        // Ключ вместо кода; успешный адрес — первым: в следующий раз подключимся быстрее.
        const next: SavedLodge = { hosts: [host, ...saved.hosts.filter((item) => item !== host)].slice(0, 6), port: saved.port, deviceId: message.deviceId, key: message.key, lodgeId: message.lodgeId, lodgeName: message.lodgeName };
        this.saved = next;
        saveSaved(next);
        this.session++;
        this.setStatus('online');
        this.send({ t: 'ping', at: Date.now() });
        this.flushReport();
        const notice = this.noticeText();
        void background.start(notice.title, notice.text);
        break;
      }
      case 'pong':
        this.latencyMs = Date.now() - message.echo;
        this.latencies.push(this.latencyMs);
        if (this.latencies.length > LATENCY_SAMPLES) this.latencies.shift();
        break;
      case 'report-saved':
        if (loadPending()?.id === message.id) localStorage.removeItem(PENDING_REPORT_KEY);
        if (this.sentReportId === message.id) this.sentReportId = null;
        this.reportStatus = 'delivered';
        this.reportDeliveredAt = Date.now();
        log.add('info', 'Ложа подтвердила приём отчёта');
        break;
      case 'card': {
        const resolve = this.cardWaiters.get(message.req);
        if (resolve) {
          this.cardWaiters.delete(message.req);
          resolve(message.card);
        }
        break;
      }
      case 'export': {
        const resolve = this.exportWaiters.get(message.req);
        if (resolve) {
          this.exportWaiters.delete(message.req);
          resolve(message.actor);
        }
        break;
      }
      case 'character': {
        const answer: CharacterAnswer = { ownId: message.ownId, status: message.status, actorId: message.actorId, message: message.message };
        const resolve = this.characterWaiters.get(message.req);
        if (resolve) {
          this.characterWaiters.delete(message.req);
          resolve(answer);
        } else {
          log.add('info', `Ложа о своём персонаже: ${message.status} — ${message.message}`);
          if (message.status === 'accepted' || message.status === 'declined') buzz(90);
        }
        this.onCharacter?.(answer);
        break;
      }
      case 'library-update':
        void library.update(`http://${host}:${saved.port}${message.path}`, message.version, message.bytes);
        break;
      case 'stashes':
      case 'stash-result':
        this.onStash?.(message);
        break;
      case 'subsystems':
        this.onSubsystems?.(message.subsystems);
        break;
      case 'actor-source':
      case 'actor-diff':
      case 'sync-state':
      case 'want-full':
      case 'command':
        this.onSync?.(message);
        break;
      case 'roll-preview-result':
      case 'roll-result':
      case 'basic-actions':
      case 'spell-flat-checks-result':
      case 'summon-options':
      case 'counteract-targets-result':
      case 'counteract-preview-result':
      case 'counteract-result': {
        const waiter = this.rpcWaiters.get(message.id);
        if (waiter) {
          this.rpcWaiters.delete(message.id);
          waiter(message);
        }
        break;
      }
      case 'gm-roll-ask':
        this.onGmRollAsk?.(message.ask);
        break;
      case 'gm-roll-result':
        this.onGmRollResult?.(message);
        break;
      case 'gm-roll-cancel':
        this.onGmRollCancel?.(message.askId, message.reason);
        break;
      case 'camera-control':
        this.onCameraControl?.(message);
        break;
      case 'choice-ask':
        this.pendingChoice = { id: message.id, question: message.question };
        if (game.settings.vibrate) buzz([60, 40, 60]);
        break;
      case 'choice-cancel':
        if (this.pendingChoice?.id === message.id) this.pendingChoice = null;
        break;
      case 'reaction-reminder':
        game.addReactionReminder(message.reminder);
        if (game.settings.vibrate) buzz([80, 60, 80]);
        break;
      case 'sustain-reminder':
        if (game.settings.sustainReminders) {
          game.addSustainReminder(message.reminder);
          if (game.settings.vibrate) buzz([80, 50, 80]);
        }
        break;
      case 'rejected':
        this.reject(message.reason, message.serverProtocol, message.serverVersion);
        break;
      default: {
        const signal = game.handle(message);
        if (message.t === 'binding') this.onBinding?.();
        if (signal === 'resync') {
          log.add('info', 'Прошу лист целиком');
          this.send({ t: 'resync' });
        } else if (signal) {
          this.react(signal);
        }
      }
    }
  }

  /** Вибрация, подсветка и уведомления на то, что изменилось. */
  private react(signal: GameSignal): void {
    const notice = this.noticeText();
    void background.update(notice.title, notice.text);
    const hidden = document.hidden;
    if (signal.yourTurn) {
      if (game.settings.turnAlerts) {
        buzz([220, 120, 220]);
        if (hidden) void background.alert('Твой ход!', `Раунд ${game.combat?.round ?? ''} · ${game.binding?.actor?.name ?? ''}`);
      }
      return;
    }
    if (signal.youNext) {
      if (game.settings.turnAlerts) {
        buzz(90);
        if (hidden) void background.alert('Ты следующий', `Сейчас ходит: ${game.combat?.currentName ?? '—'}`);
      }
      return;
    }
    if (signal.sheetChanged?.length && game.settings.vibrate && !hidden) buzz(60);
  }

  private reject(reason: string, serverProtocol?: number, serverVersion?: string): void {
    this.setStatus('rejected');
    if (reason === 'unknown-device') {
      this.message = 'Ведущий отключил этот телефон (или это другой ноутбук). Чтобы подключиться снова, отсканируй QR-код с экрана Ведущего.';
      this.saved = null;
      localStorage.removeItem(STORAGE_KEY);
      void background.stop();
    } else if (reason === 'bad-code') {
      this.message = 'Код сессии не подошёл. Отсканируй QR-код с экрана Ведущего ещё раз.';
      this.saved = null;
      localStorage.removeItem(STORAGE_KEY);
    } else if (reason === 'protocol-mismatch') {
      this.outdated = true;
      this.serverProtocol = typeof serverProtocol === 'number' ? serverProtocol : null;
      this.serverVersion = serverVersion ?? null;
      this.message = `Версии Путеискателя и Ложи не совпадают${serverVersion ? ` (нужна Ложа ${serverVersion})` : ''}. Установи свежий APK, который дал Ведущий.`;
    } else {
      this.message = 'Ложа отклонила подключение.';
    }
    log.add('warn', `Ложа отклонила подключение: ${reason}`);
  }

  private scheduleRetry(): void {
    if (!this.saved) return;
    this.setStatus(this.attempt === 0 && this.status === 'connecting' ? 'connecting' : 'offline');
    this.attempt++;
    const wait = Math.min(1000 * this.attempt, 5000);
    this.retryTimer = setTimeout(() => void this.tryHosts(), wait);
  }

  /** Приложение снова на экране: если связи нет — пробуем сразу, не дожидаясь паузы. */
  wake(): void {
    if (this.status === 'online') {
      // Служба для работы в фоне могла не запуститься, если связь появилась при свёрнутом приложении
      // (Android 12+ не даёт запускать её из фона). Уже запущена — вызов ничего не делает.
      const notice = this.noticeText();
      void background.start(notice.title, notice.text);
      return;
    }
    if (!this.saved || this.status === 'rejected' || this.socket || this.trying) return;
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    void this.tryHosts();
  }

  private send(message: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}

/** Сообщения Ложи о копии героя на телефоне. */
export type SyncMessage = Extract<ServerMessage, { t: 'actor-source' | 'actor-diff' | 'sync-state' | 'want-full' | 'command' }>;

/** Что Ложа сделала с присланным своим персонажем. */
export interface CharacterAnswer {
  ownId: string;
  status: CharacterStatus;
  actorId: string | null;
  message: string;
}

function open(url: string, timeoutMs: number): Promise<WebSocket | null> {
  return new Promise((resolve) => {
    let settled = false;
    let socket: WebSocket;
    const finish = (result: WebSocket | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!result) socket?.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      socket = new WebSocket(url);
    } catch {
      return finish(null);
    }
    socket.onopen = () => finish(socket);
    socket.onerror = () => finish(null);
  });
}

/** Все адреса сети /24 (или меньше), в которой телефон. */
function subnetHosts(ip: string, prefix: number): string[] {
  const parts = ip.split('.').map(Number);
  const value = ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
  const size = 2 ** (32 - prefix);
  const base = (value & ~(size - 1)) >>> 0;
  const hosts: string[] = [];
  for (let i = 1; i < size - 1; i++) {
    const n = (base + i) >>> 0;
    hosts.push([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'));
  }
  return hosts;
}

function loadSaved(): SavedLodge | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as SavedLodge) : null;
    return parsed && Array.isArray(parsed.hosts) && typeof parsed.port === 'number' ? parsed : null;
  } catch {
    return null;
  }
}

function saveSaved(saved: SavedLodge): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

function loadPending(): PendingReport | null {
  try {
    const raw = localStorage.getItem(PENDING_REPORT_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<PendingReport>) : null;
    return parsed && typeof parsed.id === 'string' && parsed.report ? (parsed as PendingReport) : null;
  } catch {
    return null;
  }
}

export const connection = new Connection();
