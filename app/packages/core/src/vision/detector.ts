import {
  CODEBOOK,
  GEOM_MM,
  PROTECTED_RING_COUNT,
  decodeCorner4x4,
  decodeRing16,
  decodeRing16Soft,
  decodeSizeRing16,
  hexToRgb,
  type CornerDef,
  type CornerKey,
  type HeroPadKey,
  type RingSize,
  type TokenDef,
} from './codebook.ts';
import {
  applyHomography,
  intersectLines,
  invertHomography,
  sampleGrayBilinear,
  solveHomography,
  warpRgbaHomography,
  type HomographyMatrix,
  type VisionPoint,
} from './homography.ts';

export interface FrameRgba {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface CalibratedPadColor {
  h: number;
  s: number;
  v: number;
  hueTol?: number;
  satMin?: number;
  valMin?: number;
}

export interface AnalyzeOptions {
  /** Заданная ширина поля в клетках (если не задана — оценивается автоматически по 4 уголкам). */
  cols?: number | null;
  /** Заданная высота поля в клетках (если не задана — оценивается автоматически по 4 уголкам). */
  rows?: number | null;
  /** Откалиброванные под лампу цвета подложек миниатюр. */
  calibratedPads?: Partial<Record<HeroPadKey, CalibratedPadColor>>;
  /** Пользовательские / расширенные жетоны, сгенерированные в конструкторе меток. */
  customTokens?: readonly TokenDef[];
  /** Гомография последнего чистого кадра: удерживает сетку, если угол на секунду перекрыла рука. */
  fallbackHomography?: {
    mmToSrc: HomographyMatrix;
    srcToMm: HomographyMatrix;
    fieldWidthMm: number;
    fieldHeightMm: number;
    cols: number;
    rows: number;
    corners?: DetectedCorner[];
  } | null;
  /** Включить выровненную сверху картинку в результат (для просмотра/сохранения фона в Ложе). */
  includeRectified?: boolean;
  /** Максимальная ширина выровненной картинки для показа пользователю (пикс). */
  rectifiedMaxWidth?: number;
  /** Строить ли перспективный поиск 5 цветных подложек. */
  detectPads?: boolean;
  /** Строить ли поиск кольцевых наклеек-«бубликов» на белых обводках 2×2 / 3×3 / 4×4. */
  detectSizeMarkers?: boolean;
  /**
   * Список классов (`icon`), которые разрешено искать среди 16-сегментных колец.
   * Не задано / `null` — проверять все классы; массив (включая пустой `[]`) — искать только перечисленные классы.
   */
  enabledClassIcons?: readonly string[] | null;
  /**
   * Список ID не-классовых жетонов (врагов и нейтралов), которые разрешено искать.
   * Не задано / `null` — искать всех врагов; массив (включая пустой `[]`) — искать только перечисленные ID.
   */
  enabledEnemyIds?: readonly number[] | null;
  /**
   * ID жетонов, которые уже привязаны в текущей сцене (мягкий приоритет при пограничных бликах).
   */
  boundTokenIds?: readonly number[] | null;
}

export interface DetectedCorner {
  key: CornerKey;
  label: string;
  id: number;
  rot: number;
  distance: number;
  /** 4 угла чёрного квадрата ArUco на исходном кадре (в порядке CW: [q0..q3]). */
  quadSrc: [VisionPoint, VisionPoint, VisionPoint, VisionPoint];
  /** Точка вершины зелёного уголка-прицела на исходном кадре (граница карты). */
  aimerSrc: VisionPoint;
  centerSrc: VisionPoint;
  /** Сторона чёрного квадрата 18 мм в пикселях исходного кадра. */
  markerSidePx: number;
  /** Предупреждение, если уголок, похоже, повёрнут прицелом внутрь поля. */
  rotatedWarning: boolean;
}

export interface DetectedSizeMarker {
  size: RingSize;
  label: string;
  distance: number;
  centerMm: VisionPoint;
  centerSrc: VisionPoint;
  outerRadiusMm: number;
  quadSrc: [VisionPoint, VisionPoint, VisionPoint, VisionPoint];
  tokenId: number | null;
}

export interface DetectedToken {
  id: number;
  token: TokenDef;
  /** Позиция центра на выровненном поле в миллиметрах (от (0,0) = ВЛ уголок). */
  centerMm: VisionPoint;
  /** Позиция центра на исходном кадре (пикс). */
  centerSrc: VisionPoint;
  /** Позиция центра в клетках (дробные координаты: (0.5, 0.5) = центр клетки (0,0)). */
  cellX: number;
  cellY: number;
  /** Целочисленная клетка (верхний левый угол footprint при size = detectedRingSize ?? 1). */
  gridCol: number;
  gridRow: number;
  /** Размер обводки, если обнаружена наклейка 2×2 / 3×3 / 4×4. */
  detectedRingSize: RingSize | null;
  /** Сколько мини-наклеек подтверждают размер обводки. */
  ringMarkerCount: number;
  /** Угол поворота жетона в градусах (по часовой стрелке от положения при печати). */
  angleDeg: number;
  /** Расстояние Хэмминга (0 — идеально, 1 — исправлена 1 ошибка от блика/тени). */
  hamming: number;
  confidence: number;
  contrast: number;
}

export interface DetectedHeroPad {
  key: HeroPadKey;
  label: string;
  short: string;
  hex: string;
  centerMm: VisionPoint;
  centerSrc: VisionPoint;
  cellX: number;
  cellY: number;
  gridCol: number;
  gridRow: number;
  areaMm2: number;
  /** Оценка, сколько углов подложки видно вокруг миниатюры (1..4). */
  cornerHits: number;
  confidence: number;
}

export interface FrameAnalysisResult {
  ok: boolean;
  elapsedMs: number;
  frameWidth: number;
  frameHeight: number;
  corners: DetectedCorner[];
  /** Сколько из 4 углов найдено. */
  cornersFound: number;
  /** Оценка физического размера поля между зелёными уголками, мм. */
  fieldWidthMm: number;
  fieldHeightMm: number;
  /** Оценка числа клеток (деление на 25 мм). */
  estimatedCols: number;
  estimatedRows: number;
  /** Фактически использованное число клеток для расчёта координат. */
  cols: number;
  rows: number;
  /** Гомографии между исходным кадром (px) и полем (mm). */
  mmToSrc: HomographyMatrix | null;
  srcToMm: HomographyMatrix | null;
  /** Обнаруженные жетоны с 16-сегментным кодовым кольцом. */
  tokens: DetectedToken[];
  /** Обнаруженные наклейки размеров белых обводок (2×2 / 3×3 / 4×4). */
  sizeMarkers: DetectedSizeMarker[];
  /** Обнаруженные цветные подложки миниатюр героев. */
  heroPads: DetectedHeroPad[];
  /** Выровненная картинка поля сверху (только если includeRectified: true). */
  rectified: FrameRgba | null;
  /** Использована ли сетка последнего чистого кадра (1+ углов временно перекрыты рукой). */
  usedFallbackHomography?: boolean;
  warnings: string[];
}

// --- Преобразования цветов и серого буфера ---------------------------------------------------------

function rgbaToGray(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const gray = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p]! * 77 + rgba[p + 1]! * 150 + rgba[p + 2]! * 29) >> 8;
  }
  return gray;
}

function downsampleGray(gray: Uint8Array, w: number, h: number, maxSide: number): { gray: Uint8Array; w: number; h: number; scale: number } {
  const longSide = Math.max(w, h);
  if (longSide <= maxSide) return { gray, w, h, scale: 1 };
  const scale = maxSide / longSide;
  const dw = Math.max(1, Math.round(w * scale));
  const dh = Math.max(1, Math.round(h * scale));
  const out = new Uint8Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(h - 1, Math.floor(y / scale));
    const syRow = sy * w;
    const dyRow = y * dw;
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(w - 1, Math.floor(x / scale));
      out[dyRow + x] = gray[syRow + sx]!;
    }
  }
  return { gray: out, w: dw, h: dh, scale };
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60;
    else if (max === gn) h = ((bn - rn) / d + 2) * 60;
    else h = ((rn - gn) / d + 4) * 60;
  }
  const s = max > 1e-6 ? d / max : 0;
  return [h, s, max];
}

function hueDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

// --- Интегральное изображение и адаптивный порог ---------------------------------------------------

function buildIntegral(gray: Uint8Array, w: number, h: number): Float64Array {
  const iw = w + 1;
  const out = new Float64Array(iw * (h + 1));
  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    const gRow = y * w;
    const iRow = (y + 1) * iw;
    const prevRow = y * iw;
    for (let x = 0; x < w; x++) {
      rowSum += gray[gRow + x]!;
      out[iRow + x + 1] = out[prevRow + x + 1]! + rowSum;
    }
  }
  return out;
}

function adaptiveThresholdDark(gray: Uint8Array, integral: Float64Array, w: number, h: number, radius: number, c: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  const iw = w + 1;
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const row0 = y0 * iw;
    const row1 = (y1 + 1) * iw;
    const gRow = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum = integral[row1 + x1 + 1]! - integral[row0 + x1 + 1]! - integral[row1 + x0]! + integral[row0 + x0]!;
      const mean = sum / area;
      mask[gRow + x] = gray[gRow + x]! < mean - c ? 1 : 0;
    }
  }
  return mask;
}

// --- Выделение чёрных квадратов (CC + выпуклая оболочка + 4 угла) ----------------------------------

function convexHull(pts: VisionPoint[]): VisionPoint[] {
  if (pts.length <= 3) return pts;
  const sorted = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: VisionPoint, a: VisionPoint, b: VisionPoint): number => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: VisionPoint[] = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: VisionPoint[] = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function polygonArea(pts: readonly VisionPoint[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) * 0.5;
}

/**
 * Упрощает выпуклую оболочку (в порядке обхода) до 4 вершин, выбирая 4 точки,
 * образующие четырёхугольник максимальной площади (быстро и очень точно для квадратов).
 */
function hullToQuad(hull: VisionPoint[]): [VisionPoint, VisionPoint, VisionPoint, VisionPoint] | null {
  const n = hull.length;
  if (n < 4) return null;
  if (n === 4) return ensureQuadCW([hull[0]!, hull[1]!, hull[2]!, hull[3]!]);

  // Предварительно упрощаем близкие точки до <= 24 вершин, чтобы перебор был мгновенным.
  let pts = hull;
  if (pts.length > 24) {
    const perim = pts.reduce((s, p, i) => {
      const q = pts[(i + 1) % pts.length]!;
      return s + Math.hypot(q.x - p.x, q.y - p.y);
    }, 0);
    const minDist = perim / 24;
    const thinned: VisionPoint[] = [pts[0]!];
    for (let i = 1; i < pts.length; i++) {
      const prev = thinned[thinned.length - 1]!;
      const cur = pts[i]!;
      if (Math.hypot(cur.x - prev.x, cur.y - prev.y) >= minDist) thinned.push(cur);
    }
    if (thinned.length >= 4) pts = thinned;
  }

  const m = pts.length;
  if (m < 4) return null;
  if (m === 4) return ensureQuadCW([pts[0]!, pts[1]!, pts[2]!, pts[3]!]);

  const idx: [number, number, number, number] = [
    0,
    Math.floor(m / 4),
    Math.floor(m / 2),
    Math.floor((m * 3) / 4),
  ];

  const areaOf = (a: number, b: number, c: number, d: number): number => {
    const order = [a, b, c, d].sort((x, y) => x - y);
    const p0 = pts[order[0]!]!;
    const p1 = pts[order[1]!]!;
    const p2 = pts[order[2]!]!;
    const p3 = pts[order[3]!]!;
    return Math.abs(
      (p0.x * p1.y - p1.x * p0.y) +
      (p1.x * p2.y - p2.x * p1.y) +
      (p2.x * p3.y - p3.x * p2.y) +
      (p3.x * p0.y - p0.x * p3.y),
    );
  };

  let bestArea = areaOf(idx[0], idx[1], idx[2], idx[3]);
  // Итеративный локальный подъём по одной вершине — сходится к глобальному оптимуму для выпуклого квада за 2–3 прохода.
  for (let iter = 0; iter < 5; iter++) {
    let improved = false;
    for (let k = 0; k < 4; k++) {
      let bestK = idx[k]!;
      for (let cand = 0; cand < m; cand++) {
        if (cand === idx[0] || cand === idx[1] || cand === idx[2] || cand === idx[3]) continue;
        const copy: [number, number, number, number] = [idx[0], idx[1], idx[2], idx[3]];
        copy[k] = cand;
        const a = areaOf(copy[0], copy[1], copy[2], copy[3]);
        if (a > bestArea) {
          bestArea = a;
          bestK = cand;
          improved = true;
        }
      }
      idx[k] = bestK;
    }
    if (!improved) break;
  }

  return ensureQuadCW([pts[idx[0]]!, pts[idx[1]]!, pts[idx[2]]!, pts[idx[3]]!]);
}

