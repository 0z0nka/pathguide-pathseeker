/**
 * Геометрия карты : расстояния по клеткам, области шаблонов, малое укрытие от существ на пути.
 *
 * Без движка и без окна: этим пользуются и экран карты (линейка, подсветка областей), и движок (укрытие при броске).
 * Правила — как в системе PF2e (src/module/canvas/helpers.ts, src/module/scene/region-document/coverage.ts):
 * диагонали через одну по 5 и 10 футов, область — клетки, центр которых попадает в шаблон.
 *
 * Координаты — пиксели сцены, клетка — GRID пикселей и 5 футов. Клетка { i, j }: i — строка, j — столбец.
 */

export const GRID = 100;
export const FEET_PER_SQUARE = 5;

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Square {
  i: number;
  j: number;
}

/** След перемещения жетона на карте: прежнее место («призрак»), кратчайший путь и цена в действиях. */
export interface MapTrailEntry {
  tokenId: string;
  actorId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  width: number;
  height: number;
  path: Square[];
  feet: number;
  actions: number;
  speed: number;
  at: number;
}

/** Настройки показа следов и «призраков» на карте. */
export interface MapTrailSettings {
  enabled: boolean;
  maxTrails: 1 | 2 | 3;
}

/** Сколько действий «Шаг» нужно на указанную дистанцию при данной скорости. */
export function actionsForMovement(feet: number, speed: number): number {
  return feet <= 0 ? 0 : Math.ceil(feet / Math.max(5, speed));
}

/** Кратчайший путь по клеткам PF2e: сначала диагональные шаги, затем прямые. */
export function shortestGridPath(from: Square, to: Square): Square[] {
  const path: Square[] = [{ i: from.i, j: from.j }];
  let { i, j } = from;
  while (i !== to.i || j !== to.j) {
    i += Math.sign(to.i - i);
    j += Math.sign(to.j - j);
    path.push({ i, j });
  }
  return path;
}

/** Обновляет список последних следов: тот же жетон перезаписывается, старые обрезаются до maxCount. */
export function upsertTrailHistory(
  list: readonly MapTrailEntry[],
  next: MapTrailEntry,
  maxCount: 1 | 2 | 3,
): MapTrailEntry[] {
  if (next.path.length < 2 || next.feet <= 0) return list.slice();
  const filtered = list.filter((entry) => entry.tokenId !== next.tokenId);
  filtered.push(next);
  const limit = Math.max(1, Math.min(3, Math.round(maxCount)));
  return filtered.length > limit ? filtered.slice(filtered.length - limit) : filtered;
}

export type TemplateType = 'burst' | 'cone' | 'line' | 'emanation';

/** Шаблон области на карте. */
export interface TemplateShape {
  type: TemplateType;
  /** Начало: центр всплеска (угол клетки), вершина конуса, начало линии. Для эманации не нужен. */
  x: number;
  y: number;
  /** Радиус всплеска и эманации, длина конуса и линии — в футах. */
  size: number;
  /** Направление конуса и линии в градусах: 0 — вправо, 90 — вниз (по часовой стрелке, как на экране). */
  direction?: number;
  /** Ширина линии в футах (обычно 5). */
  width?: number;
  /** Эманация: место существа, от которого она идёт. */
  base?: Rect | null;
}

const feetToPx = (feet: number): number => (feet / FEET_PER_SQUARE) * GRID;
const toRadians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Футы по клеткам: столько-то прямых шагов и столько-то диагональных (каждая вторая диагональ — 10 футов). */
function feetOnGrid(nx: number, ny: number, reach: number | null = null): number {
  const diagonal = Math.min(nx, ny);
  const straight = Math.max(nx, ny) - diagonal;
  // «Досягаемость 10 футов достаёт на две клетки по диагонали» (правила PF2e).
  const reduction = diagonal > 1 && reach === 10 ? 1 : 0;
  return (Math.floor(diagonal * 1.5 + straight) - reduction) * FEET_PER_SQUARE;
}

/** Расстояние между двумя точками по правилам PF2e — как measureDistance системы. */
export function pointDistance(a: Point, b: Point): number {
  const nx = Math.ceil(Math.abs((b.x - a.x) / GRID));
  const ny = Math.ceil(Math.abs((b.y - a.y) / GRID));
  return feetOnGrid(nx, ny);
}

