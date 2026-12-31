import {
  ALL_CLASS_TOKENS,
  CODEBOOK,
  CameraTracker,
  DEFAULT_BINDING_PREFS,
  FrameStabilizer,
  bindingsMapToList,
  defaultEnabledEnemyIds,
  type CalibratedPadColor,
  type CameraBinding,
  type CameraSizeMode,
  type DetectedCorner,
  type FrameAnalysisResult,
  type HeroPadKey,
  type HomographyMatrix,
  type TokenDef,
} from '@lodge/core/vision';
import { VisionClient, VisionDisposedError } from './vision-client';
import type {
  ActorSummary,
  CameraDeviceView,
  CameraFrameEvent,
  CameraLiveAction,
  CameraLiveSnapshot,
  CampaignCameraConfig,
  SceneCommand,
  SceneResult,
  SceneView,
} from '../../shared/types';

export const CALIBRATION_STORAGE_KEY = 'lodge.camera.calibratedPads.v1';

export function loadCalibratedPads(): Partial<Record<HeroPadKey, CalibratedPadColor>> {
  try {
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<Record<HeroPadKey, CalibratedPadColor>>) : {};
  } catch {
    return {};
  }
}

export function saveCalibratedPads(pads: Partial<Record<HeroPadKey, CalibratedPadColor>>): void {
  try {
    localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(pads));
  } catch {
    // ignore storage errors
  }
}

export function defaultCameraConfig(): CampaignCameraConfig {
  return {
    sizeMode: 'lodge',
    backgroundMode: 'camera',
    captureIntervalMs: 1500,
    missingFramesToPark: 3,
    autoGrid: false,
    gridOriginCol: 0,
    gridOriginRow: 0,
    gridCols: 39,
    gridRows: 27,
    detectHeroPads: false,
    enabledClassIcons: [],
    enabledEnemyIds: defaultEnabledEnemyIds(),
    heroBindings: {},
    bindingPrefs: {
      groupPriority: [...DEFAULT_BINDING_PREFS.groupPriority],
      crownToBoss: true,
    },
  };
}

/**
 * Итоговый список классов для распознавания: выбранные вручную + все классы,
 * уже явно привязанные к героям кампании.
 */
export function effectiveEnabledClassIcons(
  cfg: Pick<CampaignCameraConfig, 'enabledClassIcons' | 'heroBindings'> | null | undefined,
  fallbackIcons: readonly string[] = [],
): string[] {
  const result = new Set<string>(cfg?.enabledClassIcons ?? fallbackIcons);
  if (cfg?.heroBindings) {
    const classById = new Map<number, string>(ALL_CLASS_TOKENS.map((t) => [t.id, t.icon]));
    for (const [k, actorId] of Object.entries(cfg.heroBindings)) {
      if (!actorId || !k.startsWith('token:')) continue;
      const id = Number(k.slice('token:'.length));
      const icon = classById.get(id);
      if (icon) result.add(icon);
    }
  }
  return [...result];
}

/** Подбирает классы из словаря меток по текущей партии кампании (герои + звери-компаньоны). */
export function matchPartyClassIcons(actors: readonly ActorSummary[]): string[] {
  const found = new Set<string>();
  const normalizedClasses = ALL_CLASS_TOKENS.map((t) => ({
    icon: t.icon,
    label: t.label.toLowerCase(),
  })).sort((a, b) => b.label.length - a.label.length);

  for (const actor of actors) {
    if (actor.companionKind === 'animal') {
      found.add('animal-companion');
      continue;
    }
    if (actor.type !== 'character' && actor.alliance !== 'party') continue;
    const line = (actor.line || '').toLowerCase();
    if (!line) continue;
    for (const cls of normalizedClasses) {
      if (cls.icon === 'animal-companion') continue;
      const idx = line.indexOf(cls.label);
      if (idx >= 0) {
        const beforeOk = idx === 0 || !/[а-яёa-z]/i.test(line[idx - 1]!);
        const afterIdx = idx + cls.label.length;
        const afterOk = afterIdx === line.length || !/[а-яёa-z]/i.test(line[afterIdx]!);
        if (beforeOk && afterOk) {
          found.add(cls.icon);
          break;
        }
      }
    }
  }
  // Также учитываем привязку к стандартному словарю, если какой-то токен явно не совпал
  void CODEBOOK;
  return [...found];
}