function ensureQuadCW(q: [VisionPoint, VisionPoint, VisionPoint, VisionPoint]): [VisionPoint, VisionPoint, VisionPoint, VisionPoint] {
  // В координатах изображения (Y вниз) положительная ориентированная площадь = по часовой стрелке.
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const sorted = q.slice().sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  return [sorted[0]!, sorted[1]!, sorted[2]!, sorted[3]!];
}

function findBlackQuadCandidates(
  mask: Uint8Array,
  w: number,
  h: number,
  minSidePx: number,
  maxSidePx: number,
): [VisionPoint, VisionPoint, VisionPoint, VisionPoint][] {
  const visited = new Uint8Array(w * h);
  const quads: [VisionPoint, VisionPoint, VisionPoint, VisionPoint][] = [];
  const queueX = new Int32Array(Math.min(w * h, 200_000));
  const queueY = new Int32Array(Math.min(w * h, 200_000));
  const minArea = minSidePx * minSidePx * 0.45;
  const maxArea = maxSidePx * maxSidePx * 1.45;
  const maxBbox = maxSidePx * 1.65;
  const minBbox = minSidePx * 0.6;

  for (let sy = 1; sy < h - 1; sy++) {
    const sRow = sy * w;
    for (let sx = 1; sx < w - 1; sx++) {
      const sIdx = sRow + sx;
      if (mask[sIdx] !== 1 || visited[sIdx]) continue;
      visited[sIdx] = 1;
      let qHead = 0;
      let qTail = 0;
      queueX[qTail] = sx;
      queueY[qTail] = sy;
      qTail++;

      let minX = sx;
      let maxX = sx;
      let minY = sy;
      let maxY = sy;
      let count = 0;
      let overflow = false;
      const border: VisionPoint[] = [];

      while (qHead < qTail) {
        const x = queueX[qHead]!;
        const y = queueY[qHead]!;
        qHead++;
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;

        let isBorder = false;
        const nIdx = [
          [x - 1, y],
          [x + 1, y],
          [x, y - 1],
          [x, y + 1],
        ];
        for (let k = 0; k < 4; k++) {
          const nx = nIdx[k]![0]!;
          const ny = nIdx[k]![1]!;
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) {
            isBorder = true;
            continue;
          }
          const ni = ny * w + nx;
          if (mask[ni] === 0) {
            isBorder = true;
          } else if (!visited[ni]) {
            visited[ni] = 1;
            if (qTail < queueX.length) {
              queueX[qTail] = nx;
              queueY[qTail] = ny;
              qTail++;
            } else {
              overflow = true;
            }
          }
        }
        if (isBorder && (border.length < 4000)) {
          border.push({ x, y });
        }
      }

      if (overflow) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minBbox || bh < minBbox || bw > maxBbox || bh > maxBbox) continue;
      const bboxArea = bw * bh;
      if (bboxArea < minArea * 0.6 || bboxArea > maxArea * 1.9) continue;
      // Внешняя чёрная рамка квадрата занимает заметную долю площади bbox даже с белой серединой.
      if (count < minArea * 0.25 || count > maxArea * 1.1) continue;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      if (aspect > 2.4) continue;
      if (border.length < 16) continue;

      const hull = convexHull(border);
      const quad = hullToQuad(hull);
      if (!quad) continue;
      const qArea = polygonArea(quad);
      if (qArea < minArea || qArea > maxArea) continue;
      const hullArea = polygonArea(hull);
      if (hullArea <= 0 || qArea / hullArea < 0.78) continue;

      // Проверяем разумность длин сторон (защита от вытянутых прямоугольников / стен карты).
      const sides = [0, 1, 2, 3].map((i) => {
        const a = quad[i]!;
        const b = quad[(i + 1) % 4]!;
        return Math.hypot(b.x - a.x, b.y - a.y);
      });
      const minS = Math.min(...sides);
      const maxS = Math.max(...sides);
      if (minS < minSidePx * 0.6 || maxS > maxSidePx * 1.45) continue;
      if (maxS / Math.max(1, minS) > 2.1) continue;

      quads.push(quad);
    }
  }
  return quads;
}

/** Субпиксельно уточняет 4 стороны найденного чёрного квадрата по максимуму градиента (тёмное → светлое наружу). */
function refineQuadEdges(
  gray: Uint8Array,
  w: number,
  h: number,
  quad: [VisionPoint, VisionPoint, VisionPoint, VisionPoint],
): [VisionPoint, VisionPoint, VisionPoint, VisionPoint] {
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  const lines: { a: VisionPoint; b: VisionPoint }[] = [];

  for (let side = 0; side < 4; side++) {
    const p1 = quad[side]!;
    const p2 = quad[(side + 1) % 4]!;
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    const len = Math.hypot(dx, dy);
    if (len < 6) return quad;
    // Наружная нормаль
    let nx = dy / len;
    let ny = -dx / len;
    const midX = (p1.x + p2.x) * 0.5;
    const midY = (p1.y + p2.y) * 0.5;
    if (nx * (midX - cx) + ny * (midY - cy) < 0) {
      nx = -nx;
      ny = -ny;
    }

    const searchR = Math.max(2.5, Math.min(6, len * 0.08));
    const samples: VisionPoint[] = [];
    const ts = [0.18, 0.28, 0.38, 0.5, 0.62, 0.72, 0.82];
    for (const t of ts) {
      const bx = p1.x + dx * t;
      const by = p1.y + dy * t;
      let bestOffset = 0;
      let bestGrad = 4; // минимум градиента
      const step = 0.5;
      for (let off = -searchR; off <= searchR; off += step) {
        const inner = sampleGrayBilinear(gray, w, h, bx + nx * (off - 0.8), by + ny * (off - 0.8));
        const outer = sampleGrayBilinear(gray, w, h, bx + nx * (off + 0.8), by + ny * (off + 0.8));
        const grad = outer - inner;
        if (grad > bestGrad) {
          bestGrad = grad;
          bestOffset = off;
        }
      }
      if (bestGrad > 6) {
        samples.push({ x: bx + nx * bestOffset, y: by + ny * bestOffset });
      }
    }

    if (samples.length >= 2) {
      // МНК-прямая через найденные субпиксельные точки (проекция на ось t along edge)
      let mt = 0;
      let mn = 0;
      const tx = dx / len;
      const ty = dy / len;
      const coords = samples.map((s) => {
        const ct = (s.x - midX) * tx + (s.y - midY) * ty;
        const cn = (s.x - midX) * nx + (s.y - midY) * ny;
        mt += ct;
        mn += cn;
        return { t: ct, n: cn };
      });
      mt /= coords.length;
      mn /= coords.length;
      let num = 0;
      let den = 0;
      for (const c of coords) {
        num += (c.t - mt) * (c.n - mn);
        den += (c.t - mt) * (c.t - mt);
      }
      const slope = den > 1e-4 ? num / den : 0;
      const tA = -len * 0.5;
      const tB = len * 0.5;
      const nA = mn + slope * (tA - mt);
      const nB = mn + slope * (tB - mt);
      lines.push({
        a: { x: midX + tx * tA + nx * nA, y: midY + ty * tA + ny * nA },
        b: { x: midX + tx * tB + nx * nB, y: midY + ty * tB + ny * nB },
      });
    } else {
      lines.push({ a: p1, b: p2 });
    }
  }

  const out: VisionPoint[] = [];
  for (let i = 0; i < 4; i++) {
    const prev = lines[(i + 3) % 4]!;
    const cur = lines[i]!;
    const inter = intersectLines(prev.a, prev.b, cur.a, cur.b);
    if (!inter || Math.hypot(inter.x - quad[i]!.x, inter.y - quad[i]!.y) > 12) return quad;
    out.push(inter);
  }
  return ensureQuadCW([out[0]!, out[1]!, out[2]!, out[3]!]);
}

function otsuThreshold(values: readonly number[]): number {
  if (values.length === 0) return 128;
  let min = values[0]!;
  let max = values[0]!;
  for (const v of values) {
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < 6) return (min + max) * 0.5;
  // Для малых массивов (9..16) точный перебор по всем уникальным серединам быстрее и точнее гистограммы.
  const sorted = values.slice().sort((a, b) => a - b);
  let bestT = (min + max) * 0.5;
  let bestVar = -1;
  const n = sorted.length;
  for (let i = 0; i < n - 1; i++) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (b - a < 1e-3) continue;
    const t = (a + b) * 0.5;
    let w0 = 0;
    let s0 = 0;
    let s1 = 0;
    for (const v of sorted) {
      if (v <= t) {
        w0++;
        s0 += v;
      } else {
        s1 += v;
      }
    }
    const w1 = n - w0;
    if (w0 === 0 || w1 === 0) continue;
    const m0 = s0 / w0;
    const m1 = s1 / w1;
    const between = (w0 / n) * (w1 / n) * (m0 - m1) * (m0 - m1);
    if (between > bestVar) {
      bestVar = between;
      bestT = t;
    }
  }
  return bestT;
}

/**
 * Сэмплирует квадратный маркер gridSize×gridSize (1 ячейка чёрная рамка + внутренние биты).
 * Возвращает null, если рамка не чёрная или контраст недостаточный.
 */