/** Привязка прямоугольника к сетке «в сторону другого», как в системе. */
function snapToward(rect: Rect, toward: Rect): { left: number; top: number; right: number; bottom: number } {
  const roundLeft = rect.x < toward.x ? Math.ceil : Math.floor;
  const roundTop = rect.y < toward.y ? Math.ceil : Math.floor;
  const left = roundLeft(rect.x / GRID) * GRID;
  const top = roundTop(rect.y / GRID) * GRID;
  const width = Math.ceil(rect.width / GRID) * GRID;
  const height = Math.ceil(rect.height / GRID) * GRID;
  return { left, top, right: left + width, bottom: top + height };
}

/**
 * Наименьшее расстояние между местами двух существ (или существом и клеткой), в футах — как measureDistanceCuboid
 * системы без высоты. Соседние клетки — 5 футов, перекрывающиеся — 0.
 */
export function rectDistance(a: Rect, b: Rect, reach: number | null = null): number {
  const overlap = b.x + b.width > a.x && b.x < a.x + a.width && b.y + b.height > a.y && b.y < a.y + a.height;
  if (overlap) return 0;
  const sa = snapToward(a, b);
  const sb = snapToward(b, a);
  const dx = Math.max(sa.left - sb.right, sb.left - sa.right, 0) + GRID;
  const dy = Math.max(sa.top - sb.bottom, sb.top - sa.bottom, 0) + GRID;
  return feetOnGrid(Math.ceil(dx / GRID), Math.ceil(dy / GRID), reach);
}

/** Линейка: путь по клеткам через точки; диагонали через одну по 5 и 10 футов на всём пути. */
export function pathDistance(squares: Square[]): number {
  let feet = 0;
  let diagonals = 0;
  for (let index = 1; index < squares.length; index++) {
    const a = squares[index - 1]!;
    const b = squares[index]!;
    const di = Math.abs(b.i - a.i);
    const dj = Math.abs(b.j - a.j);
    const diagonal = Math.min(di, dj);
    const straight = Math.max(di, dj) - diagonal;
    const before = Math.floor(diagonals / 2);
    diagonals += diagonal;
    feet += (straight + diagonal + Math.floor(diagonals / 2) - before) * FEET_PER_SQUARE;
  }
  return feet;
}

export function squareAt(point: Point): Square {
  return { i: Math.floor(point.y / GRID), j: Math.floor(point.x / GRID) };
}

export function squareRect(square: Square): Rect {
  return { x: square.j * GRID, y: square.i * GRID, width: GRID, height: GRID };
}

export function squareCenter(square: Square): Point {
  return { x: square.j * GRID + GRID / 2, y: square.i * GRID + GRID / 2 };
}

/** Ближайший угол клетки (для центра всплеска). */
export function snapToVertex(point: Point): Point {
  return { x: Math.round(point.x / GRID) * GRID, y: Math.round(point.y / GRID) * GRID };
}

/** Ближайший угол, середина стороны или центр клетки — так система ставит вершину конуса и начало линии. */
export function snapToHalf(point: Point): Point {
  const half = GRID / 2;
  return { x: Math.round(point.x / half) * half, y: Math.round(point.y / half) * half };
}

/** Клетки места существа. */
export function rectSquares(rect: Rect): Square[] {
  const squares: Square[] = [];
  const i0 = Math.floor(rect.y / GRID);
  const j0 = Math.floor(rect.x / GRID);
  const rows = Math.max(1, Math.round(rect.height / GRID));
  const cols = Math.max(1, Math.round(rect.width / GRID));
  for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) squares.push({ i: i0 + i, j: j0 + j });
  return squares;
}

