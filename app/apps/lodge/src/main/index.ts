import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, shell } from 'electron';
import QRCode from 'qrcode';
import { APP_VERSION } from '@lodge/core';
import type { MarkerSheetConfig, TokenDef } from '@lodge/core/vision';
import { DiagnosticLog, encodePairing, PROTOCOL_VERSION } from '@lodge/sync';
import type { BuildCommand, BuildOptionsRequest } from '@lodge/core';
import type { AppliedDamage, ApplyDamageRequest, BasicActionRequest, CameraControlRequest, CameraDeviceView, CameraFrameEvent, CameraLiveAction, CameraLiveSnapshot, CampaignCameraConfig, CampaignSettings, EncounterCommand, EngineCommand, LibraryQuery, LodgeState, MapAuraPrompt, MapTrailSyncPayload, PhoneCharacterDecision, ReceivedReport, RollInput, RollRequest, SaveReportResult, SaveRequest, SceneCommand, StashEdit, SubsystemEdit, SubsystemRollRequest } from '../shared/types';
import { CampaignStore } from './campaigns';
import { CustomTreasureStore } from './custom-treasures';
import { DeviceRegistry } from './devices';
import { EngineService } from './engine-service';
import { assetFile, Library, serveAsset } from './library';
import { localAddresses } from './network';
import { NetworkCheck } from './network-check';
import { PhoneHub } from './phone-hub';
import { PhoneLibrary } from './phone-library';
import { reportsDir, saveLodgeReport, savePhoneReport } from './reports';
import { LodgeServer } from './server';
import { StashService } from './stashes';
import { SubsystemsService } from './subsystems';
import { UpdateChecker } from './updates';

const here = import.meta.dirname;
// Служебные данные (кэш, настройки обновлений, отчёты) хранятся в %AppData%\PathguidesLodge (для тестов можно подменить).
if (process.env['LODGE_USER_DATA_DIR']) {
  app.setPath('userData', process.env['LODGE_USER_DATA_DIR']);
} else if (app.isPackaged === true) {
  app.setPath('userData', join(app.getPath('appData'), 'PathguidesLodge'));
}
if (process.platform === 'win32') app.setAppUserModelId('ru.loza.lodge');
const appIconPath = (): string | undefined =>
  [
    ...(app.isPackaged === true ? [join(process.resourcesPath, 'icon.ico'), join(process.resourcesPath, 'icon.png')] : []),
    join(here, '../../resources/icon.ico'),
    join(here, '../../resources/icon.png'),
  ].find(existsSync);
let window: BrowserWindow | null = null;
/** Окна стат-блоков существ, NPC и ловушек: по одному на актёра. */
const statblocks = new Map<string, BrowserWindow>();
/** Отдельное окно краткого статблока группы. */
let partyWindow: BrowserWindow | null = null;
/** Отдельное окно карты . */
let mapWindow: BrowserWindow | null = null;
let latestCameraLive: CameraLiveSnapshot | null = null;
/** Цель и доп. цели, выбранные в главном окне: их берут броски и эффекты из окна стат-блока. */
let currentTarget: string | null = null;
let currentExtraTargets: string[] = [];
let startupMs: number | null = null;

// Иконки и шрифты окно берёт по своему адресу lodge-asset://, а не с диска напрямую.
protocol.registerSchemesAsPrivileged([{ scheme: 'lodge-asset', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }]);

const library = new Library();

/** Журнал этого запуска: попадает в отчёт. */
const log = new DiagnosticLog(500);
const updates = new UpdateChecker({
  prefsFile: join(app.getPath('userData'), 'app-prefs.json'),
  log,
  onChange: (state) => {
    if (window && !window.isDestroyed()) window.webContents.send('updates:changed', state);
  },
});

// Кампании лежат в «Документах» Windows, отдельно от программы; для проверок папку можно подменить.
const campaigns = new CampaignStore(process.env['LODGE_CAMPAIGNS_DIR'] ?? join(app.getPath('documents'), 'Lozha_Putevoditelya'));
const customTreasures = new CustomTreasureStore(join(campaigns.rootDir, 'custom-treasures.json'));
library.setCustomTreasures(customTreasures);
const engine = new EngineService(library, campaigns, log, () => window, customTreasures);
engine.others = () => [...statblocks.values(), ...(partyWindow ? [partyWindow] : []), ...(mapWindow ? [mapWindow] : [])].filter((item) => !item.isDestroyed());

const customMarkersFile = (): string => join(campaigns.rootDir, 'custom-markers.json');
function readCustomMarkers(): TokenDef[] {
  try {
    const file = customMarkersFile();
    if (!existsSync(file)) return [];
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as TokenDef[]) : [];
  } catch {
    return [];
  }
}
function writeCustomMarkers(tokens: TokenDef[]): void {
  mkdirSync(campaigns.rootDir, { recursive: true });
  writeFileSync(customMarkersFile(), JSON.stringify(tokens, null, 2), 'utf8');
  for (const target of [window, mapWindow]) {
    if (target && !target.isDestroyed()) target.webContents.send('custom-markers:changed', tokens);
  }
}

const receivedReports: ReceivedReport[] = [];
/** Телефоны, сейчас включившие режим «Камера карты» . */
const cameraDevices = new Map<string, CameraDeviceView>();
const pushCameraDevices = (): void => {
  const list = [...cameraDevices.values()];
  for (const target of [window, mapWindow]) {
    if (target && !target.isDestroyed()) target.webContents.send('camera:devices', list);
  }
};

// Телефоны игроков : запомненные телефоны, данные правил для них, что каждому показать.
const registry = new DeviceRegistry(join(campaigns.rootDir, 'devices.json'));
const phoneLibrary = new PhoneLibrary();
const network = new NetworkCheck();
const phones = new PhoneHub(engine, () => server, registry, library, phoneLibrary, log);
engine.observer = phones;
phones.onDevicesChanged = () => void pushState();
phones.onActorPrefsChanged = (actorId) => {
  if (window && !window.isDestroyed()) window.webContents.send('actor:changed', actorId);
};
// Добыча и торговцы: окно Ведущего и телефоны узнают об изменениях сразу.
const stashes = new StashService(engine, campaigns, log);
phones.stashes = stashes;
stashes.onChanged = () => {
  phones.pushStashes();
  if (window && !window.isDestroyed()) window.webContents.send('stash:changed', stashes.views());
};
const subsystems = new SubsystemsService(engine, campaigns, log);
phones.subsystems = subsystems;
subsystems.onChanged = () => {
  phones.pushSubsystems();
  if (window && !window.isDestroyed()) window.webContents.send('subsystem:changed', subsystems.views());
};