interface FallbackState {
  mmToSrc: HomographyMatrix;
  srcToMm: HomographyMatrix;
  fieldWidthMm: number;
  fieldHeightMm: number;
  cols: number;
  rows: number;
  corners: DetectedCorner[];
  missedFrames: number;
  at: number;
}

export interface CameraRuntimeDeps {
  getScene: () => SceneView | null;
  getActors: () => readonly ActorSummary[];
  getCampaignId: () => string | null;
  runSceneCommand: (cmd: SceneCommand) => Promise<SceneResult>;
}

/**
 * Единый контроллер камеры в главном окне Ложи:
 * - живёт постоянно, даже когда Ведущий на вкладке «Участники» или открыл карту в отдельном окне;
 * - удерживает сетку по прошлому чистому кадру, если угол временно закрыла рука;
 * - прогоняет CameraTracker и двигает жетоны (вызывая боевые ауры монстров и следы перемещения);
 * - публикует компактный CameraLiveSnapshot для главного и отдельного окон карты.
 */
export class CameraRuntime {
  devices = $state<CameraDeviceView[]>([]);
  selectedDeviceId = $state('');
  capturing = $state(false);
  captureState = $state<'stopped' | 'capturing' | 'paused'>('stopped');
  config = $state<CampaignCameraConfig>(defaultCameraConfig());
  customTokens = $state<TokenDef[]>([]);
  bindingsMap = $state<Record<string, string>>({});
  latestAnalysis = $state<FrameAnalysisResult | null>(null);
  latestFrameDataUrl = $state<string | null>(null);
  latestAnalysisFrameUrl: string | null = null;
  latestFrameAt = $state<number | null>(null);
  latestFrameSeq = $state(0);
  snapshot = $state<CameraLiveSnapshot>({
    deviceId: null,
    deviceName: null,
    connected: false,
    capturing: false,
    captureState: 'stopped',
    mode: 'paused',
    cornersFound: 0,
    usedFallback: false,
    tokensFound: 0,
    padsFound: 0,
    boundCount: 0,
    warning: null,
    lastFrameAt: null,
    elapsedMs: 0,
    intervalMs: 1500,
    sizeMode: 'lodge',
    bindingsCount: 0,
    activeBindings: {},
  });

  private calibratedPads: Partial<Record<HeroPadKey, CalibratedPadColor>> = loadCalibratedPads();
  private readonly tracker = new CameraTracker({ sizeMode: 'lodge' });
  private readonly stabilizer = new FrameStabilizer({ holdMissedFrames: 1, confirmWeakFrames: 2 });
  private vision: VisionClient | null = null;
  private fallback: FallbackState | null = null;
  private lastKnownDeviceMode: Record<string, 'capture' | 'paused'> = {};
  private busy = false;
  private analyzeNextShot = false;
  private pendingFrame: CameraFrameEvent | null = null;
  private offFns: (() => void)[] = [];
  private currentCampaignId: string | null = null;

  constructor(private readonly deps: CameraRuntimeDeps) {}