/** Проверка «центр клетки в области» для шаблона. */
function areaTest(shape: TemplateShape): ((center: Point) => boolean) | null {
  const size = Math.max(0, Number(shape.size) || 0);
  if (!size) return null;
  switch (shape.type) {
    case 'burst': {
      const origin = { x: shape.x, y: shape.y };
      return (center) => pointDistance(center, origin) <= size;
    }
    case 'cone':
      // Конус считается не проверкой центра, а по схеме книги — см. coneSquares.
      return null;
    case 'line': {
      const radians = toRadians(Number(shape.direction) || 0);
      const rawCos = Math.cos(radians);
      const rawSin = Math.sin(radians);
      const along = { x: Math.abs(rawCos) < 1e-12 ? 0 : rawCos, y: Math.abs(rawSin) < 1e-12 ? 0 : rawSin };
      const perpendicular = { x: -along.y, y: along.x };
      const halfWidth = feetToPx(Math.max(5, Number(shape.width) || 5)) / 2;
      // Линия идёт от угла (или середины стороны по прямой): координата вдоль направления отступает к краю клетки.
      const toEdge = (coord: number, component: number): number =>
        coord % GRID !== 0 ? coord - Math.sign(Math.round(component * 100)) * (GRID / 2) : coord;
      const origin = { x: toEdge(shape.x, along.x), y: toEdge(shape.y, along.y) };
      const eps = 1e-6;
      return (center) => {
        const dx = center.x - origin.x;
        const dy = center.y - origin.y;
        const projection = dx * along.x + dy * along.y;
        const offset = dx * perpendicular.x + dy * perpendicular.y;
        // Полуинтервал (-halfWidth, +halfWidth] не даёт линии шириной 5 футов из угла раздваиваться до 10 футов.
        // Расстояние — строго по клеткам PF2e (диагонали 5–10–5, Player Core с. 428).
        return (
          projection > eps &&
          offset > -halfWidth + eps &&
          offset <= halfWidth + eps &&
          pointDistance(center, origin) <= size
        );
      };
    }
    case 'emanation': {
      const base = shape.base;
      if (!base) return null;
      return (center) => rectDistance(base, { x: center.x - GRID / 2, y: center.y - GRID / 2, width: GRID, height: GRID }) <= size;
    }
  }
}

/** Направление конуса — одно из восьми: по прямой (0, 90, 180, 270) или по диагонали (45, 135, 225, 315). */
export function snapConeDirection(direction: number): number {
  return ((Math.round((Number(direction) || 0) / 45) * 45) % 360 + 360) % 360;
}

/** Направление от центра места существа на точку — одно из восьми. */
export function coneDirectionToward(base: Rect, point: Point): number {
  const center = { x: base.x + base.width / 2, y: base.y + base.height / 2 };
  return snapConeDirection((Math.atan2(point.y - center.y, point.x - center.x) * 180) / Math.PI);
}

/**
 * Вершина конуса у места существа (правила PF2e): по прямой первая клетка конуса прилегает
 * к стороне места — вершина на середине стороны той клетки места, что ближе к point (у больших
 * существ сторона длиннее одной клетки); по диагонали — угол места.
 */
export function coneApex(base: Rect, direction: number, point: Point | null = null): Point {
  const dir = snapConeDirection(direction);
  const dx = Math.sign(Math.round(Math.cos((dir * Math.PI) / 180) * 100));
  const dy = Math.sign(Math.round(Math.sin((dir * Math.PI) / 180) * 100));
  const right = base.x + base.width;
  const bottom = base.y + base.height;
  if (dx !== 0 && dy !== 0) return { x: dx > 0 ? right : base.x, y: dy > 0 ? bottom : base.y };
  const along = (start: number, length: number, at: number | undefined): number => {
    const count = Math.max(1, Math.round(length / GRID));
    const index = at === undefined ? Math.floor((count - 1) / 2) : Math.max(0, Math.min(count - 1, Math.floor((at - start) / GRID)));
    return start + (index + 0.5) * GRID;
  };
  if (dx !== 0) return { x: dx > 0 ? right : base.x, y: along(base.y, base.height, point?.y) };
  return { x: along(base.x, base.width, point?.x), y: dy > 0 ? bottom : base.y };
}

/**
 * Клетки конуса по схемам книги: четверть круга на сетке, расстояние — по клеткам с диагоналями
 * через одну по 10 футов. По прямой (вершина на середине стороны): в ряду r — не дальше r − 1 клетки
 * вбок; конус 15 футов — 1, 3 и 3 клетки, 30 футов — 1, 3, 5, 7, 7, 3. По диагонали (вершина в углу) —
 * вся четверть: конус 15 футов — «лесенка» из 6 клеток. Направление — только восемь положений.
 */
