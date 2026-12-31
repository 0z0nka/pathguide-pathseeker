/**
 * Напоминания о реакциях (5 отслеживаемых способностей и предметов):
 * 1. Своевременная контратака (opportune-riposte) — враг крит. промахнулся Ударом.
 * 2. Эльфийская настойчивость (elven-persistence, своб. действие 1/день) — провал проверки обученного навыка.
 * 3. Блок щитом и Стеклянный щит (shield-block / glass-shield) — получение урона с поднятым щитом.
 * 4. Узел красной нити (red-thread-knot) — крит. провал спасброска.
 * 5. Корневые сапоги (root-boots) — попытка принудительно переместить (Толкнуть / Переместить).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { actorActivations } from './activations.ts';
import type { AppliedDamage, CheckResult } from './rolls.ts';

type Any = any;

export type ReactionReminderSlug =
  | 'opportune-riposte'
  | 'elven-persistence'
  | 'shield-block'
  | 'glass-shield'
  | 'red-thread-knot'
  | 'root-boots';

export interface ReactionReminder {
  id: string;
  actorId: string;
  actorName: string;
  reactionSlug: ReactionReminderSlug;
  title: string;
  triggerText: string;
  effectText: string;
  /** Свободное действие — не тратит реакцию раунда (показываем только «Закрыть»). */
  freeAction?: boolean;
  at: number;
}

const PHYSICAL_TYPES = new Set(['bludgeoning', 'piercing', 'slashing']);

let seq = 0;
function nextReminderId(slug: ReactionReminderSlug, actorId: string): string {
  seq += 1;
  return `react:${slug}:${actorId}:${Date.now()}:${seq}`;
}

/** Потрачена ли реакция актёра до начала его следующего хода. */
export function isReactionUsed(actor: Any): boolean {
  return Boolean(actor?.flags?.lodge?.reactionUsedRound);
}

/** Отмечает реакцию актёра потраченной до начала следующего хода (или сбрасывает). */
export async function setReactionUsed(actor: Any, used: boolean): Promise<void> {
  if (!actor) return;
  if (used) {
    await actor.update({ 'flags.lodge.reactionUsedRound': true });
  } else if (actor.flags?.lodge?.reactionUsedRound !== undefined) {
    await actor.update({ 'flags.lodge.-=reactionUsedRound': null });
  }
}

/** Может ли актёр совершать реакции / свободные действия (жив, в сознании, реакция не потрачена). */
export function canTriggerReaction(actor: Any, freeAction = false): boolean {
  if (!actor || actor.type !== 'character') return false;
  if (actor.isDead) return false;
  const hp = actor.system?.attributes?.hp;
  if (hp && typeof hp.max === 'number' && hp.max > 0 && Number(hp.value ?? 0) <= 0) return false;
  for (const cond of ['unconscious', 'dying', 'petrified', 'paralyzed', 'stunned']) {
    if (cond === 'stunned') continue; // Оглушённый не может действовать только с ограничением — не блокируем напоминание
    if (actor.hasCondition?.(cond) || actor.getCondition?.(cond)) return false;
  }
  if (!freeAction && isReactionUsed(actor)) return false;
  return true;
}

function actorHasFeature(actor: Any, slug: string): boolean {
  if (!actor) return false;
  if (actor.rollOptions?.all?.[`feat:${slug}`]) return true;
  const items: Any[] = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
  return items.some((it) => String(it?.slug ?? it?.system?.slug ?? '').toLowerCase() === slug);
}

function findFeatureDoc(actor: Any, slug: string): Any | null {
  const items: Any[] = [...(actor.itemTypes?.feat ?? []), ...(actor.itemTypes?.action ?? [])];
  return items.find((it) => String(it?.slug ?? it?.system?.slug ?? '').toLowerCase() === slug) ?? null;
}

function findReadyItem(actor: Any, slug: string): Any | null {
  const items: Any[] = actor?.inventory?.contents ?? actor?.items?.contents ?? [];
  for (const item of items) {
    if (String(item?.slug ?? item?.system?.slug ?? '').toLowerCase() !== slug) continue;
    if (item.isIdentified === false) continue;
    if ((Number(item.quantity ?? item.system?.quantity ?? 1) || 0) <= 0) continue;
    const carry = String(item.system?.equipped?.carryType ?? 'worn');
    if (carry === 'dropped' || carry === 'stowed') continue;
    return item;
  }
  return null;
}

/** 1. Своевременная контратака (Opportune Riposte): враг крит. промахнулся Ударом по герою. */
export function detectOpportuneRiposte(attacker: Any, target: Any, result: CheckResult): ReactionReminder | null {
  if (!target || target.id === attacker?.id) return null;
  if (result.kind !== 'check' || !result.strike || result.outcome !== 'criticalFailure') return null;
  if (!canTriggerReaction(target, false)) return null;
  if (!actorHasFeature(target, 'opportune-riposte')) return null;
  const attackerName = String(attacker?.name ?? result.actorName ?? 'Враг');
  return {
    id: nextReminderId('opportune-riposte', target.id),
    actorId: target.id,
    actorName: String(target.name ?? ''),
    reactionSlug: 'opportune-riposte',
    title: 'Своевременная контратака',
    triggerText: `${attackerName} критически промахнулся Ударом по ${target.name}`,
    effectText: 'Если враг в вашей досягаемости: совершите Удар ближнего боя или попытайтесь Разоружить его.',
    at: Date.now(),
  };
}

