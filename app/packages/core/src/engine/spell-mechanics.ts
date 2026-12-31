/**
 * Единая схема механик заклинаний (Каркас v0.5.4).
 *
 * Каждое из 1 863 не-ритуальных заклинаний библиотеки (обычные + фокусные + чары)
 * описывается одним предсказуемым набором строительных блоков — без точечных заплаток
 * и без дублирования логики между книгой героя, свитками, палочками, посохами,
 * сердцами заклинаний, встроенными активациями предметов и существами бестиария.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { ActivationConditionEffect, SaveOutcomeKey } from './activations.ts';
import type { SpellSavePersistentSpec } from './spell-save-outcomes.ts';
import type { AreaKind, AreaSide, ExpandingAuraSpec } from './spell-areas.ts';
import type { SpellSummonView } from './summons.ts';

export type SpellAuditStatus = 'framework' | 'narrative' | 'exception';

export type SpellCastChannel =
  | 'attack'
  | 'save'
  | 'direct-damage'
  | 'effect'
  | 'summon'
  | 'counteract'
  | 'incarnate'
  | 'narrative';

export interface SpellEffectDurationSpec {
  value: number;
  unit: 'rounds' | 'minutes' | 'hours' | 'days' | 'encounter' | 'unlimited';
  expiry?: 'turn-start' | 'turn-end' | null;
  sustained?: boolean;
  untilDailyPrep?: boolean;
}

export interface SpellTempHpSpec {
  /** Формула значения (число или выражение от @rank / @baseRank / @level). */
  formula: string;
  duration: SpellEffectDurationSpec;
  target: 'self' | 'targets';
}

export interface SpellTempHpFromDamageSpec {
  ratio: 0.5 | 1;
  duration: SpellEffectDurationSpec;
  /** Только от урона по живому существу (не по нежити и не по конструктам). */
  livingOnly?: boolean;
}

export interface SyntheticSpellEffectSpec {
  /** Краткое имя эффекта (по умолчанию — название заклинания). */
  name?: string;
  /** Правила движка PF2e (FlatModifier, Resistance, Weakness, Immunity, BaseSpeed, Sense, TempHP, DamageDice, Aura и т. д.). */
  rules: Record<string, any>[];
  /** Состояния, которые накладываются вместе с эффектом. */
  conditions?: ActivationConditionEffect[];
  /** Длительность (если не задана — берётся из system.duration самого заклинания). */
  duration?: SpellEffectDurationSpec;
  /** Явное текстовое дополнение в карточку эффекта. */
  extraHtml?: string;
  /** Признак стойки (взаимоисключение стоек PF2e). */
  isStance?: boolean;
  /** Ранг-зависимые вычисления правил/имени. */
  rankAdjust?: (rank: number, baseRank: number) => Partial<Pick<SyntheticSpellEffectSpec, 'name' | 'rules' | 'extraHtml' | 'conditions'>>;
}

export interface SpellChoiceOption {
  id: string;
  label: string;
  short?: string;
  effectUuid?: string;
  syntheticEffect?: SyntheticSpellEffectSpec;
  damageType?: string;
  note?: string;
}

export interface SpellChoiceSpec {
  id: string;
  prompt: string;
  /** Если minRank задан — выбор показывается только начиная с этого ранга (или ниже maxRank). */
  minRank?: number;
  maxRank?: number;
  options: SpellChoiceOption[];
}

export interface SecondarySaveSpec {
  statistic: 'fortitude' | 'reflex' | 'will';
  basic: boolean;
  /** На крит. попадании атакой степень успеха цели сдвигается на 1 хуже. */
  upgradeOnCritHit?: boolean;
  damageFormula?: string;
  damageType?: string;
  label?: string;
}

export interface SpellOutcomeTier {
  damageMultiplier?: number | null;
  conditions?: ActivationConditionEffect[];
  effectUuids?: string[];
  syntheticEffect?: SyntheticSpellEffectSpec;
  persistent?: SpellSavePersistentSpec[];
  secondarySave?: SecondarySaveSpec;
  tempHpFromDamage?: SpellTempHpFromDamageSpec;
  /** Наложение многоступенчатого недуга (болезнь / яд / проклятие) из библиотеки или описания заклинания. */
  afflictionUuid?: string;
  afflictionStartStage?: number;
  /** Повторяющийся тик, запускаемый именно при этой степени успеха (например, «Позитивная настройка» на нежити). */
  recurring?: SpellRecurringTemplate;
  /** Если true — при успехе/крите сразу завершает эффект (напр. «Позитивная настройка» на нежити при успехе). */
  endsSpell?: boolean;
}

export type SpellRecurringTrigger =
  | 'on-sustain'
  | 'caster-turn-start'
  | 'caster-turn-end'
  | 'target-turn-start'
  | 'target-turn-end';

export interface SpellRecurringTemplate {
  trigger: SpellRecurringTrigger;
  action: 'damage' | 'healing' | 'save' | 'attack' | 'temp-hp' | 'expand-aura' | 'reminder';
  /** Формула урона/лечения/временных ОЗ (поддерживает (1 + floor((rank - 1) / 3))d8). */
  formula?: string;
  damageType?: string | null;
  doubled?: boolean;
  save?: { statistic: 'fortitude' | 'reflex' | 'will'; basic: boolean };
  targetMode: 'caster' | 'targets' | 'area';
  /** Длительность в раундах (по умолчанию 10 = 1 мин.). */
  durationRounds?: number | null;
  mode?: 'mandatory' | 'optional';
  note?: string;
}

