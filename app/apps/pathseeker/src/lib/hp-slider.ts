/**
 * Чистая математика компактной точки-ползунка на полоске ОЗ (Путеискатель).
 *
 * Правила перетаскивания:
 * - Движение влево (урон): сначала сгорают временные ОЗ (`temp`), и только потом обычные ОЗ (`hp`).
 *   На левом краю полоски всегда достижимо 0 ОЗ и 0 временных ОЗ.
 * - Движение вправо (лечение): временные ОЗ не меняются, обычные ОЗ растут до `maxHp`.
 */

export interface HpDragStart {
  startHp: number;
  startTemp: number;
  maxHp: number;
  barLeft: number;
  barWidth: number;
}

export interface HpDragResult {
  nextHp: number;
  nextTemp: number;
  /** Изменение суммы (hp + temp) относительно начала перетаскивания: отрицательное при уроне, положительное при лечении. */
  delta: number;
  /** Доля [0..1] для положения точки на полоске. */
  ratio: number;
}

/** Оптимистично зафиксированное значение ОЗ, пока с сервера/движка не пришёл обновлённый лист. */
export interface HpPendingCommit {
  actorId: string;
  hp: number;
  temp: number;
  baseHp: number;
  baseTemp: number;
  token: number;
  settled: boolean;
}

export function resolveShownHp(
  sheetHp: number,
  sheetTemp: number,
  actorId: string | null | undefined,
  drag: HpDragResult | null,
  pending: HpPendingCommit | null,
): { hp: number; temp: number; shouldClearPending: boolean } {
  if (drag) {
    return { hp: drag.nextHp, temp: drag.nextTemp, shouldClearPending: false };
  }
  if (pending) {
    if (pending.actorId !== (actorId ?? '')) {
      return { hp: sheetHp, temp: sheetTemp, shouldClearPending: true };
    }
    if (sheetHp === pending.hp && sheetTemp === pending.temp) {
      return { hp: sheetHp, temp: sheetTemp, shouldClearPending: true };
    }
    if (pending.settled && (sheetHp !== pending.baseHp || sheetTemp !== pending.baseTemp)) {
      return { hp: sheetHp, temp: sheetTemp, shouldClearPending: true };
    }
    return { hp: pending.hp, temp: pending.temp, shouldClearPending: false };
  }
  return { hp: sheetHp, temp: sheetTemp, shouldClearPending: false };
}

export function computeHpDrag(start: HpDragStart, clientX: number): HpDragResult {
  const maxHp = Math.max(1, Math.trunc(start.maxHp));
  const startHp = Math.max(0, Math.min(maxHp, Math.trunc(start.startHp)));
  const startTemp = Math.max(0, Math.trunc(start.startTemp));
  const barWidth = Math.max(1, start.barWidth);
  const barLeft = start.barLeft;
  const barRight = barLeft + barWidth;
  const startBarX = barLeft + (startHp / maxHp) * barWidth;
  const clampedX = Math.max(barLeft, Math.min(barRight, clientX));

  let nextHp = startHp;
  let nextTemp = startTemp;

  if (clampedX <= startBarX) {
    if (startBarX > barLeft) {
      const totalPool = startHp + startTemp;
      const frac = (startBarX - clampedX) / (startBarX - barLeft);
      const loss = Math.round(frac * totalPool);
      const tempBurn = Math.min(startTemp, loss);
      nextTemp = startTemp - tempBurn;
      nextHp = Math.max(0, startHp - (loss - tempBurn));
    } else {
      // startHp === 0: влево тянуть некуда, временные ОЗ не трогаем.
      nextHp = 0;
      nextTemp = startTemp;
    }
  } else {
    const rightSpan = barRight - startBarX;
    if (rightSpan > 0) {
      const frac = (clampedX - startBarX) / rightSpan;
      const gain = Math.round(frac * (maxHp - startHp));
      nextHp = Math.min(maxHp, startHp + gain);
    } else {
      nextHp = maxHp;
    }
    nextTemp = startTemp;
  }

  const delta = nextHp + nextTemp - (startHp + startTemp);
  const ratio = Math.max(0, Math.min(1, (clampedX - barLeft) / barWidth));
  return { nextHp, nextTemp, delta, ratio };
}
