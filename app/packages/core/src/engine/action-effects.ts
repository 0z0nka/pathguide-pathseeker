/**
 * Автоматические последствия базовых действий правил:
 * накладывает и снимает состояния/эффекты PF2e по степени успеха проверки,
 * а также возвращает доп. урон (напр. 1d6 дробящего при крит. «Опрокинуть») и заметки для журнала.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { fromUuidSync } from '../foundry/runtime.ts';
import { deepClone, type Any } from '../foundry/utils.ts';
import { effectIds, fascinatingPerformanceConfig, replaceRepeatedEffects } from './actions.ts';

const G = globalThis as Any;

export const EFFECT_AID = 'Compendium.pf2e.other-effects.Item.AHMUpMbaVkZ5A1KX';
export const EFFECT_DISARM_SUCCESS = 'Compendium.pf2e.other-effects.Item.PuDS0DEq0CnaSIFV';
export const EFFECT_OFF_GUARD_NEXT_TURN = 'Compendium.pf2e.other-effects.Item.y1GwyXv7iOf8DhBg';
export const EFFECT_TREAT_DISEASE = 'Compendium.pf2e.other-effects.Item.TGGdM7XnjQkkijK7';
export const EFFECT_TREAT_POISON = 'Compendium.pf2e.other-effects.Item.1FrAlPeNseApVrX3';
export const EFFECT_PANACHE = 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj';
export const EFFECT_PANACHE_TEMP = 'Compendium.pf2e.feat-effects.Item.paKKHPds77fq5VTH';

export type CheckOutcome = 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure';

export interface BasicActionOutcomeInput {
  actor: Any;
  target: Any | null;
  slug: string;
  variant: string | null;
  outcome: CheckOutcome;
  aidRank?: number | null;
  interactive?: boolean;
  rollOptions?: string[];
}

export interface BasicActionOutcomeResult {
  notes: string[];
  bonusDamage?: { formula: string; types: string[]; title: string; targetId: string } | null;
  assistedRecovery?: { targetId: string; conditionId: string; dc: number; baseDc: number; formula: string } | null;
}

async function ensureMinCondition(actor: Any, slug: string, minValue: number): Promise<boolean> {
  const existing = actor?.getCondition?.(slug);
  if (existing && typeof existing.value === 'number') {
    if (existing.value < minValue) {
      await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, minValue);
      return true;
    }
    return false;
  }
  if (!existing) {
    await actor.increaseCondition(slug, { value: minValue });
    return true;
  }
  return false;
}

async function addConditionIfMissing(actor: Any, slug: string): Promise<boolean> {
  if (!actor || actor.getCondition?.(slug)) return false;
  await actor.increaseCondition(slug);
  return true;
}

function conditionRefs(slugs: string[]): Set<string> {
  const refs = new Set<string>();
  for (const slug of slugs) {
    const base = G.game.pf2e.ConditionManager?.getCondition?.(slug);
    if (!base) continue;
    const id = base._id ?? base.id;
    if (id) refs.add(String(id));
    if (base.uuid) refs.add(String(base.uuid));
    if (base._stats?.compendiumSource) refs.add(String(base._stats.compendiumSource));
    if (base.sourceId) refs.add(String(base.sourceId));
  }
  return refs;
}

export async function removeConditionAndGrantingEffects(actor: Any, slugs: string[]): Promise<boolean> {
  if (!actor) return false;
  const refs = conditionRefs(slugs);
  const effectIdsToDelete: string[] = [];
  for (const effect of actor.itemTypes?.effect ?? []) {
    const rules = Array.isArray(effect.system?.rules) ? effect.system.rules : [];
    const grantsTarget = rules.some((rule: Any) => {
      if (rule?.key !== 'GrantItem' || typeof rule.uuid !== 'string') return false;
      if (refs.has(rule.uuid)) return true;
      const tail = rule.uuid.split('.').pop();
      return tail ? refs.has(tail) : false;
    });
    if (grantsTarget && effect.id) effectIdsToDelete.push(String(effect.id));
  }
  let changed = false;
  if (effectIdsToDelete.length) {
    await actor.deleteEmbeddedDocuments('Item', effectIdsToDelete);
    changed = true;
  }
  for (const slug of slugs) {
    if (actor.getCondition?.(slug)) {
      await actor.decreaseCondition(slug, { forceRemove: true });
      changed = true;
    }
  }
  return changed;
}

export async function applyTimedConditionEffect(
  receiver: Any,
  origin: Any,
  slug: string,
  duration: { value: number; unit: 'rounds' | 'minutes'; expiry: 'turn-start' | 'turn-end' },
  label: string,
  effectSlug?: string,
  lodgeFlags?: Record<string, unknown>,
  conditionValue?: number,
): Promise<boolean> {
  const base = G.game.pf2e.ConditionManager?.getCondition?.(slug);
  if (!base || !receiver) return false;
  const conditionUuid = base._stats?.compendiumSource ?? base.sourceId ?? `Compendium.pf2e.conditionitems.Item.${base._id ?? base.id}`;
  const grantRule: Any = { key: 'GrantItem', uuid: conditionUuid, onDeleteActions: { grantee: 'restrict' } };
  if (typeof conditionValue === 'number' && conditionValue > 0) {
    grantRule.alterations = [{ mode: 'override', property: 'badge-value', value: Math.trunc(conditionValue) }];
  }
  const source: Any = {
    type: 'effect',
    name: `${base.name} (${label})`,
    img: base.img || 'systems/pf2e/icons/default-icons/effect.svg',
    system: {
      description: { value: String(base.system?.description?.value ?? '') },
      rules: [grantRule],
      level: { value: 0 },
      duration: { value: Math.max(0, Math.trunc(duration.value)), unit: duration.unit, expiry: duration.expiry, sustained: false },
      tokenIcon: { show: true },
      ...(effectSlug ? { slug: effectSlug } : {}),
      context: {
        origin: { actor: origin.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: receiver.uuid, token: null },
        roll: null,
      },
    },
    ...(lodgeFlags ? { flags: { lodge: lodgeFlags } } : {}),
  };
  const before = effectIds(receiver);
  await receiver.createEmbeddedDocuments('Item', [source]);
  await replaceRepeatedEffects(receiver, before);
  return true;
}

/**
 * Накладывает прицельный эффект «Застигнут врасплох» только для конкретного атакующего
 * (без глобального состояния off-guard — используется при Финте и «Проскочить за спину»).
 */
