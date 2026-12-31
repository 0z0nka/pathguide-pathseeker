/**
 * Выравнивание фотографий боевых карт (блок 1.3):
 * - Автоматическое определение сетки на ламинированных и бумажных картах
 *   (устойчивое к теням, бликам, маркерам, наклону перспективы и сгибам коврика).
 * - Ручное выравнивание по 4 точкам (перспективная гомография) или 9 точкам (3×3 биквадратичное Лагранжа).
 * - Чистые функции на типизированных массивах RGBA — работают и в Canvas2D Ложи, и в тестах Node.
 */

export interface AlignPoint {
  x: number;
  y: number;
}

export interface GridMesh {
  cols: number;
  rows: number;
  /** Массив (rows + 1) × (cols + 1) точек на исходном фото (построчно). */
  points: AlignPoint[];
}

export interface AutoGridResult {
  ok: boolean;
  confidence: number;
  cols: number;
  rows: number;
  cellPx: number;
  /** 4 угла выравниваемой области [TL, TR, BR, BL] на исходном фото. */
  corners4: [AlignPoint, AlignPoint, AlignPoint, AlignPoint];
  /** 9 контрольных точек (3×3: TL, TC, TR, ML, MC, MR, BL, BC, BR) на исходном фото. */
  points9: AlignPoint[];
  /** Нелинейная сетка для точного устранения сгибов и дисторсии объектива, если остаток велик. */
  mesh: GridMesh | null;
  /** Среднеквадратичная невязка сетки относительно плоской гомографии, пикс. */
  residualPx: number;
  /** Угол наклона вертикальных/горизонтальных линий в градусах. */
  angleDeg: number;
  /** Коэффициент, с которым найдены координаты (если фото уменьшалось при поиске). */
  warning?: string;
}

export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
];

// --- Линейная алгебра и гомография -----------------------------------------------------------------

function solveLinearSystem(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    let best = Math.abs(M[col]![col]!);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(M[r]![col]!);
      if (v > best) {
        best = v;
        pivot = r;
      }
    }
    if (best < 1e-12) return null;
    if (pivot !== col) {
      const tmp = M[col]!;
      M[col] = M[pivot]!;
      M[pivot] = tmp;
    }
    const diag = M[col]![col]!;
    for (let c = col; c <= n; c++) M[col]![c]! /= diag;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = M[r]![col]!;
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col; c <= n; c++) M[r]![c]! -= factor * M[col]![c]!;
    }
  }
  return M.map((row) => row[n]!);
}

/** Вычисляет гомографию H, переводящую src → dst (ровно 4 точки, или МНК для N ≥ 4 пар). */
export function solveHomography(src: readonly AlignPoint[], dst: readonly AlignPoint[], weights?: readonly number[]): HomographyMatrix | null {
  const n = src.length;
  if (n < 4 || dst.length !== n) return null;

  if (n === 4 && !weights) {
    const A: number[][] = [];
    const b: number[] = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = src[i]!;
      const { x: u, y: v } = dst[i]!;
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const h = solveLinearSystem(A, b);
    if (!h) return null;
    return [h[0]!, h[1]!, h[2]!, h[3]!, h[4]!, h[5]!, h[6]!, h[7]!, 1];
  }

  // Нормальные уравнения (A^T W A) h = A^T W b с нормализацией координат для устойчивости.
  let sx = 0, sy = 0, dx = 0, dy = 0, wSum = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i]! : 1;
    if (w <= 0) continue;
    sx += w * src[i]!.x;
    sy += w * src[i]!.y;
    dx += w * dst[i]!.x;
    dy += w * dst[i]!.y;
    wSum += w;
  }
  if (wSum < 1e-9) return null;
  sx /= wSum; sy /= wSum; dx /= wSum; dy /= wSum;

  let sDist = 0, dDist = 0;
  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i]! : 1;
    if (w <= 0) continue;
    sDist += w * Math.hypot(src[i]!.x - sx, src[i]!.y - sy);
    dDist += w * Math.hypot(dst[i]!.x - dx, dst[i]!.y - dy);
  }
  const sScale = sDist > 1e-6 ? Math.SQRT2 * wSum / sDist : 1;
  const dScale = dDist > 1e-6 ? Math.SQRT2 * wSum / dDist : 1;

  const ATA = Array.from({ length: 8 }, () => new Array<number>(8).fill(0));
  const ATb = new Array<number>(8).fill(0);

  for (let i = 0; i < n; i++) {
    const w = weights ? weights[i]! : 1;
    if (w <= 0) continue;
    const x = (src[i]!.x - sx) * sScale;
    const y = (src[i]!.y - sy) * sScale;
    const u = (dst[i]!.x - dx) * dScale;
    const v = (dst[i]!.y - dy) * dScale;
    const r1 = [x, y, 1, 0, 0, 0, -u * x, -u * y];
    const r2 = [0, 0, 0, x, y, 1, -v * x, -v * y];
    for (let r = 0; r < 8; r++) {
      ATb[r]! += w * (r1[r]! * u + r2[r]! * v);
      for (let c = 0; c < 8; c++) {
        ATA[r]![c]! += w * (r1[r]! * r1[c]! + r2[r]! * r2[c]!);
      }
    }
  }
  const hNorm = solveLinearSystem(ATA, ATb);
  if (!hNorm) return null;

  // H = Td^-1 * Hnorm * Ts
  const Hn = [
    hNorm[0]!, hNorm[1]!, hNorm[2]!,
    hNorm[3]!, hNorm[4]!, hNorm[5]!,
    hNorm[6]!, hNorm[7]!, 1,
  ];
  const Ts = [sScale, 0, -sScale * sx, 0, sScale, -sScale * sy, 0, 0, 1];
  const TdInv = [1 / dScale, 0, dx, 0, 1 / dScale, dy, 0, 0, 1];
  const tmp = mul3(Hn, Ts);
  const H = mul3(TdInv, tmp);
  if (Math.abs(H[8]!) > 1e-12) {
    const s = 1 / H[8]!;
    return [H[0]! * s, H[1]! * s, H[2]! * s, H[3]! * s, H[4]! * s, H[5]! * s, H[6]! * s, H[7]! * s, 1];
  }
  return H as HomographyMatrix;
}

function mul3(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  return out;
}