  start(): void {
    this.stop();
    this.vision = new VisionClient();
    this.calibratedPads = loadCalibratedPads();

    this.offFns.push(
      window.lodge.onCameraDevices((list) => {
        this.devices = list;
        if (!this.selectedDeviceId && list[0]) this.selectedDeviceId = list[0].deviceId;
        if (this.selectedDeviceId && !list.some((d) => d.deviceId === this.selectedDeviceId)) {
          this.selectedDeviceId = list[0]?.deviceId ?? '';
          if (!this.selectedDeviceId) {
            this.capturing = false;
            this.captureState = 'stopped';
          }
        }
        const dev = this.activeDevice();
        if (dev) {
          const prevMode = this.lastKnownDeviceMode[dev.deviceId];
          this.lastKnownDeviceMode[dev.deviceId] = dev.mode;
          if (prevMode !== undefined && prevMode !== dev.mode) {
            if (dev.mode === 'capture') {
              this.capturing = true;
              this.captureState = 'capturing';
            } else if (this.captureState === 'capturing') {
              this.capturing = false;
              this.captureState = 'paused';
            }
          }
        }
        this.publishSnapshot();
      }),
    );
    void window.lodge.cameraDevices().then((list) => {
      this.devices = list;
      if (!this.selectedDeviceId && list[0]) this.selectedDeviceId = list[0].deviceId;
      for (const d of list) this.lastKnownDeviceMode[d.deviceId] = d.mode;
      this.publishSnapshot();
    });

    this.offFns.push(
      window.lodge.onCameraConfig((cfg) => {
        this.applyConfig(cfg);
      }),
    );
    this.offFns.push(
      window.lodge.onCustomMarkers((tokens) => {
        this.customTokens = tokens;
      }),
    );
    void window.lodge.customMarkersList().then((tokens) => {
      this.customTokens = tokens;
    });

    this.offFns.push(
      window.lodge.onCameraFrame((frame) => {
        this.handleIncomingFrame(frame);
      }),
    );

    this.offFns.push(
      window.lodge.onCameraLiveAction((action) => {
        void this.handleAction(action);
      }),
    );

    void this.syncCampaign();
  }

  stop(): void {
    for (const off of this.offFns) off();
    this.offFns = [];
    this.vision?.dispose();
    this.vision = null;
  }

  async syncCampaign(): Promise<void> {
    const cid = this.deps.getCampaignId();
    if (cid === this.currentCampaignId) return;
    this.currentCampaignId = cid;
    this.tracker.reset();
    this.stabilizer.reset();
    this.fallback = null;
    if (!cid) {
      this.config = defaultCameraConfig();
      this.bindingsMap = {};
      this.capturing = false;
      this.captureState = 'stopped';
      this.publishSnapshot();
      return;
    }
    const cfg = await window.lodge.cameraConfigGet();
    this.applyConfig(cfg);
    // При открытии кампании постоянные герои сразу готовы к отслеживанию
    this.bindingsMap = { ...cfg.heroBindings };
    this.publishSnapshot();
  }

  private applyConfig(cfg: CampaignCameraConfig): void {
    const prevInterval = this.config.captureIntervalMs;
    const prevPads = this.config.detectHeroPads;
    const prevSizeMode = this.config.sizeMode;
    const prevClasses = this.config.enabledClassIcons.join(',');
    const prevEnemies = this.config.enabledEnemyIds.join(',');
    this.config = cfg;
    if (
      prevPads !== cfg.detectHeroPads ||
      prevSizeMode !== cfg.sizeMode ||
      prevClasses !== cfg.enabledClassIcons.join(',') ||
      prevEnemies !== cfg.enabledEnemyIds.join(',')
    ) {
      this.latestAnalysisFrameUrl = null;
      this.stabilizer.reset();
    }
    this.tracker.configure({
      sizeMode: cfg.sizeMode,
      missingFramesToPark: cfg.missingFramesToPark,
      originCol: cfg.backgroundMode === 'existing' ? cfg.gridOriginCol : 0,
      originRow: cfg.backgroundMode === 'existing' ? cfg.gridOriginRow : 0,
    });
    const dev = this.activeDevice();
    if (dev && this.capturing && cfg.captureIntervalMs !== prevInterval) {
      void window.lodge.cameraControl({
        deviceId: dev.deviceId,
        mode: 'capture',
        intervalMs: cfg.captureIntervalMs,
        maxSide: 1920,
      });
    }
    this.publishSnapshot();
  }

  private activeDevice(): CameraDeviceView | null {
    return this.devices.find((d) => d.deviceId === this.selectedDeviceId) ?? this.devices[0] ?? null;
  }

  private activeBindings(): CameraBinding[] {
    return bindingsMapToList(this.bindingsMap);
  }

