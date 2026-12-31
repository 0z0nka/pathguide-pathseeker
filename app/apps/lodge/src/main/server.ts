import { randomInt } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { hostname } from 'node:os';
import { WebSocketServer, type WebSocket } from 'ws';
import { APP_VERSION } from '@lodge/core';
import {
  DEFAULT_PORT,
  MAX_CHARACTER_BYTES,
  MAX_REPORT_BYTES,
  PROTOCOL_VERSION,
  parseMessage,
  sanitizeReport,
  type ClientMessage,
  type DiagnosticLog,
  type LibraryVersion,
  type PhoneReport,
  type RejectReason,
  type ServerMessage,
} from '@lodge/sync';
import type { DeviceRecord, DeviceRegistry } from './devices';

const PORT_ATTEMPTS = 20;
const HELLO_TIMEOUT_MS = 5000;
const HEARTBEAT_MS = 10_000;
/** Один телефон шлёт отчёт не чаще, чем раз в столько мс. */
const REPORT_PAUSE_MS = 2000;
/** Ограничения потока кадров «Камера карты»: размер data URL и минимальная пауза между кадрами. */
const MAX_CAMERA_FRAME_BYTES = 3_000_000;
const CAMERA_FRAME_PAUSE_MS = 120;
/** Просьб показать карточку — не больше стольких в секунду с одного телефона. */
const CARDS_PER_SECOND = 10;
/** Столько неверных кодов сессии подряд с одного адреса — и адрес ждёт: код из 4 цифр нельзя перебрать. */
export const BAD_CODES_LIMIT = 5;
export const BAD_CODES_PAUSE_MS = 60_000;

/** Телефон на связи прямо сейчас. */
export interface OnlineDevice {
  device: DeviceRecord;
  address: string;
  since: number;
  /** Что телефон уже знает: лист какой версии, подписи, данные правил. */
  hello: Extract<ClientMessage, { t: 'hello' }>;
}

export type PhoneActionMessage = Extract<
  ClientMessage,
  | {
      t:
        | 'roll-preview'
        | 'roll'
        | 'basic-actions-list'
        | 'basic-action-preview'
        | 'basic-action'
        | 'use-action'
        | 'card-effect'
        | 'spell-save'
        | 'activate-item-save'
        | 'spell-flat-checks'
        | 'hero-reroll'
        | 'special-roll'
        | 'summon-search'
        | 'summon-create'
        | 'journal-reroll'
        | 'gm-roll-reply'
        | 'choice-reply'
        | 'reaction-used'
        | 'roll-prefs'
        | 'counteract-targets'
        | 'counteract-preview'
        | 'counteract'
        | 'cast-spell-direct';
    }
>;

export interface LodgeServerHooks {
  /** Изменился список телефонов на связи. */
  onChange(): void;
  /** Телефон подключился (или переподключился): пора прислать ему всё, что он показывает. */
  onOnline(online: OnlineDevice): void;
  /** Телефон отключился. */
  onOffline?(device: DeviceRecord): void;
  /** Телефон получил отказ из-за несовпадения версии протокола. */
  onProtocolMismatch?(info: { address: string; clientProtocol: number; clientVersion: string }): void;
  /** Телефон прислал отчёт. Верни true, если отчёт сохранён. */
  onReport(device: DeviceRecord, report: PhoneReport): boolean;
  /** Телефон просит карточку предмета из листа или записи библиотеки. */
  onCard(device: DeviceRecord, request: { actorId?: string; itemId?: string; uuid?: string; rank?: number }): Promise<Extract<ServerMessage, { t: 'card' }>['card']>;
  /** Изменения не легли на лист телефона: прислать лист целиком. */
  onResync(device: DeviceRecord): void;
  /** Телефон просит своего персонажа целиком, чтобы сохранить себе; null — телефон ни к кому не привязан. */
  onExport?(device: DeviceRecord): Record<string, unknown> | null;
  /** Телефон прислал своего персонажа (часть 6.3): ответ — что с ним сделано. */
  onCharacter?(device: DeviceRecord, message: Extract<ClientMessage, { t: 'character' }>): Promise<Omit<Extract<ServerMessage, { t: 'character' }>, 't' | 'req'>>;
  /**
   * Синхронизация персонажа: sync, link, actor-diff, full, command.
   * Ответ (если есть) уходит этому телефону.
   */
  onSync?(device: DeviceRecord, message: Extract<ClientMessage, { t: 'sync' | 'link' | 'actor-diff' | 'full' | 'command' }>): Promise<ServerMessage | null>;
  /** Добыча и торговец: забрать, купить, продать. */
  onStash?(device: DeviceRecord, message: Extract<ClientMessage, { t: 'stash' }>): Promise<ServerMessage>;
  /** Броски, действия, эффекты, спасброски и ответы на запросы Ведущего. */
  onPhoneAction?(device: DeviceRecord, message: PhoneActionMessage): Promise<ServerMessage | null>;
  /** Режим «Камера карты» на телефоне . */
  onCameraStatus?(device: DeviceRecord, message: Extract<ClientMessage, { t: 'camera-status' }>): void;
  onCameraFrame?(device: DeviceRecord, message: Extract<ClientMessage, { t: 'camera-frame' }>): void;
  /** Файл для телефона по адресу /asset/<набор>/<путь>; null — нет такого. */
  assetFile(set: string, path: string): string | null;
  /** Данные правил для телефона: файл и версия; null — не собраны. */
  libraryFile(): { file: string; version: LibraryVersion } | null;
}