function sampleSquareMarker(
  gray: Uint8Array,
  w: number,
  h: number,
  quad: [VisionPoint, VisionPoint, VisionPoint, VisionPoint],
  gridSize: number,
): { bits: number; H_uvToSrc: HomographyMatrix; contrast: number } | null {
  const dst: VisionPoint[] = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const H_uvToSrc = solveHomography(dst, quad);
  if (!H_uvToSrc) return null;

  const borderVals: number[] = [];
  const innerVals: number[] = [];
  const sub = [-0.2, 0, 0.2];

  for (let r = 0; r < gridSize; r++) {
    for (let c = 0; c < gridSize; c++) {
      let sum = 0;
      let cnt = 0;
      for (const dy of sub) {
        for (const dx of sub) {
          const u = (c + 0.5 + dx) / gridSize;
          const v = (r + 0.5 + dy) / gridSize;
          const sp = applyHomography(H_uvToSrc, { x: u, y: v });
          sum += sampleGrayBilinear(gray, w, h, sp.x, sp.y);
          cnt++;
        }
      }
      const mean = sum / cnt;
      const isBorder = r === 0 || r === gridSize - 1 || c === 0 || c === gridSize - 1;
      if (isBorder) borderVals.push(mean);
      else innerVals.push(mean);
    }
  }

  // Также проверяем белую тихую зону чуть снаружи от чёрной рамки (если она есть)
  const sortedBorder = borderVals.slice().sort((a, b) => a - b);
  const borderMed = sortedBorder[Math.floor(sortedBorder.length / 2)]!;
  const sortedInner = innerVals.slice().sort((a, b) => a - b);
  const innerMax = sortedInner[sortedInner.length - 1]!;
  const innerMin = sortedInner[0]!;
  const contrast = Math.max(innerMax, borderMed) - Math.min(innerMin, borderMed);
  if (contrast < 22) return null;

  const thr = otsuThreshold([...borderVals, ...innerVals]);
  // Почти вся рамка должна быть тёмной (допускаем до 3 засвеченных ячеек при жёстком блике).
  const darkBorderCount = borderVals.filter((v) => v < thr + 8).length;
  if (darkBorderCount < borderVals.length - 3) return null;
  if (borderMed > thr + 2) return null;

  let bits = 0;
  for (let i = 0; i < innerVals.length; i++) {
    if (innerVals[i]! > thr) bits |= 1 << i;
  }
  return { bits, H_uvToSrc, contrast };
}

function canonicalLocalToUv(lx: number, ly: number, rot: number): VisionPoint {
  switch (((rot % 4) + 4) % 4) {
    case 0: return { x: lx, y: ly };
    case 1: return { x: 1 - ly, y: lx };
    case 2: return { x: 1 - lx, y: 1 - ly };
    default: return { x: ly, y: 1 - lx };
  }
}

// --- Этап А: поиск 4 угловых ArUco 4×4 ------------------------------------------------------------

function applyCornerOrientationWarnings(corners: (DetectedCorner & { score: number })[]): DetectedCorner[] {
  if (corners.length >= 3) {
    const mapCx = corners.reduce((s, c) => s + c.centerSrc.x, 0) / corners.length;
    const mapCy = corners.reduce((s, c) => s + c.centerSrc.y, 0) / corners.length;
    for (const c of corners) {
      const distCenter = Math.hypot(c.centerSrc.x - mapCx, c.centerSrc.y - mapCy);
      const distAimer = Math.hypot(c.aimerSrc.x - mapCx, c.aimerSrc.y - mapCy);
      if (distAimer < distCenter) {
        c.rotatedWarning = true;
        let far = c.quadSrc[0];
        let farD = -1;
        for (const v of c.quadSrc) {
          const d = Math.hypot(v.x - mapCx, v.y - mapCy);
          if (d > farD) {
            farD = d;
            far = v;
          }
        }
        const vx = far.x - c.centerSrc.x;
        const vy = far.y - c.centerSrc.y;
        c.aimerSrc = { x: far.x + vx * 0.5, y: far.y + vy * 0.5 };
      }
    }
  }
  return corners.map(({ score: _score, ...rest }) => rest);
}

function buildDetectedCornerFromQuad(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  qFull: [VisionPoint, VisionPoint, VisionPoint, VisionPoint],
): (DetectedCorner & { score: number }) | null {
  const refined = refineQuadEdges(fullGray, fullW, fullH, qFull);
  const sampled = sampleSquareMarker(fullGray, fullW, fullH, refined, GEOM_MM.corner.gridSize);
  if (!sampled) return null;
  const decoded = decodeCorner4x4(sampled.bits, 2);
  if (!decoded) return null;

  const score = (4 - decoded.distance) * 1000 + sampled.contrast;
  const cx = (refined[0].x + refined[1].x + refined[2].x + refined[3].x) / 4;
  const cy = (refined[0].y + refined[1].y + refined[2].y + refined[3].y) / 4;
  const sides = [0, 1, 2, 3].map((i) => Math.hypot(refined[(i + 1) % 4]!.x - refined[i]!.x, refined[(i + 1) % 4]!.y - refined[i]!.y));
  const markerSidePx = (sides[0]! + sides[1]! + sides[2]! + sides[3]!) / 4;
  const aimUv = canonicalLocalToUv(decoded.corner.aimerLocal[0], decoded.corner.aimerLocal[1], decoded.rot);
  const aimerSrc = applyHomography(sampled.H_uvToSrc, aimUv);

  return {
    key: decoded.corner.key,
    label: decoded.corner.label,
    id: decoded.corner.id,
    rot: decoded.rot,
    distance: decoded.distance,
    quadSrc: refined,
    aimerSrc,
    centerSrc: { x: cx, y: cy },
    markerSidePx,
    rotatedWarning: false,
    score,
  };
}

function detectCorners(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  prevCorners?: readonly DetectedCorner[],
): DetectedCorner[] {
  // Быстрый ROI-поиск 4 углов вокруг позиций прошлого чистого кадра (штатив стоит неподвижно).
  if (prevCorners && prevCorners.length === 4) {
    const roiByKey = new Map<CornerKey, DetectedCorner & { score: number }>();
    for (const prev of prevCorners) {
      const side = Math.max(12, prev.markerSidePx);
      const half = Math.max(44, Math.round(side * 1.55));
      const x0 = Math.max(0, Math.floor(prev.centerSrc.x - half));
      const y0 = Math.max(0, Math.floor(prev.centerSrc.y - half));
      const x1 = Math.min(fullW - 1, Math.ceil(prev.centerSrc.x + half));
      const y1 = Math.min(fullH - 1, Math.ceil(prev.centerSrc.y + half));
      const pw = x1 - x0 + 1;
      const ph = y1 - y0 + 1;
      if (pw < 20 || ph < 20) break;

      const patchGray = new Uint8Array(pw * ph);
      for (let y = 0; y < ph; y++) {
        const srcOff = (y0 + y) * fullW + x0;
        patchGray.set(fullGray.subarray(srcOff, srcOff + pw), y * pw);
      }
      const integral = buildIntegral(patchGray, pw, ph);
      const radius = Math.max(10, Math.round(side * 0.65));
      let foundThis = false;
      for (const cVal of [10, 5]) {
        const mask = adaptiveThresholdDark(patchGray, integral, pw, ph, radius, cVal);
        const quads = findBlackQuadCandidates(mask, pw, ph, side * 0.55, side * 1.55);
        for (const qp of quads) {
          const qFull: [VisionPoint, VisionPoint, VisionPoint, VisionPoint] = [
            { x: qp[0].x + x0, y: qp[0].y + y0 },
            { x: qp[1].x + x0, y: qp[1].y + y0 },
            { x: qp[2].x + x0, y: qp[2].y + y0 },
            { x: qp[3].x + x0, y: qp[3].y + y0 },
          ];
          const cand = buildDetectedCornerFromQuad(fullGray, fullW, fullH, qFull);
          if (!cand) continue;
          const existing = roiByKey.get(cand.key);
          if (!existing || cand.score > existing.score) {
            roiByKey.set(cand.key, cand);
          }
          if (cand.key === prev.key) foundThis = true;
        }
        if (foundThis) break;
      }
      if (!foundThis) break;
    }
    if (roiByKey.size === 4) {
      return applyCornerOrientationWarnings([...roiByKey.values()]);
    }
  }

  const ds = downsampleGray(fullGray, fullW, fullH, 1400);
  const integral = buildIntegral(ds.gray, ds.w, ds.h);
  const invScale = 1 / ds.scale;
  const radius = Math.max(12, Math.round(Math.min(ds.w, ds.h) * 0.025));
  const minSide = Math.max(12, Math.round(Math.min(ds.w, ds.h) * 0.015));
  const maxSide = Math.round(Math.min(ds.w, ds.h) * 0.25);

  const byKey = new Map<CornerKey, DetectedCorner & { score: number }>();

  for (const cVal of [10, 5, 16]) {
    if (byKey.size === 4) break;
    const mask = adaptiveThresholdDark(ds.gray, integral, ds.w, ds.h, radius, cVal);
    const quads = findBlackQuadCandidates(mask, ds.w, ds.h, minSide, maxSide);
    for (const qDs of quads) {
      const qFull: [VisionPoint, VisionPoint, VisionPoint, VisionPoint] = [
        { x: qDs[0].x * invScale, y: qDs[0].y * invScale },
        { x: qDs[1].x * invScale, y: qDs[1].y * invScale },
        { x: qDs[2].x * invScale, y: qDs[2].y * invScale },
        { x: qDs[3].x * invScale, y: qDs[3].y * invScale },
      ];
      const cand = buildDetectedCornerFromQuad(fullGray, fullW, fullH, qFull);
      if (!cand) continue;
      const prev = byKey.get(cand.key);
      if (prev && prev.score >= cand.score) continue;
      byKey.set(cand.key, cand);
    }
  }

  return applyCornerOrientationWarnings([...byKey.values()]);
}

// --- Этап В: поиск 16-сегментных кодовых колец -----------------------------------------------------

function median(values: number[]): number {
  const s = values.slice().sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m]! : (s[m - 1]! + s[m]!) * 0.5;
}

function isRingLikeAt(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  cxMm: number,
  cyMm: number,
): { like: boolean; hasOuterRim: boolean } {
  const sampleMm = (xMm: number, yMm: number): number => {
    const p = applyHomography(mmToSrc, { x: xMm, y: yMm });
    if (p.x < 1 || p.y < 1 || p.x >= fullW - 2 || p.y >= fullH - 2) return -1;
    return sampleGrayBilinear(fullGray, fullW, fullH, p.x, p.y);
  };
  const bVals: number[] = [];
  const wiVals: number[] = [];
  const woVals: number[] = [];
  for (let i = 0; i < 8; i++) {
    const ang = (i * Math.PI * 2) / 8;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const bv = sampleMm(cxMm + ca * 10.75, cyMm + sa * 10.75);
    const wiv = sampleMm(cxMm + ca * 6.85, cyMm + sa * 6.85);
    const wov = sampleMm(cxMm + ca * 11.55, cyMm + sa * 11.55);
    if (bv < 0 || wiv < 0 || wov < 0) return { like: false, hasOuterRim: false };
    bVals.push(bv);
    wiVals.push(wiv);
    woVals.push(wov);
  }
  const bMed = median(bVals);
  const wiMed = median(wiVals);
  const woMed = median(woVals);
  const hasOuterRim = woMed - bMed >= 14;
  if (hasOuterRim) {
    return { like: bMed <= 165 && wiMed - bMed >= 16, hasOuterRim: true };
  }
  const midThr = (bMed + wiMed) * 0.5 + 12;
  const darkCount = bVals.filter((v) => v < midThr).length;
  return { like: bMed <= 135 && wiMed - bMed >= 28 && darkCount >= 6, hasOuterRim: false };
}

