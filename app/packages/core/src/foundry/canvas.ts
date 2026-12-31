/**
 * Карта для кода системы PF2e : квадратная сетка, прямоугольники, лучи и жетоны на сцене.
 *
 * Рисует карту окно Ложи, а здесь — только то, чем система считает правила: расстояние между жетонами
 * (`TokenPF2e.distanceTo`), досягаемость, шаг дистанции, фланкирование (`isFlanking`), ауры (`TokenAura`).
 * Код этих правил — родной код системы; ему нужны настоящие сетка и геометрия, а не пустышки.
 *
 * Координаты — как в Foundry: пиксели сцены, клетка — `GRID_SIZE` пикселей, 5 футов.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;

const G = globalThis as Any;

/** Размер клетки в пикселях сцены. Картинка карты подгоняется под него (масштаб и сдвиг), а не наоборот. */
export const GRID_SIZE = 100;
/** Клетка — 5 футов. */
export const GRID_DISTANCE = 5;

/** Виды фигур PIXI: системе нужен только прямоугольник жетона. */
export const SHAPES = { POLY: 0, RECT: 1, CIRC: 2, ELIP: 3, RREC: 4 } as const;

export class Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
  readonly type = SHAPES.RECT;

  constructor(x = 0, y = 0, width = 0, height = 0) {
    this.x = Number(x) || 0;
    this.y = Number(y) || 0;
    this.width = Number(width) || 0;
    this.height = Number(height) || 0;
  }

  get left(): number {
    return this.x;
  }

  get right(): number {
    return this.x + this.width;
  }

  get top(): number {
    return this.y;
  }

  get bottom(): number {
    return this.y + this.height;
  }

  get center(): { x: number; y: number } {
    return { x: this.x + this.width / 2, y: this.y + this.height / 2 };
  }

  contains(x: number, y: number): boolean {
    return x >= this.x && x < this.x + this.width && y >= this.y && y < this.y + this.height;
  }

  intersects(other: Rectangle): boolean {
    return other.right > this.left && other.left < this.right && other.bottom > this.top && other.top < this.bottom;
  }

  clone(): Rectangle {
    return new Rectangle(this.x, this.y, this.width, this.height);
  }

  pad(x: number, y = x): this {
    this.x -= x;
    this.y -= y;
    this.width += 2 * x;
    this.height += 2 * y;
    return this;
  }

  getBounds(): Rectangle {
    return this.clone();
  }
}

export class Point {
  x: number;
  y: number;

  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }
}

/** Луч из A в B, как `foundry.canvas.geometry.Ray`. */
export class Ray {
  readonly A: { x: number; y: number };
  readonly B: { x: number; y: number };
  readonly dx: number;
  readonly dy: number;
  readonly slope: number;
  readonly angle: number;
  readonly distance: number;

  constructor(A: { x: number; y: number }, B: { x: number; y: number }) {
    this.A = { x: A.x, y: A.y };
    this.B = { x: B.x, y: B.y };
    this.dx = B.x - A.x;
    this.dy = B.y - A.y;
    this.slope = this.dy / this.dx;
    this.angle = Math.atan2(this.dy, this.dx);
    this.distance = Math.hypot(this.dx, this.dy);
  }

  project(t: number): { x: number; y: number } {
    return { x: this.A.x + t * this.dx, y: this.A.y + t * this.dy };
  }

  static fromAngle(x: number, y: number, radians: number, distance: number): Ray {
    return new Ray({ x, y }, { x: x + Math.cos(radians) * distance, y: y + Math.sin(radians) * distance });
  }
}

/** Клетка сетки: i — строка, j — столбец. */
interface Offset {
  i: number;
  j: number;
}

const isOffset = (value: Any): value is Offset => typeof value?.i === 'number' && typeof value?.j === 'number';

/**
 * Квадратная сетка с подсчётом диагоналей по правилам PF2e (5–10–5).
 * Повторяет те части `foundry.grid.SquareGrid`, которыми пользуется система.
 */
export class SquareGrid {
  readonly type = 1;
  readonly size: number;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly distance: number;
  readonly units = 'ft';
  readonly isSquare = true;
  readonly isHexagonal = false;
  readonly isGridless = false;
  /** Диагонали через одну по 5 и 10 футов. */
  readonly diagonals = 2;

  constructor(size = GRID_SIZE, distance = GRID_DISTANCE) {
    this.size = size;
    this.sizeX = size;
    this.sizeY = size;
    this.distance = distance;
  }

  getOffset(coords: Any): Offset {
    if (isOffset(coords)) return { i: Math.trunc(coords.i), j: Math.trunc(coords.j) };
    return { i: Math.floor(Number(coords?.y ?? 0) / this.size), j: Math.floor(Number(coords?.x ?? 0) / this.size) };
  }

  getTopLeftPoint(coords: Any): { x: number; y: number } {
    const offset = this.getOffset(coords);
    return { x: offset.j * this.size, y: offset.i * this.size };
  }

  getCenterPoint(coords: Any): { x: number; y: number } {
    const point = this.getTopLeftPoint(coords);
    return { x: point.x + this.size / 2, y: point.y + this.size / 2 };
  }

  /** Клетки, которые задевает прямоугольник: [i0, j0, i1, j1), правые границы не входят. */
  getOffsetRange(bounds: Any): [number, number, number, number] {
    const x = Number(bounds?.x ?? 0);
    const y = Number(bounds?.y ?? 0);
    const width = Number(bounds?.width ?? 0);
    const height = Number(bounds?.height ?? 0);
    const i0 = Math.floor(y / this.size);
    const j0 = Math.floor(x / this.size);
    if (!(width > 0) || !(height > 0)) return [i0, j0, i0, j0];
    return [i0, j0, Math.ceil((y + height) / this.size), Math.ceil((x + width) / this.size)];
  }

