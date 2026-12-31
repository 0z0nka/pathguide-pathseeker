/**
 * Автоматические чистые проверки сокрытия и помех (правила PF2e Remaster):
 * - «Ошеломлён N» при сотворении заклинания: КС 5 + N;
 * - «Схвачен» / «Обездвижен» при действии/заклинании/активации с признаком «Манипуляция»: КС 5;
 * - Сокрытие цели («Скрыт» КС 5, «Спрятан» / «Необнаружен» КС 11) и помехи зрения атакующего
 *   («Ослеплён» КС 5, «Слеп» КС 11) — при совпадении берётся одна проверка с наивысшим КС.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import type { CheckResult } from './rolls.ts';
import { secretStealthAgainst } from './stealth.ts';

type Any = any;

export type FlatCheckKind = 'stupefied' | 'grabbed' | 'targeting';

export interface FlatCheckPrompt {
  /** Уникальный ключ проверки внутри окна броска ('stupefied', 'grabbed', 'targeting', 'targeting:<id>'). */
  id: string;
  kind: FlatCheckKind;
  dc: number;
  /** Короткая понятная причина: «Ошеломлён 2 (заклинание)», «Схвачен (манипуляция)», «Скрыт». */
  reason: string;
  /** Цель, к которой привязана проверка сокрытия; null — общая проверка заклинателя/атакующего. */
  targetId?: string | null;
  targetName?: string | null;
}

export interface FlatCheckInputEntry {
  enabled?: boolean;
  /** Число d20 (1–20), введённое вручную; null / undefined — бросает программа. */
  die?: number | null;
}

export type FlatCheckInputMap = Record<string, FlatCheckInputEntry>;

export interface FlatCheckOutcome {
  id: string;
  kind: FlatCheckKind;
  dc: number;
  reason: string;
  die: number;
  passed: boolean;
  targetId?: string | null;
  targetName?: string | null;
  /** Проверка была переброшена очком героизма. */
  heroRerolled?: boolean;
}

export interface DetectFlatChecksOptions {
  kind: 'strike' | 'spell-attack' | 'spell-damage' | 'spell-cast' | 'basic-action' | 'check' | 'activate-item' | 'use-action';
  item?: Any;
  spell?: Any;
  traits?: string[];
  targets?: Any[];
  /** Чистое заклинание по области без конкретных целей — сокрытие не применяется. */
  isAreaOnly?: boolean;
  /** Доборный бросок урона после уже выполненной атаки — чистые проверки не дублируются. */
  isFollowUpDamage?: boolean;
  /** Заклинание из свитка / палочки / посоха. */
  isSpellCast?: boolean;
  basicActionSlug?: string | null;
}

/** Базовые действия, которые НЕ являются нацеленной атакой/эффектом для проверки сокрытия. */
const NON_TARGETING_BASIC_ACTIONS = new Set([
  'seek',
  'sense-motive',
  'recall-knowledge',
  'hide',
  'sneak',
  'avoid-notice',
  'escape',
  'raise-a-shield',
  'take-cover',
  'drop-prone',
  'stand',
  'balance',
  'climb',
  'swim',
  'high-jump',
  'long-jump',
  'squeeze',
  'maneuver-in-flight',
  'sense-direction',
  'track',
  'subsist',
  'gather-information',
  'create-forgery',
  'decipher-writing',
  'conceal-an-object',
  'perform',
  'point-out',
]);

function collectTraits(options: DetectFlatChecksOptions): Set<string> {
  const out = new Set<string>();
  const add = (list: unknown): void => {
    if (!Array.isArray(list)) return;
    for (const entry of list) {
      const s = typeof entry === 'string' ? entry : (entry as Any)?.slug ?? (entry as Any)?.name;
      if (typeof s === 'string' && s.trim()) out.add(s.trim().toLowerCase());
    }
  };
  add(options.traits);
  add(options.spell?.system?.traits?.value);
  add(options.item?.system?.traits?.value);
  return out;
}

function actorConditionValue(actor: Any, slug: string): number {
  if (!actor) return 0;
  const cond = actor.getCondition?.(slug);
  if (!cond) return 0;
  return typeof cond.value === 'number' && Number.isFinite(cond.value) ? cond.value : 1;
}