function clampVal(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function circularSmooth(src: Float32Array): Float32Array {
  const n = src.length;
  const out = new Float32Array(n);
  // Треугольные веса для окна ±3 (сумма = 16)
  for (let i = 0; i < n; i++) {
    let s = src[i]! * 4;
    s += (src[(i - 1 + n) % n]! + src[(i + 1) % n]!) * 3;
    s += (src[(i - 2 + n) % n]! + src[(i + 2) % n]!) * 2;
    s += (src[(i - 3 + n) % n]! + src[(i + 3) % n]!) * 1;
    out[i] = s / 16;
  }
  return out;
}

function sampleCenterHue(
  fullRgba: Uint8ClampedArray | null,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  cxMm: number,
  cyMm: number,
): { h: number; s: number } | null {
  if (!fullRgba) return null;
  let sinSum = 0;
  let cosSum = 0;
  let satSum = 0;
  let count = 0;
  const rings = [1.8, 3.3, 4.7];
  for (const r of rings) {
    const steps = r < 2.5 ? 6 : 10;
    for (let i = 0; i < steps; i++) {
      const a = (i * Math.PI * 2) / steps;
      const p = applyHomography(mmToSrc, { x: cxMm + Math.cos(a) * r, y: cyMm + Math.sin(a) * r });
      const ix = Math.round(p.x);
      const iy = Math.round(p.y);
      if (ix < 0 || iy < 0 || ix >= fullW || iy >= fullH) continue;
      const idx = (iy * fullW + ix) * 4;
      const [h, s, v] = rgbToHsv(fullRgba[idx]!, fullRgba[idx + 1]!, fullRgba[idx + 2]!);
      if (s < 0.18 || v < 0.18) continue;
      const rad = (h * Math.PI) / 180;
      sinSum += Math.sin(rad) * s;
      cosSum += Math.cos(rad) * s;
      satSum += s;
      count++;
    }
  }
  if (count < 4) return null;
  let meanH = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (meanH < 0) meanH += 360;
  return { h: meanH, s: satSum / count };
}

interface RingDecodeHit {
  token: TokenDef;
  shift: number;
  distance: number;
  contrast: number;
  phase: number;
  rimScore: number;
  fitScore: number;
  softScore: number;
  margin: number;
}

function ringCandidateScore(d: RingDecodeHit): number {
  return d.softScore + d.margin * 1.4 - d.distance * 0.35 - (d.token.id >= PROTECTED_RING_COUNT ? 0.12 : 0);
}

function tryDecodeRingAt(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  cxMm: number,
  cyMm: number,
  extraTokens?: readonly TokenDef[],
  enabledClassIcons?: readonly string[] | null,
  radiusScale = 1.0,
  enabledEnemyIds?: readonly number[] | null,
  softOpts?: { boundTokenIds?: ReadonlySet<number> | null; centerColorHue?: { h: number; s: number } | null },
): RingDecodeHit | null {
  const sampleMm = (xMm: number, yMm: number): number => {
    const p = applyHomography(mmToSrc, { x: xMm, y: yMm });
    if (p.x < 1 || p.y < 1 || p.x >= fullW - 2 || p.y >= fullH - 2) return -1;
    return sampleGrayBilinear(fullGray, fullW, fullH, p.x, p.y);
  };

  // Внешнее чёрное кольцо [10.3..11.2], внутренний белый круг/ободок [4.5..7.0] и внешний белый ободок [11.2..12.0]
  // с учётом опционального масштаба радиуса (для дюймовых ковриков 25.4 мм и ±1 клетки в автооценке).
  const blackR = 10.75 * radiusScale;
  const whiteInnerR = 6.95 * radiusScale;
  const coreInnerR = 4.5 * radiusScale;
  const whiteOuterR = 11.55 * radiusScale;
  const checkAngles = 16;
  const bVals: number[] = [];
  const wiVals: number[] = [];
  const coreVals: number[] = [];
  const woVals: number[] = [];
  for (let i = 0; i < checkAngles; i++) {
    const ang = (i * Math.PI * 2) / checkAngles;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const bv = sampleMm(cxMm + ca * blackR, cyMm + sa * blackR);
    const wiv = sampleMm(cxMm + ca * whiteInnerR, cyMm + sa * whiteInnerR);
    const cv = sampleMm(cxMm + ca * coreInnerR, cyMm + sa * coreInnerR);
    const wov = sampleMm(cxMm + ca * whiteOuterR, cyMm + sa * whiteOuterR);
    if (bv < 0 || wiv < 0 || cv < 0 || wov < 0) return null;
    bVals.push(bv);
    wiVals.push(wiv);
    coreVals.push(cv);
    woVals.push(wov);
  }
  const bMed = median(bVals);
  // Яркие блики лампы: чёрное кольцо не бывает светлее 165.
  if (bMed > 165) return null;
  const wiMed = median(wiVals);
  const coreMed = median(coreVals);
  const woMed = median(woVals);
  const inRef = Math.max(wiMed, (wiMed + coreMed) * 0.5);
  const innerDiff = inRef - bMed;
  const outerDiff = woMed - bMed;
  const hasOuterRim = outerDiff >= 14;

  let rimScore: number;
  if (hasOuterRim) {
    rimScore = (wiMed - bMed) * 0.55 + outerDiff * 0.45;
    if (rimScore < 24 || wiMed - bMed < 18) return null;
    // Замкнутость всех трёх колец: отсекает нарисованные маркером столы, бочки, горшки и блики.
    const ringThr = (bMed + Math.min(wiMed, woMed)) * 0.5;
    const darkCount = bVals.filter((v) => v < ringThr + 10).length;
    if (darkCount < checkAngles - 2) return null;
    const whiteInCount = wiVals.filter((v) => v > ringThr - 10).length;
    if (whiteInCount < checkAngles - 3) return null;
    const whiteOutCount = woVals.filter((v) => v > ringThr - 8).length;
    if (whiteOutCount < checkAngles - 3) return null;
  } else {
    // Внешний белый ободок 0.8 мм неразличим (съёмка с высоты, тёмный фон или близкий обрез):
    // требуем усиленное подтверждение замкнутого чёрного кольца и светлого внутреннего круга,
    // а также отсекаем яркие блики лампы.
    if (bMed > 135) return null;
    const bSorted = bVals.slice().sort((a, b) => a - b);
    if (bSorted[14]! > 185) return null;
    rimScore = innerDiff * 0.8 + Math.max(0, outerDiff) * 0.2;
    if (innerDiff < 40 || wiMed - bMed < 32) return null;
    const ringThr = (bMed + inRef) * 0.5;
    const darkCount = bVals.filter((v) => v < ringThr + 10).length;
    if (darkCount < checkAngles - 2) return null;
    const whiteInCount = wiVals.filter((v, idx) => Math.max(v, coreVals[idx]!) > ringThr - 8).length;
    if (whiteInCount < checkAngles - 2) return null;
  }

  // Детальная выборка 64 углов (по 4 отсчёта на каждый из 16 сегментов):
  // - кодовая полоса [8.05, 8.85, 9.65] мм (медиана отсекает пыль и краевое размытие);
  // - локальные эталоны внутреннего белого (6.95 мм) и внешнего чёрного (10.75 мм) колец.
  const N_SUB = 64;
  const radii = [8.05 * radiusScale, 8.85 * radiusScale, 9.65 * radiusScale];
  const profile = new Float32Array(N_SUB);
  const wiRaw = new Float32Array(N_SUB);
  const bRaw = new Float32Array(N_SUB);
  for (let i = 0; i < N_SUB; i++) {
    const ang = ((i + 0.5) * Math.PI * 2) / N_SUB;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const r0 = sampleMm(cxMm + ca * radii[0]!, cyMm + sa * radii[0]!);
    const r1 = sampleMm(cxMm + ca * radii[1]!, cyMm + sa * radii[1]!);
    const r2 = sampleMm(cxMm + ca * radii[2]!, cyMm + sa * radii[2]!);
    const wi = sampleMm(cxMm + ca * whiteInnerR, cyMm + sa * whiteInnerR);
    const b = sampleMm(cxMm + ca * blackR, cyMm + sa * blackR);
    if (r0 < 0 || r1 < 0 || r2 < 0 || wi < 0 || b < 0) return null;
    profile[i] = r0 > r1 ? (r1 > r2 ? r1 : r0 > r2 ? r2 : r0) : (r0 > r2 ? r0 : r1 > r2 ? r2 : r1);
    wiRaw[i] = wi;
    bRaw[i] = b;
  }

  const wiLoc = circularSmooth(wiRaw);
  const bLoc = circularSmooth(bRaw);
  const normProf = new Float32Array(N_SUB);
  let lowLocalPairs = 0;
  for (let i = 0; i < N_SUB; i++) {
    const diff = wiLoc[i]! - bLoc[i]!;
    if (diff < 22) lowLocalPairs++;
    const mid = (wiLoc[i]! + bLoc[i]!) * 0.5;
    const half = Math.max(16, diff * 0.5);
    normProf[i] = clampVal((mid - profile[i]!) / half, -1.5, 1.5);
  }
  const localHealthy = lowLocalPairs <= 14;

  // Проверка 8 под-фаз (шаг 2.8125°, линейная интерполяция по 64-точечному профилю).
  const sampleSub = (arr: Float32Array, idx: number): number => {
    const wrapped = ((idx % N_SUB) + N_SUB) % N_SUB;
    const i0 = Math.floor(wrapped);
    const f = wrapped - i0;
    const i1 = (i0 + 1) % N_SUB;
    return arr[i0]! * (1 - f) + arr[i1]! * f;
  };

  let best: RingDecodeHit | null = null;
  const decodeOpts = softOpts;

  const evalPhase = (arr: Float32Array, rawSegContrast: number, phaseHalf: number, isGlobalFallback: boolean): void => {
    const segNorm: number[] = [];
    for (let s = 0; s < 16; s++) {
      const base = s * 4 + phaseHalf * 0.5;
      const v0 = sampleSub(arr, base);
      const v1 = sampleSub(arr, base + 1);
      const v2 = sampleSub(arr, base + 2);
      const v3 = sampleSub(arr, base + 3);
      segNorm.push((v1 + v2) * 0.4 + (v0 + v3) * 0.1);
    }
    const decoded = decodeRing16Soft(segNorm, extraTokens, enabledClassIcons, enabledEnemyIds, decodeOpts);
    if (!decoded) return;
    if (isGlobalFallback && decoded.margin < 0.14) return;
    if (!hasOuterRim) {
      // Без внешнего белого ободка принимаем только чистые точные совпадения с хорошим контрастом.
      if (decoded.distance !== 0 || rawSegContrast < 48 || decoded.softScore < 0.55 || decoded.margin < 0.14) return;
      if (decoded.token.id >= PROTECTED_RING_COUNT && (innerDiff < 48 || rawSegContrast < 60 || decoded.softScore < 0.65)) return;
    } else if (decoded.distance >= 1 && (rawSegContrast < 34 || rimScore < 28)) {
      return;
    }

    const hit: RingDecodeHit = {
      token: decoded.token,
      shift: decoded.shift,
      distance: decoded.distance,
      contrast: rawSegContrast,
      phase: phaseHalf * 0.5,
      rimScore,
      fitScore: decoded.softScore,
      softScore: decoded.softScore,
      margin: decoded.margin,
    };
    if (!best || ringCandidateScore(hit) > ringCandidateScore(best)) {
      best = hit;
    }
  };

  for (let phaseHalf = 0; phaseHalf < 8; phaseHalf++) {
    const segRaw: number[] = [];
    for (let s = 0; s < 16; s++) {
      const base = s * 4 + phaseHalf * 0.5;
      const v0 = sampleSub(profile, base);
      const v1 = sampleSub(profile, base + 1);
      const v2 = sampleSub(profile, base + 2);
      const v3 = sampleSub(profile, base + 3);
      segRaw.push((v1 + v2) * 0.4 + (v0 + v3) * 0.1);
    }
    const sorted = segRaw.slice().sort((a, b) => a - b);
    const contrast = sorted[14]! - sorted[1]!;
    if (contrast < 28) continue;

    if (localHealthy) {
      evalPhase(normProf, contrast, phaseHalf, false);
    }
    // Если локальный эталон просел или совпадение слабое — страховка глобальной нормировкой.
    const curBest = best as RingDecodeHit | null;
    if (!localHealthy || !curBest || curBest.softScore < 0.6) {
      const thrMid = (sorted[1]! + sorted[14]!) * 0.5;
      const thrOtsu = otsuThreshold(segRaw);
      const thrRef = hasOuterRim ? (wiMed + bMed) * 0.5 : (inRef + bMed) * 0.5;
      const half = Math.max(16, contrast * 0.5);
      for (const thr of [thrOtsu, thrMid, thrRef]) {
        const gArr = new Float32Array(N_SUB);
        for (let i = 0; i < N_SUB; i++) {
          gArr[i] = clampVal((thr - profile[i]!) / half, -1.5, 1.5);
        }
        evalPhase(gArr, contrast, phaseHalf, true);
      }
    }
  }
  return best;
}

function refineRingCenter(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  initX: number,
  initY: number,
  useOuterRim: boolean,
): VisionPoint {
  const sampleMm = (xMm: number, yMm: number): number => {
    const p = applyHomography(mmToSrc, { x: xMm, y: yMm });
    if (p.x < 1 || p.y < 1 || p.x >= fullW - 2 || p.y >= fullH - 2) return -1;
    return sampleGrayBilinear(fullGray, fullW, fullH, p.x, p.y);
  };
  const scoreAt = (cx: number, cy: number): number => {
    const n = 16;
    const diffs: number[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i * Math.PI * 2) / n;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const b = sampleMm(cx + ca * 10.75, cy + sa * 10.75);
      if (useOuterRim) {
        const wi = sampleMm(cx + ca * 6.95, cy + sa * 6.95);
        const wo = sampleMm(cx + ca * 11.55, cy + sa * 11.55);
        if (b < 0 || wi < 0 || wo < 0) return -999;
        // Основной вес — внутреннему белому кольцу (внутри наклейки, не зависит от тёмной реки/коврика).
        diffs.push((wi - b) * 0.78 + Math.max(0, wo - b) * 0.22);
      } else {
        const wi = sampleMm(cx + ca * 6.85, cy + sa * 6.85);
        const core = sampleMm(cx + ca * 4.5, cy + sa * 4.5);
        if (b < 0 || wi < 0 || core < 0) return -999;
        diffs.push((wi * 0.65 + core * 0.35) - b);
      }
    }
    diffs.sort((a, b) => a - b);
    const trim = useOuterRim ? 1 : 2;
    let sum = 0;
    for (let i = trim; i < n - trim; i++) sum += diffs[i]!;
    return sum;
  };

  let bx = initX;
  let by = initY;
  let best = scoreAt(bx, by);
  const steps = [0.8, 0.4, 0.2];
  for (const step of steps) {
    let improved = true;
    for (let iter = 0; iter < 3 && improved; iter++) {
      improved = false;
      const curX = bx;
      const curY = by;
      for (const [dx, dy] of [
        [-step, 0], [step, 0], [0, -step], [0, step],
        [-step, -step], [step, -step], [-step, step], [step, step],
      ]) {
        const sc = scoreAt(curX + dx!, curY + dy!);
        if (sc > best + 1.5) {
          best = sc;
          bx = curX + dx!;
          by = curY + dy!;
          improved = true;
        }
      }
    }
  }
  return { x: bx, y: by };
}

