/**
 * Программный генератор интерактивного A4 PDF («Мой стиль»: Новички и Смешарики)
 * на базе pdf-lib + @pdf-lib/fontkit.
 *
 * Работает идентично (байт-в-байт) на Windows (Electron / Ложа) и Android (Capacitor / Путеискатель),
 * полностью офлайн, без печати браузера и нативных хаков WebView.
 *
 * Поддерживает:
 *  - точную типографику в pt (Lora Bold, DejaVu Sans Condensed, DejaVu Serif Bold Italic для «З»);
 *  - официальные векторные значки действий Pathfinder 2e;
 *  - двухцветные кликабельные плашки-коды со ссылками (GoTo) на карточки справочника;
 *  - интерактивные поля AcroForm с полной поддержкой кириллицы (ОЗ текущие/временные, ОЗ спутника, Состояния);
 *  - кликабельные чекбоксы AcroForm с кастомной отрисовкой (точка в кружке, крестик в квадрате);
 *  - дерево закладок-оглавления PDF Outlines (страницы → разделы → карточки);
 *  - режим сплошного потока карточек (cardSplit = true) и цельных карточек (cardSplit = false).
 */
import fontkit from '@pdf-lib/fontkit';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  TextAlignment,
  appendBezierCurve,
  closePath,
  fill,
  fillAndStroke,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineCap,
  setLineWidth,
  setStrokingColor,
  stroke,
  type PDFFont,
  type PDFOperator,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type { PdfActionGlyph } from '@lodge/core';
import { actionGlyphWidth, drawActionGlyph } from './action-glyphs.ts';
import { assignCardCodes, CARD_GROUP_LEGEND, CARD_GROUP_ORDER, CARD_GROUP_TITLES } from './adapter.ts';
import { ACT_MARKER_PREFIX, createEmphasisEngine, signedPdf, type EmphasisEngine } from './text.ts';
import type {
  AbilityKey,
  CardGroup,
  PdfActionGroup,
  PdfActionRow,
  PdfBuildResult,
  PdfCompanionData,
  PdfFontsData,
  PdfGearItem,
  PdfInfoLine,
  PdfReferenceCard,
  PdfSheetData,
  ProficiencyRank,
  TrackerShape,
} from './types.ts';

// ---------- Геометрия страницы A4 («Компакт») ----------

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 30;
const TOP = 18;
const FOOT_P1 = 36;
const FOOT_OTHER = 28;
const CW = PAGE_W - 2 * M; // 535.28 pt
const GAP = 16.4;
const COL_W = (CW - GAP) / 2; // 259.44 pt
const GAP_P1 = 12;
const COL_W_P1 = (CW - GAP_P1) / 2; // 261.64 pt

// ---------- Палитра ----------

