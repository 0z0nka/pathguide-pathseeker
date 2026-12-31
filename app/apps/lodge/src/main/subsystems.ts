import { randomUUID } from 'node:crypto';
import {
  applyChaseProgress,
  applyResearchProgress,
  clampReputation,
  createDefaultSubsystem,
  infiltrationAwarenessDelta,
  infiltrationCurrentDcMod,
  reputationTierOf,
  SUBSYSTEM_KIND_LABELS,
  subsystemOutcomePoints,
  toPhoneSubsystem,
  upgradeOutcomeOneStep,
  type Outcome,
  type PhoneSubsystem,
  type SubsystemKind,
  type SubsystemScene,
} from '@lodge/core';
import { parseDurationSeconds } from '@lodge/data';
import type { DiagnosticLog } from '@lodge/sync';
import type { ActionResult, SubsystemEdit, SubsystemRollRequest } from '../shared/types';
import type { CampaignStore } from './campaigns';
import type { EngineService } from './engine-service';

interface SubsystemUndoPayload {
  sceneId: string;
  previous: SubsystemScene | null;
}

const OUTCOME_LABELS: Record<Outcome, string> = {
  criticalSuccess: 'Критический успех',
  success: 'Успех',
  failure: 'Провал',
  criticalFailure: 'Критический провал',
};

/**
 * Служба всех шести подсистем PF2e GM Core Remaster (часть 10.6).
 * Хранит сцены в открытой кампании, пишет все изменения в журнал с полной отменой (Undo)
 * и передаёт на телефоны игроков строго безспойлерный срез (без КС и скрытых заметок).
 */
export class SubsystemsService {
  private list: SubsystemScene[] = [];
  private campaignId: string | null = null;
  onChanged: () => void = () => undefined;

  constructor(
    private readonly engine: EngineService,
    private readonly store: CampaignStore,
    private readonly log: DiagnosticLog,
  ) {
    this.engine.onSubsystemUndo = (data) => this.undo(data);
  }

  private sync(): void {
    const id = this.store.openId;
    if (id === this.campaignId) return;
    this.campaignId = id;
    this.list = id ? this.parse(this.store.subsystems()) : [];
  }

  private parse(raw: unknown[]): SubsystemScene[] {
    const out: SubsystemScene[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const s = item as Partial<SubsystemScene>;
      if (typeof s.id !== 'string' || typeof s.kind !== 'string' || typeof s.name !== 'string') continue;
      out.push(structuredClone(s as SubsystemScene));
    }
    return out;
  }

  private save(): void {
    if (!this.store.openId) return;
    this.store.saveSubsystems(this.list);
    this.onChanged();
  }

  private partyLevel(): number {
    const heroes = this.engine.actorList().filter((a) => a.type === 'character' && a.alliance === 'party' && !a.masterId);
    if (!heroes.length) return 1;
    const sum = heroes.reduce((acc, h) => acc + (Number(h.level) || 1), 0);
    return Math.max(0, Math.round(sum / heroes.length));
  }

  views(): SubsystemScene[] {
    this.sync();
    return structuredClone(this.list);
  }

  phoneView(): PhoneSubsystem[] {
    this.sync();
    return this.list
      .map((scene) => toPhoneSubsystem(scene))
      .filter((item): item is PhoneSubsystem => item !== null);
  }

  private undo(data: unknown): void {
    this.sync();
    if (!data || typeof data !== 'object') return;
    const payload = data as SubsystemUndoPayload;
    if (typeof payload.sceneId !== 'string') return;
    const idx = this.list.findIndex((s) => s.id === payload.sceneId);
    if (payload.previous === null) {
      if (idx >= 0) this.list.splice(idx, 1);
    } else if (idx >= 0) {
      this.list[idx] = structuredClone(payload.previous);
    } else {
      this.list.push(structuredClone(payload.previous));
    }
    this.save();
  }

  private find(id: string): SubsystemScene | null {
    this.sync();
    return this.list.find((s) => s.id === id) ?? null;
  }