export interface SpellConjuredShieldSpec {
  hardnessBase: number;
  hardnessStep: number;
  /** Шаг ранга для увеличения твёрдости/ОЗ (обычно 2). */
  stepInterval: number;
  hpBase: number;
  hpStep: number;
  freeHand?: boolean;
  autoRaise?: boolean;
}

export interface SpellTabletopHint {
  kind: 'forced-movement' | 'movement' | 'teleport' | 'wall' | 'light-darkness' | 'terrain';
  text: string;
}

export interface SpellIncarnatePhaseSpec {
  label: string;
  save?: { statistic: 'fortitude' | 'reflex' | 'will'; basic: boolean } | null;
  damageFormula?: string | null;
  damageType?: string | null;
  area?: { type: 'burst' | 'cone' | 'line' | 'emanation'; size: number } | null;
  note: string;
}

export interface SpellIncarnateSpec {
  arrive: SpellIncarnatePhaseSpec;
  depart: SpellIncarnatePhaseSpec;
  durationRounds: number;
}

export interface ResolvedSpellMechanics {
  slug: string;
  uuid: string | null;
  name: string;
  baseRank: number;
  castRank: number;
  auditStatus: SpellAuditStatus;
  exceptionReason?: string;
  castChannel: SpellCastChannel;
  /** Заклинание по-разному действует на живых и на нежить/исцеление пустотой («Исцеление», «Причинение вреда», «Позитивная настройка»). */
  dualLivingUndead: boolean;
  /** Заклинание с признаком «Недееспособность». */
  hasIncapacitation: boolean;
  /** Поддерживаемое заклинание. */
  sustained: boolean;
  /** Максимум целей (для заклинаний без вариантов по действиям). */
  maxTargets: number | null;
  /** Половина урона при обычном провале атаки (pierce-the-sky, 3-действ. horizon-thunder-sphere, soul-cutter). */
  halfOnFailure: boolean;
  /** Выборы перед применением (стихия, режим, облик, защита). */
  choices: SpellChoiceSpec[];
  /** Последствия броска атаки заклинанием по 4 степеням успеха. */
  attackOutcomes: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>>;
  /** Последствия спасброска по 4 степеням успеха. */
  saveOutcomes: Partial<Record<SaveOutcomeKey, SpellOutcomeTier>>;
  /** Прямые эффекты (без броска или в дополнение к нему). */
  directEffects: {
    effectUuids: string[];
    effectSelection: 'all' | 'choose-one' | 'by-rank';
    syntheticEffect?: SyntheticSpellEffectSpec | null;
    tempHp?: SpellTempHpSpec | null;
    targetSide: 'self' | 'ally' | 'allies' | 'enemy' | 'enemies' | 'all';
    conjuredShield?: SpellConjuredShieldSpec | null;
    /** Если у заклинания указано areaEffect — тип ауры и кому. */
    areaKind?: AreaKind | null;
    areaSide?: AreaSide | null;
  };
  /** Повторяющиеся срабатывания по ходам или при поддержании. */
  recurring: SpellRecurringTemplate[];
  /** Расширяемая аура (если поддерживается). */
  expandingAura: ExpandingAuraSpec | null;
  /** Двухфазное Воплощение (Прибытие сразу + Уход в конце след. хода). */
  incarnate: SpellIncarnateSpec | null;
  /** Призыв существа из бестиария. */
  summon: SpellSummonView | null;
  /** Активная проверка Противодействия. */
  counteract: boolean;
  /** Подсказка Ведущему для живого стола (толчки, стены, телепортация, свет/тьма, местность). */
  tabletopHint: SpellTabletopHint | null;
  /** Временные ОЗ от нанесённого урона (вампирские заклинания). */
  tempHpFromDamage: SpellTempHpFromDamageSpec | null;
  /** Ссылка на многоступенчатый недуг. */
  afflictionUuid: string | null;
}

/** Вычисляет простую формулу от ранга (например, "10 + (rank - 2) * 3" или "rank * 2"). */
export function evalRankExpr(expr: string, rank: number, baseRank = 1): number {
  let safe = expr.replace(/@?(?:item\.)?\bbaseRank\b/g, String(baseRank))
    .replace(/@?(?:item\.)?\b(?:rank|level)\b/g, String(rank));
  // Сначала внутренние скобки, включая floor((rank - 1) / 3).
  while (safe.includes('(')) {
    const next = safe.replace(/(floor|ceil)?\(([^()]+)\)/g, (_, fn: string, part: string) => {
      const n = evalSimpleArith(part);
      return String(fn === 'floor' ? Math.floor(n) : fn === 'ceil' ? Math.ceil(n) : n);
    });
    if (next === safe) return 0;
    safe = next;
  }
  return Math.max(0, Math.floor(evalSimpleArith(safe)));
}

function evalSimpleArith(expr: string): number {
  const clean = expr.replace(/\s+/g, '');
  if (!/^[-+*/()0-9.]+$/.test(clean)) return 0;
  try {
    // Безопасный разбор после строгой проверки символов выше.
    const val = Function(`"use strict"; return (${clean});`)();
    return typeof val === 'number' && Number.isFinite(val) ? val : 0;
  } catch {
    return 0;
  }
}

/** Вычисляет формулу костей с подстановкой ранга (напр. "(1 + floor((rank - 1) / 3))d8" → "2d8"). */
export function resolveRankDiceFormula(expr: string, rank: number, baseRank = 1): string {
  const m = /^(.+)d(\d+)$/i.exec(expr.trim());
  if (!m) return /\b(?:rank|baseRank|level)\b/.test(expr) ? String(evalRankExpr(expr, rank, baseRank)) : expr;
  const count = Math.max(1, evalRankExpr(m[1]!, rank, baseRank));
  return `${count}d${m[2]}`;
}