function detectRingCandidates(
  rectGray: Uint8Array,
  rw: number,
  rh: number,
  pxPerMm: number,
): VisionPoint[] {
  const chosen: VisionPoint[] = [];

  // 1. Поиск светлых внутренних кругов жетонов (Ø ~14–15 мм, отделённых чёрным кодовым кольцом)
  // — работает одинаково точно и на тёмном коврике, и внутри белых обводок 2×2/3×3/4×4.
  const integral = buildIntegral(rectGray, rw, rh);
  const rad = Math.max(8, Math.round(9.0 * pxPerMm));
  const bright = new Uint8Array(rw * rh);
  const iw = rw + 1;
  for (let y = 0; y < rh; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(rh - 1, y + rad);
    const r0 = y0 * iw;
    const r1 = (y1 + 1) * iw;
    const gr = y * rw;
    for (let x = 0; x < rw; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(rw - 1, x + rad);
      const mean = (integral[r1 + x1 + 1]! - integral[r0 + x1 + 1]! - integral[r1 + x0]! + integral[r0 + x0]!) / ((x1 - x0 + 1) * (y1 - y0 + 1));
      bright[gr + x] = rectGray[gr + x]! > mean + 14 ? 1 : 0;
    }
  }
  const visited = new Uint8Array(rw * rh);
  const qx = new Int32Array(Math.min(rw * rh, 120_000));
  const qy = new Int32Array(Math.min(rw * rh, 120_000));
  const minDim = 7.5 * pxPerMm;
  const maxDim = 22.5 * pxPerMm;
  const minArea = 45 * pxPerMm * pxPerMm;
  const maxArea = 380 * pxPerMm * pxPerMm;
  for (let sy = 1; sy < rh - 1; sy++) {
    for (let sx = 1; sx < rw - 1; sx++) {
      const si = sy * rw + sx;
      if (bright[si] !== 1 || visited[si]) continue;
      visited[si] = 1;
      let head = 0;
      let tail = 0;
      qx[tail] = sx;
      qy[tail] = sy;
      tail++;
      let minX = sx;
      let maxX = sx;
      let minY = sy;
      let maxY = sy;
      let sumX = 0;
      let sumY = 0;
      let cnt = 0;
      let overflow = false;
      while (head < tail) {
        const x = qx[head]!;
        const y = qy[head]!;
        head++;
        cnt++;
        sumX += x;
        sumY += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (x > 0 && bright[y * rw + x - 1] && !visited[y * rw + x - 1]) {
          visited[y * rw + x - 1] = 1;
          if (tail < qx.length) { qx[tail] = x - 1; qy[tail] = y; tail++; } else overflow = true;
        }
        if (x < rw - 1 && bright[y * rw + x + 1] && !visited[y * rw + x + 1]) {
          visited[y * rw + x + 1] = 1;
          if (tail < qx.length) { qx[tail] = x + 1; qy[tail] = y; tail++; } else overflow = true;
        }
        if (y > 0 && bright[(y - 1) * rw + x] && !visited[(y - 1) * rw + x]) {
          visited[(y - 1) * rw + x] = 1;
          if (tail < qx.length) { qx[tail] = x; qy[tail] = y - 1; tail++; } else overflow = true;
        }
        if (y < rh - 1 && bright[(y + 1) * rw + x] && !visited[(y + 1) * rw + x]) {
          visited[(y + 1) * rw + x] = 1;
          if (tail < qx.length) { qx[tail] = x; qy[tail] = y + 1; tail++; } else overflow = true;
        }
      }
      if (overflow || cnt < minArea || cnt > maxArea) continue;
      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw < minDim || bh < minDim || bw > maxDim || bh > maxDim) continue;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      if (aspect > 1.75) continue;
      const cxMm = (sumX / cnt) / pxPerMm;
      const cyMm = (sumY / cnt) / pxPerMm;
      if (!chosen.some((q) => Math.hypot(q.x - cxMm, q.y - cyMm) < 10)) {
        chosen.push({ x: cxMm, y: cyMm });
      }
    }
  }

  // 2. Gradient Ring Voting на внешнем крае чёрного кольца R = 11.2 мм и внутреннем R = 7.4 мм
  // (страховка на случай, если блик или рисунок в центре разрежет белый внутренний круг).
  const binMm = 2.0;
  const bw = Math.ceil(rw / (pxPerMm * binMm)) + 1;
  const bh = Math.ceil(rh / (pxPerMm * binMm)) + 1;
  const accum = new Float32Array(bw * bh);
  const rOuterPx = GEOM_MM.token.outerBlackR[1] * pxPerMm;
  const rInnerPx = GEOM_MM.token.innerWhiteR[1] * pxPerMm;
  const stride = Math.max(1, Math.round(pxPerMm * 0.6));

  for (let y = 2; y < rh - 2; y += stride) {
    const row = y * rw;
    for (let x = 2; x < rw - 2; x += stride) {
      const gx = rectGray[row + x + 1]! - rectGray[row + x - 1]!;
      const gy = rectGray[row + rw + x]! - rectGray[row - rw + x]!;
      const mag = Math.hypot(gx, gy);
      if (mag < 20) continue;
      const nx = gx / mag;
      const ny = gy / mag;
      const cx1 = x - nx * rOuterPx;
      const cy1 = y - ny * rOuterPx;
      const bx1 = Math.floor(cx1 / (pxPerMm * binMm));
      const by1 = Math.floor(cy1 / (pxPerMm * binMm));
      if (bx1 >= 0 && bx1 < bw && by1 >= 0 && by1 < bh) {
        accum[by1 * bw + bx1]! += 1;
      }
      const cx2 = x + nx * rInnerPx;
      const cy2 = y + ny * rInnerPx;
      const bx2 = Math.floor(cx2 / (pxPerMm * binMm));
      const by2 = Math.floor(cy2 / (pxPerMm * binMm));
      if (bx2 >= 0 && bx2 < bw && by2 >= 0 && by2 < bh) {
        accum[by2 * bw + bx2]! += 0.9;
      }
    }
  }

  const smooth = new Float32Array(bw * bh);
  for (let y = 1; y < bh - 1; y++) {
    for (let x = 1; x < bw - 1; x++) {
      let s = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          s += accum[(y + dy) * bw + (x + dx)]!;
        }
      }
      smooth[y * bw + x] = s;
    }
  }

  const peaks: { x: number; y: number; v: number }[] = [];
  for (let y = 1; y < bh - 1; y++) {
    for (let x = 1; x < bw - 1; x++) {
      const v = smooth[y * bw + x]!;
      if (v < 8) continue;
      let isMax = true;
      for (let dy = -1; dy <= 1 && isMax; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (smooth[(y + dy) * bw + (x + dx)]! > v) {
            isMax = false;
            break;
          }
        }
      }
      if (isMax) peaks.push({ x: (x + 0.5) * binMm, y: (y + 0.5) * binMm, v });
    }
  }
  peaks.sort((a, b) => b.v - a.v);

  for (const p of peaks) {
    if (chosen.length >= 220) break;
    if (chosen.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 10)) continue;
    chosen.push({ x: p.x, y: p.y });
  }
  return chosen;
}