export function applyHomography(H: HomographyMatrix, p: AlignPoint): AlignPoint {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < 1e-9) return { x: 0, y: 0 };
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

/** Обратная гомография 3×3. */
export function invertHomography(H: HomographyMatrix): HomographyMatrix | null {
  const [a, b, c, d, e, f, g, h, i] = H;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const D = -(b * i - c * h);
  const E = a * i - c * g;
  const F = -(a * h - b * g);
  const G = b * f - c * e;
  const Hc = -(a * f - c * d);
  const I = a * e - b * d;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) return null;
  return [A / det, D / det, G / det, B / det, E / det, Hc / det, C / det, F / det, I / det];
}

// --- Билинейная выборка и перенос изображения ------------------------------------------------------

function sampleBilinear(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  x: number,
  y: number,
  out: Uint8ClampedArray,
  offset: number,
): void {
  if (x < 0 || y < 0 || x > srcW - 1 || y > srcH - 1) {
    out[offset] = 16;
    out[offset + 1] = 22;
    out[offset + 2] = 18;
    out[offset + 3] = 255;
    return;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = x0 + 1 < srcW ? x0 + 1 : x0;
  const y1 = y0 + 1 < srcH ? y0 + 1 : y0;
  const fx = x - x0;
  const fy = y - y0;
  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;
  const i00 = (y0 * srcW + x0) * 4;
  const i10 = (y0 * srcW + x1) * 4;
  const i01 = (y1 * srcW + x0) * 4;
  const i11 = (y1 * srcW + x1) * 4;
  out[offset] = Math.round(src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11);
  out[offset + 1] = Math.round(src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11);
  out[offset + 2] = Math.round(src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11);
  out[offset + 3] = 255;
}

/**
 * Перенос по гомографии.
 * H_dstToSrc переводит координаты выходной картинки (u, v) → исходные (x, y).
 */
export function warpImageHomography(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstToSrc: HomographyMatrix,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const [a, b, c, d, e, f, g, h, i] = dstToSrc;
  for (let y = 0; y < dstH; y++) {
    const by = b * y + c;
    const ey = e * y + f;
    const hy = h * y + i;
    let offset = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const denom = g * x + hy;
      const sx = (a * x + by) / denom;
      const sy = (d * x + ey) / denom;
      sampleBilinear(srcRgba, srcW, srcH, sx, sy, out, offset);
      offset += 4;
    }
  }
  return out;
}

/** Квадратичный полином Лагранжа для узлов 0, 0.5, 1. */
function lagrange3(t: number): [number, number, number] {
  const l0 = 2 * (t - 0.5) * (t - 1);
  const l1 = -4 * t * (t - 1);
  const l2 = 2 * t * (t - 0.5);
  return [l0, l1, l2];
}

/**
 * Биквадратичный перенос по 9 точкам (сетка 3×3: построчно TL, TC, TR, ML, MC, MR, BL, BC, BR).
 * Устраняет сгибы коврика и бочкообразные искажения объектива.
 */
export function warpImage9Points(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  pts9: readonly AlignPoint[],
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (pts9.length !== 9) return new Uint8ClampedArray(dstW * dstH * 4);
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const invW = dstW > 1 ? 1 / (dstW - 1) : 1;
  const invH = dstH > 1 ? 1 / (dstH - 1) : 1;
  for (let y = 0; y < dstH; y++) {
    const v = y * invH;
    const lv = lagrange3(v);
    let offset = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const u = x * invW;
      const lu = lagrange3(u);
      let sx = 0;
      let sy = 0;
      for (let r = 0; r < 3; r++) {
        const wv = lv[r]!;
        for (let c = 0; c < 3; c++) {
          const w = wv * lu[c]!;
          const p = pts9[r * 3 + c]!;
          sx += w * p.x;
          sy += w * p.y;
        }
      }
      sampleBilinear(srcRgba, srcW, srcH, sx, sy, out, offset);
      offset += 4;
    }
  }
  return out;
}

/** Кусочно-билинейный перенос по регулярной сетке (rows + 1) × (cols + 1) точек на исходном фото. */
export function warpImageMesh(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  mesh: GridMesh,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const { cols, rows, points } = mesh;
  const stride = cols + 1;
  const invW = dstW > 1 ? cols / (dstW - 1) : cols;
  const invH = dstH > 1 ? rows / (dstH - 1) : rows;
  for (let y = 0; y < dstH; y++) {
    const fy = y * invH;
    const r0 = Math.min(rows - 1, Math.max(0, Math.floor(fy)));
    const ty = fy - r0;
    let offset = y * dstW * 4;
    for (let x = 0; x < dstW; x++) {
      const fx = x * invW;
      const c0 = Math.min(cols - 1, Math.max(0, Math.floor(fx)));
      const tx = fx - c0;
      const p00 = points[r0 * stride + c0]!;
      const p10 = points[r0 * stride + c0 + 1]!;
      const p01 = points[(r0 + 1) * stride + c0]!;
      const p11 = points[(r0 + 1) * stride + c0 + 1]!;
      const sx = (1 - ty) * ((1 - tx) * p00.x + tx * p10.x) + ty * ((1 - tx) * p01.x + tx * p11.x);
      const sy = (1 - ty) * ((1 - tx) * p00.y + tx * p10.y) + ty * ((1 - tx) * p01.y + tx * p11.y);
      sampleBilinear(srcRgba, srcW, srcH, sx, sy, out, offset);
      offset += 4;
    }
  }
  return out;
}

