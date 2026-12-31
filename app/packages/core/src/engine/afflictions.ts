/**
 * Яды, болезни и проклятия  + отслеживание поддерживаемых заклинаний (sustain).
 * Хранение состояния: actor.flags.lodge.afflictions и actor.flags.lodge.sustained.
 * По умолчанию недуги скрыты от игрока (revealed: false): телефон видит только кнопку спасброска и КС.
 */
import { extractSpeedPenalty, parseDurationDice, type AfflictionKind, type AfflictionSave, type ParsedAffliction, type ParsedAfflictionStage } from '@lodge/data';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const G = globalThis as Any;

export type AfflictionInput = ParsedAffliction & { revealed?: boolean; onsetStartStage?: number; onsetRollOverride?: number };

export interface OnsetStartedEvent {
  id: string;
  name: string;
  stage: number;
  stageText: string;
  revealed: boolean;
  conditionsApplied: string[];
}

export interface AfflictionState {
  id: string;
  name: string;
  kind: AfflictionKind;
  save: AfflictionSave;
  dc: number;
  virulent: boolean;
  onsetSeconds: number | null;
  onsetText: string;
  /** Какую стадию активировать после окончания инкубации (по умолчанию 1; на крит. провале препарата — 2). */
  onsetStartStage?: number;
  maxDurationSeconds: number | null;
  maxDurationText: string;
  /** 0 — инкубационный период (начало), 1..N — активная стадия. */
  stage: number;
  stages: ParsedAfflictionStage[];
  revealed: boolean;
  appliedAt: number;
  nextSaveAt: number | null;
  dueCount: number;
  /** Обстоятельственный бонус/штраф от «Лечить болезнь» на следующий спасбросок (+2 / +4 / -2). */
  treatBonus: number;
  /** Для заразных (virulent) нужно два последовательных успеха для снижения на 1 стадию. */
  virulentSuccesses: number;
  /** Слаг-метки состояний, наложенных текущей стадией этого недуга. */
  stageSlugs: string[];
  /** Точные состояния (и значения) текущей стадии, наложенные этим недугом. */
  stageConditions?: { slug: string; value?: number }[];
  /** Оставшееся время (сек) до следующей проверки стадии в бою (-6 с за конец хода). */
  combatCountdown?: number | null;
  /** Оставшееся время (сек) до максимальной длительности недуга в бою (-6 с за конец хода). */
  combatMaxRemaining?: number | null;
  sourceUuid: string | null;
}

export interface ParsedAfflictionDamage {
  formula: string;
  types: string[];
  label: string;
}

export interface TurnEndAfflictionDue {
  id: string;
  name: string;
  kind: AfflictionKind;
  kindLabel: string;
  save: AfflictionSave;
  saveLabel: string;
  dc: number;
  stage: number;
  stageCount: number;
  stageText: string;
  damage: ParsedAfflictionDamage | null;
  revealed: boolean;
  treatBonus: number;
}

export interface AfflictionView {
  id: string;
  name: string;
  kind: AfflictionKind;
  kindLabel: string;
  save: AfflictionSave;
  saveLabel: string;
  dc: number;
  virulent: boolean;
  stage: number;
  stageCount: number;
  stageText: string;
  nextSaveText: string;
  dueCount: number;
  revealed: boolean;
  treatBonus: number;
  maxDurationText: string;
  sourceUuid: string | null;
  /** Описание стадий для fallback-карточки недуга (если источник удалён). */
  onsetText?: string;
  stages?: { stage: number; durationText: string; text: string }[];
}

export interface SustainedRecurringSpec {
  itemCast?: import('./item-spells.ts').ItemCastContext;
  dc?: number;
  kind: 'healing' | 'damage' | 'save' | 'attack' | 'temp-hp' | 'reminder';
  trigger: 'on-sustain' | 'caster-turn-start' | 'caster-turn-end' | 'target-turn-start' | 'target-turn-end';
  formula: string;
  damageType?: string | null;
  doubled?: boolean;
  targetIds: string[];
  linkedTargetEffects?: { actorId: string; effectId: string }[];
  save?: { statistic: 'fortitude' | 'reflex' | 'will'; basic: boolean } | null;
  note?: string | null;
}

export interface SustainedSpellEntry {
  id: string;
  spellId: string;
  name: string;
  rank: number;
  expiresAt: number | null;
  totalRounds: number | null;
  mode?: 'mandatory' | 'optional';
  spellSlug?: string | null;
  sustainedThisRound?: boolean;
  expandedThisRound?: boolean;
  linkedEffectIds?: string[];
  recurring?: SustainedRecurringSpec | null;
  expandAura?: {
    stepFeet: number;
    maxFeet: number | null;
    currentFeet: number;
    triggerSave?: boolean;
  } | null;
}

export interface SustainedSpellView {
  id: string;
  spellId: string;
  name: string;
  rank: number;
  remaining: string | null;
  mode: 'mandatory' | 'optional';
  sustainedThisRound: boolean;
  auraRadius: number | null;
  expandStep: number | null;
  expandMax: number | null;
  canExpand: boolean;
  triggerSaveOnExpand?: boolean;
}

const KIND_LABELS: Record<AfflictionKind, string> = {
  poison: 'Яд',
  disease: 'Болезнь',
  curse: 'Проклятие',
  drug: 'Препарат',
};

const SAVE_LABELS: Record<AfflictionSave, string> = {
  fortitude: 'Стойкость',
  reflex: 'Рефлекс',
  will: 'Воля',
};

function randomId(): string {
  return G.foundry?.utils?.randomID?.(12) ?? Math.random().toString(36).slice(2, 12);
}

export function readAfflictions(actor: Any): AfflictionState[] {
  const raw = actor?.flags?.lodge?.afflictions;
  return Array.isArray(raw) ? raw.map((item) => structuredClone(item) as AfflictionState) : [];
}

async function writeAfflictions(actor: Any, list: AfflictionState[]): Promise<void> {
  await actor.update({ 'flags.lodge.afflictions': list });
}

export function readSustained(actor: Any): SustainedSpellEntry[] {
  const raw = actor?.flags?.lodge?.sustained;
  return Array.isArray(raw) ? raw.map((item) => structuredClone(item) as SustainedSpellEntry) : [];
}