function actorHasCondition(actor: Any, slug: string): boolean {
  if (!actor) return false;
  if (typeof actor.hasCondition === 'function') return Boolean(actor.hasCondition(slug));
  return Boolean(actor.getCondition?.(slug));
}

function hasActiveEffect(actor: Any, slug: string): boolean {
  return Boolean(actor?.itemTypes?.effect?.some((e: Any) => (e.slug === slug || e.system?.slug === slug) && !e.isExpired));
}

function hasArmorRune(actor: Any, key: string): boolean {
  return Boolean(actor?.itemTypes?.armor?.some((a: Any) => a.isEquipped && a.isInvested !== false && a.system?.runes?.property?.includes(key)));
}

function attackerVisionCheck(actor: Any): { dc: number; label: string } | null {
  if (hasActiveEffect(actor, 'lodge-emergency-eye')) return null;
  if (actorHasCondition(actor, 'blinded')) return { dc: 11, label: 'Слеп' };
  if (actorHasCondition(actor, 'dazzled')) return { dc: 5, label: 'Ослеплён' };
  return null;
}

function targetConcealmentCheck(target: Any, attacker?: Any): { dc: number; label: string } | null {
  if (!target) return null;
  // Шарик гоблинского глаза: отменяет чистую проверку для одного удара.
  if (hasActiveEffect(attacker, 'lodge-goblin-eye-orb')) return null;
  // Масло раскрытия: светящаяся рана снимает скрытность/невидимость от тьмы и сокрытия.
  if (hasActiveEffect(target, 'lodge-oil-of-revelation')) return null;
  const catsEye = hasActiveEffect(attacker, 'lodge-cats-eye-elixir');
  const misleading = hasArmorRune(target, 'misleading');
  const secretState = secretStealthAgainst(target, attacker?.id ?? null);
  if (secretState === 'undetected') return { dc: catsEye ? 5 : 11, label: catsEye ? 'Необнаружен (тайно · Кошачий глаз)' : 'Необнаружен (тайно)' };
  if (secretState === 'hidden') return { dc: catsEye ? 5 : 11, label: catsEye ? 'Спрятан (тайно · Кошачий глаз)' : 'Спрятан (тайно)' };
  if (actorHasCondition(target, 'undetected')) return { dc: catsEye ? 5 : 11, label: catsEye ? 'Необнаружен (Кошачий глаз)' : 'Необнаружен' };
  if (actorHasCondition(target, 'hidden')) return { dc: catsEye ? 5 : 11, label: catsEye ? 'Спрятан (Кошачий глаз)' : 'Спрятан' };
  if (actorHasCondition(target, 'concealed')) {
    if (catsEye) return null;
    return { dc: misleading ? 6 : 5, label: misleading ? 'Скрыт (Обманчивая руна)' : 'Скрыт' };
  }
  return null;
}

/**
 * Определяет все чистые проверки PF2e для данного броска, заклинания или действия.
 * Порядок строго по правилам: сначала срыв заклинания («Ошеломлён»), затем срыв манипуляции («Схвачен»),
 * затем сокрытие/зрение цели (одна проверка с наивысшим КС на каждую затронутую цель).
 */