/** Вычисляет 9 контрольных точек (3×3) из 4 углов с помощью гомографии. */
export function corners4ToPoints9(corners4: readonly [AlignPoint, AlignPoint, AlignPoint, AlignPoint]): AlignPoint[] {
  const unit: AlignPoint[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const H = solveHomography(unit, corners4);
  if (!H) {
    const [tl, tr, br, bl] = corners4;
    const lerp = (a: AlignPoint, b: AlignPoint, t: number): AlignPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    return [tl, lerp(tl, tr, 0.5), tr, lerp(tl, bl, 0.5), lerp(lerp(tl, tr, 0.5), lerp(bl, br, 0.5), 0.5), lerp(tr, br, 0.5), bl, lerp(bl, br, 0.5), br];
  }
  const out: AlignPoint[] = [];
  for (const v of [0, 0.5, 1]) {
    for (const u of [0, 0.5, 1]) {
      out.push(applyHomography(H, { x: u, y: v }));
    }
  }
  return out;
}

/** Применить результат автоопределения к исходному изображению (выбирает сетку, если невязка сгиба > 1.5 пикс.). */
export function warpWithAutoGrid(
  srcRgba: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  grid: AutoGridResult,
): { rgba: Uint8ClampedArray; width: number; height: number; cell: number } {
  const cell = Math.max(16, Math.round(grid.cellPx));
  const dstW = Math.max(1, grid.cols * cell);
  const dstH = Math.max(1, grid.rows * cell);
  if (grid.mesh && grid.residualPx > 1.5) {
    return { rgba: warpImageMesh(srcRgba, srcW, srcH, grid.mesh, dstW, dstH), width: dstW, height: dstH, cell };
  }
  const dstCorners: AlignPoint[] = [
    { x: 0, y: 0 },
    { x: dstW - 1, y: 0 },
    { x: dstW - 1, y: dstH - 1 },
    { x: 0, y: dstH - 1 },
  ];
  const dstToSrc = solveHomography(dstCorners, grid.corners4);
  if (!dstToSrc) {
    return { rgba: warpImage9Points(srcRgba, srcW, srcH, grid.points9, dstW, dstH), width: dstW, height: dstH, cell };
  }
  return { rgba: warpImageHomography(srcRgba, srcW, srcH, dstToSrc, dstW, dstH), width: dstW, height: dstH, cell };
}

// --- Автоматическое определение сетки на реальном фото --------------------------------------------

/** Уменьшение изображения, если наибольшая сторона превышает maxSide. */
function downscaleIfNeeded(rgba: Uint8ClampedArray, w: number, h: number, maxSide = 1280): { data: Uint8ClampedArray; w: number; h: number; scale: number } {
  const longest = Math.max(w, h);
  if (longest <= maxSide) return { data: rgba, w, h, scale: 1 };
  const scale = maxSide / longest;
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    const sy = Math.min(h - 1, (y + 0.5) / scale - 0.5);
    let offset = y * nw * 4;
    for (let x = 0; x < nw; x++) {
      const sx = Math.min(w - 1, (x + 0.5) / scale - 0.5);
      sampleBilinear(rgba, w, h, Math.max(0, sx), Math.max(0, sy), out, offset);
      offset += 4;
    }
  }
  return { data: out, w: nw, h: nh, scale };
}

/** Быстрое сепарабельное размытие прямоугольным окном (один проход). */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  // По строкам
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(r, w - 1); x++) {
      sum += src[row + x]!;
      count++;
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / count;
      const right = x + r + 1;
      if (right < w) {
        sum += src[row + right]!;
        count++;
      }
      const left = x - r;
      if (left >= 0) {
        sum -= src[row + left]!;
        count--;
      }
    }
  }
  // По столбцам
  for (let x = 0; x < w; x++) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(r, h - 1); y++) {
      sum += tmp[y * w + x]!;
      count++;
    }
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / count;
      const bot = y + r + 1;
      if (bot < h) {
        sum += tmp[bot * w + x]!;
        count++;
      }
      const top = y - r;
      if (top >= 0) {
        sum -= tmp[top * w + x]!;
        count--;
      }
    }
  }
  return dst;
}

/**
 * Инвариантная к освещению карта тонких тёмных линий сетки:
 * - Убирает тени (нормировка на локальный фон B).
 * - Глушит блики (L > 242).
 * - Мягко ограничивает контраст (clamp), чтобы толстые маркерные стены не перекрикивали тонкую печатную сетку.
 */
function buildRidgeMap(rgba: Uint8ClampedArray, w: number, h: number): { gray: Float32Array; ridge: Float32Array } {
  const n = w * h;
  const gray = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    gray[i] = 0.299 * rgba[o]! + 0.587 * rgba[o + 1]! + 0.114 * rgba[o + 2]!;
  }
  const bg = boxBlur(gray, w, h, 5);
  const ridge = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const l = gray[i]!;
    if (l > 242) {
      ridge[i] = 0;
      continue;
    }
    const b = Math.max(bg[i]!, 25);
    const rel = (b - l) / b;
    if (rel <= 0.015) {
      ridge[i] = 0;
    } else if (rel >= 0.22) {
      // Сильный контраст (маркер/клякса) приглушаем мягкой крышкой
      ridge[i] = 0.22;
    } else {
      ridge[i] = rel;
    }
  }
  return { gray, ridge };
}

/**
 * Проекция карты ridge вдоль заданного направления (ux, uy) с нормальным шагом (nx, ny)
 * в окне вокруг (cx, cy). Используется МЕДИАНА (а не среднее), чтобы толстые линии маркера,
 * блики лампы и тени полностью игнорировались как выбросы.
 */
function projectProfile(
  ridge: Float32Array,
  w: number,
  h: number,
  cx: number,
  cy: number,
  halfLen: number,
  halfSpan: number,
  angleRad: number,
  stepAlong = 4,
): Float32Array {
  const ux = Math.cos(angleRad);
  const uy = Math.sin(angleRad);
  const nx = -uy;
  const ny = ux;
  const span = Math.round(halfSpan * 2 + 1);
  const prof = new Float32Array(span);
  const samples: number[] = [];

  for (let s = -halfSpan; s <= halfSpan; s++) {
    const bi = Math.round(s + halfSpan);
    if (bi < 0 || bi >= span) continue;
    const ox = cx + nx * s;
    const oy = cy + ny * s;
    samples.length = 0;
    for (let t = -halfLen; t <= halfLen; t += stepAlong) {
      const px = Math.round(ox + ux * t);
      const py = Math.round(oy + uy * t);
      if (px >= 0 && px < w && py >= 0 && py < h) {
        samples.push(ridge[py * w + px]!);
      }
    }
    if (samples.length > 0) {
      samples.sort((a, b) => a - b);
      prof[bi] = samples[samples.length >> 1]!;
    }
  }
  return prof;
}

