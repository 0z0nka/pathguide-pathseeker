/**
 * Официальные векторные значки действий Pathfinder 2e (из системного шрифта pathfinder-2e-actions).
 *
 * Рисуются напрямую векторными операторами PDF (без встраивания WOFF2, который не понимают
 * многие PDF-просмотрщики). Координаты глифов уже в системе Y-вверх (как в PDF),
 * квадратичные кривые Безье (TrueType) точно переводятся в кубические (PDF).
 */
import {
  closePath,
  fill,
  lineTo,
  moveTo,
  appendBezierCurve,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setFillingColor,
  setLineWidth,
  setStrokingColor,
  stroke,
  PDFOperator,
  PDFOperatorNames,
  type PDFPage,
  type RGB,
} from 'pdf-lib';
import type { PdfActionGlyph } from '@lodge/core';

type PathCmd =
  | ['M', number, number]
  | ['L', number, number]
  | ['Q', number, number, number, number]
  | ['Z'];

interface GlyphDef {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  evenOdd?: boolean;
  cmds: PathCmd[];
}

const GLYPHS: Record<'1' | '2' | '3' | 'F' | 'R', GlyphDef> = {
  '1': {
    minX: -2,
    minY: -131,
    maxX: 898,
    maxY: 780,
    cmds: [
      ['M', 444, 780], ['L', 898, 325], ['L', 444, -131], ['L', 226, 91], ['L', 461, 324], ['L', 226, 558], ['Z'],
      ['M', 157, 486], ['L', 318, 325], ['L', 157, 162], ['L', -2, 325], ['Z'],
    ],
  },
  '2': {
    minX: 0,
    minY: -131,
    maxX: 1426,
    maxY: 780,
    cmds: [
      ['M', 1024, 726], ['L', 1426, 329], ['L', 1024, -65], ['L', 832, 127], ['L', 1039, 329], ['L', 832, 535], ['Z'],
      ['M', 902, 325], ['L', 448, -131], ['L', 230, 91], ['L', 463, 324], ['L', 230, 558], ['L', 448, 780], ['Z'],
      ['M', 0, 325], ['L', 160, 486], ['L', 321, 325], ['L', 160, 162], ['Z'],
    ],
  },
  '3': {
    minX: -1,
    minY: -131,
    maxX: 1879,
    maxY: 780,
    cmds: [
      ['M', 1026, 726], ['L', 1425, 329], ['L', 1026, -65], ['L', 833, 127], ['L', 1039, 329], ['L', 833, 535], ['Z'],
      ['M', 1557, 649], ['L', 1879, 332], ['L', 1557, 14], ['L', 1402, 168], ['L', 1570, 332], ['L', 1402, 497], ['Z'],
      ['M', 901, 325], ['L', 448, -131], ['L', 230, 91], ['L', 464, 324], ['L', 230, 558], ['L', 448, 780], ['Z'],
      ['M', -1, 325], ['L', 160, 486], ['L', 323, 325], ['L', 160, 162], ['Z'],
    ],
  },
  'F': {
    minX: -2,
    minY: -129,
    maxX: 898,
    maxY: 778,
    evenOdd: true,
    cmds: [
      ['M', 452, 778], ['L', 898, 329], ['L', 445, -129], ['L', -2, 320], ['Z'],
      ['M', 258, 435], ['L', 161, 339], ['L', 258, 244], ['L', 352, 338], ['Z'],
      ['M', 452, 653], ['L', 343, 542], ['L', 557, 325], ['L', 338, 102], ['L', 435, 4], ['L', 768, 336], ['Z'],
    ],
  },
  'R': {
    minX: 0,
    minY: -75,
    maxX: 908,
    maxY: 698,
    cmds: [
      ['M', 518, 261],
      ['L', 476, 78],
      ['Q', 496, 85, 518, 96],
      ['Q', 568, 117, 604, 147],
      ['Q', 644, 181, 666, 224],
      ['Q', 680, 247, 688, 272],
      ['Q', 692, 293, 692, 316],
      ['Q', 692, 320, 692, 323.5],
      ['Q', 692, 327, 692, 331],
      ['Q', 688, 378, 662, 425],
      ['Q', 628, 485, 560, 522],
      ['Q', 508, 552, 442, 569],
      ['Q', 400, 578, 356, 583],
      ['Q', 349, 583, 340.5, 583.5],
      ['Q', 332, 584, 326, 583],
      ['Q', 286, 583, 244, 576],
      ['Q', 186, 564, 134, 545],
      ['Q', 86, 525, 52, 496],
      ['Q', 38, 487, 24, 473],
      ['Q', 12, 461, 0, 450],
      ['Q', 22, 502, 60, 545],
      ['Q', 86, 578, 122, 604],
      ['Q', 172, 638, 230, 660],
      ['Q', 282, 680, 346, 690],
      ['Q', 398, 697, 446, 698],
      ['Q', 450, 698, 455, 698],
      ['Q', 460, 698, 466, 698],
      ['Q', 508, 698, 556, 690],
      ['Q', 604, 683, 646, 667],
      ['Q', 684, 652, 724, 631],
      ['Q', 766, 608, 798, 580],
      ['Q', 832, 550, 856, 515],
      ['Q', 876, 488, 888, 460],
      ['Q', 908, 413, 908, 369],
      ['Q', 908, 336, 896, 302.5],
      ['Q', 884, 269, 866, 233],
      ['Q', 844, 196, 812, 170],
      ['Q', 788, 146, 742, 117],
      ['Q', 704, 94, 672, 78],
      ['Q', 616, 55, 544, 44],
      ['Q', 516, 40, 488, 40],
      ['L', 566, -75],
      ['L', 138, 20],
      ['Z'],
    ],
  },
};