/** 2. Эльфийская настойчивость (Elven Persistence): провал проверки обученного навыка (своб. действие, 1/день). */
export function detectElvenPersistence(actor: Any, statisticSlug: string | null, result: CheckResult): ReactionReminder | null {
  if (!actor || result.kind !== 'check' || result.secret) return null;
  if (result.outcome !== 'failure' && result.outcome !== 'criticalFailure') return null;
  if (result.strike) return null;
  if (result.type === 'saving-throw' || result.type === 'perception-check' || result.type === 'initiative' || result.type === 'flat-check' || result.type === 'attack-roll') {
    return null;
  }
  if (!canTriggerReaction(actor, true)) return null;
  const feat = findFeatureDoc(actor, 'elven-persistence');
  if (!feat) return null;
  const freq = feat.system?.frequency;
  if (freq && typeof freq.value === 'number' && freq.value <= 0) return null;

  const skill = statisticSlug ? actor.skills?.[statisticSlug] ?? null : null;
  const isSkillCheck = result.type === 'skill-check' || Boolean(skill);
  if (!isSkillCheck) return null;
  if (!skill || Number(skill.rank ?? 0) < 1) return null;

  const profMod = skill
    ? Number(skill.modifiers?.find((m: Any) => m?.type === 'proficiency')?.modifier ?? (Number(skill.rank ?? 1) * 2 + Number(actor.level ?? 1)))
    : null;
  const fixedText =
    profMod !== null && Number.isFinite(profMod)
      ? `Вместо результата можно взять 12 + бонус мастерства (+${profMod}) = ${12 + profMod} (без других поправок).`
      : 'Вместо результата можно взять 12 + ваш бонус мастерства (без других бонусов и штрафов).';

  return {
    id: nextReminderId('elven-persistence', actor.id),
    actorId: actor.id,
    actorName: String(actor.name ?? ''),
    reactionSlug: 'elven-persistence',
    title: 'Эльфийская настойчивость',
    triggerText: `Провал проверки навыка (${skill?.label ?? result.title ?? 'навык'})`,
    effectText: `Раз в день (свободное действие): ${fixedText}`,
    freeAction: true,
    at: Date.now(),
  };
}

function findGlassShieldEffect(actor: Any): Any | null {
  const effects: Any[] = actor?.itemTypes?.effect ?? [];
  for (const eff of effects) {
    if (eff.isExpired) continue;
    const slug = String(eff.slug ?? eff.system?.slug ?? '').toLowerCase();
    const name = String(eff.name ?? '').toLowerCase();
    if (slug.includes('glass-shield') || name.includes('стеклянный щит') || name.includes('glass shield')) {
      return eff;
    }
  }
  return null;
}

function glassShieldHardness(effect: Any): number {
  const rank = Math.max(1, Math.trunc(Number(effect?.level ?? effect?.system?.level?.value ?? 1) || 1));
  if (rank >= 9) return 12;
  if (rank >= 7) return 10;
  if (rank >= 5) return 7;
  if (rank >= 3) return 4;
  return 2;
}

export interface ShieldBlockPreState {
  canAct: boolean;
  raisedShield: { hardness: number; hp: number; maxHp: number } | null;
  glassShieldHardness: number | null;
}

/** Снимает снимок щита и готовности к реакции ДО нанесения урона (чтобы смертельный удар не съел напоминание). */
export function snapshotShieldBlockState(target: Any): ShieldBlockPreState {
  const canAct = canTriggerReaction(target, false);
  const shield = target?.attributes?.shield;
  const raisedShield =
    canAct &&
    shield &&
    shield.raised &&
    shield.itemId &&
    !shield.broken &&
    Number(shield.hp?.value ?? 0) > 0 &&
    actorHasFeature(target, 'shield-block')
      ? {
          hardness: Math.max(0, Number(shield.hardness ?? 0) || 0),
          hp: Number(shield.hp?.value ?? 0) || 0,
          maxHp: Number(shield.hp?.max ?? 0) || 0,
        }
      : null;
  const glassEffect = canAct ? findGlassShieldEffect(target) : null;
  return {
    canAct,
    raisedShield,
    glassShieldHardness: glassEffect ? glassShieldHardness(glassEffect) : null,
  };
}