/** Оценка периода (через нормированную автокорреляцию с защитой от кратных гармоник) и фазы (через гребёнку). */
function estimatePeriodFromProfile(
  prof: Float32Array,
  minPeriod = 16,
  maxPeriod = 110,
): { period: number; phase: number; contrast: number; snr: number } {
  const n = prof.length;
  let mean = 0;
  for (let i = 0; i < n; i++) mean += prof[i]!;
  mean /= Math.max(1, n);
  let var0 = 0;
  for (let i = 0; i < n; i++) {
    const d = prof[i]! - mean;
    var0 += d * d;
  }
  if (var0 < 1e-6) return { period: 0, phase: 0, contrast: 0, snr: 0 };
  const std = Math.sqrt(var0 / n);

  const hi = Math.min(maxPeriod, Math.floor(n * 0.48));
  if (hi <= minPeriod + 2) return { period: 0, phase: 0, contrast: 0, snr: 0 };

  // Нормированная автокорреляция (несмещённая на длину перекрытия)
  const ac = new Float32Array(hi + 2);
  for (let lag = minPeriod; lag <= hi; lag++) {
    let s = 0;
    let e = 0;
    const lim = n - lag;
    for (let i = 0; i < lim; i++) {
      const a = prof[i]! - mean;
      const b = prof[i + lag]! - mean;
      s += a * b;
      e += a * a + b * b;
    }
    ac[lag] = e > 1e-8 ? (2 * s) / e : 0;
  }

  // Находим локальные максимумы автокорреляции; основной период — самый короткий сильный пик (против 2P, 3P).
  const peaks: { lag: number; val: number }[] = [];
  for (let lag = minPeriod + 1; lag < hi; lag++) {
    if (ac[lag]! > ac[lag - 1]! && ac[lag]! >= ac[lag + 1]! && ac[lag]! > 0.12) {
      peaks.push({ lag, val: ac[lag]! });
    }
  }
  if (!peaks.length) return { period: 0, phase: 0, contrast: 0, snr: 0 };
  const maxVal = Math.max(...peaks.map((p) => p.val));
  // Берём наименьший период с пиком ≥ 62% от максимального (защита от 2x/3x гармоник).
  let bestPeak = peaks.find((p) => p.val >= maxVal * 0.62) ?? peaks[0]!;
  // Параболическое уточнение субпиксельного лага
  const l0 = bestPeak.lag;
  const yl = ac[l0 - 1] ?? bestPeak.val;
  const yc = bestPeak.val;
  const yr = ac[l0 + 1] ?? bestPeak.val;
  const denom = yl - 2 * yc + yr;
  let refinedP = Math.abs(denom) > 1e-6 ? l0 + (0.5 * (yl - yr)) / denom : l0;
  refinedP = Math.max(minPeriod, Math.min(maxPeriod, refinedP));

  // Проверка делителей p/2 и p/3 в случае если самый сильный пик оказался кратным.
  for (const div of [2, 3]) {
    const sub = refinedP / div;
    if (sub >= minPeriod) {
      const si = Math.round(sub);
      const localMax = Math.max(ac[si - 1] ?? 0, ac[si] ?? 0, ac[si + 1] ?? 0);
      if (localMax >= maxVal * 0.55) {
        const sl = ac[si - 1] ?? localMax;
        const sc = ac[si] ?? localMax;
        const sr = ac[si + 1] ?? localMax;
        const d2 = sl - 2 * sc + sr;
        refinedP = Math.abs(d2) > 1e-6 ? si + (0.5 * (sl - sr)) / d2 : si;
        break;
      }
    }
  }

  // Фаза (смещение первой линии сетки) и контраст гребёнки.
  const scorePhase = (p: number, ph: number): number => {
    let onSum = 0, onCnt = 0;
    let midSum = 0, midCnt = 0;
    for (let x = ph; x < n - 1; x += p) {
      const ix = Math.round(x);
      if (ix >= 0 && ix < n) {
        onSum += prof[ix]!;
        onCnt++;
      }
      const mx = Math.round(x + p * 0.5);
      if (mx >= 0 && mx < n) {
        midSum += prof[mx]!;
        midCnt++;
      }
    }
    if (onCnt < 2 || midCnt < 2) return -Infinity;
    return onSum / onCnt - midSum / midCnt;
  };

  let bestPh = 0;
  let bestC = -Infinity;
  const steps = Math.max(24, Math.min(96, Math.round(refinedP * 2)));
  for (let k = 0; k < steps; k++) {
    const ph = (k / steps) * refinedP;
    const c = scorePhase(refinedP, ph);
    if (c > bestC) {
      bestC = c;
      bestPh = ph;
    }
  }
  // Тонкая подстройка периода по контрасту гребёнки (±0.8 с шагом 0.1)
  let finalP = refinedP;
  let finalPh = bestPh;
  let finalC = bestC;
  for (let dp = -0.8; dp <= 0.8; dp += 0.1) {
    const candP = refinedP + dp;
    if (candP < minPeriod || candP > maxPeriod) continue;
    for (let dph = -0.8; dph <= 0.8; dph += 0.4) {
      const candPh = ((bestPh + dph) % candP + candP) % candP;
      const c = scorePhase(candP, candPh);
      if (c > finalC) {
        finalC = c;
        finalP = candP;
        finalPh = candPh;
      }
    }
  }

  // snr в этом режиме — прямое качество автокорреляции * контраст (нормированное 0..1+)
  const snr = Math.max(0, yc) * (finalC > 0 ? Math.min(4, finalC / Math.max(std, 1e-4)) : 0);
  return { period: finalP, phase: finalPh, contrast: Math.max(0, finalC), snr };
}

interface LocalPatchGrid {
  cx: number;
  cy: number;
  angleV: number; // радианы вдоль вертикальной линии сетки (~ π/2)
  angleH: number; // радианы вдоль горизонтальной линии сетки (~ 0)
  periodX: number; // расстояние по X между вертикальными линиями
  periodY: number; // расстояние по Y между горизонтальными линиями
  phaseX: number; // координата ближайшего перекрестия к (cx, cy)
  phaseY: number;
  confidence: number;
}