export async function applyTargetedOffGuardEffect(
  receiver: Any,
  attacker: Any,
  opts: {
    meleeOnly: boolean;
    consumeOnStrike: boolean;
    duration: { value: number; unit: 'rounds'; expiry: 'turn-start' | 'turn-end' };
    label: string;
    slug: string;
  },
): Promise<boolean> {
  if (!receiver || !attacker) return false;
  const base = G.game.pf2e.ConditionManager?.getCondition?.('off-guard');
  const scopeText = opts.meleeOnly ? 'только против ваших рукопашных атак' : 'против вашей следующей атаки';
  const source: Any = {
    type: 'effect',
    name: `Застигнут врасплох (${opts.label} — ${attacker.name})`,
    img: base?.img || 'systems/pf2e/icons/conditions-2/status_off_guard.webp',
    system: {
      slug: opts.slug,
      description: { value: `<p>Цель застигнута врасплох (−2 к КБ) ${scopeText} от ${attacker.name}.</p>` },
      rules: [],
      level: { value: 0 },
      duration: { value: Math.max(0, Math.trunc(opts.duration.value)), unit: opts.duration.unit, expiry: opts.duration.expiry, sustained: false },
      tokenIcon: { show: true },
      context: {
        origin: { actor: attacker.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: receiver.uuid, token: null },
        roll: null,
      },
    },
    flags: {
      lodge: {
        perActorImmunity: true,
        originActorId: attacker.id,
        targetedOffGuard: {
          attackerId: attacker.id,
          attackerName: attacker.name,
          meleeOnly: opts.meleeOnly,
          consumeOnStrike: opts.consumeOnStrike,
          label: opts.label,
        },
      },
    },
  };
  const before = effectIds(receiver);
  await receiver.createEmbeddedDocuments('Item', [source]);
  await replaceRepeatedEffects(receiver, before);
  return true;
}