const server: LodgeServer = new LodgeServer(
  {
    onChange: () => void pushState(),
    onOnline: (online) => phones.onOnline(online),
    onOffline: (device) => {
      phones.onOffline(device);
      if (cameraDevices.delete(device.id)) pushCameraDevices();
    },
    onProtocolMismatch: (info) => {
      const notice = {
        ...info,
        serverProtocol: PROTOCOL_VERSION,
        serverVersion: APP_VERSION,
        at: Date.now(),
      };
      if (window && !window.isDestroyed()) window.webContents.send('phone:protocol-mismatch', notice);
    },
    onPhoneAction: (device, message) => phones.onPhoneAction(device, message),
    onCameraStatus: (device, message) => {
      if (!message.active) {
        if (cameraDevices.delete(device.id)) pushCameraDevices();
        return;
      }
      const prev = cameraDevices.get(device.id);
      cameraDevices.set(device.id, {
        deviceId: device.id,
        deviceName: device.name,
        active: true,
        mode: message.mode ?? prev?.mode ?? 'paused',
        width: message.width ?? prev?.width ?? 0,
        height: message.height ?? prev?.height ?? 0,
        error: message.error ?? null,
        lastFrameAt: prev?.lastFrameAt ?? null,
      });
      pushCameraDevices();
    },
    onCameraFrame: (device, message) => {
      const prev = cameraDevices.get(device.id);
      cameraDevices.set(device.id, {
        deviceId: device.id,
        deviceName: device.name,
        active: true,
        mode: prev?.mode ?? 'paused',
        width: message.width || prev?.width || 0,
        height: message.height || prev?.height || 0,
        error: null,
        lastFrameAt: message.at || Date.now(),
      });
      if (!prev) pushCameraDevices();
      const event: CameraFrameEvent = {
        deviceId: device.id,
        deviceName: device.name,
        seq: message.seq,
        at: message.at,
        width: message.width,
        height: message.height,
        dataUrl: message.dataUrl,
      };
      for (const target of [window, mapWindow]) {
        if (target && !target.isDestroyed()) target.webContents.send('camera:frame', event);
      }
    },
    onCard: (device, request) => phones.onCard(device, request),
    onResync: (device) => phones.onResync(device),
    onExport: (device) => phones.onExport(device),
    onCharacter: (device, message) => phones.onCharacter(device, message),
    onSync: (device, message) => phones.onSync(device, message),
    onStash: (device, message) => phones.onStash(device, message),
    assetFile: (set, path) => assetFile(set, path),
    libraryFile: () => phoneLibrary.current(),
    onReport: (device, report) => {
      try {
        const file = savePhoneReport({ name: device.name, address: device.lastAddress }, report);
        receivedReports.unshift({ device: device.name, at: Date.now(), file: basename(file) });
        receivedReports.splice(20);
        log.add('info', `Отчёт от «${device.name}» сохранён: ${basename(file)}`);
        void pushState();
        return true;
      } catch (err) {
        log.add('error', `Отчёт от «${device.name}» не сохранён: ${(err as Error).message}`);
        return false;
      }
    },
  },
  registry,
  log,
);

async function buildState(): Promise<LodgeState> {
  const hosts = localAddresses();
  const pairing = encodePairing({ hosts, port: server.port, code: server.code });
  const qrSvg =
    hosts.length > 0 && server.port > 0
      ? await QRCode.toString(pairing, {
          type: 'svg',
          margin: 2,
          errorCorrectionLevel: 'M',
          color: { dark: '#0d1310', light: '#ece6d6' },
        })
      : '';
  return {
    code: server.code,
    port: server.port,
    hosts,
    qrSvg,
    phones: phones.devices(),
    characters: phones.characters(),
    phoneCharacters: phones.characterNotices(),
    campaignName: engine.campaignInfo()?.name ?? null,
    network: network.last,
    metrics: { startupMs, memoryMb: memoryMb() },
    serverError: server.error,
    reportsDir: reportsDir(),
    receivedReports,
  };
}

async function pushState(): Promise<void> {
  if (!window || window.isDestroyed()) return;
  window.webContents.send('lodge:state', await buildState());
}

/** Память всех процессов Ложи: главного, окна, графики. */
function memoryMb(): number {
  const kb = app.getAppMetrics().reduce((sum, metric) => sum + metric.memory.workingSetSize, 0);
  return Math.round(kb / 1024);
}

function saveReport(): SaveReportResult {
  try {
    const file = saveLodgeReport({
      startupMs,
      memoryMb: memoryMb(),
      port: server.port,
      code: server.code,
      serverError: server.error,
      hosts: localAddresses(),
      devices: phones.devices(),
      network: network.last.hints,
      received: receivedReports,
      events: log.list(),
      engine: engine.report(),
    });
    log.add('info', `Отчёт Ложи сохранён: ${basename(file)}`);
    return { ok: true, file };
  } catch (err) {
    const error = (err as Error).message;
    log.add('error', `Отчёт Ложи не сохранён: ${error}`);
    return { ok: false, error };
  }
}

/** Запрос из окна приводим к ожидаемому виду: окну не доверяем больше, чем нужно. */
function cleanQuery(raw: LibraryQuery): LibraryQuery {
  const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string').slice(0, 30) : []);
  const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);
  return {
    tab: String(raw?.tab ?? 'all'),
    text: typeof raw?.text === 'string' ? raw.text.slice(0, 100) : '',
    levelMin: number(raw?.levelMin),
    levelMax: number(raw?.levelMax),
    rarities: texts(raw?.rarities),
    traits: texts(raw?.traits),
    traditions: texts(raw?.traditions),
    categories: texts(raw?.categories),
    kinds: texts(raw?.kinds),
    sourceId: number(raw?.sourceId),
    remasterOnly: raw?.remasterOnly === true,
    translatedOnly: raw?.translatedOnly === true,
    priceMinCp: number(raw?.priceMinCp),
    priceMaxCp: number(raw?.priceMaxCp),
    sizes: texts(raw?.sizes),
    sort: raw?.sort === 'level' ? 'level' : 'name',
    offset: number(raw?.offset) ?? 0,
    limit: number(raw?.limit) ?? 100,
  };
}