function hexRgb(hex: string): RGB {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

function tintRgb(c: RGB, t: number): RGB {
  return rgb(1 - (1 - c.red) * t, 1 - (1 - c.green) * t, 1 - (1 - c.blue) * t);
}

const C_TEXT = hexRgb('#1F2421');
const C_GREY = hexRgb('#555B53');
const C_RULE = hexRgb('#9DA59A');
const C_SHADE = hexRgb('#E9ECE6');
const C_WHITE = rgb(1, 1, 1);
const C_LEGEND = hexRgb('#B08A2E');

const GROUP_HEX: Record<Exclude<CardGroup, 'З' | 'И'>, [string, string]> = {
  Ф: ['#7D5A8C', '#E9E1EC'],
  Ч: ['#7B5B2E', '#E5DED5'],
  Д: ['#2E6A6A', '#D5E1E1'],
  С: ['#4B5D6B', '#DBDFE1'],
};

const RANK_RU = ['нетренир.', 'обучен', 'эксперт', 'мастер', 'легенда'] as const;
const RANK_LET = ['—', 'О', 'Э', 'М', 'Л'] as const;
const ABIL_RU: Record<AbilityKey, string> = { str: 'Сил', dex: 'Лвк', con: 'Тел', int: 'Инт', wis: 'Мдр', cha: 'Хар' };
const RANK_TITLES: Record<number, string> = {
  0: 'Чары',
  1: '1-й ранг',
  2: '2-й ранг',
  3: '3-й ранг',
  4: '4-й ранг',
  5: '5-й ранг',
  6: '6-й ранг',
  7: '7-й ранг',
  8: '8-й ранг',
  9: '9-й ранг',
  10: '10-й ранг',
  99: 'Фокусные заклинания',
};

const ACT_COLS = [22, 102, 42, 82, 92, 163.28, 32] as const; // sum = 535.28

type PlateSize = 'table' | 'skill' | 'card' | 'legend';
const PLATE_SPECS: Record<PlateSize, { h: number; lw: number; fs: number; padX: number }> = {
  table: { h: 9.2, lw: 11.2, fs: 6.6, padX: 2.6 },
  skill: { h: 9.6, lw: 11.8, fs: 6.9, padX: 2.8 },
  card: { h: 10.6, lw: 13.2, fs: 8.2, padX: 3.2 },
  legend: { h: 7.8, lw: 9.4, fs: 5.9, padX: 0 },
};

// ---------- Векторные примитивы ----------

const KAPPA = 0.5522847498;

function drawRoundedRect(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  opts: { fill?: RGB; stroke?: RGB; lineWidth?: number } = {},
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  const k = rad * KAPPA;
  const ops: PDFOperator[] = [pushGraphicsState()];
  if (opts.fill) ops.push(setFillingColor(opts.fill));
  if (opts.stroke) {
    ops.push(setStrokingColor(opts.stroke));
    ops.push(setLineWidth(opts.lineWidth ?? 0.6));
  }
  ops.push(
    moveTo(x + rad, y),
    lineTo(x + w - rad, y),
    appendBezierCurve(x + w - rad + k, y, x + w, y + rad - k, x + w, y + rad),
    lineTo(x + w, y + h - rad),
    appendBezierCurve(x + w, y + h - rad + k, x + w - rad + k, y + h, x + w - rad, y + h),
    lineTo(x + rad, y + h),
    appendBezierCurve(x + rad - k, y + h, x, y + h - rad + k, x, y + h - rad),
    lineTo(x, y + rad),
    appendBezierCurve(x, y + rad - k, x + rad - k, y, x + rad, y),
    closePath(),
  );
  if (opts.fill && opts.stroke) ops.push(fillAndStroke());
  else if (opts.fill) ops.push(fill());
  else if (opts.stroke) ops.push(stroke());
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

function drawHalfRoundedRect(
  page: PDFPage,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  side: 'left' | 'right',
  fillColor: RGB,
): void {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  const k = rad * KAPPA;
  const ops: PDFOperator[] = [pushGraphicsState(), setFillingColor(fillColor)];
  if (side === 'left') {
    ops.push(
      moveTo(x + rad, y),
      lineTo(x + w, y),
      lineTo(x + w, y + h),
      lineTo(x + rad, y + h),
      appendBezierCurve(x + rad - k, y + h, x, y + h - rad + k, x, y + h - rad),
      lineTo(x, y + rad),
      appendBezierCurve(x, y + rad - k, x + rad - k, y, x + rad, y),
      closePath(),
      fill(),
    );
  } else {
    ops.push(
      moveTo(x, y),
      lineTo(x + w - rad, y),
      appendBezierCurve(x + w - rad + k, y, x + w, y + rad - k, x + w, y + rad),
      lineTo(x + w, y + h - rad),
      appendBezierCurve(x + w, y + h - rad + k, x + w - rad + k, y + h, x + w - rad, y + h),
      lineTo(x, y + h),
      closePath(),
      fill(),
    );
  }
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

function drawCircle(
  page: PDFPage,
  cx: number,
  cy: number,
  r: number,
  opts: { fill?: RGB; stroke?: RGB; lineWidth?: number } = {},
): void {
  const k = r * KAPPA;
  const ops: PDFOperator[] = [pushGraphicsState()];
  if (opts.fill) ops.push(setFillingColor(opts.fill));
  if (opts.stroke) {
    ops.push(setStrokingColor(opts.stroke));
    ops.push(setLineWidth(opts.lineWidth ?? 0.6));
  }
  ops.push(
    moveTo(cx, cy + r),
    appendBezierCurve(cx + k, cy + r, cx + r, cy + k, cx + r, cy),
    appendBezierCurve(cx + r, cy - k, cx + k, cy - r, cx, cy - r),
    appendBezierCurve(cx - k, cy - r, cx - r, cy - k, cx - r, cy),
    appendBezierCurve(cx - r, cy + k, cx - k, cy + r, cx, cy + r),
    closePath(),
  );
  if (opts.fill && opts.stroke) ops.push(fillAndStroke());
  else if (opts.fill) ops.push(fill());
  else if (opts.stroke) ops.push(stroke());
  ops.push(popGraphicsState());
  page.pushOperators(...ops);
}

function drawLine(page: PDFPage, x1: number, y1: number, x2: number, y2: number, color: RGB, width = 0.5): void {
  page.pushOperators(
    pushGraphicsState(),
    setStrokingColor(color),
    setLineWidth(width),
    moveTo(x1, y1),
    lineTo(x2, y2),
    stroke(),
    popGraphicsState(),
  );
}

function drawRectFill(page: PDFPage, x: number, y: number, w: number, h: number, color: RGB): void {
  page.drawRectangle({ x, y, width: w, height: h, color, borderWidth: 0 });
}

// ---------- Rich inline текст (<b>, <i>, [[ACT:...]], [[PLATE:...]]) ----------

type InlineRun =
  | { kind: 'text'; text: string; bold: boolean; italic: boolean; color?: RGB }
  | { kind: 'act'; cost: PdfActionGlyph }
  | { kind: 'plate'; cardKey: string; code: string; size: PlateSize };

interface EmbeddedFonts {
  lora: PDFFont;
  reg: PDFFont;
  bold: PDFFont;
  italic: PDFFont;
  boldItalic: PDFFont;
  serifBI: PDFFont;
  form: PDFFont;
}

function pickFont(fonts: EmbeddedFonts, bold: boolean, italic: boolean): PDFFont {
  if (bold && italic) return fonts.boldItalic;
  if (bold) return fonts.bold;
  if (italic) return fonts.italic;
  return fonts.reg;
}

/** Безопасная ширина строки (заменяет неподдерживаемые символы на пробел/тире). */
function safeText(s: string): string {
  return s
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\u2011/g, '-')
    .replace(/\u2212/g, '−')
    .replace(/\t/g, ' ');
}

function safeWidth(font: PDFFont, text: string, size: number): number {
  try {
    return font.widthOfTextAtSize(text, size);
  } catch {
    let total = 0;
    for (const ch of text) {
      try {
        total += font.widthOfTextAtSize(ch, size);
      } catch {
        total += size * 0.5;
      }
    }
    return total;
  }
}

function safeDrawText(page: PDFPage, text: string, opts: { x: number; y: number; size: number; font: PDFFont; color: RGB }): void {
  const clean = safeText(text);
  if (!clean) return;
  try {
    page.drawText(clean, opts);
  } catch {
    // Отфильтровываем редкие нестандартные эмодзи/символы, отсутствующие в шрифте
    let filtered = '';
    for (const ch of clean) {
      try {
        opts.font.widthOfTextAtSize(ch, opts.size);
        filtered += ch;
      } catch {
        filtered += ' ';
      }
    }
    if (filtered.trim()) page.drawText(filtered, opts);
  }
}

function plateWidth(code: string, size: PlateSize, fonts: EmbeddedFonts): number {
  const spec = PLATE_SPECS[size];
  const numPart = code.slice(1);
  if (!numPart || size === 'legend') return spec.lw;
  const numFs = spec.fs * 0.95;
  const rw = Math.max(spec.lw * 0.72, safeWidth(fonts.bold, numPart, numFs) + spec.padX * 2);
  return spec.lw + rw;
}

function parseRichHtml(
  html: string,
  codes: Record<string, string>,
  defaultBold = false,
  defaultItalic = false,
  plateSize: PlateSize = 'table',
): InlineRun[] {
  const runs: InlineRun[] = [];
  const parts = safeText(html).split(/(<\/?[bi]>|\[\[ACT:(?:1|2|3|1-2|1-3|R|F)\]\]|\[\[PLATE:[^\]]+\]\])/gi);
  let b = defaultBold ? 1 : 0;
  let i = defaultItalic ? 1 : 0;

  for (const part of parts) {
    if (!part) continue;
    const low = part.toLowerCase();
    if (low === '<b>') {
      b++;
      continue;
    }
    if (low === '</b>') {
      b = Math.max(defaultBold ? 1 : 0, b - 1);
      continue;
    }
    if (low === '<i>') {
      i++;
      continue;
    }
    if (low === '</i>') {
      i = Math.max(defaultItalic ? 1 : 0, i - 1);
      continue;
    }
    if (part.startsWith(ACT_MARKER_PREFIX)) {
      const cost = part.slice(ACT_MARKER_PREFIX.length, -2) as PdfActionGlyph;
      runs.push({ kind: 'act', cost });
      continue;
    }
    if (part.startsWith('[[PLATE:')) {
      const key = part.slice(8, -2);
      const code = codes[key];
      if (code) runs.push({ kind: 'plate', cardKey: key, code, size: plateSize });
      continue;
    }
    runs.push({ kind: 'text', text: part, bold: b > 0, italic: i > 0 });
  }
  return runs;
}

interface MeasuredAtom {
  run: InlineRun;
  width: number;
  isSpace: boolean;
}

type WrappedLine = MeasuredAtom[];

function wrapRichRuns(
  runs: InlineRun[],
  maxWidth: number,
  fontSize: number,
  fonts: EmbeddedFonts,
): WrappedLine[] {
  const atoms: MeasuredAtom[] = [];
  const actH = Math.max(6.2, fontSize * 0.9);

  for (const run of runs) {
    if (run.kind === 'act') {
      atoms.push({ run, width: actionGlyphWidth(run.cost, actH) + 1.5, isSpace: false });
      continue;
    }
    if (run.kind === 'plate') {
      atoms.push({ run, width: plateWidth(run.code, run.size, fonts) + 0.2, isSpace: false });
      continue;
    }
    const font = pickFont(fonts, run.bold, run.italic);
    const tokens = run.text.split(/(\s+)/);
    for (const tok of tokens) {
      if (!tok) continue;
      const isSpace = /^\s+$/.test(tok);
      const text = isSpace ? ' ' : tok;
      const w = safeWidth(font, text, fontSize);
      if (!isSpace && w > maxWidth && text.length > 3) {
        // Разбиваем слишком длинное слово, чтобы оно не вылезало за границы ячейки
        let chunk = '';
        for (const ch of text) {
          const next = chunk + ch;
          if (chunk && safeWidth(font, next, fontSize) > maxWidth) {
            atoms.push({
              run: { ...run, text: chunk },
              width: safeWidth(font, chunk, fontSize),
              isSpace: false,
            });
            chunk = ch;
          } else {
            chunk = next;
          }
        }
        if (chunk) {
          atoms.push({
            run: { ...run, text: chunk },
            width: safeWidth(font, chunk, fontSize),
            isSpace: false,
          });
        }
      } else {
        atoms.push({ run: { ...run, text }, width: w, isSpace });
      }
    }
  }

  const lines: WrappedLine[] = [];
  let current: WrappedLine = [];
  let lineW = 0;

  for (const atom of atoms) {
    if (atom.isSpace && current.length === 0) continue;
    if (current.length > 0 && !atom.isSpace && lineW + atom.width > maxWidth + 0.1) {
      while (current.length > 0 && current[current.length - 1]!.isSpace) {
        current.pop();
      }
      lines.push(current);
      current = [atom];
      lineW = atom.width;
    } else {
      current.push(atom);
      lineW += atom.width;
    }
  }
  while (current.length > 0 && current[current.length - 1]!.isSpace) {
    current.pop();
  }
  if (current.length > 0) lines.push(current);
  return lines;
}

// ---------- Записи интерактивности: ссылки, закладки, AcroForm ----------

interface PendingLink {
  pageIndex: number;
  rect: [number, number, number, number];
  targetKey: string;
}

interface BookmarkNode {
  title: string;
  pageIndex: number;
  y: number;
  children: BookmarkNode[];
}

interface PendingTextField {
  name: string;
  pageIndex: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fontSize: number;
  multiline: boolean;
  center: boolean;
}

interface PendingCheckBox {
  name: string;
  pageIndex: number;
  x: number;
  y: number;
  size: number;
  shape: TrackerShape;
}

// ---------- Движок вёрстки PDF ----------

class SheetPdfEngine {
  readonly doc: PDFDocument;
  readonly fonts: EmbeddedFonts;
  readonly data: PdfSheetData;
  readonly acc: RGB;
  readonly accTint25: RGB;
  readonly accTint18: RGB;
  readonly accTint12: RGB;
  readonly emph: EmphasisEngine;
  readonly codes: Record<string, string>;
  readonly cardGroups: Record<CardGroup, PdfReferenceCard[]>;
  readonly presentGroups: CardGroup[];

  pages: PDFPage[] = [];
  pageIndex = 0;
  y = PAGE_H - TOP;

  readonly links: PendingLink[] = [];
  readonly cardDests = new Map<string, { pageIndex: number; y: number }>();
  readonly bookmarks: BookmarkNode[] = [];
  readonly textFields: PendingTextField[] = [];
  readonly checkBoxes: PendingCheckBox[] = [];
  readonly droppedTrackers: string[] = [];
  readonly warnings: string[] = [];
  private cbCounter = 0;
  private fieldCounter = 0;

  constructor(
    doc: PDFDocument,
    fonts: EmbeddedFonts,
    data: PdfSheetData,
    foundryConditions: string[],
  ) {
    this.doc = doc;
    this.fonts = fonts;
    this.data = data;
    this.acc = hexRgb(data.header.accentHex);
    this.accTint25 = tintRgb(this.acc, 0.25);
    this.accTint18 = tintRgb(this.acc, 0.18);
    this.accTint12 = tintRgb(this.acc, 0.12);
    this.emph = createEmphasisEngine(foundryConditions);

    const indexed = assignCardCodes(data.cards);
    this.codes = indexed.codes;
    this.cardGroups = indexed.groups;
    this.presentGroups = indexed.presentGroups;

    this.addPage();
  }

  get page(): PDFPage {
    return this.pages[this.pageIndex]!;
  }

  get bottomLimit(): number {
    return this.pageIndex === 0 ? FOOT_P1 : FOOT_OTHER;
  }

  get remaining(): number {
    return this.y - this.bottomLimit;
  }

  addPage(): PDFPage {
    const p = this.doc.addPage([PAGE_W, PAGE_H]);
    this.pages.push(p);
    this.pageIndex = this.pages.length - 1;
    this.y = PAGE_H - TOP;
    return p;
  }

  ensureSpace(heightNeeded: number): void {
    if (this.remaining < heightNeeded && this.y < PAGE_H - TOP - 2) {
      this.addPage();
    }
  }

  groupColors(g: CardGroup): [RGB, RGB] {
    if (g === 'З' || g === 'И') return [this.acc, this.accTint18];
    const [m, l] = GROUP_HEX[g];
    return [hexRgb(m), hexRgb(l)];
  }

  drawPlate(
    page: PDFPage,
    code: string,
    x: number,
    yBottom: number,
    size: PlateSize,
    cardKey: string | null = null,
    pIdx = this.pageIndex,
  ): number {
    if (!code) return 0;
    const g = code[0] as CardGroup;
    const numPart = code.slice(1);
    const spec = PLATE_SPECS[size];
    const [mainColor, lightColor] = this.groupColors(g);
    const rad = Math.min(1.6, spec.h / 4);
    const totalW = plateWidth(code, size, this.fonts);

    if (!numPart || size === 'legend') {
      drawRoundedRect(page, x, yBottom, spec.lw, spec.h, rad, { fill: mainColor });
    } else {
      const rw = totalW - spec.lw;
      drawHalfRoundedRect(page, x, yBottom, spec.lw, spec.h, rad, 'left', mainColor);
      drawHalfRoundedRect(page, x + spec.lw, yBottom, rw, spec.h, rad, 'right', lightColor);
    }

    // Буква «З» набирается DejaVu Serif Bold Italic, чтобы З4 не путалось с 34
    const letterFont = g === 'З' ? this.fonts.serifBI : this.fonts.bold;
    const lwText = safeWidth(letterFont, g, spec.fs);
    const textBaseY = yBottom + (spec.h - spec.fs * 0.72) / 2 + 0.2;
    safeDrawText(page, g, {
      x: x + (spec.lw - lwText) / 2,
      y: textBaseY,
      size: spec.fs,
      font: letterFont,
      color: C_WHITE,
    });

    if (numPart && size !== 'legend') {
      const rw = totalW - spec.lw;
      const numFs = spec.fs * 0.95;
      const nw = safeWidth(this.fonts.bold, numPart, numFs);
      safeDrawText(page, numPart, {
        x: x + spec.lw + (rw - nw) / 2,
        y: yBottom + (spec.h - numFs * 0.72) / 2 + 0.2,
        size: numFs,
        font: this.fonts.bold,
        color: C_TEXT,
      });
    }

    if (cardKey && size !== 'legend') {
      this.links.push({
        pageIndex: pIdx,
        rect: [x, yBottom, x + totalW, yBottom + spec.h],
        targetKey: cardKey,
      });
    }
    return totalW;
  }

  drawWrappedLines(
    page: PDFPage,
    lines: WrappedLine[],
    x: number,
    yTop: number,
    fontSize: number,
    lineHeight: number,
    defaultColor = C_TEXT,
    pIdx = this.pageIndex,
  ): number {
    const actH = Math.max(6.2, fontSize * 0.9);
    let curY = yTop;
    for (const line of lines) {
      const baseline = curY - fontSize * 0.85;
      let cx = x;
      for (const atom of line) {
        if (atom.run.kind === 'act') {
          drawActionGlyph(page, atom.run.cost, cx, baseline - 0.8, actH, defaultColor);
          cx += atom.width;
        } else if (atom.run.kind === 'plate') {
          const ph = PLATE_SPECS[atom.run.size].h;
          this.drawPlate(page, atom.run.code, cx + 0.1, baseline - (ph - fontSize * 0.72) / 2, atom.run.size, atom.run.cardKey, pIdx);
          cx += atom.width;
        } else {
          const font = pickFont(this.fonts, atom.run.bold, atom.run.italic);
          safeDrawText(page, atom.run.text, {
            x: cx,
            y: baseline,
            size: fontSize,
            font,
            color: atom.run.color ?? defaultColor,
          });
          cx += atom.width;
        }
      }
      curY -= lineHeight;
    }
    return lines.length * lineHeight;
  }

  drawSectionTitle(title: string, x = M, w = CW): void {
    this.ensureSpace(19);
    this.y -= 4;
    const baseY = this.y - 11;
    safeDrawText(this.page, title, {
      x,
      y: baseY,
      size: 12.5,
      font: this.fonts.lora,
      color: C_TEXT,
    });
    drawLine(this.page, x, this.y - 14.2, x + w, this.y - 14.2, this.acc, 1.0);
    this.y -= 17;
  }

  addTrackerBox(page: PDFPage, x: number, yBottom: number, shape: TrackerShape, prefix: string, pIdx = this.pageIndex): void {
    const sz = 8;
    if (shape === 'ci') {
      drawCircle(page, x + sz / 2, yBottom + sz / 2, sz / 2, { stroke: C_TEXT, lineWidth: 0.6 });
    } else {
      drawRoundedRect(page, x, yBottom, sz, sz, 0.8, { stroke: C_TEXT, lineWidth: 0.6 });
    }
    this.checkBoxes.push({
      name: `${prefix}_${++this.cbCounter}`,
      pageIndex: pIdx,
      x,
      y: yBottom,
      size: sz,
      shape,
    });
  }

  addTextFieldBox(
    page: PDFPage,
    x: number,
    yBottom: number,
    w: number,
    h: number,
    name: string,
    fontSize: number,
    multiline = false,
    center = true,
    pIdx = this.pageIndex,
  ): void {
    drawRoundedRect(page, x, yBottom, w, h, 2, { fill: C_WHITE, stroke: C_RULE, lineWidth: 0.6 });
    this.textFields.push({
      name: `${name}_${++this.fieldCounter}`,
      pageIndex: pIdx,
      x: x + 1,
      y: yBottom + 0.6,
      w: w - 2,
      h: h - 1.2,
      fontSize,
      multiline,
      center,
    });
  }

  // ---------- 1. Шапка страницы 1 (46 pt) ----------

  renderHeader(): void {
    const { header } = this.data;
    this.bookmarks.push({ title: 'Стр. 1 — В бою', pageIndex: 0, y: PAGE_H - TOP, children: [] });

    const topY = this.y;
    const circleR = 13;
    const circleCx = M + CW - circleR;
    const circleCy = topY - circleR - 1;
    const leftMaxW = CW - circleR * 2 - 12;

    // Имя (с автоподбором если слишком длинное)
    let nameFs = 24;
    while (nameFs > 16 && safeWidth(this.fonts.lora, header.name, nameFs) > leftMaxW) {
      nameFs -= 1;
    }
    safeDrawText(this.page, header.name, {
      x: M,
      y: topY - 21,
      size: nameFs,
      font: this.fonts.lora,
      color: C_TEXT,
    });

    // Подстрока
    const subText = header.subline.join('  ·  ');
    const subRuns = parseRichHtml(subText, this.codes, false, false);
    const subLines = wrapRichRuns(subRuns, leftMaxW, 9.2, this.fonts).slice(0, 2);
    this.drawWrappedLines(this.page, subLines, M, topY - 25, 9.2, 10.6, C_TEXT);

    const ruleY = subLines.length > 1 ? topY - 47.5 : topY - 40.5;
    drawLine(this.page, M, ruleY, M + leftMaxW + 4, ruleY, this.acc, 1.1);

    // Кружок уровня
    drawCircle(this.page, circleCx, circleCy, circleR, { fill: this.acc });
    const lvlStr = String(header.level);
    const lvlW = safeWidth(this.fonts.lora, lvlStr, 15);
    safeDrawText(this.page, lvlStr, {
      x: circleCx - lvlW / 2,
      y: circleCy - 5.2,
      size: 15,
      font: this.fonts.lora,
      color: C_WHITE,
    });
    const cap = 'уровень';
    const capW = safeWidth(this.fonts.reg, cap, 5.6);
    safeDrawText(this.page, cap, {
      x: circleCx - capW / 2,
      y: circleCy - circleR - 6.8,
      size: 5.6,
      font: this.fonts.reg,
      color: C_GREY,
    });

    this.y = Math.min(topY - 46, ruleY - 5);
  }

  // ---------- 2. Верхний блок: плитка ОЗ + сетка показателей (88 pt) ----------

  renderTopBlock(): void {
    const H = 88;
    const hpW = 190;
    const gap = 8;
    const gridX = M + hpW + gap;
    const gridW = CW - hpW - gap;
    const yBot = this.y - H;

    // Плитка ОЗ
    drawRoundedRect(this.page, M, yBot, hpW, H, 4, { fill: C_SHADE, stroke: C_RULE, lineWidth: 0.6 });
    safeDrawText(this.page, 'ОЗ', { x: M + 9, y: this.y - 12, size: 6.9, font: this.fonts.bold, color: C_GREY });
    const maxHpStr = String(this.data.health.maxHp);
    const maxHpFs = maxHpStr.length >= 3 ? 21 : 25;
    safeDrawText(this.page, maxHpStr, { x: M + 9, y: this.y - 38, size: maxHpFs, font: this.fonts.bold, color: C_TEXT });
    safeDrawText(this.page, 'максимум', { x: M + 9, y: this.y - 47.5, size: 6.6, font: this.fonts.reg, color: C_GREY });

    // Поля ТЕКУЩИЕ и ВРЕМЕННЫЕ
    const f1x = M + 57;
    const f2x = M + 123;
    safeDrawText(this.page, 'ТЕКУЩИЕ', { x: f1x, y: this.y - 12, size: 6.5, font: this.fonts.bold, color: C_GREY });
    this.addTextFieldBox(this.page, f1x, this.y - 47.5, 60, 32, 'hp_cur', 16, false, true);
    safeDrawText(this.page, 'ВРЕМЕННЫЕ', { x: f2x, y: this.y - 12, size: 6.5, font: this.fonts.bold, color: C_GREY });
    this.addTextFieldBox(this.page, f2x, this.y - 47.5, 60, 32, 'hp_tmp', 16, false, true);

    // ПРИ СМЕРТИ и РАНЕН
    const rowBotY = yBot + 9.5;
    safeDrawText(this.page, 'ПРИ СМЕРТИ', { x: M + 8, y: rowBotY + 1.5, size: 6.2, font: this.fonts.bold, color: C_GREY });
    const dyingStartX = M + 53.5;
    const step = this.data.health.dyingMax === 5 ? 9.6 : 10.6;
    for (let i = 0; i < this.data.health.dyingMax; i++) {
      this.addTrackerBox(this.page, dyingStartX + i * step, rowBotY, 'ci', `dying_${i + 1}`);
    }
    const woundedLblX = M + 123.5;
    safeDrawText(this.page, 'РАНЕН', { x: woundedLblX, y: rowBotY + 1.5, size: 6.2, font: this.fonts.bold, color: C_GREY });
    for (let i = 0; i < this.data.health.woundedMax; i++) {
      this.addTrackerBox(this.page, woundedLblX + 27.5 + i * 10.5, rowBotY, 'ci', `wounded_${i + 1}`);
    }

    // Сетка показателей справа
    drawRoundedRect(this.page, gridX, yBot, gridW, H, 4, { stroke: C_RULE, lineWidth: 0.6 });
    const r1H = 32;
    const r2H = 32;
    const r3H = 24;
    const yMid1 = this.y - r1H;
    const yMid2 = yMid1 - r2H;
    const col4W = gridW / 4;

    // Горизонтальные разделители (между строками 1 и 2 — жирная 1.2 pt #1F2421!)
    drawLine(this.page, gridX, yMid1, gridX + gridW, yMid1, C_TEXT, 1.2);
    drawLine(this.page, gridX, yMid2, gridX + gridW, yMid2, C_RULE, 0.5);

    // Вертикальные разделители в строках 1–2
    for (let c = 1; c < 4; c++) {
      drawLine(this.page, gridX + col4W * c, yMid2, gridX + col4W * c, this.y, C_RULE, 0.5);
    }

    const drawStatCell = (col: number, rowTopY: number, label: string, numStr: string, noteStr: string): void => {
      const cx = gridX + col * col4W + 5.5;
      const cellMaxW = col4W - 10;
      safeDrawText(this.page, label, { x: cx, y: rowTopY - 10, size: 6.6, font: this.fonts.bold, color: C_GREY });
      let fs = 12.5;
      while (fs > 8.5 && safeWidth(this.fonts.bold, numStr, fs) > cellMaxW) fs -= 0.5;
      safeDrawText(this.page, numStr, { x: cx, y: rowTopY - 25.5, size: fs, font: this.fonts.bold, color: C_TEXT });
      if (noteStr) {
        const nw = safeWidth(this.fonts.bold, numStr, fs);
        const rem = cellMaxW - nw - 3;
        if (rem >= 18) {
          let clipped = noteStr;
          while (clipped.length > 2 && safeWidth(this.fonts.reg, clipped, 6.4) > rem) {
            clipped = `${clipped.slice(0, -2)}…`;
          }
          safeDrawText(this.page, clipped, { x: cx + nw + 3, y: rowTopY - 25.2, size: 6.4, font: this.fonts.reg, color: C_GREY });
        }
      }
    };

    const st = this.data.stats;
    drawStatCell(0, this.y, 'КБ', String(st.ac), st.acNote);
    drawStatCell(1, this.y, 'ВОСПРИЯТИЕ', signedPdf(st.perception), RANK_RU[st.perceptionRank]);
    drawStatCell(2, this.y, 'СКОРОСТЬ', `${st.speedFeet} фт`, st.speedNote ?? `${Math.floor(st.speedFeet / 5)} кл.`);

    // Ячейка 4 строки 1: КС КЛАССА (1–2 строки)
    {
      const cx = gridX + 3 * col4W + 5.5;
      const cw = col4W - 10;
      safeDrawText(this.page, 'КС КЛАССА', { x: cx, y: this.y - 10, size: 6.6, font: this.fonts.bold, color: C_GREY });
      const dcs = st.classDcs.slice(0, 2);
      dcs.forEach((d, idx) => {
        const ry = dcs.length === 1 ? this.y - 24 : this.y - 19 - idx * 9.5;
        const valStr = String(d.value);
        const vw = safeWidth(this.fonts.bold, valStr, 9.5);
        let lbl = d.label;
        while (lbl.length > 2 && safeWidth(this.fonts.reg, lbl, 6.6) > cw - vw - 3) lbl = `${lbl.slice(0, -2)}…`;
        safeDrawText(this.page, lbl, { x: cx, y: ry, size: 6.6, font: this.fonts.reg, color: C_GREY });
        safeDrawText(this.page, valStr, { x: cx + cw - vw, y: ry - 0.5, size: 9.5, font: this.fonts.bold, color: C_TEXT });
      });
    }

    // Строка 2: Спасброски + 4-я ячейка
    drawStatCell(0, yMid1, 'СТОЙКОСТЬ', signedPdf(st.saves.fort.value), st.saves.fort.note ?? RANK_RU[st.saves.fort.rank]);
    drawStatCell(1, yMid1, 'РЕФЛЕКС', signedPdf(st.saves.ref.value), st.saves.ref.note ?? RANK_RU[st.saves.ref.rank]);
    drawStatCell(2, yMid1, 'ВОЛЯ', signedPdf(st.saves.will.value), st.saves.will.note ?? RANK_RU[st.saves.will.rank]);
    drawStatCell(3, yMid1, st.fourthCell.label, st.fourthCell.value, st.fourthCell.note ?? '');

    // Строка 3: 6 атрибутов
    const col6W = gridW / 6;
    const abOrder: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
    abOrder.forEach((k, idx) => {
      const cx = gridX + idx * col6W;
      if (idx > 0) drawLine(this.page, cx, yBot, cx, yMid2, C_RULE, 0.5);
      const valStr = signedPdf(st.abilities[k]);
      const vw = safeWidth(this.fonts.bold, valStr, 10.2);
      safeDrawText(this.page, ABIL_RU[k].toUpperCase(), { x: cx + 5.5, y: yBot + 8.5, size: 6.5, font: this.fonts.bold, color: C_GREY });
      safeDrawText(this.page, valStr, { x: cx + col6W - 5.5 - vw, y: yBot + 8, size: 10.2, font: this.fonts.bold, color: C_TEXT });
    });

    this.y = yBot - 4;
  }

  // ---------- 3. Навыки (3 колонки сверху вниз) ----------

  renderSkills(): void {
    this.drawSectionTitle('Навыки');
    const skills = this.data.skills;
    const perCol = Math.ceil(skills.length / 3);
    const colGap = 6;
    const colW = (CW - colGap * 2) / 3;
    const rowH = 14.5;
    const totalH = perCol * rowH;

    this.ensureSpace(totalH + 4);
    const startY = this.y;

    for (let c = 0; c < 3; c++) {
      const slice = skills.slice(c * perCol, (c + 1) * perCol);
      const colX = M + c * (colW + colGap);
      slice.forEach((sk, rowIdx) => {
        const ryTop = startY - rowIdx * rowH;
        const ryBot = ryTop - rowH;
        if (rowIdx % 2 === 0) {
          drawRectFill(this.page, colX, ryBot, colW, rowH, C_SHADE);
        }

        // Кружок ранга
        const badgeCx = colX + 7.5;
        const badgeCy = ryBot + rowH / 2;
        const r = 5.1;
        const letStr = RANK_LET[sk.rank];
        if (sk.rank === 0) {
          const w = safeWidth(this.fonts.reg, letStr, 7.8);
          safeDrawText(this.page, letStr, { x: badgeCx - w / 2, y: badgeCy - 2.6, size: 7.8, font: this.fonts.reg, color: C_GREY });
        } else {
          const fillCol = sk.rank === 1 ? C_WHITE : sk.rank === 2 ? this.acc : sk.rank === 3 ? C_TEXT : C_LEGEND;
          const strokeCol = sk.rank === 1 ? this.acc : undefined;
          const textCol = sk.rank === 1 ? this.acc : C_WHITE;
          drawCircle(this.page, badgeCx, badgeCy, r, { fill: fillCol, stroke: strokeCol, lineWidth: 0.7 });
          const w = safeWidth(this.fonts.bold, letStr, 6.8);
          safeDrawText(this.page, letStr, { x: badgeCx - w / 2, y: badgeCy - 2.4, size: 6.8, font: this.fonts.bold, color: textCol });
        }

        // Бонус справа
        const font = sk.rank > 0 ? this.fonts.bold : this.fonts.reg;
        const color = sk.rank > 0 ? C_TEXT : C_GREY;
        const bonusStr = signedPdf(sk.total);
        const bw = safeWidth(font, bonusStr, 8.8);
        const bonusX = colX + colW - 3.5 - bw;
        safeDrawText(this.page, bonusStr, { x: bonusX, y: ryBot + 4.1, size: 8.8, font, color });

        // Плашка карточки (если есть)
        let rightLimit = bonusX - 4;
        const code = sk.cardKey ? this.codes[sk.cardKey] : undefined;
        if (code && sk.cardKey) {
          const pw = plateWidth(code, 'skill', this.fonts);
          const px = bonusX - 4 - pw;
          this.drawPlate(this.page, code, px, ryBot + (rowH - PLATE_SPECS.skill.h) / 2, 'skill', sk.cardKey);
          rightLimit = px - 3;
        }

        // Название навыка + (Атр)
        const nameX = colX + 15.5;
        const maxNameW = rightLimit - nameX;
        let label = `${sk.name} (${ABIL_RU[sk.ability]})`;
        while (label.length > 4 && safeWidth(font, label, 8.6) > maxNameW) {
          label = `${label.slice(0, -2)}…`;
        }
        safeDrawText(this.page, label, { x: nameX, y: ryBot + 4.1, size: 8.6, font, color });
      });
    }

    this.y = startY - totalH - 4;
  }

  // ---------- 4. Трекеры ресурсов + поле «Состояния» ----------

  renderTrackers(): void {
    const padX = 7;
    const innerW = CW - padX * 2;
    const itemGap = 10;
    const boxSize = 8;
    const boxStep = 10.5;
    const labelFs = 6.6;
    const rowH = 13.5;

    interface PlacedTracker {
      label: string;
      count: number;
      shape: TrackerShape;
      width: number;
    }

    const measureItem = (label: string, count: number): number => {
      const lw = safeWidth(this.fonts.bold, label, labelFs);
      const boxesW = count > 0 ? (count - 1) * boxStep + boxSize : 0;
      return lw + 3.5 + boxesW;
    };

    const rows: PlacedTracker[][] = [[]];
    let curW = 0;

    for (const tr of this.data.trackers) {
      const w = measureItem(tr.label, tr.count);
      const need = (curW > 0 ? itemGap : 0) + w;
      if (tr.category === 'cons') {
        // Расходники НИКОГДА не открывают новую строку трекеров
        if (curW + need <= innerW + 0.5) {
          rows[rows.length - 1]!.push({ label: tr.label, count: tr.count, shape: tr.shape, width: w });
          curW += need;
        } else {
          this.droppedTrackers.push(tr.label);
        }
      } else {
        if (curW > 0 && curW + need > innerW + 0.5) {
          rows.push([{ label: tr.label, count: tr.count, shape: tr.shape, width: w }]);
          curW = w;
        } else {
          rows[rows.length - 1]!.push({ label: tr.label, count: tr.count, shape: tr.shape, width: w });
          curW += need;
        }
      }
    }

    const nonEmptyRows = rows.filter((r) => r.length > 0);
    const condH = 26;
    const totalH = 5 + nonEmptyRows.length * rowH + 4 + condH + 5;
    this.ensureSpace(totalH + 4);

    const yBot = this.y - totalH;
    drawRoundedRect(this.page, M, yBot, CW, totalH, 4, { fill: C_SHADE });

    let ry = this.y - 5;
    for (const row of nonEmptyRows) {
      let cx = M + padX;
      const boxY = ry - 10.5;
      for (const item of row) {
        safeDrawText(this.page, item.label, { x: cx, y: boxY + 1.6, size: labelFs, font: this.fonts.bold, color: C_GREY });
        const lw = safeWidth(this.fonts.bold, item.label, labelFs);
        let bx = cx + lw + 3.5;
        for (let i = 0; i < item.count; i++) {
          this.addTrackerBox(this.page, bx, boxY, item.shape, `tr_${item.label.slice(0, 6)}_${i}`);
          bx += boxStep;
        }
        cx += item.width + itemGap;
      }
      ry -= rowH;
    }

    // Поле «СОСТОЯНИЯ» (многострочное, 2 строки текста 8 pt)
    const condLbl = 'СОСТОЯНИЯ';
    const condLblW = safeWidth(this.fonts.bold, condLbl, 6.6);
    const condY = yBot + 5;
    safeDrawText(this.page, condLbl, { x: M + padX, y: condY + condH - 9, size: 6.6, font: this.fonts.bold, color: C_GREY });
    this.addTextFieldBox(this.page, M + padX + condLblW + 5, condY, innerW - condLblW - 5, condH, 'conditions', 8, true, false);

    this.y = yBot - 4;
  }

  // ---------- 5. Таблицы действий и заклинаний ----------

  renderActionTable(
    sectionTitle: string | null,
    groups: PdfActionGroup[],
    pointerText: string | null = null,
  ): void {
    if (!groups.length) return;
    const colHeaders = ['', 'НАЗВАНИЕ', 'ВИД', 'ДИСТАНЦИЯ И ЦЕЛИ', 'ПРОВЕРКА', 'ЭФФЕКТ', 'КАРТ.'];
    const headH = 12;
    const grpH = 13;

    const measureRow = (r: PdfActionRow): {
      h: number;
      nameLines: WrappedLine[];
      kindLines: WrappedLine[];
      rangeLines: WrappedLine[];
      checkLines: WrappedLine[];
      effLines: WrappedLine[];
    } => {
      const nameLines = wrapRichRuns(parseRichHtml(r.name, this.codes, true, false), ACT_COLS[1] - 4, 8.3, this.fonts);
      const kindLines = wrapRichRuns(parseRichHtml(r.kind, this.codes, false, false), ACT_COLS[2] - 4, 7.3, this.fonts);
      const rangeLines = wrapRichRuns(parseRichHtml(this.emph.apply(r.rangeAndTargets), this.codes, false, false), ACT_COLS[3] - 4, 8.2, this.fonts);
      const checkHtml = r.check === '—' ? '—' : this.emph.apply(r.check);
      const checkLines = wrapRichRuns(parseRichHtml(checkHtml, this.codes, r.check !== '—', false), ACT_COLS[4] - 4, 8.2, this.fonts);
      const effLines = wrapRichRuns(parseRichHtml(this.emph.apply(r.effect), this.codes, false, false), ACT_COLS[5] - 4, 8.2, this.fonts);
      const h = Math.max(
        13.2,
        Math.max(
          nameLines.length * 10.2,
          kindLines.length * 9.2,
          rangeLines.length * 10.2,
          checkLines.length * 10.2,
          effLines.length * 10.2,
        ) + 3.4,
      );
      return { h, nameLines, kindLines, rangeLines, checkLines, effLines };
    };

    const drawTableHeader = (): void => {
      let cx = M;
      const yBase = this.y - 8.5;
      colHeaders.forEach((lbl, idx) => {
        if (lbl) safeDrawText(this.page, lbl, { x: cx + 2, y: yBase, size: 6.8, font: this.fonts.bold, color: C_GREY });
        cx += ACT_COLS[idx]!;
      });
      drawLine(this.page, M, this.y - headH, M + CW, this.y - headH, C_RULE, 0.5);
      this.y -= headH;
    };

    const drawGroupBar = (grp: PdfActionGroup): void => {
      drawRectFill(this.page, M, this.y - grpH, CW, grpH, this.accTint25);
      let gx = M + 3;
      if (grp.icon) {
        const gw = drawActionGlyph(this.page, grp.icon, gx, this.y - grpH + 2.6, 7.6, C_TEXT);
        gx += gw + 4;
      }
      safeDrawText(this.page, grp.title.toUpperCase(), {
        x: gx,
        y: this.y - grpH + 3.8,
        size: 7.4,
        font: this.fonts.bold,
        color: C_TEXT,
      });
      this.y -= grpH;
    };

    // Гарантируем, что заголовок раздела + шапка таблицы + первая группа + первая строка не оторвутся друг от друга
    const firstGrp = groups[0]!;
    const firstRowH = firstGrp.rows[0] ? measureRow(firstGrp.rows[0]).h : 14;
    const minStartH = (sectionTitle ? 20 : 0) + headH + grpH + firstRowH;
    this.ensureSpace(minStartH);
    if (sectionTitle) this.drawSectionTitle(sectionTitle);
    drawTableHeader();

    let stripe = 0;
    for (const grp of groups) {
      if (!grp.rows.length) continue;
      const firstInGrpH = measureRow(grp.rows[0]!).h;
      if (this.remaining < grpH + firstInGrpH) {
        this.addPage();
        drawTableHeader();
      }
      drawGroupBar(grp);

      for (const r of grp.rows) {
        const m = measureRow(r);
        if (this.remaining < m.h) {
          this.addPage();
          drawTableHeader();
          drawGroupBar(grp);
        }
        const yBot = this.y - m.h;
        if (stripe++ % 2 === 1) {
          drawRectFill(this.page, M, yBot, CW, m.h, C_SHADE);
        }

        let cx = M;
        const padTop = 2.0;
        // 0: Значок
        if (r.cost) {
          const gw = actionGlyphWidth(r.cost, 7.6);
          const scaleH = gw > ACT_COLS[0] - 3 ? 7.6 * ((ACT_COLS[0] - 3) / gw) : 7.6;
          drawActionGlyph(this.page, r.cost, cx + 2, this.y - padTop - scaleH - 0.5, scaleH, C_TEXT);
        }
        cx += ACT_COLS[0];
        // 1: Название
        this.drawWrappedLines(this.page, m.nameLines, cx + 2, this.y - padTop, 8.3, 10.2, C_TEXT);
        cx += ACT_COLS[1];
        // 2: Вид
        this.drawWrappedLines(this.page, m.kindLines, cx + 2, this.y - padTop, 7.3, 9.2, C_GREY);
        cx += ACT_COLS[2];
        // 3: Дистанция и цели
        this.drawWrappedLines(this.page, m.rangeLines, cx + 2, this.y - padTop, 8.2, 10.2, C_TEXT);
        cx += ACT_COLS[3];
        // 4: Проверка
        this.drawWrappedLines(this.page, m.checkLines, cx + 2, this.y - padTop, 8.2, 10.2, C_TEXT);
        cx += ACT_COLS[4];
        // 5: Эффект
        this.drawWrappedLines(this.page, m.effLines, cx + 2, this.y - padTop, 8.2, 10.2, C_TEXT);
        cx += ACT_COLS[5];
        // 6: Плашка-код
        const code = r.cardKey ? this.codes[r.cardKey] : undefined;
        if (code && r.cardKey) {
          this.drawPlate(this.page, code, cx + 2, this.y - padTop - PLATE_SPECS.table.h - 0.2, 'table', r.cardKey);
        }

        this.y = yBot;
      }
    }

    if (pointerText) {
      const ptrH = 13.5;
      this.ensureSpace(ptrH + 2);
      drawRectFill(this.page, M, this.y - ptrH, CW, ptrH, C_SHADE);
      safeDrawText(this.page, pointerText.toUpperCase(), {
        x: M + 4,
        y: this.y - ptrH + 4,
        size: 6.8,
        font: this.fonts.bold,
        color: C_GREY,
      });
      this.y -= ptrH + 3;
    } else {
      this.y -= 3;
    }
  }

  // ---------- 6. Мини-блок спутника (фамильяр) и расширенный блок боевого спутника ----------

  measureCompanionHeight(comp: PdfCompanionData, width: number): number {
    let h = 17 + 52 + 6; // title + stats row + gap
    for (const ln of comp.lines) {
      const html = this.infoLineToHtml(ln);
      const lines = wrapRichRuns(parseRichHtml(html, this.codes, false, false, 'table'), width, 8.2, this.fonts);
      h += Math.max(1, lines.length) * 10.2 + 1.5;
    }
    if (comp.mode === 'combat' && comp.strikes.length > 0) {
      h += 14 + comp.strikes.length * 16;
    }
    return h;
  }

  infoLineToHtml(ln: PdfInfoLine): string {
    const valHtml =
      typeof ln.value === 'string'
        ? this.emph.apply(ln.value)
        : ln.value
            .map((it) => {
              const plate = it.cardKey && this.codes[it.cardKey] ? ` [[PLATE:${it.cardKey}]]` : '';
              return `${this.emph.apply(it.text)}${plate}`;
            })
            .join(', ');
    return `<b>${ln.label}</b> ${valHtml}`;
  }

  drawCompanionAt(comp: PdfCompanionData, x: number, yTop: number, w: number, pIdx = this.pageIndex): number {
    const p = this.pages[pIdx]!;
    let curY = yTop;

    // Заголовок
    safeDrawText(p, comp.title, { x, y: curY - 11, size: 11.5, font: this.fonts.lora, color: C_TEXT });
    drawLine(p, x, curY - 14, x + w, curY - 14, this.acc, 0.9);
    curY -= 17;

    // Стат-блок (52 pt)
    const boxH = 52;
    const hpW = comp.sharedHp ? 88 : 82;
    const gap = 6;
    const gX = x + hpW + gap;
    const gW = w - hpW - gap;
    const yBot = curY - boxH;

    drawRoundedRect(p, x, yBot, hpW, boxH, 4, { fill: C_SHADE, stroke: C_RULE, lineWidth: 0.6 });
    safeDrawText(p, 'ОЗ', { x: x + 6, y: curY - 10, size: 6.2, font: this.fonts.bold, color: C_GREY });
    if (comp.sharedHp) {
      safeDrawText(p, 'ОБЩИЕ', { x: x + 6, y: curY - 27, size: 11, font: this.fonts.bold, color: C_TEXT });
      safeDrawText(p, 'с хозяином', { x: x + 6, y: curY - 38, size: 6.8, font: this.fonts.reg, color: C_GREY });
    } else {
      safeDrawText(p, String(comp.maxHp), { x: x + 6, y: curY - 29, size: 17, font: this.fonts.bold, color: C_TEXT });
      safeDrawText(p, 'максимум', { x: x + 6, y: curY - 38.5, size: 6.2, font: this.fonts.reg, color: C_GREY });
      safeDrawText(p, 'ТЕКУЩИЕ', { x: x + 40, y: curY - 10, size: 5.8, font: this.fonts.bold, color: C_GREY });
      this.addTextFieldBox(p, x + 40, yBot + 6, 37, 28, 'comp_hp', 12.5, false, true, pIdx);
    }

    // Сетка 4×2
    drawRoundedRect(p, gX, yBot, gW, boxH, 4, { stroke: C_RULE, lineWidth: 0.6 });
    const cw = gW / 4;
    const rh = boxH / 2;
    drawLine(p, gX, yBot + rh, gX + gW, yBot + rh, C_RULE, 0.5);
    for (let c = 1; c < 4; c++) drawLine(p, gX + c * cw, yBot, gX + c * cw, curY, C_RULE, 0.5);
    comp.stats.slice(0, 8).forEach((cell, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const cellX = gX + col * cw + 4;
      const cellTop = curY - row * rh;
      safeDrawText(p, cell.label, { x: cellX, y: cellTop - 8.5, size: 5.8, font: this.fonts.bold, color: C_GREY });
      let fs = 10.5;
      while (fs > 7.5 && safeWidth(this.fonts.bold, cell.value, fs) > cw - 7) fs -= 0.5;
      safeDrawText(p, cell.value, { x: cellX, y: cellTop - 21, size: fs, font: this.fonts.bold, color: C_TEXT });
    });

    curY = yBot - 4;
    for (const ln of comp.lines) {
      const html = this.infoLineToHtml(ln);
      const lines = wrapRichRuns(parseRichHtml(html, this.codes, false, false, 'table'), w, 8.2, this.fonts);
      curY -= this.drawWrappedLines(p, lines, x, curY, 8.2, 10.2, C_TEXT, pIdx) + 1.5;
    }

    // Удары боевого спутника (зверь / конструкт / эйдолон)
    if (comp.mode === 'combat' && comp.strikes.length > 0) {
      curY -= 2;
      safeDrawText(p, 'УДАРЫ СПУТНИКА', { x, y: curY - 8, size: 6.8, font: this.fonts.bold, color: C_GREY });
      drawLine(p, x, curY - 10.5, x + w, curY - 10.5, C_RULE, 0.5);
      curY -= 12;
      comp.strikes.forEach((st, idx) => {
        const lineHtml = `[[ACT:1]] <b>${st.name}</b>  <b>${st.check}</b> — ${this.emph.apply(st.effect)}`;
        const lines = wrapRichRuns(parseRichHtml(lineHtml, this.codes, false, false, 'table'), w - 4, 8.2, this.fonts);
        const lh = lines.length * 10.2 + 2.6;
        if (idx % 2 === 1) drawRectFill(p, x, curY - lh, w, lh, C_SHADE);
        this.drawWrappedLines(p, lines, x + 2, curY - 1.5, 8.2, 10.2, C_TEXT, pIdx);
        curY -= lh;
      });
    }

    return yTop - curY;
  }

  // ---------- 7. Низ стр. 1: Снаряжение + Вес/деньги/владение (+ Фамильяр если влезает) ----------

  renderBottomBlock(): { placedFamiliarIds: Set<number> } {
    const placedFamiliarIds = new Set<number>();
    const colW = COL_W_P1;
    const gearCols = [colW - 44 - 30 - 30, 44, 30, 30] as const;

    const measureGearTable = (rows: PdfGearItem[]): number => {
      let h = 17 + 11;
      for (const r of rows) {
        const nLines = wrapRichRuns(parseRichHtml(r.name, this.codes), gearCols[0] - 4, 8.2, this.fonts);
        h += Math.max(12.2, nLines.length * 10 + 2.4);
      }
      return h;
    };

    const rightLines: PdfInfoLine[] = [
      { label: 'Вес:', value: `${this.data.bulkCurrent} из ${this.data.bulkLimit}` },
      {
        label: 'Богатство:',
        value: [
          this.data.coins.pp ? `${this.data.coins.pp} пм` : null,
          `${this.data.coins.gp} зм`,
          `${this.data.coins.sp} см`,
          `${this.data.coins.cp} мм`,
        ]
          .filter(Boolean)
          .join(', '),
      },
      { label: 'Языки:', value: `${this.data.languages} · <b>Чувства:</b> ${this.data.senses}` },
      ...this.data.proficiencies,
      ...this.data.infoLines,
    ];

    const measureRight = (): number => {
      let h = 17;
      for (const ln of rightLines) {
        const lines = wrapRichRuns(parseRichHtml(this.infoLineToHtml(ln), this.codes), colW, 8.2, this.fonts);
        h += Math.max(1, lines.length) * 10.2 + 1.6;
      }
      return h;
    };

    const leftH = measureGearTable(this.data.gearBrief);
    let rightH = measureRight();
    const baseBlockH = Math.max(leftH, rightH);

    // Проверяем, влезает ли фамильяр в правую нижнюю колонку без выталкивания блока со стр. 1
    const familiarIdx = this.data.companions.findIndex((c) => c.mode === 'familiar');
    let familiarOnRight: PdfCompanionData | null = null;
    if (familiarIdx >= 0) {
      const fam = this.data.companions[familiarIdx]!;
      const famH = this.measureCompanionHeight(fam, colW) + 6;
      const neededWithFam = Math.max(leftH, rightH + famH);
      const baseFitsHere = this.remaining >= baseBlockH + 2;
      const withFamFitsHere = this.remaining >= neededWithFam + 2;
      if (withFamFitsHere || (!baseFitsHere && PAGE_H - TOP - FOOT_OTHER >= neededWithFam + 4)) {
        familiarOnRight = fam;
        rightH += famH;
        placedFamiliarIds.add(familiarIdx);
      }
    }

    const blockH = Math.max(leftH, rightH);
    this.ensureSpace(blockH + 4);
    const startY = this.y;
    const pIdx = this.pageIndex;
    const p = this.page;

    // Левая колонка: Снаряжение
    let ly = startY;
    safeDrawText(p, 'Снаряжение', { x: M, y: ly - 11, size: 12.2, font: this.fonts.lora, color: C_TEXT });
    drawLine(p, M, ly - 14, M + colW, ly - 14, this.acc, 1.0);
    ly -= 17;
    const gHeaders = ['ПРЕДМЕТ', 'ГДЕ', 'МАССА', 'КАРТ.'];
    let gx = M;
    gHeaders.forEach((h, i) => {
      safeDrawText(p, h, { x: gx + 2, y: ly - 8, size: 6.7, font: this.fonts.bold, color: C_GREY });
      gx += gearCols[i]!;
    });
    drawLine(p, M, ly - 10.5, M + colW, ly - 10.5, C_RULE, 0.5);
    ly -= 11;

    this.data.gearBrief.forEach((g, idx) => {
      const nLines = wrapRichRuns(parseRichHtml(g.name, this.codes), gearCols[0] - 4, 8.2, this.fonts);
      const rh = Math.max(12.2, nLines.length * 10 + 2.4);
      if (idx % 2 === 1) drawRectFill(p, M, ly - rh, colW, rh, C_SHADE);
      let cx = M;
      this.drawWrappedLines(p, nLines, cx + 2, ly - 1.5, 8.2, 10, C_TEXT, pIdx);
      cx += gearCols[0];
      safeDrawText(p, g.location, { x: cx + 2, y: ly - 9.2, size: 7.8, font: this.fonts.reg, color: C_GREY });
      cx += gearCols[1];
      safeDrawText(p, g.bulkLabel, { x: cx + 2, y: ly - 9.2, size: 8.0, font: this.fonts.reg, color: C_TEXT });
      cx += gearCols[2];
      const code = g.cardKey ? this.codes[g.cardKey] : undefined;
      if (code && g.cardKey) {
        this.drawPlate(p, code, cx + 2, ly - 1.5 - PLATE_SPECS.table.h, 'table', g.cardKey, pIdx);
      }
      ly -= rh;
    });

    // Правая колонка: Вес, деньги, владение (+ Фамильяр)
    const rx = M + colW + GAP_P1;
    let ry = startY;
    safeDrawText(p, 'Вес, деньги, владение', { x: rx, y: ry - 11, size: 12.2, font: this.fonts.lora, color: C_TEXT });
    drawLine(p, rx, ry - 14, rx + colW, ry - 14, this.acc, 1.0);
    ry -= 17;
    for (const ln of rightLines) {
      const lines = wrapRichRuns(parseRichHtml(this.infoLineToHtml(ln), this.codes), colW, 8.2, this.fonts);
      ry -= this.drawWrappedLines(p, lines, rx, ry, 8.2, 10.2, C_TEXT, pIdx) + 1.6;
    }
    if (familiarOnRight) {
      ry -= 6;
      ry -= this.drawCompanionAt(familiarOnRight, rx, ry, colW, pIdx);
    }

    this.y = Math.min(ly, ry) - 5;
    return { placedFamiliarIds };
  }

  // ---------- 8. Ежедневная подготовка (во всю ширину простым текстом) ----------

  renderDailyPrep(): void {
    if (!this.data.dailyPrep.length) return;
    const measured = this.data.dailyPrep.map((item) => {
      const html = `• ${this.emph.apply(item)}`;
      return wrapRichRuns(parseRichHtml(html, this.codes), CW - 4, 8.4, this.fonts);
    });
    const totalH = 18 + measured.reduce((sum, ls) => sum + ls.length * 10.6 + 2.0, 0);
    if (totalH <= PAGE_H - TOP - FOOT_OTHER) {
      this.ensureSpace(totalH + 2);
    } else {
      this.ensureSpace(40);
    }
    this.drawSectionTitle('Ежедневная подготовка');
    for (const lines of measured) {
      const lh = lines.length * 10.6 + 2.0;
      this.ensureSpace(lh);
      this.drawWrappedLines(this.page, lines, M + 2, this.y, 8.4, 10.6, C_TEXT);
      this.y -= lh;
    }
    this.y -= 3;
  }

  // ---------- 9. Две колонки стр. 2: Черты и способности (слева) + Снаряжение подробно (справа) ----------

  renderFeatsAndGear(): void {
    const colW = COL_W;
    const rightX = M + colW + GAP;

    // Считаем высоту «Снаряжение — подробно» (не разрывается!)
    const gCols = [colW - 44 - 28 - 28, 44, 28, 28] as const;
    const gearRowsMeasured = this.data.gearDetailed.map((g) => {
      const nLines = wrapRichRuns(parseRichHtml(g.name, this.codes), gCols[0] - 4, 8.2, this.fonts);
      return { g, nLines, h: Math.max(12.2, nLines.length * 10 + 2.4) };
    });
    const miscHtml = `<b>Мелочь в рюкзаке:</b> ${this.data.backpackMisc}`;
    const miscLines = wrapRichRuns(parseRichHtml(miscHtml, this.codes), colW - 4, 8.0, this.fonts);
    const miscH = miscLines.length * 10 + 3;
    const rightTotalH = 17 + 11 + gearRowsMeasured.reduce((s, r) => s + r.h, 0) + miscH;

    // Измеряем группы черт
    const featGroupsMeasured = this.data.feats.map((fg) => {
      const rows = fg.items.map((it) => {
        const ind = (it.indent ?? 0) * 9;
        const nameW = colW - 30 - 30 - ind - 4;
        const lines = wrapRichRuns(parseRichHtml(it.name, this.codes), Math.max(60, nameW), 8.2, this.fonts);
        return { it, ind, lines, h: Math.max(12.2, lines.length * 10 + 2.2) };
      });
      return { source: fg.source, rows, h: 11.5 + rows.reduce((s, r) => s + r.h, 0) + 3 };
    });
    const leftTotalH = 17 + featGroupsMeasured.reduce((s, g) => s + g.h, 0);

    // Если правая таблица «Снаряжение — подробно» целиком не влезает в остаток страницы, начинаем блок с новой страницы
    const fullPageH = PAGE_H - TOP - FOOT_OTHER;
    if (rightTotalH <= fullPageH && this.remaining < Math.min(rightTotalH, Math.max(60, leftTotalH))) {
      this.addPage();
    } else if (this.remaining < 60) {
      this.addPage();
    }

    const startPageIdx = this.pageIndex;
    const startY = this.y;

    // --- Рисуем правую колонку: «Снаряжение — подробно» целиком ---
    let ry = startY;
    const rp = this.pages[startPageIdx]!;
    safeDrawText(rp, 'Снаряжение — подробно', { x: rightX, y: ry - 11, size: 12.2, font: this.fonts.lora, color: C_TEXT });
    drawLine(rp, rightX, ry - 14, rightX + colW, ry - 14, this.acc, 1.0);
    ry -= 17;
    let gx = rightX;
    ['ПРЕДМЕТ', 'ГДЕ', 'МАССА', 'КАРТ.'].forEach((h, i) => {
      safeDrawText(rp, h, { x: gx + 2, y: ry - 8, size: 6.7, font: this.fonts.bold, color: C_GREY });
      gx += gCols[i]!;
    });
    drawLine(rp, rightX, ry - 10.5, rightX + colW, ry - 10.5, C_RULE, 0.5);
    ry -= 11;
    gearRowsMeasured.forEach((row, idx) => {
      if (idx % 2 === 1) drawRectFill(rp, rightX, ry - row.h, colW, row.h, C_SHADE);
      let cx = rightX;
      this.drawWrappedLines(rp, row.nLines, cx + 2, ry - 1.5, 8.2, 10, C_TEXT, startPageIdx);
      cx += gCols[0];
      safeDrawText(rp, row.g.location, { x: cx + 2, y: ry - 9.2, size: 7.7, font: this.fonts.reg, color: C_GREY });
      cx += gCols[1];
      safeDrawText(rp, row.g.bulkLabel, { x: cx + 2, y: ry - 9.2, size: 7.9, font: this.fonts.reg, color: C_TEXT });
      cx += gCols[2];
      const code = row.g.cardKey ? this.codes[row.g.cardKey] : undefined;
      if (code && row.g.cardKey) {
        this.drawPlate(rp, code, cx + 2, ry - 1.5 - PLATE_SPECS.table.h, 'table', row.g.cardKey, startPageIdx);
      }
      ry -= row.h;
    });
    if (this.data.backpackMisc && this.data.backpackMisc !== '—') {
      drawRectFill(rp, rightX, ry - miscH, colW, miscH, C_SHADE);
      this.drawWrappedLines(rp, miscLines, rightX + 2, ry - 1.5, 8.0, 10, C_TEXT, startPageIdx);
      ry -= miscH;
    }
    const rightEndY = ry;

    // --- Рисуем левую колонку: «Черты и способности» (может перенестись на следующую страницу, если длиннее) ---
    let ly = startY;
    let lPageIdx = startPageIdx;
    const drawLeftHead = (page: PDFPage, yTop: number): number => {
      safeDrawText(page, 'Черты и способности', { x: M, y: yTop - 11, size: 12.2, font: this.fonts.lora, color: C_TEXT });
      drawLine(page, M, yTop - 14, M + colW, yTop - 14, this.acc, 1.0);
      return yTop - 17;
    };
    ly = drawLeftHead(this.pages[lPageIdx]!, ly);

    for (const grp of featGroupsMeasured) {
      const limit = lPageIdx === 0 ? FOOT_P1 : FOOT_OTHER;
      const firstRowH = grp.rows[0]?.h ?? 12;
      if (ly - (11.5 + firstRowH) < limit) {
        this.addPage();
        lPageIdx = this.pageIndex;
        ly = PAGE_H - TOP;
      }
      const lp = this.pages[lPageIdx]!;
      drawRectFill(lp, M, ly - 11.5, colW, 11.5, this.accTint25);
      safeDrawText(lp, grp.source.toUpperCase(), { x: M + 3, y: ly - 8.5, size: 6.5, font: this.fonts.bold, color: C_TEXT });
      ly -= 11.5;

      grp.rows.forEach((row, idx) => {
        const curLimit = lPageIdx === 0 ? FOOT_P1 : FOOT_OTHER;
        if (ly - row.h < curLimit) {
          this.addPage();
          lPageIdx = this.pageIndex;
          ly = PAGE_H - TOP;
          const nlp = this.pages[lPageIdx]!;
          drawRectFill(nlp, M, ly - 11.5, colW, 11.5, this.accTint25);
          safeDrawText(nlp, `${grp.source.toUpperCase()} (ПРОД.)`, { x: M + 3, y: ly - 8.5, size: 6.5, font: this.fonts.bold, color: C_TEXT });
          ly -= 11.5;
        }
        const curPage = this.pages[lPageIdx]!;
        if (idx % 2 === 1) drawRectFill(curPage, M, ly - row.h, colW, row.h, C_SHADE);
        this.drawWrappedLines(curPage, row.lines, M + 2.5 + row.ind, ly - 1.5, 8.2, 10, C_TEXT, lPageIdx);
        safeDrawText(curPage, `${row.it.level} ур.`, { x: M + colW - 58, y: ly - 9.1, size: 7.6, font: this.fonts.reg, color: C_GREY });
        const code = row.it.cardKey ? this.codes[row.it.cardKey] : undefined;
        if (code && row.it.cardKey) {
          this.drawPlate(curPage, code, M + colW - 29, ly - 1.5 - PLATE_SPECS.table.h, 'table', row.it.cardKey, lPageIdx);
        }
        ly -= row.h;
      });
      ly -= 3;
    }

    if (lPageIdx === startPageIdx) {
      this.y = Math.min(ly, rightEndY) - 4;
    } else {
      this.pageIndex = lPageIdx;
      this.y = ly - 4;
    }
  }

  // ---------- 10. Справочник (1 колонка во всю ширину, с cardSplit и закладками) ----------

  renderReference(): void {
    if (!this.data.options.includeReference || this.data.cards.length === 0) return;

    this.ensureSpace(145);
    const refBookmark: BookmarkNode = {
      title: 'Справочник',
      pageIndex: this.pageIndex,
      y: this.y,
      children: [],
    };
    this.bookmarks.push(refBookmark);
    this.drawSectionTitle('Справочник');

    const cardSplit = this.data.options.cardSplit;

    for (const g of CARD_GROUP_ORDER) {
      const list = this.cardGroups[g];
      if (!list.length) continue;

      const [gColor] = this.groupColors(g);
      const grpBookmark: BookmarkNode = {
        title: CARD_GROUP_TITLES[g],
        pageIndex: this.pageIndex,
        y: this.y,
        children: [],
      };
      refBookmark.children.push(grpBookmark);

      // Не оставляем полосу группы сиротой внизу страницы
      this.ensureSpace(105);
      grpBookmark.pageIndex = this.pageIndex;
      grpBookmark.y = this.y;

      const bandH = 15;
      drawRoundedRect(this.page, M, this.y - bandH, CW, bandH, 2.5, { fill: gColor });
      safeDrawText(this.page, CARD_GROUP_TITLES[g].toUpperCase(), {
        x: M + 7,
        y: this.y - bandH + 4.0,
        size: 10.2,
        font: this.fonts.lora,
        color: C_WHITE,
      });
      this.y -= bandH + 4;

      if (g === 'З' && this.data.spellReferenceNote) {
        const noteLines = wrapRichRuns(parseRichHtml(this.emph.apply(this.data.spellReferenceNote), this.codes), CW - 12, 8.8, this.fonts);
        const noteH = noteLines.length * 11.4 + 8;
        this.ensureSpace(noteH + 4);
        drawRoundedRect(this.page, M, this.y - noteH, CW, noteH, 3, { fill: this.accTint12 });
        this.drawWrappedLines(this.page, noteLines, M + 6, this.y - 4, 8.8, 11.4, C_TEXT);
        this.y -= noteH + 5;
      }

      let lastRank: number | null = null;
      for (const card of list) {
        let rankSubTitle: string | null = null;
        if (g === 'З') {
          const r = card.sortRank ?? 0;
          if (r !== lastRank) {
            const extra = r === 0 && this.data.cantripRank ? ` — усилены до ${this.data.cantripRank}-го ранга` : '';
            rankSubTitle = `${RANK_TITLES[r] ?? `${r}-й ранг`}${extra}`;
            lastRank = r;
          }
        }
        this.renderCard(card, gColor, rankSubTitle, cardSplit, grpBookmark);
      }
    }
  }

  private renderCard(
    card: PdfReferenceCard,
    gColor: RGB,
    rankSubTitle: string | null,
    cardSplit: boolean,
    grpBookmark: BookmarkNode,
  ): void {
    const code = this.codes[card.key] ?? '';
    const barW = 2.4;
    const bodyX = M + barW + 7;
    const bodyW = CW - barW - 10;

    // 1. Измеряем шапку карточки
    const plateW = plateWidth(code, 'card', this.fonts);
    const actW = card.act ? actionGlyphWidth(card.act, 8.4) + 5 : 0;
    const lvlW = card.levelLabel ? safeWidth(this.fonts.bold, card.levelLabel.toUpperCase(), 6.8) + 6 : 0;
    const titleMaxW = CW - barW - 11 - plateW - 5 - actW - lvlW;
    const titleHtml = card.en ? `<b>${card.ru}</b> [${card.en}]` : `<b>${card.ru}</b>`;
    const titleRuns = parseRichHtml(titleHtml, this.codes, false, false).map((run) => {
      if (run.kind === 'text' && !run.bold) return { ...run, color: C_GREY };
      return run;
    });
    const titleLines = wrapRichRuns(titleRuns, Math.max(120, titleMaxW), 9.6, this.fonts);
    const traitsStr = card.traits.join(', ');
    const traitsLines = traitsStr ? wrapRichRuns(parseRichHtml(traitsStr, this.codes), CW - barW - 12, 7.3, this.fonts) : [];
    const headH = Math.max(
      24,
      4 + titleLines.length * 11.4 + (traitsLines.length ? 1.5 + traitsLines.length * 9.0 : 0) + 4,
    );

    // 2. Измеряем абзацы тела
    interface BodyBlock {
      kind: 'rule' | 'para' | 'note';
      lines?: WrappedLine[];
      indent?: number;
      h: number;
    }
    const blocks: BodyBlock[] = [];
    for (const para of card.paragraphs) {
      if (para === '---') {
        blocks.push({ kind: 'rule', h: 5.5 });
        continue;
      }
      const isDeg = /^<b>\s*(?:Критический|Успех|Провал)/i.test(para);
      const indent = isDeg ? 7 : 0;
      const lines = wrapRichRuns(parseRichHtml(this.emph.apply(para), this.codes), bodyW - indent, 8.9, this.fonts);
      if (lines.length) {
        blocks.push({ kind: 'para', lines, indent, h: lines.length * 11.4 + 2.0 });
      }
    }
    if (card.characterNumbers) {
      const noteHtml = `Для персонажа: ${this.emph.apply(card.characterNumbers)}`;
      const lines = wrapRichRuns(parseRichHtml(noteHtml, this.codes, false, true), bodyW, 8.9, this.fonts);
      if (lines.length) {
        blocks.push({ kind: 'note', lines, indent: 0, h: lines.length * 11.4 + 2.5 });
      }
    }

    const totalBodyH = blocks.reduce((s, b) => s + b.h, 0) + 5;
    const rankSubH = rankSubTitle ? 13 : 0;
    const fullCardH = rankSubH + headH + totalBodyH;
    const fullPageH = PAGE_H - TOP - FOOT_OTHER;

    // Первые 2 строки тела (чтобы шапка никогда не отрывалась)
    let firstTwoLinesH = 0;
    let countedLines = 0;
    for (const b of blocks) {
      if (b.kind === 'rule') {
        firstTwoLinesH += b.h;
      } else if (b.lines) {
        const take = Math.min(b.lines.length, 2 - countedLines);
        firstTwoLinesH += take * 11.4 + 2;
        countedLines += take;
        if (countedLines >= 2) break;
      }
    }

    if (!cardSplit && fullCardH <= fullPageH) {
      this.ensureSpace(fullCardH + 2);
    } else {
      this.ensureSpace(rankSubH + headH + Math.max(38, firstTwoLinesH + 14));
    }

    if (rankSubTitle) {
      safeDrawText(this.page, rankSubTitle, { x: M, y: this.y - 9.5, size: 8.3, font: this.fonts.bold, color: C_GREY });
      this.y -= rankSubH;
    }

    // Регистрируем цель перехода (ссылки + закладка)
    const cardTopY = this.y;
    const cardStartPage = this.pageIndex;
    this.cardDests.set(card.key, { pageIndex: cardStartPage, y: cardTopY });
    grpBookmark.children.push({
      title: `${code} ${card.ru}`,
      pageIndex: cardStartPage,
      y: cardTopY,
      children: [],
    });

    // Рисуем шапку карточки
    let segStartY = this.y;
    const drawSegmentBar = (endY: number): void => {
      if (segStartY > endY) {
        drawRectFill(this.page, M, endY, barW, segStartY - endY, gColor);
      }
    };

    const headBotY = this.y - headH;
    drawRectFill(this.page, M + barW, headBotY, CW - barW, headH, C_SHADE);
    this.drawPlate(this.page, code, M + barW + 5, this.y - 4 - PLATE_SPECS.card.h - 0.3, 'card', null);
    this.drawWrappedLines(this.page, titleLines, M + barW + 5 + plateW + 5, this.y - 4, 9.6, 11.4, C_TEXT);

    // Справа в шапке: уровень и значок действия
    let rightCur = M + CW - 5;
    if (card.act) {
      const aw = actionGlyphWidth(card.act, 8.4);
      drawActionGlyph(this.page, card.act, rightCur - aw, this.y - 4 - 8.4 - 0.8, 8.4, C_TEXT);
      rightCur -= aw + 5;
    }
    if (card.levelLabel) {
      const lbl = card.levelLabel.toUpperCase();
      const lw = safeWidth(this.fonts.bold, lbl, 6.8);
      safeDrawText(this.page, lbl, { x: rightCur - lw, y: this.y - 12.2, size: 6.8, font: this.fonts.bold, color: C_GREY });
    }

    if (traitsLines.length) {
      this.drawWrappedLines(this.page, traitsLines, M + barW + 5, this.y - 4 - titleLines.length * 11.4 - 1.5, 7.3, 9.0, C_GREY);
    }

    this.y = headBotY - 3.5;

    // Рисуем тело с плавным продолжением левой цветной полосы на новой странице
    for (const block of blocks) {
      if (block.kind === 'rule') {
        if (this.remaining < block.h) {
          drawSegmentBar(this.y);
          this.addPage();
          segStartY = this.y;
        }
        drawLine(this.page, bodyX, this.y - 2.5, M + CW - 4, this.y - 2.5, C_RULE, 0.4);
        this.y -= block.h;
        continue;
      }

      const lines = block.lines!;
      const indent = block.indent ?? 0;
      let lineIdx = 0;
      while (lineIdx < lines.length) {
        const maxFit = Math.floor(this.remaining / 11.4);
        if (maxFit <= 0 || (lines.length - lineIdx >= 2 && maxFit === 1)) {
          drawSegmentBar(this.y);
          this.addPage();
          segStartY = this.y;
          continue;
        }
        let take = Math.min(lines.length - lineIdx, maxFit);
        // Не оставляем одну «висячую» строку в конце абзаца на следующей странице
        if (lines.length - (lineIdx + take) === 1 && take >= 3) {
          take -= 1;
        }
        const slice = lines.slice(lineIdx, lineIdx + take);
        this.drawWrappedLines(this.page, slice, bodyX + indent, this.y, 8.9, 11.4, C_TEXT);
        this.y -= take * 11.4;
        lineIdx += take;
      }
      this.y -= 2.0;
    }

    drawSegmentBar(this.y + 1);
    this.y -= 4.5;
  }

  // ---------- 11. Колонтитулы и легенда стр. 1 ----------

  renderFootersAndLegend(): void {
    const total = this.pages.length;
    for (let i = 0; i < total; i++) {
      const p = this.pages[i]!;
      safeDrawText(p, this.data.header.name, { x: M, y: 12, size: 6.5, font: this.fonts.reg, color: C_GREY });
      const pgStr = `стр. ${i + 1}`;
      const pgW = safeWidth(this.fonts.reg, pgStr, 6.5);
      safeDrawText(p, pgStr, { x: M + CW - pgW, y: 12, size: 6.5, font: this.fonts.reg, color: C_GREY });

      if (i === 0) {
        const legY = 23;
        drawLine(p, M, legY + 9.5, M + CW, legY + 9.5, C_RULE, 0.4);
        let cx = M;
        const items: [PdfActionGlyph, string][] = [
          ['1', '1 действие'],
          ['2', '2'],
          ['3', '3'],
          ['R', 'реакция'],
          ['F', 'свободное'],
        ];
        for (const [cost, label] of items) {
          const gw = drawActionGlyph(p, cost, cx, legY - 0.5, 6.2, C_TEXT);
          cx += gw + 2;
          safeDrawText(p, label, { x: cx, y: legY + 0.3, size: 6.2, font: this.fonts.reg, color: C_GREY });
          cx += safeWidth(this.fonts.reg, label, 6.2) + 7;
        }
        if (this.presentGroups.length > 0) {
          const sep = '· карточки справочника: ';
          safeDrawText(p, sep, { x: cx, y: legY + 0.3, size: 6.2, font: this.fonts.reg, color: C_GREY });
          cx += safeWidth(this.fonts.reg, sep, 6.2) + 1;
          for (const g of this.presentGroups) {
            const pw = this.drawPlate(p, g, cx, legY - 0.9, 'legend', null, 0);
            cx += pw + 2.5;
            const gl = CARD_GROUP_LEGEND[g];
            safeDrawText(p, gl, { x: cx, y: legY + 0.3, size: 6.2, font: this.fonts.reg, color: C_GREY });
            cx += safeWidth(this.fonts.reg, gl, 6.2) + 6;
          }
        }
      }
    }
  }

  // ---------- 12. Интерактивный слой: AcroForm, ссылки GoTo и Outlines ----------

  finalizeInteractivity(): void {
    const form = this.doc.getForm();
    const ctx = this.doc.context;

    // 1. Текстовые поля (ОЗ текущие/временные, ОЗ спутника, Состояния) с полной кириллицей
    for (const tf of this.textFields) {
      const field = form.createTextField(tf.name);
      field.setAlignment(tf.center ? TextAlignment.Center : TextAlignment.Left);
      if (tf.multiline) field.enableMultiline();
      field.addToPage(this.pages[tf.pageIndex]!, {
        x: tf.x,
        y: tf.y,
        width: tf.w,
        height: tf.h,
        font: this.fonts.form,
        textColor: C_TEXT,
        borderWidth: 0,
      });
      field.setFontSize(tf.fontSize);
      // Убираем дефолтный белый фон виджета, оставляя полную прозрачность поверх нарисованной рамки
      const widgets = field.acroField.getWidgets();
      for (const widget of widgets) {
        const mk = widget.dict.lookup(PDFName.of('MK'));
        if (mk instanceof PDFDict) {
          mk.delete(PDFName.of('BG'));
          mk.delete(PDFName.of('BC'));
        }
      }
    }
    // Привязываем шрифт с полной кириллицей ко всем текстовым полям и к /AcroForm /DR /Font
    form.updateFieldAppearances(this.fonts.form);
    const drDict = form.acroForm.dict.lookupMaybe(PDFName.of('DR'), PDFDict) ?? ctx.obj({});
    const fontRes = drDict.lookupMaybe(PDFName.of('Font'), PDFDict) ?? ctx.obj({});
    fontRes.set(PDFName.of(this.fonts.form.name), this.fonts.form.ref);
    drDict.set(PDFName.of('Font'), fontRes);
    form.acroForm.dict.set(PDFName.of('DR'), drDict);

    // 2. Кликабельные чекбоксы (кастомные Off = пусто, On = точка в кружке / крестик в квадрате)
    for (const cb of this.checkBoxes) {
      const box = form.createCheckBox(cb.name);
      box.addToPage(this.pages[cb.pageIndex]!, {
        x: cb.x,
        y: cb.y,
        width: cb.size,
        height: cb.size,
        borderWidth: 0,
      });
      box.uncheck();

      const sz = cb.size;
      const offStream = ctx.formXObject([], { BBox: ctx.obj([0, 0, sz, sz]) });
      const onOps: PDFOperator[] =
        cb.shape === 'ci'
          ? (() => {
              const cx = sz / 2;
              const cy = sz / 2;
              const r = 2.35;
              const k = r * KAPPA;
              return [
                pushGraphicsState(),
                setFillingColor(C_TEXT),
                moveTo(cx, cy + r),
                appendBezierCurve(cx + k, cy + r, cx + r, cy + k, cx + r, cy),
                appendBezierCurve(cx + r, cy - k, cx + k, cy - r, cx, cy - r),
                appendBezierCurve(cx - k, cy - r, cx - r, cy - k, cx - r, cy),
                appendBezierCurve(cx - r, cy + k, cx - k, cy + r, cx, cy + r),
                closePath(),
                fill(),
                popGraphicsState(),
              ];
            })()
          : [
              pushGraphicsState(),
              setStrokingColor(C_TEXT),
              setLineWidth(1.0),
              setLineCap(1),
              moveTo(1.5, 1.5),
              lineTo(sz - 1.5, sz - 1.5),
              moveTo(1.5, sz - 1.5),
              lineTo(sz - 1.5, 1.5),
              stroke(),
              popGraphicsState(),
            ];
      const onStream = ctx.formXObject(onOps, { BBox: ctx.obj([0, 0, sz, sz]) });
      const offRef = ctx.register(offStream);
      const onRef = ctx.register(onStream);

      const widgets = box.acroField.getWidgets();
      for (const widget of widgets) {
        const mk = widget.dict.lookup(PDFName.of('MK'));
        if (mk instanceof PDFDict) {
          mk.delete(PDFName.of('BG'));
          mk.delete(PDFName.of('BC'));
          mk.delete(PDFName.of('CA'));
        }
        const apN = ctx.obj({ Yes: onRef, Off: offRef });
        widget.dict.set(PDFName.of('AP'), ctx.obj({ N: apN }));
        widget.dict.set(PDFName.of('AS'), PDFName.of('Off'));
      }
      box.acroField.dict.set(PDFName.of('V'), PDFName.of('Off'));
    }

    // 3. Кликабельные ссылки плашек-кодов (GoTo на карточку)
    for (const lnk of this.links) {
      const dest = this.cardDests.get(lnk.targetKey);
      if (!dest) continue;
      const srcPage = this.pages[lnk.pageIndex];
      const dstPage = this.pages[dest.pageIndex];
      if (!srcPage || !dstPage) continue;
      const annot = ctx.obj({
        Type: PDFName.of('Annot'),
        Subtype: PDFName.of('Link'),
        Rect: ctx.obj(lnk.rect),
        Border: ctx.obj([0, 0, 0]),
        Dest: ctx.obj([dstPage.ref, PDFName.of('XYZ'), null, PDFNumber.of(Math.min(PAGE_H, dest.y + 8)), null]),
      });
      const annotRef = ctx.register(annot);
      const existing = srcPage.node.lookup(PDFName.of('Annots'));
      if (existing instanceof PDFArray) {
        existing.push(annotRef);
      } else {
        srcPage.node.set(PDFName.of('Annots'), ctx.obj([annotRef]));
      }
    }

    // 4. Дерево закладок PDF Outlines (UTF-16BE для полной поддержки кириллицы)
    if (this.bookmarks.length > 0) {
      const outlinesDict = ctx.obj({ Type: PDFName.of('Outlines') });
      const outlinesRef = ctx.register(outlinesDict);

      const buildList = (nodes: BookmarkNode[], parentRef: PDFRef): { first: PDFRef; last: PDFRef; count: number } => {
        const refs: PDFRef[] = [];
        const dicts: PDFDict[] = [];
        let totalCount = 0;

        for (const node of nodes) {
          const dstPage = this.pages[node.pageIndex] ?? this.pages[0]!;
          const dict = ctx.obj({
            Title: PDFHexString.fromText(node.title),
            Parent: parentRef,
            Dest: ctx.obj([dstPage.ref, PDFName.of('XYZ'), null, PDFNumber.of(Math.min(PAGE_H, node.y + 8)), null]),
          });
          const ref = ctx.register(dict);
          refs.push(ref);
          dicts.push(dict);
          totalCount += 1;
          if (node.children.length > 0) {
            const sub = buildList(node.children, ref);
            dict.set(PDFName.of('First'), sub.first);
            dict.set(PDFName.of('Last'), sub.last);
            // Разворачиваем верхний уровень, карточки внутри групп — свёрнуты для аккуратности
            dict.set(PDFName.of('Count'), PDFNumber.of(sub.count));
            totalCount += sub.count;
          }
        }
        for (let i = 0; i < dicts.length; i++) {
          if (i > 0) dicts[i]!.set(PDFName.of('Prev'), refs[i - 1]!);
          if (i < dicts.length - 1) dicts[i]!.set(PDFName.of('Next'), refs[i + 1]!);
        }
        return { first: refs[0]!, last: refs[refs.length - 1]!, count: totalCount };
      };

      const root = buildList(this.bookmarks, outlinesRef);
      outlinesDict.set(PDFName.of('First'), root.first);
      outlinesDict.set(PDFName.of('Last'), root.last);
      outlinesDict.set(PDFName.of('Count'), PDFNumber.of(root.count));
      this.doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
      this.doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
    }
  }

  // ---------- Полный цикл сборки документа ----------

  build(): void {
    // Страница 1 «В бою»
    this.renderHeader();
    this.renderTopBlock();
    this.renderSkills();
    this.renderTrackers();

    // Действия в бою (группировка по стоимости 1 / 2 / 3 / R / F)
    const actionGroupDefs: [PdfActionGlyph, string][] = [
      ['1', '1 действие'],
      ['2', '2 действия'],
      ['3', '3 действия'],
      ['R', 'реакции'],
      ['F', 'свободные'],
    ];
    const combatGroups: PdfActionGroup[] = [];
    for (const [costKey, title] of actionGroupDefs) {
      const rows = this.data.combatActions.filter(
        (r) => r.cost === costKey || (costKey === '1' && (r.cost === '1-2' || r.cost === '1-3')),
      );
      if (rows.length) combatGroups.push({ icon: costKey, title, rows });
    }
    const pointer =
      this.data.spellTable && this.data.spellTable.length > 0
        ? 'Подготовленные заклинания и чары — в таблице «Заклинания на сегодня» ниже'
        : null;
    this.renderActionTable('Действия в бою', combatGroups, pointer);

    // Низ стр. 1: Снаряжение + Вес/деньги/владение (+ Фамильяр если влез)
    const { placedFamiliarIds } = this.renderBottomBlock();

    // Переход на страницу 2 «Персонаж» (если всё влезло на стр. 1 — открываем стр. 2 чисто)
    if (this.pageIndex === 0) {
      this.addPage();
    }
    this.bookmarks.push({ title: 'Стр. 2 — Персонаж', pageIndex: this.pageIndex, y: this.y, children: [] });

    // Заклинания на сегодня (у заклинателей)
    if (this.data.spellTable && this.data.spellTable.length > 0) {
      this.renderActionTable('Заклинания на сегодня', this.data.spellTable, null);
    }

    // Ежедневная подготовка (во всю ширину простым текстом)
    this.renderDailyPrep();

    // Спутники, не влезшие на стр. 1 (или боевые спутники: зверь, конструкт, эйдолон)
    this.data.companions.forEach((comp, idx) => {
      if (placedFamiliarIds.has(idx)) return;
      const ch = this.measureCompanionHeight(comp, CW);
      this.ensureSpace(Math.min(ch + 4, PAGE_H - TOP - FOOT_OTHER));
      this.y -= this.drawCompanionAt(comp, M, this.y, CW) + 5;
    });

    // Две колонки: Черты и способности + Снаряжение — подробно
    this.renderFeatsAndGear();

    // Справочник (если включён)
    this.renderReference();

    // Колонтитулы, легенда стр. 1, интерактивность
    this.renderFootersAndLegend();
    this.finalizeInteractivity();
  }
}

/**
 * Генерирует готовый интерактивный PDF-документ (Uint8Array) из подготовленных данных листа.
 */
export async function renderSheetPdf(
  data: PdfSheetData,
  fontsData: PdfFontsData,
  foundryConditions: string[] = [],
): Promise<PdfBuildResult> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle(`${data.header.name} — лист персонажа PF2e`);
  doc.setCreator('Ложа Путеводителя / Путеискатель');
  doc.setProducer('Lodge PDF Generator');

  const fonts: EmbeddedFonts = {
    lora: await doc.embedFont(fontsData.loraBold, { subset: true }),
    reg: await doc.embedFont(fontsData.sansRegular, { subset: true }),
    bold: await doc.embedFont(fontsData.sansBold, { subset: true }),
    italic: await doc.embedFont(fontsData.sansItalic, { subset: true }),
    boldItalic: await doc.embedFont(fontsData.sansBoldItalic, { subset: true }),
    serifBI: await doc.embedFont(fontsData.serifBoldItalic, { subset: true }),
    // Без subsetting — чтобы пользователь мог вписывать любые русские буквы в «Состояния»!
    form: await doc.embedFont(fontsData.sansRegular, { subset: false }),
  };

  // Заглушка для unused PDFString import safety
  void PDFString;

  const engine = new SheetPdfEngine(doc, fonts, data, foundryConditions);
  engine.build();

  const bytes = await doc.save();
  return {
    bytes,
    fileName: `${data.header.fileName}.pdf`,
    pageCount: engine.pages.length,
    droppedTrackers: engine.droppedTrackers,
    warnings: engine.warnings,
  };
}
