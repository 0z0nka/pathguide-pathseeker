import { GRID } from '../map/geometry.ts';
import type { FrameAnalysisResult } from './detector.ts';
import { snapFootprintOrigin } from './detector.ts';

export type CameraSizeMode = 'camera' | 'lodge';
export type CameraBackgroundMode = 'camera' | 'existing';

/** Привязка физической метки (жетона `'token:<id>'` или подложки `'pad:<key>'`) к участнику кампании. */
export interface CameraBinding {
  sourceKey: string;
  actorId: string;
  label?: string;
}

export type CameraTrackAction =
  | { type: 'place'; actorId: string; col: number; row: number; x: number; y: number; sourceKey: string }
  | { type: 'move'; tokenId: string; actorId: string; col: number; row: number; x: number; y: number; fromParked: boolean; sourceKey: string }
  | { type: 'park'; tokenId: string; actorId: string; col: number; row: number; x: number; y: number; parkSlot: number; sourceKey: string };

export interface TrackerSceneState {
  cols: number;
  rows: number;
  tokens: readonly { id: string; actorId: string; x: number; y: number; width: number; parked?: boolean; parkSlot?: number | null }[];
}

export interface CameraTrackerOptions {
  missingFramesToPark?: number;
  edgeHysteresis?: number;
  sizeMode?: CameraSizeMode;
  originCol?: number;
  originRow?: number;
}

interface TrackedEntry {
  missingFrames: number;
  parked: boolean;
  /** Последняя подтверждённая физическая клетка (в координатах сцены, с учётом originCol/originRow). */
  lastPhysicalCell: { col: number; row: number } | null;
  /** Если Ведущий подвинул жетон мышкой, ждём, пока физическую фишку сдвинут с этой клетки. */
  manualOverrideAnchor: { col: number; row: number } | null;
  /** Кандидат на переход через границу клетки при гистерезисе. */
  pendingCell: { col: number; row: number; streak: number } | null;
}

/**
 * Детерминированный трекер состояния жетонов и подложек под камерой:
 * - антидребезг на границах клеток;
 * - защита ручных перетаскиваний Ведущим (жетон остаётся на месте, пока физическую фишку реально не сдвинут);
 * - вылет убранных фишек на запасную полосу за краем карты после 2–3 пропущенных кадров;
 * - мгновенное возвращение на стол при повторном появлении;
 * - поддержка обоих режимов размера крупных существ («По камере» и «По Ложе»).
 */
export class CameraTracker {
  private readonly entries = new Map<string, TrackedEntry>();
  private missingFramesToPark: number;
  private edgeHysteresis: number;
  private sizeMode: CameraSizeMode;
  private originCol: number;
  private originRow: number;

  constructor(options: CameraTrackerOptions = {}) {
    this.missingFramesToPark = Math.max(1, Math.min(10, Math.round(options.missingFramesToPark ?? 3)));
    this.edgeHysteresis = Math.max(0, Math.min(0.4, options.edgeHysteresis ?? 0.18));
    this.sizeMode = options.sizeMode ?? 'lodge';
    this.originCol = Math.round(options.originCol ?? 0);
    this.originRow = Math.round(options.originRow ?? 0);
  }

  configure(options: CameraTrackerOptions): void {
    if (options.missingFramesToPark !== undefined) {
      this.missingFramesToPark = Math.max(1, Math.min(10, Math.round(options.missingFramesToPark)));
    }
    if (options.edgeHysteresis !== undefined) {
      this.edgeHysteresis = Math.max(0, Math.min(0.4, options.edgeHysteresis));
    }
    if (options.sizeMode !== undefined) {
      this.sizeMode = options.sizeMode;
    }
    if (options.originCol !== undefined) {
      this.originCol = Math.round(options.originCol);
    }
    if (options.originRow !== undefined) {
      this.originRow = Math.round(options.originRow);
    }
  }

  reset(): void {
    this.entries.clear();
  }