function detectTokens(
  fullGray: Uint8Array,
  fullRgba: Uint8ClampedArray | null,
  fullW: number,
  fullH: number,
  rectGray: Uint8Array,
  rw: number,
  rh: number,
  pxPerMm: number,
  mmToSrc: HomographyMatrix,
  cols: number,
  rows: number,
  extraTokens?: readonly TokenDef[],
  enabledClassIcons?: readonly string[] | null,
  enabledEnemyIds?: readonly number[] | null,
  boundTokenIds?: readonly number[] | null,
): DetectedToken[] {
  const candidates = detectRingCandidates(rectGray, rw, rh, pxPerMm);
  const found: (DetectedToken & { score: number })[] = [];
  const boundSet = boundTokenIds && boundTokenIds.length > 0 ? new Set(boundTokenIds) : null;

  for (const cand of candidates) {
    // Ступень A: стандартное центрирование с основным весом на внутреннем белом кольце.
    let refined = refineRingCenter(fullGray, fullW, fullH, mmToSrc, cand.x, cand.y, true);
    const softOpts = {
      boundTokenIds: boundSet,
      centerColorHue: sampleCenterHue(fullRgba, fullW, fullH, mmToSrc, refined.x, refined.y),
    };
    let decoded = tryDecodeRingAt(
      fullGray, fullW, fullH, mmToSrc, refined.x, refined.y,
      extraTokens, enabledClassIcons, 1.0, enabledEnemyIds, softOpts,
    );
    const isConfident = (d: RingDecodeHit | null): boolean =>
      Boolean(d && d.distance === 0 && d.softScore >= 0.72 && d.margin >= 0.22);

    if (!isConfident(decoded)) {
      const probes: VisionPoint[] = [
        { x: refined.x + 0.6, y: refined.y },
        { x: refined.x - 0.6, y: refined.y },
        { x: refined.x, y: refined.y + 0.6 },
        { x: refined.x, y: refined.y - 0.6 },
        cand,
      ];
      for (const p of probes) {
        const d = tryDecodeRingAt(
          fullGray, fullW, fullH, mmToSrc, p.x, p.y,
          extraTokens, enabledClassIcons, 1.0, enabledEnemyIds, softOpts,
        );
        if (d && (!decoded || ringCandidateScore(d) > ringCandidateScore(decoded))) {
          refined = p;
          decoded = d;
          if (isConfident(decoded)) break;
        }
      }
    }
    if (!isConfident(decoded)) {
      for (const scale of [0.97, 1.03]) {
        const d = tryDecodeRingAt(
          fullGray, fullW, fullH, mmToSrc, refined.x, refined.y,
          extraTokens, enabledClassIcons, scale, enabledEnemyIds, softOpts,
        );
        if (d && (!decoded || ringCandidateScore(d) > ringCandidateScore(decoded))) {
          decoded = d;
          if (isConfident(decoded)) break;
        }
      }
    }

    // Ступень B: фолбэк для съёмки с высоты / тёмного фона без внешнего белого ободка.
    if (!decoded) {
      const check = isRingLikeAt(fullGray, fullW, fullH, mmToSrc, cand.x, cand.y);
      if (!check.like) continue;
      const innerRef = refineRingCenter(fullGray, fullW, fullH, mmToSrc, cand.x, cand.y, false);
      refined = innerRef;
      const innerSoftOpts = {
        boundTokenIds: boundSet,
        centerColorHue: sampleCenterHue(fullRgba, fullW, fullH, mmToSrc, innerRef.x, innerRef.y),
      };
      decoded = tryDecodeRingAt(
        fullGray, fullW, fullH, mmToSrc, innerRef.x, innerRef.y,
        extraTokens, enabledClassIcons, 1.0, enabledEnemyIds, innerSoftOpts,
      );
      if (!isConfident(decoded)) {
        const probes: [number, number, number][] = [
          [0, 0, 0.96],
          [0.8, 0, 1], [-0.8, 0, 1], [0, 0.8, 1], [0, -0.8, 1],
          [0.8, 0.8, 1], [-0.8, 0.8, 1], [0.8, -0.8, 1], [-0.8, -0.8, 1],
          [0, 0, 1.04],
        ];
        for (const [dx, dy, scale] of probes) {
          const px = innerRef.x + dx;
          const py = innerRef.y + dy;
          const d = tryDecodeRingAt(
            fullGray, fullW, fullH, mmToSrc, px, py,
            extraTokens, enabledClassIcons, scale, enabledEnemyIds, innerSoftOpts,
          );
          if (d && (!decoded || ringCandidateScore(d) > ringCandidateScore(decoded))) {
            refined = { x: px, y: py };
            decoded = d;
            if (isConfident(decoded)) break;
          }
        }
      }
    }
    if (!decoded) continue;

    // Не пускаем ложные срабатывания поверх самих угловых маркеров и на самом обрезе кадра
    const fieldW = rw / pxPerMm;
    const fieldH = rh / pxPerMm;
    if (refined.x < 6 || refined.y < 6 || refined.x > fieldW - 6 || refined.y > fieldH - 6) continue;
    const inCornerBox =
      (refined.x < 28 && refined.y < 28) ||
      (refined.x > fieldW - 28 && refined.y < 28) ||
      (refined.x > fieldW - 28 && refined.y > fieldH - 28) ||
      (refined.x < 28 && refined.y > fieldH - 28);
    if (inCornerBox) continue;

    const score = (2 - decoded.distance) * 1000 + ringCandidateScore(decoded) * 500 + decoded.contrast + decoded.rimScore * 0.5;
    // Дедупликация по позиции (< 15 мм) и по уникальному ID (оставляем лучший).
    const dupPos = found.findIndex((f) => Math.hypot(f.centerMm.x - refined.x, f.centerMm.y - refined.y) < 15);
    if (dupPos >= 0) {
      if (found[dupPos]!.score >= score) continue;
      found.splice(dupPos, 1);
    }
    const dupId = found.findIndex((f) => f.id === decoded.token.id);
    if (dupId >= 0) {
      if (found[dupId]!.score >= score) continue;
      found.splice(dupId, 1);
    }

    const cellX = (refined.x / fieldW) * cols;
    const cellY = (refined.y / fieldH) * rows;
    const centerSrc = applyHomography(mmToSrc, refined);
    const angleDeg = (decoded.shift * 22.5 + decoded.phase * 5.625) % 360;
    const confidence = Math.round(clampVal(decoded.softScore * 0.85 + decoded.margin * 0.9, 0.5, 1) * 100) / 100;

    found.push({
      id: decoded.token.id,
      token: decoded.token,
      centerMm: refined,
      centerSrc,
      cellX,
      cellY,
      gridCol: Math.floor(cellX),
      gridRow: Math.floor(cellY),
      detectedRingSize: null,
      ringMarkerCount: 0,
      angleDeg,
      hamming: decoded.distance,
      confidence,
      contrast: Math.round(decoded.contrast),
      score,
    });
  }

  return found
    .sort((a, b) => a.id - b.id)
    .map(({ score: _score, ...rest }) => rest);
}

// --- Этап Г: распознавание кольцевых наклеек-«бубликов» на обводках 2×2 / 3×3 / 4×4 --------------

function tryDecodeDonutRingAt(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  cxMm: number,
  cyMm: number,
  scale = 1.0,
): { size: RingSize; label: string; outerRadiusMm: number; distance: number; fitScore: number; centerMm: VisionPoint } | null {
  const sampleMm = (xMm: number, yMm: number): number => {
    const p = applyHomography(mmToSrc, { x: xMm, y: yMm });
    if (p.x < 1 || p.y < 1 || p.x >= fullW - 2 || p.y >= fullH - 2) return -1;
    return sampleGrayBilinear(fullGray, fullW, fullH, p.x, p.y);
  };

  const rInW = 13.45 * scale;
  const rInB = 14.8 * scale;
  const rOutB = 20.4 * scale;
  const rOutW = 21.7 * scale;

  const checkN = 32;
  const inW: number[] = [];
  const inB: number[] = [];
  const outB: number[] = [];
  const outW: number[] = [];
  for (let i = 0; i < checkN; i++) {
    const a = (i * Math.PI * 2) / checkN;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const viw = sampleMm(cxMm + ca * rInW, cyMm + sa * rInW);
    const vib = sampleMm(cxMm + ca * rInB, cyMm + sa * rInB);
    const vob = sampleMm(cxMm + ca * rOutB, cyMm + sa * rOutB);
    const vow = sampleMm(cxMm + ca * rOutW, cyMm + sa * rOutW);
    if (viw < 0 || vib < 0 || vob < 0 || vow < 0) return null;
    inW.push(viw);
    inB.push(vib);
    outB.push(vob);
    outW.push(vow);
  }

  const inWMed = median(inW);
  const inBMed = median(inB);
  const outBMed = median(outB);
  const outWMed = median(outW);
  if (inBMed > 155 || outBMed > 155) return null;
  if (inWMed - inBMed < 20 || outWMed - outBMed < 20) return null;

  const thrIn = (inBMed + inWMed) * 0.5;
  if (inB.filter((v) => v < thrIn + 10).length < 26) return null;
  if (inW.filter((v) => v > thrIn - 10).length < 25) return null;
  const thrOut = (outBMed + outWMed) * 0.5;
  if (outB.filter((v) => v < thrOut + 10).length < 26) return null;
  if (outW.filter((v) => v > thrOut - 10).length < 25) return null;

  // Детальная выборка 64 углов по 3 радиусам кодовой полосы [15.4..19.8 мм].
  const N_SUB = 64;
  const radii = [16.3 * scale, 17.6 * scale, 18.9 * scale];
  const profile = new Float32Array(N_SUB);
  for (let i = 0; i < N_SUB; i++) {
    const a = ((i + 0.5) * Math.PI * 2) / N_SUB;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const r0 = sampleMm(cxMm + ca * radii[0]!, cyMm + sa * radii[0]!);
    const r1 = sampleMm(cxMm + ca * radii[1]!, cyMm + sa * radii[1]!);
    const r2 = sampleMm(cxMm + ca * radii[2]!, cyMm + sa * radii[2]!);
    if (r0 < 0 || r1 < 0 || r2 < 0) return null;
    profile[i] = r0 > r1 ? (r1 > r2 ? r1 : r0 > r2 ? r2 : r0) : (r0 > r2 ? r0 : r1 > r2 ? r2 : r1);
  }

  let best: { size: RingSize; label: string; outerRadiusMm: number; distance: number; fitScore: number; centerMm: VisionPoint } | null = null;
  const thrRef = ((inWMed + outWMed) * 0.5 + (inBMed + outBMed) * 0.5) * 0.5;

  for (let phase = 0; phase < 4; phase++) {
    const segVals: number[] = [];
    for (let s = 0; s < 16; s++) {
      const base = (s * 4 + phase) % N_SUB;
      const v0 = profile[base]!;
      const v1 = profile[(base + 1) % N_SUB]!;
      const v2 = profile[(base + 2) % N_SUB]!;
      const v3 = profile[(base + 3) % N_SUB]!;
      segVals.push((v1 + v2) * 0.4 + (v0 + v3) * 0.1);
    }
    const sorted = segVals.slice().sort((a, b) => a - b);
    const contrast = sorted[14]! - sorted[1]!;
    if (contrast < 36) continue;

    const thresholds = [otsuThreshold(segVals), (sorted[1]! + sorted[14]!) * 0.5, thrRef];
    for (const thr of thresholds) {
      let bits = 0;
      let ones = 0;
      let blackSum = 0;
      let whiteSum = 0;
      for (let s = 0; s < 16; s++) {
        const val = segVals[s]!;
        if (val < thr) {
          bits |= 1 << s;
          ones++;
          blackSum += val;
        } else {
          whiteSum += val;
        }
      }
      if (ones < 6 || ones > 10) continue;
      const sep = whiteSum / (16 - ones) - blackSum / ones;
      if (sep < 28) continue;
      const margin = sep * 0.12;
      let clearSegs = 0;
      for (let s = 0; s < 16; s++) {
        if (Math.abs(segVals[s]! - thr) >= margin) clearSegs++;
      }
      if (clearSegs < 13) continue;

      const decoded = decodeSizeRing16(bits, 1);
      if (!decoded) continue;

      let meanSeg = 0;
      for (let s = 0; s < 16; s++) meanSeg += segVals[s]!;
      meanSeg /= 16;
      let dot = 0;
      for (let s = 0; s < 16; s++) {
        const bit = (decoded.marker.bits >>> ((s - decoded.shift + 16) % 16)) & 1;
        dot += (bit ? -1 : 1) * (segVals[s]! - meanSeg);
      }
      const fitScore = dot / (16 * Math.max(1, sep));
      if (fitScore < 0.45) continue;
      if (decoded.distance === 1 && (contrast < 45 || clearSegs < 14 || fitScore < 0.55)) continue;

      if (
        !best ||
        decoded.distance < best.distance ||
        (decoded.distance === best.distance && fitScore > best.fitScore)
      ) {
        best = {
          size: decoded.marker.size,
          label: decoded.marker.label,
          outerRadiusMm: decoded.marker.outerDiameterMm / 2,
          distance: decoded.distance,
          fitScore,
          centerMm: { x: cxMm, y: cyMm },
        };
      }
    }
  }

  return best;
}

