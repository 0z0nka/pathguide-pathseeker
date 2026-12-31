/**
 * Карты кампании : сцены с сеткой, картинкой, жетонами, стенами и шаблонами областей.
 *
 * Сцена — документ системы (ScenePF2e) с вложенными жетонами (TokenDocumentPF2e): так расстояния, фланкирование
 * и ауры считает код PF2e. Стены — только для вида  и шаблоны областей лежат в flags.lodge.
 * Сетка в сцене всегда одна: клетка — GRID пикселей; картинка карты подгоняется под неё масштабом и сдвигом.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { GRID, type TemplateType } from '../map/geometry.ts';

type Any = any;
type Json = Record<string, unknown>;

/** Цвет и прозрачность неактивной сетки по умолчанию. */
export const DEFAULT_GRID_COLOR = '#e6cd8c';
export const DEFAULT_GRID_OPACITY = 0.22;

/** Картинка карты: файл, его размер в пикселях, сколько пикселей картинки в одной клетке и сдвиг сетки. */
export interface SceneBackground {
  src: string;
  width: number;
  height: number;
  /** Пикселей картинки в одной клетке (5 футах). */
  cell: number;
  /** На сколько пикселей картинки сдвинута сетка от левого верхнего угла. */
  offsetX: number;
  offsetY: number;
  /** Прозрачность картинки (0..1). */
  opacity: number;
}

export interface WallData {
  id: string;
  /** Отрезок: x1, y1, x2, y2 — пиксели сцены. */
  c: [number, number, number, number];
}

export interface TemplateData {
  id: string;
  type: TemplateType;
  x: number;
  y: number;
  /** Радиус или длина в футах. */
  size: number;
  /** Направление конуса и линии в градусах (0 — вправо, по часовой). */
  direction: number;
  /** Ширина линии в футах. */
  width: number;
  /** Эманация: от какого жетона. */
  tokenId: string | null;
  /** Подпись: название заклинания или «Всплеск 20 фт». */
  label: string;
  /** Чьё это заклинание — чтобы из шаблона сразу провести испытание. */
  /**
   * save — у заклинания есть спасбросок; effect — у него есть готовый эффект (бафф союзникам в области).
   * У шаблонов, поставленных до версии 0.0.7, этих отметок нет. area — тип ауры или эманации и кому эффект.
   */
  origin: { actorId: string; spellId: string; rank: number | null; variantId?: string | null; book?: { entryId: string; slot: number | null; spendSlot: boolean };
    itemActivation?: { activationId:string; statistic:'fortitude'|'reflex'|'will'; dc:number; basic:boolean };
    itemSpell?: { cast: import('./item-spells.ts').ItemCastContext; statistic: 'fortitude' | 'reflex' | 'will'; basic: boolean; dc: number | null;
      variants?: import('./view.ts').SpellVariantView[]; hasDamage: boolean }; save?: boolean; effect?: boolean; area?: { kind: 'own-aura' | 'aura' | 'once'; side: 'self' | 'allies' | 'enemies' | 'all' } | null } | null;
}

export interface TokenView {
  id: string;
  actorId: string;
  x: number;
  y: number;
  /** Размер в клетках: 0.5 у крошечных, 1, 2, 3, 4. */
  width: number;
  height: number;
  hidden: boolean;
  /** Скорость на земле в футах: за одно действие «Шаг» (Stride) — столько; след хода на карте считает действия. */
  speed: number;
  /** Ауры существа: радиус в футах и цвета из данных системы. */
  auras: { slug: string; radius: number; label: string; border: string | null; fill: string | null }[];
  /** Высота полёта (или погружения) в футах для показа на карте и 3D-линейки; в расчёт боя не входит. */
  elevation: number;
  /** Жетон временно убран со стола и вынесен на запасную полосу за краем карты (не задевает ауры и шаблоны). */
  parked: boolean;
  /** Индекс слота в запасной полосе за краем карты (null — жетон на основном поле). */
  parkSlot: number | null;
}

export interface SceneView {
  id: string;
  name: string;
  cols: number;
  rows: number;
  /** Цвет линий сетки в неактивном режиме («#rrggbb»). */
  gridColor: string;
  /** Прозрачность линий сетки в неактивном режиме (0..1). */
  gridOpacity: number;
  background: SceneBackground | null;
  tokens: TokenView[];
  walls: WallData[];
  templates: TemplateData[];
}

export interface SceneBrief {
  id: string;
  name: string;
  active: boolean;
}

