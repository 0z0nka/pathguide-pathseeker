<script lang="ts">
  import { iconUrl } from '@lodge/ui';
  import {
    GRID,
    actionsForMovement,
    coneApex,
    coneDirectionToward,
    hypotenuseDistance,
    pathDistance,
    rectDistance,
    rectInSquares,
    shortestGridPath,
    snapToHalf,
    snapToVertex,
    squareAt,
    squareRect,
    templateSquares,
    upsertTrailHistory,
    type MapTrailEntry,
    type MapTrailSettings,
    type Point,
    type Rect,
    type Square,
    type TemplateShape,
  } from '@lodge/core/map';
  import type { ActorSummary, CameraLiveAction, CameraLiveSnapshot, CampaignCameraConfig, EncounterView, MapAuraPrompt, PendingTemplate, SceneBrief, SceneCommand, SceneResult, SceneView, TemplateData, TokenView } from '../../shared/types';
  import MapAlignDialog from './MapAlignDialog.svelte';
  import MapCameraDialog from './MapCameraDialog.svelte';
  import MarkerGeneratorDialog from './MarkerGeneratorDialog.svelte';

  /**
   * Карта : картинка, сетка, жетоны, стены для вида, линейка, шаблоны областей, ауры.
   * Рисуется на холсте (Canvas 2D). Правила по позициям считает движок; здесь — только показ и жесты.
   */
  interface Props {
    scene: SceneView | null;
    scenes: SceneBrief[];
    actors: ActorSummary[];
    encounter: EncounterView | null;
    selectedId: string | null;
    targetId: string | null;
    extraTargetIds?: string[];
    /** Шаблон из заклинания, который надо поставить. */
    pending: PendingTemplate | null;
    oncommand: (command: SceneCommand) => Promise<SceneResult>;
    onselect: (actorId: string) => void;
    ontarget: (actorId: string | null) => void;
    ontoggleTarget?: (actorId: string) => void;
    onsheet: (actorId: string) => void;
    onbackground: (sceneId: string, clear: boolean) => void;
    onalignedbackground?: (sceneId: string, payload: { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number }) => Promise<void>;
    /** Испытание по шаблону: кто внутри. */
    onsave: (template: TemplateData, targets: string[]) => void;
    /** Эффект заклинания без спасброска: кому из тех, кто внутри (союзникам заклинателя, врагам, всем). */
    oneffect: (template: TemplateData, targets: string[], side: 'allies' | 'enemies' | 'all' | 'auto') => void;
    onpendingdone: () => void;
    /** Неблокирующие подсказки о боевых аурах врагов при входе жетона героя (Блок 6.4). */
    auraPrompts?: MapAuraPrompt[];
    onaurasave?: (prompt: MapAuraPrompt) => void;
    ondismissaura?: (id: string) => void;
    /** Признак отдельного окна карты . */
    isPopout?: boolean;
    /** Живой снимок состояния камеры и настройки. */
    cameraSnapshot?: CameraLiveSnapshot | null;
    cameraConfig?: CampaignCameraConfig | null;
    cameraLiveAnalysis?: import('@lodge/core/vision').FrameAnalysisResult | null;
    cameraLiveFrameUrl?: string | null;
    cameraLiveSeq?: number;
    oncameraanalysis?: (payload: { analysis: import('@lodge/core/vision').FrameAnalysisResult; dataUrl: string }) => void;
    oncameracontrol?: (action: CameraLiveAction) => void;
    oncameraupdateconfig?: (patch: Partial<CampaignCameraConfig>) => void;
    onmanualmove?: (actorId: string) => void;
    onopenbind?: () => void;
    /** Синхронизация следов между главным и отдельным окнами карты. */
    externalTrails?: { sceneId: string | null; trails: MapTrailEntry[]; settings: MapTrailSettings } | null;
    ontrailschange?: (payload: { sceneId: string | null; trails: MapTrailEntry[]; settings: MapTrailSettings }) => void;
  }

  let {
    scene,
    scenes,
    actors,
    encounter,
    selectedId,
    targetId,
    extraTargetIds = [],
    pending,
    oncommand,
    onselect,
    ontarget,
    ontoggleTarget,
    onsheet,
    onbackground,
    onalignedbackground,
    onsave,
    oneffect,
    onpendingdone,
    auraPrompts = [],
    onaurasave,
    ondismissaura,
    isPopout = false,
    cameraSnapshot = null,
    cameraConfig = null,
    cameraLiveAnalysis = null,
    cameraLiveFrameUrl = null,
    cameraLiveSeq = 0,
    oncameraanalysis,
    oncameracontrol,
    oncameraupdateconfig,
    onmanualmove,
    onopenbind,
    externalTrails = null,
    ontrailschange,
  }: Props = $props();
  let alignOpen = $state(false);
  let cameraOpen = $state(false);
  let cameraInitialTab = $state<'setup' | 'calibrate'>('setup');
  let markerGenOpen = $state(false);
  let trailMenuOpen = $state(false);

  const TRAIL_SETTINGS_KEY = 'lodge.map.trailSettings.v1';
  const loadTrailSettings = (): MapTrailSettings => {
    try {
      const raw = localStorage.getItem(TRAIL_SETTINGS_KEY);
      if (!raw) return { enabled: true, maxTrails: 3 };
      const parsed = JSON.parse(raw) as Partial<MapTrailSettings>;
      const max = parsed.maxTrails === 1 || parsed.maxTrails === 2 ? parsed.maxTrails : 3;
      return { enabled: parsed.enabled !== false, maxTrails: max };
    } catch {
      return { enabled: true, maxTrails: 3 };
    }
  };
  let trailSettings = $state<MapTrailSettings>(loadTrailSettings());
  let trails = $state<MapTrailEntry[]>([]);
  const prevTokenPos = new Map<string, { x: number; y: number; width: number; height: number; parked: boolean; speed: number; actorId: string }>();
  let lastSceneForTrails = '';
  let applyingExternalTrails = false;

  function saveTrailSettings(next: MapTrailSettings): void {
    trailSettings = next;
    try {
      localStorage.setItem(TRAIL_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
    if (trails.length > next.maxTrails) trails = trails.slice(trails.length - next.maxTrails);
    emitTrails();
  }

  function emitTrails(): void {
    if (applyingExternalTrails) return;
    ontrailschange?.({
      sceneId: scene?.id ?? null,
      trails: $state.snapshot(trails) as MapTrailEntry[],
      settings: $state.snapshot(trailSettings) as MapTrailSettings,
    });
  }

  function clearTrails(): void {
    if (trails.length === 0) return;
    trails = [];
    emitTrails();
  }

  type Tool = 'select' | 'ruler' | 'wall' | 'burst' | 'cone' | 'line' | 'emanation' | 'grid' | 'image';
  const TOOLS: { id: Tool; icon: string; label: string; hint: string }[] = [
    { id: 'select', icon: '✥', label: 'Выбор', hint: 'Нажми на жетон — выбрать, тяни — передвинуть, двойное нажатие — лист. Правая кнопка — цель. Тяни по пустому месту — двигать карту, колесо — масштаб.' },
    { id: 'ruler', icon: '📏', label: 'Линейка', hint: 'Тяни от клетки к клетке: расстояние по правилам PF2e (диагонали 5–10–5).' },
    { id: 'wall', icon: '▭', label: 'Стены', hint: 'Нажимай по углам клеток — стена тянется от точки к точке (Alt — без привязки). Правая кнопка — закончить; правая по стене — стереть. Стены только для вида.' },
    { id: 'burst', icon: '◯', label: 'Всплеск', hint: 'Нажми на угол клетки — центр всплеска.' },
    { id: 'cone', icon: '◺', label: 'Конус', hint: 'Нажми на существо и тяни в сторону: конус идёт по прямой или по диагонали от его места, как на схемах книги.' },
    { id: 'line', icon: '╱', label: 'Линия', hint: 'Нажми на середину стороны клетки и тяни по направлению линии (Shift — любой угол).' },
    { id: 'emanation', icon: '◎', label: 'Эманация', hint: 'Нажми на существо — эманация вокруг него.' },
    { id: 'grid', icon: '#', label: 'Сетка', hint: 'Размер карты, подгонка картинки, а также цвет и прозрачность сетки вне режима настройки.' },
    { id: 'image', icon: '🖼', label: 'Картинка', hint: 'Вставить, заменить или убрать картинку карты и настроить её прозрачность.' },
  ];

  const DEFAULT_GRID_COLOR = '#e6cd8c';
  const DEFAULT_GRID_OPACITY = 0.22;
  const GRID_SWATCHES = ['#e6cd8c', '#ffffff', '#000000', '#43b06e', '#6ec5ff', '#e05a47'];

  let tool = $state<Tool>('select');
  let templateSize = $state(20);
  let canvasEl = $state<HTMLCanvasElement | null>(null);
  let hostEl = $state<HTMLDivElement | null>(null);
  let width = $state(800);
  let height = $state(600);
  let cam = $state({ x: -50, y: -50, zoom: 0.6 });
  let fittedFor = '';
  let hover = $state<Point | null>(null);
  let ruler = $state<{ from: Square; to: Square } | null>(null);
  let rulerMode = $state<'flat' | 'hypotenuse'>('flat');
  let wallStart = $state<Point | null>(null);
  let selectedTemplate = $state<string | null>(null);
  let placing = $state<string | null>(null);
  let gridDraft = $state<{ cell: number; offsetX: number; offsetY: number } | null>(null);
  let gridStyleDraft = $state<{ color: string; opacity: number } | null>(null);
  let previewInactiveGrid = $state(false);
  let imageOpacityDraft = $state<number | null>(null);
  let note = $state('');
  let creating = $state(false);
  let newName = $state('');
  let renaming = $state(false);
  let renameValue = $state('');
  let confirmRemove = $state(false);

  type Drag =
    | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number; moved: boolean }
    | { kind: 'token'; token: TokenView; offX: number; offY: number; at: Point; moved: boolean; sx: number; sy: number; path: Square[] }
    | { kind: 'ruler' }
    | { kind: 'template'; type: 'line'; origin: Point; direction: number }
    | { kind: 'cone'; base: Rect; direction: number; point: Point; sx: number; sy: number }
    | { kind: 'offset'; sx: number; sy: number; ox: number; oy: number };
  let drag = $state<Drag | null>(null);
  /** Конус, привязанный к существу: мышь выбирает направление, нажатие ставит . */
  let coneFrom = $state<{ base: Rect } | null>(null);

  const actorById = $derived(new Map(actors.map((actor) => [actor.id, actor])));
  const currentActorId = $derived(encounter?.started ? (encounter.combatants.find((entry) => entry.id === encounter!.currentId)?.actorId ?? null) : null);
  const onMap = $derived(new Set(scene?.tokens.map((token) => token.actorId) ?? []));
  const offMap = $derived.by(() => {
    const inEncounter = new Set(encounter?.combatants.map((entry) => entry.actorId) ?? []);
    return actors
      .filter((actor) => !onMap.has(actor.id) && ['character', 'npc', 'hazard', 'familiar'].includes(actor.type))
      .sort((a, b) => Number(inEncounter.has(b.id)) - Number(inEncounter.has(a.id)) || Number(b.alliance === 'party') - Number(a.alliance === 'party') || a.name.localeCompare(b.name, 'ru'));
  });
  const encounterOffMap = $derived((encounter?.combatants ?? []).filter((entry) => !onMap.has(entry.actorId)).length);
  const background = $derived(
    scene?.background
      ? {
          ...scene.background,
          ...(gridDraft ?? {}),
          ...(imageOpacityDraft !== null ? { opacity: imageOpacityDraft } : {}),
        }
      : null,
  );
  const gridStyle = $derived({
    color: gridStyleDraft?.color ?? scene?.gridColor ?? DEFAULT_GRID_COLOR,
    opacity: gridStyleDraft?.opacity ?? scene?.gridOpacity ?? DEFAULT_GRID_OPACITY,
  });
  const selectedToken = $derived(scene?.tokens.find((token) => token.actorId === selectedId) ?? null);
  const targetToken = $derived(scene?.tokens.find((token) => token.actorId === targetId) ?? null);
  const activeTemplate = $derived(scene?.templates.find((template) => template.id === selectedTemplate) ?? null);
  // Кому эффект заклинания по области.
  const SIDES = ['allies', 'enemies', 'all'] as const;
  const SIDE_LABEL: Record<string, string> = { self: 'заклинателю', allies: 'союзникам', enemies: 'врагам', all: 'всем в области' };
  const SIDE_SHORT: Record<string, string> = { allies: 'Союзникам', enemies: 'Врагам', all: 'Всем' };
  function areaNote(area: { kind: string; side: string } | null): string {
    const whom = area?.side === 'enemies' ? 'врагам заклинателя' : area?.side === 'all' ? 'всем в области' : area?.side === 'self' ? 'только заклинателю' : 'заклинателю и союзникам';
    if (area?.kind === 'own-aura' || area?.kind === 'aura') return `Аура: эффект ${whom} в зоне; вышел — эффект снят, вошёл — получил.`;
    return `Разовая эманация: эффект получают ${whom}, кто в области сейчас; отойдя, не теряют.`;
  }
  const toolInfo = $derived(TOOLS.find((entry) => entry.id === tool)!);

  // Следы перемещения стираются при каждой смене хода в трекере боя .
  let trailTurnKey: string | null = null;
  $effect(() => {
    const key = encounter?.started ? `${encounter.id}:${encounter.round}:${encounter.currentId ?? ''}` : null;
    if (key !== trailTurnKey) {
      trailTurnKey = key;
      if (trails.length > 0) {
        trails = [];
        emitTrails();
      }
    }
  });

  // Синхронизация следов и настроек из второго окна (главное ↔ отдельное окно карты).
  let lastAppliedExternal: typeof externalTrails = null;
  $effect(() => {
    if (!externalTrails || externalTrails === lastAppliedExternal) return;
    lastAppliedExternal = externalTrails;
    if (externalTrails.sceneId && scene?.id && externalTrails.sceneId !== scene.id) return;
    applyingExternalTrails = true;
    trailSettings = { ...externalTrails.settings };
    trails = [...externalTrails.trails];
    applyingExternalTrails = false;
  });

  // Автоотслеживание внешних перемещений (с камеры или из второго окна) с автопросчётом кратчайшего пути.
  $effect(() => {
    if (!scene) {
      prevTokenPos.clear();
      trails = [];
      lastSceneForTrails = '';
      return;
    }
    if (scene.id !== lastSceneForTrails) {
      lastSceneForTrails = scene.id;
      prevTokenPos.clear();
      trails = [];
      for (const tok of scene.tokens) {
        prevTokenPos.set(tok.id, { x: tok.x, y: tok.y, width: tok.width, height: tok.height, parked: tok.parked, speed: tok.speed, actorId: tok.actorId });
      }
      return;
    }
    const aliveIds = new Set<string>();
    let changed = false;
    for (const tok of scene.tokens) {
      aliveIds.add(tok.id);
      const prev = prevTokenPos.get(tok.id);
      if (prev && (prev.x !== tok.x || prev.y !== tok.y || prev.parked !== tok.parked)) {
        if (tok.parked) {
          // Ушёл за край стола — убираем старый след этого жетона
          if (trails.some((e) => e.tokenId === tok.id)) {
            trails = trails.filter((e) => e.tokenId !== tok.id);
            changed = true;
          }
        } else if (!prev.parked && !trails.some((e) => e.tokenId === tok.id && e.toX === tok.x && e.toY === tok.y)) {
          // Внешнее перемещение (камера или второе окно): строим кратчайший маршрут PF2e
          const fromSq = squareAt({ x: prev.x + 1, y: prev.y + 1 });
          const toSq = squareAt({ x: tok.x + 1, y: tok.y + 1 });
          const path = shortestGridPath(fromSq, toSq);
          const feet = pathDistance(path);
          if (feet > 0) {
            const entry: MapTrailEntry = {
              tokenId: tok.id,
              actorId: tok.actorId,
              fromX: prev.x,
              fromY: prev.y,
              toX: tok.x,
              toY: tok.y,
              width: tok.width,
              height: tok.height,
              path,
              feet,
              actions: actionsForMovement(feet, tok.speed),
              speed: tok.speed,
              at: Date.now(),
            };
            trails = upsertTrailHistory(trails, entry, trailSettings.maxTrails);
            changed = true;
          }
        }
      }
      prevTokenPos.set(tok.id, { x: tok.x, y: tok.y, width: tok.width, height: tok.height, parked: tok.parked, speed: tok.speed, actorId: tok.actorId });
    }
    for (const id of [...prevTokenPos.keys()]) {
      if (!aliveIds.has(id)) {
        prevTokenPos.delete(id);
        if (trails.some((e) => e.tokenId === id)) {
          trails = trails.filter((e) => e.tokenId !== id);
          changed = true;
        }
      }
    }
    if (changed) emitTrails();
  });

  // --- Геометрия жетонов и шаблонов ---

  function tokenRect(token: TokenView): Rect {
    const size = Math.max(1, token.width);
    return { x: token.x, y: token.y, width: size * GRID, height: size * GRID };
  }

  function shapeOf(template: Pick<TemplateData, 'type' | 'x' | 'y' | 'size' | 'direction' | 'width' | 'tokenId'>): TemplateShape {
    const base = template.type === 'emanation' && template.tokenId ? scene?.tokens.find((token) => token.id === template.tokenId) : null;
    return { type: template.type, x: template.x, y: template.y, size: template.size, direction: template.direction, width: template.width, base: base ? tokenRect(base) : null };
  }

  const templateCache = new Map<string, { key: string; squares: Square[] }>();
  function squaresOf(template: TemplateData): Square[] {
    if (!scene) return [];
    const shape = shapeOf(template);
    const key = JSON.stringify([shape, scene.cols, scene.rows]);
    const cached = templateCache.get(template.id);
    if (cached?.key === key) return cached.squares;
    const squares = templateSquares(shape, scene.cols, scene.rows);
    templateCache.set(template.id, { key, squares });
    return squares;
  }

  /**
   * Кто в области шаблона. У эманации сам заклинатель тоже отмечен:
   * по правилам он сам решает, задевает ли его эманация, — лишнюю галочку Ведущий снимет в испытании.
   */
  function insideOf(template: TemplateData): string[] {
    const squares = squaresOf(template);
    const originToken = template.type === 'emanation' ? template.tokenId : null;
    return (scene?.tokens ?? []).filter((token) => !token.hidden && !token.parked && (token.id === originToken || rectInSquares(tokenRect(token), squares))).map((token) => token.actorId);
  }

  function auraSquares(token: TokenView, radius: number): Square[] {
    const rect = tokenRect(token);
    const reach = Math.ceil(radius / 5) + 1;
    const i0 = Math.floor(rect.y / GRID) - reach;
    const j0 = Math.floor(rect.x / GRID) - reach;
    const size = Math.round(rect.width / GRID) + reach * 2;
    const squares: Square[] = [];
    for (let i = i0; i < i0 + size; i++) {
      for (let j = j0; j < j0 + size; j++) {
        if (i < 0 || j < 0 || (scene && (i >= scene.rows || j >= scene.cols))) continue;
        if (rectDistance(rect, { x: j * GRID, y: i * GRID, width: GRID, height: GRID }) <= radius) squares.push({ i, j });
      }
    }
    return squares;
  }

  // --- Камера ---

  const toWorld = (sx: number, sy: number): Point => ({ x: sx / cam.zoom + cam.x, y: sy / cam.zoom + cam.y });

  /** Вся карта в окне (с учётом полосы припаркованных жетонов справа, если они есть). */
  function fit(): void {
    if (!scene) return;
    const hasParked = scene.tokens.some((t) => t.parked);
    const maxParkCol = hasParked ? Math.max(...scene.tokens.filter((t) => t.parked).map((t) => Math.round(t.x / GRID) + 2)) : scene.cols;
    const w = Math.max(scene.cols, maxParkCol) * GRID;
    const h = scene.rows * GRID;
    const zoom = Math.min(3, Math.max(0.08, Math.min((width - 40) / w, (height - 40) / h)));
    cam = { zoom, x: w / 2 - width / 2 / zoom, y: h / 2 - height / 2 / zoom };
  }

  /**
   * Первый взгляд на карту: если целиком она мелкая (клетка меньше 40 пикселей), показываем крупнее —
   * то место, где стоят жетоны, или середину карты.
   */
  function overview(): void {
    if (!scene) return;
    fit();
    if (cam.zoom >= 0.4) return;
    const zoom = 0.45;
    const tokens = scene.tokens;
    let cx = (scene.cols * GRID) / 2;
    let cy = (scene.rows * GRID) / 2;
    if (tokens.length) {
      const xs = tokens.map((token) => token.x);
      const ys = tokens.map((token) => token.y);
      cx = (Math.min(...xs) + Math.max(...xs) + GRID) / 2;
      cy = (Math.min(...ys) + Math.max(...ys) + GRID) / 2;
    }
    cam = { zoom, x: cx - width / 2 / zoom, y: cy - height / 2 / zoom };
  }

  $effect(() => {
    if (scene && scene.id !== fittedFor && width > 0) {
      fittedFor = scene.id;
      gridDraft = null;
      gridStyleDraft = null;
      previewInactiveGrid = false;
      imageOpacityDraft = null;
      selectedTemplate = null;
      ruler = null;
      overview();
    }
  });

  // Шаблон из заклинания: выбираем нужный инструмент; эманацию ставим сразу вокруг заклинателя.
  // Один и тот же запрос обрабатывается один раз, сколько бы раз ни обновилась карта.
  let handledPending: PendingTemplate | null = null;
  $effect(() => {
    if (!pending || !scene || pending === handledPending) return;
    handledPending = pending;
    templateSize = pending.size;
    if (pending.type === 'emanation') {
      const caster = pending.origin ? scene.tokens.find((token) => token.actorId === pending!.origin!.actorId) : null;
      if (caster) {
        void addTemplate({ type: 'emanation', x: caster.x, y: caster.y, size: pending.size, direction: 0, width: 5, tokenId: caster.id });
        return;
      }
    }
    if (pending.type === 'cone') {
      const caster = pending.origin ? scene.tokens.find((token) => token.actorId === pending!.origin!.actorId) : null;
      if (caster) {
        tool = 'cone';
        coneFrom = { base: tokenRect(caster) };
        note = `Наведи мышь — куда направить «${pending.label}» (по прямой или по диагонали), нажми — поставить. Esc — отмена.`;
        return;
      }
    }
    tool = pending.type;
    note = `Поставь шаблон «${pending.label}» на карту. Esc — отмена.`;
  });

  // --- Картинки ---

  const images = new Map<string, HTMLImageElement>();
  function image(url: string | null): HTMLImageElement | null {
    if (!url) return null;
    let img = images.get(url);
    if (!img) {
      img = new Image();
      img.onload = () => requestDraw();
      img.src = url;
      images.set(url, img);
    }
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  // --- Рисование ---

  let frame = 0;
  function requestDraw(): void {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      draw();
    });
  }

  $effect(() => {
    // Перерисовка при любом изменении того, что видно.
    void [scene, actors, cam, hover, ruler, rulerMode, wallStart, selectedTemplate, selectedId, targetId, extraTargetIds, currentActorId, drag, gridDraft, gridStyleDraft, previewInactiveGrid, imageOpacityDraft, width, height, tool, templateSize, placing, coneFrom, trails, trailSettings, pending];
    requestDraw();
  });

  function hexToRgba(hex: string, alpha: number): string {
    const m = /^#([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})$/.exec(hex.trim());
    if (!m) return `rgba(230, 205, 140, ${alpha})`;
    return `rgba(${parseInt(m[1]!, 16)}, ${parseInt(m[2]!, 16)}, ${parseInt(m[3]!, 16)}, ${alpha})`;
  }

  const ALLIANCE_COLOR: Record<string, string> = { party: '#43b06e', opposition: '#c8463a' };

  function outlineSquares(ctx: CanvasRenderingContext2D, squares: Square[]): void {
    const set = new Set(squares.map((square) => `${square.i},${square.j}`));
    ctx.beginPath();
    for (const { i, j } of squares) {
      const x = j * GRID;
      const y = i * GRID;
      if (!set.has(`${i - 1},${j}`)) ctx.moveTo(x, y), ctx.lineTo(x + GRID, y);
      if (!set.has(`${i + 1},${j}`)) ctx.moveTo(x, y + GRID), ctx.lineTo(x + GRID, y + GRID);
      if (!set.has(`${i},${j - 1}`)) ctx.moveTo(x, y), ctx.lineTo(x, y + GRID);
      if (!set.has(`${i},${j + 1}`)) ctx.moveTo(x + GRID, y), ctx.lineTo(x + GRID, y + GRID);
    }
    ctx.stroke();
  }

  function fillSquares(ctx: CanvasRenderingContext2D, squares: Square[]): void {
    for (const { i, j } of squares) ctx.fillRect(j * GRID, i * GRID, GRID, GRID);
  }

  /**
   * След хода : путь жетона по клеткам. Шаг на соседнюю клетку добавляет её; вернулся
   * на клетку пути — путь обрезается до неё; прыжок через несколько клеток достраивается (сначала по диагонали).
   */
  function extendPath(path: Square[], square: Square): Square[] {
    const last = path[path.length - 1]!;
    if (last.i === square.i && last.j === square.j) return path;
    const back = path.findIndex((step) => step.i === square.i && step.j === square.j);
    if (back >= 0) return path.slice(0, back + 1);
    const next = [...path];
    let { i, j } = last;
    while (i !== square.i || j !== square.j) {
      i += Math.sign(square.i - i);
      j += Math.sign(square.j - j);
      next.push({ i, j });
    }
    return next;
  }

  /** Сколько действий «Шаг» на путь: за каждое — не больше скорости. */
  const actionsFor = (feet: number, speed: number): number => actionsForMovement(feet, speed);
  const actionsText = (actions: number): string => `${'◆'.repeat(Math.min(3, actions))}${actions > 3 ? '+' : ''}`;
  /** Цвет клетки следа по номеру действия: 1-е — яркий голубой/синий, 2-е — жёлтый, 3-е — оранжевый, 4+ — красный. */
  const TRAIL_COLORS = ['56, 189, 248', '250, 204, 21', '251, 146, 60', '239, 68, 68'];

  function drawTrail(ctx: CanvasRenderingContext2D, path: Square[], speed: number, size: number, faint: boolean): void {
    if (path.length < 2) return;
    const inset = GRID * 0.14;
    for (let index = 1; index < path.length; index++) {
      const square = path[index]!;
      const action = actionsFor(pathDistance(path.slice(0, index + 1)), speed);
      const color = TRAIL_COLORS[Math.min(3, Math.max(1, action) - 1)]!;
      ctx.fillStyle = `rgba(${color}, ${faint ? 0.30 : 0.44})`;
      ctx.fillRect(square.j * GRID + inset, square.i * GRID + inset, size * GRID - inset * 2, size * GRID - inset * 2);
      ctx.strokeStyle = `rgba(${color}, ${faint ? 0.72 : 0.9})`;
      ctx.lineWidth = 2 / cam.zoom;
      ctx.strokeRect(square.j * GRID + inset, square.i * GRID + inset, size * GRID - inset * 2, size * GRID - inset * 2);
    }
    // Пунктирная линия по центрам клеток маршрута
    const half = (size * GRID) / 2;
    ctx.save();
    const lastAction = actionsFor(pathDistance(path), speed);
    const lineCol = TRAIL_COLORS[Math.min(3, Math.max(1, lastAction) - 1)]!;
    ctx.strokeStyle = `rgba(${lineCol}, ${faint ? 0.85 : 0.95})`;
    ctx.lineWidth = 3 / cam.zoom;
    ctx.setLineDash([10 / cam.zoom, 7 / cam.zoom]);
    ctx.beginPath();
    for (let i = 0; i < path.length; i++) {
      const p = path[i]!;
      const px = p.j * GRID + half;
      const py = p.i * GRID + half;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  /** Расстояние от места существа до точки на сетке (угол или середина стороны клетки) — по ближайшей клетке у точки. */
  function distanceToPoint(rect: Rect, point: Point): number {
    const js = point.x % GRID === 0 ? [point.x / GRID - 1, point.x / GRID] : [Math.floor(point.x / GRID)];
    const is = point.y % GRID === 0 ? [point.y / GRID - 1, point.y / GRID] : [Math.floor(point.y / GRID)];
    let best = Infinity;
    for (const i of is) for (const j of js) best = Math.min(best, rectDistance(rect, { x: j * GRID, y: i * GRID, width: GRID, height: GRID }));
    return best;
  }

  function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color = '#f1e3b0'): void {
    const size = 13 / cam.zoom;
    ctx.font = `${size}px system-ui, sans-serif`;
    const w = ctx.measureText(text).width + 8 / cam.zoom;
    ctx.fillStyle = 'rgba(10, 18, 14, 0.82)';
    ctx.fillRect(x - w / 2, y - size * 0.8, w, size * 1.5);
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y);
  }

  function draw(): void {
    const canvas = canvasEl;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#0c1410';
    ctx.fillRect(0, 0, width, height);
    if (!scene) return;
    const z = cam.zoom;
    ctx.setTransform(dpr * z, 0, 0, dpr * z, -cam.x * z * dpr, -cam.y * z * dpr);
    const W = scene.cols * GRID;
    const H = scene.rows * GRID;

    // Подложка и картинка.
    ctx.fillStyle = '#1b2a22';
    ctx.fillRect(0, 0, W, H);
    if (background && background.opacity > 0) {
      const img = image(iconUrl(background.src));
      if (img) {
        const scale = GRID / background.cell;
        ctx.save();
        ctx.globalAlpha = Math.min(1, Math.max(0, background.opacity));
        ctx.drawImage(img, -background.offsetX * scale, -background.offsetY * scale, background.width * scale, background.height * scale);
        ctx.restore();
      }
    }

    // Сетка: только видимые линии.
    const activeGrid = tool === 'grid' && !previewInactiveGrid;
    const gridAlpha = activeGrid ? 0.75 : gridStyle.opacity;
    if (gridAlpha > 0) {
      const view = { x0: cam.x, y0: cam.y, x1: cam.x + width / z, y1: cam.y + height / z };
      ctx.strokeStyle = activeGrid ? hexToRgba(gridStyle.color, Math.max(gridAlpha, 0.8)) : hexToRgba(gridStyle.color, gridAlpha);
      ctx.lineWidth = (activeGrid ? 1.6 : 1) / z;
      ctx.beginPath();
      for (let j = Math.max(0, Math.floor(view.x0 / GRID)); j <= Math.min(scene.cols, Math.ceil(view.x1 / GRID)); j++) ctx.moveTo(j * GRID, 0), ctx.lineTo(j * GRID, H);
      for (let i = Math.max(0, Math.floor(view.y0 / GRID)); i <= Math.min(scene.rows, Math.ceil(view.y1 / GRID)); i++) ctx.moveTo(0, i * GRID), ctx.lineTo(W, i * GRID);
      ctx.stroke();
    }

    // Запасная полоса «За краем стола» для фишек, временно убранных с поля под камерой.
    const parkedTokens = scene.tokens.filter((t) => t.parked);
    if (parkedTokens.length > 0) {
      const maxCol = Math.max(scene.cols + 2, ...parkedTokens.map((t) => Math.round(t.x / GRID) + Math.max(1, Math.round(t.width))));
      const px = (scene.cols + 1) * GRID;
      const pw = (maxCol - (scene.cols + 1)) * GRID;
      ctx.save();
      ctx.fillStyle = 'rgba(20, 28, 24, 0.72)';
      ctx.fillRect(px, 0, pw, H);
      ctx.strokeStyle = 'rgba(196, 175, 120, 0.45)';
      ctx.setLineDash([12 / z, 8 / z]);
      ctx.lineWidth = 2 / z;
      ctx.strokeRect(px, 0, pw, H);
      ctx.setLineDash([]);
      ctx.restore();
      label(ctx, 'За краем стола', px + pw / 2, -24 / z, '#c9b882');
    }

    // Ауры (у припаркованных за краем стола ауры не рисуются).
    for (const token of scene.tokens) {
      if (token.parked) continue;
      for (const aura of token.auras) {
        if (aura.radius <= 0) continue;
        const squares = auraSquares(token, aura.radius);
        ctx.fillStyle = 'rgba(120, 190, 255, 0.10)';
        fillSquares(ctx, squares);
        ctx.strokeStyle = aura.border ?? 'rgba(130, 200, 255, 0.7)';
        ctx.lineWidth = 2 / z;
        outlineSquares(ctx, squares);
      }
    }

    // Шаблоны.
    for (const template of scene.templates) {
      const active = template.id === selectedTemplate;
      const squares = squaresOf(template);
      ctx.fillStyle = active ? 'rgba(240, 150, 40, 0.34)' : 'rgba(240, 150, 40, 0.2)';
      fillSquares(ctx, squares);
      ctx.strokeStyle = active ? '#ffb347' : 'rgba(255, 170, 70, 0.8)';
      ctx.lineWidth = (active ? 3 : 2) / z;
      outlineSquares(ctx, squares);
      // Подпись — над верхним краем области, чтобы не закрывать жетоны внутри.
      if (squares.length) {
        const top = Math.min(...squares.map((square) => square.i));
        const row = squares.filter((square) => square.i === top);
        const middle = (Math.min(...row.map((square) => square.j)) + Math.max(...row.map((square) => square.j)) + 1) / 2;
        label(ctx, template.label || `${template.size} фт`, middle * GRID, top * GRID - 14 / z);
      }
    }

    // Предпросмотр шаблона под мышью.
    const preview = previewTemplate();
    if (preview) {
      const squares = templateSquares(preview, scene.cols, scene.rows);
      ctx.fillStyle = 'rgba(240, 150, 40, 0.22)';
      fillSquares(ctx, squares);
      ctx.strokeStyle = '#ffb347';
      ctx.setLineDash([8 / z, 6 / z]);
      ctx.lineWidth = 2 / z;
      outlineSquares(ctx, squares);
      ctx.setLineDash([]);
      ctx.fillStyle = '#ffb347';
      ctx.beginPath();
      ctx.arc(preview.x, preview.y, 6 / z, 0, Math.PI * 2);
      ctx.fill();
      // Счётчик «от заклинателя» : у шаблонов заклинаний есть дистанция. Без заклинания — от выбранного жетона.
      if (preview.type === 'burst' || preview.type === 'line') {
        const from = pending?.origin ? (scene.tokens.find((token) => token.actorId === pending!.origin!.actorId) ?? null) : selectedToken;
        if (from) {
          const feet = distanceToPoint(tokenRect(from), { x: preview.x, y: preview.y });
          const range = pending?.range ?? null;
          const name = actorById.get(from.actorId)?.name ?? '';
          label(ctx, `${feet} фт от: ${name}${range ? ` · дистанция ${range} фт` : ''}`, preview.x, preview.y - 26 / z, range !== null && feet > range ? '#ff8a7a' : '#ffe08a');
        }
      }
    }

    // Стены.
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#d9b56a';
    ctx.lineWidth = 7 / z;
    ctx.beginPath();
    for (const wall of scene.walls) ctx.moveTo(wall.c[0], wall.c[1]), ctx.lineTo(wall.c[2], wall.c[3]);
    ctx.stroke();
    ctx.strokeStyle = '#2a1d0c';
    ctx.lineWidth = 2.5 / z;
    ctx.beginPath();
    for (const wall of scene.walls) ctx.moveTo(wall.c[0], wall.c[1]), ctx.lineTo(wall.c[2], wall.c[3]);
    ctx.stroke();
    if (wallStart && hover) {
      const end = wallPoint(hover, false);
      ctx.strokeStyle = 'rgba(217, 181, 106, 0.8)';
      ctx.setLineDash([10 / z, 8 / z]);
      ctx.lineWidth = 5 / z;
      ctx.beginPath();
      ctx.moveTo(wallStart.x, wallStart.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    // Следы последних перемещений и полупрозрачные «призраки» (до 3 последних, 1.3).
    if (trailSettings.enabled) {
      const draggingTokenId = drag?.kind === 'token' && drag.moved ? drag.token.id : null;
      for (const entry of trails) {
        if (entry.tokenId === draggingTokenId) continue;
        const tok = scene.tokens.find((t) => t.id === entry.tokenId);
        if (!tok || tok.parked) continue;
        const size = Math.max(1, entry.width);
        drawTrail(ctx, entry.path, entry.speed, size, true);
        // Полупрозрачный «призрак» на прежнем месте
        const ghostToken = { ...tok, x: entry.fromX, y: entry.fromY };
        ctx.save();
        ctx.globalAlpha = 0.42;
        drawToken(ctx, ghostToken, true);
        ctx.restore();
        const cx = entry.fromX + (size * GRID) / 2;
        const cy = entry.fromY + (size * GRID) / 2;
        const gr = (size * GRID) / 2 - 4;
        const col = TRAIL_COLORS[Math.min(3, Math.max(1, entry.actions) - 1)]!;
        ctx.save();
        ctx.strokeStyle = `rgba(${col}, 0.85)`;
        ctx.lineWidth = 2.5 / z;
        ctx.setLineDash([7 / z, 5 / z]);
        ctx.beginPath();
        ctx.arc(cx, cy, gr, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    }
    if (drag?.kind === 'token' && drag.moved) drawTrail(ctx, drag.path, drag.token.speed, Math.max(1, drag.token.width), false);

    // Жетоны.
    for (const token of scene.tokens) drawToken(ctx, token);
    if (trailSettings.enabled) {
      const draggingTokenId = drag?.kind === 'token' && drag.moved ? drag.token.id : null;
      for (const entry of trails) {
        if (entry.tokenId === draggingTokenId) continue;
        const tok = scene.tokens.find((t) => t.id === entry.tokenId);
        if (!tok || tok.parked) continue;
        const col = TRAIL_COLORS[Math.min(3, Math.max(1, entry.actions) - 1)]!;
        label(ctx, `${actionsText(entry.actions)} ${entry.feet} фт`, tok.x + (Math.max(1, tok.width) * GRID) / 2, tok.y - 16 / z, `rgb(${col})`);
      }
    }

    // Перетаскиваемый жетон.
    if (drag?.kind === 'token' && drag.moved && hover) {
      const x = Math.round((hover.x - drag.offX) / GRID) * GRID;
      const y = Math.round((hover.y - drag.offY) / GRID) * GRID;
      const ghost = { ...drag.token, x, y };
      ctx.globalAlpha = 0.6;
      drawToken(ctx, ghost);
      ctx.globalAlpha = 1;
      // Путь по следу, а не по прямой; значок ◆ — сколько действий «Шаг» на него ушло .
      const feet = pathDistance(drag.path);
      const actions = actionsFor(feet, drag.token.speed);
      label(ctx, `${actionsText(actions)} ${feet} фт · скорость ${drag.token.speed}`, x + (Math.max(1, ghost.width) * GRID) / 2, y - 16 / z, actions > 1 ? '#ffc46b' : '#ffe08a');
    }

    // Расстояние от выбранного до жетона под мышью.
    if (selectedToken && hover && tool === 'select' && !drag) {
      const under = tokenAt(hover);
      if (under && under.id !== selectedToken.id) {
        const r = tokenRect(under);
        label(ctx, `${rectDistance(tokenRect(selectedToken), r)} фт`, r.x + r.width / 2, r.y - 16 / z, '#ffe08a');
      }
    }

    // Линейка.
    if (ruler) {
      const a = { x: ruler.from.j * GRID + GRID / 2, y: ruler.from.i * GRID + GRID / 2 };
      const b = { x: ruler.to.j * GRID + GRID / 2, y: ruler.to.i * GRID + GRID / 2 };
      ctx.strokeStyle = '#ffe08a';
      ctx.lineWidth = 3 / z;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.fillStyle = '#ffe08a';
      for (const p of [a, b]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5 / z, 0, Math.PI * 2);
        ctx.fill();
      }
      const flat = pathDistance([ruler.from, ruler.to]);
      const fromTok = tokenAt({ x: ruler.from.j * GRID + GRID / 2, y: ruler.from.i * GRID + GRID / 2 });
      const toTok = tokenAt({ x: ruler.to.j * GRID + GRID / 2, y: ruler.to.i * GRID + GRID / 2 });
      const e1 = fromTok?.elevation ?? 0;
      const e2 = toTok?.elevation ?? 0;
      const use3d = rulerMode === 'hypotenuse' && (e1 !== 0 || e2 !== 0);
      const dist = use3d ? hypotenuseDistance(flat, Math.abs(e1 - e2)).feet : flat;
      label(ctx, `${dist} фт${use3d ? ' (по гипотенузе)' : ''}`, b.x, b.y - 22 / z, '#ffe08a');
    }

    // Клетка под мышью при расстановке.
    if (placing && hover) {
      const square = squareAt(hover);
      ctx.strokeStyle = '#ffe08a';
      ctx.lineWidth = 3 / z;
      ctx.strokeRect(square.j * GRID, square.i * GRID, GRID, GRID);
    }
  }

  function drawToken(ctx: CanvasRenderingContext2D, token: TokenView, isGhost = false): void {
    const actor = actorById.get(token.actorId);
    if (!actor) return;
    const z = cam.zoom;
    const tiny = token.width < 1;
    const size = Math.max(0.5, token.width) * GRID;
    const cx = token.x + (tiny ? GRID / 2 : size / 2);
    const cy = token.y + (tiny ? GRID / 2 : size / 2);
    const radius = (tiny ? GRID * 0.3 : size / 2) - 6;
    const color = ALLIANCE_COLOR[actor.alliance ?? ''] ?? '#d4af37';
    const dead = actor.hp !== null && actor.hp.value <= 0;

    if (!isGhost && token.parked) {
      ctx.save();
      ctx.globalAlpha = 0.68;
    }

    if (!isGhost && actor.id === currentActorId && !token.parked) {
      ctx.fillStyle = 'rgba(255, 215, 100, 0.25)';
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 14, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = '#16241c';
    ctx.fill();
    const img = image(iconUrl(actor.img));
    if (img) {
      ctx.clip();
      ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
      ctx.fillStyle = color;
      ctx.font = `bold ${radius * 0.9}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const initials = actor.name
        .split(/\s+/)
        .filter((part) => /\p{L}/u.test(part[0] ?? ''))
        .slice(0, 2)
        .map((part) => part[0]!.toUpperCase())
        .join('');
      const number = /(\d+)$/.exec(actor.name)?.[1] ?? '';
      ctx.fillText(`${initials}${number}`, cx, cy + 2);
    }
    ctx.restore();
    if (dead) {
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#c8463a';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(cx - radius * 0.6, cy - radius * 0.6);
      ctx.lineTo(cx + radius * 0.6, cy + radius * 0.6);
      ctx.moveTo(cx + radius * 0.6, cy - radius * 0.6);
      ctx.lineTo(cx - radius * 0.6, cy + radius * 0.6);
      ctx.stroke();
    }
    // Ободок: союз; выбранный — золотой, толще.
    ctx.lineWidth = actor.id === selectedId ? 8 : 5;
    ctx.strokeStyle = actor.id === selectedId ? '#ffd95a' : color;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();
    // Цель — красное перекрестие; дополнительная цель (только для эффектов) — жёлтое.
    if (actor.id === targetId || extraTargetIds.includes(actor.id)) {
      ctx.strokeStyle = actor.id === targetId ? '#ff5a4a' : '#e5b83b';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 8, 0, Math.PI * 2);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        ctx.moveTo(cx + dx * (radius + 2), cy + dy * (radius + 2));
        ctx.lineTo(cx + dx * (radius + 16), cy + dy * (radius + 16));
      }
      ctx.stroke();
    }
    // Здоровье полоской.
    if (!isGhost && actor.hp && actor.hp.max > 0) {
      const share = Math.max(0, Math.min(1, actor.hp.value / actor.hp.max));
      const barW = radius * 1.6;
      const barY = cy + radius + 4;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
      ctx.fillRect(cx - barW / 2, barY, barW, 9);
      ctx.fillStyle = share > 0.5 ? '#43b06e' : share > 0.25 ? '#d8a531' : '#c8463a';
      ctx.fillRect(cx - barW / 2, barY, barW * share, 9);
    }
    // Высота полёта (только метка на карте, 2D-бой движка не меняет).
    if (!isGhost && token.elevation !== 0) {
      const badge = token.elevation > 0 ? `▲ ${token.elevation} фт` : `▼ ${Math.abs(token.elevation)} фт`;
      label(ctx, badge, cx, cy - radius - 10 / z, '#9be0ff');
    }
    // Имя — когда карта не слишком мелкая.
    if (!isGhost && z > 0.35) {
      const size = 12 / z;
      ctx.font = `${size}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = 'rgba(8, 14, 11, 0.75)';
      const name = actor.name.length > 22 ? `${actor.name.slice(0, 21)}…` : actor.name;
      const w = ctx.measureText(name).width + 6 / z;
      const y = cy + radius + 15;
      ctx.fillRect(cx - w / 2, y, w, size * 1.3);
      ctx.fillStyle = '#f1e3b0';
      ctx.fillText(name, cx, y + size * 0.12);
    }
    if (!isGhost && token.parked) {
      ctx.restore();
    }
  }

  // --- Попадание мышью ---

  function tokenAt(point: Point): TokenView | null {
    const list = scene?.tokens ?? [];
    for (let index = list.length - 1; index >= 0; index--) {
      const token = list[index]!;
      const r = tokenRect(token);
      if (point.x >= r.x && point.x < r.x + r.width && point.y >= r.y && point.y < r.y + r.height) return token;
    }
    return null;
  }

  function templateAt(point: Point): TemplateData | null {
    const square = squareAt(point);
    const list = scene?.templates ?? [];
    for (let index = list.length - 1; index >= 0; index--) {
      const template = list[index]!;
      if (squaresOf(template).some((entry) => entry.i === square.i && entry.j === square.j)) return template;
    }
    return null;
  }

  function wallAt(point: Point): string | null {
    const tolerance = 14 / cam.zoom;
    for (const wall of scene?.walls ?? []) {
      const [x1, y1, x2, y2] = wall.c;
      const dx = x2 - x1;
      const dy = y2 - y1;
      const t = Math.max(0, Math.min(1, ((point.x - x1) * dx + (point.y - y1) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(point.x - (x1 + t * dx), point.y - (y1 + t * dy)) <= tolerance) return wall.id;
    }
    return null;
  }

  let altDown = false;
  let shiftDown = false;
  const wallPoint = (point: Point, free = altDown): Point => (free ? { x: Math.round(point.x), y: Math.round(point.y) } : snapToVertex(point));

  function directionTo(origin: Point, point: Point, free: boolean): number {
    const angle = (Math.atan2(point.y - origin.y, point.x - origin.x) * 180) / Math.PI;
    const snapped = free ? Math.round(angle) : Math.round(angle / 45) * 45;
    return ((snapped % 360) + 360) % 360;
  }

  function previewTemplate(): TemplateShape | null {
    if (!scene || !hover) return null;
    if (drag?.kind === 'template') return { type: drag.type, x: drag.origin.x, y: drag.origin.y, size: templateSize, direction: drag.direction, width: 5 };
    if (drag?.kind === 'cone') return { type: 'cone', ...coneApex(drag.base, drag.direction, drag.point), size: templateSize, direction: drag.direction };
    if (tool === 'cone' && coneFrom) {
      const direction = coneDirectionToward(coneFrom.base, hover);
      return { type: 'cone', ...coneApex(coneFrom.base, direction, hover), size: templateSize, direction };
    }
    if (tool === 'burst') {
      const p = snapToVertex(hover);
      return { type: 'burst', x: p.x, y: p.y, size: templateSize };
    }
    if (tool === 'emanation') {
      const token = tokenAt(hover);
      return token ? { type: 'emanation', x: token.x, y: token.y, size: templateSize, base: tokenRect(token) } : null;
    }
    return null;
  }

  // --- Команды ---

  async function run(command: SceneCommand): Promise<SceneResult> {
    const result = await oncommand(command);
    if (!result.ok && result.error) note = result.error;
    return result;
  }

  async function addTemplate(template: Omit<TemplateData, 'id' | 'label' | 'origin'>): Promise<void> {
    if (!scene) return;
    const kinds: Record<string, string> = { burst: 'Всплеск', cone: 'Конус', line: 'Линия', emanation: 'Эманация' };
    const label = pending?.label ? `${pending.label} · ${template.size} фт` : `${kinds[template.type]} ${template.size} фт`;
    const origin = pending?.origin ?? null;
    const fromSpell = pending;
    const result = await run({ type: 'addTemplate', sceneId: scene.id, template: { ...template, label, origin } });
    if (result.ok && result.templateId) {
      selectedTemplate = result.templateId;
      tool = 'select';
      note = '';
      // Шаблон заклинания: сразу испытание для тех, кто внутри.
      if (fromSpell) {
        onpendingdone();
        const placed: TemplateData = { ...template, id: result.templateId, label, origin };
        if (origin && fromSpell.save) onsave(placed, insideOf(placed));
        // Спасброска нет, есть готовый эффект («Гимн отваги»): он сразу ложится по правилам — союзникам,
        // врагам или всем в области, аура или разово.
        else if (origin && fromSpell.effect) oneffect(placed, insideOf(placed), 'auto');
      }
    }
  }

  // --- Жесты ---

  function local(event: PointerEvent | WheelEvent | MouseEvent): { sx: number; sy: number; world: Point } {
    const rect = canvasEl!.getBoundingClientRect();
    const sx = event.clientX - rect.left;
    const sy = event.clientY - rect.top;
    return { sx, sy, world: toWorld(sx, sy) };
  }

  function onpointerdown(event: PointerEvent): void {
    if (!scene) return;
    try {
      canvasEl?.setPointerCapture(event.pointerId);
    } catch {
      // Нажатие не от настоящей мыши (самопроверка): захват не нужен.
    }
    const { sx, sy, world } = local(event);
    altDown = event.altKey;
    shiftDown = event.shiftKey;
    note = '';
    const pan = (): void => {
      drag = { kind: 'pan', sx, sy, cx: cam.x, cy: cam.y, moved: false };
    };
    if (event.button === 1) return pan();
    if (event.button === 2) {
      if (tool === 'wall') {
        if (wallStart) wallStart = null;
        else {
          const id = wallAt(world);
          if (id) void run({ type: 'removeWall', sceneId: scene.id, wallId: id });
        }
        return;
      }
      const token = tokenAt(world);
      if (token) {
        if (ontoggleTarget) ontoggleTarget(token.actorId);
        else ontarget(token.actorId === targetId ? null : token.actorId);
        return;
      }
      return pan();
    }
    if (placing) {
      const square = squareAt(world);
      const actorId = placing;
      placing = null;
      void run({ type: 'placeToken', sceneId: scene.id, actorId, x: square.j * GRID, y: square.i * GRID });
      return;
    }
    switch (tool) {
      case 'select': {
        const token = tokenAt(world);
        if (token) {
          drag = { kind: 'token', token, offX: world.x - token.x, offY: world.y - token.y, at: world, moved: false, sx, sy, path: [squareAt({ x: token.x + 1, y: token.y + 1 })] };
          return;
        }
        const template = templateAt(world);
        selectedTemplate = template?.id ?? null;
        return pan();
      }
      case 'ruler': {
        const square = squareAt(world);
        ruler = { from: square, to: square };
        drag = { kind: 'ruler' };
        return;
      }
      case 'wall': {
        const point = wallPoint(world, event.altKey);
        if (wallStart && (wallStart.x !== point.x || wallStart.y !== point.y)) void run({ type: 'addWall', sceneId: scene.id, c: [wallStart.x, wallStart.y, point.x, point.y] });
        wallStart = point;
        return;
      }
      case 'burst': {
        const point = snapToVertex(world);
        void addTemplate({ type: 'burst', x: point.x, y: point.y, size: templateSize, direction: 0, width: 5, tokenId: null });
        return;
      }
      case 'cone': {
        // Конус от существа: только восемь направлений, форма — по схемам книги .
        if (coneFrom) {
          const direction = coneDirectionToward(coneFrom.base, world);
          const apex = coneApex(coneFrom.base, direction, world);
          coneFrom = null;
          void addTemplate({ type: 'cone', x: apex.x, y: apex.y, size: templateSize, direction, width: 5, tokenId: null });
          return;
        }
        const token = tokenAt(world);
        const base = token ? tokenRect(token) : squareRect(squareAt(world));
        drag = { kind: 'cone', base, direction: coneDirectionToward(base, world), point: world, sx, sy };
        return;
      }
      case 'line': {
        const origin = snapToHalf(world);
        drag = { kind: 'template', type: tool, origin, direction: 0 };
        return;
      }
      case 'emanation': {
        const token = tokenAt(world);
        if (!token) {
          note = 'Нажми на существо: эманация идёт от его места.';
          return;
        }
        void addTemplate({ type: 'emanation', x: token.x, y: token.y, size: templateSize, direction: 0, width: 5, tokenId: token.id });
        return;
      }
      case 'grid': {
        previewInactiveGrid = false;
        if (background) drag = { kind: 'offset', sx, sy, ox: background.offsetX, oy: background.offsetY };
        else pan();
        return;
      }
      case 'image':
        return pan();
    }
  }

  function onpointermove(event: PointerEvent): void {
    const { sx, sy, world } = local(event);
    hover = world;
    altDown = event.altKey;
    shiftDown = event.shiftKey;
    const current = drag;
    if (!current) return;
    if (current.kind === 'pan') {
      if (Math.abs(sx - current.sx) + Math.abs(sy - current.sy) > 3) current.moved = true;
      cam = { ...cam, x: current.cx - (sx - current.sx) / cam.zoom, y: current.cy - (sy - current.sy) / cam.zoom };
    } else if (current.kind === 'token') {
      const moved = current.moved || Math.abs(sx - current.sx) + Math.abs(sy - current.sy) > 5;
      const square = squareAt({ x: Math.round((world.x - current.offX) / GRID) * GRID + 1, y: Math.round((world.y - current.offY) / GRID) * GRID + 1 });
      const path = moved ? extendPath(current.path, square) : current.path;
      if (moved !== current.moved || path !== current.path) drag = { ...current, moved, path };
    } else if (current.kind === 'cone') {
      drag = { ...current, direction: coneDirectionToward(current.base, world), point: world };
    } else if (current.kind === 'ruler' && ruler) {
      ruler = { ...ruler, to: squareAt(world) };
    } else if (current.kind === 'template') {
      drag = { ...current, direction: directionTo(current.origin, world, event.shiftKey) };
    } else if (current.kind === 'offset' && background) {
      const scale = GRID / background.cell;
      gridDraft = { cell: background.cell, offsetX: current.ox - (sx - current.sx) / cam.zoom / scale, offsetY: current.oy - (sy - current.sy) / cam.zoom / scale };
    }
  }

  function onpointerup(event: PointerEvent): void {
    const current = drag;
    drag = null;
    if (!current || !scene) return;
    const { world } = local(event);
    if (current.kind === 'token') {
      if (current.moved) {
        const toX = Math.round((world.x - current.offX) / GRID) * GRID;
        const toY = Math.round((world.y - current.offY) / GRID) * GRID;
        const clampedX = Math.min(scene.cols * GRID - GRID, Math.max(0, toX));
        const clampedY = Math.min(scene.rows * GRID - GRID, Math.max(0, toY));
        const feet = pathDistance(current.path);
        if (current.path.length > 1 && feet > 0 && !current.token.parked) {
          const entry: MapTrailEntry = {
            tokenId: current.token.id,
            actorId: current.token.actorId,
            fromX: current.token.x,
            fromY: current.token.y,
            toX: clampedX,
            toY: clampedY,
            width: current.token.width,
            height: current.token.height,
            path: current.path,
            feet,
            actions: actionsFor(feet, current.token.speed),
            speed: current.token.speed,
            at: Date.now(),
          };
          trails = upsertTrailHistory(trails, entry, trailSettings.maxTrails);
          emitTrails();
        }
        onmanualmove?.(current.token.actorId);
        void run({ type: 'moveToken', sceneId: scene.id, tokenId: current.token.id, x: clampedX, y: clampedY, parked: false, parkSlot: null });
      } else {
        onselect(current.token.actorId);
      }
    } else if (current.kind === 'cone') {
      const { sx, sy } = local(event);
      // Нажал и отпустил, не потянув: направление выбирается мышью, следующее нажатие ставит конус.
      if (Math.abs(sx - current.sx) + Math.abs(sy - current.sy) < 6) {
        coneFrom = { base: current.base };
        note = 'Наведи мышь — куда направить конус (по прямой или по диагонали), нажми — поставить. Esc — отмена.';
        return;
      }
      const apex = coneApex(current.base, current.direction, current.point);
      void addTemplate({ type: 'cone', x: apex.x, y: apex.y, size: templateSize, direction: current.direction, width: 5, tokenId: null });
    } else if (current.kind === 'template') {
      const direction = directionTo(current.origin, world, event.shiftKey);
      void addTemplate({ type: current.type, x: current.origin.x, y: current.origin.y, size: templateSize, direction, width: 5, tokenId: null });
    } else if (current.kind === 'offset' && gridDraft) {
      const draft = gridDraft;
      void run({ type: 'grid', sceneId: scene.id, offsetX: Math.round(draft.offsetX * 10) / 10, offsetY: Math.round(draft.offsetY * 10) / 10 }).then(() => (gridDraft = null));
    }
  }

  function ondblclick(event: MouseEvent): void {
    if (tool === 'wall') {
      wallStart = null;
      return;
    }
    const token = tokenAt(local(event).world);
    if (token) onsheet(token.actorId);
  }

  function onwheel(event: WheelEvent): void {
    event.preventDefault();
    const { sx, sy, world } = local(event);
    const zoom = Math.min(3, Math.max(0.08, cam.zoom * (event.deltaY < 0 ? 1.15 : 1 / 1.15)));
    cam = { zoom, x: world.x - sx / zoom, y: world.y - sy / zoom };
  }

  function onkeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
    if (event.key === 'Escape') {
      wallStart = null;
      coneFrom = null;
      clearTrails();
      trailMenuOpen = false;
      ruler = null;
      drag = null;
      placing = null;
      note = '';
      if (pending) onpendingdone();
      if (tool !== 'grid') tool = 'select';
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && activeTemplate && scene) {
      void run({ type: 'removeTemplate', sceneId: scene.id, templateId: activeTemplate.id });
      selectedTemplate = null;
    }
  }

  $effect(() => {
    if (!hostEl) return;
    const observer = new ResizeObserver(() => {
      width = hostEl!.clientWidth;
      height = hostEl!.clientHeight;
    });
    observer.observe(hostEl);
    return () => observer.disconnect();
  });

  // Для самопроверки: где на экране точка карты — так проверка «водит мышью» по настоящей карте.
  $effect(() => {
    const host = window as unknown as Record<string, unknown>;
    host['__lodgeMap'] = {
      toScreen: (x: number, y: number) => {
        const rect = canvasEl?.getBoundingClientRect();
        return rect ? { x: rect.left + (x - cam.x) * cam.zoom, y: rect.top + (y - cam.y) * cam.zoom } : null;
      },
    };
    return () => {
      delete host['__lodgeMap'];
    };
  });

  // Колесо мыши: обработчик не «пассивный», иначе страница прокручивается вместо масштаба.
  $effect(() => {
    const canvas = canvasEl;
    if (!canvas) return;
    canvas.addEventListener('wheel', onwheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onwheel);
  });

  function chooseTool(next: Tool): void {
    tool = next;
    wallStart = null;
    placing = null;
    previewInactiveGrid = false;
    if (next !== 'ruler') ruler = null;
    note = '';
  }

  async function createScene(): Promise<void> {
    const name = newName.trim();
    if (!name) return;
    creating = false;
    newName = '';
    await run({ type: 'create', name });
  }

  async function renameScene(): Promise<void> {
    if (!scene || !renameValue.trim()) return;
    renaming = false;
    await run({ type: 'rename', sceneId: scene.id, name: renameValue });
  }

  async function setGrid(field: 'cols' | 'rows' | 'cell' | 'offsetX' | 'offsetY', value: number): Promise<void> {
    if (!scene || !Number.isFinite(value)) return;
    previewInactiveGrid = false;
    await run({ type: 'grid', sceneId: scene.id, [field]: value });
    gridDraft = null;
  }

  async function setGridStyle(patch: { color?: string; opacity?: number }): Promise<void> {
    if (!scene) return;
    await run({ type: 'grid', sceneId: scene.id, gridColor: patch.color, gridOpacity: patch.opacity });
    gridStyleDraft = null;
  }

  async function setBackgroundOpacity(value: number): Promise<void> {
    if (!scene || !Number.isFinite(value)) return;
    await run({ type: 'backgroundOpacity', sceneId: scene.id, opacity: Math.min(1, Math.max(0, value)) });
    imageOpacityDraft = null;
  }

  const distanceToTarget = $derived(selectedToken && targetToken && selectedToken.id !== targetToken.id ? rectDistance(tokenRect(selectedToken), tokenRect(targetToken)) : null);
</script>

<svelte:window {onkeydown} />

<div class="map">
  <div class="bar">
    {#if creating}
      <input type="text" placeholder="Название карты" maxlength="80" bind:value={newName} onkeydown={(event) => (event.key === 'Enter' ? void createScene() : event.key === 'Escape' ? (creating = false) : null)} />
      <button class="primary small" disabled={!newName.trim()} onclick={() => void createScene()}>Создать</button>
      <button class="plain" onclick={() => (creating = false)}>Отмена</button>
    {:else if renaming && scene}
      <input type="text" maxlength="80" bind:value={renameValue} onkeydown={(event) => (event.key === 'Enter' ? void renameScene() : event.key === 'Escape' ? (renaming = false) : null)} />
      <button class="plain" onclick={() => void renameScene()}>Сохранить</button>
    {:else}
      <select value={scene?.id ?? ''} onchange={(event) => void run({ type: 'activate', sceneId: event.currentTarget.value || null })} title="Открытая карта">
        {#if !scene}<option value="">— карты нет —</option>{/if}
        {#each scenes as entry (entry.id)}<option value={entry.id}>{entry.name}</option>{/each}
      </select>
      <button class="plain" onclick={() => ((creating = true), (newName = `Карта ${scenes.length + 1}`))}>+ Карта</button>
      {#if scene}
        <button class="plain" title="Переименовать карту" onclick={() => ((renameValue = scene!.name), (renaming = true))}>✎</button>
        {#if encounterOffMap > 0}<button class="plain" title="Поставить на карту всех участников боя, которых на ней ещё нет" onclick={() => void run({ type: 'placeEncounter', sceneId: scene!.id })}>Расставить бой ({encounterOffMap})</button>{/if}
        <span class="spacer"></span>
        <div class="trail-wrap">
          <button
            class="plain"
            class:active-pill={trailSettings.enabled && trails.length > 0}
            title="Настройки следа перемещения и «призраков»"
            onclick={() => (trailMenuOpen = !trailMenuOpen)}
          >След{#if trails.length > 0} ({trails.length}){/if}</button>
          {#if trailMenuOpen}
            <div class="trail-pop" role="dialog" aria-label="Настройки следа перемещения">
              <label class="check-row">
                <input
                  type="checkbox"
                  checked={trailSettings.enabled}
                  onchange={(e) => saveTrailSettings({ ...trailSettings, enabled: e.currentTarget.checked })}
                />
                <span>Показывать призрак и след перемещения</span>
              </label>
              <div class="trail-count-row">
                <span class="dim small">Запоминать:</span>
                {#each [1, 2, 3] as n (n)}
                  <button
                    class="small"
                    class:primary={trailSettings.maxTrails === n}
                    onclick={() => saveTrailSettings({ ...trailSettings, maxTrails: n as 1 | 2 | 3 })}
                  >{n}</button>
                {/each}
              </div>
              <button class="small plain" disabled={trails.length === 0} onclick={() => { clearTrails(); trailMenuOpen = false; }}>
                Очистить следы (Esc)
              </button>
            </div>
          {/if}
        </div>
        {#if trails.length > 0}
          <button class="plain" title="Убрать все следы перемещения (Esc)" onclick={clearTrails}>✕ след</button>
        {/if}
        {#if cameraSnapshot?.connected}
          <span
            class="cam-badge"
            class:ok={cameraSnapshot.cornersFound === 4 && !cameraSnapshot.usedFallback}
            class:warn={cameraSnapshot.usedFallback || (cameraSnapshot.capturing && cameraSnapshot.cornersFound < 4)}
            title={cameraSnapshot.warning ?? 'Состояние камеры карты'}
          >
            📷 {cameraSnapshot.usedFallback ? 'удерж.' : `${cameraSnapshot.cornersFound}/4`}
          </span>
          <button
            class="plain"
            class:active-pill={cameraSnapshot.capturing}
            title={cameraSnapshot.capturing ? 'Поставить захват камеры на паузу' : 'Начать захват поля (раз в 1–2 с)'}
            onclick={() => oncameracontrol?.({ type: cameraSnapshot!.capturing ? 'pause-capture' : 'start-capture' })}
          >{cameraSnapshot.capturing ? '⏸ Пауза' : '▶ Захват'}</button>
        {/if}
        {#if onopenbind}
          <button class="plain" title="Быстро привязать группы жетонов к врагам встречи" onclick={onopenbind}>Привязать</button>
        {/if}
        <button class="plain" title="5-секундная калибровка цветов подложек миниатюр" onclick={() => { cameraInitialTab = 'calibrate'; cameraOpen = true; }}>Цвета</button>
        <button class="plain" title="Генератор наклеек-меток и печатного PDF (A4, 1:1)" onclick={() => (markerGenOpen = true)}>Метки PDF</button>
        <button class="plain" title="Открыть камеру карты и проверку меток" onclick={() => { cameraInitialTab = 'setup'; cameraOpen = true; }}>Камера</button>
        {#if !isPopout}
          <button class="plain" title="Вынести карту в отдельное окно (например, на второй монитор)" onclick={() => void window.lodge.openMapWindow()}>⧉ Окно</button>
        {/if}
        <button class="plain" title="Вся карта в окне" onclick={fit}>Вписать</button>
        <button class="plain danger" title="Удалить эту карту" onclick={() => (confirmRemove = true)}>Удалить</button>
      {/if}
    {/if}
  </div>

  {#if !scene}
    <div class="empty">
      <p>Карт пока нет.</p>
      <p class="dim">Карта нужна, чтобы программа сама считала расстояние, досягаемость, фланкирование, ауры, шаг дистанции и малое укрытие от существ на пути.</p>
      <button class="primary" onclick={() => ((creating = true), (newName = 'Карта 1'))}>+ Создать карту</button>
    </div>
  {:else}
    <div class="body">
      <div class="tools">
        {#each TOOLS as entry (entry.id)}
          {#if entry.id === 'wall'}<div class="tool-sep" aria-hidden="true"></div>{/if}
          <button class="tool" class:active={tool === entry.id} title="{entry.label}. {entry.hint}" onclick={() => chooseTool(entry.id)}>
            <span class="tool-icon">{entry.icon}</span>
            <span class="tool-label">{entry.label}</span>
          </button>
        {/each}
        {#if ['burst', 'cone', 'line', 'emanation'].includes(tool)}
          <label class="size" title="Размер шаблона в футах">
            <input type="number" min="5" max="500" step="5" bind:value={templateSize} />
            <span>фт</span>
          </label>
        {:else if tool === 'ruler'}
          <div class="ruler-mode" title="Режим линейки при разнице высот">
            <button class="tool-sub" class:active={rulerMode === 'flat'} onclick={() => (rulerMode = 'flat')}>Плоско</button>
            <button class="tool-sub" class:active={rulerMode === 'hypotenuse'} onclick={() => (rulerMode = 'hypotenuse')}>По гипотенузе</button>
          </div>
        {/if}
        {#if scene.templates.length}
          <button class="tool small" title="Убрать все шаблоны с карты" onclick={() => void run({ type: 'clearTemplates', sceneId: scene!.id })}>✕ шабл.</button>
        {/if}
      </div>

      <div class="viewport" bind:this={hostEl}>
        <canvas
          bind:this={canvasEl}
          style="width: {width}px; height: {height}px"
          class:crosshair={tool !== 'select' || Boolean(placing)}
          {onpointerdown}
          {onpointermove}
          {onpointerup}
          onpointerleave={() => (hover = null)}
          {ondblclick}
          oncontextmenu={(event) => event.preventDefault()}
        ></canvas>

        <div class="hint">{note || (placing ? `Нажми на клетку — туда встанет «${actorById.get(placing)?.name ?? ''}». Esc — отмена.` : toolInfo.hint)}</div>

        {#if tool === 'grid'}
          <div class="panel grid-panel">
            <h4>Сетка</h4>
            <label>Клеток в ширину <input type="number" min="5" max="200" value={scene.cols} onchange={(event) => void setGrid('cols', Number(event.currentTarget.value))} /></label>
            <label>Клеток в высоту <input type="number" min="5" max="200" value={scene.rows} onchange={(event) => void setGrid('rows', Number(event.currentTarget.value))} /></label>
            {#if background}
              <label title="Сколько пикселей картинки приходится на одну клетку (5 футов)">
                Клетка на картинке, пикс.
                <input type="number" min="4" max="1000" step="0.5" value={background.cell} onchange={(event) => void setGrid('cell', Number(event.currentTarget.value))} />
              </label>
              <input type="range" min="20" max="300" step="0.5" value={background.cell} oninput={(event) => ((previewInactiveGrid = false), (gridDraft = { cell: Number(event.currentTarget.value), offsetX: background!.offsetX, offsetY: background!.offsetY }))} onchange={(event) => void setGrid('cell', Number(event.currentTarget.value))} />
              <label>Сдвиг по X <input type="number" step="0.5" value={Math.round(background.offsetX * 10) / 10} onchange={(event) => void setGrid('offsetX', Number(event.currentTarget.value))} /></label>
              <label>Сдвиг по Y <input type="number" step="0.5" value={Math.round(background.offsetY * 10) / 10} onchange={(event) => void setGrid('offsetY', Number(event.currentTarget.value))} /></label>
              <p class="dim small">Картинка {background.width}×{background.height}. Тяни картинку мышью, чтобы линии сетки легли на её клетки.</p>
              <button class="plain" onclick={() => { const bg = background!; void run({ type: 'grid', sceneId: scene!.id, cols: Math.ceil(bg.width / bg.cell), rows: Math.ceil(bg.height / bg.cell) }); }}>Размер карты — по картинке</button>
              {#if onalignedbackground}
                <button class="small primary" onclick={() => (alignOpen = true)}>Выровнять фото…</button>
              {/if}
            {:else}
              <p class="dim small">Картинки нет — подойдёт и пустая сетка. Инструмент «Картинка» слева подложит карту.</p>
            {/if}
            <div class="panel-sep">
              <div class="subhead">Сетка вне режима «Сетка»</div>
              <label>
                Цвет
                <input
                  type="color"
                  aria-label="Цвет неактивной сетки"
                  value={gridStyle.color}
                  oninput={(event) => ((previewInactiveGrid = true), (gridStyleDraft = { color: event.currentTarget.value, opacity: gridStyle.opacity }))}
                  onchange={(event) => void setGridStyle({ color: event.currentTarget.value })}
                />
              </label>
              <div class="swatches">
                {#each GRID_SWATCHES as swatch (swatch)}
                  <button
                    type="button"
                    class="swatch"
                    class:active={gridStyle.color.toLowerCase() === swatch}
                    style="background: {swatch}"
                    title={swatch}
                    aria-label="Цвет сетки {swatch}"
                    onclick={() => ((previewInactiveGrid = true), (gridStyleDraft = null), void setGridStyle({ color: swatch }))}
                  ></button>
                {/each}
              </div>
              <div class="range-head">
                <span>Прозрачность</span>
                <span class="dim small">{Math.round(gridStyle.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                aria-label="Прозрачность неактивной сетки"
                value={Math.round(gridStyle.opacity * 100)}
                oninput={(event) => ((previewInactiveGrid = true), (gridStyleDraft = { color: gridStyle.color, opacity: Number(event.currentTarget.value) / 100 }))}
                onchange={(event) => void setGridStyle({ opacity: Number(event.currentTarget.value) / 100 })}
              />
              <label class="check-row">
                <input type="checkbox" bind:checked={previewInactiveGrid} />
                <span>Показать на карте как вне «Сетки»</span>
              </label>
              {#if gridStyle.color.toLowerCase() !== DEFAULT_GRID_COLOR || Math.abs(gridStyle.opacity - DEFAULT_GRID_OPACITY) > 0.005}
                <button class="plain small" onclick={() => ((previewInactiveGrid = true), (gridStyleDraft = null), void setGridStyle({ color: DEFAULT_GRID_COLOR, opacity: DEFAULT_GRID_OPACITY }))}>Сбросить вид</button>
              {/if}
            </div>
          </div>
        {:else if tool === 'image'}
          <div class="panel image-panel">
            <h4>Картинка</h4>
            <div class="row">
              <button class="primary small" onclick={() => onbackground(scene!.id, false)}>{scene.background ? 'Заменить картинку…' : 'Вставить картинку…'}</button>
              {#if scene.background}
                <button class="plain danger small" onclick={() => onbackground(scene!.id, true)}>Убрать картинку</button>
                {#if onalignedbackground}
                  <button class="small primary" onclick={() => (alignOpen = true)}>Выровнять фото…</button>
                {/if}
              {/if}
            </div>
            {#if background}
              <div class="range-head">
                <span>Прозрачность</span>
                <span class="dim small">{Math.round(background.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="1"
                aria-label="Прозрачность картинки карты"
                value={Math.round(background.opacity * 100)}
                oninput={(event) => (imageOpacityDraft = Number(event.currentTarget.value) / 100)}
                onchange={(event) => void setBackgroundOpacity(Number(event.currentTarget.value) / 100)}
              />
              <p class="dim small">Картинка {background.width}×{background.height}.</p>
            {:else}
              <p class="dim small">Картинка не выбрана. Нажми «Вставить картинку…», чтобы подложить карту.</p>
            {/if}
          </div>
        {:else if activeTemplate}
          {@const inside = insideOf(activeTemplate)}
          <div class="panel">
            <h4>{activeTemplate.label}</h4>
            <p class="small">{inside.length ? `В области: ${inside.map((id) => actorById.get(id)?.name ?? '?').join(', ')}` : 'В области никого.'}</p>
            {#if activeTemplate.origin && activeTemplate.origin.save === false}
              <!-- Заклинание без спасброска: испытание не предлагаем, оно ему не положено. -->
              <p class="small dim">{activeTemplate.origin.effect ? areaNote(activeTemplate.origin.area ?? null) : 'У этого заклинания нет спасброска и нет готового эффекта.'}</p>
              {#if activeTemplate.origin.effect}
                <div class="row">
                  <button class="small primary" disabled={!inside.length} title="Повесить эффект заклинания по правилам: кому он положен (повторно — обновит длительность)" onclick={() => oneffect(activeTemplate!, inside, 'auto')}>Эффект {SIDE_LABEL[activeTemplate.origin.area?.side ?? 'allies']}</button>
                  {#each SIDES.filter((item) => item !== (activeTemplate!.origin!.area?.side ?? 'allies')) as other (other)}
                    <button class="small" disabled={!inside.length} title="Повесить эффект другим, чем по правилам" onclick={() => oneffect(activeTemplate!, inside, other)}>{SIDE_SHORT[other]}</button>
                  {/each}
                </div>
              {/if}
            {/if}
            <div class="row">
              {#if !activeTemplate.origin || activeTemplate.origin.save !== false}
                <button class="small primary" disabled={!inside.length} onclick={() => onsave(activeTemplate!, inside)}>Испытание…</button>
              {/if}
              <button class="plain" onclick={() => { void run({ type: 'removeTemplate', sceneId: scene!.id, templateId: activeTemplate!.id }); selectedTemplate = null; }}>Убрать</button>
            </div>
          </div>
        {:else if selectedToken}
          {@const actor = actorById.get(selectedToken.actorId)}
          {#if actor}
            <div class="panel">
              <h4>{actor.name}</h4>
              <p class="small">
                {actor.line}{#if actor.hp} · ОЗ {actor.hp.value}/{actor.hp.max}{/if}{#if actor.ac !== null} · КБ {actor.ac}{/if}
              </p>
              {#if distanceToTarget !== null}
                {@const dh = Math.abs(selectedToken.elevation - (targetToken?.elevation ?? 0))}
                <p class="small">
                  До цели ({actorById.get(targetId ?? '')?.name}): <strong>{distanceToTarget} фт</strong>
                  {#if dh > 0}<span class="dim"> (по гипотенузе {hypotenuseDistance(distanceToTarget, dh).feet} фт)</span>{/if}
                </p>
              {/if}
              <div class="row elev-row">
                <span class="small dim">Высота:</span>
                <button class="small" onclick={() => void run({ type: 'setElevation', sceneId: scene!.id, tokenId: selectedToken!.id, elevation: selectedToken!.elevation - 5 })}>−5</button>
                <input
                  class="elev-input"
                  type="number"
                  step="5"
                  aria-label="Высота в футах"
                  value={selectedToken.elevation}
                  onchange={(event) => void run({ type: 'setElevation', sceneId: scene!.id, tokenId: selectedToken!.id, elevation: Math.trunc(Number(event.currentTarget.value) || 0) })}
                />
                <span class="small dim">фт</span>
                <button class="small" onclick={() => void run({ type: 'setElevation', sceneId: scene!.id, tokenId: selectedToken!.id, elevation: selectedToken!.elevation + 5 })}>+5</button>
                {#if selectedToken.elevation !== 0}
                  <button class="small plain" onclick={() => void run({ type: 'setElevation', sceneId: scene!.id, tokenId: selectedToken!.id, elevation: 0 })}>0</button>
                {/if}
              </div>
              {#if selectedToken.auras.length}<p class="small dim">Ауры: {selectedToken.auras.map((aura) => `${aura.radius} фт`).join(', ')}</p>{/if}
              <div class="row">
                <button class="small" onclick={() => onsheet(actor.id)}>Лист</button>
                <button
                  class="small"
                  onclick={() => (ontoggleTarget ? ontoggleTarget(actor.id) : ontarget(targetId === actor.id ? null : actor.id))}
                >
                  {targetId === actor.id ? 'Снять цель' : extraTargetIds.includes(actor.id) ? 'Снять доп. цель' : targetId ? '＋ Доп. цель' : '◎ Цель'}
                </button>
                <button class="plain" onclick={() => void run({ type: 'removeToken', sceneId: scene!.id, tokenId: selectedToken!.id })}>С карты</button>
              </div>
            </div>
          {/if}
        {/if}
      </div>
    </div>

    {#if auraPrompts.length}
      <div class="aura-prompts" role="status" aria-live="polite">
        {#each auraPrompts as ap (ap.id)}
          <div class="aura-prompt-card">
            <span class="aura-prompt-text">
              <b>Аура «{ap.name}»</b> ({ap.sourceActorName}) → {ap.targetName}
            </span>
            <button type="button" class="small primary" onclick={() => onaurasave?.(ap)}>
              Спасбросок (КС {ap.dc})
            </button>
            <button type="button" class="plain small" title="Скрыть подсказку" onclick={() => ondismissaura?.(ap.id)}>✕</button>
          </div>
        {/each}
      </div>
    {/if}

    {#if offMap.length}
      <div class="offmap">
        <span class="dim small">Не на карте:</span>
        {#each offMap as actor (actor.id)}
          <button class="chip" class:party={actor.alliance === 'party'} class:enemy={actor.alliance === 'opposition'} class:active={placing === actor.id} title="Нажми, затем нажми на клетку карты" onclick={() => ((placing = placing === actor.id ? null : actor.id), (tool = 'select'))}>{actor.name}</button>
        {/each}
      </div>
    {/if}
  {/if}
</div>

{#if alignOpen && scene?.background && onalignedbackground}
  <MapAlignDialog
    sceneId={scene.id}
    src={scene.background.src}
    width={scene.background.width}
    height={scene.background.height}
    onapply={(payload) => onalignedbackground!(scene!.id, payload)}
    onclose={() => (alignOpen = false)}
  />
{/if}

{#if cameraOpen}
  <MapCameraDialog
    initialCols={scene?.cols ?? 0}
    initialRows={scene?.rows ?? 0}
    initialTab={cameraInitialTab}
    {cameraConfig}
    liveAnalysis={cameraLiveAnalysis}
    liveFrameDataUrl={cameraLiveFrameUrl}
    liveSeq={cameraLiveSeq}
    onanalysis={oncameraanalysis}
    capturing={cameraSnapshot?.capturing ?? false}
    captureState={cameraSnapshot?.captureState ?? (cameraSnapshot?.capturing ? 'capturing' : 'stopped')}
    activeBindings={cameraSnapshot?.activeBindings ?? cameraConfig?.heroBindings ?? {}}
    sceneTokens={scene?.tokens ?? []}
    {actors}
    onupdateconfig={oncameraupdateconfig}
    oncaptureaction={(action) => oncameracontrol?.(action)}
    onopenbind={() => { cameraOpen = false; onopenbind?.(); }}
    onopenmarkergen={() => { cameraOpen = false; markerGenOpen = true; }}
    oncalibrationchanged={() => oncameracontrol?.({ type: 'reload-calibration' })}
    onapplybackground={scene && onalignedbackground ? (payload) => onalignedbackground!(scene!.id, payload) : undefined}
    onclose={() => (cameraOpen = false)}
  />
{/if}

{#if markerGenOpen}
  <MarkerGeneratorDialog onclose={() => (markerGenOpen = false)} />
{/if}

{#if confirmRemove && scene}
  <div class="shade">
    <div class="dialog" role="dialog" aria-label="Удалить карту">
      <h3>Удалить карту «{scene.name}»?</h3>
      <p>Картинка, жетоны, стены и шаблоны этой карты пропадут. Сами персонажи и существа останутся в кампании.</p>
      <div class="row end">
        <button class="plain" onclick={() => (confirmRemove = false)}>Оставить</button>
        <button class="danger" onclick={() => { confirmRemove = false; void run({ type: 'remove', sceneId: scene!.id }); }}>Удалить</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .map {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
    min-width: 0;
  }

  .bar {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 40px;
    padding: 5px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
    flex-wrap: wrap;
  }

  .bar select,
  .bar input {
    font: inherit;
    font-size: 13px;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    padding: 3px 7px;
    max-width: 260px;
  }

  .spacer {
    flex: 1;
  }

  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  .tools {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 4px;
    background: var(--bg-raised);
    border-right: 1px solid var(--line);
    width: 62px;
    overflow-y: auto;
  }

  .tool-sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--line-strong);
    flex-shrink: 0;
  }

  .tool {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 5px 2px;
    background: transparent;
    border: 1px solid transparent;
    border-radius: 6px;
    color: var(--text-dim);
  }

  .tool:hover:not(:disabled) {
    color: var(--text);
    background: var(--bg-panel);
  }

  .tool.active {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
    background: var(--bg-panel);
  }

  .tool.small {
    font-size: 11px;
  }

  .tool-icon {
    font-size: 17px;
    line-height: 1;
  }

  .tool-label {
    font-size: 10.5px;
    line-height: 1.1;
  }

  .size {
    display: flex;
    align-items: center;
    gap: 2px;
    font-size: 12px;
    color: var(--text-dim);
    padding: 2px;
  }

  .size input {
    width: 48px;
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 2px 3px;
  }

  .viewport {
    position: relative;
    flex: 1;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  canvas {
    display: block;
    touch-action: none;
  }

  canvas.crosshair {
    cursor: crosshair;
  }

  .hint {
    position: absolute;
    left: 10px;
    bottom: 10px;
    max-width: min(640px, 80%);
    padding: 5px 11px;
    font-size: 12px;
    color: var(--text-soft);
    background: rgba(23, 33, 28, 0.94);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    backdrop-filter: blur(8px);
    pointer-events: none;
  }

  .panel {
    position: absolute;
    top: 10px;
    right: 10px;
    width: 244px;
    max-height: calc(100% - 60px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    background: rgba(23, 33, 28, 0.94);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(8px);
    font-size: 13px;
  }

  .panel h4 {
    margin: 0;
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-size: 15px;
    line-height: 1.2;
  }

  .panel p {
    margin: 0;
    line-height: 1.3;
  }

  .grid-panel label {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }

  .grid-panel input[type='number'] {
    width: 80px;
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 2px 4px;
  }

  .grid-panel input[type='range'],
  .image-panel input[type='range'] {
    accent-color: var(--gold);
    width: 100%;
  }

  .grid-panel input[type='color'] {
    width: 44px;
    height: 24px;
    padding: 1px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    cursor: pointer;
  }

  .panel-sep {
    margin-top: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--line);
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .subhead {
    font-size: 12px;
    font-weight: 600;
    color: var(--gold);
  }

  .swatches {
    display: flex;
    gap: 5px;
    flex-wrap: wrap;
  }

  .swatch {
    width: 20px;
    height: 20px;
    padding: 0;
    border-radius: 50%;
    border: 1px solid var(--line-strong);
  }

  .swatch.active {
    outline: 2px solid var(--gold-bright);
    outline-offset: 1px;
  }

  .check-row {
    justify-content: flex-start !important;
    gap: 6px;
    font-size: 12px;
    color: var(--text-dim);
    cursor: pointer;
  }

  .range-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 4px;
  }

  .row {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .row.end {
    justify-content: flex-end;
  }

  .aura-prompts {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 5px 10px;
    background: rgba(24, 28, 25, 0.94);
    border-top: 1px solid var(--gold-dim);
  }

  .aura-prompt-card {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: 6px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    font-size: 12.5px;
  }

  .aura-prompt-text {
    color: var(--text);
  }

  .offmap {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-top: 1px solid var(--line-strong);
    background: var(--bg-raised);
    overflow-x: auto;
    white-space: nowrap;
  }

  .chip {
    padding: 2px 9px;
    font-size: 13px;
    border-radius: 12px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
  }

  .chip.party {
    border-color: #43b06e;
  }

  .chip.enemy {
    border-color: #c8463a;
  }

  .chip.active {
    background: var(--bg-panel);
    border-color: var(--gold-bright);
    color: var(--gold-bright);
  }

  .empty {
    padding: 28px 24px;
    max-width: 620px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    align-items: flex-start;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 3px 10px;
    font-size: 13px;
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  button.small {
    padding: 3px 10px;
    font-size: 13px;
  }

  .dim {
    color: var(--text-dim);
  }

  .danger {
    border-color: var(--bad);
    color: var(--bad);
  }

  .shade {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(460px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
  }

  .elev-row {
    align-items: center;
    margin: 4px 0;
  }

  .elev-input {
    width: 54px;
    padding: 2px 4px;
    font: inherit;
    font-size: 13px;
    text-align: center;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .ruler-mode {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
  }

  .tool-sub {
    padding: 3px 4px;
    font-size: 11px;
    line-height: 1.15;
    border-radius: var(--radius);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    color: var(--text-dim);
  }

  .tool-sub.active {
    background: var(--bg-panel);
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .trail-wrap {
    position: relative;
  }

  .trail-pop {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 50;
    width: 248px;
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
  }

  .trail-count-row {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .trail-count-row button {
    min-width: 30px;
    padding: 2px 8px;
  }

  .active-pill {
    border-color: var(--gold) !important;
    color: var(--gold-bright) !important;
    background: rgba(224, 189, 106, 0.14) !important;
  }

  .cam-badge {
    font-size: 11.5px;
    padding: 2px 7px;
    border-radius: 99px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    color: var(--text-dim);
    white-space: nowrap;
  }

  .cam-badge.ok {
    border-color: #43b06e;
    color: #84e8aa;
  }

  .cam-badge.warn {
    border-color: #d9a441;
    color: #ffd166;
  }
</style>