function singleGlyphWidth(code: '1' | '2' | '3' | 'F' | 'R', heightPt: number): number {
  const g = GLYPHS[code];
  const h = g.maxY - g.minY;
  const w = g.maxX - g.minX;
  return (w / h) * heightPt;
}

/** Ширина значка действия при заданной высоте heightPt (обычно 8 pt). */
export function actionGlyphWidth(cost: PdfActionGlyph, heightPt = 8): number {
  if (!cost) return 0;
  if (cost === '1' || cost === '2' || cost === '3' || cost === 'F' || cost === 'R') {
    return singleGlyphWidth(cost, heightPt);
  }
  if (cost === '1-2' || cost === '1-3') {
    const smallH = heightPt * 0.66;
    const second = cost === '1-2' ? '2' : '3';
    const dashW = heightPt * 0.38;
    return singleGlyphWidth('1', smallH) + dashW + singleGlyphWidth(second, smallH);
  }
  return 0;
}

function drawSingleGlyph(page: PDFPage, code: '1' | '2' | '3' | 'F' | 'R', x: number, yBottom: number, heightPt: number, color: RGB): number {
  const g = GLYPHS[code];
  const gh = g.maxY - g.minY;
  const scale = heightPt / gh;
  const tx = (gx: number) => x + (gx - g.minX) * scale;
  const ty = (gy: number) => yBottom + (gy - g.minY) * scale;

  const ops: PDFOperator[] = [pushGraphicsState(), setFillingColor(color)];
  let cx = 0;
  let cy = 0;
  for (const cmd of g.cmds) {
    if (cmd[0] === 'M') {
      cx = tx(cmd[1]);
      cy = ty(cmd[2]);
      ops.push(moveTo(cx, cy));
    } else if (cmd[0] === 'L') {
      cx = tx(cmd[1]);
      cy = ty(cmd[2]);
      ops.push(lineTo(cx, cy));
    } else if (cmd[0] === 'Q') {
      const qx = tx(cmd[1]);
      const qy = ty(cmd[2]);
      const x2 = tx(cmd[3]);
      const y2 = ty(cmd[4]);
      const c1x = cx + (2 / 3) * (qx - cx);
      const c1y = cy + (2 / 3) * (qy - cy);
      const c2x = x2 + (2 / 3) * (qx - x2);
      const c2y = y2 + (2 / 3) * (qy - y2);
      ops.push(appendBezierCurve(c1x, c1y, c2x, c2y, x2, y2));
      cx = x2;
      cy = y2;
    } else if (cmd[0] === 'Z') {
      ops.push(closePath());
    }
  }
  ops.push(g.evenOdd ? PDFOperator.of(PDFOperatorNames.FillEvenOdd) : fill(), popGraphicsState());
  page.pushOperators(...ops);
  return (g.maxX - g.minX) * scale;
}

/**
 * Рисует официальный векторный значок действия PF2e в координатах PDF (yBottom — нижний край значка).
 * Возвращает фактическую нарисованную ширину в pt.
 */
export function drawActionGlyph(
  page: PDFPage,
  cost: PdfActionGlyph,
  x: number,
  yBottom: number,
  heightPt = 8,
  color: RGB = rgb(0x1f / 255, 0x24 / 255, 0x21 / 255),
): number {
  if (!cost) return 0;
  if (cost === '1' || cost === '2' || cost === '3' || cost === 'F' || cost === 'R') {
    return drawSingleGlyph(page, cost, x, yBottom, heightPt, color);
  }
  if (cost === '1-2' || cost === '1-3') {
    const smallH = heightPt * 0.66;
    const yOff = yBottom + (heightPt - smallH) / 2;
    const second = cost === '1-2' ? '2' : '3';
    const w1 = drawSingleGlyph(page, '1', x, yOff, smallH, color);
    const dashW = heightPt * 0.38;
    const dashY = yBottom + heightPt * 0.5;
    page.pushOperators(
      pushGraphicsState(),
      setStrokingColor(color),
      setLineWidth(Math.max(0.55, heightPt * 0.085)),
      moveTo(x + w1 + dashW * 0.2, dashY),
      lineTo(x + w1 + dashW * 0.8, dashY),
      stroke(),
      popGraphicsState(),
    );
    const w2 = drawSingleGlyph(page, second, x + w1 + dashW, yOff, smallH, color);
    return w1 + dashW + w2;
  }
  return 0;
}