/** Команды карты. Перемещения жетонов, стены и шаблоны в журнал не пишутся: их и так видно на карте. */
export type SceneCommand =
  | { type: 'create'; name: string; cols?: number; rows?: number }
  | { type: 'rename'; sceneId: string; name: string }
  | { type: 'remove'; sceneId: string }
  | { type: 'activate'; sceneId: string | null }
  /** Размер карты в клетках, подгонка картинки и вид сетки в неактивном режиме. */
  | { type: 'grid'; sceneId: string; cols?: number; rows?: number; cell?: number; offsetX?: number; offsetY?: number; gridColor?: string; gridOpacity?: number }
  /** Картинка карты: файл уже лежит в папке кампании; null — убрать. Размер карты подстраивается под картинку. */
  | { type: 'background'; sceneId: string; src: string | null; width?: number; height?: number }
  /** Прозрачность картинки карты (0..1). */
  | { type: 'backgroundOpacity'; sceneId: string; opacity: number }
  | { type: 'placeToken'; sceneId: string; actorId: string; x: number; y: number; parked?: boolean }
  | { type: 'moveToken'; sceneId: string; tokenId: string; x: number; y: number; allowOutside?: boolean; parked?: boolean; parkSlot?: number | null }
  | { type: 'removeToken'; sceneId: string; tokenId: string }
  /** Расставить на карте всех участников идущей встречи, кого на ней ещё нет. */
  | { type: 'placeEncounter'; sceneId: string }
  | { type: 'addWall'; sceneId: string; c: [number, number, number, number] }
  | { type: 'removeWall'; sceneId: string; wallId: string }
  | { type: 'clearWalls'; sceneId: string }
  | { type: 'addTemplate'; sceneId: string; template: Omit<TemplateData, 'id'> }
  | { type: 'removeTemplate'; sceneId: string; templateId: string }
  | { type: 'clearTemplates'; sceneId: string }
  | { type: 'setElevation'; sceneId: string; tokenId: string; elevation: number };

/** Размер жетона в клетках по размеру существа. */
export const SIZE_SQUARES: Record<string, number> = { tiny: 0.5, sm: 1, med: 1, lg: 2, huge: 3, grg: 4 };

export function tokenSizeOf(actor: Any): number {
  const size = actor?.system?.traits?.size?.value ?? actor?.size ?? 'med';
  return SIZE_SQUARES[String(size)] ?? 1;
}

const finite = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const clampInt = (value: unknown, min: number, max: number, fallback: number): number => Math.min(max, Math.max(min, Math.round(finite(Number(value), fallback))));

/** Новая сцена: пустая карта cols × rows клеток (по умолчанию 39 × 27). */
export function newSceneSource(name: string, cols = 39, rows = 27): Json {
  const c = clampInt(cols, 5, 200, 39);
  const r = clampInt(rows, 5, 200, 27);
  return {
    name: name.trim().slice(0, 80) || 'Карта',
    width: c * GRID,
    height: r * GRID,
    grid: { size: GRID, distance: 5, units: 'ft', type: 1 },
    background: {},
    tokens: [],
    flags: { lodge: { walls: [], templates: [], grid: { color: DEFAULT_GRID_COLOR, opacity: DEFAULT_GRID_OPACITY } } },
  };
}

export function gridStyleOf(scene: Any): { color: string; opacity: number } {
  const raw = scene?.flags?.lodge?.grid ?? {};
  const color = typeof raw.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.color) ? raw.color.toLowerCase() : DEFAULT_GRID_COLOR;
  const opacity = clamp01(finite(raw.opacity, DEFAULT_GRID_OPACITY));
  return { color, opacity };
}

export function sceneCols(scene: Any): number {
  return Math.max(1, Math.round((Number(scene.width) || GRID * 39) / GRID));
}

export function sceneRows(scene: Any): number {
  return Math.max(1, Math.round((Number(scene.height) || GRID * 27) / GRID));
}

export function backgroundOf(scene: Any): SceneBackground | null {
  const bg = scene.background ?? scene._source?.background ?? {};
  if (!bg || typeof bg.src !== 'string' || !bg.src) return null;
  return {
    src: bg.src,
    width: finite(bg.width, 0),
    height: finite(bg.height, 0),
    cell: Math.max(4, finite(bg.cell, 100)),
    offsetX: finite(bg.offsetX, 0),
    offsetY: finite(bg.offsetY, 0),
    opacity: clamp01(finite(bg.opacity, 1)),
  };
}