async function applyCompendiumEffect(
  receiver: Any,
  origin: Any,
  uuid: string,
  options: { preselect?: { flag: string; value: number | string } } = {},
): Promise<boolean> {
  const document = fromUuidSync(uuid);
  if (!document || document.documentName !== 'Item' || !receiver) return false;
  const source = deepClone(document.toObject());
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
  source.system = {
    ...(source.system ?? {}),
    context: {
      origin: { actor: origin.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
      target: { actor: receiver.uuid, token: null },
      roll: null,
    },
  };
  if (options.preselect && Array.isArray(source.system.rules)) {
    const { flag, value } = options.preselect;
    source.system.rules = source.system.rules.map((rule: Any) =>
      rule?.key === 'ChoiceSet' && (!flag || rule.flag === flag) ? { ...rule, selection: value } : rule,
    );
  }
  const before = effectIds(receiver);
  await receiver.createEmbeddedDocuments('Item', [source]);
  await replaceRepeatedEffects(receiver, before);
  return true;
}

function equippedWeaponsOf(actor: Any): Any[] {
  const weapons = actor?.itemTypes?.weapon ?? [];
  return weapons.filter((w: Any) => {
    if (w.isEquipped === false) return false;
    const carry = w.system?.equipped?.carryType;
    const hands = Number(w.system?.equipped?.handsHeld ?? 0);
    if (carry && carry !== 'held') return false;
    if (carry === 'held' && hands <= 0) return false;
    const category = w.system?.category ?? w.category;
    const group = w.system?.group ?? w.group;
    const traits: string[] = w.system?.traits?.value ?? [];
    if (category === 'unarmed' || group === 'unarmed' || traits.includes('unarmed') || w.slug === 'unarmed') return false;
    return true;
  });
}

function nameOf(actor: Any | null): string {
  return String(actor?.name ?? 'цель');
}

function hasFeatSlug(actor: Any, slug: string): boolean {
  if (!actor) return false;
  if (actor.rollOptions?.all?.[`feat:${slug}`] || actor.rollOptions?.all?.[`feature:${slug}`]) return true;
  return (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === slug);
}

export function actorHasPanacheFeature(actor: Any): boolean {
  if (!actor) return false;
  if (actor.class?.slug === 'swashbuckler') return true;
  if ((actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'panache' || f.slug === 'swashbuckler-dedication')) return true;
  return (actor.itemTypes?.action ?? []).some((a: Any) => a.slug === 'panache');
}

const STYLE_BRAVADO_ACTIONS: Record<string, readonly string[]> = {
  battledancer: ['perform'],
  braggart: ['demoralize'],
  fencer: ['create-a-diversion', 'feint'],
  gymnast: ['grapple', 'reposition', 'shove', 'trip'],
  rascal: ['dirty-trick'],
  wit: ['bon-mot'],
};

export function isBravadoActionForActor(actor: Any, slug: string, rollOptions?: string[]): boolean {
  if (!actor) return false;
  if (rollOptions?.some((opt) => opt === 'item:trait:bravado' || opt === 'self:action:trait:bravado')) return true;
  if (!actorHasPanacheFeature(actor)) return false;
  if (slug === 'tumble-through') return true;
  for (const [style, actions] of Object.entries(STYLE_BRAVADO_ACTIONS)) {
    if (actions.includes(slug) && hasFeatSlug(actor, style)) return true;
  }
  return false;
}

function panacheEffectsOf(actor: Any): { full: Any[]; temp: Any[] } {
  const effects: Any[] = actor?.itemTypes?.effect ?? [];
  const full = effects.filter(
    (e) => e.slug === 'effect-panache' || e.sourceId === EFFECT_PANACHE || e._stats?.compendiumSource === EFFECT_PANACHE,
  );
  const temp = effects.filter(
    (e) => e.slug === 'effect-panache-temporary' || e.sourceId === EFFECT_PANACHE_TEMP || e._stats?.compendiumSource === EFFECT_PANACHE_TEMP,
  );
  return { full, temp };
}

export async function removePanacheEffects(actor: Any): Promise<void> {
  const { full, temp } = panacheEffectsOf(actor);
  // Сначала удаляем временный эффект (он каскадно удаляет выданный им effect-panache), потом оставшийся полный.
  const tempIds = temp.map((e) => String(e.id)).filter((id) => actor.items?.has?.(id));
  if (tempIds.length) await actor.deleteEmbeddedDocuments('Item', tempIds);
  const remainingFullIds = panacheEffectsOf(actor)
    .full.map((e) => String(e.id))
    .filter((id) => actor.items?.has?.(id));
  if (remainingFullIds.length) await actor.deleteEmbeddedDocuments('Item', remainingFullIds);
}

async function createPanacheEffect(actor: Any, uuid: string): Promise<boolean> {
  const doc = fromUuidSync(uuid);
  if (!doc || doc.documentName !== 'Item' || !actor) return false;
  const src = deepClone(doc.toObject());
  delete src._id;
  src._stats = { ...(src._stats ?? {}), compendiumSource: uuid };
  await actor.createEmbeddedDocuments('Item', [src]);
  return true;
}

export async function applyBravadoPanache(actor: Any, outcome: CheckOutcome, notes: string[]): Promise<void> {
  if (!actor) return;
  const { full, temp } = panacheEffectsOf(actor);
  const hasIndependentFull = full.length > 0 && temp.length === 0;
  if (outcome === 'criticalSuccess' || outcome === 'success') {
    if (temp.length > 0) {
      await removePanacheEffects(actor);
    }
    if (panacheEffectsOf(actor).full.length === 0) {
      await createPanacheEffect(actor, EFFECT_PANACHE);
    }
    notes.push(`${nameOf(actor)}: Кураж (до конца боя)`);
    return;
  }
  if (outcome === 'failure') {
    if (hasIndependentFull) {
      notes.push(`${nameOf(actor)}: Кураж остаётся (до конца боя)`);
      return;
    }
    const oldTempIds = temp.map((e) => String(e.id)).filter((id) => actor.items?.has?.(id));
    if (oldTempIds.length) await actor.deleteEmbeddedDocuments('Item', oldTempIds);
    await createPanacheEffect(actor, EFFECT_PANACHE_TEMP);
    notes.push(`${nameOf(actor)}: временный Кураж (до конца вашего следующего хода)`);
  }
}

const OUTCOME_RANK: Record<CheckOutcome, number> = {
  criticalFailure: 0,
  failure: 1,
  success: 2,
  criticalSuccess: 3,
};
const OUTCOME_BY_RANK: readonly CheckOutcome[] = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
const OUTCOME_RU: Record<CheckOutcome, string> = {
  criticalSuccess: 'крит. успех',
  success: 'успех',
  failure: 'провал',
  criticalFailure: 'крит. провал',
};

export async function resolveFascinatingPerformance(
  actor: Any,
  targets: Any[],
  rollTotal: number,
  rollDie: number | null,
  inCombat: boolean,
  notes: string[],
): Promise<CheckOutcome | null> {
  const cfg = fascinatingPerformanceConfig(actor);
  const maxTargets = cfg?.maxTargets ?? null;
  const focused = Boolean(cfg?.focused);
  const evaluated = maxTargets ? targets.slice(0, maxTargets) : targets;
  if (maxTargets && targets.length > maxTargets) {
    notes.push(`Охват «Завораживающего выступления»: до ${maxTargets} ц. (лишние цели не затронуты)`);
  }
  const actorLevel = Math.max(0, Math.trunc(Number(actor?.level ?? actor?.system?.details?.level?.value ?? 0) || 0));
  let bestRaw: CheckOutcome | null = null;

  for (const target of evaluated) {
    const willStat = target?.getStatistic?.('will') ?? target?.saves?.will ?? target?.system?.saves?.will;
    const willDc = Number(willStat?.dc?.value ?? (typeof willStat?.mod === 'number' ? 10 + willStat.mod : NaN));
    if (!Number.isFinite(willDc)) continue;
    const diff = rollTotal - willDc;
    let rank = diff >= 10 ? 3 : diff >= 0 ? 2 : diff >= -9 ? 1 : 0;
    if (rollDie === 20) rank = Math.min(3, rank + 1);
    else if (rollDie === 1) rank = Math.max(0, rank - 1);
    const rawOutcome = OUTCOME_BY_RANK[rank]!;
    if (!bestRaw || OUTCOME_RANK[rawOutcome] > OUTCOME_RANK[bestRaw]) bestRaw = rawOutcome;

    const targetLevel = Math.max(0, Math.trunc(Number(target?.level ?? target?.system?.details?.level?.value ?? 0) || 0));
    const incap = targetLevel > actorLevel;
    const effRank = incap ? Math.max(0, rank - 1) : rank;
    const effOutcome = OUTCOME_BY_RANK[effRank]!;

    const canFascinate =
      inCombat
        ? focused && evaluated.length === 1
          ? effOutcome === 'success' || effOutcome === 'criticalSuccess'
          : effOutcome === 'criticalSuccess'
        : effOutcome === 'success' || effOutcome === 'criticalSuccess';

    const incapNote = incap && effOutcome !== rawOutcome ? ', недееспособность' : '';
    if (canFascinate) {
      await applyTimedConditionEffect(
        target,
        actor,
        'fascinated',
        { value: 1, unit: 'rounds', expiry: 'turn-end' },
        'Завораживающее выступление',
        'lodge-fascinated',
      );
      notes.push(`${nameOf(target)}: Заворожён 1 раунд (${rollTotal} против КС Воли ${willDc} — ${OUTCOME_RU[effOutcome]}${incapNote})`);
    } else {
      notes.push(`${nameOf(target)}: без заворожения (${rollTotal} против КС Воли ${willDc} — ${OUTCOME_RU[effOutcome]}${incapNote})`);
    }
  }
  return bestRaw;
}

/** Применяет игромеханические эффекты базового действия по степени успеха. */
export async function applyBasicActionOutcome(input: BasicActionOutcomeInput): Promise<BasicActionOutcomeResult> {
  const { actor, target, slug, variant, outcome, aidRank, interactive = true, rollOptions } = input;
  const notes: string[] = [];
  let bonusDamage: BasicActionOutcomeResult['bonusDamage'] = null;
  let assistedRecovery: BasicActionOutcomeResult['assistedRecovery'] = null;

  switch (slug) {
    case 'demoralize': {
      if (!target) break;
      if (outcome === 'criticalSuccess') {
        await ensureMinCondition(target, 'frightened', 2);
        notes.push(`${nameOf(target)}: Испуган 2`);
      } else if (outcome === 'success') {
        await ensureMinCondition(target, 'frightened', 1);
        notes.push(`${nameOf(target)}: Испуган 1`);
      }
      const before = effectIds(target);
      await target.createEmbeddedDocuments('Item', [
        {
          type: 'effect',
          name: `Иммунитет к Деморализации (${nameOf(actor)})`,
          img: 'systems/pf2e/icons/default-icons/effect.svg',
          system: {
            slug: 'lodge-demoralize-immunity',
            description: { value: `<p>Временный иммунитет к Деморализации от ${nameOf(actor)} на 10 минут.</p>` },
            rules: [],
            level: { value: 0 },
            duration: { value: 10, unit: 'minutes', expiry: 'turn-start', sustained: false },
            tokenIcon: { show: false },
            context: { origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] }, target: { actor: target.uuid, token: null }, roll: null },
          },
          flags: { lodge: { perActorImmunity: true, originActorId: actor.id } },
        },
      ]);
      await replaceRepeatedEffects(target, before);
      notes.push(`${nameOf(target)}: иммунитет к Деморализации от ${nameOf(actor)} на 10 мин.`);
      break;
    }

    case 'trip': {
      if (outcome === 'criticalSuccess') {
        if (target) {
          await addConditionIfMissing(target, 'prone');
          notes.push(`${nameOf(target)}: Сбит с ног (+ 1d6 дробящего урона)`);
          bonusDamage = { formula: '1d6', types: ['bludgeoning'], title: 'Опрокинуть (крит. успех)', targetId: target.id };
        }
      } else if (outcome === 'success') {
        if (target) {
          await addConditionIfMissing(target, 'prone');
          notes.push(`${nameOf(target)}: Сбит с ног`);
        }
      } else if (outcome === 'criticalFailure') {
        await addConditionIfMissing(actor, 'prone');
        notes.push(`${nameOf(actor)}: Сбит с ног`);
      }
      break;
    }

    case 'grapple': {
      if (!target) break;
      if (outcome === 'criticalSuccess') {
        await removeConditionAndGrantingEffects(target, ['grabbed']);
        await applyTimedConditionEffect(target, actor, 'restrained', { value: 1, unit: 'rounds', expiry: 'turn-end' }, 'Схватить (крит. успех)', 'lodge-grapple-restrained', { grapplerId: actor.id });
        notes.push(`${nameOf(target)}: Сдержан до конца вашего следующего хода`);
      } else if (outcome === 'success') {
        await applyTimedConditionEffect(target, actor, 'grabbed', { value: 1, unit: 'rounds', expiry: 'turn-end' }, 'Схватить', 'lodge-grapple-grabbed', { grapplerId: actor.id });
        notes.push(`${nameOf(target)}: Схвачен до конца вашего следующего хода`);
      } else if (outcome === 'failure') {
        if (await removeConditionAndGrantingEffects(target, ['grabbed', 'restrained'])) {
          notes.push(`${nameOf(target)}: Захват прерван`);
        }
      } else if (outcome === 'criticalFailure') {
        await removeConditionAndGrantingEffects(target, ['grabbed', 'restrained']);
        notes.push(`Крит. провал: ${nameOf(target)} освобождается и может схватить вас в ответ или сбить с ног`);
      }
      break;
    }

    case 'shove': {
      if (outcome === 'criticalSuccess') {
        notes.push('Крит. успех: оттолкните цель до 10 фт. (можно Шагнуть следом)');
      } else if (outcome === 'success') {
        notes.push('Успех: оттолкните цель на 5 фт. (можно Шагнуть следом)');
      } else if (outcome === 'criticalFailure') {
        await addConditionIfMissing(actor, 'prone');
        notes.push(`${nameOf(actor)}: Сбит с ног`);
      }
      break;
    }

    case 'disarm': {
      if (outcome === 'criticalSuccess') {
        notes.push('Крит. успех: выбейте выбранный предмет/оружие цели из руки вручную');
      } else if (outcome === 'success') {
        if (!target) break;
        const weapons = equippedWeaponsOf(target);
        if (weapons.length === 0) {
          notes.push(`${nameOf(target)}: нет оружия в руках для ослабления хватки (учтите штраф −2 вручную при необходимости)`);
        } else {
          const preselect = !interactive && weapons.length > 1 ? { flag: 'disarmWeakenedGrasp', value: String(weapons[0].id) } : undefined;
          await applyCompendiumEffect(target, actor, EFFECT_DISARM_SUCCESS, preselect ? { preselect } : {});
          notes.push(`${nameOf(target)}: хватка ослаблена (−2 к атакам/действиям этим предметом, +2 к разоружению)`);
        }
      } else if (outcome === 'criticalFailure') {
        await applyTimedConditionEffect(actor, actor, 'off-guard', { value: 1, unit: 'rounds', expiry: 'turn-start' }, 'Разоружить (крит. провал)', 'lodge-disarm-off-guard');
        notes.push(`${nameOf(actor)}: Застигнут врасплох до начала вашего следующего хода`);
      }
      break;
    }

    case 'feint': {
      if (outcome === 'criticalSuccess') {
        if (target) {
          await applyTargetedOffGuardEffect(target, actor, {
            meleeOnly: true,
            consumeOnStrike: false,
            duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
            label: 'Финт (крит. успех)',
            slug: 'lodge-feint-off-guard',
          });
          notes.push(`${nameOf(target)}: Застигнут врасплох только против рукопашных атак ${nameOf(actor)} до конца следующего хода`);
        }
      } else if (outcome === 'success') {
        if (target) {
          await applyTargetedOffGuardEffect(target, actor, {
            meleeOnly: true,
            consumeOnStrike: true,
            duration: { value: 0, unit: 'rounds', expiry: 'turn-end' },
            label: 'Финт',
            slug: 'lodge-feint-off-guard',
          });
          notes.push(`${nameOf(target)}: Застигнут врасплох только для следующей рукопашной атаки ${nameOf(actor)} до конца хода`);
        }
      } else if (outcome === 'criticalFailure') {
        await applyTargetedOffGuardEffect(actor, target ?? actor, {
          meleeOnly: true,
          consumeOnStrike: false,
          duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
          label: 'Финт (крит. провал)',
          slug: 'lodge-feint-off-guard-self',
        });
        notes.push(`${nameOf(actor)}: Застигнут врасплох против рукопашных атак ${nameOf(target ?? actor)} до конца следующего хода цели`);
      }
      break;
    }

    case 'escape': {
      if (outcome === 'criticalSuccess' || outcome === 'success') {
        await removeConditionAndGrantingEffects(actor, ['grabbed', 'restrained', 'immobilized']);
        notes.push(outcome === 'criticalSuccess' ? `${nameOf(actor)}: освободился и может сделать Шаг до 5 фт.` : `${nameOf(actor)}: освободился`);
      }
      break;
    }

    case 'create-a-diversion': {
      if (outcome === 'criticalSuccess' || outcome === 'success') {
        await addConditionIfMissing(actor, 'hidden');
        notes.push(`${nameOf(actor)}: Спрятан`);
      }
      if (target) {
        const before = effectIds(target);
        await target.createEmbeddedDocuments('Item', [
          {
            type: 'effect',
            name: `Настороженность к отвлечению (${nameOf(actor)})`,
            img: 'systems/pf2e/icons/default-icons/effect.svg',
            system: {
              slug: 'lodge-diversion-alertness',
              description: { value: `<p>Наблюдатель насторожен после «Отвлечения внимания» от ${nameOf(actor)}: +4 к КС Восприятия в течение 1 минуты.</p>` },
              rules: [],
              level: { value: 0 },
              duration: { value: 1, unit: 'minutes', expiry: 'turn-start', sustained: false },
              tokenIcon: { show: false },
              context: { origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] }, target: { actor: target.uuid, token: null }, roll: null },
            },
            flags: { lodge: { perActorImmunity: true, originActorId: actor.id, diversionAlertness: true } },
          },
        ]);
        await replaceRepeatedEffects(target, before);
        notes.push(`${nameOf(target)}: настороженность на 1 мин. (+4 к КС Восприятия при повторе)`);
      }
      break;
    }

    case 'tumble-through': {
      if (outcome === 'criticalSuccess' || outcome === 'success') {
        notes.push(
          target
            ? `${nameOf(actor)} проскользнул через клетку ${nameOf(target)} (клетки врага считаются сложной местностью)`
            : `${nameOf(actor)}: проскользнуть удалось (клетки врага считаются сложной местностью)`,
        );
        if (target && (hasFeatSlug(actor, 'tumble-behind-rogue') || hasFeatSlug(actor, 'tumble-behind-swashbuckler'))) {
          await applyTargetedOffGuardEffect(target, actor, {
            meleeOnly: false,
            consumeOnStrike: true,
            duration: { value: 0, unit: 'rounds', expiry: 'turn-end' },
            label: 'Проскочить за спину',
            slug: 'lodge-tumble-behind-off-guard',
          });
          notes.push(`Проскочить за спину: ${nameOf(target)} застигнут врасплох для следующей атаки ${nameOf(actor)} до конца хода`);
        }
      } else {
        notes.push(
          target
            ? `Не удалось проскользнуть через клетку ${nameOf(target)}: перемещение прервано`
            : 'Проскользнуть не удалось: перемещение прервано',
        );
      }
      break;
    }

    case 'reposition': {
      if (outcome === 'criticalSuccess') {
        notes.push(target ? `Крит. успех: переместите ${nameOf(target)} до 10 фт в пределах досягаемости` : 'Крит. успех: переместите цель до 10 фт');
      } else if (outcome === 'success') {
        notes.push(target ? `Успех: переместите ${nameOf(target)} на 5 фт в пределах досягаемости` : 'Успех: переместите цель на 5 фт');
      } else if (outcome === 'criticalFailure') {
        notes.push(
          target
            ? `Крит. провал: ${nameOf(target)} может прервать ваш захват и переместить вас на 5 фт`
            : 'Крит. провал: цель может прервать захват и переместить вас на 5 фт',
        );
      }
      break;
    }

    case 'hide':
    case 'sneak': {
      // Тайная скрытность обрабатывается отдельно в stealth.ts (только для Ведущего, по каждому врагу).
      break;
    }

    case 'administer-first-aid': {
      const recipient = target ?? actor;
      if (variant === 'stabilize') {
        if (outcome === 'criticalSuccess' || outcome === 'success') {
          if (recipient.getCondition?.('dying')) {
            await recipient.decreaseCondition('dying', { forceRemove: true });
            await recipient.increaseCondition('wounded');
            const w = Number(recipient.getCondition?.('wounded')?.value ?? 1);
            notes.push(`${nameOf(recipient)}: стабилизирован (состояние «При смерти» снято · Ранен ${w})`);
          }
        } else if (outcome === 'criticalFailure') {
          await recipient.increaseCondition('dying');
          notes.push(`${nameOf(recipient)}: состояние «При смерти» усилилось`);
        }
      } else if (variant === 'stop-bleeding') {
        const bleeds = (recipient.itemTypes?.condition ?? []).filter(
          (c: Any) => c.slug === 'persistent-damage' && c.system?.persistent?.damageType === 'bleed',
        );
        const bleed = bleeds[0] ?? null;
        if (outcome === 'criticalSuccess' || outcome === 'success') {
          if (bleed) {
            const baseDc = Math.max(5, Math.trunc(Number(bleed.system?.persistent?.dc ?? 15) || 15));
            const loweredDc = Math.max(5, baseDc - 5);
            const formula = String(bleed.system?.persistent?.formula ?? '1d4').trim() || '1d4';
            assistedRecovery = {
              targetId: String(recipient.id),
              conditionId: String(bleed.id),
              dc: loweredDc,
              baseDc,
              formula,
            };
            notes.push(`${nameOf(recipient)}: помощь в восстановлении (немедленная чистая проверка КС ${loweredDc})`);
          } else {
            notes.push(`${nameOf(recipient)}: активного кровотечения не найдено`);
          }
        } else if (outcome === 'criticalFailure') {
          if (bleed) {
            const formula = String(bleed.system?.persistent?.formula ?? '1d4').trim() || '1d4';
            notes.push(`${nameOf(recipient)}: критический провал — немедленный урон кровотечения (${formula})`);
            bonusDamage = {
              formula,
              types: ['bleed'],
              title: 'Первая помощь: критический провал (кровотечение)',
              targetId: String(recipient.id),
            };
          } else {
            notes.push(`${nameOf(recipient)}: критический провал (активного кровотечения нет)`);
          }
        }
      }
      break;
    }

    case 'aid': {
      const rank = Number(aidRank ?? 0);
      const bonus = outcome === 'criticalSuccess' ? (rank >= 4 ? 4 : rank >= 3 ? 3 : 2) : outcome === 'success' ? 1 : outcome === 'criticalFailure' ? -1 : 0;
      if (bonus === 0) break;
      const sign = bonus > 0 ? `+${bonus}` : String(bonus);
      if (!target) {
        notes.push(`Бонус помощи ${sign} (цель не выбрана — можно наложить вручную)`);
        break;
      }
      await applyCompendiumEffect(target, actor, EFFECT_AID, { preselect: { flag: 'aidBonus', value: bonus } });
      notes.push(`${nameOf(target)}: Помощь (${sign})`);
      break;
    }

    case 'treat-disease': {
      const recipient = target ?? actor;
      const bonus = outcome === 'criticalSuccess' ? 4 : outcome === 'success' ? 2 : outcome === 'criticalFailure' ? -2 : 0;
      if (bonus === 0) break;
      await applyCompendiumEffect(recipient, actor, EFFECT_TREAT_DISEASE, { preselect: { flag: 'bonus', value: bonus } });
      notes.push(`${nameOf(recipient)}: Лечение болезни (${bonus > 0 ? `+${bonus}` : bonus})`);
      break;
    }

    case 'treat-poison': {
      const recipient = target ?? actor;
      const bonus = outcome === 'criticalSuccess' ? 4 : outcome === 'success' ? 2 : outcome === 'criticalFailure' ? -2 : 0;
      if (bonus === 0) break;
      await applyCompendiumEffect(recipient, actor, EFFECT_TREAT_POISON, { preselect: { flag: 'bonus', value: bonus } });
      notes.push(`${nameOf(recipient)}: Лечение яда (${bonus > 0 ? `+${bonus}` : bonus})`);
      break;
    }

    case 'balance':
    case 'climb':
    case 'high-jump':
    case 'long-jump': {
      if (outcome === 'criticalFailure') {
        await addConditionIfMissing(actor, 'prone');
        notes.push(slug === 'climb' ? `${nameOf(actor)}: срыв с поверхности (Сбит с ног)` : `${nameOf(actor)}: Сбит с ног`);
      }
      break;
    }

    case 'subsist': {
      if (outcome === 'criticalFailure') {
        await addConditionIfMissing(actor, 'fatigued');
        notes.push(`${nameOf(actor)}: Утомлён`);
      }
      break;
    }

    case 'bon-mot': {
      const BON_MOT_UUID = 'Compendium.pf2e.feat-effects.Item.GoSls6SKCFmSoDxT';
      if (outcome === 'criticalSuccess') {
        if (target) {
          await applyCompendiumEffect(target, actor, BON_MOT_UUID, { preselect: { flag: 'penalty', value: -3 } });
          notes.push(`${nameOf(target)}: Острота (−3 состояния к Восприятию и Воле на 1 мин., снимается после ответа)`);
        }
      } else if (outcome === 'success') {
        if (target) {
          await applyCompendiumEffect(target, actor, BON_MOT_UUID, { preselect: { flag: 'penalty', value: -2 } });
          notes.push(`${nameOf(target)}: Острота (−2 состояния к Восприятию и Воле на 1 мин., снимается после ответа)`);
        }
      } else if (outcome === 'criticalFailure') {
        await applyCompendiumEffect(actor, target ?? actor, BON_MOT_UUID, { preselect: { flag: 'penalty', value: -2 } });
        notes.push(`${nameOf(actor)}: критический провал Остроты (−2 состояния к Восприятию и Воле на 1 мин.)`);
      }
      break;
    }

    case 'dirty-trick': {
      if (outcome === 'criticalSuccess') {
        if (target) {
          const base = G.game.pf2e.ConditionManager?.getCondition?.('clumsy');
          const condUuid = base?._stats?.compendiumSource ?? base?.sourceId ?? 'Compendium.pf2e.conditionitems.Item.i3OJZU7Nk64Df3xm';
          const before = effectIds(target);
          await target.createEmbeddedDocuments('Item', [
            {
              type: 'effect',
              name: 'Неуклюж 1 (Грязный трюк — до Взаимодействия)',
              img: base?.img || 'systems/pf2e/icons/default-icons/effect.svg',
              system: {
                slug: 'lodge-dirty-trick-clumsy',
                description: { value: '<p>Неуклюж 1, пока цель не потратит действие «Взаимодействовать» на устранение помехи.</p>' },
                rules: [
                  {
                    key: 'GrantItem',
                    uuid: condUuid,
                    onDeleteActions: { grantee: 'restrict' },
                    alterations: [{ mode: 'override', property: 'badge-value', value: 1 }],
                  },
                ],
                level: { value: 0 },
                duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
                tokenIcon: { show: true },
                context: {
                  origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
                  target: { actor: target.uuid, token: null },
                  roll: null,
                },
              },
            },
          ]);
          await replaceRepeatedEffects(target, before);
          notes.push(`${nameOf(target)}: Неуклюж 1 (пока не потратит действие «Взаимодействовать»)`);
        }
      } else if (outcome === 'success') {
        if (target) {
          await applyTimedConditionEffect(
            target,
            actor,
            'clumsy',
            { value: 1, unit: 'rounds', expiry: 'turn-start' },
            'Грязный трюк',
            'lodge-dirty-trick-clumsy',
            undefined,
            1,
          );
          notes.push(`${nameOf(target)}: Неуклюж 1 (до начала вашего следующего хода или действия «Взаимодействовать»)`);
        }
      } else if (outcome === 'criticalFailure') {
        await addConditionIfMissing(actor, 'prone');
        notes.push(`${nameOf(actor)}: Сбит с ног`);
      }
      break;
    }
  }

  if (isBravadoActionForActor(actor, slug, rollOptions)) {
    await applyBravadoPanache(actor, outcome, notes);
  }

  return { notes, bonusDamage, assistedRecovery };
}
