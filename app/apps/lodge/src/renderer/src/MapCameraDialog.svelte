<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import {
    ALL_CLASS_TOKENS,
    CODEBOOK,
    CORE_CLASS_TOKENS,
    HERO_PAD_BY_KEY,
    TOKEN_BY_ID,
    FrameStabilizer,
    applyHomography,
    defaultEnabledEnemyIds,
    parseEnemyCopy,
    sampleCalibratedPadColor,
    snapFootprintOrigin,
    tokenGroupTitle,
    type CalibratedPadColor,
    type CameraBackgroundMode,
    type CameraSizeMode,
    type DetectedCorner,
    type FrameAnalysisResult,
    type FrameRgba,
    type HeroPadKey,
    type HomographyMatrix,
    type TokenDef,
  } from '@lodge/core/vision';
  import { effectiveEnabledClassIcons, matchPartyClassIcons } from './camera-runtime.svelte';
  import { VisionClient, VisionDisposedError } from './vision-client';
  import type { ActorSummary, CameraDeviceView, CameraFrameEvent, CameraLiveAction, CampaignCameraConfig, TokenView } from '../../shared/types';

  interface Props {
    onclose: () => void;
    /** Если открыто со страницы карты — можно сразу загрузить выровненный фон в текущую карту. */
    onapplybackground?: (payload: { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number }) => Promise<void>;
    initialCols?: number;
    initialRows?: number;
    initialTab?: 'setup' | 'calibrate';
    cameraConfig?: CampaignCameraConfig | null;
    liveAnalysis?: FrameAnalysisResult | null;
    liveFrameDataUrl?: string | null;
    liveSeq?: number;
    onanalysis?: (payload: { analysis: FrameAnalysisResult; dataUrl: string }) => void;
    capturing?: boolean;
    captureState?: 'stopped' | 'capturing' | 'paused';
    activeBindings?: Record<string, string>;
    sceneTokens?: readonly TokenView[];
    actors?: readonly ActorSummary[];
    onupdateconfig?: (patch: Partial<CampaignCameraConfig>) => void;
    oncaptureaction?: (action: CameraLiveAction) => void;
    onopenbind?: () => void;
    onopenmarkergen?: () => void;
    oncalibrationchanged?: () => void;
  }

  let {
    onclose,
    onapplybackground,
    initialCols = 0,
    initialRows = 0,
    initialTab = 'setup',
    cameraConfig = null,
    liveAnalysis = null,
    liveFrameDataUrl = null,
    liveSeq = 0,
    onanalysis,
    capturing = false,
    captureState,
    activeBindings = {},
    sceneTokens = [],
    actors = [],
    onupdateconfig,
    oncaptureaction,
    onopenbind,
    onopenmarkergen,
    oncalibrationchanged,
  }: Props = $props();

  const hasExternalRuntime = $derived(onanalysis !== undefined);

  const CAL_KEY = 'lodge.camera.calibratedPads.v1';
  const PADS_FLAG_KEY = 'lodge.camera.detectHeroPads.v1';
  const CLASSES_KEY = 'lodge.camera.enabledClasses.v1';
  const ENEMIES_KEY = 'lodge.camera.enabledEnemyIds.v1';
  const loadCalibration = (): Partial<Record<HeroPadKey, CalibratedPadColor>> => {
    try {
      const raw = localStorage.getItem(CAL_KEY);
      return raw ? (JSON.parse(raw) as Partial<Record<HeroPadKey, CalibratedPadColor>>) : {};
    } catch {
      return {};
    }
  };
  const loadPadsFlag = (): boolean => {
    try {
      return localStorage.getItem(PADS_FLAG_KEY) === '1';
    } catch {
      return false;
    }
  };
  const loadClasses = (): string[] => {
    try {
      const raw = localStorage.getItem(CLASSES_KEY);
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  };
  const loadEnemies = (): number[] => {
    try {
      const raw = localStorage.getItem(ENEMIES_KEY);
      if (!raw) return defaultEnabledEnemyIds();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed)
        ? [...new Set(parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 0))]
        : defaultEnabledEnemyIds();
    } catch {
      return defaultEnabledEnemyIds();
    }
  };

  let devices = $state<CameraDeviceView[]>([]);
  let selectedDeviceId = $state('');
  let frozen = $state(false);
  let viewMode = $state<'raw' | 'rectified'>('raw');
  let sizeMode = $state<CameraSizeMode>('lodge');
  let backgroundMode = $state<CameraBackgroundMode>('camera');
  let intervalMs = $state(1500);
  let missingFrames = $state(3);
  let originCol = $state(0);
  let originRow = $state(0);
  let colsInput = $state(39);
  let rowsInput = $state(27);
  let autoGrid = $state(false);
  let localCaptureState = $state<'stopped' | 'capturing' | 'paused'>('stopped');
  let detectHeroPads = $state(loadPadsFlag());
  let enabledClassIcons = $state<string[]>(loadClasses());
  let enabledEnemyIds = $state<number[]>(loadEnemies());
  let calibratedPads = $state<Partial<Record<HeroPadKey, CalibratedPadColor>>>(loadCalibration());
  let calibratingKey = $state<HeroPadKey | null>(null);
  let quickCalibrateActive = $state(false);
  let quickCalibrateIdx = $state(0);
  let customTokens = $state<TokenDef[]>([]);
  let statusNote = $state('');
  let frameInfo = $state('');
  let applyingBg = $state(false);
  let configSynced = false;
  const stabilizer = new FrameStabilizer({ holdMissedFrames: 1, confirmWeakFrames: 2 });
  let vision: VisionClient | null = null;
  let analysisEpoch = 0;
  let localFallback: {
    mmToSrc: HomographyMatrix;
    srcToMm: HomographyMatrix;
    fieldWidthMm: number;
    fieldHeightMm: number;
    cols: number;
    rows: number;
    corners: DetectedCorner[];
    missedFrames: number;
    at: number;
  } | null = null;

  interface EnemySetGroup {
    key: string;
    label: string;
    group: string;
    tokens: TokenDef[];
    isCustom: boolean;
  }

  const coreEnemyGroups = $derived<EnemySetGroup[]>([
    {
      key: 'skull',
      label: 'Черепа',
      group: 'skull',
      tokens: CODEBOOK.tokens.filter((t) => t.group === 'skull').sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
      isCustom: false,
    },
    {
      key: 'ghoul',
      label: 'Гули',
      group: 'ghoul',
      tokens: CODEBOOK.tokens.filter((t) => t.group === 'ghoul').sort((a, b) => (a.number ?? 0) - (b.number ?? 0)),
      isCustom: false,
    },
    {
      key: 'crown',
      label: 'Корона босса',
      group: 'crown',
      tokens: CODEBOOK.tokens.filter((t) => t.group === 'crown'),
      isCustom: false,
    },
  ]);

  const extraEnemyGroups = $derived.by<EnemySetGroup[]>(() => {
    const map = new Map<string, TokenDef[]>();
    for (const t of customTokens) {
      if (t.group === 'class' || t.id < 15) continue;
      const key = t.group || parseEnemyCopy(t.label).baseName.toLowerCase();
      const arr = map.get(key) ?? [];
      arr.push(t);
      map.set(key, arr);
    }
    return [...map.entries()].map(([group, list]) => {
      const sorted = list.slice().sort((a, b) => (a.number ?? 999) - (b.number ?? 999) || a.id - b.id);
      const baseTitle = tokenGroupTitle(group);
      const label = baseTitle !== group ? baseTitle : parseEnemyCopy(sorted[0]!.label).baseName;
      return {
        key: `custom:${group}`,
        label,
        group,
        tokens: sorted,
        isCustom: true,
      };
    });
  });

  function isGroupAllEnabled(grp: EnemySetGroup): boolean {
    return grp.tokens.length > 0 && grp.tokens.every((t) => enabledEnemyIds.includes(t.id));
  }

  function isGroupSomeEnabled(grp: EnemySetGroup): boolean {
    const cnt = grp.tokens.filter((t) => enabledEnemyIds.includes(t.id)).length;
    return cnt > 0 && cnt < grp.tokens.length;
  }

  function setEnabledEnemies(next: number[]): void {
    const unique = [...new Set(next.map(Number).filter((n) => Number.isInteger(n) && n >= 0))].sort((a, b) => a - b);
    enabledEnemyIds = unique;
    stabilizer.reset();
    try {
      localStorage.setItem(ENEMIES_KEY, JSON.stringify(unique));
    } catch {
      // ignore storage errors
    }
    onupdateconfig?.({ enabledEnemyIds: unique });
    void runAnalysisOnCurrent(true);
  }

  function toggleEnemyGroup(grp: EnemySetGroup): void {
    const ids = grp.tokens.map((t) => t.id);
    if (isGroupAllEnabled(grp)) {
      const drop = new Set(ids);
      setEnabledEnemies(enabledEnemyIds.filter((id) => !drop.has(id)));
    } else {
      setEnabledEnemies([...enabledEnemyIds, ...ids]);
    }
  }

  function toggleEnemyToken(tokenId: number): void {
    if (enabledEnemyIds.includes(tokenId)) {
      setEnabledEnemies(enabledEnemyIds.filter((id) => id !== tokenId));
    } else {
      setEnabledEnemies([...enabledEnemyIds, tokenId]);
    }
  }

  async function removeCustomEnemyGroup(grp: EnemySetGroup): Promise<void> {
    const dropIds = new Set(grp.tokens.map((t) => t.id));
    const remaining = customTokens.filter((t) => !dropIds.has(t.id));
    const res = await window.lodge.customMarkersSave(remaining);
    if (!res.ok) {
      statusNote = res.error ?? 'Не удалось удалить набор.';
      return;
    }
    customTokens = remaining;
    setEnabledEnemies(enabledEnemyIds.filter((id) => !dropIds.has(id)));
    statusNote = `Набор «${grp.label}» удалён из памяти Ложи.`;
  }

  function displaySizeForToken(tok: FrameAnalysisResult['tokens'][number]): 1 | 2 | 3 | 4 {
    if (sizeMode === 'camera') {
      return (tok.detectedRingSize ?? 1) as 1 | 2 | 3 | 4;
    }
    const actorId = effectiveBindings[`token:${tok.id}`];
    if (!actorId) return 1;
    const width = sceneTokens.find((t) => t.actorId === actorId)?.width ?? 1;
    const rounded = Math.round(width);
    return (rounded >= 4 ? 4 : rounded >= 3 ? 3 : rounded >= 2 ? 2 : 1) as 1 | 2 | 3 | 4;
  }

  const effectiveCaptureState = $derived<'stopped' | 'capturing' | 'paused'>(
    oncaptureaction
      ? (captureState ?? (capturing ? 'capturing' : 'stopped'))
      : localCaptureState,
  );

  const effectiveBindings = $derived<Record<string, string>>({
    ...(cameraConfig?.heroBindings ?? {}),
    ...(activeBindings ?? {}),
  });

  const actorNameById = $derived(new Map(actors.map((a) => [a.id, a.name])));

  function sourceLabelOf(sourceKey: string): string {
    if (sourceKey.startsWith('token:')) {
      const id = Number(sourceKey.slice('token:'.length));
      const tok = customTokens.find((t) => t.id === id) ?? TOKEN_BY_ID.get(id);
      return tok?.label ?? `Жетон #${id}`;
    }
    if (sourceKey.startsWith('pad:')) {
      const key = sourceKey.slice('pad:'.length) as HeroPadKey;
      return HERO_PAD_BY_KEY.get(key)?.label ?? `Подложка ${key}`;
    }
    return sourceKey;
  }

  const boundEntries = $derived(
    Object.entries(effectiveBindings)
      .filter(([k, actorId]) => Boolean(k && actorId && actorNameById.has(actorId))),
  );

  const missingBound = $derived.by(() => {
    const res = analysis;
    if (!res?.ok) return [];
    const seen = new Set<string>([
      ...res.tokens.map((t) => `token:${t.id}`),
      ...res.heroPads.map((p) => `pad:${p.key}`),
    ]);
    return boundEntries
      .filter(([sourceKey]) => !seen.has(sourceKey))
      .map(([sourceKey, actorId]) => ({
        sourceKey,
        sourceLabel: sourceLabelOf(sourceKey),
        actorName: actorNameById.get(actorId) ?? '?',
      }));
  });

  const heroesList = $derived(
    actors
      .filter((a) => a.type === 'character' || a.alliance === 'party')
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  );

  $effect(() => {
    if (!cameraConfig && colsInput <= 0 && initialCols >= 4) colsInput = initialCols;
    if (!cameraConfig && rowsInput <= 0 && initialRows >= 4) rowsInput = initialRows;
  });

  $effect(() => {
    if (cameraConfig && !configSynced) {
      configSynced = true;
      sizeMode = cameraConfig.sizeMode;
      backgroundMode = cameraConfig.backgroundMode;
      intervalMs = cameraConfig.captureIntervalMs;
      missingFrames = cameraConfig.missingFramesToPark;
      autoGrid = cameraConfig.autoGrid;
      originCol = cameraConfig.gridOriginCol;
      originRow = cameraConfig.gridOriginRow;
      detectHeroPads = cameraConfig.detectHeroPads === true;
      enabledClassIcons = [...(cameraConfig.enabledClassIcons ?? [])];
      enabledEnemyIds = Array.isArray(cameraConfig.enabledEnemyIds) ? [...cameraConfig.enabledEnemyIds] : defaultEnabledEnemyIds();
      colsInput = cameraConfig.gridCols ?? 39;
      rowsInput = cameraConfig.gridRows ?? 27;
    }
  });

  let analysis = $state<FrameAnalysisResult | null>(null);
  let currentDataUrl: string | null = null;
  let currentFrameFromDisk = false;
  let currentImage: HTMLImageElement | null = null;
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let lastMirroredSeq = 0;

  // Очередь обработки: одновременно декодируется и анализируется только один кадр; промежуточные отбрасываются.
  let busy = false;
  let pendingDataUrl: { dataUrl: string; label: string; immediate: boolean; fromDisk: boolean } | null = null;
  let destroyed = false;

  const activeDevice = $derived(devices.find((d) => d.deviceId === selectedDeviceId) ?? devices[0] ?? null);

  function saveCalibration(next: Partial<Record<HeroPadKey, CalibratedPadColor>>): void {
    calibratedPads = next;
    try {
      localStorage.setItem(CAL_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    oncalibrationchanged?.();
  }

  function setDetectHeroPads(enabled: boolean): void {
    detectHeroPads = enabled;
    stabilizer.reset();
    try {
      localStorage.setItem(PADS_FLAG_KEY, enabled ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    onupdateconfig?.({ detectHeroPads: enabled });
    void runAnalysisOnCurrent(true);
  }

  function setEnabledClasses(next: string[]): void {
    const unique = [...new Set(next)];
    enabledClassIcons = unique;
    stabilizer.reset();
    try {
      localStorage.setItem(CLASSES_KEY, JSON.stringify(unique));
    } catch {
      // ignore storage errors
    }
    onupdateconfig?.({ enabledClassIcons: unique });
    void runAnalysisOnCurrent(true);
  }

  function toggleClassFilter(icon: string): void {
    if (enabledClassIcons.includes(icon)) {
      setEnabledClasses(enabledClassIcons.filter((c) => c !== icon));
    } else {
      setEnabledClasses([...enabledClassIcons, icon]);
    }
  }

  function startQuickCalibration(): void {
    if (!detectHeroPads) setDetectHeroPads(true);
    quickCalibrateActive = true;
    quickCalibrateIdx = 0;
    const first = CODEBOOK.heroPads[0];
    calibratingKey = first ? first.key : null;
  }

  function advanceQuickCalibration(): void {
    const nextIdx = quickCalibrateIdx + 1;
    if (nextIdx >= CODEBOOK.heroPads.length) {
      quickCalibrateActive = false;
      calibratingKey = null;
      statusNote = 'Калибровка всех 5 цветов под твою лампу завершена!';
      return;
    }
    quickCalibrateIdx = nextIdx;
    calibratingKey = CODEBOOK.heroPads[nextIdx]!.key;
  }

  function readPatchFromCanvas(canvas: HTMLCanvasElement, cx: number, cy: number, radiusPx = 5): FrameRgba | null {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx || canvas.width <= 0 || canvas.height <= 0) return null;
    const x0 = Math.max(0, Math.round(cx - radiusPx));
    const y0 = Math.max(0, Math.round(cy - radiusPx));
    const x1 = Math.min(canvas.width, Math.round(cx + radiusPx + 1));
    const y1 = Math.min(canvas.height, Math.round(cy + radiusPx + 1));
    const w = Math.max(1, x1 - x0);
    const h = Math.max(1, y1 - y0);
    const img = ctx.getImageData(x0, y0, w, h);
    return { width: w, height: h, data: img.data };
  }

  function autoCalibrateFromFound(): void {
    if (!detectHeroPads) setDetectHeroPads(true);
    if (!canvasEl || !analysis?.ok || analysis.heroPads.length === 0) {
      statusNote = 'Сначала получите кадр, где видны цветные подложки минек.';
      return;
    }
    const next: Partial<Record<HeroPadKey, CalibratedPadColor>> = { ...calibratedPads };
    let updated = 0;
    for (const pad of analysis.heroPads) {
      const px = viewMode === 'rectified' && analysis.rectified
        ? (pad.centerMm.x / analysis.fieldWidthMm) * analysis.rectified.width
        : pad.centerSrc.x;
      const py = viewMode === 'rectified' && analysis.rectified
        ? (pad.centerMm.y / analysis.fieldHeightMm) * analysis.rectified.height
        : pad.centerSrc.y;
      const patch = readPatchFromCanvas(canvasEl, px, py, 4);
      if (!patch) continue;
      next[pad.key] = sampleCalibratedPadColor(patch, patch.width / 2, patch.height / 2, 4);
      updated++;
    }
    saveCalibration(next);
    statusNote = `Автоматически уточнены оттенки для ${updated} найденных подложек.`;
    void runAnalysisOnCurrent(true);
  }

  function setHeroPadBinding(padKey: HeroPadKey, actorId: string): void {
    if (!cameraConfig || !onupdateconfig) return;
    const next = { ...cameraConfig.heroBindings };
    const key = `pad:${padKey}`;
    if (actorId) next[key] = actorId;
    else delete next[key];
    onupdateconfig({ heroBindings: next });
  }

  function decodeImage(dataUrl: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Не удалось прочитать изображение'));
      img.src = dataUrl;
    });
  }

  function currentFallbackArg(useFallback: boolean) {
    if (!useFallback || !localFallback) return null;
    if (localFallback.missedFrames >= 8 || Date.now() - localFallback.at >= 15_000) return null;
    return {
      mmToSrc: localFallback.mmToSrc,
      srcToMm: localFallback.srcToMm,
      fieldWidthMm: localFallback.fieldWidthMm,
      fieldHeightMm: localFallback.fieldHeightMm,
      cols: localFallback.cols,
      rows: localFallback.rows,
      corners: localFallback.corners,
    };
  }

  async function runAnalysisOnCurrent(immediate = false, forceRectified = false): Promise<FrameAnalysisResult | null> {
    if (!currentDataUrl || !vision) return null;
    const epoch = ++analysisEpoch;
    const allowedClasses = effectiveEnabledClassIcons({
      enabledClassIcons,
      heroBindings: cameraConfig?.heroBindings ?? {},
    });
    const boundTokenIds = Object.entries(effectiveBindings)
      .filter(([k, v]) => k.startsWith('token:') && Boolean(v))
      .map(([k]) => Number(k.slice('token:'.length)))
      .filter((id) => Number.isFinite(id));
    try {
      const raw = await vision.analyzeDataUrl(currentDataUrl, {
        cols: autoGrid ? null : colsInput >= 4 ? colsInput : null,
        rows: autoGrid ? null : rowsInput >= 4 ? rowsInput : null,
        calibratedPads,
        customTokens,
        fallbackHomography: immediate ? null : currentFallbackArg(true),
        detectPads: detectHeroPads,
        detectSizeMarkers: sizeMode === 'camera',
        enabledClassIcons: allowedClasses,
        enabledEnemyIds,
        boundTokenIds,
        includeRectified: forceRectified || viewMode === 'rectified',
        rectifiedMaxWidth: 1400,
      });
      if (destroyed || epoch !== analysisEpoch) return null;
      if (raw.ok && raw.cornersFound === 4 && raw.mmToSrc && raw.srcToMm) {
        localFallback = {
          mmToSrc: raw.mmToSrc,
          srcToMm: raw.srcToMm,
          fieldWidthMm: raw.fieldWidthMm,
          fieldHeightMm: raw.fieldHeightMm,
          cols: raw.cols,
          rows: raw.rows,
          corners: raw.corners,
          missedFrames: 0,
          at: Date.now(),
        };
      } else if (raw.usedFallbackHomography && localFallback) {
        localFallback.missedFrames++;
      } else if (!raw.ok && localFallback) {
        localFallback.missedFrames++;
        if (localFallback.missedFrames >= 8) localFallback = null;
      }
      if (immediate) {
        stabilizer.reset();
        analysis = raw;
      } else {
        analysis = stabilizer.update(raw);
      }
      if (autoGrid && analysis.ok) {
        colsInput = analysis.estimatedCols;
        rowsInput = analysis.estimatedRows;
      }
      if (statusNote === 'Распознаватель закрыт' || statusNote === 'Распознаватель уже закрыт' || statusNote === 'Выравниваю карту сверху…') {
        statusNote = '';
      }
      if (!currentFrameFromDisk && currentDataUrl && analysis) {
        onanalysis?.({ analysis, dataUrl: currentDataUrl });
      }
      drawOverlay();
      return analysis;
    } catch (err) {
      if (err instanceof VisionDisposedError) return null;
      if (!destroyed && epoch === analysisEpoch) {
        statusNote = (err as Error).message;
      }
      return null;
    }
  }

  async function processDataUrl(dataUrl: string, label: string, immediate = false, fromDisk = false): Promise<void> {
    if (busy) {
      pendingDataUrl = { dataUrl, label, immediate, fromDisk };
      return;
    }
    busy = true;
    try {
      const img = await decodeImage(dataUrl);
      if (destroyed) return;
      currentImage = img;
      currentDataUrl = dataUrl;
      currentFrameFromDisk = fromDisk;
      if (immediate) localFallback = null;
      frameInfo = `${label} · ${img.naturalWidth}×${img.naturalHeight}`;
      await runAnalysisOnCurrent(immediate);
    } catch (err) {
      if (err instanceof VisionDisposedError) return;
      statusNote = (err as Error).message;
    } finally {
      busy = false;
      if (pendingDataUrl && !destroyed) {
        const next = pendingDataUrl;
        pendingDataUrl = null;
        void processDataUrl(next.dataUrl, next.label, next.immediate, next.fromDisk);
      }
    }
  }

  function drawOverlay(): void {
    const canvas = canvasEl;
    const res = analysis;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (viewMode === 'rectified' && res?.rectified) {
      const rect = res.rectified;
      if (canvas.width !== rect.width) canvas.width = rect.width;
      if (canvas.height !== rect.height) canvas.height = rect.height;
      const imgData = new ImageData(new Uint8ClampedArray(rect.data), rect.width, rect.height);
      ctx.putImageData(imgData, 0, 0);

      const cellW = rect.width / res.cols;
      const cellH = rect.height / res.rows;
      const pxPerMmX = rect.width / res.fieldWidthMm;
      const pxPerMmY = rect.height / res.fieldHeightMm;

      // Ровная сетка
      ctx.save();
      ctx.strokeStyle = 'rgba(104, 240, 160, 0.45)';
      ctx.lineWidth = Math.max(1, Math.round(rect.width / 1000));
      for (let c = 0; c <= res.cols; c++) {
        const x = c * cellW;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, rect.height);
        ctx.stroke();
      }
      for (let r = 0; r <= res.rows; r++) {
        const y = r * cellH;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(rect.width, y);
        ctx.stroke();
      }
      ctx.restore();

      // Жетоны
      for (const tok of res.tokens) {
        const size = displaySizeForToken(tok);
        const orig = snapFootprintOrigin(tok.cellX, tok.cellY, size);
        const cx = tok.centerMm.x * pxPerMmX;
        const cy = tok.centerMm.y * pxPerMmY;

        if (size > 1) {
          ctx.save();
          ctx.strokeStyle = '#ffd166';
          ctx.fillStyle = 'rgba(255, 209, 102, 0.16)';
          ctx.lineWidth = 3;
          ctx.fillRect(orig.col * cellW, orig.row * cellH, size * cellW, size * cellH);
          ctx.strokeRect(orig.col * cellW, orig.row * cellH, size * cellW, size * cellH);
          ctx.restore();
        }
        ctx.save();
        ctx.strokeStyle = tok.hamming === 0 ? '#40f08c' : '#ffd166';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 12 * pxPerMmX, 0, Math.PI * 2);
        ctx.stroke();
        drawTag(ctx, cx, cy - 14 * pxPerMmY, `${tok.token.label}${size > 1 ? ` · ${size}×${size}` : ''} (${orig.col + 1},${orig.row + 1})`, tok.hamming === 0 ? '#0d3d24' : '#57400b');
        ctx.restore();
      }

      // Кольцевые наклейки-«бублики» на обводках
      for (const sm of res.sizeMarkers) {
        ctx.save();
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.arc(sm.centerMm.x * pxPerMmX, sm.centerMm.y * pxPerMmY, sm.outerRadiusMm * pxPerMmX, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // Цветные подложки минек
      for (const pad of res.heroPads) {
        const cx = pad.centerMm.x * pxPerMmX;
        const cy = pad.centerMm.y * pxPerMmY;
        const sz = 24.5 * pxPerMmX;
        ctx.save();
        ctx.strokeStyle = pad.hex;
        ctx.lineWidth = 4;
        ctx.strokeRect(cx - sz / 2, cy - sz / 2, sz, sz);
        drawTag(ctx, cx, cy - sz / 2 - 8, `${pad.label} (${pad.gridCol + 1},${pad.gridRow + 1})`, '#17211c');
        ctx.restore();
      }
      return;
    }

    // Режим «Кадр с камеры»
    if (!currentImage) {
      if (canvas.width !== 960) canvas.width = 960;
      if (canvas.height !== 540) canvas.height = 540;
      ctx.fillStyle = '#0c120e';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#7e8f84';
      ctx.font = '18px "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Ожидание кадра с телефона или выберите фото с диска…', canvas.width / 2, canvas.height / 2);
      return;
    }

    if (canvas.width !== currentImage.naturalWidth) canvas.width = currentImage.naturalWidth;
    if (canvas.height !== currentImage.naturalHeight) canvas.height = currentImage.naturalHeight;
    ctx.drawImage(currentImage, 0, 0);
    if (!res) return;

    const lineScale = Math.max(1.5, canvas.width / 960);

    // 1. Перспективная сетка, если все 4 уголка найдены
    if (res.mmToSrc && res.cols >= 4 && res.rows >= 4) {
      ctx.save();
      ctx.strokeStyle = 'rgba(72, 238, 145, 0.5)';
      ctx.lineWidth = lineScale * 0.9;
      for (let c = 0; c <= res.cols; c++) {
        const xmm = (c / res.cols) * res.fieldWidthMm;
        const p0 = applyHomography(res.mmToSrc, { x: xmm, y: 0 });
        const p1 = applyHomography(res.mmToSrc, { x: xmm, y: res.fieldHeightMm });
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      for (let r = 0; r <= res.rows; r++) {
        const ymm = (r / res.rows) * res.fieldHeightMm;
        const p0 = applyHomography(res.mmToSrc, { x: 0, y: ymm });
        const p1 = applyHomography(res.mmToSrc, { x: res.fieldWidthMm, y: ymm });
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Найденные угловые метки
    for (const cn of res.corners) {
      ctx.save();
      ctx.strokeStyle = cn.rotatedWarning ? '#ffd166' : '#3bf08a';
      ctx.lineWidth = lineScale * 1.8;
      ctx.beginPath();
      ctx.moveTo(cn.quadSrc[0].x, cn.quadSrc[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(cn.quadSrc[i]!.x, cn.quadSrc[i]!.y);
      ctx.closePath();
      ctx.stroke();
      // Крестик на вершине зелёного уголка-прицела
      ctx.strokeStyle = '#ffdf73';
      ctx.lineWidth = lineScale * 1.6;
      const cross = 10 * lineScale * 0.6;
      ctx.beginPath();
      ctx.moveTo(cn.aimerSrc.x - cross, cn.aimerSrc.y);
      ctx.lineTo(cn.aimerSrc.x + cross, cn.aimerSrc.y);
      ctx.moveTo(cn.aimerSrc.x, cn.aimerSrc.y - cross);
      ctx.lineTo(cn.aimerSrc.x, cn.aimerSrc.y + cross);
      ctx.stroke();
      drawTag(ctx, cn.centerSrc.x, cn.centerSrc.y, cn.label, cn.rotatedWarning ? '#664a08' : '#104c2a');
      ctx.restore();
    }

    // 3. Кольцевые наклейки-«бублики» на белых обводках
    if (res.mmToSrc) {
      for (const sm of res.sizeMarkers) {
        ctx.save();
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = lineScale * 1.4;
        ctx.setLineDash([lineScale * 4, lineScale * 3]);
        ctx.beginPath();
        const steps = 32;
        for (let i = 0; i <= steps; i++) {
          const a = (i * Math.PI * 2) / steps;
          const pt = applyHomography(res.mmToSrc, {
            x: sm.centerMm.x + Math.cos(a) * sm.outerRadiusMm,
            y: sm.centerMm.y + Math.sin(a) * sm.outerRadiusMm,
          });
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Жетоны 16-сегментных колец и footprint
    for (const tok of res.tokens) {
      const size = displaySizeForToken(tok);
      const orig = snapFootprintOrigin(tok.cellX, tok.cellY, size);

      if (size > 1 && res.mmToSrc) {
        const cellWmm = res.fieldWidthMm / res.cols;
        const cellHmm = res.fieldHeightMm / res.rows;
        const x0 = orig.col * cellWmm;
        const y0 = orig.row * cellHmm;
        const x1 = (orig.col + size) * cellWmm;
        const y1 = (orig.row + size) * cellHmm;
        const pts = [
          applyHomography(res.mmToSrc, { x: x0, y: y0 }),
          applyHomography(res.mmToSrc, { x: x1, y: y0 }),
          applyHomography(res.mmToSrc, { x: x1, y: y1 }),
          applyHomography(res.mmToSrc, { x: x0, y: y1 }),
        ];
        ctx.save();
        ctx.strokeStyle = '#ffd166';
        ctx.fillStyle = 'rgba(255, 209, 102, 0.14)';
        ctx.lineWidth = lineScale * 1.8;
        ctx.beginPath();
        ctx.moveTo(pts[0]!.x, pts[0]!.y);
        for (let i = 1; i < 4; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      }

      if (res.mmToSrc) {
        const rim = applyHomography(res.mmToSrc, { x: tok.centerMm.x + 12, y: tok.centerMm.y });
        const radPx = Math.hypot(rim.x - tok.centerSrc.x, rim.y - tok.centerSrc.y);
        ctx.save();
        ctx.strokeStyle = tok.hamming === 0 ? '#3bf08a' : '#ffd166';
        ctx.lineWidth = lineScale * 1.8;
        ctx.beginPath();
        ctx.arc(tok.centerSrc.x, tok.centerSrc.y, Math.max(10, radPx), 0, Math.PI * 2);
        ctx.stroke();
        drawTag(
          ctx,
          tok.centerSrc.x,
          tok.centerSrc.y - radPx - 10 * lineScale * 0.5,
          `${tok.token.label}${size > 1 ? ` · ${size}×${size}` : ''} (${orig.col + 1},${orig.row + 1})`,
          tok.hamming === 0 ? '#0d3d24' : '#57400b',
        );
        ctx.restore();
      }
    }

    // 5. Цветные подложки минек
    for (const pad of res.heroPads) {
      if (!res.mmToSrc) continue;
      const half = 12.25;
      const pts = [
        applyHomography(res.mmToSrc, { x: pad.centerMm.x - half, y: pad.centerMm.y - half }),
        applyHomography(res.mmToSrc, { x: pad.centerMm.x + half, y: pad.centerMm.y - half }),
        applyHomography(res.mmToSrc, { x: pad.centerMm.x + half, y: pad.centerMm.y + half }),
        applyHomography(res.mmToSrc, { x: pad.centerMm.x - half, y: pad.centerMm.y + half }),
      ];
      ctx.save();
      ctx.strokeStyle = pad.hex;
      ctx.lineWidth = lineScale * 2.2;
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i]!.x, pts[i]!.y);
      ctx.closePath();
      ctx.stroke();
      drawTag(ctx, pad.centerSrc.x, pad.centerSrc.y - 22 * lineScale * 0.5, `${pad.label} (${pad.gridCol + 1},${pad.gridRow + 1})`, '#17211c');
      ctx.restore();
    }
  }

  function drawTag(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, bg: string): void {
    const fontSize = Math.max(12, Math.round((canvasEl?.width ?? 1200) / 88));
    ctx.font = `600 ${fontSize}px "Segoe UI", sans-serif`;
    const padX = Math.round(fontSize * 0.45);
    const w = ctx.measureText(text).width + padX * 2;
    const h = fontSize + Math.round(fontSize * 0.45);
    ctx.fillStyle = bg;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.roundRect(x - w / 2, y - h / 2, w, h, 4);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.strokeStyle = 'rgba(224, 189, 106, 0.75)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f5f1e4';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  function onCanvasClick(event: MouseEvent): void {
    if (!calibratingKey || !canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    const px = ((event.clientX - rect.left) / rect.width) * canvasEl.width;
    const py = ((event.clientY - rect.top) / rect.height) * canvasEl.height;
    const patch = readPatchFromCanvas(canvasEl, px, py, 5);
    if (!patch) return;
    const sample = sampleCalibratedPadColor(patch, patch.width / 2, patch.height / 2, 5);
    const def = CODEBOOK.heroPads.find((p) => p.key === calibratingKey)!;
    saveCalibration({ ...calibratedPads, [calibratingKey]: sample });
    statusNote = `Цвет «${def.label}» откалиброван под лампу (H=${sample.h}°, S=${Math.round(sample.s * 100)}%, V=${Math.round(sample.v * 100)}%).`;
    if (quickCalibrateActive) {
      advanceQuickCalibration();
    } else {
      calibratingKey = null;
    }
    void runAnalysisOnCurrent(true);
  }

  async function controlPhone(mode: 'capture' | 'paused', requestShot = false): Promise<void> {
    if (!activeDevice) return;
    await window.lodge.cameraControl({
      deviceId: activeDevice.deviceId,
      mode,
      intervalMs: Math.max(800, Math.min(5000, Number(intervalMs) || 1500)),
      maxSide: 1920,
      requestShot,
    });
    if (requestShot) {
      frozen = false;
      stabilizer.reset();
      statusNote = 'Запрошен снимок с телефона…';
    }
  }

  async function playerStart(): Promise<void> {
    if (!activeDevice) return;
    frozen = false;
    stabilizer.reset();
    if (oncaptureaction) {
      oncaptureaction({ type: 'start-capture' });
    } else {
      localCaptureState = 'capturing';
      await controlPhone('capture');
    }
  }

  async function playerPause(): Promise<void> {
    if (!activeDevice) return;
    frozen = true;
    if (oncaptureaction) {
      oncaptureaction({ type: 'pause-capture' });
    } else {
      localCaptureState = 'paused';
      await controlPhone('paused');
    }
  }

  async function playerStop(): Promise<void> {
    if (!activeDevice) return;
    frozen = false;
    stabilizer.reset();
    if (oncaptureaction) {
      oncaptureaction({ type: 'stop-capture' });
    } else {
      localCaptureState = 'stopped';
      await controlPhone('paused');
    }
  }

  async function onIntervalChange(nextMs: number): Promise<void> {
    intervalMs = nextMs;
    onupdateconfig?.({ captureIntervalMs: nextMs });
    if (oncaptureaction) {
      oncaptureaction({ type: 'set-interval', intervalMs: nextMs });
    } else if (localCaptureState === 'capturing' && activeDevice) {
      await controlPhone('capture');
    }
  }

  async function shootSingleShot(): Promise<void> {
    if (!activeDevice) return;
    frozen = false;
    stabilizer.reset();
    statusNote = 'Запрошен снимок с телефона…';
    if (oncaptureaction) {
      oncaptureaction({ type: 'request-shot' });
    } else {
      await controlPhone(activeDevice.mode ?? 'paused', true);
    }
  }

  async function loadPhotoFromDisk(): Promise<void> {
    const res = await window.lodge.cameraLoadFile();
    if (!res.ok) {
      if (!res.canceled && res.error) statusNote = res.error;
      return;
    }
    if (res.dataUrl) {
      frozen = true;
      statusNote = '';
      await processDataUrl(res.dataUrl, res.name ?? 'Фото с диска', true, true);
    }
  }

  function saveAnnotatedPng(): void {
    if (!canvasEl) return;
    const link = document.createElement('a');
    link.download = `proverka-metok-${Date.now()}.png`;
    link.href = canvasEl.toDataURL('image/png');
    link.click();
  }

  async function switchViewMode(nextMode: 'raw' | 'rectified'): Promise<void> {
    viewMode = nextMode;
    if (nextMode === 'rectified' && currentDataUrl && (!analysis?.rectified || !analysis.ok)) {
      statusNote = 'Выравниваю карту сверху…';
      const res = await runAnalysisOnCurrent(true, true);
      if (res?.ok && res.rectified) statusNote = '';
    } else {
      drawOverlay();
    }
  }

  async function applyAsMapBackground(): Promise<void> {
    if (!onapplybackground || !analysis?.ok) return;
    applyingBg = true;
    try {
      let targetRes: FrameAnalysisResult | null = analysis;
      if (!targetRes.rectified) {
        if (!currentDataUrl || !vision) {
          statusNote = 'Нет готового кадра для выравнивания.';
          return;
        }
        const allowedClasses = effectiveEnabledClassIcons({
          enabledClassIcons,
          heroBindings: cameraConfig?.heroBindings ?? {},
        });
        const boundTokenIds = Object.entries(effectiveBindings)
          .filter(([k, v]) => k.startsWith('token:') && Boolean(v))
          .map(([k]) => Number(k.slice('token:'.length)))
          .filter((id) => Number.isFinite(id));
        targetRes = await vision.analyzeDataUrl(currentDataUrl, {
          cols: autoGrid ? null : colsInput >= 4 ? colsInput : null,
          rows: autoGrid ? null : rowsInput >= 4 ? rowsInput : null,
          calibratedPads,
          customTokens,
          fallbackHomography: currentFallbackArg(true),
          detectPads: detectHeroPads,
          detectSizeMarkers: sizeMode === 'camera',
          enabledClassIcons: allowedClasses,
          enabledEnemyIds,
          boundTokenIds,
          includeRectified: true,
          rectifiedMaxWidth: 1400,
        });
        if (!destroyed && targetRes.ok && targetRes.rectified) {
          analysis = targetRes;
          if (!currentFrameFromDisk) {
            onanalysis?.({ analysis: targetRes, dataUrl: currentDataUrl });
          }
        }
      }
      if (!targetRes?.ok || !targetRes.rectified) {
        statusNote = targetRes?.warnings[0] ?? 'Не удалось выровнять карту — проверь, что видны все 4 уголка.';
        return;
      }
      const rect = targetRes.rectified;
      const off = document.createElement('canvas');
      off.width = rect.width;
      off.height = rect.height;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rect.data), rect.width, rect.height), 0, 0);
      const dataUrl = off.toDataURL('image/jpeg', 0.9);
      await onapplybackground({
        dataUrl,
        width: rect.width,
        height: rect.height,
        cell: rect.width / targetRes.cols,
        cols: targetRes.cols,
        rows: targetRes.rows,
      });
      statusNote = `Выровненный фон ${targetRes.cols}×${targetRes.rows} применён к карте.`;
    } catch (err) {
      if (err instanceof VisionDisposedError) return;
      statusNote = (err as Error).message;
    } finally {
      applyingBg = false;
    }
  }

  onMount(() => {
    destroyed = false;
    vision = new VisionClient();
    if (initialTab === 'calibrate') {
      startQuickCalibration();
    }
    if (liveFrameDataUrl && liveAnalysis) {
      currentDataUrl = liveFrameDataUrl;
      currentFrameFromDisk = false;
      analysis = liveAnalysis;
      lastMirroredSeq = liveSeq ?? 0;
      frameInfo = 'Последний кадр с камеры';
      void decodeImage(liveFrameDataUrl)
        .then((img) => {
          if (destroyed || currentDataUrl !== liveFrameDataUrl) return;
          currentImage = img;
          frameInfo = `Камера · ${img.naturalWidth}×${img.naturalHeight}`;
          drawOverlay();
        })
        .catch(() => undefined);
    }
    void window.lodge.customMarkersList().then((list) => {
      if (!destroyed) customTokens = list;
    });
    const stopMarkers = window.lodge.onCustomMarkers((list) => {
      customTokens = list;
      void runAnalysisOnCurrent(true);
    });
    const stopDevices = window.lodge.onCameraDevices((list) => {
      devices = list;
      if (!selectedDeviceId && list[0]) selectedDeviceId = list[0].deviceId;
      if (!oncaptureaction) {
        const cur = list.find((d) => d.deviceId === selectedDeviceId) ?? list[0];
        if (!cur) localCaptureState = 'stopped';
        else if (cur.mode === 'capture') localCaptureState = 'capturing';
        else if (localCaptureState === 'capturing') localCaptureState = 'paused';
      }
    });
    void window.lodge.cameraDevices().then((list) => {
      if (destroyed) return;
      devices = list;
      if (!selectedDeviceId && list[0]) selectedDeviceId = list[0].deviceId;
      if (!oncaptureaction) {
        const cur = list.find((d) => d.deviceId === selectedDeviceId) ?? list[0];
        localCaptureState = cur?.mode === 'capture' ? 'capturing' : 'stopped';
      }
    });
    const stopFrames = window.lodge.onCameraFrame((frame: CameraFrameEvent) => {
      if (frozen) return;
      if (selectedDeviceId && frame.deviceId !== selectedDeviceId) return;
      if (!selectedDeviceId) selectedDeviceId = frame.deviceId;
      // Когда открыто из главного окна и идёт живой захват,
      // единственным источником обновления является liveSeq — без гонки с onCameraFrame.
      if (hasExternalRuntime && (capturing || effectiveCaptureState === 'capturing')) {
        return;
      }
      void processDataUrl(frame.dataUrl, `${frame.deviceName} #${frame.seq}`, false, false);
    });
    return () => {
      destroyed = true;
      vision?.dispose();
      vision = null;
      stopMarkers();
      stopDevices();
      stopFrames();
    };
  });

  // Зеркалируем свежий анализ из единого контроллера главного окна без запуска второго воркера.
  $effect(() => {
    const seq = liveSeq ?? 0;
    const extAnalysis = liveAnalysis;
    const extUrl = liveFrameDataUrl;
    if (!hasExternalRuntime || seq <= 0 || seq === lastMirroredSeq) return;
    lastMirroredSeq = seq;
    if (frozen || !extAnalysis || !extUrl) return;
    untrack(() => {
      if (viewMode === 'rectified') {
        if (currentDataUrl === extUrl && ((analysis?.ok && analysis?.rectified) || busy)) {
          return;
        }
        void processDataUrl(extUrl, 'Камера', false, false);
        return;
      }
      currentFrameFromDisk = false;
      currentDataUrl = extUrl;
      analysis = extAnalysis;
      void decodeImage(extUrl)
        .then((img) => {
          if (destroyed || currentDataUrl !== extUrl) return;
          currentImage = img;
          frameInfo = `Камера · ${img.naturalWidth}×${img.naturalHeight}`;
          drawOverlay();
        })
        .catch(() => undefined);
    });
  });

  // Перерисовка при смене режима отображения, размера, привязок или анализа
  $effect(() => {
    void canvasEl;
    void viewMode;
    void sizeMode;
    void analysis;
    void effectiveBindings;
    void sceneTokens;
    drawOverlay();
  });

  function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      if (calibratingKey) calibratingKey = null;
      else onclose();
    }
  }
</script>

<svelte:window onkeydown={onKeydown} />

<div class="cam-shade" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="cam-modal" role="dialog" aria-label="Камера карты и проверка меток">
    <div class="cam-head">
      <div class="head-left">
        <h3>Камера карты и проверка меток</h3>
        {#if frameInfo}<span class="dim small">{frameInfo}</span>{/if}
      </div>
      <div class="head-actions">
        {#if devices.length > 0}
          <select class="dev-select" bind:value={selectedDeviceId} onchange={() => (localFallback = null)}>
            {#each devices as dev (dev.deviceId)}
              <option value={dev.deviceId}>📱 {dev.deviceName}</option>
            {/each}
          </select>
          <button class="small primary" onclick={() => void shootSingleShot()}>Снять кадр</button>
        {/if}
        <button class="small" onclick={() => void loadPhotoFromDisk()}>Фото с диска…</button>
        <button class="plain close-btn" onclick={onclose} title="Закрыть (Esc)">✕</button>
      </div>
    </div>

    <div class="cam-body">
      <div class="cam-stage">
        <div class="view-bar">
          <button class="small" class:active={viewMode === 'raw'} onclick={() => void switchViewMode('raw')}>Кадр с камеры</button>
          <button class="small" class:active={viewMode === 'rectified'} disabled={!analysis?.ok} onclick={() => void switchViewMode('rectified')}>
            Выровненная карта сверху
          </button>
          <span class="spacer"></span>
          <button class="small" disabled={!analysis} onclick={saveAnnotatedPng}>Сохранить снимок PNG</button>
          {#if onopenbind}
            <button class="small" onclick={onopenbind}>Привязать жетоны</button>
          {/if}
          {#if onopenmarkergen}
            <button class="small" onclick={onopenmarkergen}>Метки PDF</button>
          {/if}
          {#if onapplybackground && backgroundMode === 'camera'}
            <button class="small primary" disabled={!analysis?.ok || applyingBg} onclick={() => void applyAsMapBackground()}>
              {applyingBg ? 'Применяю…' : 'Снять фон со штатива'}
            </button>
          {/if}
        </div>

        <div class="canvas-wrap" class:calibrating={Boolean(calibratingKey)}>
          <canvas bind:this={canvasEl} onclick={onCanvasClick}></canvas>
          {#if calibratingKey}
            <div class="cal-banner">
              {#if quickCalibrateActive}
                Шаг {quickCalibrateIdx + 1}/5: нажми на цветной уголок «{CODEBOOK.heroPads.find((p) => p.key === calibratingKey)?.label}»
                <button class="small" style="margin-left:8px" onclick={advanceQuickCalibration}>Пропустить</button>
              {:else}
                Нажми прямо на цветной уголок «{CODEBOOK.heroPads.find((p) => p.key === calibratingKey)?.label}» на кадре (Esc — отмена)
              {/if}
            </div>
          {/if}
        </div>

        {#if statusNote}
          <div class="status-note">{statusNote}</div>
        {/if}
      </div>

      <aside class="cam-side">
        <section class="card summary">
          <h4>Распознано</h4>
          {#if !analysis}
            <p class="dim small">Пока нет кадра. Включи «Режим камеры карты» в Путеискателе (вкладка «Связь») или открой фото с диска.</p>
          {:else}
            <div class="metric" class:good={analysis.cornersFound === 4} class:bad={analysis.cornersFound < 4}>
              Углы карты: <b>{analysis.cornersFound} / 4</b>
              <span class="dim small">
                ({analysis.corners.map((c) => c.label).join(', ') || 'нет'})
              </span>
            </div>

            {#each analysis.warnings as w, i (i)}
              <div class="warn-box">{w}</div>
            {/each}

            {#if analysis.tokens.length > 0}
              <div class="sub">Жетоны ({analysis.tokens.length}):</div>
              <ul class="found-list">
                {#each analysis.tokens as tok (tok.id)}
                  {@const sz = displaySizeForToken(tok)}
                  {@const orig = snapFootprintOrigin(tok.cellX, tok.cellY, sz)}
                  {@const boundId = effectiveBindings[`token:${tok.id}`]}
                  {@const boundName = boundId ? actorNameById.get(boundId) : null}
                  <li>
                    <span class="name" title={boundName ? `${tok.token.label} → ${boundName}` : tok.token.label}>
                      {tok.token.label}{#if boundName}<span class="bound-to"> → {boundName}</span>{/if}
                    </span>
                    <span class="tag">{orig.col + 1},{orig.row + 1}</span>
                    {#if sz > 1}<span class="tag gold">{sz}×{sz}</span>{/if}
                    <span class="dim small" title="0 — идеально, 1 — исправлена ошибка от блика">{tok.hamming === 0 ? '100%' : 'испр.'}</span>
                  </li>
                {/each}
              </ul>
            {:else if analysis.ok}
              <p class="dim small">Жетоны в кадре не найдены.</p>
            {/if}

            {#if analysis.sizeMarkers.length > 0}
              <div class="sub">Метки обводок ({analysis.sizeMarkers.length}):</div>
              <div class="dim small">
                {analysis.sizeMarkers.map((m) => m.label).join(', ')}
              </div>
            {/if}

            {#if analysis.heroPads.length > 0}
              <div class="sub">Подложки минек ({analysis.heroPads.length}):</div>
              <ul class="found-list">
                {#each analysis.heroPads as pad (pad.key)}
                  {@const boundId = effectiveBindings[`pad:${pad.key}`]}
                  {@const boundName = boundId ? actorNameById.get(boundId) : null}
                  <li>
                    <span class="swatch inline" style="background:{pad.hex}"></span>
                    <span class="name" title={boundName ? `${pad.label} → ${boundName}` : pad.label}>
                      {pad.label}{#if boundName}<span class="bound-to"> → {boundName}</span>{/if}
                    </span>
                    <span class="tag">{pad.gridCol + 1},{pad.gridRow + 1}</span>
                    <span class="dim small">{pad.cornerHits} угл.</span>
                  </li>
                {/each}
              </ul>
            {/if}

            {#if analysis.ok && boundEntries.length > 0}
              {#if missingBound.length > 0}
                <div class="sub missing-sub">Не видны в кадре ({missingBound.length}):</div>
                <ul class="found-list missing-list">
                  {#each missingBound as miss (miss.sourceKey)}
                    <li>
                      <span class="name">{miss.sourceLabel}<span class="bound-to"> → {miss.actorName}</span></span>
                      <span class="tag warn-tag">нет</span>
                    </li>
                  {/each}
                </ul>
              {:else}
                <div class="all-found small">Все привязанные ({boundEntries.length}) в кадре ✓</div>
              {/if}
            {/if}
          {/if}
        </section>

        <section class="card">
          <h4>Боевой захват</h4>
          <div class="player-row">
            <button
              class="small"
              class:primary={effectiveCaptureState !== 'capturing'}
              class:active={effectiveCaptureState === 'capturing'}
              disabled={devices.length === 0}
              onclick={() => void playerStart()}
            >▶ Захват</button>
            <button
              class="small"
              class:active={effectiveCaptureState === 'paused'}
              disabled={devices.length === 0}
              onclick={() => void playerPause()}
            >⏸ Пауза</button>
            <button
              class="small"
              class:active={effectiveCaptureState === 'stopped'}
              disabled={devices.length === 0}
              onclick={() => void playerStop()}
            >⏹ Стоп</button>
          </div>
          {#if devices.length === 0}
            <p class="dim small">Подключите телефон в режиме камеры</p>
          {/if}
          <div class="grid-inputs">
            <label>
              Задержка
              <select value={intervalMs} onchange={(e) => void onIntervalChange(Number(e.currentTarget.value))}>
                <option value={1000}>1 с</option>
                <option value={1500}>1,5 с</option>
                <option value={2000}>2 с</option>
                <option value={3000}>3 с</option>
              </select>
            </label>
            {#if onupdateconfig}
              <label>
                Уход за край
                <select bind:value={missingFrames} onchange={() => onupdateconfig?.({ missingFramesToPark: Number(missingFrames) })}>
                  <option value={2}>2 кадра</option>
                  <option value={3}>3 кадра</option>
                  <option value={4}>4 кадра</option>
                </select>
              </label>
            {/if}
          </div>
        </section>

        <section class="card">
          <h4>Режим фона и сетка</h4>
          <div class="mode-row">
            <button
              class="small"
              class:active={backgroundMode === 'camera'}
              onclick={() => { backgroundMode = 'camera'; onupdateconfig?.({ backgroundMode: 'camera' }); }}
            >Фон со штатива</button>
            <button
              class="small"
              class:active={backgroundMode === 'existing'}
              onclick={() => { backgroundMode = 'existing'; onupdateconfig?.({ backgroundMode: 'existing' }); }}
            >Текущая карта</button>
          </div>
          <label class="check">
            <input type="checkbox" bind:checked={autoGrid} onchange={() => { onupdateconfig?.({ autoGrid }); void runAnalysisOnCurrent(true); }} />
            <span>Определять число клеток автоматически</span>
          </label>
          <div class="grid-inputs">
            <label>Ширина <input type="number" min="4" max="100" bind:value={colsInput} disabled={autoGrid} onchange={() => { onupdateconfig?.({ gridCols: colsInput }); void runAnalysisOnCurrent(true); }} /></label>
            <label>Высота <input type="number" min="4" max="100" bind:value={rowsInput} disabled={autoGrid} onchange={() => { onupdateconfig?.({ gridRows: rowsInput }); void runAnalysisOnCurrent(true); }} /></label>
          </div>
          {#if backgroundMode === 'existing'}
            <div class="grid-inputs">
              <label>Сдвиг X <input type="number" min="0" max="100" bind:value={originCol} onchange={() => onupdateconfig?.({ gridOriginCol: originCol })} /></label>
              <label>Сдвиг Y <input type="number" min="0" max="100" bind:value={originRow} onchange={() => onupdateconfig?.({ gridOriginRow: originRow })} /></label>
            </div>
            {#if initialCols >= 4 && initialRows >= 4}
              <button class="small plain" onclick={() => { autoGrid = false; colsInput = initialCols; rowsInput = initialRows; onupdateconfig?.({ autoGrid: false, gridCols: initialCols, gridRows: initialRows }); void runAnalysisOnCurrent(true); }}>
                Взять размер карты ({initialCols} × {initialRows})
              </button>
            {/if}
          {/if}
          {#if analysis?.ok}
            <div class="dim small">
              Автооценка по уголкам: <b>{analysis.estimatedCols} × {analysis.estimatedRows}</b> кл. · {analysis.elapsedMs} мс
            </div>
          {/if}
        </section>

        <section class="card">
          <h4>Крупные существа (обводки)</h4>
          <div class="mode-row">
            <button
              class="small"
              class:active={sizeMode === 'lodge'}
              onclick={() => {
                sizeMode = 'lodge';
                stabilizer.reset();
                onupdateconfig?.({ sizeMode: 'lodge' });
                void runAnalysisOnCurrent(true);
              }}
            >По Ложе</button>
            <button
              class="small"
              class:active={sizeMode === 'camera'}
              onclick={() => {
                sizeMode = 'camera';
                stabilizer.reset();
                onupdateconfig?.({ sizeMode: 'camera' });
                void runAnalysisOnCurrent(true);
              }}
            >По камере</button>
          </div>
          {#if sizeMode === 'lodge'}
            <p class="dim small">Поиск наклеек обводок выключен — размер берётся строго из карточки существа в Ложе.</p>
          {:else}
            <p class="dim small">Размер берётся строго с кольцевых наклеек-«бубликов» на обводках (без обводки — 1×1).</p>
          {/if}
        </section>

        <section class="card">
          <h4>Наборы врагов на столе</h4>
          <div class="cls-quick">
            <button class="small primary" onclick={() => setEnabledEnemies(defaultEnabledEnemyIds())}>Черепа и гули</button>
            <button class="small" onclick={() => setEnabledEnemies([...defaultEnabledEnemyIds(), 14])}>Все основные</button>
            <button class="small plain" onclick={() => setEnabledEnemies([])}>Ни одного</button>
          </div>
          <div class="enemy-groups">
            {#each coreEnemyGroups as grp (grp.key)}
              <div class="enemy-row">
                <label class="enemy-check">
                  <input
                    type="checkbox"
                    checked={isGroupAllEnabled(grp)}
                    indeterminate={isGroupSomeEnabled(grp)}
                    onchange={() => toggleEnemyGroup(grp)}
                  />
                  <span>{grp.label}</span>
                </label>
                {#if grp.tokens.length > 1}
                  <div class="enemy-nums">
                    {#each grp.tokens as tok (tok.id)}
                      <button
                        type="button"
                        class="num-chip"
                        class:active={enabledEnemyIds.includes(tok.id)}
                        onclick={() => toggleEnemyToken(tok.id)}
                        title={tok.label}
                      >{tok.number ?? tok.short}</button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          </div>
          {#if extraEnemyGroups.length > 0}
            <details class="cls-details">
              <summary class="small">Дополнительные наборы ({extraEnemyGroups.length})</summary>
              <div class="enemy-groups" style="margin-top:6px">
                {#each extraEnemyGroups as grp (grp.key)}
                  <div class="enemy-row">
                    <label class="enemy-check">
                      <input
                        type="checkbox"
                        checked={isGroupAllEnabled(grp)}
                        indeterminate={isGroupSomeEnabled(grp)}
                        onchange={() => toggleEnemyGroup(grp)}
                      />
                      <span>{grp.label}</span>
                    </label>
                    {#if grp.tokens.length > 1}
                      <div class="enemy-nums">
                        {#each grp.tokens as tok (tok.id)}
                          <button
                            type="button"
                            class="num-chip"
                            class:active={enabledEnemyIds.includes(tok.id)}
                            onclick={() => toggleEnemyToken(tok.id)}
                            title={tok.label}
                          >{tok.number ?? tok.short}</button>
                        {/each}
                      </div>
                    {/if}
                    <button
                      type="button"
                      class="plain small del-set-btn"
                      title="Удалить набор «{grp.label}» из памяти Ложи"
                      onclick={() => void removeCustomEnemyGroup(grp)}
                    >✕</button>
                  </div>
                {/each}
              </div>
            </details>
          {/if}
        </section>

        <section class="card">
          <h4>Классы героев на столе ({enabledClassIcons.length} / {ALL_CLASS_TOKENS.length})</h4>
          <p class="dim small">Выбери только те классы, что реально лежат на столе — ложных срабатываний не будет.</p>
          <div class="cls-quick">
            {#if heroesList.length > 0}
              <button class="small primary" onclick={() => setEnabledClasses(matchPartyClassIcons(actors))}>Классы партии</button>
            {/if}
            <button class="small" onclick={() => setEnabledClasses(CORE_CLASS_TOKENS.map((t) => t.icon))}>Основные 20</button>
            <button class="small" onclick={() => setEnabledClasses(ALL_CLASS_TOKENS.map((t) => t.icon))}>Все 30</button>
            <button class="small plain" onclick={() => setEnabledClasses([])}>Ни одного</button>
          </div>
          <details class="cls-details">
            <summary class="small">Выбрать вручную ({enabledClassIcons.length})</summary>
            <div class="cls-grid">
              {#each ALL_CLASS_TOKENS as cls (cls.icon)}
                <button
                  type="button"
                  class="cls-chip"
                  class:active={enabledClassIcons.includes(cls.icon)}
                  onclick={() => toggleClassFilter(cls.icon)}
                >{cls.short} · {cls.label}</button>
              {/each}
            </div>
          </details>
        </section>

        <section class="card">
          <h4>Цвета подложек минек (5 сек)</h4>
          <label class="check">
            <input type="checkbox" checked={detectHeroPads} onchange={(e) => setDetectHeroPads(e.currentTarget.checked)} />
            <span>Искать цветные подложки минек</span>
          </label>
          {#if !detectHeroPads}
            <p class="dim small">Выключено — нарисованные маркером реки и линии не определяются как герои.</p>
          {/if}
          <div class="mode-row">
            <button class="small primary" onclick={startQuickCalibration}>Калибровать все 5</button>
            <button class="small" onclick={autoCalibrateFromFound}>Авто по кадру</button>
          </div>
          <p class="dim small">Выбери цвет и кликни по уголку подложки на кадре — запомнит оттенок под твою лампу.</p>
          <div class="pad-btns">
            {#each CODEBOOK.heroPads as pad (pad.key)}
              <div class="pad-row-item">
                <button
                  class="pad-btn"
                  class:active={calibratingKey === pad.key}
                  onclick={() => {
                    if (!detectHeroPads) setDetectHeroPads(true);
                    quickCalibrateActive = false;
                    calibratingKey = calibratingKey === pad.key ? null : pad.key;
                  }}
                >
                  <span class="swatch" style="background:{pad.hex}"></span>
                  <span>{pad.label}</span>
                  {#if calibratedPads[pad.key]}<span class="cal-mark">✓</span>{/if}
                </button>
                {#if heroesList.length > 0 && cameraConfig && onupdateconfig}
                  <select
                    class="pad-hero-select"
                    value={cameraConfig.heroBindings[`pad:${pad.key}`] ?? ''}
                    onchange={(e) => setHeroPadBinding(pad.key, e.currentTarget.value)}
                    title="Герой кампании на этой цветной подложке"
                  >
                    <option value="">— герой —</option>
                    {#each heroesList as h (h.id)}
                      <option value={h.id}>{h.name}</option>
                    {/each}
                  </select>
                {/if}
              </div>
            {/each}
          </div>
          {#if Object.keys(calibratedPads).length > 0}
            <button class="plain small" onclick={() => { saveCalibration({}); statusNote = 'Цвета подложек сброшены к стандартным.'; void runAnalysisOnCurrent(true); }}>
              Сбросить цвета
            </button>
          {/if}
        </section>
      </aside>
    </div>
  </div>
</div>

<style>
  .cam-shade {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(0, 0, 0, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .cam-modal {
    width: min(1420px, 98vw);
    height: min(920px, 94vh);
    background: var(--bg);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.75);
  }

  .cam-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line-strong);
    flex-wrap: wrap;
  }

  .head-left {
    display: flex;
    align-items: baseline;
    gap: 10px;
  }

  .head-left h3 {
    margin: 0;
    font-size: 16px;
    color: var(--gold-bright);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dev-select {
    max-width: 190px;
    padding: 4px 8px;
  }

  .close-btn {
    font-size: 18px;
    padding: 2px 8px;
  }

  .cam-body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 290px;
  }

  .cam-stage {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: #080c09;
  }

  .view-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 12px;
    border-bottom: 1px solid var(--line);
    background: var(--bg);
  }

  .spacer {
    flex: 1;
  }

  .canvas-wrap {
    position: relative;
    flex: 1;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 8px;
    overflow: hidden;
  }

  .canvas-wrap.calibrating canvas {
    cursor: crosshair;
  }

  canvas {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    background: #0b100c;
  }

  .cal-banner {
    position: absolute;
    bottom: 16px;
    left: 50%;
    transform: translateX(-50%);
    padding: 8px 14px;
    border-radius: 8px;
    background: rgba(15, 61, 38, 0.95);
    border: 1px solid var(--gold);
    color: #f6f2e6;
    font-size: 13px;
  }

  .status-note {
    padding: 6px 12px;
    background: rgba(34, 126, 78, 0.16);
    border-top: 1px solid var(--line);
    font-size: 12px;
    color: var(--gold-bright);
  }

  .cam-side {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-left: 1px solid var(--line-strong);
    background: var(--bg);
    overflow-y: auto;
  }

  .card {
    background: var(--bg-raised);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 9px 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .card h4 {
    margin: 0;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
  }

  .grid-inputs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .grid-inputs label {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 11px;
    color: var(--text-dim);
  }

  .grid-inputs input {
    width: 100%;
    padding: 4px 6px;
  }

  .mode-row {
    display: flex;
    gap: 4px;
  }

  .mode-row button {
    flex: 1;
  }

  button.active {
    border-color: var(--gold-bright);
    color: var(--gold-bright);
    background: rgba(224, 189, 106, 0.14);
  }

  .pad-btns {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .cls-quick {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .cls-details summary {
    cursor: pointer;
    color: var(--text-dim);
    user-select: none;
  }

  .cls-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
    max-height: 170px;
    overflow-y: auto;
  }

  .cls-chip {
    padding: 3px 6px;
    font-size: 10.5px;
    border-radius: 99px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text-dim);
  }

  .cls-chip.active {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 16%, var(--bg-panel));
    color: var(--text);
  }

  .enemy-groups {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .enemy-row {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    padding: 3px 5px;
    border-radius: 5px;
    background: var(--bg-inset);
  }

  .enemy-check {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11.5px;
    min-width: 72px;
    cursor: pointer;
  }

  .enemy-nums {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
    flex: 1;
  }

  .num-chip {
    padding: 1px 5px;
    min-width: 19px;
    font-size: 10.5px;
    line-height: 1.35;
    border-radius: 4px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text-dim);
  }

  .num-chip.active {
    border-color: var(--gold);
    background: rgba(224, 189, 106, 0.22);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .del-set-btn {
    margin-left: auto;
    padding: 0 4px;
    font-size: 11px;
    color: var(--text-dim);
  }

  .del-set-btn:hover {
    color: var(--bad);
  }

  .pad-row-item {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    align-items: center;
  }

  .pad-hero-select {
    width: 100%;
    padding: 3px 5px;
    font-size: 11px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 4px;
    color: var(--text);
  }

  .pad-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 7px;
    font-size: 11px;
    text-align: left;
  }

  .swatch {
    width: 11px;
    height: 11px;
    border-radius: 3px;
    flex: none;
    border: 1px solid rgba(255, 255, 255, 0.35);
  }

  .swatch.inline {
    display: inline-block;
  }

  .cal-mark {
    margin-left: auto;
    color: var(--good);
  }

  .player-row {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 4px;
  }

  .summary {
    max-height: 310px;
    overflow-y: auto;
    flex: none;
  }

  .bound-to {
    color: var(--gold-bright);
    font-size: 11px;
  }

  .missing-sub {
    color: #f4a482;
  }

  .missing-list li {
    background: rgba(200, 70, 58, 0.14);
    border: 1px solid rgba(200, 70, 58, 0.35);
  }

  .warn-tag {
    border-color: rgba(200, 70, 58, 0.55);
    color: #f4a482;
  }

  .all-found {
    color: var(--good);
    padding: 3px 0;
  }

  .metric {
    font-size: 13px;
  }

  .metric.good {
    color: var(--good);
  }

  .metric.bad {
    color: var(--warn);
  }

  .warn-box {
    padding: 6px 8px;
    border-radius: 5px;
    background: rgba(196, 130, 30, 0.18);
    border: 1px solid rgba(196, 130, 30, 0.45);
    font-size: 11px;
    color: #f4d38c;
  }

  .sub {
    font-size: 11px;
    color: var(--text-dim);
    margin-top: 4px;
    font-weight: 600;
  }

  .found-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
  }

  .found-list li {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 3px 6px;
    border-radius: 4px;
    background: rgba(255, 255, 255, 0.03);
  }

  .found-list .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .tag {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
  }

  .tag.gold {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 11px;
  }
</style>