/**
 * Сервер Ложи для телефонов в локальной сети.
 * Один порт на всё: WebSocket — постоянная связь; обычные запросы — иконки, портреты, данные правил
 * и страница «Ложа на связи», по которой с телефона в браузере видно, что сеть настроена правильно.
 */
export class LodgeServer {
  port = 0;
  code = makeCode();
  error: string | null = null;

  private http: Server | null = null;
  private wss: WebSocketServer | null = null;
  private readonly online = new Map<WebSocket, OnlineDevice>();
  private readonly alive = new WeakMap<WebSocket, boolean>();
  private readonly lastReportAt = new WeakMap<WebSocket, number>();
  private readonly lastCameraFrameAt = new WeakMap<WebSocket, number>();
  private readonly cardBudget = new WeakMap<WebSocket, { second: number; count: number }>();
  private heartbeat: NodeJS.Timeout | null = null;
  /** Неверные коды сессии по адресам: сколько подряд и до какого времени адрес ждёт. */
  private readonly badCodes = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly hooks: LodgeServerHooks,
    private readonly registry: DeviceRegistry,
    private readonly log: DiagnosticLog,
  ) {}

  async start(): Promise<void> {
    for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt++) {
      const port = DEFAULT_PORT + attempt;
      try {
        const { http, wss } = await listen(port, (request, response) => this.serveHttp(request, response));
        this.http = http;
        this.wss = wss;
        this.port = port;
        this.error = null;
        wss.on('connection', (socket, request) => this.accept(socket, request.socket.remoteAddress ?? '?'));
        this.heartbeat = setInterval(() => this.checkAlive(), HEARTBEAT_MS);
        this.log.add('info', `Сервер запущен, порт ${port}`);
        return;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== 'EADDRINUSE') {
          this.error = `Сервер не запустился: ${(err as Error).message}`;
          this.log.add('error', this.error);
          return;
        }
        this.log.add('warn', `Порт ${port} занят, пробую следующий`);
      }
    }
    this.error = `Сервер не запустился: порты ${DEFAULT_PORT}–${DEFAULT_PORT + PORT_ATTEMPTS - 1} заняты.`;
    this.log.add('error', this.error);
  }

  stop(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const socket of this.online.keys()) socket.terminate();
    this.wss?.close();
    this.http?.close();
  }

  /** Телефоны на связи. */
  get onlineList(): OnlineDevice[] {
    return [...this.online.values()];
  }

  isOnline(deviceId: string): boolean {
    return [...this.online.values()].some((item) => item.device.id === deviceId);
  }

  /** Новый код сессии. Уже подключённые и запомненные телефоны остаются на связи. */
  renewCode(): void {
    this.code = makeCode();
    this.log.add('info', 'Выдан новый код сессии');
    this.hooks.onChange();
  }

  send(deviceId: string, message: ServerMessage): void {
    const text = JSON.stringify(message);
    for (const [socket, item] of this.online) if (item.device.id === deviceId && socket.readyState === socket.OPEN) socket.send(text);
  }

  /** Обрывает связь с телефоном (его ключ при этом стирает тот, кто вызвал). */
  disconnect(deviceId: string, reason: RejectReason = 'unknown-device'): void {
    for (const [socket, item] of this.online) {
      if (item.device.id !== deviceId) continue;
      sendTo(socket, { t: 'rejected', reason });
      socket.close();
    }
  }

  private accept(socket: WebSocket, rawAddress: string): void {
    const address = rawAddress.replace(/^::ffff:/, '');
    this.alive.set(socket, true);
    const helloTimer = setTimeout(() => {
      if (!this.online.has(socket)) {
        this.log.add('warn', `${address}: подключился и молчит — отключаю`);
        socket.close();
      }
    }, HELLO_TIMEOUT_MS);

    socket.on('pong', () => this.alive.set(socket, true));

    socket.on('message', (data) => {
      const message = parseMessage<ClientMessage>(data.toString());
      if (!message) return this.reject(socket, 'bad-message', address);

      if (message.t === 'hello') {
        clearTimeout(helloTimer);
        return this.hello(socket, message, address);
      }

      const online = this.online.get(socket);
      if (!online) return this.reject(socket, 'bad-message', address);
      switch (message.t) {
        case 'ping':
          sendTo(socket, { t: 'pong', at: Date.now(), echo: message.at });
          break;
        case 'report':
          this.acceptReport(socket, online.device, message.id, message.report);
          break;
        case 'card':
          this.card(socket, online.device, message);
          break;
        case 'resync':
          this.hooks.onResync(online.device);
          break;
        case 'character': {
          // Свой персонаж игрока: не чаще раза в три секунды; проверка — как у «Из файла…».
          const now = Date.now();
          const req = Number(message.req) || 0;
          const ownId = typeof message.ownId === 'string' ? message.ownId.slice(0, 40) : '';
          if (now - (this.lastCharacterAt.get(socket) ?? 0) < 3000) {
            sendTo(socket, { t: 'character', req, ownId, status: 'rejected', actorId: null, message: 'Слишком часто: подожди несколько секунд и пришли снова.' });
            break;
          }
          this.lastCharacterAt.set(socket, now);
          if (!this.hooks.onCharacter || !ownId) {
            sendTo(socket, { t: 'character', req, ownId, status: 'rejected', actorId: null, message: 'Ложа не принимает персонажей с телефона.' });
            break;
          }
          void this.hooks
            .onCharacter(online.device, { ...message, ownId })
            .catch((error: Error) => ({ ownId, status: 'rejected' as const, actorId: null, message: `Ложа не приняла персонажа: ${error.message}` }))
            .then((answer) => sendTo(socket, { t: 'character', req, ...answer }));
          break;
        }
        case 'sync':
        case 'link':
        case 'actor-diff':
        case 'full':
        case 'command': {
          const hook = this.hooks.onSync;
          if (!hook) break;
          void hook(online.device, message)
            .catch((error: Error) => {
              this.log.add('warn', `«${online.device.name}»: ${message.t} не выполнено — ${error.message}`);
              return message.t === 'command' ? ({ t: 'command', req: Number(message.req) || 0, ok: false, error: error.message } as ServerMessage) : null;
            })
            .then((answer) => answer && sendTo(socket, answer));
          break;
        }
        case 'stash': {
          const hook = this.hooks.onStash;
          const req = Number(message.req) || 0;
          if (!hook) break;
          void hook(online.device, message)
            .catch((error: Error) => ({ t: 'stash-result', req, ok: false, error: error.message }) as ServerMessage)
            .then((answer) => sendTo(socket, answer));
          break;
        }
        case 'export': {
          // Не чаще раза в две секунды: персонаж — сотни килобайт.
          const now = Date.now();
          if (now - (this.lastExportAt.get(socket) ?? 0) < 2000) break;
          this.lastExportAt.set(socket, now);
          let actor: Record<string, unknown> | null = null;
          try {
            actor = this.hooks.onExport?.(online.device) ?? null;
          } catch {
            actor = null;
          }
          sendTo(socket, { t: 'export', req: Number(message.req) || 0, actor });
          break;
        }
        case 'roll-preview':
        case 'roll':
        case 'basic-actions-list':
        case 'basic-action-preview':
        case 'basic-action':
        case 'use-action':
        case 'card-effect':
        case 'spell-save':
        case 'activate-item-save':
        case 'spell-flat-checks':
        case 'hero-reroll':
        case 'special-roll':
        case 'summon-search':
        case 'summon-create':
        case 'journal-reroll':
        case 'gm-roll-reply':
        case 'choice-reply':
        case 'reaction-used':
        case 'roll-prefs':
        case 'counteract-targets':
        case 'counteract-preview':
        case 'counteract':
        case 'cast-spell-direct': {
          const hook = this.hooks.onPhoneAction;
          if (!hook) break;
          void hook(online.device, message)
            .catch((error: Error): ServerMessage | null => {
              this.log.add('warn', `«${online.device.name}»: ${message.t} не выполнено — ${error.message}`);
              if (message.t === 'gm-roll-reply' || message.t === 'choice-reply' || message.t === 'reaction-used' || message.t === 'roll-prefs') return null;
              if (message.t === 'roll-preview' || message.t === 'basic-action-preview') {
                return { t: 'roll-preview-result', id: message.id, ok: false, error: error.message };
              }
              if (message.t === 'basic-actions-list') {
                return { t: 'basic-actions', id: message.id, ok: false, error: error.message };
              }
              if (message.t === 'summon-search') {
                return { t: 'summon-options', id: message.id, ok: false, error: error.message };
              }
              if (message.t === 'spell-flat-checks') {
                return { t: 'spell-flat-checks-result', id: message.id, flatChecks: [] };
              }
              if (message.t === 'counteract-targets') {
                return { t: 'counteract-targets-result', id: message.id, ok: false, error: error.message };
              }
              if (message.t === 'counteract-preview') {
                return { t: 'counteract-preview-result', id: message.id, ok: false, error: error.message };
              }
              if (message.t === 'counteract') {
                return { t: 'counteract-result', id: message.id, ok: false, error: error.message };
              }
              return { t: 'roll-result', id: message.id, ok: false, error: error.message };
            })
            .then((answer) => answer && sendTo(socket, answer));
          break;
        }
        case 'camera-status': {
          const rawMode = (message as { mode?: string }).mode;
          const safeMode: 'capture' | 'paused' | undefined =
            rawMode === 'paused' ? 'paused' : rawMode === 'capture' || rawMode === 'preview' ? 'capture' : undefined;
          this.hooks.onCameraStatus?.(online.device, {
            t: 'camera-status',
            active: message.active === true,
            ...(safeMode ? { mode: safeMode } : {}),
            ...(typeof message.width === 'number' && Number.isFinite(message.width) ? { width: Math.round(message.width) } : {}),
            ...(typeof message.height === 'number' && Number.isFinite(message.height) ? { height: Math.round(message.height) } : {}),
            ...(typeof message.error === 'string' ? { error: message.error.slice(0, 300) } : {}),
          });
          break;
        }
        case 'camera-frame': {
          const now = Date.now();
          if (now - (this.lastCameraFrameAt.get(socket) ?? 0) < CAMERA_FRAME_PAUSE_MS) break;
          if (typeof message.dataUrl !== 'string' || !message.dataUrl.startsWith('data:image/jpeg;base64,')) break;
          if (message.dataUrl.length > MAX_CAMERA_FRAME_BYTES) break;
          this.lastCameraFrameAt.set(socket, now);
          this.hooks.onCameraFrame?.(online.device, {
            t: 'camera-frame',
            seq: Number(message.seq) || 0,
            at: Number(message.at) || now,
            width: Math.max(1, Math.min(4096, Number(message.width) || 0)),
            height: Math.max(1, Math.min(4096, Number(message.height) || 0)),
            dataUrl: message.dataUrl,
          });
          break;
        }
      }
    });

    socket.on('close', () => {
      clearTimeout(helloTimer);
      const online = this.online.get(socket);
      if (online && this.online.delete(socket)) {
        this.registry.touch(online.device.id, { lastSeenAt: Date.now() });
        this.log.add('info', `Отключился «${online.device.name}» (${address})`);
        this.hooks.onOffline?.(online.device);
        this.hooks.onChange();
      }
    });
    socket.on('error', (err) => {
      this.log.add('warn', `${address}: ошибка соединения — ${err.message}`);
      socket.terminate();
    });
  }

  private hello(socket: WebSocket, message: Extract<ClientMessage, { t: 'hello' }>, address: string): void {
    if (message.protocol !== PROTOCOL_VERSION) {
      this.hooks.onProtocolMismatch?.({
        address,
        clientProtocol: Number(message.protocol) || 0,
        clientVersion: cleanName(message.appVersion, '?'),
      });
      return this.reject(socket, 'protocol-mismatch', address);
    }
    const name = cleanName(message.deviceName);
    const appVersion = cleanName(message.appVersion, '?');
    let device = message.deviceId || message.key ? this.registry.verify(message.deviceId, message.key) : null;
    if (!device) {
      // Ключа нет или он чужой: пускаем только по коду сессии с экрана Ведущего.
      if (message.key && !message.code) return this.reject(socket, 'unknown-device', address);
      const guard = this.badCodes.get(address);
      // Адрес перебирал коды: пока пауза не прошла, код даже не сравниваем. Запомненные телефоны
      // (с ключом) это не задевает — они сюда не доходят.
      if (guard && guard.until > Date.now()) return this.reject(socket, 'bad-code', address);
      if (typeof message.code !== 'string' || message.code !== this.code) {
        const count = (guard?.count ?? 0) + 1;
        const locked = count >= BAD_CODES_LIMIT;
        this.badCodes.set(address, { count: locked ? 0 : count, until: locked ? Date.now() + BAD_CODES_PAUSE_MS : 0 });
        if (locked) this.log.add('warn', `${address}: ${BAD_CODES_LIMIT} неверных кодов подряд — минуту коды с этого адреса не принимаются`);
        return this.reject(socket, 'bad-code', address);
      }
      this.badCodes.delete(address);
      device = this.registry.pair(name, address, appVersion);
      this.log.add('info', `Новый телефон «${name}» (${address}) запомнен`);
    }
    // Тот же телефон с другого соединения (переподключился раньше, чем старое закрылось) — старое закрываем.
    for (const [other, item] of this.online) {
      if (item.device.id === device.id && other !== socket) {
        this.online.delete(other);
        other.terminate();
      }
    }
    this.registry.touch(device.id, { name, lastAddress: address, appVersion, lastSeenAt: Date.now() });
    const online: OnlineDevice = { device, address, since: Date.now(), hello: message };
    this.online.set(socket, online);
    this.log.add('info', `На связи «${device.name}» (${address}), приложение ${appVersion}`);
    sendTo(socket, {
      t: 'welcome',
      protocol: PROTOCOL_VERSION,
      lodgeName: hostname(),
      lodgeId: this.registry.lodgeId,
      deviceId: device.id,
      key: device.key,
      appVersion: APP_VERSION,
      at: Date.now(),
    });
    this.hooks.onOnline(online);
    this.hooks.onChange();
  }

  private readonly lastExportAt = new WeakMap<WebSocket, number>();
  private readonly lastCharacterAt = new WeakMap<WebSocket, number>();

  private card(socket: WebSocket, device: DeviceRecord, message: Extract<ClientMessage, { t: 'card' }>): void {
    const second = Math.floor(Date.now() / 1000);
    const budget = this.cardBudget.get(socket);
    if (budget && budget.second === second && budget.count >= CARDS_PER_SECOND) return;
    this.cardBudget.set(socket, budget && budget.second === second ? { second, count: budget.count + 1 } : { second, count: 1 });
    const req = Number(message.req);
    const actorId = typeof message.actorId === 'string' ? message.actorId.slice(0, 40) : undefined;
    const itemId = typeof message.itemId === 'string' ? message.itemId.slice(0, 40) : undefined;
    const uuid = typeof message.uuid === 'string' ? message.uuid.slice(0, 300) : undefined;
    const rank = typeof message.rank === 'number' && Number.isFinite(message.rank) ? Math.max(0, Math.min(10, Math.trunc(message.rank))) : undefined;
    void this.hooks
      .onCard(device, { actorId, itemId, uuid, rank })
      .catch(() => null)
      .then((card) => sendTo(socket, { t: 'card', req, card }));
  }

  private acceptReport(socket: WebSocket, device: DeviceRecord, id: unknown, raw: unknown): void {
    const now = Date.now();
    if (now - (this.lastReportAt.get(socket) ?? 0) < REPORT_PAUSE_MS) return;
    this.lastReportAt.set(socket, now);

    const report = sanitizeReport(raw);
    if (!report || typeof id !== 'string') {
      this.log.add('warn', `«${device.name}»: отчёт не разобран`);
      return;
    }
    if (this.hooks.onReport(device, report)) sendTo(socket, { t: 'report-saved', id: id.slice(0, 40) });
  }

  private reject(socket: WebSocket, reason: RejectReason, address: string): void {
    const why: Record<RejectReason, string> = {
      'bad-code': 'неверный код сессии',
      'protocol-mismatch': 'другая версия приложения',
      'bad-message': 'непонятное сообщение',
      'unknown-device': 'телефон не запомнен (отключён Ведущим или подключался к другой Ложе)',
    };
    this.log.add('warn', `${address}: отказ — ${why[reason]}`);
    sendTo(socket, {
      t: 'rejected',
      reason,
      ...(reason === 'protocol-mismatch' ? { serverProtocol: PROTOCOL_VERSION, serverVersion: APP_VERSION } : {}),
    });
    socket.close();
  }

  /** Телефон, который не ответил на прошлую проверку, считаем отключённым. */
  private checkAlive(): void {
    for (const [socket, item] of this.online) {
      if (this.alive.get(socket) === false) {
        this.log.add('warn', `«${item.device.name}» не отвечает — отключаю`);
        socket.terminate();
        continue;
      }
      this.alive.set(socket, false);
      socket.ping();
    }
  }

  // --- Обычные запросы: страница проверки, иконки, данные правил ---

  private serveHttp(request: IncomingMessage, response: ServerResponse): void {
    try {
      const url = new URL(request.url ?? '/', 'http://lodge');
      if (request.method !== 'GET' && request.method !== 'HEAD') return finish(response, 405);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts.length === 0) {
        // Проверка сети: открыл этот адрес в браузере телефона — увидел ответ, значит, телефон дотягивается до ноутбука.
        response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end(
          `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><body style="background:#0d1310;color:#ece6d6;font:18px sans-serif;padding:24px"><h2 style="color:#e0bd6a">Ложа на связи</h2><p>Телефон видит ноутбук «${escapeHtml(hostname())}». Сеть настроена правильно — открой Путеискатель и подключись.</p></body>`,
        );
        return;
      }
      if (parts[0] === 'asset' && parts.length >= 3) {
        const set = parts[1]!;
        // Картинки кампании (портреты) — только запомненным телефонам; иконки правил — всем.
        if (set === 'campaign' && !this.registry.verify(url.searchParams.get('d'), url.searchParams.get('k'))) return finish(response, 403);
        const file = this.hooks.assetFile(set, '/' + parts.slice(2).join('/'));
        if (!file) return finish(response, 404);
        return sendFile(request, response, file, set === 'campaign' ? 'no-cache' : 'max-age=604800');
      }
      if (parts[0] === 'library' && parts.length === 2) {
        const library = this.hooks.libraryFile();
        if (!library || parts[1] !== 'librarySQLite.db') return finish(response, 404);
        this.log.add('info', `Телефон ${request.socket.remoteAddress?.replace(/^::ffff:/, '') ?? '?'} скачивает данные правил`);
        return sendFile(request, response, library.file, 'no-store');
      }
      finish(response, 404);
    } catch {
      finish(response, 400);
    }
  }
}

