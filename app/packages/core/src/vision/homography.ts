/**
 * Чистая математика перспективного преобразования (гомографии) и билинейной выборки
 * для распознавания меток карты. Работает без DOM/Canvas — в Electron, Node и Vitest.
 */

export interface VisionPoint {
  x: number;
  y: number;
}

export type HomographyMatrix = [
  number, number, number,
  number, number, number,
  number, number, number,
];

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

/** Вычисляет гомографию H, переводящую 4 исходные точки src → 4 целевые dst. */
export function solveHomography(src: readonly VisionPoint[], dst: readonly VisionPoint[]): HomographyMatrix | null {
  if (src.length < 4 || dst.length !== src.length) return null;
  if (src.length === 4) {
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
  return solveHomography(src.slice(0, 4), dst.slice(0, 4));
}

export function applyHomography(H: HomographyMatrix, p: VisionPoint): VisionPoint {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  if (Math.abs(w) < 1e-9) return { x: 0, y: 0 };
  return {
    x: (H[0] * p.x + H[1] * p.y + H[2]) / w,
    y: (H[3] * p.x + H[4] * p.y + H[5]) / w,
  };
}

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

/** Билинейная выборка яркости (0..255) из одноканального буфера. */
export function sampleGrayBilinear(gray: Uint8Array, w: number, h: number, x: number, y: number): number {
  if (x < 0 || y < 0 || x >= w - 1 || y >= h - 1) {
    if (x >= -0.5 && y >= -0.5 && x <= w - 0.5 && y <= h - 0.5) {
      const cx = Math.max(0, Math.min(w - 1, Math.round(x)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(y)));
      return gray[cy * w + cx]!;
    }
    return 0;
  }
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const row0 = y0 * w;
  const row1 = row0 + w;
  const v00 = gray[row0 + x0]!;
  const v10 = gray[row0 + x0 + 1]!;
  const v01 = gray[row1 + x0]!;
  const v11 = gray[row1 + x0 + 1]!;
  return (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
}

/** Перенос RGBA-изображения по обратной гомографии dstToSrc. */
export function warpRgbaHomography(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstToSrc: HomographyMatrix,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = dstToSrc;
  for (let v = 0; v < dstH; v++) {
    const baseDst = v * dstW * 4;
    let numX = h1 * v + h2;
    let numY = h4 * v + h5;
    let den = h7 * v + h8;
    for (let u = 0; u < dstW; u++, numX += h0, numY += h3, den += h6) {
      const dstIdx = baseDst + u * 4;
      if (Math.abs(den) < 1e-9) {
        out[dstIdx] = 16;
        out[dstIdx + 1] = 22;
        out[dstIdx + 2] = 18;
        out[dstIdx + 3] = 255;
        continue;
      }
      const x = numX / den;
      const y = numY / den;
      if (x < 0 || y < 0 || x >= srcW - 1 || y >= srcH - 1) {
        out[dstIdx] = 16;
        out[dstIdx + 1] = 22;
        out[dstIdx + 2] = 18;
        out[dstIdx + 3] = 255;
        continue;
      }
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const i00 = (y0 * srcW + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + srcW * 4;
      const i11 = i01 + 4;
      out[dstIdx] = Math.round(src[i00]! * w00 + src[i10]! * w10 + src[i01]! * w01 + src[i11]! * w11);
      out[dstIdx + 1] = Math.round(src[i00 + 1]! * w00 + src[i10 + 1]! * w10 + src[i01 + 1]! * w01 + src[i11 + 1]! * w11);
      out[dstIdx + 2] = Math.round(src[i00 + 2]! * w00 + src[i10 + 2]! * w10 + src[i01 + 2]! * w01 + src[i11 + 2]! * w11);
      out[dstIdx + 3] = 255;
    }
  }
  return out;
}

/** Пересечение двух прямых, заданных парами точек (a1→a2) и (b1→b2). */
export function intersectLines(a1: VisionPoint, a2: VisionPoint, b1: VisionPoint, b2: VisionPoint): VisionPoint | null {
  const dx1 = a2.x - a1.x;
  const dy1 = a2.y - a1.y;
  const dx2 = b2.x - b1.x;
  const dy2 = b2.y - b1.y;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-6) return null;
  const t = ((b1.x - a1.x) * dy2 - (b1.y - a1.y) * dx2) / denom;
  return { x: a1.x + t * dx1, y: a1.y + t * dy1 };
}