function preloadPath(): string {
  const dir = join(here, '../preload');
  return ['index.cjs', 'index.js', 'index.mjs'].map((name) => join(dir, name)).find(existsSync) ?? join(dir, 'index.cjs');
}

/**
 * Лист существа, NPC или ловушки — в своём окне. Повторный вызов для того же актёра
 * поднимает уже открытое окно. Окно показывает те же экраны Ложи с адресом #statblock=<id>.
 */
function openStatblock(actorId: string, name: string): void {
  const existing = statblocks.get(actorId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }
  const icon = appIconPath();
  const other = new BrowserWindow({
    width: 560,
    height: 860,
    minWidth: 380,
    minHeight: 400,
    show: false,
    backgroundColor: '#0d1310',
    title: name ? `${name} — Ложа Путеводителя` : 'Ложа Путеводителя',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: { preload: preloadPath(), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  statblocks.set(actorId, other);
  other.once('ready-to-show', () => other.show());
  other.on('closed', () => statblocks.delete(actorId));
  other.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  other.webContents.on('will-navigate', (event) => event.preventDefault());
  other.webContents.on('console-message', (details) => {
    const entry = details as unknown as { level?: string | number; message?: string };
    if (entry.level === 'error' || entry.level === 3) log.add('error', `Окно стат-блока: ${entry.message ?? '?'}`);
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void other.loadURL(`${devUrl}#statblock=${encodeURIComponent(actorId)}`);
  else void other.loadFile(join(here, '../renderer/index.html'), { hash: `statblock=${encodeURIComponent(actorId)}` });
}

/** Отдельное окно краткого статблока всей группы: повторный вызов поднимает уже открытое окно. */
function openPartyStatblock(): void {
  if (partyWindow && !partyWindow.isDestroyed()) {
    if (partyWindow.isMinimized()) partyWindow.restore();
    partyWindow.focus();
    return;
  }
  const icon = appIconPath();
  const other = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 560,
    minHeight: 420,
    show: false,
    backgroundColor: '#0d1310',
    title: 'Статблок группы — Ложа Путеводителя',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: { preload: preloadPath(), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  partyWindow = other;
  other.once('ready-to-show', () => other.show());
  other.on('closed', () => {
    if (partyWindow === other) partyWindow = null;
  });
  other.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  other.webContents.on('will-navigate', (event) => event.preventDefault());
  other.webContents.on('console-message', (details) => {
    const entry = details as unknown as { level?: string | number; message?: string };
    if (entry.level === 'error' || entry.level === 3) log.add('error', `Окно статблока группы: ${entry.message ?? '?'}`);
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void other.loadURL(`${devUrl}#party`);
  else void other.loadFile(join(here, '../renderer/index.html'), { hash: 'party' });
}

/** Отдельное окно карты : полностью синхронно с основным окном. */
function openMapWindow(): void {
  if (mapWindow && !mapWindow.isDestroyed()) {
    if (mapWindow.isMinimized()) mapWindow.restore();
    mapWindow.focus();
    return;
  }
  const icon = appIconPath();
  const other = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 720,
    minHeight: 500,
    show: false,
    backgroundColor: '#0d1310',
    title: 'Карта — Ложа Путеводителя',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: { preload: preloadPath(), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  mapWindow = other;
  other.once('ready-to-show', () => other.show());
  other.on('closed', () => {
    if (mapWindow === other) mapWindow = null;
  });
  other.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  other.webContents.on('will-navigate', (event) => event.preventDefault());
  other.webContents.on('console-message', (details) => {
    const entry = details as unknown as { level?: string | number; message?: string };
    if (entry.level === 'error' || entry.level === 3) log.add('error', `Окно карты: ${entry.message ?? '?'}`);
  });
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void other.loadURL(`${devUrl}#map`);
  else void other.loadFile(join(here, '../renderer/index.html'), { hash: 'map' });
}

function createWindow(): void {
  const icon = appIconPath();
  window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 600,
    show: false,
    backgroundColor: '#0d1310',
    title: 'Ложа Путеводителя',
    ...(icon ? { icon } : {}),
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });

  window.once('ready-to-show', () => window?.show());
  // Полноэкранный режим (просьба Ведущего): F11 — включить и выключить. Esc занят отменой на карте.
  window.webContents.on('before-input-event', (event, input) => {
    if (!window || input.type !== 'keyDown' || input.key !== 'F11') return;
    event.preventDefault();
    window.setFullScreen(!window.isFullScreen());
  });
  window.on('enter-full-screen', () => window?.webContents.send('window:full-screen', true));
  window.on('leave-full-screen', () => window?.webContents.send('window:full-screen', false));
  window.on('closed', () => {
    window = null;
    // Без главного окна стат-блоки не нужны.
    for (const other of statblocks.values()) if (!other.isDestroyed()) other.close();
    if (partyWindow && !partyWindow.isDestroyed()) partyWindow.close();
    if (mapWindow && !mapWindow.isDestroyed()) mapWindow.close();
  });

  // Окно показывает только экраны самой Ложи: никаких переходов по ссылкам и новых окон.
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());

  // Ошибки экрана — в журнал, чтобы они попали в отчёт.
  window.webContents.on('console-message', (details) => {
    const entry = details as unknown as { level?: string | number; message?: string };
    if (entry.level === 'error' || entry.level === 3) log.add('error', `Окно: ${entry.message ?? '?'}`);
  });
  window.webContents.on('render-process-gone', (_event, details) => {
    log.add('error', `Окно упало: ${details.reason}`);
  });

  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void window.loadURL(devUrl);
  else void window.loadFile(join(here, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  log.add('info', `Запуск Ложи ${APP_VERSION}`);
  process.on('uncaughtException', (err) => {
    console.error(err);
    log.add('error', `Сбой в программе: ${err.stack ?? err.message}`);
  });
  process.on('unhandledRejection', (reason) => {
    console.error(reason);
    log.add('error', `Сбой в программе: ${reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)}`);
  });

  app.on('second-instance', () => {
    if (!window) return;
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  ipcMain.handle('lodge:get-state', () => buildState());
  ipcMain.handle('camera:devices', () => [...cameraDevices.values()]);
  ipcMain.handle('camera:control', (_event, request: unknown) => {
    const req = (request ?? {}) as Partial<CameraControlRequest>;
    const deviceId = typeof req.deviceId === 'string' ? req.deviceId : '';
    const mode: 'capture' | 'paused' = req.mode === 'capture' ? 'capture' : 'paused';
    if (!deviceId) return;
    server.send(deviceId, {
      t: 'camera-control',
      mode,
      ...(typeof req.intervalMs === 'number' && Number.isFinite(req.intervalMs) ? { intervalMs: req.intervalMs } : {}),
      ...(typeof req.maxSide === 'number' && Number.isFinite(req.maxSide) ? { maxSide: req.maxSide } : {}),
      ...(req.requestShot ? { requestShot: true } : {}),
    });
    const existing = cameraDevices.get(deviceId);
    if (existing) {
      cameraDevices.set(deviceId, { ...existing, mode });
      pushCameraDevices();
    }
  });
  ipcMain.handle('camera:load-file', async () => {
    const parent = window ?? undefined;
    const picked = await (parent
      ? dialog.showOpenDialog(parent, {
          title: 'Выбрать фото карты для проверки меток',
          properties: ['openFile'],
          filters: [{ name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        })
      : dialog.showOpenDialog({
          title: 'Выбрать фото карты для проверки меток',
          properties: ['openFile'],
          filters: [{ name: 'Изображения', extensions: ['jpg', 'jpeg', 'png', 'webp'] }],
        }));
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, canceled: true };
    try {
      const filePath = picked.filePaths[0];
      const ext = extname(filePath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const dataUrl = `data:${mime};base64,${readFileSync(filePath).toString('base64')}`;
      return { ok: true, dataUrl, name: basename(filePath) };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });
  ipcMain.handle('lodge:new-code', () => server.renewCode());
  ipcMain.handle('phone:bind', (_event, deviceId: unknown, actorId: unknown) => {
    const result = phones.bind(String(deviceId ?? ''), typeof actorId === 'string' && actorId ? actorId : null);
    void pushState();
    return result;
  });
  ipcMain.handle('phone:forget', (_event, deviceId: unknown) => {
    const result = phones.forget(String(deviceId ?? ''));
    void pushState();
    return result;
  });
  ipcMain.handle('lodge:network-check', async () => {
    await network.run(server.port, server.error);
    void pushState();
  });
  ipcMain.handle('lodge:save-report', () => saveReport());
  ipcMain.handle('updates:get', () => updates.getState());
  ipcMain.handle('updates:check', () => updates.check('manual'));
  ipcMain.handle('updates:set-auto', (_event, enabled: unknown) => updates.setAutoCheck(enabled === true));
  ipcMain.handle('updates:dismiss', (_event, version: unknown) => updates.dismiss(String(version ?? '')));
  ipcMain.handle('updates:open-download', async () => {
    await shell.openExternal(updates.downloadUrl());
  });
  ipcMain.handle('lodge:open-url', async (_event, url: unknown) => {
    const target = typeof url === 'string' ? url.trim() : '';
    const prefix = 'https://github.com/0z0nka/pathguide-pathseeker';
    if (target === prefix || target.startsWith(`${prefix}/`)) {
      await shell.openExternal(target);
    }
  });
  ipcMain.handle('library:status', () => library.getStatus());
  ipcMain.handle('library:list', (_event, query: LibraryQuery) => library.list(cleanQuery(query)));
  ipcMain.handle('library:labels', () => library.labels());
  ipcMain.handle('library:facets', (_event, tab: unknown) => library.facets(String(tab)));
  ipcMain.handle('library:afflictions', (_event, filter: unknown) => {
    const f = filter && typeof filter === 'object' ? (filter as { text?: unknown; kind?: unknown; limit?: unknown }) : {};
    return library.afflictions({
      ...(typeof f.text === 'string' ? { text: f.text.slice(0, 120) } : {}),
      ...(f.kind === 'disease' || f.kind === 'poison' || f.kind === 'curse' || f.kind === 'all' ? { kind: f.kind } : {}),
      ...(typeof f.limit === 'number' && Number.isFinite(f.limit) ? { limit: f.limit } : {}),
    });
  });
  ipcMain.handle('library:card', (_event, reference: unknown, rank: unknown) => {
    const ref = String(reference).slice(0, 300);
    const rankNum = typeof rank === 'number' && Number.isFinite(rank) ? rank : null;
    const actorItemMatch = /^Actor\.([^.]+)\.Item\.([^.]+)$/.exec(ref);
    if (actorItemMatch) {
      const card = engine.itemCard(actorItemMatch[1]!, actorItemMatch[2]!, rankNum);
      if (card) return card;
    }
    return library.card(ref, rankNum);
  });
  ipcMain.handle('custom:treasures:list', () => customTreasures.list());
  ipcMain.handle('custom:treasures:save', (_event, input: unknown) => {
    try {
      const payload = (input && typeof input === 'object' ? input : {}) as { id?: string | null; name?: string; price?: Record<string, number>; bulk?: string; description?: string };
      const treasure = customTreasures.save({
        id: payload.id ?? null,
        name: String(payload.name ?? ''),
        price: payload.price ?? {},
        bulk: String(payload.bulk ?? '0'),
        description: String(payload.description ?? ''),
      });
      library.invalidateFacets();
      engine.invalidateCustomPack();
      return { ok: true, treasure };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });
  ipcMain.handle('custom:treasures:delete', (_event, id: unknown) => {
    const removed = customTreasures.remove(String(id ?? ''));
    if (removed) {
      library.invalidateFacets();
      engine.invalidateCustomPack();
    }
    return { ok: removed };
  });
  ipcMain.handle('campaign:state', () => engine.state());
  ipcMain.handle('stash:list', () => stashes.views());
  ipcMain.handle('stash:edit', (_event, edit: unknown) => stashes.edit(edit as StashEdit));
  ipcMain.handle('stash:customize-info', (_event, stashId: unknown, itemId: unknown) => stashes.customizeInfo(String(stashId ?? ''), String(itemId ?? '')));
  ipcMain.handle('stash:rune-options', (_event, stashId: unknown, itemId: unknown, search: unknown) =>
    stashes.runeOptions(String(stashId ?? ''), String(itemId ?? ''), typeof search === 'string' ? search : undefined),
  );
  ipcMain.handle('stash:add-images', async (_event, stashId: unknown) => {
    const id = String(stashId ?? '');
    const opts = {
      title: 'Выбрать картинки (PNG, JPEG)',
      properties: ['openFile' as const, 'multiSelections' as const],
      filters: [{ name: 'Картинки (PNG, JPEG)', extensions: ['png', 'jpg', 'jpeg'] }],
    };
    const picked = window ? await dialog.showOpenDialog(window, opts) : await dialog.showOpenDialog(opts);
    if (picked.canceled || !picked.filePaths.length) return { ok: false, canceled: true };
    return stashes.addImageFiles(id, picked.filePaths);
  });
  ipcMain.handle('stash:paste-image', async (_event, stashId: unknown, data: unknown) => {
    const id = String(stashId ?? '');
    if (data && typeof data === 'object' && Array.isArray((data as { bytes?: unknown }).bytes)) {
      const payload = data as { bytes: number[]; mime?: unknown };
      const mime = payload.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png';
      return stashes.addImageBuffer(id, Uint8Array.from(payload.bytes), mime);
    }
    if (typeof clipboard.read === 'function') {
      const items = await clipboard.read();
      for (const item of items) {
        const mime = item.types.includes('image/png') ? 'image/png' : item.types.includes('image/jpeg') ? 'image/jpeg' : null;
        if (!mime) continue;
        const blob = await item.getType(mime);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.byteLength > 0) return stashes.addImageBuffer(id, bytes, mime);
      }
    }
    return { ok: false, error: 'В буфере обмена нет картинки' };
  });
  ipcMain.handle('campaign:create', async (_event, name: unknown, start: unknown) => {
    const res = await engine.createCampaign(String(name ?? ''), typeof start === 'string' ? start : null);
    if (window && !window.isDestroyed()) window.webContents.send('subsystem:changed', subsystems.views());
    return res;
  });
  ipcMain.handle('campaign:open', async (_event, id: unknown) => {
    const res = await engine.openCampaign(String(id ?? ''));
    if (window && !window.isDestroyed()) window.webContents.send('subsystem:changed', subsystems.views());
    return res;
  });
  ipcMain.handle('campaign:close', async () => {
    await engine.closeCampaign();
    if (window && !window.isDestroyed()) window.webContents.send('subsystem:changed', subsystems.views());
  });
  ipcMain.handle('subsystem:list', () => subsystems.views());
  ipcMain.handle('subsystem:edit', (_event, edit: unknown) => subsystems.edit(edit as SubsystemEdit));
  ipcMain.handle('subsystem:roll', (_event, request: unknown) => subsystems.rollCheck(request as SubsystemRollRequest));
  ipcMain.handle('campaign:delete', (_event, id: unknown) => engine.deleteCampaign(String(id ?? '')));
  ipcMain.handle('campaign:rename', (_event, name: unknown) => engine.renameCampaign(String(name ?? '')));
  ipcMain.handle('campaign:setting', (_event, key: unknown, value: unknown) => engine.setSetting(String(key) as keyof CampaignSettings, typeof value === 'string' ? value : value === true));
  ipcMain.handle('campaign:folder', async () => {
    mkdirSync(campaigns.rootDir, { recursive: true });
    await shell.openPath(campaigns.rootDir);
  });
  ipcMain.handle('actor:sheet', (_event, id: unknown) => engine.sheet(String(id)));
  ipcMain.handle('actor:command', (_event, id: unknown, command: unknown) => engine.command(String(id), command as EngineCommand));
  ipcMain.handle('actor:add', (_event, uuid: unknown, count: unknown) => engine.addFromLibrary(String(uuid).slice(0, 200), typeof count === 'number' ? count : 1));
  ipcMain.handle('actor:import', () => engine.importFile());
  ipcMain.handle('actor:export', (_event, id: unknown) => engine.exportFile(String(id)));
  ipcMain.handle('actor:export-pdf', (_event, id: unknown, options: unknown) => {
    const raw = (options && typeof options === 'object' ? options : {}) as { style?: unknown; cardSplit?: unknown; includeReference?: unknown };
    return engine.exportPdf(String(id), {
      style: raw.style === 'novichki' ? 'novichki' : 'smeshariki',
      cardSplit: raw.cardSplit !== false,
      includeReference: raw.includeReference !== false,
    });
  });
  ipcMain.handle('builder:create', (_event, name: unknown) => engine.builderCreate(String(name ?? '').slice(0, 60)));
  ipcMain.handle('builder:view', (_event, id: unknown) => engine.builderView(String(id)));
  ipcMain.handle('builder:options', (_event, id: unknown, request: unknown) => engine.builderOptions(String(id), request as BuildOptionsRequest));
  ipcMain.handle('builder:command', (_event, id: unknown, command: unknown) => engine.builderCommand(String(id), command as BuildCommand));
  ipcMain.handle('actor:portrait', (_event, id: unknown, clear: unknown) => engine.setPortrait(String(id), clear === true));
  ipcMain.handle('actor:remove', (_event, id: unknown) => engine.removeActor(String(id)));
  ipcMain.handle('actor:item', (_event, actorId: unknown, itemId: unknown, rank: unknown) => engine.itemCard(String(actorId), String(itemId), typeof rank === 'number' && Number.isFinite(rank) ? rank : null));
  ipcMain.handle('actor:duplicate', (_event, id: unknown) => engine.duplicateActor(String(id)));
  ipcMain.handle('time:rest', () => engine.restParty());
  ipcMain.handle('campaign:scout', () => engine.togglePartyScout());
  ipcMain.handle('phone:character-decide', (_event, key: unknown, decision: unknown) => phones.decideCharacter(String(key ?? ''), String(decision ?? '') as PhoneCharacterDecision));
  ipcMain.handle('actor:roll', (_event, id: unknown, request: unknown, options: unknown) =>
    engine.roll(
      String(id),
      request as RollRequest,
      options && typeof options === 'object' ? (options as { targetIds?: string[]; entryId?: string; slot?: number | null; spendSlot?: boolean }) : {},
    ),
  );
  ipcMain.handle('actor:preview-roll', (_event, id: unknown, request: unknown, options: unknown) =>
    engine.prepareRollPreview(
      String(id),
      request as RollRequest,
      options && typeof options === 'object'
        ? (options as { targetIds?: string[]; entryId?: string; slot?: number | null; spendSlot?: boolean; hideVariants?: boolean })
        : {},
    ),
  );
  ipcMain.handle('engine:override-phone-roll', (_event, askId: unknown) => engine.overridePhoneRoll(String(askId ?? '')));
  ipcMain.handle('engine:override-all-phone-rolls', () => engine.overrideAllPhoneRolls());
  ipcMain.handle('engine:cancel-waiting-phone-rolls', () => engine.cancelWaitingPhoneRolls());
  ipcMain.handle('engine:confirm-waiting-save-rolls', () => engine.confirmWaitingSaveRolls());
  ipcMain.handle('engine:reroll-waiting-save-target', (_event, actorId: unknown, opts: unknown) =>
    engine.rerollWaitingSaveTarget(String(actorId ?? ''), (opts ?? {}) as { heroPoint?: boolean }),
  );
  ipcMain.handle('engine:resend-phone-roll', (_event, askId: unknown) => engine.resendPhoneRoll(String(askId ?? '')));
  ipcMain.handle('engine:skip-phone-roll', (_event, askId: unknown) => engine.skipPhoneRoll(String(askId ?? '')));
  ipcMain.handle('engine:roll-inline-damage', (_event, actorId: unknown, request: unknown) =>
    engine.rollInlineDamage(typeof actorId === 'string' && actorId ? actorId : null, request as { formula: string; types: string[]; title: string; targetId?: string | null; halve?: boolean }),
  );
  ipcMain.handle('actor:repair-shield', (_event, actorId: unknown, itemId: unknown, dc: unknown) =>
    engine.repairShield(String(actorId), String(itemId), typeof dc === 'number' && Number.isFinite(dc) ? dc : undefined),
  );
  ipcMain.handle('actor:overcharge-wand', (_event, actorId: unknown, itemId: unknown) =>
    engine.overchargeWand(String(actorId), String(itemId)),
  );
  ipcMain.handle('actor:cast-spell-direct', (_event, actorId: unknown, params: unknown) =>
    engine.castSpellDirect(String(actorId), (params ?? {}) as Parameters<typeof engine.castSpellDirect>[1]),
  );
  ipcMain.handle('phone:choice-cancel', (_event, id: unknown) => {
    engine.cancelRemoteChoice(String(id));
  });
  ipcMain.handle('phone:choice-takeover', (_event, id: unknown) => {
    engine.takeoverRemoteChoice(String(id));
  });
  ipcMain.handle('actor:repair-wand', (_event, actorId: unknown, itemId: unknown) =>
    engine.repairWand(String(actorId), String(itemId)),
  );
  ipcMain.handle('actor:drug-activation', (_event, actorId: unknown, itemId: unknown, activationId: unknown, targetId: unknown, opts: unknown) => {
    const voluntaryFail = Boolean(opts && typeof opts === 'object' && (opts as { voluntaryFail?: boolean }).voluntaryFail);
    return engine.drugActivation(
      String(actorId),
      String(itemId),
      typeof activationId === 'string' && activationId ? activationId : null,
      typeof targetId === 'string' && targetId ? targetId : null,
      voluntaryFail ? { voluntaryFail: true, interactive: false } : {},
    );
  });
  ipcMain.handle('actor:affliction-save', (_event, actorId: unknown, afflictionId: unknown) => engine.afflictionSave(String(actorId), String(afflictionId)));
  ipcMain.handle('actor:affliction-damage', (_event, actorId: unknown, afflictionId: unknown, formula: unknown, title: unknown) =>
    engine.afflictionDamage(String(actorId), String(afflictionId), String(formula ?? ''), typeof title === 'string' ? title : null),
  );
  ipcMain.handle('actor:treat-affliction', (_event, actorId: unknown, afflictionId: unknown) => engine.treatAffliction(String(actorId), String(afflictionId)));
  ipcMain.handle('actor:exploit-vulnerability', (_event, actorId: unknown, targetId: unknown, prefer: unknown) =>
    engine.exploitVulnerability(String(actorId), String(targetId), prefer === 'mortal' || prefer === 'antithesis' ? prefer : 'auto'),
  );
  ipcMain.handle('actor:magus-spellstrike', (_event, actorId: unknown, request: unknown) =>
    engine.magusSpellstrike(
      String(actorId),
      request as {
        strikeIndex: number;
        entryId?: string | null;
        spellId: string;
        rank: number;
        slotIndex?: number | null;
        targetId?: string | null;
        map?: 0 | 1 | 2;
        itemCast?: import('@lodge/core').ItemCastContext | null;
      },
    ),
  );
  ipcMain.handle('actor:summon-creature', (_event, actorId: unknown, req: unknown) =>
    engine.summonCreature(String(actorId), req as { spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string }),
  );
  ipcMain.handle('damage:apply', (_event, request: unknown, parentEventId: unknown, combinedParentIds: unknown) =>
    engine.applyDamage(
      request as ApplyDamageRequest,
      typeof parentEventId === 'number' ? parentEventId : null,
      Array.isArray(combinedParentIds) ? combinedParentIds.map(Number).filter(Number.isFinite) : undefined,
    ),
  );
  ipcMain.handle('journal:party-perception', () => engine.rollPartyPerception());
  ipcMain.handle('actor:use', (_event, actorId: unknown, itemId: unknown, targetIds: unknown) =>
    engine.useAction(
      String(actorId),
      String(itemId),
      Array.isArray(targetIds) ? targetIds.map(String).filter(Boolean).slice(0, 20) : undefined,
    ),
  );
  ipcMain.handle('actor:basic-actions', (_event, actorId: unknown) => engine.basicActions(String(actorId)));
  ipcMain.handle('actor:basic-action', (_event, actorId: unknown, request: unknown) => engine.basicAction(String(actorId), request as BasicActionRequest));
  ipcMain.handle('save:roll', (_event, request: unknown) => engine.saveRoll(request as SaveRequest));
  ipcMain.handle('spell:effect', (_event, casterId: unknown, spellId: unknown, insideIds: unknown, rank: unknown, side: unknown) =>
    engine.spellEffect(String(casterId), String(spellId), Array.isArray(insideIds) ? insideIds.map(String).slice(0, 200) : [], typeof rank === 'number' ? rank : null, side === 'enemies' || side === 'all' || side === 'allies' ? side : 'auto'),
  );
  ipcMain.handle('journal:turn-item', (_event, eventId: unknown, index: unknown, mode?: unknown) =>
    engine.turnItem(Number(eventId), Number(index), mode === 'stop' ? 'stop' : 'sustain'),
  );
  ipcMain.handle('counteract:targets', (_event, actorId: unknown) => engine.counteractTargets(String(actorId ?? '')));
  ipcMain.handle('counteract:preview', (_event, casterId: unknown, req: unknown) =>
    engine.counteractPreview(String(casterId ?? ''), req as import('@lodge/core').CounteractRequest),
  );
  ipcMain.handle('counteract:run', (_event, casterId: unknown, req: unknown, opts?: unknown) =>
    engine.counteractRun(
      String(casterId ?? ''),
      req as import('@lodge/core').CounteractRequest,
      opts && typeof opts === 'object' ? (opts as { interactive?: boolean; input?: RollInput | null }) : {},
    ),
  );
  ipcMain.handle('encounter:command', (_event, command: unknown) => engine.encounterCommand(command as EncounterCommand));
  ipcMain.handle('encounter:add-library', (_event, uuid: unknown, count: unknown) => engine.encounterAddFromLibrary(String(uuid).slice(0, 200), Number(count)));
  ipcMain.handle('scene:command', (_event, command: unknown) => engine.sceneCommand(command as SceneCommand));
  ipcMain.handle('scene:background', (_event, sceneId: unknown, clear: unknown) => engine.sceneBackground(String(sceneId), clear === true));
  ipcMain.handle('scene:apply-aligned-background', (_event, sceneId: unknown, payload: unknown) =>
    engine.sceneApplyAlignedBackground(
      String(sceneId),
      payload as { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number },
    ),
  );
  ipcMain.handle('damage:death-ability', (_event, actorId: unknown, abilityId: unknown, targetIds: unknown) =>
    engine.triggerDeathAbility(
      String(actorId),
      String(abilityId),
      Array.isArray(targetIds) ? targetIds.map(String) : undefined,
    ),
  );
  ipcMain.handle('actor:strike-followup', (_event, actorId: unknown, spec: unknown, targetId: unknown) =>
    engine.runStrikeFollowUp(
      String(actorId),
      spec as import('@lodge/core').StrikeFollowUpSpec,
      typeof targetId === 'string' && targetId ? targetId : null,
    ),
  );
  ipcMain.handle('time:advance', (_event, seconds: unknown) => engine.timeAdvance(Number(seconds)));
  ipcMain.handle('time:set', (_event, day: unknown, hours: unknown, minutes: unknown) => engine.timeSet(Number(day), Number(hours), Number(minutes)));
  ipcMain.handle('time:set-date', (_event, year: unknown, month: unknown, day: unknown, hours: unknown, minutes: unknown) => engine.timeSetDate(Number(year), Number(month), Number(day), Number(hours), Number(minutes)));
  ipcMain.handle('calendar:start', (_event, iso: unknown) => engine.setCalendarStart(String(iso ?? '').slice(0, 10)));
  ipcMain.handle('calendar:era', (_event, era: unknown) => engine.setCalendarEra(era === 'ic' ? 'ic' : 'ar'));
  ipcMain.handle('journal:list', () => engine.journalList());
  ipcMain.handle('journal:undo', (_event, id: unknown) => engine.journalUndo(Number(id)));
  ipcMain.handle('journal:reroll', (_event, id: unknown, options: unknown) =>
    engine.journalReroll(
      Number(id),
      options && typeof options === 'object' ? (options as { spendHeroPoint?: boolean; dice?: number[] }) : {},
    ),
  );
  ipcMain.handle('journal:reroll-flat', (_event, id: unknown, options: unknown) =>
    engine.rerollFlatCheck(
      Number(id),
      options && typeof options === 'object' ? (options as { spendHeroPoint?: boolean; dice?: number[] }) : {},
    ),
  );
  ipcMain.handle('spell:flat-checks', (_event, actorId: unknown, spellId: unknown, targetIds: unknown, isAreaOnly: unknown) =>
    engine.detectSpellFlatChecks(
      String(actorId ?? ''),
      String(spellId ?? ''),
      Array.isArray(targetIds) ? targetIds.map(String) : [],
      typeof isAreaOnly === 'boolean' ? isAreaOnly : undefined,
    ),
  );
  ipcMain.handle('journal:clear', () => engine.journalClear());
  ipcMain.handle('journal:clear-players', (_event, actorId: unknown) => engine.journalClearPlayers(typeof actorId === 'string' && actorId ? actorId : null));
  ipcMain.handle('damage:undo', (_event, undo: unknown) => engine.undoDamage(undo as AppliedDamage['undo']));
  ipcMain.on('engine:answer-roll', (_event, id: unknown, input: unknown) => engine.answerRoll(Number(id), input && typeof input === 'object' ? (input as RollInput) : null));
  ipcMain.on('engine:answer', (_event, id: unknown, index: unknown) => engine.answer(Number(id), typeof index === 'number' ? index : null));
  ipcMain.handle('window:statblock', (_event, actorId: unknown, name: unknown) => openStatblock(String(actorId).slice(0, 64), String(name ?? '').slice(0, 120)));
  ipcMain.handle('window:party-statblock', () => openPartyStatblock());
  ipcMain.handle('window:map', () => openMapWindow());
  ipcMain.handle('camera:config-get', () => engine.cameraConfigGet());
  ipcMain.handle('camera:config-save', (_event, patch: unknown) => {
    const res = engine.cameraConfigSave((patch && typeof patch === 'object' ? patch : {}) as Partial<CampaignCameraConfig>);
    if (res.ok && res.config) {
      for (const target of [window, mapWindow]) {
        if (target && !target.isDestroyed()) target.webContents.send('camera:config-changed', res.config);
      }
    }
    return { ok: res.ok, error: res.error };
  });
  ipcMain.handle('custom-markers:list', () => readCustomMarkers());
  ipcMain.handle('custom-markers:save', (_event, tokens: unknown) => {
    try {
      const list = Array.isArray(tokens) ? (tokens as TokenDef[]) : [];
      writeCustomMarkers(list);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  });
  ipcMain.handle('markers:export-pdf', async (_event, config: unknown) => {
    const res = await engine.exportMarkerSheetPdf(config as MarkerSheetConfig);
    if (res.ok && res.customTokens && res.customTokens.length > 0) {
      const merged = new Map<number, TokenDef>(readCustomMarkers().map((t) => [t.id, t]));
      for (const tok of res.customTokens) merged.set(tok.id, tok);
      writeCustomMarkers([...merged.values()].sort((a, b) => a.id - b.id));
    }
    return { ok: res.ok, canceled: res.canceled, file: res.file, pageCount: res.pageCount, error: res.error };
  });
  ipcMain.on('camera:live-publish', (_event, snapshot: unknown) => {
    if (!snapshot || typeof snapshot !== 'object') return;
    latestCameraLive = snapshot as CameraLiveSnapshot;
    if (mapWindow && !mapWindow.isDestroyed()) mapWindow.webContents.send('camera:live', latestCameraLive);
  });
  ipcMain.handle('camera:live-get', () => latestCameraLive);
  ipcMain.on('camera:live-action', (_event, action: unknown) => {
    if (!action || typeof action !== 'object') return;
    if (window && !window.isDestroyed()) window.webContents.send('camera:live-action', action as CameraLiveAction);
  });
  ipcMain.on('map:select', (event, actorId: unknown) => {
    const val = typeof actorId === 'string' && actorId ? actorId.slice(0, 64) : null;
    for (const target of [window, mapWindow]) {
      if (target && !target.isDestroyed() && target.webContents !== event.sender) {
        target.webContents.send('map:selected', val);
      }
    }
  });
  ipcMain.on('map:open-sheet', (_event, actorId: unknown) => {
    const val = typeof actorId === 'string' && actorId ? actorId.slice(0, 64) : '';
    if (!val || !window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.focus();
    window.webContents.send('map:open-sheet', val);
  });
  ipcMain.on('map:trails-sync', (event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return;
    for (const target of [window, mapWindow]) {
      if (target && !target.isDestroyed() && target.webContents !== event.sender) {
        target.webContents.send('map:trails-sync', payload as MapTrailSyncPayload);
      }
    }
  });
  ipcMain.on('map:aura-prompts-sync', (event, prompts: unknown) => {
    if (!Array.isArray(prompts)) return;
    for (const target of [window, mapWindow]) {
      if (target && !target.isDestroyed() && target.webContents !== event.sender) {
        target.webContents.send('map:aura-prompts-sync', prompts as MapAuraPrompt[]);
      }
    }
  });
  ipcMain.on('map:pending-done', (event) => {
    for (const target of [window, mapWindow]) {
      if (target && !target.isDestroyed() && target.webContents !== event.sender) {
        target.webContents.send('map:pending-done');
      }
    }
  });
  ipcMain.on('target:set', (event, actorId: unknown, extraIds: unknown) => {
    currentTarget = typeof actorId === 'string' && actorId ? actorId.slice(0, 64) : null;
    currentExtraTargets = Array.isArray(extraIds)
      ? extraIds
          .filter((id): id is string => typeof id === 'string' && id.length > 0 && id !== currentTarget)
          .map((id) => id.slice(0, 64))
          .slice(0, 40)
      : [];
    const payload = { primary: currentTarget, extras: [...currentExtraTargets] };
    for (const other of [...statblocks.values(), window, mapWindow]) {
      if (other && !other.isDestroyed() && other.webContents !== event.sender) {
        other.webContents.send('targets:changed', payload);
      }
    }
  });
  ipcMain.handle('target:get', () => currentTarget);
  ipcMain.handle('targets:get', () => ({ primary: currentTarget, extras: [...currentExtraTargets] }));
  ipcMain.on('map:template', (_event, template: unknown) => {
    if (!template || typeof template !== 'object') return;
    if (mapWindow && !mapWindow.isDestroyed()) {
      if (mapWindow.isMinimized()) mapWindow.restore();
      mapWindow.focus();
      mapWindow.webContents.send('map:template', template);
    }
    if (window && !window.isDestroyed()) {
      if (!mapWindow || mapWindow.isDestroyed()) {
        if (window.isMinimized()) window.restore();
        window.focus();
      }
      window.webContents.send('map:template', template);
    }
  });
  ipcMain.handle('window:toggle-full-screen', () => {
    if (!window) return false;
    window.setFullScreen(!window.isFullScreen());
    return window.isFullScreen();
  });
  ipcMain.handle('lodge:open-reports', async () => {
    mkdirSync(reportsDir(), { recursive: true });
    await shell.openPath(reportsDir());
  });
  ipcMain.on('lodge:renderer-ready', () => {
    if (startupMs === null) {
      const created = process.getCreationTime();
      startupMs = created ? Math.round(Date.now() - created) : null;
      console.log(`[lodge] startup ${startupMs} ms, memory ${memoryMb()} MB`);
      log.add('info', `Окно готово: запуск ${startupMs} мс, память ${memoryMb()} МБ`);
      // Движок правил запускается, когда окно уже показано: иначе он задержал бы появление программы.
      // Затем открывается кампания, с которой работали в прошлый раз.
      setTimeout(() => void engine.start().then(() => engine.openLast()), 150);
      // Тихая проверка свежих выпусков на GitHub — один раз через 4 секунды после показа окна.
      setTimeout(() => void updates.check('auto'), 4000);
    }
    void pushState();
  });

  void app.whenReady().then(async () => {
    protocol.handle('lodge-asset', serveAsset);
    const opened = await library.open();
    log.add(opened.ok ? 'info' : 'warn', opened.ok ? `Библиотека открыта: ${opened.documents} записей, PF2e ${opened.pf2eVersion}` : `Библиотека: ${opened.error}`);
    createWindow();
    await server.start();
    console.log(server.error ?? `[lodge] server on port ${server.port}, code ${server.code}`);
    log.add('info', `Адреса в сети: ${localAddresses().join(', ') || 'нет'}`);
    void network.run(server.port, server.error).then(() => {
      for (const hint of network.last.hints) if (hint.level === 'warn' || hint.level === 'bad') log.add('warn', `Сеть: ${hint.text}`);
      void pushState();
    });
    void pushState();
    // Адреса меняются при переключении сети, память — постоянно: обновляем раз в 5 секунд.
    setInterval(() => void pushState(), 5000);
    // Сеть перепроверяется, когда сменились адреса ноутбука (подключился к другой сети).
    let lastHosts = localAddresses().join(',');
    setInterval(() => {
      const hosts = localAddresses().join(',');
      if (hosts === lastHosts) return;
      lastHosts = hosts;
      log.add('info', `Адреса в сети изменились: ${hosts || 'нет'}`);
      void network.run(server.port, server.error).then(() => void pushState());
    }, 5000);
  });

  app.on('window-all-closed', () => {
    registry.flush();
    server.stop();
    engine.stop();
    library.close();
    app.quit();
  });
}