  /** Ведущий вручную подвинул жетон мышкой в Ложе: не перетираем его, пока физическую фишку не сдвинут. */
  notifyManualMove(actorId: string, bindings: readonly CameraBinding[]): void {
    for (const b of bindings) {
      if (b.actorId !== actorId) continue;
      const entry = this.entryFor(b.sourceKey);
      if (entry.lastPhysicalCell) {
        entry.manualOverrideAnchor = { ...entry.lastPhysicalCell };
      } else {
        // Фишка пока не видна — следующий кадр, который её найдёт, сам задаст новую точку.
        entry.manualOverrideAnchor = { col: -9999, row: -9999 };
      }
      entry.pendingCell = null;
    }
  }

  private entryFor(key: string): TrackedEntry {
    let e = this.entries.get(key);
    if (!e) {
      e = {
        missingFrames: 0,
        parked: false,
        lastPhysicalCell: null,
        manualOverrideAnchor: null,
        pendingCell: null,
      };
      this.entries.set(key, e);
    }
    return e;
  }

  private pickParkSlot(scene: TrackerSceneState, reservedSlots: Set<number>): { slot: number; col: number; row: number } {
    let slot = 0;
    while (reservedSlots.has(slot)) slot++;
    reservedSlots.add(slot);
    const maxRows = Math.max(4, Math.floor(scene.rows));
    const lane = Math.floor(slot / maxRows);
    const row = slot % maxRows;
    const col = scene.cols + 1 + lane * 2;
    return { slot, col, row };
  }