export function detectFlatChecks(actor: Any, options: DetectFlatChecksOptions): FlatCheckPrompt[] {
  if (!actor || options.isFollowUpDamage) return [];
  const prompts: FlatCheckPrompt[] = [];
  const traits = collectTraits(options);
  const isSpellCasting =
    options.isSpellCast === true ||
    options.kind === 'spell-attack' ||
    options.kind === 'spell-cast' ||
    options.kind === 'spell-damage';

  // 1. «Ошеломлён N» — срыв сотворения любого заклинания (КС 5 + N).
  if (isSpellCasting) {
    const stupefied = actorConditionValue(actor, 'stupefied');
    if (stupefied > 0) {
      prompts.push({
        id: 'stupefied',
        kind: 'stupefied',
        dc: 5 + stupefied,
        reason: `Ошеломлён ${stupefied} (заклинание)`,
        targetId: null,
        targetName: null,
      });
    }
  }

  // 2. «Схвачен» / «Обездвижен» — срыв манипуляции (КС 5).
  const hasManipulate = traits.has('manipulate');
  if (hasManipulate && (actorHasCondition(actor, 'grabbed') || actorHasCondition(actor, 'restrained'))) {
    const restrained = actorHasCondition(actor, 'restrained');
    prompts.push({
      id: 'grabbed',
      kind: 'grabbed',
      dc: 5,
      reason: restrained ? 'Обездвижен (манипуляция)' : 'Схвачен (манипуляция)',
      targetId: null,
      targetName: null,
    });
  }

  // 3. Сокрытие цели и помехи зрения атакующего (только для нацеленных атак/эффектов, не для чистых областей).
  const isPureAreaSpell = Boolean(options.isAreaOnly) || Boolean(options.spell?.system?.area?.type && options.kind !== 'spell-attack');
  const slug = options.basicActionSlug ?? null;
  const targetsRaw = (options.targets ?? []).filter(Boolean);
  const nonSelfTargets: Any[] = [];
  const seenTargets = new Set<string>();
  for (const t of targetsRaw) {
    const tid = String(t.id ?? '');
    if (!tid || tid === actor.id || seenTargets.has(tid)) continue;
    seenTargets.add(tid);
    nonSelfTargets.push(t);
  }
  const explicitSelfOnly = targetsRaw.length > 0 && nonSelfTargets.length === 0;

  let appliesTargeting = false;
  if (options.kind === 'strike' || options.kind === 'spell-attack') {
    appliesTargeting = !explicitSelfOnly;
  } else if (options.kind === 'spell-damage' || options.kind === 'spell-cast') {
    appliesTargeting = !isPureAreaSpell && nonSelfTargets.length > 0;
  } else if (options.kind === 'basic-action') {
    if (slug && NON_TARGETING_BASIC_ACTIONS.has(slug)) {
      appliesTargeting = false;
    } else {
      appliesTargeting = nonSelfTargets.length > 0 || (traits.has('attack') && !explicitSelfOnly);
    }
  } else if (options.kind === 'check') {
    appliesTargeting = traits.has('attack') && !explicitSelfOnly;
  }

  if (appliesTargeting) {
    const vision = attackerVisionCheck(actor);
    if (nonSelfTargets.length > 0) {
      const multi = nonSelfTargets.length > 1;
      for (const target of nonSelfTargets) {
        const conceal = targetConcealmentCheck(target, actor);
        if (!vision && !conceal) continue;
        let dc = 5;
        let reason = '';
        if (vision && conceal) {
          dc = Math.max(vision.dc, conceal.dc);
          reason = conceal.dc >= vision.dc ? `${conceal.label} / ${vision.label}` : `${vision.label} / ${conceal.label}`;
        } else if (conceal) {
          dc = conceal.dc;
          reason = conceal.label;
        } else if (vision) {
          dc = vision.dc;
          reason = vision.label;
        }
        prompts.push({
          id: multi ? `targeting:${target.id}` : 'targeting',
          kind: 'targeting',
          dc,
          reason,
          targetId: String(target.id),
          targetName: String(target.name ?? ''),
        });
      }
    } else if (vision) {
      prompts.push({
        id: 'targeting',
        kind: 'targeting',
        dc: vision.dc,
        reason: vision.label,
        targetId: null,
        targetName: null,
      });
    }
  }

  return prompts;
}

export function rollFlatD20(manualDie?: number | null, rng: () => number = Math.random): number {
  if (typeof manualDie === 'number' && Number.isFinite(manualDie)) {
    const n = Math.trunc(manualDie);
    if (n >= 1 && n <= 20) return n;
  }
  return Math.max(1, Math.min(20, Math.floor(rng() * 20) + 1));
}

export interface EvaluatedFlatChecks {
  outcomes: FlatCheckOutcome[];
  casterFailed: FlatCheckOutcome | null;
  failedTargets: Map<string, FlatCheckOutcome>;
  /** Оставшиеся включённые проверки, которые не выполнялись из-за раннего провала срыва заклинания/манипуляции. */
  remainingAfterCasterFail: FlatCheckPrompt[];
}