  private publishSnapshot(): void {
    const dev = this.activeDevice();
    const res = this.latestAnalysis;
    const bindings = this.activeBindings();
    const next: CameraLiveSnapshot = {
      deviceId: dev?.deviceId ?? null,
      deviceName: dev?.deviceName ?? null,
      connected: Boolean(dev),
      capturing: this.capturing && Boolean(dev),
      captureState: dev ? this.captureState : 'stopped',
      mode: dev?.mode ?? 'paused',
      cornersFound: res?.cornersFound ?? 0,
      usedFallback: Boolean(res?.usedFallbackHomography),
      tokensFound: res?.tokens.length ?? 0,
      padsFound: res?.heroPads.length ?? 0,
      boundCount: res
        ? bindings.filter((b) =>
            b.sourceKey.startsWith('token:')
              ? res.tokens.some((t) => `token:${t.id}` === b.sourceKey)
              : res.heroPads.some((p) => `pad:${p.key}` === b.sourceKey),
          ).length
        : 0,
      warning: res?.warnings[0] ?? null,
      lastFrameAt: this.latestFrameAt,
      elapsedMs: res?.elapsedMs ?? 0,
      intervalMs: this.config.captureIntervalMs,
      sizeMode: this.config.sizeMode,
      bindingsCount: bindings.length,
      activeBindings: { ...this.bindingsMap },
    };
    this.snapshot = next;
    window.lodge.cameraLivePublish(next);
  }

  async handleAction(action: CameraLiveAction): Promise<void> {
    const dev = this.activeDevice();
    switch (action.type) {
      case 'start-capture':
        this.capturing = true;
        this.captureState = 'capturing';
        this.stabilizer.reset();
        if (dev) {
          this.lastKnownDeviceMode[dev.deviceId] = 'capture';
          await window.lodge.cameraControl({
            deviceId: dev.deviceId,
            mode: 'capture',
            intervalMs: this.config.captureIntervalMs,
            maxSide: 1920,
            requestShot: true,
          });
        }
        this.publishSnapshot();
        break;
      case 'pause-capture':
        this.capturing = false;
        this.captureState = 'paused';
        if (dev) {
          this.lastKnownDeviceMode[dev.deviceId] = 'paused';
          await window.lodge.cameraControl({ deviceId: dev.deviceId, mode: 'paused' });
        }
        this.publishSnapshot();
        break;
      case 'stop-capture':
        this.capturing = false;
        this.captureState = 'stopped';
        this.tracker.reset();
        this.stabilizer.reset();
        this.fallback = null;
        if (dev) {
          this.lastKnownDeviceMode[dev.deviceId] = 'paused';
          await window.lodge.cameraControl({ deviceId: dev.deviceId, mode: 'paused' });
        }
        this.publishSnapshot();
        break;
      case 'set-interval': {
        const intervalMs = Math.max(800, Math.min(5000, Math.round(action.intervalMs)));
        await window.lodge.cameraConfigSave({ captureIntervalMs: intervalMs });
        if (dev && this.capturing) {
          await window.lodge.cameraControl({
            deviceId: dev.deviceId,
            mode: 'capture',
            intervalMs,
            maxSide: 1920,
          });
        }
        break;
      }
      case 'set-size-mode': {
        const sizeMode: CameraSizeMode = action.sizeMode === 'lodge' ? 'lodge' : 'camera';
        await window.lodge.cameraConfigSave({ sizeMode });
        break;
      }
      case 'request-shot':
        this.analyzeNextShot = true;
        if (dev) {
          await window.lodge.cameraControl({
            deviceId: dev.deviceId,
            mode: this.capturing ? 'capture' : dev.mode,
            intervalMs: this.config.captureIntervalMs,
            maxSide: 1920,
            requestShot: true,
          });
        }
        break;
      case 'reload-calibration':
        this.calibratedPads = loadCalibratedPads();
        break;
      case 'notify-manual-move':
        this.tracker.notifyManualMove(action.actorId, this.activeBindings());
        break;
      case 'apply-bindings': {
        this.bindingsMap = { ...action.bindings };
        if (action.saveHeroes || action.prefs) {
          const nextHeroes = { ...this.config.heroBindings };
          if (action.saveHeroes) {
            const actors = this.deps.getActors();
            const heroIds = new Set(actors.filter((a) => a.type === 'character' || a.alliance === 'party').map((a) => a.id));
            for (const [k, v] of Object.entries(action.bindings)) {
              if (k.startsWith('pad:') || (v && heroIds.has(v))) {
                if (v) nextHeroes[k] = v;
                else delete nextHeroes[k];
              }
            }
          }
          await window.lodge.cameraConfigSave({
            ...(action.saveHeroes ? { heroBindings: nextHeroes } : {}),
            ...(action.prefs ? { bindingPrefs: action.prefs } : {}),
          });
        }
        // Сразу применяем привязки по последнему распознанному кадру
        if (this.latestAnalysis?.ok) {
          await this.applyAnalysisToScene(this.latestAnalysis);
        }
        this.publishSnapshot();
        break;
      }
    }
  }