async function writeSustained(actor: Any, list: SustainedSpellEntry[]): Promise<void> {
  await actor.update({ 'flags.lodge.sustained': list });
}

function formatSecondsLeft(seconds: number): string {
  if (seconds <= 0) return 'пора сейчас';
  if (seconds >= 86400) {
    const d = Math.round(seconds / 86400);
    return `через ${d} дн.`;
  }
  if (seconds >= 3600) {
    const h = Math.round(seconds / 3600);
    return `через ${h} ч.`;
  }
  if (seconds >= 60) {
    const m = Math.round(seconds / 60);
    return `через ${m} мин.`;
  }
  const r = Math.max(1, Math.ceil(seconds / 6));
  return `через ${r} раунд.`;
}

function stageIntervalSeconds(entry: AfflictionState): number | null {
  if (entry.stage === 0) return entry.onsetSeconds;
  const current = entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null;
  if (!current) return null;
  if (current.durationSeconds !== null) return current.durationSeconds;
  // Если в описании стадии явно есть «в день» без скобок
  if (/(?:в день|per day|daily|1 day|1 день)/i.test(current.text)) return 86400;
  return null;
}

function isDailyAffliction(entry: AfflictionState): boolean {
  const interval = stageIntervalSeconds(entry);
  return interval !== null && interval >= 86400;
}

async function syncStageSpeedEffect(actor: Any, entry: AfflictionState): Promise<void> {
  const existing = (actor.itemTypes?.effect ?? []).find(
    (item: Any) => item.flags?.lodge?.afflictionEffectId === entry.id,
  );
  const current = entry.stage > 0 ? (entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null) : null;
  const penalty = current ? (current.speedPenalty ?? extractSpeedPenalty(current.text, current.text)) : null;

  if (!penalty || penalty.value >= 0) {
    if (existing) {
      await actor.deleteEmbeddedDocuments('Item', [existing.id]);
    }
    return;
  }

  const displayName = entry.revealed ? entry.name : 'Неизвестный недуг';
  const rules = [
    {
      key: 'FlatModifier',
      selector: 'all-speeds',
      value: penalty.value,
      type: penalty.type,
      label: displayName,
    },
  ];
  const hiddenFlag = entry.revealed ? false : true;
  if (existing) {
    await existing.update({
      name: displayName,
      'system.rules': rules,
      'flags.lodge.afflictionHidden': hiddenFlag,
    });
    return;
  }

  await actor.createEmbeddedDocuments('Item', [
    {
      type: 'effect',
      name: displayName,
      img: 'systems/pf2e/icons/default-icons/effect.svg',
      flags: {
        lodge: {
          afflictionEffectId: entry.id,
          internalAfflictionSpeed: true,
          afflictionHidden: hiddenFlag,
        },
      },
      system: {
        description: { value: '' },
        rules,
        level: { value: 0 },
        duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
        start: { initiative: null, value: 0 },
        tokenIcon: { show: false },
      },
    },
  ]);
}

/** Минимальные значения состояний, которые сейчас удерживаются активными (стадия ≥ 1) недугами актёра. */
export function activeAfflictionConditionFloors(actor: Any): Map<string, number> {
  const floors = new Map<string, number>();
  for (const entry of readAfflictions(actor)) {
    if (entry.stage <= 0) continue;
    const current = entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null;
    const seenInEntry = new Set<string>();
    for (const cond of current?.conditions ?? []) {
      const val = cond.value !== undefined && cond.value > 0 ? cond.value : 1;
      floors.set(cond.slug, Math.max(floors.get(cond.slug) ?? 0, val));
      seenInEntry.add(cond.slug);
    }
    for (const cond of entry.stageConditions ?? []) {
      if (seenInEntry.has(cond.slug)) continue;
      const val = cond.value !== undefined && cond.value > 0 ? cond.value : 1;
      floors.set(cond.slug, Math.max(floors.get(cond.slug) ?? 0, val));
      seenInEntry.add(cond.slug);
    }
    for (const slug of entry.stageSlugs ?? []) {
      if (seenInEntry.has(slug)) continue;
      floors.set(slug, Math.max(floors.get(slug) ?? 0, 1));
    }
  }
  return floors;
}

function desiredConditionsForEntry(entry: AfflictionState): Map<string, number> {
  const map = new Map<string, number>();
  if (entry.stage <= 0) return map;
  const current = entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1];
  for (const cond of current?.conditions ?? []) {
    const val = cond.value !== undefined && cond.value > 0 ? cond.value : 1;
    map.set(cond.slug, Math.max(map.get(cond.slug) ?? 0, val));
  }
  return map;
}

function previousConditionsForEntry(entry: AfflictionState): Map<string, number> {
  const map = new Map<string, number>();
  if (entry.stageConditions?.length) {
    for (const cond of entry.stageConditions) {
      const val = cond.value !== undefined && cond.value > 0 ? cond.value : 1;
      map.set(cond.slug, Math.max(map.get(cond.slug) ?? 0, val));
    }
    return map;
  }
  for (const slug of entry.stageSlugs ?? []) map.set(slug, 1);
  return map;
}

async function syncStageEffects(actor: Any, entry: AfflictionState): Promise<void> {
  if (!actor?.createEmbeddedDocuments || !actor?.deleteEmbeddedDocuments) return;
  const current =
    entry.stage > 0
      ? (entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null)
      : null;
  const desiredUuids = new Set<string>(current?.effectUuids ?? []);
  const existingEffects: Any[] = (actor.itemTypes?.effect ?? []).filter(
    (item: Any) => item.flags?.lodge?.afflictionStageEffectId === entry.id,
  );
  const toDelete: string[] = [];
  const presentUuids = new Set<string>();
  for (const eff of existingEffects) {
    const srcUuid = String(eff._stats?.compendiumSource ?? eff.sourceId ?? '');
    if (desiredUuids.has(srcUuid)) {
      presentUuids.add(srcUuid);
    } else if (eff.id) {
      toDelete.push(String(eff.id));
    }
  }
  if (toDelete.length) {
    await actor.deleteEmbeddedDocuments('Item', toDelete);
  }
  for (const effUuid of desiredUuids) {
    if (presentUuids.has(effUuid)) continue;
    const doc = G.fromUuidSync?.(effUuid);
    if (!doc || doc.documentName !== 'Item' || doc.type !== 'effect') continue;
    const src = structuredClone(doc.toObject()) as Any;
    delete src._id;
    src._stats = { ...(src._stats ?? {}), compendiumSource: effUuid };
    src.flags = {
      ...(src.flags ?? {}),
      lodge: {
        ...(src.flags?.lodge ?? {}),
        afflictionStageEffectId: entry.id,
        afflictionHidden: !entry.revealed,
      },
    };
    await actor.createEmbeddedDocuments('Item', [src]);
  }
}

