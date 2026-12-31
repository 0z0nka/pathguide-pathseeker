/**
 * Встроенный генератор печатного листа наклеек-меток A4 (масштаб 1:1) на pdf-lib + fontkit.
 *
 * Рисует абсолютно те же самые 16-сегментные кодовые кольца, 4 угловых маркера ArUco 4×4,
 * 5 цветных подложек миниатюр и 9 наклеек на белые обводки 2×2/3×3/4×4, что и распознаватель
 * Ложи (`@lodge/core/vision`). Полностью работает в TypeScript без Python.
 */
import fontkit from '@pdf-lib/fontkit';
import {
  PDFDocument,
  LineCapStyle,
  rgb,
  type PDFFont,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import {
  CODEBOOK,
  GEOM_MM,
  allocateMarkerSheet,
  type AllocatedMarkerSheet,
  type AllocatedStickerItem,
  type CornerDef,
  type HeroPadDef,
  type MarkerSheetConfig,
  type SizeMarkerDef,
} from '@lodge/core/vision';
import type { PdfFontsData } from './types.ts';

const MM = 72 / 25.4;
const PAGE_W = 210 * MM;
const PAGE_H = 297 * MM;
const MARGIN_X = 10 * MM;

function hex(value: string): RGB {
  const clean = value.replace('#', '');
  const n = Number.parseInt(clean, 16) || 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

const C_BLACK = rgb(0, 0, 0);
const C_WHITE = rgb(1, 1, 1);
const C_INK = hex('#1a1e1b');
const C_DIM = hex('#5b635d');
const C_CUT = hex('#9aa39d');
const C_RULE = hex('#cfd6d1');
const C_GOLD = hex('#c4972a');
const C_GOLD_LIGHT = hex('#f8efd2');
const C_EMERALD = hex('#185c39');
const C_EMERALD_DARK = hex('#0f3d26');
const C_CRIMSON = hex('#9e2626');
const C_PLUM = hex('#6b2956');

export interface MarkerSheetPdfResult {
  bytes: Uint8Array;
  pageCount: number;
  fileName: string;
  allocated: AllocatedMarkerSheet;
}

/** Строит замкнутый SVG-путь сектора кольца вокруг (0,0) в координатах pdf-lib (Y вверх). */
function annulusSectorPath(rIn: number, rOut: number, startDeg: number, endDeg: number, steps = 10): string {
  const pts: string[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = ((startDeg + (endDeg - startDeg) * (i / steps)) * Math.PI) / 180;
    const x = Math.cos(a) * rOut;
    const y = Math.sin(a) * rOut;
    pts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${(-y).toFixed(2)}`);
  }
  for (let i = steps; i >= 0; i--) {
    const a = ((startDeg + (endDeg - startDeg) * (i / steps)) * Math.PI) / 180;
    const x = Math.cos(a) * rIn;
    const y = Math.sin(a) * rIn;
    pts.push(`L ${x.toFixed(2)} ${(-y).toFixed(2)}`);
  }
  pts.push('Z');
  return pts.join(' ');
}

function drawRingSector(page: PDFPage, cx: number, cy: number, rIn: number, rOut: number, startDeg: number, endDeg: number, color: RGB, steps = 10): void {
  // В drawSvgPath ось Y направлена вниз, поэтому в annulusSectorPath мы уже инвертировали Y.
  page.drawSvgPath(annulusSectorPath(rIn, rOut, startDeg, endDeg, steps), {
    x: cx,
    y: cy,
    color,
    borderWidth: 0,
  });
}

function drawCenteredText(page: PDFPage, text: string, cx: number, y: number, font: PDFFont, size: number, color: RGB): void {
  const w = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: cx - w / 2, y, font, size, color });
}

function drawRightText(page: PDFPage, text: string, rx: number, y: number, font: PDFFont, size: number, color: RGB): void {
  const w = font.widthOfTextAtSize(text, size);
  page.drawText(text, { x: rx - w, y, font, size, color });
}

/** Простой хелпер для векторных иконок: SVG-путь в локальной системе, где Y вверх (умножается на s). */
function iconPath(page: PDFPage, cx: number, cy: number, s: number, d: string, opts: { fill?: RGB; stroke?: RGB; width?: number }): void {
  page.drawSvgPath(d, {
    x: cx,
    y: cy,
    scale: s,
    color: opts.fill,
    borderColor: opts.stroke ?? C_INK,
    borderWidth: opts.width !== undefined ? opts.width / Math.max(0.1, s) : 0.72 / Math.max(0.1, s),
    borderLineCap: LineCapStyle.Round,
  });
}

function drawIconCircle(page: PDFPage, cx: number, cy: number, s: number, lx: number, ly: number, r: number, fill?: RGB, stroke?: RGB, width = 0.7): void {
  page.drawCircle({
    x: cx + lx * s,
    y: cy + ly * s,
    size: r * s,
    color: fill,
    borderColor: stroke,
    borderWidth: stroke ? width : 0,
  });
}

function drawIconLine(page: PDFPage, cx: number, cy: number, s: number, x1: number, y1: number, x2: number, y2: number, color: RGB, width = 0.75): void {
  page.drawLine({
    start: { x: cx + x1 * s, y: cy + y1 * s },
    end: { x: cx + x2 * s, y: cy + y2 * s },
    color,
    thickness: width,
    lineCap: LineCapStyle.Round,
  });
}

function starPath(cx: number, cy: number, rOut: number, rIn: number, points = 4): string {
  const parts: string[] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = ((90 + i * (180 / points)) * Math.PI) / 180;
    const r = i % 2 === 0 ? rOut : rIn;
    const x = cx + Math.cos(a) * r;
    const y = cy + Math.sin(a) * r;
    parts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${(-y).toFixed(2)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

// --- Векторные иконки (10 пресетов врагов/нейтралов + все 30 классов PF2e) -----------------------

function drawEmblem(page: PDFPage, icon: string, cx: number, cy: number, s: number, accent: RGB): void {
  switch (icon) {
    case 'skull': {
      iconPath(page, cx, cy, s, 'M -1.35 1.65 L -1.55 0.55 C -2.35 0.15 -2.55 -0.85 -2.1 -1.7 C -1.55 -2.75 1.55 -2.75 2.1 -1.7 C 2.55 -0.85 2.35 0.15 1.55 0.55 L 1.35 1.65 L 0.85 2.35 L -0.85 2.35 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      drawIconCircle(page, cx, cy, s, -0.95, 0.45, 0.58, C_INK);
      drawIconCircle(page, cx, cy, s, 0.95, 0.45, 0.58, C_INK);
      iconPath(page, cx, cy, s, 'M 0 0.15 L -0.42 1.05 L 0.42 1.05 Z', { fill: C_INK, stroke: C_INK, width: 0 });
      drawIconLine(page, cx, cy, s, -0.95, -1.55, 0.95, -1.55, C_INK, 0.5);
      for (const tx of [-0.5, 0, 0.5]) drawIconLine(page, cx, cy, s, tx, -1.55, tx, -2.25, C_INK, 0.5);
      return;
    }
    case 'ghoul': {
      iconPath(page, cx, cy, s, 'M 0 -2.55 C 1.1 -2.55 1.85 -1.95 2.0 -1.15 L 2.95 -1.75 L 2.1 -0.1 C 2.1 1.0 1.55 2.15 0 2.5 C -1.55 2.15 -2.1 1.0 -2.1 -0.1 L -2.95 -1.75 L -2.0 -1.15 C -1.85 -1.95 -1.1 -2.55 0 -2.55 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      iconPath(page, cx, cy, s, 'M -0.35 -0.55 L -1.45 -0.95 L -1.15 -0.25 Z', { fill: accent, stroke: accent, width: 0 });
      iconPath(page, cx, cy, s, 'M 0.35 -0.55 L 1.45 -0.95 L 1.15 -0.25 Z', { fill: accent, stroke: accent, width: 0 });
      iconPath(page, cx, cy, s, 'M -1.35 0.55 C -0.5 0.25 0.5 0.25 1.35 0.55 C 1.2 1.85 -1.2 1.85 -1.35 0.55 Z', { fill: C_INK, stroke: C_INK, width: 0.5 });
      iconPath(page, cx, cy, s, 'M -0.95 0.45 L -0.65 1.22 L -0.38 0.42 Z', { fill: C_WHITE, stroke: C_WHITE, width: 0 });
      iconPath(page, cx, cy, s, 'M 0.95 0.45 L 0.65 1.22 L 0.38 0.42 Z', { fill: C_WHITE, stroke: C_WHITE, width: 0 });
      return;
    }
    case 'crown': {
      iconPath(page, cx, cy, s, 'M -2.5 1.35 L -2.9 -1.35 L -1.35 -0.25 L 0 -2.15 L 1.35 -0.25 L 2.9 -1.35 L 2.5 1.35 Z', { fill: hex('#e2b43c'), stroke: C_INK, width: 0.78 });
      page.drawRectangle({ x: cx - 2.5 * s, y: cy - 1.85 * s, width: 5.0 * s, height: 0.65 * s, color: hex('#b8861e'), borderColor: C_INK, borderWidth: 0.7 });
      drawIconCircle(page, cx, cy, s, -2.9, 1.5, 0.34, hex('#e2b43c'), C_INK, 0.6);
      drawIconCircle(page, cx, cy, s, 0, 2.35, 0.38, hex('#e2b43c'), C_INK, 0.6);
      drawIconCircle(page, cx, cy, s, 2.9, 1.5, 0.34, hex('#e2b43c'), C_INK, 0.6);
      drawIconCircle(page, cx, cy, s, 0, -0.5, 0.42, C_CRIMSON);
      return;
    }
    case 'wolf': {
      // Силуэт головы волка / зверя (уши вверх, морда вниз)
      iconPath(page, cx, cy, s, 'M 0 -2.35 L 1.4 -0.9 L 2.2 -2.45 L 2.35 -0.1 L 1.65 1.4 L 0.65 2.25 L -0.65 2.25 L -1.65 1.4 L -2.35 -0.1 L -2.2 -2.45 L -1.4 -0.9 Z', { fill: C_WHITE, stroke: C_INK, width: 0.75 });
      iconPath(page, cx, cy, s, 'M 0 2.0 L 0.6 1.0 L -0.6 1.0 Z', { fill: C_INK, stroke: C_INK, width: 0 });
      drawIconCircle(page, cx, cy, s, -0.85, -0.15, 0.34, accent);
      drawIconCircle(page, cx, cy, s, 0.85, -0.15, 0.34, accent);
      return;
    }
    case 'spider': {
      // Паук (тело + 8 лап)
      drawIconCircle(page, cx, cy, s, 0, -0.55, 1.05, accent, C_INK, 0.65);
      drawIconCircle(page, cx, cy, s, 0, 0.85, 0.62, C_INK);
      for (const side of [-1, 1]) {
        iconPath(page, cx, cy, s, `M ${0.5 * side} -0.3 L ${1.6 * side} -1.1 L ${2.35 * side} -0.6`, { stroke: C_INK, width: 0.65 });
        iconPath(page, cx, cy, s, `M ${0.7 * side} 0.1 L ${1.85 * side} -0.3 L ${2.55 * side} 0.55`, { stroke: C_INK, width: 0.65 });
        iconPath(page, cx, cy, s, `M ${0.75 * side} 0.55 L ${1.9 * side} 0.9 L ${2.45 * side} 1.8`, { stroke: C_INK, width: 0.65 });
        iconPath(page, cx, cy, s, `M ${0.55 * side} 0.95 L ${1.35 * side} 1.75 L ${1.95 * side} 2.3`, { stroke: C_INK, width: 0.65 });
      }
      return;
    }
    case 'blades': {
      // Скрещённые кинжалы / клинки
      iconPath(page, cx, cy, s, 'M -1.85 -1.85 L 1.65 1.9 L 1.85 1.15 L -1.35 -2.1 Z', { fill: C_WHITE, stroke: C_INK, width: 0.68 });
      iconPath(page, cx, cy, s, 'M 1.85 -1.85 L -1.65 1.9 L -1.85 1.15 L 1.35 -2.1 Z', { fill: accent, stroke: C_INK, width: 0.68 });
      drawIconLine(page, cx, cy, s, -1.9, -0.85, -0.85, -1.9, C_INK, 1.0);
      drawIconLine(page, cx, cy, s, 1.9, -0.85, 0.85, -1.9, C_INK, 1.0);
      return;
    }
    case 'staff': {
      // Посох культиста / мага
      drawIconLine(page, cx, cy, s, -0.85, -2.25, 0.85, 1.4, C_INK, 1.1);
      drawIconCircle(page, cx, cy, s, 1.05, 1.55, 0.72, accent, C_INK, 0.65);
      drawIconCircle(page, cx, cy, s, 1.05, 1.55, 0.25, C_WHITE);
      return;
    }
    case 'horns': {
      // Рога демона (рога вверх)
      iconPath(page, cx, cy, s, 'M -0.85 0.35 C -2.15 0.1 -2.45 -1.45 -1.65 -2.4 C -1.45 -1.25 -0.75 -0.75 0 -0.75 C 0.75 -0.75 1.45 -1.25 1.65 -2.4 C 2.45 -1.45 2.15 0.1 0.85 0.35 C 0.4 1.6 -0.4 1.6 -0.85 0.35 Z', { fill: accent, stroke: C_INK, width: 0.72 });
      drawIconCircle(page, cx, cy, s, -0.45, 0.25, 0.26, C_GOLD_LIGHT);
      drawIconCircle(page, cx, cy, s, 0.45, 0.25, 0.26, C_GOLD_LIGHT);
      return;
    }
    case 'shield': {
      // Щит стражника
      iconPath(page, cx, cy, s, 'M -1.75 -1.85 L 1.75 -1.85 L 1.55 0.25 C 1.25 1.4 0.55 1.95 0 2.3 C -0.55 1.95 -1.25 1.4 -1.55 0.25 Z', { fill: accent, stroke: C_INK, width: 0.75 });
      drawIconLine(page, cx, cy, s, 0, -1.6, 0, 1.95, C_WHITE, 0.85);
      drawIconLine(page, cx, cy, s, -1.3, 0.15, 1.3, 0.15, C_WHITE, 0.85);
      return;
    }
    case 'star': {
      iconPath(page, cx, cy, s, starPath(0, 0, 2.25, 0.95, 5), { fill: C_GOLD, stroke: C_INK, width: 0.72 });
      return;
    }
    case 'fighter': {
      iconPath(page, cx, cy, s, 'M -1.5 -1.5 L 1.65 1.65 L 1.35 1.95 L -1.8 -1.2 Z', { fill: C_WHITE, stroke: C_INK, width: 0.65 });
      iconPath(page, cx, cy, s, 'M 1.5 -1.5 L -1.65 1.65 L -1.35 1.95 L 1.8 -1.2 Z', { fill: C_WHITE, stroke: C_INK, width: 0.65 });
      drawIconLine(page, cx, cy, s, -1.55, -0.65, -0.65, -1.55, C_EMERALD, 1.1);
      drawIconLine(page, cx, cy, s, 1.55, -0.65, 0.65, -1.55, C_EMERALD, 1.1);
      return;
    }
    case 'barbarian': {
      page.drawRectangle({ x: cx - 0.24 * s, y: cy - 2.2 * s, width: 0.48 * s, height: 4.35 * s, color: C_EMERALD, borderColor: C_INK, borderWidth: 0.6 });
      iconPath(page, cx, cy, s, 'M 0.2 -0.9 C 1.2 -1.05 1.9 -1.7 2.1 -1.8 C 2.35 -0.85 2.35 -0.1 2.1 0.75 C 1.7 0.55 1.1 0.1 0.2 -0.05 Z', { fill: C_WHITE, stroke: C_INK, width: 0.65 });
      iconPath(page, cx, cy, s, 'M -0.2 -0.9 C -1.2 -1.05 -1.9 -1.7 -2.1 -1.8 C -2.35 -0.85 -2.35 -0.1 -2.1 0.75 C -1.7 0.55 -1.1 0.1 -0.2 -0.05 Z', { fill: C_WHITE, stroke: C_INK, width: 0.65 });
      return;
    }
    case 'champion': {
      iconPath(page, cx, cy, s, 'M -1.85 -1.9 L 1.85 -1.9 L 1.7 0.25 C 1.45 1.45 0.65 2.0 0 2.35 C -0.65 2.0 -1.45 1.45 -1.7 0.25 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      drawIconLine(page, cx, cy, s, 0, -1.65, 0, 1.95, C_EMERALD, 0.9);
      drawIconLine(page, cx, cy, s, -1.45, 0.3, 1.45, 0.3, C_EMERALD, 0.9);
      return;
    }
    case 'monk': {
      page.drawRectangle({ x: cx - 1.45 * s, y: cy - 0.8 * s, width: 2.9 * s, height: 2.15 * s, color: C_WHITE, borderColor: C_INK, borderWidth: 0.7 });
      page.drawRectangle({ x: cx - 1.0 * s, y: cy - 2.05 * s, width: 2.0 * s, height: 1.25 * s, color: C_EMERALD, borderColor: C_INK, borderWidth: 0.7 });
      for (const fx of [-0.72, 0, 0.72]) drawIconLine(page, cx, cy, s, fx, 0.35, fx, 1.35, C_INK, 0.5);
      return;
    }
    case 'rogue': {
      iconPath(page, cx, cy, s, 'M -2.35 -0.85 C -1.3 -1.35 -0.5 -1.15 0 -0.6 C 0.5 -1.15 1.3 -1.35 2.35 -0.85 C 2.4 0.75 1.4 1.25 0.65 0.85 C 0.25 0.6 0.15 0.25 0 0.25 C -0.15 0.25 -0.25 0.6 -0.65 0.85 C -1.4 1.25 -2.4 0.75 -2.35 -0.85 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.7 });
      drawIconCircle(page, cx, cy, s, -1.05, 0, 0.45, C_WHITE, C_INK, 0.5);
      drawIconCircle(page, cx, cy, s, 1.05, 0, 0.45, C_WHITE, C_INK, 0.5);
      return;
    }
    case 'ranger': {
      iconPath(page, cx, cy, s, 'M -0.85 -2.1 C 1.25 -1.1 1.25 1.1 -0.85 2.1', { stroke: C_INK, width: 1.0 });
      drawIconLine(page, cx, cy, s, -0.85, -2.1, -0.85, 2.1, C_INK, 0.55);
      drawIconLine(page, cx, cy, s, -1.6, 0, 1.85, 0, C_EMERALD, 0.9);
      iconPath(page, cx, cy, s, 'M 2.3 0 L 1.4 -0.55 L 1.4 0.55 Z', { fill: C_EMERALD, stroke: C_EMERALD, width: 0 });
      return;
    }
    case 'bard': {
      iconPath(page, cx, cy, s, 'M -1.35 1.8 L 1.35 1.8 C 1.9 0.3 2.2 -1.35 1.45 -1.95 C 1.05 -2.1 1.0 -1.5 1.3 -1.3 C 1.4 -0.4 1.05 0.9 0.55 1.1 L -0.55 1.1 C -1.05 0.9 -1.4 -0.4 -1.3 -1.3 C -1.0 -1.5 -1.05 -2.1 -1.45 -1.95 C -2.2 -1.35 -1.9 0.3 -1.35 1.8 Z', { fill: C_GOLD, stroke: C_INK, width: 0.72 });
      drawIconLine(page, cx, cy, s, -1.25, 1.45, 1.25, 1.45, C_INK, 0.6);
      for (const sx of [-0.5, 0, 0.5]) drawIconLine(page, cx, cy, s, sx, -1.1, sx, 1.45, C_INK, 0.4);
      return;
    }
    case 'cleric': {
      iconPath(page, cx, cy, s, 'M -0.7 -2.0 L 0.7 -2.0 L 0.7 -0.7 L 2.0 -0.7 L 2.0 0.7 L 0.7 0.7 L 0.7 2.0 L -0.7 2.0 L -0.7 0.7 L -2.0 0.7 L -2.0 -0.7 L -0.7 -0.7 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      drawIconCircle(page, cx, cy, s, 0, 0, 0.42, C_EMERALD);
      return;
    }
    case 'druid': {
      iconPath(page, cx, cy, s, 'M 0 -2.3 C 1.3 -1.75 1.5 -0.4 0.85 0.65 C 1.2 1.2 0.75 1.8 0 1.65 C -0.75 1.8 -1.2 1.2 -0.85 0.65 C -1.5 -0.4 -1.3 -1.75 0 -2.3 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.7 });
      drawIconLine(page, cx, cy, s, 0, -2.25, 0, 1.65, C_WHITE, 0.55);
      return;
    }
    case 'wizard': {
      iconPath(page, cx, cy, s, 'M -0.35 2.25 L -0.35 -0.8 C -0.95 -1.35 -0.7 -2.2 0.25 -2.2 C 1.2 -2.2 1.3 -1.05 0.5 -0.85', { stroke: C_INK, width: 0.9 });
      drawIconCircle(page, cx, cy, s, 0.25, 1.45, 0.44, C_GOLD, C_INK, 0.55);
      return;
    }
    case 'sorcerer': {
      iconPath(page, cx, cy, s, 'M 0 -2.3 C 0.85 -1.1 1.95 -0.65 1.8 0.75 C 1.65 1.8 0.85 2.2 0 2.2 C -0.85 2.2 -1.65 1.8 -1.8 0.75 C -1.95 -0.45 -0.85 -1.2 0 -2.3 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.7 });
      iconPath(page, cx, cy, s, 'M 0.1 -0.6 C 0.85 0.2 0.8 1.55 0 1.65 C -0.8 1.55 -0.85 0.35 0.1 -0.6 Z', { fill: C_WHITE, stroke: C_WHITE, width: 0 });
      return;
    }
    case 'witch': {
      iconPath(page, cx, cy, s, 'M 0.7 -1.85 C -0.85 -2.1 -2.0 -0.95 -2.0 0.1 C -2.0 1.15 -0.85 2.15 0.7 1.85 C -0.5 1.45 -0.85 0.7 -0.85 0 C -0.85 -0.7 -0.5 -1.45 0.7 -1.85 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.7 });
      iconPath(page, cx, cy, s, starPath(1.2, 0.9, 0.65, 0.24, 4), { fill: C_GOLD, stroke: C_INK, width: 0.45 });
      return;
    }
    case 'oracle': {
      iconPath(page, cx, cy, s, 'M -2.15 0 C -1.05 -1.45 1.05 -1.45 2.15 0 C 1.05 1.45 -1.05 1.45 -2.15 0 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      drawIconCircle(page, cx, cy, s, 0, 0, 0.72, C_EMERALD, C_INK, 0.55);
      drawIconCircle(page, cx, cy, s, 0, 0, 0.26, C_WHITE);
      return;
    }
    case 'magus': {
      iconPath(page, cx, cy, s, 'M -0.35 0.55 L -0.35 -1.55 L 0 -2.35 L 0.35 -1.55 L 0.35 0.55 Z', { fill: C_WHITE, stroke: C_INK, width: 0.68 });
      page.drawRectangle({ x: cx - 1.15 * s, y: cy - 0.85 * s, width: 2.3 * s, height: 0.35 * s, color: C_EMERALD, borderColor: C_INK, borderWidth: 0.6 });
      page.drawRectangle({ x: cx - 0.24 * s, y: cy - 2.0 * s, width: 0.48 * s, height: 1.15 * s, color: C_EMERALD, borderColor: C_INK, borderWidth: 0.6 });
      iconPath(page, cx, cy, s, starPath(1.25, 1.25, 0.72, 0.26, 4), { fill: C_GOLD, stroke: C_INK, width: 0.45 });
      return;
    }
    case 'kineticist': {
      const parts: string[] = [];
      for (let i = 0; i < 48; i++) {
        const t = i / 47;
        const a = t * Math.PI * 3.4;
        const r = 0.2 + t * 1.9;
        parts.push(`${i === 0 ? 'M' : 'L'} ${(Math.cos(a) * r).toFixed(2)} ${(-Math.sin(a) * r).toFixed(2)}`);
      }
      iconPath(page, cx, cy, s, parts.join(' '), { stroke: C_EMERALD, width: 0.9 });
      drawIconCircle(page, cx, cy, s, 0, 0, 0.44, C_GOLD, C_INK, 0.5);
      return;
    }
    case 'alchemist': {
      iconPath(page, cx, cy, s, 'M -0.55 -2.1 L 0.55 -2.1 L 0.55 -0.65 L 1.85 1.65 C 1.95 2.1 1.65 2.25 0 2.25 C -1.65 2.25 -1.95 2.1 -1.85 1.65 L -0.55 -0.65 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      iconPath(page, cx, cy, s, 'M -0.95 0.35 L 0.95 0.35 L 1.6 1.55 C 1.65 1.9 1.2 2.0 0 2.0 C -1.2 2.0 -1.65 1.9 -1.6 1.55 Z', { fill: C_EMERALD, stroke: C_EMERALD, width: 0 });
      drawIconCircle(page, cx, cy, s, -0.35, -1.15, 0.24, C_WHITE);
      return;
    }
    case 'summoner': {
      drawIconCircle(page, cx, cy, s, -0.75, 0, 1.2, undefined, C_INK, 0.95);
      drawIconCircle(page, cx, cy, s, 0.75, 0, 1.2, undefined, C_EMERALD, 0.95);
      drawIconCircle(page, cx, cy, s, 0, 0, 0.35, C_GOLD, C_INK, 0.5);
      return;
    }
    case 'gunslinger': {
      drawIconCircle(page, cx, cy, s, 0, 0, 1.5, undefined, C_INK, 0.9);
      drawIconCircle(page, cx, cy, s, 0, 0, 0.72, undefined, C_EMERALD, 0.8);
      drawIconLine(page, cx, cy, s, -2.25, 0, -0.85, 0, C_INK, 0.7);
      drawIconLine(page, cx, cy, s, 0.85, 0, 2.25, 0, C_INK, 0.7);
      drawIconLine(page, cx, cy, s, 0, -2.25, 0, -0.85, C_INK, 0.7);
      drawIconLine(page, cx, cy, s, 0, 0.85, 0, 2.25, C_INK, 0.7);
      drawIconCircle(page, cx, cy, s, 0, 0, 0.22, C_EMERALD);
      return;
    }
    case 'swashbuckler': {
      drawIconLine(page, cx, cy, s, -1.65, -1.65, 1.9, 1.9, C_INK, 1.0);
      drawIconLine(page, cx, cy, s, -1.25, -0.3, -0.3, -1.25, C_GOLD, 1.25);
      drawIconCircle(page, cx, cy, s, -1.8, -1.8, 0.32, C_EMERALD, C_INK, 0.5);
      return;
    }
    case 'animal-companion': {
      iconPath(page, cx, cy, s, 'M -1.1 0.55 C -1.45 1.85 -0.45 2.1 0 1.65 C 0.45 2.1 1.45 1.85 1.1 0.55 C 0.95 -0.35 -0.95 -0.35 -1.1 0.55 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.7 });
      for (const [tx, ty, r] of [[-1.5, 0.45, 0.42], [-0.55, 1.35, 0.44], [0.55, 1.35, 0.44], [1.5, 0.45, 0.42]]) {
        drawIconCircle(page, cx, cy, s, tx!, ty!, r!, C_EMERALD, C_INK, 0.6);
      }
      return;
    }
    case 'animist': {
      // Два лика/духа в круге
      drawIconCircle(page, cx, cy, s, 0, 0, 1.65, C_WHITE, C_INK, 0.75);
      iconPath(page, cx, cy, s, 'M 0 -1.65 A 1.65 1.65 0 0 1 0 1.65 C 0.55 1.0 0.55 -1.0 0 -1.65 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.5 });
      drawIconCircle(page, cx, cy, s, -0.55, 0.35, 0.25, C_INK);
      drawIconCircle(page, cx, cy, s, 0.55, -0.35, 0.25, C_WHITE);
      return;
    }
    case 'exemplar': {
      // Сияющий венец/звезда
      iconPath(page, cx, cy, s, starPath(0, 0, 2.25, 0.78, 6), { fill: C_GOLD, stroke: C_INK, width: 0.68 });
      drawIconCircle(page, cx, cy, s, 0, 0, 0.5, C_EMERALD, C_INK, 0.45);
      return;
    }
    case 'guardian': {
      // Башня-щит
      iconPath(page, cx, cy, s, 'M -1.55 2.0 L -1.55 -0.8 L 0 -2.15 L 1.55 -0.8 L 1.55 2.0 L 0.9 2.0 L 0.9 1.35 L 0.35 1.35 L 0.35 2.0 L -0.35 2.0 L -0.35 1.35 L -0.9 1.35 L -0.9 2.0 Z', { fill: C_WHITE, stroke: C_INK, width: 0.72 });
      drawIconCircle(page, cx, cy, s, 0, -0.35, 0.55, C_EMERALD);
      return;
    }
    case 'inventor': {
      // Шестерёнка
      const pts: string[] = [];
      for (let i = 0; i < 16; i++) {
        const a = (i * Math.PI * 2) / 16;
        const r = i % 2 === 0 ? 2.1 : 1.55;
        pts.push(`${i === 0 ? 'M' : 'L'} ${(Math.cos(a) * r).toFixed(2)} ${(-Math.sin(a) * r).toFixed(2)}`);
      }
      pts.push('Z');
      iconPath(page, cx, cy, s, pts.join(' '), { fill: C_GOLD, stroke: C_INK, width: 0.65 });
      drawIconCircle(page, cx, cy, s, 0, 0, 0.78, C_WHITE, C_INK, 0.6);
      return;
    }
    case 'commander': {
      // Знамя / штандарт
      drawIconLine(page, cx, cy, s, -1.15, -2.2, -1.15, 2.2, C_INK, 0.95);
      iconPath(page, cx, cy, s, 'M -1.1 -2.0 L 1.9 -1.25 L 1.1 -0.25 L 1.9 0.75 L -1.1 0.55 Z', { fill: C_EMERALD, stroke: C_INK, width: 0.68 });
      return;
    }
    case 'necromancer': {
      // Череп + зелёное кольцо
      drawIconCircle(page, cx, cy, s, 0, 0, 1.95, undefined, C_EMERALD, 0.75);
      iconPath(page, cx, cy, s, 'M -0.9 1.1 L -1.05 0.35 C -1.55 0.05 -1.65 -0.65 -1.35 -1.2 C -1.0 -1.85 1.0 -1.85 1.35 -1.2 C 1.65 -0.65 1.55 0.05 1.05 0.35 L 0.9 1.1 Z', { fill: C_WHITE, stroke: C_INK, width: 0.62 });
      drawIconCircle(page, cx, cy, s, -0.5, 0.2, 0.3, C_INK);
      drawIconCircle(page, cx, cy, s, 0.5, 0.2, 0.3, C_INK);
      return;
    }
    case 'runesmith': {
      // Руна-ромб
      iconPath(page, cx, cy, s, 'M 0 -2.2 L 1.65 0 L 0 2.2 L -1.65 0 Z', { fill: C_WHITE, stroke: C_INK, width: 0.75 });
      drawIconLine(page, cx, cy, s, 0, -2.1, 0, 2.1, C_EMERALD, 0.8);
      drawIconLine(page, cx, cy, s, -1.1, 0.7, 1.1, -0.7, C_EMERALD, 0.7);
      return;
    }
    case 'investigator': {
      // Лупа
      drawIconCircle(page, cx, cy, s, -0.35, 0.45, 1.25, C_WHITE, C_INK, 0.9);
      drawIconLine(page, cx, cy, s, 0.55, -0.45, 1.9, -1.85, C_EMERALD, 1.45);
      drawIconCircle(page, cx, cy, s, -0.65, 0.8, 0.28, C_GOLD_LIGHT);
      return;
    }
    case 'thaumaturge': {
      // Колокольчик / эзотерический треугольник
      iconPath(page, cx, cy, s, 'M 0 -2.15 L 2.05 1.75 L -2.05 1.75 Z', { fill: C_WHITE, stroke: C_INK, width: 0.75 });
      drawIconCircle(page, cx, cy, s, 0, -0.4, 0.58, C_EMERALD, C_INK, 0.55);
      return;
    }
    case 'psychic': {
      // Разум / волны
      drawIconCircle(page, cx, cy, s, 0, 0, 0.7, C_EMERALD, C_INK, 0.6);
      drawIconCircle(page, cx, cy, s, 0, 0, 1.35, undefined, C_EMERALD, 0.65);
      drawIconCircle(page, cx, cy, s, 0, 0, 2.0, undefined, C_GOLD, 0.6);
      return;
    }
    default: {
      drawIconCircle(page, cx, cy, s, 0, 0, 1.4, accent, C_INK, 0.65);
    }
  }
}

function drawTokenSticker(
  page: PDFPage,
  cx: number,
  cy: number,
  item: AllocatedStickerItem,
  diameterMm: number,
  fontBold: PDFFont,
): void {
  const token = item.token;
  const scale = diameterMm / GEOM_MM.token.diameter;
  const rOuterWhite = GEOM_MM.token.outerWhiteR * scale * MM;
  const rb0 = GEOM_MM.token.outerBlackR[0] * scale * MM;
  const rb1 = GEOM_MM.token.outerBlackR[1] * scale * MM;
  const rc0 = GEOM_MM.token.codeBandR[0] * scale * MM;
  const rc1 = GEOM_MM.token.codeBandR[1] * scale * MM;

  // Белая основа + тонкая линия реза
  page.drawCircle({ x: cx, y: cy, size: rOuterWhite, color: C_WHITE, borderColor: C_CUT, borderWidth: 0.4 });
  // Внешнее чёрное направляющее кольцо
  drawRingSector(page, cx, cy, rb0, rb1, 0, 360, C_BLACK, 48);

  // 16-сегментное кодовое кольцо (строго совпадает с detector.ts и generate-marker-sheet.py)
  for (let k = 0; k < 16; k++) {
    if ((token.bits >>> k) & 1) {
      drawRingSector(page, cx, cy, rc0 - 0.04 * MM, rc1 + 0.06 * MM, -(k + 1) * 22.5 - 0.15, -k * 22.5 + 0.15, C_BLACK, 8);
    }
  }

  const accent = hex(token.accent);
  const rInner = 6.65 * scale * MM;
  const isCrown = token.group === 'crown';
  page.drawCircle({
    x: cx,
    y: cy,
    size: rInner,
    color: isCrown ? C_GOLD_LIGHT : C_WHITE,
    borderColor: accent,
    borderWidth: isCrown ? 1.1 : 0.75,
  });

  if (token.group === 'class') {
    drawEmblem(page, token.icon, cx, cy + 1.2 * scale * MM, 1.42 * scale * MM, accent);
    drawCenteredText(page, token.short, cx, cy - 4.45 * scale * MM, fontBold, 7.6 * scale, C_EMERALD_DARK);
  } else if (isCrown && item.displayNumber === null) {
    drawEmblem(page, 'crown', cx, cy + 0.85 * scale * MM, 1.45 * scale * MM, accent);
    drawCenteredText(page, 'БОСС', cx, cy - 4.3 * scale * MM, fontBold, 6.2 * scale, hex('#7a580e'));
  } else if (item.displayNumber !== null) {
    const numColor = token.group === 'ghoul' ? C_PLUM : token.group === 'skull' ? C_CRIMSON : accent;
    drawCenteredText(page, String(item.displayNumber), cx, cy + 2.55 * scale * MM, fontBold, 8.8 * scale, numColor);
    drawEmblem(page, token.icon, cx, cy - 1.65 * scale * MM, 1.26 * scale * MM, accent);
  } else {
    drawEmblem(page, token.icon, cx, cy + 0.6 * scale * MM, 1.45 * scale * MM, accent);
  }
}

function drawMatrixMarker(page: PDFPage, x: number, y: number, size: number, bits: number, innerN: number): void {
  const grid = innerN + 2;
  const cell = size / grid;
  page.drawRectangle({ x, y, width: size, height: size, color: C_BLACK });
  for (let r = 0; r < innerN; r++) {
    for (let col = 0; col < innerN; col++) {
      if ((bits >>> (r * innerN + col)) & 1) {
        const rx = x + (col + 1) * cell;
        const ry = y + size - (r + 2) * cell;
        page.drawRectangle({ x: rx, y: ry, width: cell + 0.05, height: cell + 0.05, color: C_WHITE });
      }
    }
  }
}

function drawCornerMarker(page: PDFPage, x: number, y: number, corner: CornerDef, fontBold: PDFFont): void {
  const outer = GEOM_MM.corner.outerSize * MM;
  const marker = GEOM_MM.corner.markerSize * MM;
  const pad = (outer - marker) / 2;
  const aimerCol = hex(GEOM_MM.corner.aimerColor);
  const strokeW = GEOM_MM.corner.aimerStrokeMm * MM;
  const aimerLen = GEOM_MM.corner.aimerLengthMm * MM;
  const gap = 1.5 * MM;

  page.drawRectangle({ x, y, width: outer, height: outer, color: C_WHITE, borderColor: C_CUT, borderWidth: 0.45 });
  drawMatrixMarker(page, x + pad, y + pad, marker, corner.bits, 4);

  const label = `${corner.label} · ${corner.title}`;
  if (corner.key === 'TL') {
    const ax = x + gap;
    const ay = y + outer - gap;
    page.drawLine({ start: { x: ax, y: ay - aimerLen }, end: { x: ax, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    page.drawLine({ start: { x: ax, y: ay }, end: { x: ax + aimerLen, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    drawCenteredText(page, label, x + outer / 2, y + 1.9 * MM, fontBold, 6.4, C_EMERALD_DARK);
  } else if (corner.key === 'TR') {
    const ax = x + outer - gap;
    const ay = y + outer - gap;
    page.drawLine({ start: { x: ax - aimerLen, y: ay }, end: { x: ax, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    page.drawLine({ start: { x: ax, y: ay }, end: { x: ax, y: ay - aimerLen }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    drawCenteredText(page, label, x + outer / 2, y + 1.9 * MM, fontBold, 6.4, C_EMERALD_DARK);
  } else if (corner.key === 'BR') {
    const ax = x + outer - gap;
    const ay = y + gap;
    page.drawLine({ start: { x: ax - aimerLen, y: ay }, end: { x: ax, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    page.drawLine({ start: { x: ax, y: ay }, end: { x: ax, y: ay + aimerLen }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    drawCenteredText(page, label, x + outer / 2, y + outer - 4.0 * MM, fontBold, 6.4, C_EMERALD_DARK);
  } else {
    const ax = x + gap;
    const ay = y + gap;
    page.drawLine({ start: { x: ax, y: ay + aimerLen }, end: { x: ax, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    page.drawLine({ start: { x: ax, y: ay }, end: { x: ax + aimerLen, y: ay }, color: aimerCol, thickness: strokeW, lineCap: LineCapStyle.Projecting });
    drawCenteredText(page, label, x + outer / 2, y + outer - 4.0 * MM, fontBold, 6.4, C_EMERALD_DARK);
  }
}

function drawHeroPad(page: PDFPage, x: number, y: number, pad: HeroPadDef, fontBold: PDFFont, fontReg: PDFFont): void {
  const sz = GEOM_MM.heroPad.size * MM;
  const r = GEOM_MM.heroPad.cornerRadius * MM;
  const col = hex(pad.hex);
  const d = `M ${r} 0 L ${sz - r} 0 Q ${sz} 0 ${sz} ${r} L ${sz} ${sz - r} Q ${sz} ${sz} ${sz - r} ${sz} L ${r} ${sz} Q 0 ${sz} 0 ${sz - r} L 0 ${r} Q 0 0 ${r} 0 Z`;
  page.drawSvgPath(d, { x, y: y + sz, color: col, borderColor: C_CUT, borderWidth: 0.45 });
  page.drawCircle({
    x: x + sz / 2,
    y: y + sz / 2,
    size: Math.min(sz / 2 - 0.8 * MM, (GEOM_MM.heroPad.baseCircleDiameter * MM) / 2),
    borderColor: C_WHITE,
    borderOpacity: 0.58,
    borderWidth: 0.6,
    borderDashArray: [2, 2],
  });
  const textCol = pad.key === 'yellow' ? C_INK : C_WHITE;
  drawCenteredText(page, pad.short, x + sz / 2, y + sz / 2 - 1.2 * MM, fontBold, 10.2, textCol);
  drawCenteredText(page, pad.label, x + sz / 2, y + sz / 2 - 4.8 * MM, fontReg, 6.0, textCol);
}

function drawSizeDonut(
  page: PDFPage,
  cx: number,
  cy: number,
  sm: SizeMarkerDef,
  fontBold: PDFFont,
  fontReg: PDFFont,
): void {
  const ring = GEOM_MM.sizeRing;
  const rOutMm = sm.outerDiameterMm / 2;
  const rOut = rOutMm * MM;
  const rHole = (ring.holeDiameter / 2) * MM;
  const accent = sm.size === 3 ? C_GOLD : sm.size === 4 ? C_CRIMSON : C_EMERALD;

  // Белая круглая основа и внешняя линия реза
  page.drawCircle({ x: cx, y: cy, size: rOut, color: C_WHITE, borderColor: C_CUT, borderWidth: 0.45 });

  // Декоративное оформление строго за пределами тихой белой зоны (r >= 23.0 мм) для 3×3 и 4×4
  if (sm.size >= 3) {
    page.drawCircle({
      x: cx,
      y: cy,
      size: 24.4 * MM,
      borderColor: accent,
      borderWidth: 0.85,
      borderOpacity: 0.75,
    });
    page.drawCircle({
      x: cx,
      y: cy,
      size: (rOutMm - 1.3) * MM,
      borderColor: accent,
      borderWidth: 1.0,
    });
    const labelOffsetMm = sm.size === 3 ? 29.8 : 35.8;
    const labelSize = sm.size === 3 ? 12.5 : 15;
    const subSize = sm.size === 3 ? 6.0 : 7.0;
    const titleUpper = sm.title.toUpperCase();
    drawCenteredText(page, sm.label, cx, cy + (labelOffsetMm - 0.8) * MM, fontBold, labelSize, accent);
    drawCenteredText(page, titleUpper, cx, cy + (labelOffsetMm - 3.9) * MM, fontReg, subSize, C_DIM);
    drawCenteredText(page, sm.label, cx, cy - (labelOffsetMm + 2.4) * MM, fontBold, labelSize, accent);
    drawCenteredText(page, titleUpper, cx, cy - (labelOffsetMm - 2.3) * MM, fontReg, subSize, C_DIM);
  } else {
    // Для 2×2 (Ø 48 мм) оставляем тихую белую зону 21.0..22.2 мм абсолютно чистой;
    // аккуратная мелкая подпись идёт по самому внешнему краю r = 22.8 мм.
    drawCenteredText(page, sm.label, cx, cy + 22.15 * MM, fontBold, 4.8, C_DIM);
    drawCenteredText(page, sm.label, cx, cy - 23.45 * MM, fontBold, 4.8, C_DIM);
  }

  // Внутреннее чёрное направляющее кольцо
  drawRingSector(page, cx, cy, ring.innerBlackR[0] * MM, ring.innerBlackR[1] * MM, 0, 360, C_BLACK, 64);

  // 16-сегментное кодовое кольцо (строго совпадает по знаку угла с drawTokenSticker и detector.ts)
  for (let k = 0; k < 16; k++) {
    if ((sm.bits >>> k) & 1) {
      drawRingSector(
        page,
        cx,
        cy,
        (ring.codeBandR[0] - 0.05) * MM,
        (ring.codeBandR[1] + 0.05) * MM,
        -(k + 1) * 22.5 - 0.12,
        -k * 22.5 + 0.12,
        C_BLACK,
        8,
      );
    }
  }

  // Внешнее чёрное направляющее кольцо
  drawRingSector(page, cx, cy, ring.outerBlackR[0] * MM, ring.outerBlackR[1] * MM, 0, 360, C_BLACK, 64);

  // Центральный вырез 25,4 мм под обычный круглый жетон
  page.drawCircle({
    x: cx,
    y: cy,
    size: rHole,
    color: C_WHITE,
    borderColor: C_CUT,
    borderWidth: 0.45,
    borderDashArray: [2.5, 2.5],
  });
  drawCenteredText(page, sm.label, cx, cy + 1.4 * MM, fontBold, 9.0, C_CUT);
  drawCenteredText(page, 'вырез 25 мм', cx, cy - 3.0 * MM, fontReg, 5.4, C_CUT);
}

function drawRuler5cm(page: PDFPage, xRight: number, y: number, fontBold: PDFFont): void {
  const len = 50 * MM;
  const x0 = xRight - len;
  page.drawLine({ start: { x: x0, y }, end: { x: xRight, y }, color: C_INK, thickness: 0.8 });
  for (let i = 0; i <= 10; i++) {
    const tx = x0 + i * 5 * MM;
    const h = i % 2 === 0 ? 3.2 * MM : 1.8 * MM;
    page.drawLine({ start: { x: tx, y }, end: { x: tx, y: y + h }, color: C_INK, thickness: 0.75 });
  }
  drawCenteredText(page, 'Проверка масштаба: ровно 5 см (50 мм)', x0 + len / 2, y - 3.3 * MM, fontBold, 6.6, C_INK);
}

function drawSectionHeader(page: PDFPage, y: number, text: string, rightText: string, fontBold: PDFFont, fontReg: PDFFont): void {
  page.drawLine({ start: { x: MARGIN_X, y: y - 1.3 * MM }, end: { x: 200 * MM, y: y - 1.3 * MM }, color: C_RULE, thickness: 0.6 });
  page.drawText(text, { x: MARGIN_X, y, font: fontBold, size: 8.2, color: C_EMERALD_DARK });
  if (rightText) drawRightText(page, rightText, 200 * MM, y, fontReg, 6.7, C_DIM);
}

/** Собирает печатный PDF A4 (масштаб 1:1) с наклейками-метками для карты Ложи. */
export async function generateMarkerSheetPdf(config: MarkerSheetConfig, fonts: PdfFontsData): Promise<MarkerSheetPdfResult> {
  const allocated = allocateMarkerSheet(config);
  const diameterMm = Math.max(18, Math.min(34, Number(config.diameterMm) || GEOM_MM.token.diameter));
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle('Наклейки-метки для карты Ложи (1:1)');
  pdf.setAuthor('Ложа Путеводителя');

  const fontTitle = await pdf.embedFont(fonts.loraBold, { subset: true });
  const fontReg = await pdf.embedFont(fonts.sansRegular, { subset: true });
  const fontBold = await pdf.embedFont(fonts.sansBold, { subset: true });

  let pageNum = 0;
  let page!: PDFPage;
  let cursorY = 0;

  const cornerSets = Math.max(0, Math.min(10, Math.round(Number(config.cornerSets) || 0)));
  const rings2 = Math.max(0, Math.min(30, Math.round(Number(config.sizeMarkerRings?.[2]) || 0)));
  const rings3 = Math.max(0, Math.min(30, Math.round(Number(config.sizeMarkerRings?.[3]) || 0)));
  const rings4 = Math.max(0, Math.min(30, Math.round(Number(config.sizeMarkerRings?.[4]) || 0)));
  const sizeByVal = new Map<2 | 3 | 4, SizeMarkerDef>(CODEBOOK.sizeMarkers.map((sm) => [sm.size, sm]));
  const sizeStickers: SizeMarkerDef[] = [];
  for (const [sz, count] of [[2, rings2], [3, rings3], [4, rings4]] as const) {
    const def = sizeByVal.get(sz);
    if (!def) continue;
    for (let i = 0; i < count; i++) sizeStickers.push(def);
  }
  const setsWord = (n: number): string => {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return 'комплект';
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'комплекта';
    return 'комплектов';
  };

  const newPage = (): void => {
    pageNum++;
    page = pdf.addPage([PAGE_W, PAGE_H]);
    page.drawText('Наклейки-метки для карты Ложи (1:1)', {
      x: MARGIN_X,
      y: 285.5 * MM,
      font: fontTitle,
      size: 14,
      color: C_EMERALD_DARK,
    });
    page.drawText('Печать в масштабе 100% («Реальный размер», без подгонки по листу) · матовая самоклейка', {
      x: MARGIN_X,
      y: 280.6 * MM,
      font: fontReg,
      size: 7.4,
      color: C_DIM,
    });
    const tierNote =
      allocated.totalUsed === 0
        ? [
            cornerSets > 0 ? `Уголков: ${cornerSets * 4} шт. (${cornerSets} ${setsWord(cornerSets)})` : '',
            config.includeHeroPads ? 'Подложек: 5 шт.' : '',
            sizeStickers.length > 0 ? `Обводок: ${rings2}/${rings3}/${rings4} (${sizeStickers.length} накл.)` : '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Дополнительный лист меток'
        : allocated.exceedsProtected
          ? `Жетонов: ${allocated.totalUsed} (${allocated.protectedUsed} макс. защита + ${allocated.extendedUsed} расш.) · Ø ${diameterMm} мм`
          : `Жетонов: ${allocated.totalUsed} из ${allocated.protectedMax} (макс. защита от бликов) · Ø ${diameterMm} мм`;
    page.drawText(tierNote, {
      x: MARGIN_X,
      y: 277.0 * MM,
      font: fontReg,
      size: 7.2,
      color: allocated.exceedsProtected ? hex('#9a5b08') : C_DIM,
    });
    drawRuler5cm(page, 200 * MM, 282.5 * MM, fontBold);
    cursorY = 270.0 * MM;

    // Короткая памятка внизу каждой страницы
    page.drawLine({ start: { x: MARGIN_X, y: 17.5 * MM }, end: { x: 200 * MM, y: 17.5 * MM }, color: C_RULE, thickness: 0.5 });
    drawCenteredText(
      page,
      '1) Проверь линейку 5 см линейкой.  2) Вырежи по тонкой серой линии.  3) Уголки ВЛ/ВП/НЛ/НП клади зелёным уголком наружу.',
      PAGE_W / 2,
      12.8 * MM,
      fontReg,
      6.4,
      C_DIM,
    );
    drawCenteredText(
      page,
      `4) Лист ${pageNum}. Наклейки на обводки — круглые «бублики» с вырезом 25 мм в центре под жетон; в Ложе доступны режимы «По Ложе» и «По камере».`,
      PAGE_W / 2,
      9.2 * MM,
      fontReg,
      6.4,
      C_DIM,
    );
  };

  const ensureSpace = (neededMm: number): void => {
    if (cursorY - neededMm * MM < 20 * MM) newPage();
  };

  newPage();

  const rawEnemyItems = allocated.items.filter((i) => i.token.group !== 'class');
  const rawClassItems = allocated.items.filter((i) => i.token.group === 'class');
  // Как на эталонном листе: если у врагов остался одиночный «Корона босса» сверх полных рядов,
  // объединяем его в один ряд с первыми классами, чтобы стандартные 35 жетонов ровно легли в 5 рядов на 1 лист A4.
  const stepXMmForPack = diameterMm + 3.0;
  const perRowPack = Math.max(1, Math.floor((190 + 3.0) / stepXMmForPack));
  const crownTail =
    rawEnemyItems.length % perRowPack === 1 &&
    rawEnemyItems.at(-1)?.token.group === 'crown' &&
    rawClassItems.length > 0
      ? rawEnemyItems.at(-1)!
      : null;
  const enemyItems = crownTail ? rawEnemyItems.slice(0, -1) : rawEnemyItems;
  const classItems = crownTail ? [crownTail, ...rawClassItems] : rawClassItems;

  const drawTokenRows = (items: AllocatedStickerItem[], showSubtitle: boolean): void => {
    if (items.length === 0) return;
    const stepXMm = diameterMm + 3.0;
    const perRow = Math.max(1, Math.floor((190 + 3.0) / stepXMm));
    const rowHeightMm = diameterMm + (showSubtitle ? 5.2 : 3.0);
    const totalRowW = Math.min(perRow, items.length) * stepXMm - 3.0;
    const xStart = (210 - totalRowW) / 2;

    for (let i = 0; i < items.length; i += perRow) {
      ensureSpace(rowHeightMm + 0.5);
      const slice = items.slice(i, i + perRow);
      const cy = cursorY - (diameterMm / 2 + 0.8) * MM;
      for (let j = 0; j < slice.length; j++) {
        const it = slice[j]!;
        const cx = (xStart + j * stepXMm + diameterMm / 2) * MM;
        drawTokenSticker(page, cx, cy, it, diameterMm, fontBold);
        if (showSubtitle) {
          const text = it.tier === 'extended' ? `${it.subtitle} *` : it.subtitle;
          drawCenteredText(page, text, cx, cy - (diameterMm / 2 + 2.2) * MM, fontReg, 5.4, C_DIM);
        }
      }
      cursorY -= rowHeightMm * MM;
    }
  };

  if (enemyItems.length > 0) {
    drawSectionHeader(page, cursorY, `Враги и нейтралы (${enemyItems.length} шт.)`, allocated.exceedsProtected ? '* — расширенный диапазон' : 'Постоянные коды — не переклеивать', fontBold, fontReg);
    cursorY -= 2.8 * MM;
    drawTokenRows(enemyItems, enemyItems.some((i) => i.token.group !== 'skull' && i.token.group !== 'ghoul' && i.token.group !== 'crown'));
    cursorY -= 3.2 * MM;
  }

  if (classItems.length > 0) {
    ensureSpace(diameterMm + 10);
    const classTitle = crownTail ? `Корона босса и классы героев (${rawClassItems.length} шт.)` : `Классы героев (${rawClassItems.length} шт.)`;
    drawSectionHeader(page, cursorY, classTitle, 'У каждого класса эмблема и сокращение', fontBold, fontReg);
    cursorY -= 2.8 * MM;
    drawTokenRows(classItems, true);
    cursorY -= 3.2 * MM;
  }

  if (cornerSets > 0) {
    ensureSpace(37);
    const cornerTitle =
      cornerSets === 1
        ? '4 угловые метки карты (30 × 30 мм)'
        : `Угловые метки карты: ${cornerSets} ${setsWord(cornerSets)} (${cornerSets * 4} шт., 30 × 30 мм)`;
    drawSectionHeader(page, cursorY, cornerTitle, 'Лучше наклеить на тонкий картон — зелёным уголком наружу', fontBold, fontReg);
    cursorY -= 3.0 * MM;
    const outer = GEOM_MM.corner.outerSize * MM;
    const gap = 14 * MM;
    const x0 = (PAGE_W - (4 * outer + 3 * gap)) / 2;
    const byKey = new Map(CODEBOOK.corners.map((c) => [c.key, c]));
    for (let s = 0; s < cornerSets; s++) {
      if (s > 0) ensureSpace(34);
      const y0 = cursorY - outer;
      (['TL', 'TR', 'BL', 'BR'] as const).forEach((k, idx) => {
        drawCornerMarker(page, x0 + idx * (outer + gap), y0, byKey.get(k)!, fontBold);
      });
      cursorY = y0 - 4.0 * MM;
    }
    cursorY -= 0.5 * MM;
  }

  if (config.includeHeroPads) {
    ensureSpace(31);
    drawSectionHeader(page, cursorY, '5 цветных подложек для миниатюр героев (24,5 × 24,5 мм)', 'Крепить к дну миньки на «Блю-так» / «Паттафикс»', fontBold, fontReg);
    cursorY -= 3.0 * MM;
    const sz = GEOM_MM.heroPad.size * MM;
    const gap = 9 * MM;
    const x0 = (PAGE_W - (5 * sz + 4 * gap)) / 2;
    const y0 = cursorY - sz;
    CODEBOOK.heroPads.forEach((pad, idx) => {
      drawHeroPad(page, x0 + idx * (sz + gap), y0, pad, fontBold, fontReg);
    });
    cursorY = y0 - 4.5 * MM;
  }

  if (sizeStickers.length > 0) {
    const gapMm = 6.0;
    const maxRowMm = 190.0;
    const rows: SizeMarkerDef[][] = [];
    let currentRow: SizeMarkerDef[] = [];
    let currentWidthMm = 0;
    for (const sm of sizeStickers) {
      const addW = currentRow.length === 0 ? sm.outerDiameterMm : gapMm + sm.outerDiameterMm;
      if (currentRow.length > 0 && currentWidthMm + addW > maxRowMm) {
        rows.push(currentRow);
        currentRow = [sm];
        currentWidthMm = sm.outerDiameterMm;
      } else {
        currentRow.push(sm);
        currentWidthMm += addW;
      }
    }
    if (currentRow.length > 0) rows.push(currentRow);

    const firstRowMax = Math.max(...rows[0]!.map((sm) => sm.outerDiameterMm));
    ensureSpace(firstRowMax + 11);
    drawSectionHeader(
      page,
      cursorY,
      `Кольцевые наклейки на белые обводки (${sizeStickers.length} шт., Ø 48 / 73 / 98 мм)`,
      'Вырез 25 мм в центре под жетон · 1 наклейка на обводку',
      fontBold,
      fontReg,
    );
    cursorY -= 3.5 * MM;

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]!;
      const rowMaxDiaMm = Math.max(...row.map((sm) => sm.outerDiameterMm));
      if (rIdx > 0) ensureSpace(rowMaxDiaMm + 5);
      const rowWmm = row.reduce((s, sm) => s + sm.outerDiameterMm, 0) + (row.length - 1) * gapMm;
      let curXmm = (210 - rowWmm) / 2;
      const cy = cursorY - (rowMaxDiaMm / 2 + 1) * MM;
      for (const sm of row) {
        const cx = (curXmm + sm.outerDiameterMm / 2) * MM;
        drawSizeDonut(page, cx, cy, sm, fontBold, fontReg);
        curXmm += sm.outerDiameterMm + gapMm;
      }
      cursorY -= (rowMaxDiaMm + 6) * MM;
    }
  }

  const bytes = await pdf.save();
  return {
    bytes,
    pageCount: pageNum,
    fileName: 'Nakleyki_metok_A4.pdf',
    allocated,
  };
}