  /** Синхронизирует свежий результат анализа из окна камеры (чтобы панель карты и «Привязать жетоны» видели 4/4 мгновенно). */
  syncFromDialog(res: FrameAnalysisResult, dataUrl: string): void {
    this.latestAnalysis = res;
    this.latestFrameDataUrl = dataUrl;
    this.latestAnalysisFrameUrl = dataUrl;
    this.latestFrameAt = Date.now();
    // Не инкрементируем latestFrameSeq: он растёт только при по-настоящему новых кадрах с телефона,
    // иначе возникает бесконечный цикл обратной связи между окном камеры и контроллером.
    if (res.ok && res.cornersFound === 4 && res.mmToSrc && res.srcToMm) {
      this.fallback = {
        mmToSrc: res.mmToSrc,
        srcToMm: res.srcToMm,
        fieldWidthMm: res.fieldWidthMm,
        fieldHeightMm: res.fieldHeightMm,
        cols: res.cols,
        rows: res.rows,
        corners: res.corners,
        missedFrames: 0,
        at: Date.now(),
      };
    }
    this.publishSnapshot();
  }

  /** Разовый анализ последнего полученного кадра (например, для окна быстрой привязки при паузе). */
  async analyzeLatestFrame(): Promise<void> {
    if (!this.latestFrameDataUrl) return;
    if (this.latestAnalysis?.ok && this.latestAnalysisFrameUrl === this.latestFrameDataUrl) return;
    if (this.busy) {
      this.analyzeNextShot = true;
      return;
    }
    const dev = this.activeDevice();
    await this.processFrame({
      deviceId: dev?.deviceId ?? '',
      deviceName: dev?.deviceName ?? 'Камера',
      seq: 0,
      at: this.latestFrameAt ?? Date.now(),
      width: 0,
      height: 0,
      dataUrl: this.latestFrameDataUrl,
    });
  }

  private handleIncomingFrame(frame: CameraFrameEvent): void {
    const dev = this.activeDevice();
    if (dev && frame.deviceId !== dev.deviceId) return;
    this.latestFrameDataUrl = frame.dataUrl;
    this.latestFrameAt = frame.at || Date.now();
    // Когда захват на паузе, главный контроллер не гоняет тяжёлый анализ в фоне,
    // кроме разового запроса кадра для окна привязки.
    if (!this.capturing && !this.analyzeNextShot) {
      this.publishSnapshot();
      return;
    }
    this.analyzeNextShot = false;
    if (this.busy) {
      this.pendingFrame = frame;
      return;
    }
    void this.processFrame(frame);
  }