async function syncStageConditions(actor: Any, entry: AfflictionState, activeAfflictions: AfflictionState[]): Promise<string[]> {
  const prevByEntry = previousConditionsForEntry(entry);
  const nextByEntry = desiredConditionsForEntry(entry);

  // Минимальные уровни, удерживаемые ДРУГИМИ активными недугами этого актёра.
  const otherFloors = new Map<string, number>();
  for (const other of activeAfflictions) {
    if (other.id === entry.id || other.stage <= 0) continue;
    const otherDesired = desiredConditionsForEntry(other);
    for (const [slug, val] of otherDesired) {
      otherFloors.set(slug, Math.max(otherFloors.get(slug) ?? 0, val));
    }
    for (const slug of other.stageSlugs ?? []) {
      if (!otherDesired.has(slug)) otherFloors.set(slug, Math.max(otherFloors.get(slug) ?? 0, 1));
    }
  }

  const allSlugs = new Set<string>([...prevByEntry.keys(), ...nextByEntry.keys()]);
  const appliedConditions: { slug: string; value?: number }[] = [];

  for (const slug of allSlugs) {
    const prevVal = prevByEntry.get(slug) ?? 0;
    const nextVal = nextByEntry.get(slug) ?? 0;
    const otherVal = otherFloors.get(slug) ?? 0;
    const oldFloor = Math.max(prevVal, otherVal);
    const newFloor = Math.max(nextVal, otherVal);

    try {
      const existing = actor.getCondition?.(slug);
      if (newFloor > 0) {
        if (existing) {
          const isValued = existing.system?.value?.isValued === true || typeof existing.value === 'number';
          if (isValued && G.game?.pf2e?.ConditionManager?.updateConditionValue) {
            const curVal = Number(existing.value) || 0;
            if (curVal < newFloor) {
              // Поднимаем значение на месте (не удаляем и не пересоздаём — иначе LoseHitPoints снимет ОЗ дважды).
              await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, newFloor);
            } else if (newFloor < oldFloor && curVal > newFloor) {
              // Стадия облегчилась или один из недугов прошёл: мягко снижаем без повторного LoseHitPoints.
              const reduced = Math.max(newFloor, curVal - Math.max(0, oldFloor - newFloor));
              if (reduced !== curVal) {
                await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, reduced);
              }
            }
          }
        } else {
          const baseCond = G.game?.pf2e?.ConditionManager?.getCondition?.(slug);
          const isValued = baseCond?.system?.value?.isValued === true || newFloor > 1;
          await actor.increaseCondition(slug, isValued ? { value: newFloor } : {});
        }
        if (nextVal > 0) {
          const baseCond = G.game?.pf2e?.ConditionManager?.getCondition?.(slug);
          const isValued = baseCond?.system?.value?.isValued === true || nextVal > 1;
          appliedConditions.push(isValued ? { slug, value: nextVal } : { slug });
        }
      } else if (existing) {
        // Недуг больше не держит это состояние.
        const isValued = existing.system?.value?.isValued === true || typeof existing.value === 'number';
        const curVal = Number(existing.value) || 0;
        if (isValued && prevVal > 0 && curVal > prevVal && G.game?.pf2e?.ConditionManager?.updateConditionValue) {
          await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, curVal - prevVal);
        } else {
          await actor.decreaseCondition(slug, { forceRemove: true });
        }
      }
    } catch {
      // неизвестный слаг пропускаем безопасно
    }
  }

  entry.stageConditions = appliedConditions;
  await syncStageSpeedEffect(actor, entry);
  await syncStageEffects(actor, entry);
  return appliedConditions.map((c) => c.slug);
}

export async function applyAffliction(actor: Any, input: AfflictionInput, nowSeconds: number): Promise<AfflictionState> {
  const stages = (input.stages ?? []).length
    ? input.stages.map((s, idx) => ({ ...s, stage: s.stage || idx + 1 }))
    : [{ stage: 1, durationSeconds: null, durationText: '', conditions: [], damage: null, text: 'Стадия 1' }];

  // Повторная экспозиция меняет стадию, но не дату начала и не предельный срок.
  if (input.kind==='poison') {
    const list=readAfflictions(actor);
    const prev=list.find(a=>a.kind==='poison' && (input.sourceUuid && a.sourceUuid ? input.sourceUuid===a.sourceUuid : input.name===a.name));
    if(prev){
      const step=Math.max(1,input.onsetStartStage??1);
      if(prev.stage===0) {
        prev.onsetStartStage=Math.min(prev.stages.length,(prev.onsetStartStage??1)+step);
        await writeAfflictions(actor,list);
        return prev;
      }
      const updated=await setAfflictionStageManual(actor,prev.id,prev.stage+step,nowSeconds);
      return updated.entry!;
    }
  }

  // Если время наступления задано кубиками (напр. «1d4 дн.», «1d6 ч.»), бросаем его автоматически (и тайно при !revealed).
  let onsetSeconds: number | null = input.onsetSeconds ?? null;
  let onsetText = input.onsetText ?? '';
  const diceSpec = onsetText ? parseDurationDice(onsetText) : null;
  if (diceSpec) {
    let rolled = 0;
    if (typeof input.onsetRollOverride === 'number' && Number.isFinite(input.onsetRollOverride) && input.onsetRollOverride > 0) {
      rolled = Math.trunc(input.onsetRollOverride);
    } else {
      for (let i = 0; i < diceSpec.count; i++) {
        rolled += 1 + Math.floor(Math.random() * diceSpec.faces);
      }
    }
    onsetSeconds = rolled * diceSpec.unitSeconds;
    onsetText = `${rolled} ${diceSpec.unitLabel}`;
  }

  const hasOnset = Boolean(onsetSeconds && onsetSeconds > 0);
  const startStage = Math.min(stages.length, Math.max(1, Math.trunc(input.onsetStartStage ?? 1) || 1));
  const initialStage = hasOnset ? 0 : startStage;
  const firstInterval = hasOnset ? onsetSeconds! : (stages[initialStage - 1]?.durationSeconds ?? null);
  const state: AfflictionState = {
    id: randomId(),
    name: input.name.trim() || 'Недуг',
    kind: input.kind ?? 'disease',
    save: input.save ?? 'fortitude',
    dc: Math.max(1, Math.trunc(Number(input.dc) || 15)),
    virulent: Boolean(input.virulent),
    onsetSeconds,
    onsetText,
    ...(startStage > 1 && hasOnset ? { onsetStartStage: startStage } : {}),
    maxDurationSeconds: input.maxDurationSeconds ?? null,
    maxDurationText: input.maxDurationText ?? '',
    stage: initialStage,
    stages,
    revealed: input.revealed === true,
    appliedAt: nowSeconds,
    nextSaveAt: firstInterval ? nowSeconds + firstInterval : null,
    combatCountdown: firstInterval ?? null,
    combatMaxRemaining: input.maxDurationSeconds ?? null,
    dueCount: 0,
    treatBonus: 0,
    virulentSuccesses: 0,
    stageSlugs: [],
    sourceUuid: input.sourceUuid ?? null,
  };
  const list = readAfflictions(actor);
  if (initialStage > 0) {
    state.stageSlugs = await syncStageConditions(actor, state, list);
  }
  list.push(state);
  await writeAfflictions(actor, list);
  return state;
}