  /**
   * Сравнивает текущий распознанный кадр с состоянием сцены и возвращает минимальный список команд
   * для Ложи (`place`, `move`, `park`). При `analysis.ok === false` не делает никаких перемещений.
   */
  processFrame(
    analysis: FrameAnalysisResult,
    scene: TrackerSceneState,
    bindings: readonly CameraBinding[],
    actorSizes: ReadonlyMap<string, number>,
  ): CameraTrackAction[] {
    if (!analysis.ok) return [];

    const actions: CameraTrackAction[] = [];
    const tokenByActor = new Map<string, TrackerSceneState['tokens'][number]>();
    const reservedSlots = new Set<number>();
    for (const tok of scene.tokens) {
      tokenByActor.set(tok.actorId, tok);
      if (tok.parked && typeof tok.parkSlot === 'number' && tok.parkSlot >= 0) {
        reservedSlots.add(tok.parkSlot);
      }
    }

    const tokenObs = new Map(analysis.tokens.map((t) => [`token:${t.id}`, t]));
    const padObs = new Map(analysis.heroPads.map((p) => [`pad:${p.key}`, p]));

    for (const binding of bindings) {
      if (!binding.actorId) continue;
      const entry = this.entryFor(binding.sourceKey);
      const sceneToken = tokenByActor.get(binding.actorId);
      const rawActorSize = actorSizes.get(binding.actorId) ?? sceneToken?.width ?? 1;
      const clampedActorSize = (rawActorSize >= 4 ? 4 : rawActorSize >= 3 ? 3 : rawActorSize >= 2 ? 2 : 1) as 1 | 2 | 3 | 4;

      const tHit = tokenObs.get(binding.sourceKey);
      const pHit = padObs.get(binding.sourceKey);

      if (tHit || pHit) {
        const cellX = tHit ? tHit.cellX : pHit!.cellX;
        const cellY = tHit ? tHit.cellY : pHit!.cellY;
        const effSize: 1 | 2 | 3 | 4 =
          tHit && this.sizeMode === 'camera'
            ? (tHit.detectedRingSize ?? 1)
            : clampedActorSize;

        const orig = snapFootprintOrigin(cellX, cellY, effSize);
        const col = orig.col + this.originCol;
        const row = orig.row + this.originRow;
        const wasParked = entry.parked || Boolean(sceneToken?.parked);
        entry.missingFrames = 0;

        // Если актёра ещё нет на карте — ставим сразу.
        if (!sceneToken) {
          entry.parked = false;
          entry.lastPhysicalCell = { col, row };
          entry.manualOverrideAnchor = null;
          entry.pendingCell = null;
          actions.push({ type: 'place', actorId: binding.actorId, col, row, x: col * GRID, y: row * GRID, sourceKey: binding.sourceKey });
          continue;
        }

        // Если жетон был припаркован за краем — возвращаем на стол немедленно.
        if (wasParked) {
          entry.parked = false;
          entry.lastPhysicalCell = { col, row };
          entry.manualOverrideAnchor = null;
          entry.pendingCell = null;
          actions.push({
            type: 'move',
            tokenId: sceneToken.id,
            actorId: binding.actorId,
            col,
            row,
            x: col * GRID,
            y: row * GRID,
            fromParked: true,
            sourceKey: binding.sourceKey,
          });
          continue;
        }

        // Проверка ручного перетаскивания Ведущим: пока фишка не сдвинута со старого места, не мешаем.
        if (entry.manualOverrideAnchor) {
          if (entry.manualOverrideAnchor.col === -9999) {
            entry.manualOverrideAnchor = { col, row };
            entry.lastPhysicalCell = { col, row };
            continue;
          }
          if (col === entry.manualOverrideAnchor.col && row === entry.manualOverrideAnchor.row) {
            entry.lastPhysicalCell = { col, row };
            continue;
          }
          // Фишку реально сдвинули рукой на столе — снимаем ручную защиту.
          entry.manualOverrideAnchor = null;
        }

        // Антидребезг на самой границе соседней клетки
        if (entry.lastPhysicalCell && (col !== entry.lastPhysicalCell.col || row !== entry.lastPhysicalCell.row)) {
          const dc = Math.abs(col - entry.lastPhysicalCell.col);
          const dr = Math.abs(row - entry.lastPhysicalCell.row);
          const nearBoundary = (() => {
            if (dc + dr !== 1) return false;
            if (effSize % 2 === 0) {
              const fracX = Math.abs(cellX - Math.round(cellX));
              const fracY = Math.abs(cellY - Math.round(cellY));
              return (dc === 1 && fracX < this.edgeHysteresis) || (dr === 1 && fracY < this.edgeHysteresis);
            }
            const fracX = cellX - Math.floor(cellX);
            const fracY = cellY - Math.floor(cellY);
            const nearX = Math.min(fracX, 1 - fracX) < this.edgeHysteresis;
            const nearY = Math.min(fracY, 1 - fracY) < this.edgeHysteresis;
            return (dc === 1 && nearX) || (dr === 1 && nearY);
          })();

          if (nearBoundary) {
            if (entry.pendingCell && entry.pendingCell.col === col && entry.pendingCell.row === row) {
              entry.pendingCell.streak++;
            } else {
              entry.pendingCell = { col, row, streak: 1 };
            }
            if (entry.pendingCell.streak < 2) continue;
          }
        }

        entry.pendingCell = null;
        entry.lastPhysicalCell = { col, row };

        const curCol = Math.round(sceneToken.x / GRID);
        const curRow = Math.round(sceneToken.y / GRID);
        if (col !== curCol || row !== curRow) {
          actions.push({
            type: 'move',
            tokenId: sceneToken.id,
            actorId: binding.actorId,
            col,
            row,
            x: col * GRID,
            y: row * GRID,
            fromParked: false,
            sourceKey: binding.sourceKey,
          });
        }
        continue;
      }

      // Метка не найдена в этом чистом кадре: копим пропуски, потом аккуратно паркуем за край.
      entry.pendingCell = null;
      if (!sceneToken || sceneToken.parked || entry.parked) {
        if (sceneToken?.parked) entry.parked = true;
        continue;
      }
      entry.missingFrames++;
      if (entry.missingFrames >= this.missingFramesToPark) {
        const spot = this.pickParkSlot(scene, reservedSlots);
        entry.parked = true;
        entry.lastPhysicalCell = null;
        entry.manualOverrideAnchor = null;
        actions.push({
          type: 'park',
          tokenId: sceneToken.id,
          actorId: binding.actorId,
          col: spot.col,
          row: spot.row,
          x: spot.col * GRID,
          y: spot.row * GRID,
          parkSlot: spot.slot,
          sourceKey: binding.sourceKey,
        });
      }
    }

    return actions;
  }
}
