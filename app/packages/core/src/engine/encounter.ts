/**
 * Встреча (бой) для экрана: участники в порядке ходов, раунд, чей ход, сложность и опыт.
 * Считает всё система PF2e (встреча — её EncounterPF2e); здесь — простой вид без ссылок на движок.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import type { RollInput } from './rolls.ts';
import { secretStealthSummaries } from './stealth.ts';
import { detectRegenerationInfo, readAbilityRecharges, readRegenerationDeactivation } from './npc-creature-auto.ts';

type Any = any;
const G = globalThis as Any;
const num = (value: Any, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

export interface CombatantView {
  id: string;
  actorId: string;
  name: string;
  img: string | null;
  type: string;
  /** «party» — группа, «opposition» — враги, null — ни те ни другие. */
  alliance: string | null;
  level: number;
  initiative: number | null;
  /** Чем бросали инициативу: «Восприятие», «Скрытность». */
  initiativeStatistic: string | null;
  /** Модификатор инициативы — для подсказки. */
  initiativeMod: number | null;
  hidden: boolean;
  defeated: boolean;
  delayed: boolean;
  /** Имя раскрыто игрокам . */
  revealed: boolean;
  hp: { value: number; max: number; temp: number } | null;
  ac: number | null;
  conditions: { slug: string; name: string; value: number | null; gmOnly?: boolean }[];
  /** Эффекты с длительностью: «Поднять щит · 1 раунд». */
  effects: { name: string; remaining: string | null }[];
  /** id актёров (например, следопытов), отметивших этого участника как «Добычу». */
  huntedBy?: string[];
  /** Регенерация существа (Блок 6.2). */
  regeneration?: { value: number; active: boolean; deactivatedBy: string[]; byLabel?: string | null; atZeroAlive: boolean } | null;
  /** Активные перезарядки способностей существа (Блок 6.3). */
  recharges?: { itemId: string; name: string; remaining: number }[];
}

export type ThreatRating = 'trivial' | 'low' | 'moderate' | 'severe' | 'extreme';

export interface EncounterMetricsView {
  threat: ThreatRating;
  threatLabel: string;
  /** Опыт за встречу всего и сколько получит каждый персонаж. */
  xpTotal: number;
  xpPerPlayer: number;
  budget: Record<ThreatRating, number>;
  partyLevel: number;
  partySize: number;
  /** Разбивка вклада врагов и ловушек (простые ловушки по правилам PF2e дают 1/5 опыта сложных). */
  breakdown?: { name: string; level: number; xp: number; kind: 'npc' | 'simple-hazard' | 'complex-hazard' }[];
}

export interface EncounterView {
  id: string;
  name: string;
  active: boolean;
  started: boolean;
  round: number;
  /** Чей сейчас ход. */
  currentId: string | null;
  /** Кто ходит следующим: для напоминания «ты следующий». */
  nextId: string | null;
  /** Участники в порядке ходов; отложившие ход — в конце. */
  combatants: CombatantView[];
  metrics: EncounterMetricsView | null;
}

export interface EncounterBrief {
  id: string;
  name: string;
  active: boolean;
  round: number;
  size: number;
}

export const THREAT_LABELS: Record<ThreatRating, string> = { trivial: 'тривиальная', low: 'низкая', moderate: 'умеренная', severe: 'серьёзная', extreme: 'смертельная' };

function remainingText(effect: Any): string | null {
  const duration = effect.system?.duration;
  if (!duration || duration.unit === 'unlimited') return null;
  if (duration.unit === 'encounter') return 'до конца боя';
  const remaining = effect.remainingDuration?.remaining;
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return null;
  if (remaining >= 60) return `${Math.round(remaining / 60)} мин.`;
  const rounds = Math.max(0, Math.ceil(remaining / 6));
  return rounds <= 0 ? 'до конца хода' : `${rounds} раунд.`;
}

export function encounterName(combat: Any): string {
  const name = combat.name;
  return typeof name === 'string' && name.trim() ? name : 'Встреча';
}