export async function removeAffliction(actor: Any, afflictionId: string): Promise<AfflictionState | null> {
  const list = readAfflictions(actor);
  const idx = list.findIndex((a) => a.id === afflictionId);
  if (idx < 0) return null;
  const [removed] = list.splice(idx, 1);
  removed!.stage = 0;
  await syncStageConditions(actor, removed!, list);
  await writeAfflictions(actor, list);
  return removed!;
}

export async function revealAffliction(actor: Any, afflictionId: string, revealed: boolean): Promise<boolean> {
  const list = readAfflictions(actor);
  const target = list.find((a) => a.id === afflictionId);
  if (!target) return false;
  target.revealed = revealed;
  await writeAfflictions(actor, list);
  await syncStageSpeedEffect(actor, target);
  return true;
}

/** Снимает текущее накопленное напоминание («пора») по недугу до следующего срока, не меняя стадию. */
export async function dismissAfflictionDue(actor: Any, afflictionId: string): Promise<string> {
  const list = readAfflictions(actor);
  const entry = list.find((a) => a.id === afflictionId);
  if (!entry) throw new Error('Недуг не найден');
  if (entry.dueCount === 0) return entry.name;
  entry.dueCount = 0;
  await writeAfflictions(actor, list);
  return entry.name;
}

export async function setAfflictionStageManual(actor: Any, afflictionId: string, stage: number, nowSeconds: number): Promise<{ entry: AfflictionState | null; cured: boolean }> {
  const list = readAfflictions(actor);
  const idx = list.findIndex((a) => a.id === afflictionId);
  if (idx < 0) return { entry: null, cured: false };
  const target = list[idx]!;
  if (stage <= 0) {
    target.stage = 0;
    await syncStageConditions(actor, target, list.filter((a) => a.id !== target.id));
    list.splice(idx, 1);
    await writeAfflictions(actor, list);
    return { entry: target, cured: true };
  }
  target.stage = Math.min(target.stages.length, Math.max(1, Math.trunc(stage)));
  target.virulentSuccesses = 0;
  const interval = stageIntervalSeconds(target);
  target.nextSaveAt = interval ? nowSeconds + interval : null;
  target.combatCountdown = interval ?? null;
  target.stageSlugs = await syncStageConditions(actor, target, list);
  await writeAfflictions(actor, list);
  return { entry: target, cured: false };
}

export async function resolveAfflictionSaveOutcome(
  actor: Any,
  afflictionId: string,
  outcome: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null,
  nowSeconds: number,
): Promise<{ name: string; oldStage: number; newStage: number; cured: boolean; pendingVirulent: boolean }> {
  const list = readAfflictions(actor);
  const idx = list.findIndex((a) => a.id === afflictionId);
  if (idx < 0) throw new Error('Недуг не найден');
  const entry = list[idx]!;
  const oldStage = entry.stage;
  entry.dueCount = Math.max(0, entry.dueCount - 1);
  entry.treatBonus = 0;

  let delta = 0;
  let pendingVirulent = false;

  if (entry.stage === 0) {
    // Спасбросок в конце инкубационного периода: провал запускает стадию 1 (крит. провал — 2), успех — не заболел
    if (outcome === 'criticalSuccess' || outcome === 'success') {
      delta = -1;
    } else if (outcome === 'failure') {
      entry.stage = 1;
    } else if (outcome === 'criticalFailure') {
      entry.stage = Math.min(entry.stages.length, 2);
    }
  } else if (outcome === 'criticalSuccess') {
    entry.virulentSuccesses = 0;
    delta = entry.virulent ? -1 : -2;
  } else if (outcome === 'success') {
    if (entry.virulent) {
      entry.virulentSuccesses += 1;
      if (entry.virulentSuccesses >= 2) {
        entry.virulentSuccesses = 0;
        delta = -1;
      } else {
        pendingVirulent = true;
      }
    } else {
      delta = -1;
    }
  } else if (outcome === 'failure') {
    entry.virulentSuccesses = 0;
    delta = 1;
  } else if (outcome === 'criticalFailure') {
    entry.virulentSuccesses = 0;
    delta = 2;
  }

  const nextStage = entry.stage === 0 && delta < 0 ? 0 : entry.stage === 0 ? entry.stage : Math.min(entry.stages.length, entry.stage + delta);

  if (nextStage <= 0) {
    entry.stage = 0;
    await syncStageConditions(actor, entry, list.filter((a) => a.id !== entry.id));
    list.splice(idx, 1);
    await writeAfflictions(actor, list);
    return { name: entry.name, oldStage, newStage: 0, cured: true, pendingVirulent: false };
  }

  entry.stage = nextStage;
  const interval = stageIntervalSeconds(entry);
  entry.nextSaveAt = interval ? nowSeconds + interval : null;
  entry.combatCountdown = interval ?? null;
  entry.stageSlugs = await syncStageConditions(actor, entry, list);
  await writeAfflictions(actor, list);
  return { name: entry.name, oldStage, newStage: nextStage, cured: false, pendingVirulent };
}