  private recordChange(
    scene: SubsystemScene,
    snapshotBefore: SubsystemScene | null,
    title: string,
    lines: string[],
    opts: { actorId?: string | null; actorName?: string; roll?: import('@lodge/core').RollResult; secret?: boolean } = {},
  ): void {
    const undoPayload: SubsystemUndoPayload = { sceneId: scene.id, previous: snapshotBefore };
    this.engine.recordSubsystemEvent(
      {
        kind: opts.roll ? 'roll' : 'action',
        actorId: opts.actorId ?? null,
        actorName: opts.actorName ?? scene.name,
        title,
        lines,
        ...(opts.roll ? { roll: opts.roll } : {}),
        ...(opts.secret ? { secret: true } : {}),
      },
      undoPayload,
    );
  }

  edit(action: SubsystemEdit): ActionResult {
    this.sync();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    try {
      switch (action.type) {
        case 'create': {
          const kind: SubsystemKind = action.kind;
          const scene = createDefaultSubsystem(kind, action.name ?? SUBSYSTEM_KIND_LABELS[kind], this.partyLevel(), () => randomUUID().slice(0, 12));
          // Для Погони автоматически добавляем героев группы участниками, чтобы сразу можно было вести сцену.
          if (kind === 'chase' && scene.chase) {
            const heroes = this.engine.actorList().filter((a) => a.type === 'character' && a.alliance === 'party' && !a.masterId);
            scene.chase.participants = heroes.map((h) => ({
              id: randomUUID().slice(0, 10),
              name: h.name,
              side: 'party',
              actorId: h.id,
              obstacleIndex: 0,
              pointsOnCurrent: 0,
              actedThisRound: false,
            }));
          }
          this.list.unshift(scene);
          this.save();
          this.log.add('info', `Создана подсистема «${scene.name}» (${SUBSYSTEM_KIND_LABELS[kind]})`);
          return { ok: true, id: scene.id };
        }
        case 'update': {
          const idx = this.list.findIndex((s) => s.id === action.scene.id);
          if (idx < 0) return { ok: false, error: 'Сцена не найдена' };
          const updated: SubsystemScene = { ...structuredClone(action.scene), updatedAt: Date.now() };
          this.list[idx] = updated;
          this.save();
          return { ok: true, id: updated.id };
        }
        case 'duplicate': {
          const src = this.find(action.id);
          if (!src) return { ok: false, error: 'Сцена не найдена' };
          const copy: SubsystemScene = {
            ...structuredClone(src),
            id: randomUUID().slice(0, 12),
            name: `${src.name} (копия)`,
            shown: false,
            completed: false,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };
          this.list.unshift(copy);
          this.save();
          return { ok: true, id: copy.id };
        }
        case 'toggleShown': {
          const scene = this.find(action.id);
          if (!scene) return { ok: false, error: 'Сцена не найдена' };
          scene.shown = action.shown;
          scene.updatedAt = Date.now();
          this.save();
          return { ok: true };
        }
        case 'toggleCompleted': {
          const scene = this.find(action.id);
          if (!scene) return { ok: false, error: 'Сцена не найдена' };
          scene.completed = action.completed;
          if (action.completed) scene.shown = false;
          scene.updatedAt = Date.now();
          this.save();
          return { ok: true };
        }
        case 'delete': {
          const idx = this.list.findIndex((s) => s.id === action.id);
          if (idx < 0) return { ok: false, error: 'Сцена не найдена' };
          this.list.splice(idx, 1);
          this.save();
          return { ok: true };
        }
        case 'nextRound': {
          const scene = this.find(action.sceneId);
          if (!scene) return { ok: false, error: 'Сцена не найдена' };
          const before = structuredClone(scene);
          let note = '';
          let stepSeconds = 0;
          if (scene.kind === 'victory' && scene.victory) {
            scene.victory.round += 1;
            const u = scene.victory.timeUnit;
            stepSeconds = u === 'rounds' ? 6 : u === 'minutes' ? 60 : u === 'hours' ? 3600 : u === 'days' ? 86400 : 0;
            note = `Раунд ${scene.victory.round}${scene.victory.maxRounds ? ` / ${scene.victory.maxRounds}` : ''}`;
          } else if (scene.kind === 'chase' && scene.chase) {
            scene.chase.round += 1;
            stepSeconds = 6;
            for (const p of scene.chase.participants) p.actedThisRound = false;
            note = `Погоня · раунд ${scene.chase.round}${scene.chase.maxRounds ? ` / ${scene.chase.maxRounds}` : ''}`;
          } else if (scene.kind === 'influence' && scene.influence) {
            scene.influence.round += 1;
            scene.influence.actedActorIds = [];
            const parsed = parseDurationSeconds(scene.influence.roundDuration || '15 мин');
            stepSeconds = parsed.seconds ?? 900;
            note = `Влияние · раунд ${scene.influence.round}${scene.influence.maxRounds ? ` / ${scene.influence.maxRounds}` : ''}`;
          } else if (scene.kind === 'research' && scene.research) {
            scene.research.elapsed += 1;
            const u = scene.research.timeUnit;
            stepSeconds = u === 'hours' ? 3600 : u === 'days' ? 86400 : 7 * 86400;
            const unit = u === 'hours' ? 'ч.' : u === 'days' ? 'дн.' : 'нед.';
            note = `Исследование · прошло ${scene.research.elapsed} ${unit}${scene.research.limit ? ` из ${scene.research.limit}` : ''}`;
          } else {
            return { ok: false, error: 'У этой подсистемы нет счётчика раундов' };
          }
          scene.updatedAt = Date.now();
          this.save();
          if (scene.advanceClock !== false && stepSeconds > 0) {
            void this.engine.timeAdvance(stepSeconds);
          }
          this.recordChange(scene, before, `${scene.name}: ${note}`, []);
          return { ok: true, note };
        }
        case 'spendEdge': {
          const scene = this.find(action.sceneId);
          if (!scene?.infiltration) return { ok: false, error: 'Сцена проникновения не найдена' };
          if (scene.infiltration.edgePoints <= 0) return { ok: false, error: 'Очков преимущества больше нет' };
          const before = structuredClone(scene);
          scene.infiltration.edgePoints -= 1;
          scene.updatedAt = Date.now();
          this.save();
          const msg = `Потрачено Очко преимущества (+1 степень успеха)${action.note ? `: ${action.note}` : ''} · осталось ${scene.infiltration.edgePoints}`;
          this.recordChange(scene, before, `${scene.name}: ${msg}`, []);
          return { ok: true, note: msg };
        }
        case 'adjust': {
          const scene = this.find(action.sceneId);
          if (!scene) return { ok: false, error: 'Сцена не найдена' };
          const before = structuredClone(scene);
          const { title, lines } = this.applyAdjustment(scene, action);
          scene.updatedAt = Date.now();
          this.save();
          this.recordChange(scene, before, `${scene.name}: ${title}`, lines, {
            actorId: action.actorId ?? null,
            actorName: action.actorId ? this.engine.actorName(action.actorId) : scene.name,
          });
          return { ok: true, note: title };
        }
      }
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
  }

  private applyAdjustment(
    scene: SubsystemScene,
    action: Extract<SubsystemEdit, { type: 'adjust' }>,
  ): { title: string; lines: string[] } {
    const lines: string[] = [];
    const effectiveOutcome =
      action.outcome && action.spendEdge && scene.infiltration && scene.infiltration.edgePoints > 0
        ? upgradeOutcomeOneStep(action.outcome)
        : action.outcome;
    if (action.outcome && action.spendEdge && scene.infiltration && scene.infiltration.edgePoints > 0) {
      scene.infiltration.edgePoints -= 1;
      lines.push(`Потрачено Очко преимущества: ${OUTCOME_LABELS[action.outcome]} → ${OUTCOME_LABELS[effectiveOutcome!]}`);
    }
    const delta = effectiveOutcome ? subsystemOutcomePoints(effectiveOutcome) : Math.trunc(Number(action.delta ?? 0));
    const sign = delta > 0 ? `+${delta}` : String(delta);

    if (scene.kind === 'victory' && scene.victory) {
      const counter = (action.targetId ? scene.victory.counters.find((c) => c.id === action.targetId) : null) ?? scene.victory.counters[0];
      if (!counter) throw new Error('Счётчик не найден');
      counter.points = Math.max(0, counter.points + delta);
      if (action.reason) lines.push(action.reason);
      return { title: `${counter.name} ${sign} → ${counter.points}${counter.target ? `/${counter.target}` : ''}`, lines };
    }

    if (scene.kind === 'chase' && scene.chase) {
      const obsIdx =
        action.targetId !== undefined && action.targetId !== null
          ? scene.chase.obstacles.findIndex((o) => o.id === action.targetId)
          : Math.max(0, scene.chase.obstacles.findIndex((o) => !o.overcome));
      const idx = obsIdx >= 0 ? obsIdx : 0;
      const obsName = scene.chase.obstacles[idx]?.name ?? 'Препятствие';
      const { overcomeNames } = applyChaseProgress(scene.chase, idx, delta, action.participantId ?? null);
      if (overcomeNames.length) lines.push(`Преодолено: ${overcomeNames.join(', ')}`);
      if (action.reason) lines.push(action.reason);
      return { title: `${obsName}: ${sign} ОП`, lines };
    }

    if (scene.kind === 'influence' && scene.influence) {
      const npc = (action.targetId ? scene.influence.npcs.find((n) => n.id === action.targetId) : null) ?? scene.influence.npcs[0];
      if (!npc) throw new Error('Собеседник не найден');
      npc.points = Math.max(0, npc.points + delta);
      if (action.actorId && !scene.influence.actedActorIds.includes(action.actorId)) {
        scene.influence.actedActorIds.push(action.actorId);
      }
      if (action.reason) lines.push(action.reason);
      return { title: `${npc.name}: Влияние ${sign} → ${npc.points}`, lines };
    }

    if (scene.kind === 'research' && scene.research) {
      const src = action.targetId ? scene.research.sources.find((s) => s.id === action.targetId) : null;
      const res = applyResearchProgress(scene.research, src?.id ?? '', delta);
      if (src && res.exhausted) lines.push(`Источник «${src.name}» исчерпан (${src.earnedPoints}/${src.maxPoints})`);
      if (action.reason) lines.push(action.reason);
      return {
        title: `${src ? `${src.name}: ` : ''}${res.applied >= 0 ? `+${res.applied}` : res.applied} ОИ → всего ${scene.research.points}`,
        lines,
      };
    }

    if (scene.kind === 'infiltration' && scene.infiltration) {
      if (action.targetKind === 'awareness') {
        scene.infiltration.awarenessPoints = Math.max(0, scene.infiltration.awarenessPoints + delta);
        if (action.reason) lines.push(action.reason);
        return { title: `Насторожённость ${sign} → ${scene.infiltration.awarenessPoints}`, lines };
      }
      if (action.targetKind === 'edge') {
        scene.infiltration.edgePoints = Math.max(0, scene.infiltration.edgePoints + delta);
        return { title: `Очки преимущества ${sign} → ${scene.infiltration.edgePoints}`, lines };
      }
      const obj = (action.targetId ? scene.infiltration.objectives.find((o) => o.id === action.targetId) : null) ?? scene.infiltration.objectives[0];
      const awarenessGain = effectiveOutcome ? infiltrationAwarenessDelta(effectiveOutcome) : 0;
      if (awarenessGain > 0) {
        scene.infiltration.awarenessPoints += awarenessGain;
        lines.push(`Насторожённость +${awarenessGain} → ${scene.infiltration.awarenessPoints}`);
      }
      if (obj) {
        obj.currentPoints = Math.max(0, obj.currentPoints + delta);
        if (obj.currentPoints >= Math.max(1, obj.requiredPoints)) obj.completed = true;
        else obj.completed = false;
      }
      scene.infiltration.infiltrationPoints = Math.max(0, scene.infiltration.infiltrationPoints + Math.max(0, delta));
      if (action.reason) lines.push(action.reason);
      return {
        title: `${obj ? `${obj.name}: ` : ''}${sign} ОПр${obj ? ` (${obj.currentPoints}/${obj.requiredPoints})` : ''}`,
        lines,
      };
    }

    if (scene.kind === 'reputation' && scene.reputation) {
      const faction = (action.targetId ? scene.reputation.factions.find((f) => f.id === action.targetId) : null) ?? scene.reputation.factions[0];
      if (!faction) throw new Error('Фракция не найдена');
      const prevTier = reputationTierOf(faction.points);
      faction.points = clampReputation(faction.points + delta);
      const nextTier = reputationTierOf(faction.points);
      faction.log.push({
        id: randomUUID().slice(0, 10),
        at: Date.now(),
        delta,
        reason: action.reason?.trim() || 'Изменение репутации',
      });
      if (prevTier.id !== nextTier.id) {
        lines.push(`Отношение изменилось: ${prevTier.label} → ${nextTier.label}`);
      }
      return {
        title: `${faction.name}: ${sign} → ${faction.points} (${nextTier.label})`,
        lines,
      };
    }

    return { title: 'Изменение сцены', lines };
  }

  /**
   * Выполняет проверку подсистемы за выбранного героя — в Ложе или через запрос на телефон игрока,
   * автоматически применяет степень успеха к подсистеме и записывает всё в журнал с Undo.
   */
  async rollCheck(request: SubsystemRollRequest): Promise<ActionResult & { note?: string }> {
    this.sync();
    if (!this.store.openId) return { ok: false, error: 'Сначала открой кампанию' };
    const scene = this.find(request.sceneId);
    if (!scene) return { ok: false, error: 'Сцена не найдена' };
    const before = structuredClone(scene);

    let effectiveDc = Math.trunc(request.dc);
    const dcNotes: string[] = [];
    if (scene.kind === 'infiltration' && scene.infiltration) {
      const awMod = infiltrationCurrentDcMod(scene.infiltration);
      if (awMod !== 0) {
        effectiveDc += awMod;
        dcNotes.push(`+${awMod} от Насторожённости (${scene.infiltration.awarenessPoints})`);
      }
    }
    if (scene.kind === 'influence' && scene.influence && request.targetId && request.targetKind === 'influence-npc') {
      const npc = scene.influence.npcs.find((n) => n.id === request.targetId);
      if (npc) {
        for (const w of npc.weaknesses) {
          if (w.active && w.dcMod) {
            effectiveDc += w.dcMod;
            dcNotes.push(`${w.dcMod > 0 ? `+${w.dcMod}` : w.dcMod} (${w.text})`);
          }
        }
        for (const r of npc.resistances) {
          if (r.active && r.dcMod) {
            effectiveDc += r.dcMod;
            dcNotes.push(`${r.dcMod > 0 ? `+${r.dcMod}` : r.dcMod} (${r.text})`);
          }
        }
      }
    }

    const hideDc = Boolean(scene.hideDcFromPlayers);
    const title = request.title?.trim() || `${scene.name}: ${request.skillLabel}`;
    const rolled = await this.engine.runSubsystemCheck({
      actorId: request.actorId,
      mode: request.mode,
      skillSlug: request.skillSlug,
      skillLabel: request.skillLabel,
      dc: effectiveDc,
      secret: Boolean(request.secret),
      hideDc,
      title,
    });
    if (rolled.cancelled) return { ok: false, canceled: true };
    if (!rolled.ok || !rolled.result || rolled.result.kind !== 'check') {
      return { ok: false, error: rolled.error ?? 'Проверка не состоялась' };
    }
    const chk = rolled.result;
    const outcome = chk.outcome ?? 'failure';
    const lines: string[] = [];
    if (dcNotes.length) lines.push(`Поправки КС: ${dcNotes.join(', ')}`);

    if (request.targetKind === 'influence-discovery') {
      if (scene.influence && !scene.influence.actedActorIds.includes(request.actorId)) {
        scene.influence.actedActorIds.push(request.actorId);
      }
      const verdict =
        outcome === 'criticalSuccess'
          ? 'Крит. успех: раскрываются 2 сведения (слабость / навык / сопротивление / порог)'
          : outcome === 'success'
            ? 'Успех: раскрывается 1 сведение о собеседнике'
            : outcome === 'criticalFailure'
              ? 'Крит. провал: ложное сведение или штраф к следующему влиянию'
              : 'Провал: ничего нового не узнано';
      lines.push(verdict);
      scene.updatedAt = Date.now();
      this.save();
      this.recordChange(scene, before, `${title} — ${chk.outcomeLabel ?? ''}`, lines, {
        actorId: request.actorId,
        actorName: chk.actorName,
        roll: chk,
        secret: Boolean(request.secret),
      });
      return { ok: true, note: verdict };
    }

    const reasonDc = hideDc ? '' : ` против КС ${effectiveDc}`;
    const adj = this.applyAdjustment(scene, {
      type: 'adjust',
      sceneId: scene.id,
      targetId: request.targetId ?? null,
      participantId: request.participantId ?? null,
      actorId: request.actorId,
      outcome,
      reason: `${chk.actorName}: ${request.skillLabel} (${chk.total}${reasonDc}, ${chk.outcomeLabel ?? ''})`,
    });
    lines.push(...adj.lines);
    scene.updatedAt = Date.now();
    this.save();
    this.recordChange(scene, before, `${title} → ${adj.title}`, lines, {
      actorId: request.actorId,
      actorName: chk.actorName,
      roll: chk,
      secret: Boolean(request.secret),
    });
    return { ok: true, note: `${chk.outcomeLabel ?? ''}: ${adj.title}` };
  }
}