export function combatantView(combatant: Any): CombatantView {
  const actor = combatant.actor;
  const hp = actor?.system?.attributes?.hp;
  const statistic = combatant.flags?.pf2e?.initiativeStatistic;
  return {
    id: combatant.id,
    actorId: String(combatant.actorId ?? ''),
    name: actor?.name ?? combatant.name ?? '—',
    img: actor?.img ?? null,
    type: actor?.type ?? 'npc',
    alliance: actor?.alliance ?? null,
    level: num(actor?.level),
    initiative: typeof combatant.initiative === 'number' ? combatant.initiative : null,
    initiativeStatistic: statistic ? String(actor?.getStatistic?.(statistic)?.label ?? statistic) : null,
    initiativeMod: typeof actor?.initiative?.mod === 'number' ? actor.initiative.mod : null,
    hidden: Boolean(combatant.hidden),
    defeated: Boolean(combatant.defeated),
    delayed: Boolean(combatant.flags?.lodge?.delayed),
    revealed: Boolean(combatant.flags?.lodge?.revealed),
    hp: hp && typeof hp.max === 'number' ? { value: num(hp.value), max: num(hp.max), temp: num(hp.temp) } : null,
    ac: typeof actor?.system?.attributes?.ac?.value === 'number' ? actor.system.attributes.ac.value : null,
    conditions: [
      ...(actor?.conditions?.active ?? []).map((condition: Any) => ({
        slug: String(condition.slug ?? ''),
        name: String(condition.name ?? ''),
        value: typeof condition.value === 'number' ? condition.value : null,
      })),
      ...secretStealthSummaries(actor).map((s) => ({
        slug: `secret-${s.state}`,
        name: s.shortName,
        value: null,
        gmOnly: true,
      })),
    ],
    effects: (actor?.itemTypes?.effect ?? []).filter((effect: Any) => !effect.isExpired && !effect.flags?.lodge?.afflictionEffectId).map((effect: Any) => ({ name: String(effect.name), remaining: remainingText(effect) })),
    huntedBy: (G.game?.actors?.contents ?? [])
      .filter((other: Any) =>
        (other.itemTypes?.effect ?? []).some(
          (effect: Any) =>
            (effect.slug === 'effect-hunt-prey' ||
              effect.sourceId === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ' ||
              effect._stats?.compendiumSource === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ') &&
            Array.isArray(effect.flags?.lodge?.huntedPreyTargetIds) &&
            effect.flags.lodge.huntedPreyTargetIds.includes(combatant.actorId),
        ),
      )
      .map((other: Any) => String(other.id)),
    ...(() => {
      const regen = detectRegenerationInfo(actor);
      const deact = readRegenerationDeactivation(actor);
      const rechargesMap = readAbilityRecharges(actor);
      const recharges = Object.entries(rechargesMap).map(([itemId, r]) => ({ itemId, name: r.name, remaining: r.remaining }));
      return {
        ...(regen
          ? {
              regeneration: {
                value: regen.value,
                active: !deact,
                deactivatedBy: regen.deactivatedByLabels,
                byLabel: deact?.byLabel ?? null,
                atZeroAlive: !deact && hp && typeof hp.value === 'number' && hp.value <= 0,
              },
            }
          : {}),
        ...(recharges.length ? { recharges } : {}),
      };
    })(),
  };
}

/**
 * Сложность встречи и опыт — расчётом системы (calculateXP). Группа — персонажи, которые участвуют во встрече;
 * если их во встрече ещё нет, — все персонажи кампании из группы.
 */
export function encounterMetrics(combat: Any): EncounterMetricsView | null {
  const calculate = G.game.pf2e?.gm?.calculateXP;
  if (typeof calculate !== 'function') return null;
  const actors: Any[] = combat.combatants.contents.map((combatant: Any) => combatant.actor).filter(Boolean);
  const isPartyCharacter = (actor: Any): boolean => actor.type === 'character' && actor.alliance === 'party' && !['minion', 'eidolon'].some((trait) => actor.system?.traits?.value?.includes(trait));
  let party = actors.filter(isPartyCharacter);
  if (!party.length) party = (G.game.actors?.contents ?? []).filter(isPartyCharacter);
  const opposition = [...new Set(actors.filter((actor) => (actor.alliance === 'opposition' || actor.type === 'hazard') && !party.includes(actor)))];
  if (!party.length || !opposition.length) return null;
  const partyLevel = Math.round(party.reduce((sum, actor) => sum + num(actor.level), 0) / party.length);
  try {
    const pwol = Boolean(G.game.pf2e?.settings?.variants?.pwol?.enabled);
    const result = calculate(
      partyLevel,
      party.length,
      opposition.filter((actor) => actor.type === 'character' || actor.type === 'npc').map((actor) => num(actor.level)),
      opposition.filter((actor) => actor.type === 'hazard'),
      { pwol },
    );
    const breakdown = opposition.map((actor) => {
      const level = num(actor.level);
      const isHazard = actor.type === 'hazard';
      const kind: 'npc' | 'simple-hazard' | 'complex-hazard' = isHazard ? (actor.isComplex ? 'complex-hazard' : 'simple-hazard') : 'npc';
      const single = calculate(partyLevel, party.length, isHazard ? [] : [level], isHazard ? [actor] : [], { pwol });
      return { name: String(actor.name ?? '—'), level, xp: num(single?.totalXP), kind };
    });
    const threat = String(result.rating) as ThreatRating;
    return {
      threat,
      threatLabel: THREAT_LABELS[threat] ?? threat,
      xpTotal: num(result.totalXP),
      xpPerPlayer: num(result.xpPerPlayer),
      budget: result.encounterBudgets,
      partyLevel,
      partySize: party.length,
      breakdown,
    };
  } catch {
    return null;
  }
}

export function encounterView(combat: Any): EncounterView {
  const turns: Any[] = combat.turns?.length ? combat.turns : combat.combatants.contents;
  const ordered = [...turns.filter((combatant) => !combatant.flags?.lodge?.delayed), ...turns.filter((combatant) => combatant.flags?.lodge?.delayed)];
  return {
    id: combat.id,
    name: encounterName(combat),
    active: Boolean(combat.active),
    started: Boolean(combat.started),
    round: num(combat.round),
    currentId: combat.started ? (combat.combatant?.id ?? null) : null,
    nextId: combat.started ? (combat.nextCombatant?.id ?? null) : null,
    combatants: ordered.map((combatant) => combatantView(combatant)),
    metrics: encounterMetrics(combat),
  };
}

export function encounterBrief(combat: Any): EncounterBrief {
  return { id: combat.id, name: encounterName(combat), active: Boolean(combat.active), round: num(combat.round), size: combat.combatants?.size ?? 0 };
}

/** Что сделать со встречей. Без encounterId — с идущей (активной) встречей. */
export type EncounterCommand =
  | { type: 'create'; name?: string }
  | { type: 'activate'; encounterId: string }
  | { type: 'rename'; encounterId?: string; name: string }
  | { type: 'delete'; encounterId: string }
  | { type: 'add'; encounterId?: string; actorIds: string[]; hidden?: boolean }
  | { type: 'remove'; combatantId: string }
  | { type: 'initiative'; combatantId: string; value: number | null }
  | { type: 'rollInitiative'; combatantIds?: string[]; which?: 'all' | 'npc' | 'unrolled'; inputs?: Record<string, RollInput | null> }
  | { type: 'start' }
  | { type: 'next' }
  | { type: 'previous' }
  | { type: 'cancel' }
  | { type: 'end' }
  | { type: 'delay'; combatantId: string }
  | { type: 'return'; combatantId: string }
  | { type: 'hidden'; combatantId: string; value: boolean }
  | { type: 'defeated'; combatantId: string; value: boolean }
  | { type: 'reveal'; combatantId: string; value: boolean }
  | { type: 'move'; combatantId: string; direction: 'up' | 'down' }
  | { type: 'awardXp'; xp?: number };

/** Что случилось на стыке ходов: продолжительный урон, быстрое лечение, испуг, истёкшие эффекты, напоминания. */
export interface TurnItem {
  kind: 'persistent' | 'healing' | 'temp-hp' | 'frightened' | 'stunned' | 'expired' | 'sustain' | 'sustain-missed' | 'recovery' | 'dying' | 'affliction' | 'aura' | 'note';
  actorId: string;
  actorName: string;
  text: string;
  /** Уже сделано само (настройка «делать само»). */
  done: boolean;
  /** Скрыто от телефонов игроков (например, нераскрытый недуг). */
  hidden?: boolean;
  /** ID недуга для динамической маскировки/раскрытия на телефонах. */
  afflictionId?: string;
  /** Что можно нажать, если не сделано: применить урон или лечение, проверка восстановления, снизить испуг, недуг, спасбросок ауры. */
  action?:
    | { type: 'apply'; messageId: string; heal?: boolean }
    | { type: 'recovery'; conditionId: string; dc: number }
    | { type: 'dying'; dc: number }
    | { type: 'affliction'; afflictionId: string }
    | { type: 'affliction-damage'; afflictionId: string; formula: string; title: string }
    | { type: 'sustain-missed'; spellId: string; name: string; rank: number }
    | { type: 'aura-save'; sourceActorId: string; actionId: string; name: string; statistic: 'fortitude' | 'reflex' | 'will'; dc: number; basic: boolean; targetId: string }
    | {
        type: 'recurring-tick';
        casterId: string;
        casterName: string;
        targetId: string;
        targetName: string;
        spellId: string;
        spellName: string;
        kind: 'healing' | 'damage' | 'temp-hp' | 'save' | 'attack' | 'reminder';
        formula: string;
        damageType: string | null;
        doubled: boolean;
        note?: string | null;
      }
    | { type: 'frightened' };
}

export interface SustainReminderSpell {
  id: string;
  spellId: string;
  name: string;
  rank: number;
  remaining: string | null;
  auraRadius: number | null;
  expandStep: number | null;
  canExpand: boolean;
}

export interface SustainReminder {
  id: string;
  actorId: string;
  actorName: string;
  round: number;
  spells: SustainReminderSpell[];
}

export interface TurnAfflictionPrompt {
  actorId: string;
  actorName: string;
  afflictionId: string;
  name: string;
  kindLabel: string;
  stage: number;
  stageCount: number;
  stageText: string;
  save: 'fortitude' | 'reflex' | 'will';
  saveLabel: string;
  dc: number;
  damageFormula: string | null;
  damageLabel: string | null;
  damageItemIndex: number | null;
  saveItemIndex: number;
}

export interface TurnReport {
  round: number;
  ended: { actorId: string; name: string } | null;
  started: { actorId: string; name: string } | null;
  items: TurnItem[];
  afflictionPrompts?: TurnAfflictionPrompt[];
  sustainReminder?: SustainReminder;
}