export async function applyTreatAfflictionOutcome(
  actor: Any,
  afflictionId: string,
  outcome: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null,
): Promise<number> {
  const list = readAfflictions(actor);
  const entry = list.find((a) => a.id === afflictionId);
  if (!entry) throw new Error('Недуг не найден');
  const bonus = outcome === 'criticalSuccess' ? 4 : outcome === 'success' ? 2 : outcome === 'criticalFailure' ? -2 : 0;
  entry.treatBonus = bonus;
  await writeAfflictions(actor, list);
  return bonus;
}

/**
 * Продвигает сроки недугов при перемотке времени, ночном отдыхе (+8 ч = 1 день для ежедневных болезней) или смене хода.
 * Возвращает список недугов, по которым пора бросать испытание (dueCount > 0), и список истёкших по maxDuration.
 */
export async function advanceAfflictions(
  actor: Any,
  nowSeconds: number,
  options: { restDays?: number; alreadyAdvancedSeconds?: number } = {},
): Promise<{
  due: { id: string; name: string; dc: number; save: AfflictionSave; dueCount: number; revealed: boolean }[];
  expired: { id: string; name: string; revealed: boolean }[];
  onsetStarted: OnsetStartedEvent[];
}> {
  const list = readAfflictions(actor);
  if (!list.length) return { due: [], expired: [], onsetStarted: [] };

  let changed = false;
  const remaining: AfflictionState[] = [];
  const expired: { id: string; name: string; revealed: boolean }[] = [];
  const onsetStarted: OnsetStartedEvent[] = [];
  const due: { id: string; name: string; dc: number; save: AfflictionSave; dueCount: number; revealed: boolean }[] = [];
  const extraRestSeconds =
    options.restDays && options.restDays > 0
      ? Math.max(0, options.restDays * 86400 - Math.max(0, Math.trunc(Number(options.alreadyAdvancedSeconds ?? 0) || 0)))
      : 0;

  for (const entry of list) {
    if (entry.maxDurationSeconds !== null && nowSeconds >= entry.appliedAt + entry.maxDurationSeconds) {
      entry.stage = 0;
      await syncStageConditions(actor, entry, list.filter((a) => a.id !== entry.id));
      expired.push({ id: entry.id, name: entry.name, revealed: entry.revealed === true });
      changed = true;
      continue;
    }

    const interval = stageIntervalSeconds(entry);
    if (extraRestSeconds > 0 && isDailyAffliction(entry) && entry.nextSaveAt !== null) {
      // Ночной отдых засчитывается за 1 полный день (минус уже промотанное время отдыха),
      // поэтому ежедневные болезни просят 1 испытание, а еженедельные/многодневные отсчитывают 1 день срока.
      entry.nextSaveAt -= extraRestSeconds;
      changed = true;
    }

    if (entry.stage === 0) {
      if (interval && interval > 0) {
        let finishedAt: number | null = null;
        if (entry.nextSaveAt !== null && nowSeconds >= entry.nextSaveAt) {
          finishedAt = Math.min(nowSeconds, entry.nextSaveAt);
        }
        if (finishedAt !== null) {
          const targetStage = Math.min(entry.stages.length, Math.max(1, Math.trunc(entry.onsetStartStage ?? 1) || 1));
          entry.stage = targetStage;
          delete entry.onsetStartStage;
          entry.stageSlugs = await syncStageConditions(actor, entry, list);
          const curStageObj = entry.stages.find((s) => s.stage === targetStage) ?? entry.stages[targetStage - 1] ?? null;
          onsetStarted.push({
            id: entry.id,
            name: entry.name,
            stage: targetStage,
            stageText: curStageObj?.text ?? `Стадия ${targetStage}`,
            revealed: entry.revealed === true,
            conditionsApplied: [...entry.stageSlugs],
          });
          const stageInterval = stageIntervalSeconds(entry);
          if (stageInterval && stageInterval > 0) {
            if (nowSeconds >= finishedAt + stageInterval) {
              const steps = Math.floor((nowSeconds - finishedAt) / stageInterval);
              entry.dueCount += steps;
              entry.nextSaveAt = finishedAt + (steps + 1) * stageInterval;
            } else {
              entry.nextSaveAt = finishedAt + stageInterval;
            }
          } else {
            entry.nextSaveAt = null;
          }
          changed = true;
        }
      }
      if (entry.dueCount > 0) {
        due.push({ id: entry.id, name: entry.name, dc: entry.dc, save: entry.save, dueCount: entry.dueCount, revealed: entry.revealed === true });
      }
      if (entry.nextSaveAt !== null) entry.combatCountdown = Math.max(0, entry.nextSaveAt - nowSeconds);
      remaining.push(entry);
      continue;
    }

    if (interval && interval > 0) {
      if (entry.nextSaveAt !== null && nowSeconds >= entry.nextSaveAt) {
        const steps = 1 + Math.floor((nowSeconds - entry.nextSaveAt) / interval);
        entry.dueCount += steps;
        entry.nextSaveAt = entry.nextSaveAt + steps * interval;
        changed = true;
      }
    }

    if (entry.dueCount > 0) {
      due.push({ id: entry.id, name: entry.name, dc: entry.dc, save: entry.save, dueCount: entry.dueCount, revealed: entry.revealed === true });
    }
    if (entry.nextSaveAt !== null) entry.combatCountdown = Math.max(0, entry.nextSaveAt - nowSeconds);
    if (entry.maxDurationSeconds !== null) entry.combatMaxRemaining = Math.max(0, entry.appliedAt + entry.maxDurationSeconds - nowSeconds);
    remaining.push(entry);
  }

  if (changed) await writeAfflictions(actor, remaining);
  return { due, expired, onsetStarted };
}