export function wallsOf(scene: Any): WallData[] {
  const list = scene.flags?.lodge?.walls;
  return Array.isArray(list) ? list.filter((wall: Any) => Array.isArray(wall?.c) && wall.c.length === 4).map((wall: Any) => ({ id: String(wall.id), c: wall.c.map(Number) as WallData['c'] })) : [];
}

export function templatesOf(scene: Any): TemplateData[] {
  const list = scene.flags?.lodge?.templates;
  if (!Array.isArray(list)) return [];
  return list.map((entry: Any) => ({
    id: String(entry.id),
    type: (['burst', 'cone', 'line', 'emanation'].includes(entry.type) ? entry.type : 'burst') as TemplateType,
    x: finite(entry.x, 0),
    y: finite(entry.y, 0),
    size: finite(entry.size, 5),
    direction: finite(entry.direction, 0),
    width: finite(entry.width, 5),
    tokenId: typeof entry.tokenId === 'string' ? entry.tokenId : null,
    label: String(entry.label ?? ''),
    origin: entry.origin && typeof entry.origin.actorId === 'string' && typeof entry.origin.spellId === 'string' ? { ...entry.origin, actorId: entry.origin.actorId, spellId: entry.origin.spellId, rank: typeof entry.origin.rank === 'number' ? entry.origin.rank : null } : null,
  }));
}

/** Цвет из данных ауры системы: строка «#rrggbb» или объект Color. */
function colorOf(value: Any): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  if (typeof value.css === 'string') return value.css;
  if (typeof value === 'number') return `#${value.toString(16).padStart(6, '0')}`;
  return null;
}

export function sceneView(scene: Any): SceneView {
  const tokens: TokenView[] = scene.tokens.contents
    .filter((token: Any) => token.actor)
    .map((token: Any) => ({
      id: token.id,
      actorId: token.actorId,
      x: finite(token._source?.x ?? token.x, 0),
      y: finite(token._source?.y ?? token.y, 0),
      width: finite(token.width, 1),
      height: finite(token.height, 1),
      hidden: Boolean(token.hidden),
      speed: finite(token.actor?.system?.attributes?.speed?.total ?? token.actor?.system?.attributes?.speed?.value, 25),
      auras: [...(token.auras?.values?.() ?? [])].map((aura: Any) => ({
        slug: String(aura.slug),
        radius: finite(aura.radius, 0),
        label: String(aura.slug).replace(/-/g, ' '),
        border: colorOf(aura.appearance?.border?.color),
        fill: colorOf(aura.appearance?.highlight?.color),
      })),
      elevation: finite(token.flags?.lodge?.elevation, 0),
      parked: Boolean(token.flags?.lodge?.parked),
      parkSlot: typeof token.flags?.lodge?.parkSlot === 'number' && Number.isFinite(token.flags.lodge.parkSlot) ? token.flags.lodge.parkSlot : null,
    }));
  const grid = gridStyleOf(scene);
  return { id: scene.id, name: scene.name, cols: sceneCols(scene), rows: sceneRows(scene), gridColor: grid.color, gridOpacity: grid.opacity, background: backgroundOf(scene), tokens, walls: wallsOf(scene), templates: templatesOf(scene) };
}

/** Свободные клетки для расстановки: слева направо для группы, справа налево для врагов. */
export function freeSquares(scene: Any, count: number, fromRight: boolean, taken: Set<string>): { x: number; y: number }[] {
  const cols = sceneCols(scene);
  const rows = sceneRows(scene);
  const result: { x: number; y: number }[] = [];
  const startRow = Math.max(0, Math.floor(rows / 2) - 2);
  for (let step = 0; step < cols && result.length < count; step++) {
    const j = fromRight ? cols - 2 - step : 1 + step;
    if (j < 0 || j >= cols) continue;
    for (let k = 0; k < rows && result.length < count; k++) {
      const i = (startRow + k) % rows;
      const key = `${i},${j}`;
      if (taken.has(key)) continue;
      taken.add(key);
      result.push({ x: j * GRID, y: i * GRID });
    }
  }
  return result;
}

/** Клетки, занятые жетонами сцены. */
export function takenSquares(scene: Any): Set<string> {
  const taken = new Set<string>();
  for (const token of scene.tokens.contents) {
    const i0 = Math.floor(finite(token._source?.y ?? token.y, 0) / GRID);
    const j0 = Math.floor(finite(token._source?.x ?? token.x, 0) / GRID);
    const size = Math.max(1, Math.round(finite(token.width, 1)));
    for (let i = 0; i < size; i++) for (let j = 0; j < size; j++) taken.add(`${i0 + i},${j0 + j}`);
  }
  return taken;
}
