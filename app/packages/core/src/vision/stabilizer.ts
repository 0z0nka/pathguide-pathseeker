import type { DetectedHeroPad, DetectedToken, FrameAnalysisResult } from './detector.ts';

export interface FrameStabilizerOptions {
  /** Сколько пропущенных кадров подряд удерживать подтверждённый жетон/подложку, чтобы не мигали. */
  holdMissedFrames?: number;
  /** Сколько кадров подряд нужно для подтверждения слабого/нового жетона или сомнительного скачка. */
  confirmWeakFrames?: number;
  /** Порог скачка в клетках, при котором слабое совпадение требует подтверждения на нескольких кадрах. */
  teleportCells?: number;
}

interface StableTokenEntry {
  last: DetectedToken;
  missed: number;
}

interface PendingTokenEntry {
  last: DetectedToken;
  streak: number;
}

interface StablePadEntry {
  last: DetectedHeroPad;
  missed: number;
}

interface PendingPadEntry {
  last: DetectedHeroPad;
  streak: number;
}

const SAME_SPOT_MM = 15;

/**
 * Стабилизатор кадров распознавания против мигания и дублей на одной точке:
 * - одиночный смазанный кадр не сбрасывает уже подтверждённые жетоны и подложки;
 * - новые сомнительные совпадения (с исправлением ошибки или низким контрастом) должны подтвердиться на 2 кадрах подряд;
 * - смена ID на уже занятой физической точке (< 15 мм) всегда требует подтверждения на 2 кадрах подряд (защита от бликов-подмен);
 * - удержание пропущенного ID никогда не создаёт дубль поверх другого жетона в той же точке (< 15 мм);
 * - сомнительный «телепорт» подтверждённого жетона больше чем на 3 клетки требует подтверждения, не дёргая карту.
 */
export class FrameStabilizer {
  private readonly holdMissedFrames: number;
  private readonly confirmWeakFrames: number;
  private readonly teleportCells: number;

  private readonly activeTokens = new Map<number, StableTokenEntry>();
  private readonly pendingTokens = new Map<number, PendingTokenEntry>();
  private readonly activePads = new Map<string, StablePadEntry>();
  private readonly pendingPads = new Map<string, PendingPadEntry>();

  constructor(options: FrameStabilizerOptions = {}) {
    this.holdMissedFrames = Math.max(0, Math.round(options.holdMissedFrames ?? 1));
    this.confirmWeakFrames = Math.max(1, Math.round(options.confirmWeakFrames ?? 2));
    this.teleportCells = Math.max(1, options.teleportCells ?? 3);
  }

  reset(): void {
    this.activeTokens.clear();
    this.pendingTokens.clear();
    this.activePads.clear();
    this.pendingPads.clear();
  }