const DAMAGE_WORD_TO_TYPE: Array<[RegExp, string]> = [
  [/^(?:poison|яд\w*)$/i, 'poison'],
  [/^(?:acid|кислот\w*)$/i, 'acid'],
  [/^(?:fire|огн\w*|огон\w*)$/i, 'fire'],
  [/^(?:cold|холод\w*)$/i, 'cold'],
  [/^(?:electricity|электр\w*)$/i, 'electricity'],
  [/^(?:sonic|звук\w*)$/i, 'sonic'],
  [/^(?:mental|ментал\w*|псих\w*)$/i, 'mental'],
  [/^(?:void|пустот\w*)$/i, 'void'],
  [/^(?:negative|негатив\w*)$/i, 'negative'],
  [/^(?:vitality|жизнен\w*)$/i, 'vitality'],
  [/^(?:positive|позитив\w*)$/i, 'positive'],
  [/^(?:bleed|кровотеч\w*)$/i, 'bleed'],
  [/^(?:piercing|колющ\w*)$/i, 'piercing'],
  [/^(?:slashing|рубящ\w*)$/i, 'slashing'],
  [/^(?:bludgeoning|дробящ\w*)$/i, 'bludgeoning'],
  [/^(?:spirit|духовн\w*|дух\w*)$/i, 'spirit'],
  [/^(?:force|силов\w*)$/i, 'force'],
  [/^(?:untyped)$/i, 'untyped'],
];

const DAMAGE_TYPE_RU: Record<string, string> = {
  poison: 'урона ядом',
  acid: 'урона кислотой',
  fire: 'урона огнём',
  cold: 'урона холодом',
  electricity: 'урона электричеством',
  sonic: 'урона звуком',
  mental: 'ментального урона',
  void: 'урона пустотой',
  negative: 'негативного урона',
  vitality: 'урона жизненной силой',
  positive: 'позитивного урона',
  bleed: 'кровотечения',
  piercing: 'колющего урона',
  slashing: 'рубящего урона',
  bludgeoning: 'дробящего урона',
  spirit: 'духовного урона',
  force: 'силового урона',
};

function normalizeDamageTypeToken(raw: string): string | null {
  for (const word of raw.trim().toLowerCase().split(/[\s,()]+/).filter(Boolean)) {
    if (word === 'урон' || word === 'урона' || word === 'damage' || word === 'persistent' || word === 'продолжительного' || word === 'продолжительный') continue;
    for (const [re, type] of DAMAGE_WORD_TO_TYPE) {
      if (re.test(word)) return type;
    }
  }
  return null;
}

/** Разбирает разовый (не persistent) урон стадии недуга в PF2e-формулу для performInlineDamage. */
export function parseAfflictionStageDamage(stage: ParsedAfflictionStage | null): ParsedAfflictionDamage | null {
  if (!stage) return null;
  const raw = (stage.damage && stage.damage.trim()) || '';
  const source = raw || stage.text || '';
  if (!source) return null;

  const chunks = source.split(/\s*(?:\+|;|,|\bи\b|\band\b)\s*/i).filter(Boolean);
  const terms: string[] = [];
  const types: string[] = [];
  const labels: string[] = [];

  for (const chunk of chunks) {
    if (/(?:persistent|продолжительн)/i.test(chunk)) continue;
    const m = /(\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?)\s*(.*)$/i.exec(chunk.trim());
    if (!m) continue;
    const expr = m[1]!.replace(/\s+/g, '');
    const rest = m[2]!.trim();
    const dmgType = rest ? normalizeDamageTypeToken(rest) : null;
    if (!raw && !dmgType) continue; // из свободного текста берём только если явно распознан тип урона
    if (dmgType && dmgType !== 'untyped') {
      terms.push(`${expr}[${dmgType}]`);
      if (!types.includes(dmgType)) types.push(dmgType);
      labels.push(`${expr} ${DAMAGE_TYPE_RU[dmgType] ?? dmgType}`.trim());
    } else {
      terms.push(expr);
      labels.push(`${expr} урона`);
    }
  }

  if (!terms.length) return null;
  return {
    formula: terms.length === 1 ? terms[0]! : terms.join(' + '),
    types,
    label: labels.join(' + '),
  };
}

/**
 * Продвигает все недуги актёра в конце его хода на 1 раунд (6 секунд).
 * Работает по боевому счётчику, чтобы не зависеть от того, когда в течение раунда увеличилось worldTime.
 */
export async function tickAfflictionsOnTurnEnd(
  actor: Any,
  nowSeconds: number,
): Promise<{ due: TurnEndAfflictionDue[]; expired: { id: string; name: string; revealed: boolean }[]; onsetStarted: OnsetStartedEvent[] }> {
  const list = readAfflictions(actor);
  if (!list.length) return { due: [], expired: [], onsetStarted: [] };

  let changed = false;
  const remaining: AfflictionState[] = [];
  const expired: { id: string; name: string; revealed: boolean }[] = [];
  const onsetStarted: OnsetStartedEvent[] = [];
  const due: TurnEndAfflictionDue[] = [];

  for (const entry of list) {
    const interval = stageIntervalSeconds(entry);
    let maxLeft =
      entry.combatMaxRemaining !== undefined
        ? entry.combatMaxRemaining
        : entry.maxDurationSeconds !== null
          ? Math.max(0, entry.appliedAt + entry.maxDurationSeconds - nowSeconds)
          : null;

    if (maxLeft !== null) {
      maxLeft -= 6;
      if (maxLeft <= 0) {
        entry.stage = 0;
        await syncStageConditions(actor, entry, list.filter((a) => a.id !== entry.id));
        expired.push({ id: entry.id, name: entry.name, revealed: entry.revealed === true });
        changed = true;
        continue;
      }
      entry.combatMaxRemaining = maxLeft;
      changed = true;
    }

    let countdown =
      entry.combatCountdown !== undefined
        ? entry.combatCountdown
        : entry.nextSaveAt !== null
          ? Math.max(0, entry.nextSaveAt - nowSeconds)
          : interval;

    if (entry.stage === 0) {
      if (countdown !== null && countdown > 0) {
        countdown -= 6;
        if (countdown <= 0) {
          const targetStage = Math.min(entry.stages.length, Math.max(1, Math.trunc(entry.onsetStartStage ?? 1) || 1));
          entry.stage = targetStage;
          delete entry.onsetStartStage;
          entry.stageSlugs = await syncStageConditions(actor, entry, list);
          const curStageObj = entry.stages.find((s) => s.stage === targetStage) ?? entry.stages[targetStage - 1] ?? null;
          const stage1Interval = stageIntervalSeconds(entry);
          entry.combatCountdown = stage1Interval ?? null;
          entry.nextSaveAt = stage1Interval ? nowSeconds + stage1Interval : null;
          onsetStarted.push({
            id: entry.id,
            name: entry.name,
            stage: targetStage,
            stageText: curStageObj?.text ?? `Стадия ${targetStage}`,
            revealed: entry.revealed === true,
            conditionsApplied: [...entry.stageSlugs],
          });
          changed = true;
        } else {
          entry.combatCountdown = countdown;
          entry.nextSaveAt = nowSeconds + countdown;
          changed = true;
        }
      }
      remaining.push(entry);
      continue;
    }

    let triggered = entry.dueCount > 0;
    if (countdown !== null) {
      countdown -= 6;
      if (countdown <= 0) {
        triggered = true;
        entry.combatCountdown = interval && interval > 0 ? interval : null;
        entry.nextSaveAt = interval && interval > 0 ? nowSeconds + interval : null;
      } else {
        entry.combatCountdown = countdown;
        entry.nextSaveAt = nowSeconds + countdown;
      }
      changed = true;
    } else if (interval !== null && interval > 0) {
      const nextCd = Math.max(0, interval - 6);
      if (nextCd <= 0) {
        triggered = true;
        entry.combatCountdown = interval;
        entry.nextSaveAt = nowSeconds + interval;
      } else {
        entry.combatCountdown = nextCd;
        entry.nextSaveAt = nowSeconds + nextCd;
      }
      changed = true;
    }

    if (triggered) {
      entry.dueCount = Math.max(1, entry.dueCount || 1);
      const current = entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null;
      due.push({
        id: entry.id,
        name: entry.name,
        kind: entry.kind,
        kindLabel: KIND_LABELS[entry.kind] ?? entry.kind,
        save: entry.save,
        saveLabel: SAVE_LABELS[entry.save] ?? entry.save,
        dc: entry.dc,
        stage: entry.stage,
        stageCount: entry.stages.length,
        stageText: current?.text ?? `Стадия ${entry.stage}`,
        damage: parseAfflictionStageDamage(current),
        revealed: entry.revealed,
        treatBonus: entry.treatBonus,
      });
      changed = true;
    }

    remaining.push(entry);
  }

  if (changed) await writeAfflictions(actor, remaining);
  return { due, expired, onsetStarted };
}