function detectDonutSizeRings(
  fullGray: Uint8Array,
  fullW: number,
  fullH: number,
  mmToSrc: HomographyMatrix,
  tokens: DetectedToken[],
): DetectedSizeMarker[] {
  const markers: DetectedSizeMarker[] = [];
  if (tokens.length === 0) return markers;

  const offsets: readonly [number, number][] = [
    [0, 0],
    [0.6, 0],
    [-0.6, 0],
    [0, 0.6],
    [0, -0.6],
  ];
  const scales: readonly number[] = [1.0, 0.97, 1.03];

  for (const tok of tokens) {
    let best: { size: RingSize; label: string; outerRadiusMm: number; distance: number; fitScore: number; centerMm: VisionPoint } | null = null;
    for (const scale of scales) {
      for (const [dx, dy] of offsets) {
        const cand = tryDecodeDonutRingAt(
          fullGray,
          fullW,
          fullH,
          mmToSrc,
          tok.centerMm.x + dx,
          tok.centerMm.y + dy,
          scale,
        );
        if (
          cand &&
          (!best || cand.distance < best.distance || (cand.distance === best.distance && cand.fitScore > best.fitScore))
        ) {
          best = cand;
          if (best.distance === 0 && best.fitScore >= 0.7) break;
        }
      }
      if (best && best.distance === 0 && best.fitScore >= 0.7) break;
    }

    if (!best) continue;
    tok.detectedRingSize = best.size;
    tok.ringMarkerCount = 1;
    const r = best.outerRadiusMm;
    const cx = best.centerMm.x;
    const cy = best.centerMm.y;
    const quadSrc: [VisionPoint, VisionPoint, VisionPoint, VisionPoint] = [
      applyHomography(mmToSrc, { x: cx - r, y: cy - r }),
      applyHomography(mmToSrc, { x: cx + r, y: cy - r }),
      applyHomography(mmToSrc, { x: cx + r, y: cy + r }),
      applyHomography(mmToSrc, { x: cx - r, y: cy + r }),
    ];
    markers.push({
      size: best.size,
      label: best.label,
      distance: best.distance,
      centerMm: best.centerMm,
      centerSrc: applyHomography(mmToSrc, best.centerMm),
      outerRadiusMm: r,
      quadSrc,
      tokenId: tok.id,
    });
  }

  return markers;
}

function multiply3x3(a: HomographyMatrix, b: HomographyMatrix): HomographyMatrix {
  const out = new Array<number>(9).fill(0);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!;
    }
  }
  return out as HomographyMatrix;
}

// --- Этап Д: 5 цветных подложек под миньки (24.5×24.5 мм) ------------------------------------------

interface PadProto {
  key: HeroPadKey;
  label: string;
  short: string;
  hex: string;
  h: number;
  s: number;
  v: number;
  hueTol: number;
  satMin: number;
  valMin: number;
}

function buildPadProtos(calibrated?: Partial<Record<HeroPadKey, CalibratedPadColor>>): PadProto[] {
  return CODEBOOK.heroPads.map((def) => {
    const cal = calibrated?.[def.key];
    if (cal) {
      return {
        ...def,
        h: cal.h,
        s: cal.s,
        v: cal.v,
        hueTol: cal.hueTol ?? (def.key === 'orange' || def.key === 'yellow' ? 18 : 22),
        satMin: cal.satMin ?? Math.max(0.28, cal.s * 0.5),
        valMin: cal.valMin ?? Math.max(0.25, cal.v * 0.45),
      };
    }
    const [r, g, b] = hexToRgb(def.hex);
    const [h, s, v] = rgbToHsv(r, g, b);
    const hueTol = def.key === 'orange' ? 17 : def.key === 'yellow' ? 19 : def.key === 'cyan' ? 20 : 24;
    return {
      ...def,
      h,
      s,
      v,
      hueTol,
      satMin: def.key === 'purple' ? 0.36 : 0.44,
      valMin: def.key === 'purple' ? 0.28 : 0.35,
    };
  });
}

function detectHeroPads(
  rectRgba: Uint8ClampedArray,
  rw: number,
  rh: number,
  pxPerMm: number,
  mmToSrc: HomographyMatrix,
  tokens: DetectedToken[],
  sizeMarkers: DetectedSizeMarker[],
  cols: number,
  rows: number,
  calibrated?: Partial<Record<HeroPadKey, CalibratedPadColor>>,
): DetectedHeroPad[] {
  const protos = buildPadProtos(calibrated);
  const fieldW = rw / pxPerMm;
  const fieldH = rh / pxPerMm;
  const step = Math.max(1, Math.round(pxPerMm * 0.9)); // ~1 мм сетка выборки
  const cellAreaMm2 = (step / pxPerMm) ** 2;

  const hitsByColor = new Map<HeroPadKey, VisionPoint[]>();
  for (const p of protos) hitsByColor.set(p.key, []);

  for (let y = 0; y < rh; y += step) {
    const ym = y / pxPerMm;
    for (let x = 0; x < rw; x += step) {
      const xm = x / pxPerMm;
      // Пропускаем зоны 4 угловых маркеров (чтобы зелёные уголки-прицелы не путались с подложками).
      if (
        (xm < 24 && ym < 24) ||
        (xm > fieldW - 24 && ym < 24) ||
        (xm > fieldW - 24 && ym > fieldH - 24) ||
        (xm < 24 && ym > fieldH - 24)
      ) {
        continue;
      }
      // Пропускаем уже найденные круглые жетоны и наклейки обводок
      if (tokens.some((t) => Math.hypot(t.centerMm.x - xm, t.centerMm.y - ym) < 13.5)) continue;
      if (sizeMarkers.some((m) => Math.hypot(m.centerMm.x - xm, m.centerMm.y - ym) < 7.5)) continue;

      const idx = (y * rw + x) * 4;
      const r = rectRgba[idx]!;
      const g = rectRgba[idx + 1]!;
      const b = rectRgba[idx + 2]!;
      const [h, s, v] = rgbToHsv(r, g, b);
      if (s < 0.28 || v < 0.25) continue;

      let bestKey: HeroPadKey | null = null;
      let bestDist = 999;
      for (const proto of protos) {
        if (s < proto.satMin || v < proto.valMin) continue;
        const hd = hueDiff(h, proto.h);
        if (hd <= proto.hueTol && hd < bestDist) {
          bestDist = hd;
          bestKey = proto.key;
        }
      }
      if (bestKey) {
        hitsByColor.get(bestKey)!.push({ x: xm, y: ym });
      }
    }
  }

  const pads: DetectedHeroPad[] = [];
  for (const proto of protos) {
    const pts = hitsByColor.get(proto.key)!;
    if (pts.length === 0) continue;
    const used = new Uint8Array(pts.length);
    let bestPad: DetectedHeroPad | null = null;

    for (let i = 0; i < pts.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const cluster: VisionPoint[] = [pts[i]!];
      for (let q = 0; q < cluster.length; q++) {
        const base = cluster[q]!;
        for (let j = 0; j < pts.length; j++) {
          if (used[j]) continue;
          const p = pts[j]!;
          // Уголки одного квадрата 24.5×24.5 мм лежат в радиусе до ~26 мм друг от друга.
          if (Math.hypot(p.x - base.x, p.y - base.y) <= 25) {
            used[j] = 1;
            cluster.push(p);
          }
        }
      }
      const areaMm2 = cluster.length * cellAreaMm2;
      if (areaMm2 < 36) continue;

      let minX = cluster[0]!.x;
      let maxX = minX;
      let minY = cluster[0]!.y;
      let maxY = minY;
      let sumX = 0;
      let sumY = 0;
      for (const p of cluster) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
        sumX += p.x;
        sumY += p.y;
      }
      const spanX = maxX - minX;
      const spanY = maxY - minY;
      if (spanX < 8 || spanY < 8 || spanX > 34 || spanY > 34) continue;
      if (Math.max(spanX, spanY) / Math.max(1, Math.min(spanX, spanY)) > 2.2) continue;

      // Если видны противоположные углы (> 14 мм размах), центр bounding box точнее среднего.
      const cx = spanX >= 14 ? (minX + maxX) * 0.5 : sumX / cluster.length;
      const cy = spanY >= 14 ? (minY + maxY) * 0.5 : sumY / cluster.length;

      // Подсчёт видимых квадрантов (1..4 угла вокруг центра)
      let quadMask = 0;
      for (const p of cluster) {
        const q = (p.x >= cx ? 1 : 0) | (p.y >= cy ? 2 : 0);
        quadMask |= 1 << q;
      }
      const cornerHits = ((quadMask & 1) ? 1 : 0) + ((quadMask & 2) ? 1 : 0) + ((quadMask & 4) ? 1 : 0) + ((quadMask & 8) ? 1 : 0);
      if (cornerHits < 2) continue;
      const cellX = (cx / fieldW) * cols;
      const cellY = (cy / fieldH) * rows;

      const candidate: DetectedHeroPad = {
        key: proto.key,
        label: proto.label,
        short: proto.short,
        hex: proto.hex,
        centerMm: { x: cx, y: cy },
        centerSrc: applyHomography(mmToSrc, { x: cx, y: cy }),
        cellX,
        cellY,
        gridCol: Math.floor(cellX),
        gridRow: Math.floor(cellY),
        areaMm2: Math.round(areaMm2),
        cornerHits,
        confidence: Math.min(1, 0.45 + cornerHits * 0.14),
      };
      if (!bestPad || candidate.areaMm2 > bestPad.areaMm2) bestPad = candidate;
    }

    if (bestPad) pads.push(bestPad);
  }

  return pads;
}

// --- Вычисление привязанной клетки (учёт чётных 2×2/4×4 и нечётных 1×1/3×3) -----------------------

/**
 * Переводит дробную координату центра жетона в клетках в верхний левый угол footprint для Ложи:
 * - size 1 или 3: центр в середине клетки → floor(cell) - (size - 1) / 2
 * - size 2 или 4: центр на перекрестье клеток → round(cell) - size / 2
 */
export function snapFootprintOrigin(cellX: number, cellY: number, size: 1 | 2 | 3 | 4): { col: number; row: number } {
  if (size % 2 === 0) {
    return {
      col: Math.round(cellX) - size / 2,
      row: Math.round(cellY) - size / 2,
    };
  }
  const half = (size - 1) / 2;
  return {
    col: Math.floor(cellX) - half,
    row: Math.floor(cellY) - half,
  };
}