const MIME: Record<string, string> = {
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.otf': 'font/otf',
  '.ttf': 'font/ttf',
  '.db': 'application/octet-stream',
};

function sendFile(request: IncomingMessage, response: ServerResponse, file: string, cache: string): void {
  const size = statSync(file).size;
  response.writeHead(200, {
    'Content-Type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
    'Content-Length': size,
    'Cache-Control': cache,
    'Access-Control-Allow-Origin': '*',
  });
  if (request.method === 'HEAD') return void response.end();
  createReadStream(file).pipe(response);
}

function finish(response: ServerResponse, status: number): void {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(String(status));
}

function listen(port: number, handler: (request: IncomingMessage, response: ServerResponse) => void): Promise<{ http: Server; wss: WebSocketServer }> {
  return new Promise((resolvePromise, reject) => {
    const http = createServer(handler);
    // Самое большое, что шлёт телефон, — свой персонаж (часть 6.3); запас — на обёртку сообщения.
    const wss = new WebSocketServer({ server: http, maxPayload: Math.max(MAX_REPORT_BYTES, MAX_CHARACTER_BYTES) + 4096 });
    http.once('error', reject);
    // Занятый порт сервер сообщает и через WebSocketServer: без слушателя это был бы «сбой в программе».
    wss.on('error', () => undefined);
    http.listen(port, '0.0.0.0', () => {
      http.off('error', reject);
      resolvePromise({ http, wss });
    });
  });
}

function sendTo(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function makeCode(): string {
  return String(randomInt(0, 10_000)).padStart(4, '0');
}

function cleanName(name: unknown, fallback = 'Телефон'): string {
  const text = typeof name === 'string' ? name.trim().slice(0, 40) : '';
  return text || fallback;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}