export function afflictionViews(actor: Any, nowSeconds: number): AfflictionView[] {
  return readAfflictions(actor).map((entry) => {
    const current = entry.stage === 0 ? null : (entry.stages.find((s) => s.stage === entry.stage) ?? entry.stages[entry.stage - 1] ?? null);
    const stageText = entry.stage === 0 ? `Инкубационный период (${entry.onsetText || 'скоро'}) — без эффектов заболевания` : current?.text ?? `Стадия ${entry.stage}`;
    const nextSaveText =
      entry.dueCount > 0
        ? `пора сейчас${entry.dueCount > 1 ? ` (×${entry.dueCount})` : ''}`
        : entry.nextSaveAt !== null
          ? formatSecondsLeft(entry.nextSaveAt - nowSeconds)
          : current?.durationText || 'вручную';
    return {
      id: entry.id,
      name: entry.name,
      kind: entry.kind,
      kindLabel: KIND_LABELS[entry.kind] ?? entry.kind,
      save: entry.save,
      saveLabel: SAVE_LABELS[entry.save] ?? entry.save,
      dc: entry.dc,
      virulent: entry.virulent,
      stage: entry.stage,
      stageCount: entry.stages.length,
      stageText,
      nextSaveText,
      dueCount: entry.dueCount,
      revealed: entry.revealed,
      treatBonus: entry.treatBonus,
      maxDurationText: entry.maxDurationText,
      sourceUuid: entry.sourceUuid,
      onsetText: entry.onsetText,
      stages: entry.stages.map((s) => ({ stage: s.stage, durationText: s.durationText, text: s.text })),
    };
  });
}

// --- Поддерживаемые заклинания (Sustain) ---

export interface EnsureSustainedInput {
  spellId: string;
  name: string;
  rank?: number;
  durationRounds?: number | null;
  mode?: 'mandatory' | 'optional';
  spellSlug?: string | null;
  linkedEffectId?: string | null;
  /** При свежем повторном сотворении — сбросить радиус ауры, ранг и длительность к начальным. */
  resetExisting?: boolean;
  recurring?: SustainedRecurringSpec | null;
  expandAura?: {
    stepFeet: number;
    maxFeet: number | null;
    currentFeet: number;
    triggerSave?: boolean;
  } | null;
}

export async function ensureSustainedSpell(
  actor: Any,
  input: EnsureSustainedInput,
  nowSeconds: number,
): Promise<SustainedSpellEntry> {
  const list = readSustained(actor);
  const idx = list.findIndex((item) => item.spellId === input.spellId);
  const rounds = typeof input.durationRounds === 'number' && input.durationRounds > 0 ? Math.trunc(input.durationRounds) : null;
  if (idx >= 0) {
    const cur = list[idx]!;
    if (input.resetExisting) {
      cur.name = input.name;
      cur.rank = input.rank ?? 1;
      cur.expiresAt = rounds !== null ? nowSeconds + rounds * 6 : null;
      cur.totalRounds = rounds;
      cur.mode = input.mode ?? cur.mode ?? 'mandatory';
      cur.spellSlug = input.spellSlug ?? cur.spellSlug ?? null;
      cur.sustainedThisRound = true;
      cur.expandedThisRound = true;
      cur.linkedEffectIds = input.linkedEffectId ? [input.linkedEffectId] : [];
      cur.expandAura = input.expandAura ? { ...input.expandAura } : null;
      cur.recurring = input.recurring ? structuredClone(input.recurring) : null;
      await writeSustained(actor, list);
      return cur;
    }
    if (input.linkedEffectId) {
      const ids = new Set(cur.linkedEffectIds ?? []);
      ids.add(input.linkedEffectId);
      cur.linkedEffectIds = [...ids];
    }
    if (input.expandAura && !cur.expandAura) {
      cur.expandAura = { ...input.expandAura };
    }
    if (input.mode && !cur.mode) cur.mode = input.mode;
    if (input.spellSlug && !cur.spellSlug) cur.spellSlug = input.spellSlug;
    if (input.recurring) cur.recurring = structuredClone(input.recurring);
    cur.sustainedThisRound = true;
    await writeSustained(actor, list);
    return cur;
  }
  const entry: SustainedSpellEntry = {
    id: randomId(),
    spellId: input.spellId,
    name: input.name,
    rank: input.rank ?? 1,
    expiresAt: rounds !== null ? nowSeconds + rounds * 6 : null,
    totalRounds: rounds,
    mode: input.mode ?? 'mandatory',
    spellSlug: input.spellSlug ?? null,
    sustainedThisRound: true,
    expandedThisRound: true,
    linkedEffectIds: input.linkedEffectId ? [input.linkedEffectId] : [],
    recurring: input.recurring ? structuredClone(input.recurring) : null,
    expandAura: input.expandAura ? { ...input.expandAura } : null,
  };
  list.push(entry);
  await writeSustained(actor, list);
  return entry;
}