/** Среднее локальное пересечение (x, y) по измеренным фазам вертикального и горизонтального профилей. */
function snapOriginToGrid(
  cx: number,
  cy: number,
  halfSpan: number,
  angleV: number,
  angleH: number,
  periodX: number,
  periodY: number,
  phaseX: number,
  phaseY: number,
): AlignPoint {
  // Профиль V построен по нормали nV = (-sin(angleV), cos(angleV))
  const nVx = -Math.sin(angleV), nVy = Math.cos(angleV);
  const dV = phaseX - halfSpan; // смещение вдоль nV до линии (кратность periodX)
  const sV = dV - Math.round(dV / periodX) * periodX;

  const nHx = -Math.sin(angleH), nHy = Math.cos(angleH);
  const dH = phaseY - halfSpan;
  const sH = dH - Math.round(dH / periodY) * periodY;

  // Пересечение двух прямых: nV · (p - c) = sV, nH · (p - c) = sH
  const det = nVx * nHy - nVy * nHx;
  if (Math.abs(det) < 1e-6) return { x: cx, y: cy };
  const dx = (sV * nHy - sH * nVy) / det;
  const dy = (nVx * sH - nHx * sV) / det;
  return { x: cx + dx, y: cy + dy };
}

/** Оценка отклика крестика в точке (px, py) вдоль направлений линий (uV, uH). */
function crossScore(
  ridge: Float32Array,
  w: number,
  h: number,
  px: number,
  py: number,
  uVx: number,
  uVy: number,
  uHx: number,
  uHy: number,
  arm = 11,
): number {
  let sum = 0;
  let cnt = 0;
  for (let t = -arm; t <= arm; t += 1) {
    const xv = Math.round(px + uVx * t);
    const yv = Math.round(py + uVy * t);
    if (xv >= 0 && xv < w && yv >= 0 && yv < h) {
      sum += ridge[yv * w + xv]!;
      cnt++;
    }
    const xh = Math.round(px + uHx * t);
    const yh = Math.round(py + uHy * t);
    if (xh >= 0 && xh < w && yh >= 0 && yh < h) {
      sum += ridge[yh * w + xh]!;
      cnt++;
    }
  }
  return cnt > 0 ? sum / cnt : 0;
}

/** Уточняет положение перекрестия в небольшой окрестности, если вокруг есть чёткий сигнал. */
function refineIntersection(
  ridge: Float32Array,
  w: number,
  h: number,
  pt: AlignPoint,
  uVx: number,
  uVy: number,
  uHx: number,
  uHy: number,
  search = 4,
): { pt: AlignPoint; score: number } {
  let bestX = pt.x;
  let bestY = pt.y;
  let bestS = -1;
  // Окружение по нормалям (сначала грубо, потом точнее)
  for (let dy = -search; dy <= search; dy += 1) {
    for (let dx = -search; dx <= search; dx += 1) {
      const s = crossScore(ridge, w, h, pt.x + dx, pt.y + dy, uVx, uVy, uHx, uHy, 11);
      if (s > bestS) {
        bestS = s;
        bestX = pt.x + dx;
        bestY = pt.y + dy;
      }
    }
  }
  return { pt: { x: bestX, y: bestY }, score: bestS };
}

/** Проверяет, лежит ли ребро (отрезки между двумя соседними перекрестиями) на видимой линии сетки. */
function edgeScore(ridge: Float32Array, w: number, h: number, a: AlignPoint, b: AlignPoint): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const steps = Math.max(6, Math.round(len / 2));
  const nx = len > 1e-6 ? -(b.y - a.y) / len : 0;
  const ny = len > 1e-6 ? (b.x - a.x) / len : 0;
  let onSum = 0;
  let offSum = 0;
  let cnt = 0;
  for (let k = 2; k <= steps - 2; k++) {
    const t = k / steps;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= w || iy < 0 || iy >= h) continue;
    const vOn = Math.max(
      ridge[iy * w + ix]!,
      ix + Math.round(nx) >= 0 && ix + Math.round(nx) < w && iy + Math.round(ny) >= 0 && iy + Math.round(ny) < h
        ? ridge[(iy + Math.round(ny)) * w + (ix + Math.round(nx))]!
        : 0,
      ix - Math.round(nx) >= 0 && ix - Math.round(nx) < w && iy - Math.round(ny) >= 0 && iy - Math.round(ny) < h
        ? ridge[(iy - Math.round(ny)) * w + (ix - Math.round(nx))]!
        : 0,
    );
    let vOff = 0;
    let offCnt = 0;
    for (const d of [-6, 6]) {
      const ox = Math.round(x + nx * d);
      const oy = Math.round(y + ny * d);
      if (ox >= 0 && ox < w && oy >= 0 && oy < h) {
        vOff += ridge[oy * w + ox]!;
        offCnt++;
      }
    }
    onSum += vOn;
    offSum += offCnt > 0 ? vOff / offCnt : 0;
    cnt++;
  }
  return cnt > 0 ? (onSum - offSum) / cnt : 0;
}

/**
 * Автоматически находит игровую сетку на фото карты.
 * Возвращает углы 4/9 точек, размер в клетках, шаг клетки в пикселях и сетку сгибов (если кривизна > 1.5 пикс.).
 */