  update(raw: FrameAnalysisResult): FrameAnalysisResult {
    if (!raw.ok) return raw;

    const seenTokenIds = new Set<number>(raw.tokens.map((t) => t.id));
    const outTokens: DetectedToken[] = [];

    for (const tok of raw.tokens) {
      const isStrong = tok.hamming === 0 && tok.contrast >= 40 && tok.confidence >= 0.88;
      const existing = this.activeTokens.get(tok.id);

      if (existing) {
        const jumpCells = Math.hypot(tok.cellX - existing.last.cellX, tok.cellY - existing.last.cellY);
        const suspiciousJump = jumpCells > this.teleportCells && tok.hamming >= 1;

        if (suspiciousJump) {
          const pend = this.pendingTokens.get(tok.id);
          if (pend && Math.hypot(tok.cellX - pend.last.cellX, tok.cellY - pend.last.cellY) <= 1.2) {
            pend.streak += 1;
            pend.last = tok;
          } else {
            this.pendingTokens.set(tok.id, { last: tok, streak: 1 });
          }
          const curPend = this.pendingTokens.get(tok.id)!;
          if (curPend.streak >= this.confirmWeakFrames) {
            this.pendingTokens.delete(tok.id);
            existing.last = tok;
            existing.missed = 0;
            outTokens.push(tok);
          } else {
            existing.missed += 1;
            if (existing.missed <= this.holdMissedFrames) {
              outTokens.push(existing.last);
            } else {
              this.activeTokens.delete(tok.id);
            }
          }
          continue;
        }

        this.pendingTokens.delete(tok.id);
        const distMm = Math.hypot(tok.centerMm.x - existing.last.centerMm.x, tok.centerMm.y - existing.last.centerMm.y);
        const smoothed: DetectedToken =
          distMm < 2.5
            ? {
                ...tok,
                centerMm: {
                  x: existing.last.centerMm.x * 0.35 + tok.centerMm.x * 0.65,
                  y: existing.last.centerMm.y * 0.35 + tok.centerMm.y * 0.65,
                },
                centerSrc: {
                  x: existing.last.centerSrc.x * 0.35 + tok.centerSrc.x * 0.65,
                  y: existing.last.centerSrc.y * 0.35 + tok.centerSrc.y * 0.65,
                },
                cellX: existing.last.cellX * 0.35 + tok.cellX * 0.65,
                cellY: existing.last.cellY * 0.35 + tok.cellY * 0.65,
              }
            : tok;
        existing.last = smoothed;
        existing.missed = 0;
        outTokens.push(smoothed);
        continue;
      }

      // Новый жетон: проверяем, не занята ли эта же точка другим активным ID, временно пропавшим в этом кадре.
      let conflictingActiveId: number | null = null;
      for (const [occId, occEntry] of this.activeTokens.entries()) {
        if (seenTokenIds.has(occId)) continue;
        if (Math.hypot(tok.centerMm.x - occEntry.last.centerMm.x, tok.centerMm.y - occEntry.last.centerMm.y) < SAME_SPOT_MM) {
          conflictingActiveId = occId;
          break;
        }
      }

      if (isStrong && conflictingActiveId === null) {
        this.pendingTokens.delete(tok.id);
        this.activeTokens.set(tok.id, { last: tok, missed: 0 });
        outTokens.push(tok);
      } else {
        const pend = this.pendingTokens.get(tok.id);
        if (pend && Math.hypot(tok.cellX - pend.last.cellX, tok.cellY - pend.last.cellY) <= 1.2) {
          pend.streak += 1;
          pend.last = tok;
        } else {
          this.pendingTokens.set(tok.id, { last: tok, streak: 1 });
        }
        const curPend = this.pendingTokens.get(tok.id)!;
        if (curPend.streak >= this.confirmWeakFrames) {
          this.pendingTokens.delete(tok.id);
          if (conflictingActiveId !== null) {
            this.activeTokens.delete(conflictingActiveId);
          }
          this.activeTokens.set(tok.id, { last: tok, missed: 0 });
          outTokens.push(tok);
        }
      }
    }

    // Удержание пропущенных подтверждённых жетонов на holdMissedFrames кадров — без дубля на уже занятой точке.
    for (const [id, entry] of [...this.activeTokens.entries()]) {
      if (seenTokenIds.has(id)) continue;
      const occupied = outTokens.some(
        (ot) => Math.hypot(ot.centerMm.x - entry.last.centerMm.x, ot.centerMm.y - entry.last.centerMm.y) < SAME_SPOT_MM,
      );
      if (occupied) {
        this.activeTokens.delete(id);
        continue;
      }
      entry.missed += 1;
      if (entry.missed <= this.holdMissedFrames) {
        outTokens.push(entry.last);
      } else {
        this.activeTokens.delete(id);
      }
    }
    for (const id of [...this.pendingTokens.keys()]) {
      if (!seenTokenIds.has(id)) this.pendingTokens.delete(id);
    }

    // Стабилизация цветных подложек
    const seenPadKeys = new Set<string>();
    const outPads: DetectedHeroPad[] = [];
    for (const pad of raw.heroPads) {
      seenPadKeys.add(pad.key);
      const existing = this.activePads.get(pad.key);
      if (existing) {
        this.pendingPads.delete(pad.key);
        existing.last = pad;
        existing.missed = 0;
        outPads.push(pad);
        continue;
      }
      if (pad.cornerHits >= 3) {
        this.pendingPads.delete(pad.key);
        this.activePads.set(pad.key, { last: pad, missed: 0 });
        outPads.push(pad);
      } else {
        const pend = this.pendingPads.get(pad.key);
        if (pend && Math.hypot(pad.cellX - pend.last.cellX, pad.cellY - pend.last.cellY) <= 1.2) {
          pend.streak += 1;
          pend.last = pad;
        } else {
          this.pendingPads.set(pad.key, { last: pad, streak: 1 });
        }
        const curPend = this.pendingPads.get(pad.key)!;
        if (curPend.streak >= this.confirmWeakFrames) {
          this.pendingPads.delete(pad.key);
          this.activePads.set(pad.key, { last: pad, missed: 0 });
          outPads.push(pad);
        }
      }
    }
    for (const [key, entry] of [...this.activePads.entries()]) {
      if (seenPadKeys.has(key)) continue;
      entry.missed += 1;
      if (entry.missed <= this.holdMissedFrames) {
        outPads.push(entry.last);
      } else {
        this.activePads.delete(key);
      }
    }
    for (const key of [...this.pendingPads.keys()]) {
      if (!seenPadKeys.has(key)) this.pendingPads.delete(key);
    }

    outTokens.sort((a, b) => a.id - b.id);
    return {
      ...raw,
      tokens: outTokens,
      heroPads: outPads,
    };
  }
}