function coneSquares(shape: TemplateShape): Square[] {
  const size = Math.max(0, Number(shape.size) || 0);
  const steps = Math.floor(size / FEET_PER_SQUARE);
  if (!steps) return [];
  const dir = snapConeDirection(shape.direction ?? 0);
  const dx = Math.sign(Math.round(Math.cos((dir * Math.PI) / 180) * 100));
  const dy = Math.sign(Math.round(Math.sin((dir * Math.PI) / 180) * 100));
  const squares: Square[] = [];
  const add = (center: Point): void => {
    squares.push({ i: Math.floor(center.y / GRID), j: Math.floor(center.x / GRID) });
  };
  if (dx !== 0 && dy !== 0) {
    // Вершина в углу клетки: привязываем к ближайшему углу.
    const apex = snapToVertex({ x: shape.x, y: shape.y });
    for (let a = 1; a <= steps; a++) {
      for (let b = 1; b <= steps; b++) {
        if (feetOnGrid(a, b) <= size) add({ x: apex.x + dx * (a - 0.5) * GRID, y: apex.y + dy * (b - 0.5) * GRID });
      }
    }
    return squares;
  }
  // По прямой: вершина на середине стороны клетки.
  const half = GRID / 2;
  const apex = dx !== 0 ? { x: Math.round(shape.x / GRID) * GRID, y: Math.floor(shape.y / GRID) * GRID + half } : { x: Math.floor(shape.x / GRID) * GRID + half, y: Math.round(shape.y / GRID) * GRID };
  const side = { x: -dy, y: dx };
  for (let r = 1; r <= steps; r++) {
    for (let c = -(r - 1); c <= r - 1; c++) {
      if (feetOnGrid(Math.abs(c), r) > size) continue;
      add({ x: apex.x + dx * (r - 0.5) * GRID + side.x * c * GRID, y: apex.y + dy * (r - 0.5) * GRID + side.y * c * GRID });
    }
  }
  return squares;
}

/** Клетки, которые накрывает шаблон, в пределах карты cols × rows клеток. */
export function templateSquares(shape: TemplateShape, cols: number, rows: number): Square[] {
  if (shape.type === 'cone') return coneSquares(shape).filter((square) => square.i >= 0 && square.j >= 0 && square.i < rows && square.j < cols);
  const test = areaTest(shape);
  if (!test) return [];
  const squares: Square[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      if (test({ x: j * GRID + GRID / 2, y: i * GRID + GRID / 2 })) squares.push({ i, j });
    }
  }
  return squares;
}

/** Задевает ли шаблон место существа: хотя бы одна его клетка в области. */
export function rectInSquares(rect: Rect, squares: Square[]): boolean {
  const set = new Set(squares.map((square) => `${square.i},${square.j}`));
  return rectSquares(rect).some((square) => set.has(`${square.i},${square.j}`));
}

/** Пересекает ли отрезок внутренность прямоугольника (касание краём не считается). */
function segmentCrossesRect(a: Point, b: Point, rect: Rect): boolean {
  // Уменьшаем на пиксель: линия, идущая вдоль края или через угол, не «проходит через» существо.
  const left = rect.x + 1;
  const right = rect.x + rect.width - 1;
  const top = rect.y + 1;
  const bottom = rect.y + rect.height - 1;
  if (right <= left || bottom <= top) return false;
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const clips: [number, number][] = [
    [-dx, a.x - left],
    [dx, right - a.x],
    [-dy, a.y - top],
    [dy, bottom - a.y],
  ];
  for (const [p, q] of clips) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) {
      if (r > t1) return false;
      if (r > t0) t0 = r;
    } else {
      if (r < t0) return false;
      if (r < t1) t1 = r;
    }
  }
  return t0 < t1;
}

/**
 * Малое укрытие от существ (Player Core, с. 423–424): линия от центра места атакующего к центру
 * места цели проходит через другое существо — союзника или врага. Возвращает, через кого прошла линия.
 */
export function coverBlockers<T extends { id: string; rect: Rect }>(attacker: Rect, target: Rect, others: T[]): T[] {
  const from = { x: attacker.x + attacker.width / 2, y: attacker.y + attacker.height / 2 };
  const to = { x: target.x + target.width / 2, y: target.y + target.height / 2 };
  return others.filter((other) => segmentCrossesRect(from, to, other.rect));
}

/**
 * Расстояние с учётом разницы высот (гипотенуза): точное и округлённое до 5 футов.
 * Используется только в линейке на карте; в расчёт дистанции/досягаемости/аур в бою не вмешивается.
 */
export function hypotenuseDistance(flatFeet: number, deltaHeightFeet: number): { exact: number; feet: number } {
  const raw = Math.hypot(Math.max(0, flatFeet), deltaHeightFeet);
  return { exact: Math.round(raw * 10) / 10, feet: Math.round(raw / FEET_PER_SQUARE) * FEET_PER_SQUARE };
}