export async function linkSustainedEffect(actor: Any, spellId: string, effectId: string): Promise<void> {
  const list = readSustained(actor);
  const entry = list.find((item) => item.spellId === spellId);
  if (!entry) return;
  const ids = new Set(entry.linkedEffectIds ?? []);
  if (ids.has(effectId)) return;
  ids.add(effectId);
  entry.linkedEffectIds = [...ids];
  await writeSustained(actor, list);
}

export async function markSustainedThisTurn(
  actor: Any,
  spellId: string,
  opts: { newRadius?: number; linkedEffectId?: string } = {},
): Promise<SustainedSpellEntry | null> {
  const list = readSustained(actor);
  const entry = list.find((item) => item.spellId === spellId);
  if (!entry) return null;
  entry.sustainedThisRound = true;
  if (opts.newRadius !== undefined && entry.expandAura) {
    entry.expandAura.currentFeet = opts.newRadius;
    entry.expandedThisRound = true;
  }
  if (opts.linkedEffectId) {
    const ids = new Set(entry.linkedEffectIds ?? []);
    ids.add(opts.linkedEffectId);
    entry.linkedEffectIds = [...ids];
  }
  await writeSustained(actor, list);
  return entry;
}

export async function resetSustainedTurnFlags(actor: Any): Promise<void> {
  const list = readSustained(actor);
  if (!list.length) return;
  let changed = false;
  for (const item of list) {
    if (item.sustainedThisRound || item.expandedThisRound) {
      item.sustainedThisRound = false;
      item.expandedThisRound = false;
      changed = true;
    }
  }
  if (changed) await writeSustained(actor, list);
}

export function unmaintainedMandatorySpells(actor: Any): SustainedSpellEntry[] {
  return readSustained(actor).filter((item) => (item.mode ?? 'mandatory') === 'mandatory' && !item.sustainedThisRound);
}

export async function stopSustainedSpell(
  actor: Any,
  spellId: string,
): Promise<{ removed: SustainedSpellEntry | null; linkedEffectIds: string[]; linkedTargetEffects: { actorId: string; effectId: string }[] }> {
  const list = readSustained(actor);
  const idx = list.findIndex((item) => item.spellId === spellId);
  if (idx < 0) return { removed: null, linkedEffectIds: [], linkedTargetEffects: [] };
  const [removed] = list.splice(idx, 1);
  await writeSustained(actor, list);
  return {
    removed: removed!,
    linkedEffectIds: [...(removed?.linkedEffectIds ?? [])],
    linkedTargetEffects: [...(removed?.recurring?.linkedTargetEffects ?? [])],
  };
}

export async function toggleSustainedSpell(
  actor: Any,
  input: {
    spellId: string;
    name: string;
    rank?: number;
    durationRounds?: number | null;
    active: boolean;
    mode?: 'mandatory' | 'optional';
    spellSlug?: string | null;
    expandAura?: { stepFeet: number; maxFeet: number | null; currentFeet: number; triggerSave?: boolean } | null;
  },
  nowSeconds: number,
): Promise<void> {
  if (input.active) {
    await ensureSustainedSpell(actor, input, nowSeconds);
    return;
  }
  await stopSustainedSpell(actor, input.spellId);
}

export async function advanceSustainedSpells(
  actor: Any,
  nowSeconds: number,
  combatEnded = false,
): Promise<{ names: string[]; linkedEffectIds: string[]; linkedTargetEffects: { actorId: string; effectId: string }[] }> {
  const list = readSustained(actor);
  if (!list.length) return { names: [], linkedEffectIds: [], linkedTargetEffects: [] };
  if (combatEnded) {
    await writeSustained(actor, []);
    return {
      names: list.map((s) => s.name),
      linkedEffectIds: list.flatMap((s) => s.linkedEffectIds ?? []),
      linkedTargetEffects: list.flatMap((s) => s.recurring?.linkedTargetEffects ?? []),
    };
  }
  const expired: string[] = [];
  const linkedEffectIds: string[] = [];
  const linkedTargetEffects: { actorId: string; effectId: string }[] = [];
  const next: SustainedSpellEntry[] = [];
  for (const item of list) {
    if (item.expiresAt !== null && nowSeconds >= item.expiresAt) {
      expired.push(item.name);
      linkedEffectIds.push(...(item.linkedEffectIds ?? []));
      linkedTargetEffects.push(...(item.recurring?.linkedTargetEffects ?? []));
    } else {
      next.push(item);
    }
  }
  if (expired.length) await writeSustained(actor, next);
  return { names: expired, linkedEffectIds, linkedTargetEffects };
}

export function sustainedSpellViews(actor: Any, nowSeconds: number): SustainedSpellView[] {
  return readSustained(actor).map((item) => {
    const aura = item.expandAura ?? null;
    const canExpand = Boolean(aura && (aura.maxFeet === null || aura.currentFeet < aura.maxFeet));
    return {
      id: item.id,
      spellId: item.spellId,
      name: item.name,
      rank: item.rank,
      remaining: item.expiresAt === null ? null : formatSecondsLeft(item.expiresAt - nowSeconds),
      mode: item.mode ?? 'mandatory',
      sustainedThisRound: Boolean(item.sustainedThisRound),
      auraRadius: aura ? aura.currentFeet : null,
      expandStep: aura ? aura.stepFeet : null,
      expandMax: aura ? aura.maxFeet : null,
      canExpand,
      ...(aura?.triggerSave ? { triggerSaveOnExpand: true } : {}),
    };
  });
}