/** Считывает устойчивый оттенок HSV в небольшом квадрате вокруг точки (с отсечением блика и медианой S/V). */
export function sampleCalibratedPadColor(frame: FrameRgba, px: number, py: number, radiusPx = 5): CalibratedPadColor {
  const samples: { h: number; s: number; v: number }[] = [];
  const x0 = Math.max(0, Math.round(px - radiusPx));
  const x1 = Math.min(frame.width - 1, Math.round(px + radiusPx));
  const y0 = Math.max(0, Math.round(py - radiusPx));
  const y1 = Math.min(frame.height - 1, Math.round(py + radiusPx));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * frame.width + x) * 4;
      const [h, s, v] = rgbToHsv(frame.data[i]!, frame.data[i + 1]!, frame.data[i + 2]!);
      samples.push({ h, s, v });
    }
  }
  if (samples.length === 0) return { h: 0, s: 0, v: 0 };
  const nonGlare = samples.filter((p) => !(p.s < 0.12 && p.v > 0.92));
  const pool = nonGlare.length >= samples.length * 0.3 ? nonGlare : samples;
  let sinSum = 0;
  let cosSum = 0;
  const sArr: number[] = [];
  const vArr: number[] = [];
  for (const p of pool) {
    const rad = (p.h * Math.PI) / 180;
    sinSum += Math.sin(rad);
    cosSum += Math.cos(rad);
    sArr.push(p.s);
    vArr.push(p.v);
  }
  let meanH = (Math.atan2(sinSum, cosSum) * 180) / Math.PI;
  if (meanH < 0) meanH += 360;
  sArr.sort((a, b) => a - b);
  vArr.sort((a, b) => a - b);
  const mid = Math.floor(pool.length / 2);
  return {
    h: Math.round(meanH) % 360,
    s: Math.round(sArr[mid]! * 100) / 100,
    v: Math.round(vArr[mid]! * 100) / 100,
  };
}

// --- Главная точка входа ---------------------------------------------------------------------------

export function analyzeMapFrame(frame: FrameRgba, options: AnalyzeOptions = {}): FrameAnalysisResult {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const warnings: string[] = [];
  const fullGray = rgbaToGray(frame.data, frame.width, frame.height);
  const corners = detectCorners(fullGray, frame.width, frame.height, options.fallbackHomography?.corners);

  const cornerMap = new Map<CornerKey, DetectedCorner>();
  for (const c of corners) {
    cornerMap.set(c.key, c);
    if (c.rotatedWarning) warnings.push(`Уголок «${c.label}» повёрнут прицелом внутрь — разверните зелёный уголок наружу.`);
  }

  let mmToSrc: HomographyMatrix | null = null;
  let srcToMm: HomographyMatrix | null = null;
  let fieldWidthMm = 0;
  let fieldHeightMm = 0;
  let estimatedCols = options.cols ?? 0;
  let estimatedRows = options.rows ?? 0;
  let cols = options.cols ?? 0;
  let rows = options.rows ?? 0;
  let usedFallbackHomography = false;

  if (corners.length < 4) {
    const fb = options.fallbackHomography;
    let fallbackValid = false;
    if (fb) {
      fallbackValid = true;
      const canonicalMm: Record<CornerKey, VisionPoint> = {
        TL: { x: 0, y: 0 },
        TR: { x: fb.fieldWidthMm, y: 0 },
        BR: { x: fb.fieldWidthMm, y: fb.fieldHeightMm },
        BL: { x: 0, y: fb.fieldHeightMm },
      };
      for (const c of corners) {
        const expected = applyHomography(fb.mmToSrc, canonicalMm[c.key]);
        if (Math.hypot(expected.x - c.aimerSrc.x, expected.y - c.aimerSrc.y) > 28) {
          fallbackValid = false;
          break;
        }
      }
    }

    if (fallbackValid && fb) {
      mmToSrc = fb.mmToSrc;
      srcToMm = fb.srcToMm;
      fieldWidthMm = fb.fieldWidthMm;
      fieldHeightMm = fb.fieldHeightMm;
      estimatedCols = fb.cols;
      estimatedRows = fb.rows;
      cols = options.cols && options.cols >= 4 ? options.cols : fb.cols;
      rows = options.rows && options.rows >= 4 ? options.rows : fb.rows;
      usedFallbackHomography = true;
      const missing = CODEBOOK.corners.filter((c) => !cornerMap.has(c.key)).map((c) => c.label);
      warnings.push(`Угол временно перекрыт рукой (${missing.join(', ')}) — сетка удерживается по прошлому чистому кадру.`);
    } else {
      const missing = CODEBOOK.corners.filter((c) => !cornerMap.has(c.key)).map((c) => c.label);
      warnings.push(
        fb
          ? `Штатив сдвинулся, не найдены углы: ${missing.join(', ')}. Поправьте камеру, чтобы все 4 уголка попали в кадр.`
          : `Не найдены угловые метки: ${missing.join(', ')}. Проверьте, чтобы все 4 уголка целиком попадали в кадр.`,
      );
      const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      return {
        ok: false,
        elapsedMs,
        frameWidth: frame.width,
        frameHeight: frame.height,
        corners,
        cornersFound: corners.length,
        fieldWidthMm: 0,
        fieldHeightMm: 0,
        estimatedCols: options.cols ?? 0,
        estimatedRows: options.rows ?? 0,
        cols: options.cols ?? 0,
        rows: options.rows ?? 0,
        mmToSrc: null,
        srcToMm: null,
        tokens: [],
        sizeMarkers: [],
        heroPads: [],
        rectified: null,
        usedFallbackHomography: false,
        warnings,
      };
    }
  } else {
    const tl = cornerMap.get('TL')!;
    const tr = cornerMap.get('TR')!;
    const br = cornerMap.get('BR')!;
    const bl = cornerMap.get('BL')!;

    // Оцениваем физические размеры каждой стороны отдельно по двум её угловым квадратам (18.0 мм),
    // чтобы перспектива (ближний край шире дальнего) не искажала автооценку числа клеток.
    const markerMm = GEOM_MM.corner.markerSize;
    const topPx = Math.hypot(tr.aimerSrc.x - tl.aimerSrc.x, tr.aimerSrc.y - tl.aimerSrc.y);
    const botPx = Math.hypot(br.aimerSrc.x - bl.aimerSrc.x, br.aimerSrc.y - bl.aimerSrc.y);
    const leftPx = Math.hypot(bl.aimerSrc.x - tl.aimerSrc.x, bl.aimerSrc.y - tl.aimerSrc.y);
    const rightPx = Math.hypot(br.aimerSrc.x - tr.aimerSrc.x, br.aimerSrc.y - tr.aimerSrc.y);
    const edgeMm = (px: number, a: DetectedCorner, b: DetectedCorner): number => {
      const pxPerMm = (a.markerSidePx + b.markerSidePx) / (2 * markerMm);
      return pxPerMm > 0.1 ? px / pxPerMm : 0;
    };
    const approxWidthMm = (edgeMm(topPx, tl, tr) + edgeMm(botPx, bl, br)) * 0.5;
    const approxHeightMm = (edgeMm(leftPx, tl, bl) + edgeMm(rightPx, tr, br)) * 0.5;

    estimatedCols = Math.max(4, Math.round(approxWidthMm / GEOM_MM.cellMm));
    estimatedRows = Math.max(4, Math.round(approxHeightMm / GEOM_MM.cellMm));
    cols = options.cols && options.cols >= 4 ? options.cols : estimatedCols;
    rows = options.rows && options.rows >= 4 ? options.rows : estimatedRows;

    fieldWidthMm = cols * GEOM_MM.cellMm;
    fieldHeightMm = rows * GEOM_MM.cellMm;

    const mmCorners: [VisionPoint, VisionPoint, VisionPoint, VisionPoint] = [
      { x: 0, y: 0 },
      { x: fieldWidthMm, y: 0 },
      { x: fieldWidthMm, y: fieldHeightMm },
      { x: 0, y: fieldHeightMm },
    ];
    const srcCorners: [VisionPoint, VisionPoint, VisionPoint, VisionPoint] = [
      tl.aimerSrc,
      tr.aimerSrc,
      br.aimerSrc,
      bl.aimerSrc,
    ];

    mmToSrc = solveHomography(mmCorners, srcCorners);
    srcToMm = mmToSrc ? invertHomography(mmToSrc) : null;
    if (!mmToSrc || !srcToMm) {
      warnings.push('Не удалось выровнять перспективу по 4 углам — проверьте, что уголки не перепутаны местами.');
      const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
      return {
        ok: false,
        elapsedMs,
        frameWidth: frame.width,
        frameHeight: frame.height,
        corners,
        cornersFound: 4,
        fieldWidthMm,
        fieldHeightMm,
        estimatedCols,
        estimatedRows,
        cols,
        rows,
        mmToSrc: null,
        srcToMm: null,
        tokens: [],
        sizeMarkers: [],
        heroPads: [],
        rectified: null,
        usedFallbackHomography: false,
        warnings,
      };
    }
  }

  // Рабочее выровненное поле для быстрого поиска колец и цветных подложек (до 1500 px по длинной стороне).
  const workPxPerMm = Math.min(2.2, 1500 / Math.max(fieldWidthMm, fieldHeightMm));
  const rw = Math.max(100, Math.round(fieldWidthMm * workPxPerMm));
  const rh = Math.max(100, Math.round(fieldHeightMm * workPxPerMm));
  const rectToMm: HomographyMatrix = [1 / workPxPerMm, 0, 0, 0, 1 / workPxPerMm, 0, 0, 0, 1];
  const rectToSrc = multiply3x3(mmToSrc, rectToMm);
  const rectRgba = warpRgbaHomography(frame.data, frame.width, frame.height, rectToSrc, rw, rh);
  const rectGray = rgbaToGray(rectRgba, rw, rh);

  const tokens = detectTokens(
    fullGray,
    frame.data,
    frame.width,
    frame.height,
    rectGray,
    rw,
    rh,
    workPxPerMm,
    mmToSrc,
    cols,
    rows,
    options.customTokens,
    options.enabledClassIcons,
    options.enabledEnemyIds,
    options.boundTokenIds,
  );

  const sizeMarkers =
    options.detectSizeMarkers !== false
      ? detectDonutSizeRings(fullGray, frame.width, frame.height, mmToSrc, tokens)
      : [];

  const heroPads =
    options.detectPads !== false
      ? detectHeroPads(rectRgba, rw, rh, workPxPerMm, mmToSrc, tokens, sizeMarkers, cols, rows, options.calibratedPads)
      : [];

  let rectified: FrameRgba | null = null;
  if (options.includeRectified) {
    const maxW = options.rectifiedMaxWidth ?? 1400;
    const scaleOut = Math.min(1, maxW / Math.max(rw, rh));
    if (scaleOut >= 0.98) {
      rectified = { width: rw, height: rh, data: rectRgba };
    } else {
      const ow = Math.max(64, Math.round(fieldWidthMm * (maxW / Math.max(fieldWidthMm, fieldHeightMm))));
      const oh = Math.max(64, Math.round(fieldHeightMm * (maxW / Math.max(fieldWidthMm, fieldHeightMm))));
      const outPxPerMm = ow / fieldWidthMm;
      const outToSrc = multiply3x3(mmToSrc, [1 / outPxPerMm, 0, 0, 0, 1 / outPxPerMm, 0, 0, 0, 1]);
      rectified = { width: ow, height: oh, data: warpRgbaHomography(frame.data, frame.width, frame.height, outToSrc, ow, oh) };
    }
  }

  const elapsedMs = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0);
  return {
    ok: true,
    elapsedMs,
    frameWidth: frame.width,
    frameHeight: frame.height,
    corners,
    cornersFound: corners.length,
    fieldWidthMm,
    fieldHeightMm,
    estimatedCols,
    estimatedRows,
    cols,
    rows,
    mmToSrc,
    srcToMm,
    tokens,
    sizeMarkers,
    heroPads,
    rectified,
    usedFallbackHomography,
    warnings,
  };
}