/** 3. Блок щитом и Стеклянный щит: получение урона при поднятом щите или активном Стеклянном щите. */
export function detectShieldBlock(
  target: Any,
  applied: AppliedDamage,
  context: { damageTypes?: string[]; fromSpellOrMagic?: boolean; fromPersistent?: boolean; preState?: ShieldBlockPreState | null } = {},
): ReactionReminder | null {
  if (!target || applied.applied <= 0 || applied.shield || context.fromPersistent) return null;
  const pre = context.preState ?? null;
  if (pre ? !pre.canAct : !canTriggerReaction(target, false)) return null;

  const types = (context.damageTypes ?? []).map((t) => t.toLowerCase());
  const hasPhysical = types.length === 0 || types.some((t) => PHYSICAL_TYPES.has(t));

  // Проверяем обычный поднятый щит и черту «Блок щитом».
  const shield = target.attributes?.shield;
  const normalInfo = pre
    ? pre.raisedShield
    : shield &&
        shield.raised &&
        shield.itemId &&
        !shield.broken &&
        Number(shield.hp?.value ?? 0) > 0 &&
        actorHasFeature(target, 'shield-block')
      ? {
          hardness: Math.max(0, Number(shield.hardness ?? 0) || 0),
          hp: Number(shield.hp?.value ?? 0) || 0,
          maxHp: Number(shield.hp?.max ?? 0) || 0,
        }
      : null;

  // Проверяем активный эффект «Стеклянный щит».
  const glassHardness = pre ? pre.glassShieldHardness : (() => {
    const eff = findGlassShieldEffect(target);
    return eff ? glassShieldHardness(eff) : null;
  })();

  if (normalInfo && hasPhysical) {
    return {
      id: nextReminderId('shield-block', target.id),
      actorId: target.id,
      actorName: String(target.name ?? ''),
      reactionSlug: 'shield-block',
      title: 'Блок щитом',
      triggerText: `${target.name} получает урон (${applied.applied}) с поднятым щитом`,
      effectText: `Можно снизить урон на Твёрдость щита (${normalInfo.hardness}); щит (${normalInfo.hp}/${normalInfo.maxHp} ОЗ) и вы получите остаток.`,
      at: Date.now(),
    };
  }

  if (glassHardness !== null && (hasPhysical || context.fromSpellOrMagic)) {
    return {
      id: nextReminderId('glass-shield', target.id),
      actorId: target.id,
      actorName: String(target.name ?? ''),
      reactionSlug: 'glass-shield',
      title: 'Блок щитом (Стеклянный щит)',
      triggerText: `${target.name} получает урон (${applied.applied}) при активном Стеклянном щите`,
      effectText: `Можно снизить урон на Твёрдость (${glassHardness}); если щит разобьётся, смежный враг получает колющий урон от осколков.`,
      at: Date.now(),
    };
  }

  return null;
}

/** 4. Узел красной нити (Red Thread Knot): критический провал спасброска. */
export function detectRedThreadKnot(actor: Any, result: CheckResult, saveLabel?: string): ReactionReminder | null {
  if (!actor || result.kind !== 'check' || result.outcome !== 'criticalFailure') return null;
  const isSave = result.type === 'saving-throw' || Boolean(saveLabel);
  if (!isSave) return null;
  if (!canTriggerReaction(actor, false)) return null;
  const knot = findReadyItem(actor, 'red-thread-knot');
  if (!knot) return null;
  const equipped = knot.system?.equipped ?? {};
  if (String(equipped.carryType ?? '') !== 'worn') return null;
  if (knot.isInvested !== true && equipped.invested !== true) return null;
  const uses = knot.system?.uses;
  if (uses && Number(uses.max ?? 0) > 0 && Number(uses.value ?? 0) <= 0) return null;
  return {
    id: nextReminderId('red-thread-knot', actor.id),
    actorId: actor.id,
    actorName: String(actor.name ?? ''),
    reactionSlug: 'red-thread-knot',
    title: 'Узел красной нити',
    triggerText: `${actor.name}: критический провал спасброска (${saveLabel ?? result.title})`,
    effectText: 'Развяжите один из узлов нити, чтобы считать результат обычным провалом вместо критического.',
    at: Date.now(),
  };
}

/** 5. Корневые сапоги (Root Boots — Укорениться): попытка принудительно переместить героя (Толкнуть / Переместить). */
export function detectRootBoots(target: Any, sourceName: string, actionLabel: string): ReactionReminder | null {
  if (!target) return null;
  if (!canTriggerReaction(target, false)) return null;
  const boots = findReadyItem(target, 'root-boots');
  if (!boots) return null;
  const equipped = boots.system?.equipped ?? {};
  if (String(equipped.carryType ?? '') !== 'worn') return null;
  if (boots.isInvested !== true && equipped.invested !== true) return null;
  const acts = actorActivations(target).filter((a) => a.itemId === boots.id);
  const takeRoot = acts.find((a) => a.glyph === 'R' || /take\s*root|укорен|корен/i.test(a.name));
  if (takeRoot?.exhausted) return null;
  return {
    id: nextReminderId('root-boots', target.id),
    actorId: target.id,
    actorName: String(target.name ?? ''),
    reactionSlug: 'root-boots',
    title: 'Корневые сапоги (Укорениться)',
    triggerText: `${sourceName} пытается переместить ${target.name} (${actionLabel})`,
    effectText: 'Если вы стоите на земле (раз в день): +4 бонуса предмета к КС Стойкости против перемещения.',
    at: Date.now(),
  };
}