/**
 * Выполняет список чистых проверок с учётом галочек и ручных кубиков из окна броска.
 */
export function evaluateFlatChecks(
  prompts: FlatCheckPrompt[],
  inputMap?: FlatCheckInputMap | null,
  rng: () => number = Math.random,
): EvaluatedFlatChecks {
  const outcomes: FlatCheckOutcome[] = [];
  const failedTargets = new Map<string, FlatCheckOutcome>();
  const enabledPrompts = prompts.filter((p) => inputMap?.[p.id]?.enabled !== false);

  for (let i = 0; i < enabledPrompts.length; i++) {
    const prompt = enabledPrompts[i]!;
    const entry = inputMap?.[prompt.id];
    const die = rollFlatD20(entry?.die ?? null, rng);
    const passed = die >= prompt.dc;
    const outcome: FlatCheckOutcome = {
      id: prompt.id,
      kind: prompt.kind,
      dc: prompt.dc,
      reason: prompt.reason,
      die,
      passed,
      ...(prompt.targetId !== undefined ? { targetId: prompt.targetId } : {}),
      ...(prompt.targetName !== undefined ? { targetName: prompt.targetName } : {}),
    };
    outcomes.push(outcome);
    if (!passed) {
      if (prompt.kind === 'stupefied' || prompt.kind === 'grabbed') {
        return {
          outcomes,
          casterFailed: outcome,
          failedTargets,
          remainingAfterCasterFail: enabledPrompts.slice(i + 1),
        };
      }
      const tKey = prompt.targetId ?? '__single__';
      failedTargets.set(tKey, outcome);
    }
  }

  return { outcomes, casterFailed: null, failedTargets, remainingAfterCasterFail: [] };
}

export function flatCheckFailureMessage(failed: FlatCheckOutcome, isSpell = false): string {
  const shortReason = failed.reason.replace(/\s*\((?:заклинание|манипуляция)\)$/, '').trim();
  if (failed.kind === 'stupefied') {
    return `Заклинание сорвано — провалена чистая проверка КС ${failed.dc} от «${shortReason}»`;
  }
  if (failed.kind === 'grabbed') {
    return `${isSpell ? 'Заклинание сорвано' : 'Действие сорвано'} — провалена чистая проверка КС ${failed.dc} от «${shortReason}»`;
  }
  return `Промах — провалена чистая проверка КС ${failed.dc} от «${shortReason}»`;
}

export function formatFlatCheckLine(outcome: FlatCheckOutcome): string {
  const mark = outcome.passed ? '✓' : '✕';
  const rerollTag = outcome.heroRerolled ? ' (переброс очком героизма)' : '';
  const targetSuffix = outcome.targetName ? ` · ${outcome.targetName}` : '';
  return `${mark} Чистая проверка (${outcome.reason}${targetSuffix}): ${outcome.die} против КС ${outcome.dc} — ${outcome.passed ? 'успех' : 'провал'}${rerollTag}`;
}

export function makeFlatCheckFailedResult(
  actor: { id: string; name: string },
  actionTitle: string,
  failed: FlatCheckOutcome,
  allOutcomes: FlatCheckOutcome[],
  isSpell = false,
  target: { id: string; name: string } | null = null,
): CheckResult {
  const reasonText = flatCheckFailureMessage(failed, isSpell);
  return {
    kind: 'check',
    type: 'flat-check',
    messageId: null,
    actorId: actor.id,
    actorName: actor.name,
    title: actionTitle ? `${actionTitle} — чистая проверка` : 'Чистая проверка',
    total: failed.die,
    formula: '1d20',
    die: failed.die,
    dice: [failed.die],
    totalModifier: 0,
    modifiers: [],
    dc: { value: failed.dc, label: 'чистая проверка' },
    target: target ?? (failed.targetId ? { id: failed.targetId, name: failed.targetName ?? '' } : null),
    outcome: 'failure',
    unadjustedOutcome: 'failure',
    outcomeLabel: reasonText,
    notes: [{ title: 'Чистая проверка', text: reasonText }],
    traits: [],
    strike: null,
    flatChecks: allOutcomes,
    flatCheckFailed: failed,
  };
}