  private async processFrame(frame: CameraFrameEvent): Promise<void> {
    if (!this.vision) return;
    this.busy = true;
    try {
      const scene = this.deps.getScene();
      const useFallback =
        this.fallback && this.fallback.missedFrames < 8 && Date.now() - this.fallback.at < 15_000
          ? {
              mmToSrc: this.fallback.mmToSrc,
              srcToMm: this.fallback.srcToMm,
              fieldWidthMm: this.fallback.fieldWidthMm,
              fieldHeightMm: this.fallback.fieldHeightMm,
              cols: this.fallback.cols,
              rows: this.fallback.rows,
              corners: this.fallback.corners,
            }
          : null;

      const cols = this.config.autoGrid ? null : (this.config.gridCols ?? scene?.cols ?? 39);
      const rows = this.config.autoGrid ? null : (this.config.gridRows ?? scene?.rows ?? 27);

      const boundTokenIds = this.activeBindings()
        .filter((b) => b.sourceKey.startsWith('token:'))
        .map((b) => Number(b.sourceKey.slice('token:'.length)))
        .filter((id) => Number.isFinite(id));

      const rawRes = await this.vision.analyzeDataUrl(frame.dataUrl, {
        cols,
        rows,
        calibratedPads: this.calibratedPads,
        customTokens: this.customTokens,
        fallbackHomography: useFallback,
        detectPads: this.config.detectHeroPads === true,
        detectSizeMarkers: this.config.sizeMode === 'camera',
        enabledClassIcons: effectiveEnabledClassIcons(this.config),
        enabledEnemyIds: this.config.enabledEnemyIds,
        boundTokenIds,
        includeRectified: false,
      });
      const res = this.capturing ? this.stabilizer.update(rawRes) : rawRes;
      this.latestAnalysis = res;
      this.latestAnalysisFrameUrl = frame.dataUrl;
      this.latestFrameSeq++;

      if (res.ok && res.cornersFound === 4 && res.mmToSrc && res.srcToMm) {
        this.fallback = {
          mmToSrc: res.mmToSrc,
          srcToMm: res.srcToMm,
          fieldWidthMm: res.fieldWidthMm,
          fieldHeightMm: res.fieldHeightMm,
          cols: res.cols,
          rows: res.rows,
          corners: res.corners,
          missedFrames: 0,
          at: Date.now(),
        };
      } else if (res.usedFallbackHomography && this.fallback) {
        this.fallback.missedFrames++;
      } else if (!res.ok && this.fallback) {
        this.fallback.missedFrames++;
        if (this.fallback.missedFrames >= 8) this.fallback = null;
      }

      if (res.ok && this.capturing) {
        await this.applyAnalysisToScene(res);
      }
      this.publishSnapshot();
    } catch (err) {
      if (err instanceof VisionDisposedError) return;
      // Битый одиночный кадр просто пропускаем
    } finally {
      this.busy = false;
      if (this.pendingFrame) {
        const next = this.pendingFrame;
        this.pendingFrame = null;
        if (this.capturing || this.analyzeNextShot) {
          this.analyzeNextShot = false;
          void this.processFrame(next);
        }
      }
    }
  }

  private async applyAnalysisToScene(res: FrameAnalysisResult): Promise<void> {
    const scene = this.deps.getScene();
    if (!scene) return;
    const bindings = this.activeBindings();
    if (bindings.length === 0) return;

    const actorSizes = new Map<string, number>();
    for (const tok of scene.tokens) {
      actorSizes.set(tok.actorId, Math.max(1, Math.round(tok.width)));
    }
    const actions = this.tracker.processFrame(res, scene, bindings, actorSizes);
    for (const act of actions) {
      if (act.type === 'place') {
        await this.deps.runSceneCommand({
          type: 'placeToken',
          sceneId: scene.id,
          actorId: act.actorId,
          x: act.x,
          y: act.y,
          parked: false,
        });
      } else if (act.type === 'move') {
        await this.deps.runSceneCommand({
          type: 'moveToken',
          sceneId: scene.id,
          tokenId: act.tokenId,
          x: act.x,
          y: act.y,
          parked: false,
          parkSlot: null,
        });
      } else if (act.type === 'park') {
        await this.deps.runSceneCommand({
          type: 'moveToken',
          sceneId: scene.id,
          tokenId: act.tokenId,
          x: act.x,
          y: act.y,
          allowOutside: true,
          parked: true,
          parkSlot: act.parkSlot,
        });
      }
    }
  }
}