  /** Привязка точки к сетке: к центру клетки (режим 1) или к ближайшему углу. */
  getSnappedPoint(point: Any, behavior: Any = {}): { x: number; y: number } {
    const mode = Number(behavior?.mode ?? 0);
    const x = Number(point?.x ?? 0);
    const y = Number(point?.y ?? 0);
    if (mode === 1 || mode === 0) return this.getCenterPoint({ x, y });
    return { x: Math.round(x / this.size) * this.size, y: Math.round(y / this.size) * this.size };
  }

  /** Длина пути по клеткам, диагонали через одну по 5 и 10 футов. */
  measurePath(waypoints: Any[]): { distance: number; cost: number; spaces: number; diagonals: number; segments: Any[] } {
    let distance = 0;
    let spaces = 0;
    let diagonals = 0;
    const segments: Any[] = [];
    for (let index = 1; index < (waypoints?.length ?? 0); index++) {
      const from = this.getOffset(waypoints[index - 1]);
      const to = this.getOffset(waypoints[index]);
      const di = Math.abs(to.i - from.i);
      const dj = Math.abs(to.j - from.j);
      const diagonal = Math.min(di, dj);
      const straight = Math.max(di, dj) - diagonal;
      // Каждая вторая диагональ за весь путь — 10 футов.
      const before = Math.floor(diagonals / 2);
      diagonals += diagonal;
      const extra = Math.floor(diagonals / 2) - before;
      const squares = straight + diagonal + extra;
      const segment = squares * this.distance;
      distance += segment;
      spaces += straight + diagonal;
      segments.push({ distance: segment, cost: segment, spaces: straight + diagonal, diagonals: diagonal });
    }
    return { distance, cost: distance, spaces, diagonals, segments };
  }

  measureDistance(a: Any, b: Any): number {
    return this.measurePath([a, b]).distance;
  }
}

/**
 * Основа жетона на сцене (`foundry.canvas.placeables.Token`). От неё наследуется жетон системы — `TokenPF2e`
 * с правилами расстояния, фланкирования и аур. Всё, что относится к рисованию, остаётся пустышкой.
 */
export function createTokenClass(Base: Any): Any {
  return class LodgeToken extends Base {
    declare document: Any;

    constructor(document: Any) {
      super(document);
      Object.defineProperty(this, 'document', { value: document, configurable: true, writable: true });
    }

    get id(): string {
      return this.document.id;
    }

    get actor(): Any {
      return this.document.actor;
    }

    get scene(): Any {
      return this.document.parent;
    }

    get layer(): Any {
      return G.canvas.tokens;
    }

    get x(): number {
      if (this.document.flags?.lodge?.parked === true) {
        return 10_000_000 + (Number(this.document.flags?.lodge?.parkSlot) || 0) * 100_000;
      }
      return Number(this.document._source?.x ?? this.document.x) || 0;
    }

    get y(): number {
      if (this.document.flags?.lodge?.parked === true) {
        return 10_000_000;
      }
      return Number(this.document._source?.y ?? this.document.y) || 0;
    }

    get w(): number {
      return (Number(this.document.width) || 1) * GRID_SIZE;
    }

    get h(): number {
      return (Number(this.document.height) || 1) * GRID_SIZE;
    }

    get bounds(): Rectangle {
      return new Rectangle(this.x, this.y, this.w, this.h);
    }

    get center(): { x: number; y: number } {
      return { x: this.x + this.w / 2, y: this.y + this.h / 2 };
    }

    get shape(): Any {
      return new Rectangle(0, 0, this.w, this.h);
    }

    get hitArea(): Any {
      return this.shape;
    }

    get visible(): boolean {
      return !this.document.hidden;
    }

    get isVisible(): boolean {
      return !this.document.hidden;
    }

    get controlled(): boolean {
      return false;
    }

    get hover(): boolean {
      return false;
    }

    get isPreview(): boolean {
      return false;
    }

    get destroyed(): boolean {
      return false;
    }

    get animationContexts(): Map<string, Any> {
      return new Map();
    }

    get animationName(): string {
      return `Token.${this.id}.animate`;
    }

    get movementAnimationName(): string {
      return `Token.${this.id}.animateMovement`;
    }

    get renderFlags(): Any {
      return { set() {} };
    }

    get mesh(): Any {
      return null;
    }

    draw(): Promise<this> {
      return Promise.resolve(this);
    }

    refresh(): this {
      return this;
    }

    destroy(): void {}

    release(): boolean {
      return true;
    }

    control(): boolean {
      return false;
    }
  };
}

/**
 * «Холст» для системы: какая сцена открыта, её сетка и жетоны. Окно Ложи рисует карту само,
 * поэтому здесь нет ничего про рисование — только то, о чём спрашивает код правил.
 */
export interface CanvasState {
  scene: Any;
  grid: SquareGrid;
}

/** Препятствий для правил нет (стены — только для вида): ничто не перекрывает ауры и области. */
export const polygonBackends = Object.fromEntries(
  ['sight', 'sound', 'move', 'light', 'darkness'].map((type) => [
    type,
    {
      create: (origin: Any, config: Any = {}) => {
        const radius = Number(config?.radius) || Infinity;
        return {
          origin,
          contains: (x: number, y: number) => Math.hypot(x - Number(origin?.x ?? 0), y - Number(origin?.y ?? 0)) <= radius + 0.5,
          points: [],
        };
      },
      testCollision: () => false,
    },
  ]),
);