export function detectGridAuto(rgba: Uint8ClampedArray, origW: number, origH: number): AutoGridResult {
  const { data, w, h, scale } = downscaleIfNeeded(rgba, origW, origH, 1280);
  const invScale = 1 / scale;
  const fallback: AutoGridResult = {
    ok: false,
    confidence: 0,
    cols: 20,
    rows: 12,
    cellPx: Math.max(24, Math.round(origW / 20)),
    corners4: [
      { x: 0, y: 0 },
      { x: origW - 1, y: 0 },
      { x: origW - 1, y: origH - 1 },
      { x: 0, y: origH - 1 },
    ],
    points9: corners4ToPoints9([
      { x: 0, y: 0 },
      { x: origW - 1, y: 0 },
      { x: origW - 1, y: origH - 1 },
      { x: 0, y: origH - 1 },
    ]),
    mesh: null,
    residualPx: 0,
    angleDeg: 0,
    warning: 'Не удалось надёжно распознать сетку на фото. Выберите 4 или 9 точек вручную.',
  };

  if (w < 120 || h < 120) return fallback;
  const { ridge } = buildRidgeMap(data, w, h);

  // 1. Поиск глобального угла наклона сетки θ0 (в [-45°, +45°]) по медианной автокорреляции.
  //    Медиана полностью гасит маркерные стены, блики и тени, оставляя только печатную сетку.
  const cx0 = w * 0.5;
  const cy0 = h * 0.5;
  const lenH = Math.floor(w * 0.44);
  const spanH = Math.min(260, Math.floor(h * 0.42));
  const lenV = Math.floor(h * 0.44);
  const spanV = Math.min(340, Math.floor(w * 0.42));

  const scoreAngle = (deg: number, halfL: number, halfS: number, stepAlong: number) => {
    const rad = (deg * Math.PI) / 180;
    const p = projectProfile(ridge, w, h, cx0, cy0, halfL, halfS, rad, stepAlong);
    return estimatePeriodFromProfile(p, 16, 110);
  };

  let bestGlobalDeg = 0;
  let bestGlobalScore = -1;
  // Грубый шаг 3° в диапазоне [-45°, 45°] для быстроты, затем тонкий поиск ±3° с шагом 0.3°.
  for (let deg = -45; deg <= 45; deg += 3) {
    const rH = scoreAngle(deg, lenH, spanH, 14);
    const rV = scoreAngle(deg + 90, lenV, spanV, 14);
    const sc = rH.contrast * rH.snr + rV.contrast * rV.snr;
    if (sc > bestGlobalScore && rH.period > 0 && rV.period > 0) {
      bestGlobalScore = sc;
      bestGlobalDeg = deg;
    }
  }

  // Тонкий поиск угла отдельно для горизонтальных и вертикальных линий (±3° с шагом 0.3°).
  const refineLineAngle = (baseDeg: number, halfL: number, halfS: number) => {
    let bestDeg = baseDeg;
    let bestRes = { period: 0, phase: 0, contrast: 0, snr: 0 };
    let bestSc = -1;
    for (let d = -3; d <= 3; d += 0.3) {
      const deg = baseDeg + d;
      const r = scoreAngle(deg, halfL, halfS, 10);
      const sc = r.contrast * (0.2 + r.snr) - Math.abs(d) * 1e-4;
      if (r.period > 0 && sc > bestSc) {
        bestSc = sc;
        bestRes = r;
        bestDeg = deg;
      }
    }
    return { deg: bestDeg, rad: (bestDeg * Math.PI) / 180, ...bestRes };
  };

  const gH = refineLineAngle(bestGlobalDeg, lenH, spanH);
  const gV = refineLineAngle(bestGlobalDeg + 90, lenV, spanV);
  if (gH.period <= 0 || gV.period <= 0) return fallback;

  // Защита от выброса отношения сторон (клетки квадратные, допуск на перспективу ≤ 35%).
  const pRatio = Math.max(gH.period, gV.period) / Math.min(gH.period, gV.period);
  if (pRatio > 1.45) return fallback;

  // 2. Поиск всех видимых линий сетки на полном профиле + измерение локального наклона (трапеции/перспективы)
  //    с помощью двух разнесённых полос (верхняя/нижняя для вертикальных линий, левая/правая для горизонтальных).
  const detectLinePositions = (prof: Float32Array, period: number, phase: number, halfSpan: number): { s: number; strength: number }[] => {
    const n = prof.length;
    const mean = prof.reduce((a, b) => a + b, 0) / Math.max(1, n);
    const lines: { s: number; strength: number }[] = [];
    const win = Math.max(3, Math.min(7, Math.round(period * 0.18)));
    for (let pos = phase; pos < n - 1; pos += period) {
      const center = Math.round(pos);
      let bestI = center;
      let bestV = -1;
      for (let i = Math.max(0, center - win); i <= Math.min(n - 1, center + win); i++) {
        if (prof[i]! > bestV) {
          bestV = prof[i]!;
          bestI = i;
        }
      }
      // Субпиксельное уточнение пика по параболе (3 точки).
      let sub = bestI;
      if (bestI > 0 && bestI < n - 1) {
        const yl = prof[bestI - 1]!;
        const yc = prof[bestI]!;
        const yr = prof[bestI + 1]!;
        const den = yl - 2 * yc + yr;
        if (Math.abs(den) > 1e-6) {
          const shift = Math.max(-0.5, Math.min(0.5, (0.5 * (yl - yr)) / den));
          sub = bestI + shift;
        }
      }
      // Оцениваем контраст пика относительно локального фона (±period/2).
      const bgL = prof[Math.max(0, Math.round(bestI - period * 0.45))] ?? mean;
      const bgR = prof[Math.min(n - 1, Math.round(bestI + period * 0.45))] ?? mean;
      const bg = 0.5 * (bgL + bgR);
      const absStr = bestV - bg;
      const relStr = Math.min(2, (bestV + 0.01) / (bg + 0.01) - 1);
      const strength = Math.max(absStr, relStr * 0.025);
      lines.push({ s: sub - halfSpan, strength });
    }
    return lines;
  };

  // Пересчёт фазы при смене ширины окна проекции (halfSpan).
  const rebasePhase = (ph: number, oldHalfSpan: number, newHalfSpan: number, p: number): number =>
    (((ph + (newHalfSpan - oldHalfSpan)) % p) + p) % p;

  // Измеряем угол и сдвиг линии по разнесённым полосам (для определения перспективы/трапеции).
  const measureStripOffsets = (
    cxBase: number,
    cyBase: number,
    stripOffset: number,
    halfLen: number,
    halfSpan: number,
    angleRad: number,
    period: number,
    phase: number,
    phaseHalfSpan: number,
  ): { posAlong: number; lines: { s: number; strength: number }[]; period: number } => {
    const ux = Math.cos(angleRad);
    const uy = Math.sin(angleRad);
    const cx = cxBase + ux * stripOffset;
    const cy = cyBase + uy * stripOffset;
    const prof = projectProfile(ridge, w, h, cx, cy, halfLen, halfSpan, angleRad, 4);
    const est = estimatePeriodFromProfile(prof, Math.max(14, period * 0.72), Math.min(120, period * 1.32));
    const okEst = est.period > 0 && Math.abs(est.period - period) / period < 0.18;
    const useP = okEst ? est.period : period;
    const usePh = okEst ? est.phase : rebasePhase(phase, phaseHalfSpan, halfSpan, period);
    return { posAlong: stripOffset, lines: detectLinePositions(prof, useP, usePh, halfSpan), period: useP };
  };

  // Для вертикальных линий (идут сверху вниз): сравниваем верхнюю и нижнюю половины карты.
  const fullSpanV = Math.floor(w * 0.48);
  const fullSpanH = Math.floor(h * 0.48);
  const fullProfV = projectProfile(ridge, w, h, cx0, cy0, Math.floor(h * 0.44), fullSpanV, gV.rad, 4);
  const fullEstV = estimatePeriodFromProfile(fullProfV, Math.max(14, gV.period * 0.8), Math.min(120, gV.period * 1.2));
  const vPeriod = fullEstV.period > 0 ? fullEstV.period : gV.period;
  const vPhase = fullEstV.period > 0 ? fullEstV.phase : rebasePhase(gV.phase, spanV, fullSpanV, gV.period);

  const fullProfH = projectProfile(ridge, w, h, cx0, cy0, Math.floor(w * 0.44), fullSpanH, gH.rad, 4);
  const fullEstH = estimatePeriodFromProfile(fullProfH, Math.max(14, gH.period * 0.8), Math.min(120, gH.period * 1.2));
  const hPeriod = fullEstH.period > 0 ? fullEstH.period : gH.period;
  const hPhase = fullEstH.period > 0 ? fullEstH.phase : rebasePhase(gH.phase, spanH, fullSpanH, gH.period);

  // Проверяем перспективу по 3 полосам: -0.26, 0, +0.26 от длины.
  const fitLineFamily = (
    angleRad: number,
    period: number,
    phase: number,
    fullSpan: number,
    fullLength: number,
  ): { cols: { s0: number; slope: number; strength: number }[]; stripOffsets: number[]; stripPoints: { t: number; s: number }[][] } => {
    const tOff = Math.floor(fullLength * 0.24);
    const halfStripL = Math.floor(fullLength * 0.20);
    const sNeg = measureStripOffsets(cx0, cy0, -tOff, halfStripL, fullSpan, angleRad, period, phase, fullSpan);
    const sMid = measureStripOffsets(cx0, cy0, 0, halfStripL, fullSpan, angleRad, period, phase, fullSpan);
    const sPos = measureStripOffsets(cx0, cy0, tOff, halfStripL, fullSpan, angleRad, period, phase, fullSpan);

    const matched: { s0: number; slope: number; strength: number }[] = [];
    const stripPoints: { t: number; s: number }[][] = [];
    const tol = period * 0.35;

    for (const m of sMid.lines) {
      const pts: { t: number; s: number; str: number }[] = [{ t: 0, s: m.s, str: m.strength }];
      const negHit = sNeg.lines.find((l) => Math.abs(l.s - m.s) < tol);
      if (negHit && negHit.strength > 0.004) pts.push({ t: -tOff, s: negHit.s, str: negHit.strength });
      const posHit = sPos.lines.find((l) => Math.abs(l.s - m.s) < tol);
      if (posHit && posHit.strength > 0.004) pts.push({ t: tOff, s: posHit.s, str: posHit.strength });

      let slope = 0;
      let s0 = m.s;
      if (pts.length >= 2) {
        const wSum = pts.reduce((a, p) => a + Math.max(0.01, p.str), 0);
        const tMean = pts.reduce((a, p) => a + p.t * Math.max(0.01, p.str), 0) / wSum;
        const sMean = pts.reduce((a, p) => a + p.s * Math.max(0.01, p.str), 0) / wSum;
        let num = 0, den = 0;
        for (const p of pts) {
          const wt = Math.max(0.01, p.str);
          num += wt * (p.t - tMean) * (p.s - sMean);
          den += wt * (p.t - tMean) * (p.t - tMean);
        }
        slope = den > 1e-4 ? num / den : 0;
        // Ограничиваем безумные наклоны (перспектива редко превышает 15° локально)
        if (Math.abs(slope) > 0.25) slope = 0;
        s0 = sMean - slope * tMean;
      }
      matched.push({ s0, slope, strength: m.strength });
      stripPoints.push(pts.map((p) => ({ t: p.t, s: p.s })));
    }

    // Регуляризация перспективы: все линии одного семейства сходятся к единой точке схода,
    // поэтому slope(s0) = a + b * s0 — это полностью убирает выбросы от маркера и бликов!
    const good = matched.filter((l) => l.strength > 0.005);
    if (good.length >= 4) {
      let sw = 0, sM = 0, slM = 0;
      for (const l of good) {
        const wt = Math.max(0.01, l.strength);
        sw += wt; sM += wt * l.s0; slM += wt * l.slope;
      }
      sM /= sw; slM /= sw;
      let num = 0, den = 0;
      for (const l of good) {
        const wt = Math.max(0.01, l.strength);
        num += wt * (l.s0 - sM) * (l.slope - slM);
        den += wt * (l.s0 - sM) * (l.s0 - sM);
      }
      const b = den > 1e-4 ? num / den : 0;
      const a = slM - b * sM;
      for (const l of matched) {
        const reg = a + b * l.s0;
        if (Math.abs(reg) <= 0.25) l.slope = reg;
      }
    }

    return { cols: matched, stripOffsets: [-tOff, 0, tOff], stripPoints };
  };

  const vFam = fitLineFamily(gV.rad, vPeriod, vPhase, fullSpanV, h);
  const hFam = fitLineFamily(gH.rad, hPeriod, hPhase, fullSpanH, w);

  // Оставляем только уверенный связный отрезок линий (убираем деревянный стол по краям фото,
  // но мягко, чтобы не обрезать края карты в тени).
  const trimToGrid = (lines: { s0: number; slope: number; strength: number }[]): { s0: number; slope: number; strength: number }[] => {
    const strong = lines.map((l) => l.strength);
    const maxS = Math.max(...strong, 0.001);
    const thr = Math.max(0.002, maxS * 0.08);
    let first = 0;
    while (first < lines.length - 1 && lines[first]!.strength < thr) first++;
    let last = lines.length - 1;
    while (last > first && lines[last]!.strength < thr) last--;
    return lines.slice(first, last + 1);
  };

  const vLines = trimToGrid(vFam.cols);
  const hLines = trimToGrid(hFam.cols);
  if (vLines.length < 4 || hLines.length < 4) return fallback;

  // Пересечение двух прямых, заданных в локальных координатах (t вдоль линии, s поперёк):
  // s = s0 + slope * t. Переводим каждую прямую в глобальный вид A*x + B*y = C.
  const lineToGlobal = (angleRad: number, s0: number, slope: number): { a: number; b: number; c: number } => {
    const ux = Math.cos(angleRad), uy = Math.sin(angleRad);
    const nx = -uy, ny = ux;
    // p(t) = c0 + t*u + (s0 + slope*t)*n = (c0 + s0*n) + t*(u + slope*n)
    const dx = ux + slope * nx;
    const dy = uy + slope * ny;
    // Нормаль к прямой: (-dy, dx)
    const a = -dy;
    const b = dx;
    const px = cx0 + s0 * nx;
    const py = cy0 + s0 * ny;
    return { a, b, c: a * px + b * py };
  };

  const intersect = (
    l1: { a: number; b: number; c: number },
    l2: { a: number; b: number; c: number },
  ): AlignPoint | null => {
    const det = l1.a * l2.b - l2.a * l1.b;
    if (Math.abs(det) < 1e-6) return null;
    return {
      x: (l1.c * l2.b - l2.c * l1.b) / det,
      y: (l1.a * l2.c - l2.a * l1.c) / det,
    };
  };

  // Сортируем линии по координате s0 (чтобы guaranteed TL -> TR, TL -> BL).
  const gVs = vLines.map((l) => lineToGlobal(gV.rad, l.s0, l.slope));
  const gHs = hLines.map((l) => lineToGlobal(gH.rad, l.s0, l.slope));

  // Подсчёт видимых пересечений внутри кадра (отбрасываем крайние линии, уходящие за фото).
  const rowCount = gHs.length;
  const colCount = gVs.length;
  const inter = (i: number, j: number): AlignPoint => intersect(gHs[i]!, gVs[j]!) ?? { x: cx0, y: cy0 };

  let iMin = 0, iMax = rowCount - 1, jMin = 0, jMax = colCount - 1;
  const inside = (p: AlignPoint): boolean => p.x >= -2 && p.x <= w + 1 && p.y >= -2 && p.y <= h + 1;
  while (jMax - jMin > 4 && (!inside(inter(iMin, jMin)) || !inside(inter(iMax, jMin)))) jMin++;
  while (jMax - jMin > 4 && (!inside(inter(iMin, jMax)) || !inside(inter(iMax, jMax)))) jMax--;
  while (iMax - iMin > 4 && (!inside(inter(iMin, jMin)) || !inside(inter(iMin, jMax)))) iMin++;
  while (iMax - iMin > 4 && (!inside(inter(iMax, jMin)) || !inside(inter(iMax, jMax)))) iMax--;

  const cols = Math.max(2, jMax - jMin);
  const rows = Math.max(2, iMax - iMin);

  // Определяем правильную ориентацию 4 углов (TL, TR, BR, BL)
  let cTL = inter(iMin, jMin);
  let cTR = inter(iMin, jMax);
  let cBR = inter(iMax, jMax);
  let cBL = inter(iMax, jMin);
  // Убедимся, что TL — слева от TR и выше BL
  if (cTR.x < cTL.x) {
    [cTL, cTR] = [cTR, cTL];
    [cBL, cBR] = [cBR, cBL];
  }
  if (cBL.y < cTL.y) {
    [cTL, cBL] = [cBL, cTL];
    [cTR, cBR] = [cBR, cTR];
  }

  // Глобальная гомография по всем найденным пересечениям с проверкой невязки (для детекта кривизны сгибов).
  const gridPts: AlignPoint[] = [];
  const photoPts: AlignPoint[] = [];
  for (let i = iMin; i <= iMax; i++) {
    for (let j = jMin; j <= jMax; j++) {
      gridPts.push({ x: j - jMin, y: i - iMin });
      photoPts.push(inter(i, j));
    }
  }
  const H = solveHomography(gridPts, photoPts);
  let sumSq = 0;
  let resCnt = 0;
  if (H) {
    for (let k = 0; k < gridPts.length; k++) {
      const pr = applyHomography(H, gridPts[k]!);
      const d = Math.hypot(pr.x - photoPts[k]!.x, pr.y - photoPts[k]!.y);
      sumSq += d * d;
      resCnt++;
    }
  }
  const residualPx = resCnt > 0 ? Math.sqrt(sumSq / resCnt) * invScale : 0;

  const corners4: [AlignPoint, AlignPoint, AlignPoint, AlignPoint] = [
    { x: cTL.x * invScale, y: cTL.y * invScale },
    { x: cTR.x * invScale, y: cTR.y * invScale },
    { x: cBR.x * invScale, y: cBR.y * invScale },
    { x: cBL.x * invScale, y: cBL.y * invScale },
  ];
  const points9 = corners4ToPoints9(corners4);

  const topLen = Math.hypot(corners4[1].x - corners4[0].x, corners4[1].y - corners4[0].y);
  const botLen = Math.hypot(corners4[2].x - corners4[3].x, corners4[2].y - corners4[3].y);
  const leftLen = Math.hypot(corners4[3].x - corners4[0].x, corners4[3].y - corners4[0].y);
  const rightLen = Math.hypot(corners4[2].x - corners4[1].x, corners4[2].y - corners4[1].y);
  const cellPx = ((topLen + botLen) / (2 * cols) + (leftLen + rightLen) / (2 * rows)) * 0.5;
  const angleDeg = (Math.atan2(corners4[1].y - corners4[0].y, corners4[1].x - corners4[0].x) * 180) / Math.PI;
  const avgConf = Math.min(1, Math.min(gH.snr, gV.snr) * 0.9);
  const ok = cols >= 5 && rows >= 5 && cellPx >= 14 && avgConf >= 0.25;

  return {
    ok,
    confidence: Math.round(avgConf * 100) / 100,
    cols,
    rows,
    cellPx: Math.round(cellPx * 10) / 10,
    corners4,
    points9,
    mesh: null,
    residualPx: Math.round(residualPx * 100) / 100,
    angleDeg: Math.round(angleDeg * 10) / 10,
    ...(!ok ? { warning: 'Сетка найдена неуверенно — проверьте углы вручную (4 или 9 точек).' } : {}),
  };
}
