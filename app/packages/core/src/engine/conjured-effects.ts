/**
 * Временные доспехи, щиты, стойки и автоматические эффекты действий/черт PF2e:
 *  - Импульсы-доспехи кинетика: «Земляной доспех», «Древесный доспех», «Металлический панцирь»
 *    (временная замена доспеха с переносом рун и лучшим мастерством, опциональный щит с ростом +3 ур.,
 *    разрушение панциря при критическом попадании, рассыпание призванного щита при поломке или выпуске из рук,
 *    автоматический возврат обычного доспеха по истечении 10 мин. или при снятии эффекта).
 *  - Временные щиты и защитные способности без готового эффекта в компендиуме:
 *    «Костяной щит», «Панцирная рука», «Щит крови», «Защита призывателя», «Преданный страж»,
 *    «Экстренный щит», «Душевная вспышка», «Проявить скованное душой вооружение»,
 *    импульсы («Прозрачный как воздух», «Плыть сквозь землю», «Отклоняющая волна», «Затвердевающий песок»,
 *    «Возвращение в море», «Воздушное тело», «Воздушная подушка», «Покрыть сокровищем», «Двухстихийное нагнетание»)
 *    и все стойки без готового эффекта в базе.
 *  - Универсальный поиск готовых эффектов для ~235+ действий и черт по всей игре
 *    (system.selfEffect, @UUID в описании, поиск по slug в feat-effects / other-effects / AC-effects),
 *    умный выбор цели (себе / союзникам / врагам), взаимоисключение стоек, Кинетическая аура и Переполнение.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { fromUuidSync } from '../foundry/runtime.ts';
import { deepClone, type Any } from '../foundry/utils.ts';
import { EFFECT_LINK, handsBusy, HANDS } from './view.ts';

const G = globalThis as Any;

export const KINETIC_AURA_UUID = 'Compendium.pf2e.feat-effects.Item.pLurcSPQb2gjAzoP';
export const SHIELD_BLOCK_UUID = 'Compendium.pf2e.feats-srd.Item.jM72TjJ965jocBV8';
export const INVISIBLE_CONDITION_UUID = 'Compendium.pf2e.conditionitems.Item.zJxUflt9np0q4yML';
export const RAISE_SHIELD_UUID = 'Compendium.pf2e.equipment-effects.Item.2YgXoHvJfrDHucMr';
export const SPELL_SHIELD_EFFECT_UUID = 'Compendium.pf2e.spell-effects.Item.Jemq5AwWvmjw7G31';

export type EffectTargetMode = 'self' | 'ally' | 'enemy';

export interface AskChoiceFn {
  (question: {
    title: string;
    prompt: string;
    item: string | null;
    choices: { label: string; img: string | null; uuid?: string | null }[];
    allowNone: boolean;
  }): Promise<number | null>;
}

/** Известные кинетические стойки-импульсы (завершаются при выключении Кинетической ауры). */
export const KINETICIST_STANCE_SLUGS = new Set([
  'stance-air-shroud',
  'stance-assume-earths-mantle',
  'stance-crowned-in-tempests-fury',
  'stance-desert-wind',
  'stance-drifting-pollen',
  'stance-drowning-mist',
  'stance-geologic-attunement',
  'stance-ghosts-in-the-storm',
  'stance-kindle-inner-flames',
  'stance-magnetic-field',
  'stance-orchards-endurance',
  'stance-ravel-of-thorns',
  'stance-sea-glass-guardians',
  'stance-shattershields',
  'stance-steam-knight',
  'stance-thermal-nimbus',
  'stance-winter-sleet',
]);

export type ConjuredArmorSlug = 'armor-in-earth' | 'hardwood-armor' | 'metal-carapace';

interface ConjuredArmorSpec {
  slug: ConjuredArmorSlug;
  effectSlug: string;
  armorSlug: string;
  effectName: string;
  armorName: string;
  category: (level: number) => 'medium' | 'heavy';
  acBonus: (level: number) => number;
  dexCap: number;
  checkPenalty: number;
  speedPenalty: number;
  strength: number;
  bulk: number;
  group: 'plate' | 'wood';
  traits: (level: number) => string[];
  armorSpecialization: boolean;
  shatterOnCrit: boolean;
  shield?: {
    name: string;
    slug: string;
    acBonus: number;
    baseHardness: number;
    baseHp: number;
    bulk: number;
    img: string;
  };
}

const CONJURED_ARMORS: Record<ConjuredArmorSlug, ConjuredArmorSpec> = {
  'armor-in-earth': {
    slug: 'armor-in-earth',
    effectSlug: 'lodge-effect-armor-in-earth',
    armorSlug: 'lodge-armor-in-earth',
    effectName: 'Эффект: Земляной доспех',
    armorName: 'Земляной доспех',
    category: (level) => (level >= 3 ? 'heavy' : 'medium'),
    acBonus: (level) => (level >= 3 ? 5 : 4),
    dexCap: 1,
    checkPenalty: -2,
    speedPenalty: -10,
    strength: 3,
    bulk: 1,
    group: 'plate',
    traits: (level) => (level >= 3 ? ['bulwark'] : []),
    armorSpecialization: true,
    shatterOnCrit: false,
  },
  'hardwood-armor': {
    slug: 'hardwood-armor',
    effectSlug: 'lodge-effect-hardwood-armor',
    armorSlug: 'lodge-hardwood-armor',
    effectName: 'Эффект: Древесный доспех',
    armorName: 'Древесный доспех',
    category: () => 'medium',
    acBonus: () => 3,
    dexCap: 2,
    checkPenalty: -2,
    speedPenalty: -5,
    strength: 2,
    bulk: 1,
    group: 'wood',
    traits: () => [],
    armorSpecialization: false,
    shatterOnCrit: false,
    shield: {
      name: 'Деревянный щит (Древесный доспех)',
      slug: 'lodge-hardwood-shield',
      acBonus: 2,
      baseHardness: 3,
      baseHp: 12,
      bulk: 1,
      img: 'systems/pf2e/icons/equipment/shields/wooden-shield.webp',
    },
  },
  'metal-carapace': {
    slug: 'metal-carapace',
    effectSlug: 'lodge-effect-metal-carapace',
    armorSlug: 'lodge-metal-carapace',
    effectName: 'Эффект: Металлический панцирь',
    armorName: 'Металлический панцирь',
    category: () => 'medium',
    acBonus: () => 3,
    dexCap: 2,
    checkPenalty: -2,
    speedPenalty: -5,
    strength: 2,
    bulk: 2,
    group: 'plate',
    traits: () => ['noisy'],
    armorSpecialization: false,
    shatterOnCrit: true,
    shield: {
      name: 'Ржавый стальной щит (Металлический панцирь)',
      slug: 'lodge-metal-carapace-shield',
      acBonus: 2,
      baseHardness: 5,
      baseHp: 20,
      bulk: 1,
      img: 'systems/pf2e/icons/equipment/shields/steel-shield.webp',
    },
  },
};

export function isConjuredArmorSlug(slug: string): slug is ConjuredArmorSlug {
  return slug in CONJURED_ARMORS;
}

/** Проверяет, имеет ли описание действия/черты кликабельные броски (урон, спасбросок, проверка, кубики). */
export function actionHasInlineRolls(item: Any): boolean {
  const html = String(item?.system?.description?.value ?? '');
  if (!html) return false;
  return /@(?:Damage|Check)\[|\[\[\/(?:r|roll|br)\s+/i.test(html);
}

/** Определяет, является ли эффект стойкой (для взаимоисключения стоек PF2e). */
export function isStanceEffect(effect: Any): boolean {
  if (!effect || effect.type !== 'effect') return false;
  if (effect.flags?.lodge?.isStance === true) return true;
  const slug = String(effect.slug ?? effect.system?.slug ?? '').toLowerCase();
  if (slug.startsWith('stance-') || slug.includes('-stance')) return true;
  const traits: string[] = Array.isArray(effect.system?.traits?.value) ? effect.system.traits.value : [];
  if (traits.includes('stance')) return true;
  const name = String(effect.name ?? '');
  return /^(?:Стойка|Stance)\s*:/i.test(name);
}

/** Определяет, является ли эффект стойкой импульса кинетика (зависит от Кинетической ауры). */
export function isKineticistStanceEffect(effect: Any): boolean {
  if (!isStanceEffect(effect)) return false;
  if (effect.flags?.lodge?.kineticStance === true) return true;
  const slug = String(effect.slug ?? effect.system?.slug ?? '').toLowerCase();
  if (KINETICIST_STANCE_SLUGS.has(slug)) return true;
  const traits: string[] = Array.isArray(effect.system?.traits?.value) ? effect.system.traits.value : [];
  if (traits.includes('impulse') || traits.includes('kineticist')) return true;
  const rules: Any[] = Array.isArray(effect.system?.rules) ? effect.system.rules : [];
  return rules.some((r) => JSON.stringify(r).includes('kinetic-aura'));
}

export function findKineticAuraEffects(actor: Any): Any[] {
  return (actor?.itemTypes?.effect ?? []).filter((e: Any) => {
    const slug = String(e.slug ?? e.system?.slug ?? '').toLowerCase();
    const src = String(e._stats?.compendiumSource ?? e.sourceId ?? e.flags?.core?.sourceId ?? '');
    return slug === 'effect-kinetic-aura' || src === KINETIC_AURA_UUID;
  });
}

export function hasActiveKineticAura(actor: Any): boolean {
  return findKineticAuraEffects(actor).length > 0;
}

/** Снимает любые активные стойки импульсов, привязанные к Кинетической ауре. */
export async function clearKineticStances(actor: Any): Promise<string[]> {
  const stances = (actor?.itemTypes?.effect ?? []).filter((e: Any) => isKineticistStanceEffect(e));
  if (!stances.length) return [];
  const names = stances.map((e: Any) => String(e.name));
  const ids = stances.map((e: Any) => String(e.id)).filter((id: string) => actor.items?.has?.(id));
  if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
  return names;
}

/** При входе в новую стойку снимает любую другую активную стойку персонажа (правило PF2e). */
export async function clearOtherStances(actor: Any, keepIds: Set<string>): Promise<string[]> {
  const others = (actor?.itemTypes?.effect ?? []).filter(
    (e: Any) => isStanceEffect(e) && !keepIds.has(String(e.id)),
  );
  if (!others.length) return [];
  const names = others.map((e: Any) => String(e.name));
  const ids = others.map((e: Any) => String(e.id)).filter((id: string) => actor.items?.has?.(id));
  if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
  return names;
}

/** Выключает Кинетическую ауру (и связанные с ней стойки импульсов) при Переполнении. */
export async function deactivateKineticAuraForOverflow(actor: Any): Promise<{ deactivated: boolean; endedStances: string[] }> {
  const auras = findKineticAuraEffects(actor);
  const endedStances = await clearKineticStances(actor);
  if (!auras.length) return { deactivated: false, endedStances };
  const auraIds = auras.map((e: Any) => String(e.id)).filter((id: string) => actor.items?.has?.(id));
  if (auraIds.length) await actor.deleteEmbeddedDocuments('Item', auraIds);
  return { deactivated: true, endedStances };
}

// --- Призванные временные доспехи и щиты -------------------------------------------------------

function armorRunesOf(armor: Any): { potency: number; resilient: number; property: string[] } {
  if (!armor) return { potency: 0, resilient: 0, property: [] };
  const runes = armor.system?.runes ?? {};
  const potency = Math.max(0, Math.min(3, Math.trunc(Number(runes.potency ?? 0) || 0)));
  const resilient = Math.max(0, Math.min(3, Math.trunc(Number(runes.resilient ?? 0) || 0)));
  const property: string[] = Array.isArray(runes.property) ? runes.property.map(String).filter(Boolean) : [];
  return { potency, resilient, property };
}

/** Снимает активный призванный доспех/щит и возвращает подавленный обычный доспех (если был). */
export async function removeConjuredArmor(actor: Any, effectId?: string | null): Promise<{ removedName: string | null; restoredArmorName: string | null }> {
  if (!actor) return { removedName: null, restoredArmorName: null };
  const effects: Any[] = (actor.itemTypes?.effect ?? []).filter((e: Any) => {
    const flag = e.flags?.lodge?.conjuredArmor;
    if (!flag) return false;
    return effectId ? String(e.id) === effectId : true;
  });
  if (!effects.length) return { removedName: null, restoredArmorName: null };

  let removedName: string | null = null;
  let restoredArmorName: string | null = null;
  const toDelete = new Set<string>();
  const suppressedToRestore: string[] = [];

  for (const eff of effects) {
    removedName ??= String(eff.name);
    toDelete.add(String(eff.id));
    const info = eff.flags?.lodge?.conjuredArmor ?? {};
    if (info.armorItemId) toDelete.add(String(info.armorItemId));
    if (info.shieldItemId) toDelete.add(String(info.shieldItemId));
    if (info.suppressedArmorId) suppressedToRestore.push(String(info.suppressedArmorId));
  }

  for (const it of actor.items ?? []) {
    const byEff = it.flags?.lodge?.conjuredByEffectId;
    if (typeof byEff === 'string' && toDelete.has(byEff)) {
      toDelete.add(String(it.id));
    }
  }

  const liveDelete = [...toDelete].filter((id) => actor.items?.has?.(id));
  if (liveDelete.length) {
    await actor.deleteEmbeddedDocuments('Item', liveDelete);
  }

  // Если персонаж не надел другой настоящий доспех, возвращаем временно подавленный.
  const hasRealWornArmor = (actor.itemTypes?.armor ?? []).some(
    (a: Any) => a.isEquipped && !a.flags?.lodge?.conjuredByEffectId,
  );
  if (!hasRealWornArmor) {
    for (const supId of suppressedToRestore) {
      const origArmor = actor.items?.get?.(supId);
      if (!origArmor || origArmor.type !== 'armor') continue;
      if (origArmor.system?.equipped?.carryType === 'dropped' || origArmor.system?.equipped?.carryType === 'stowed') continue;
      await origArmor.update({ 'system.equipped.carryType': 'worn', 'system.equipped.inSlot': true });
      restoredArmorName = String(origArmor.name);
      break;
    }
  }

  return { removedName, restoredArmorName };
}

/**
 * Синхронизирует призванные доспехи/щиты после удаления или истечения эффектов:
 * - если эффект призванного доспеха/щита исчез (истёк таймер или снят вручную) — удаляет осиротевшие призванные предметы и возвращает подавленный доспех;
 * - если призванный доспех удалили напрямую из инвентаря — удаляет связанный эффект и возвращает подавленный доспех;
 * - если призванный щит выпустили из рук (не carryType==='held') — рассыпает его;
 * - если Кинетическая аура исчезла — снимает зависимые стойки импульсов.
 */
export async function reconcileConjuredEquipment(actor: Any): Promise<string[]> {
  if (!actor || !actor.items) return [];
  const notes: string[] = [];

  const liveEffectIds = new Set<string>((actor.itemTypes?.effect ?? []).map((e: Any) => String(e.id)));

  // 1. Осиротевшие призванные предметы (эффект истёк или был удалён).
  const orphanIds: string[] = [];
  const restoreCandidateIds = new Set<string>();
  for (const it of actor.items ?? []) {
    const effId = it.flags?.lodge?.conjuredByEffectId;
    if (typeof effId === 'string' && !liveEffectIds.has(effId)) {
      orphanIds.push(String(it.id));
      const sup = it.flags?.lodge?.suppressedArmorId;
      if (typeof sup === 'string' && sup) restoreCandidateIds.add(sup);
    }
  }
  if (orphanIds.length) {
    const live = orphanIds.filter((id) => actor.items.has(id));
    if (live.length) await actor.deleteEmbeddedDocuments('Item', live);
  }

  // 2. Эффект есть, а призванный доспех удалили или сняли вручную.
  for (const eff of [...(actor.itemTypes?.effect ?? [])]) {
    const info = eff.flags?.lodge?.conjuredArmor;
    if (!info) continue;
    const armorDoc = info.armorItemId ? actor.items.get(String(info.armorItemId)) : null;
    if (info.armorItemId && (!armorDoc || !armorDoc.isEquipped)) {
      const res = await removeConjuredArmor(actor, String(eff.id));
      if (res.restoredArmorName) notes.push(`Возвращён доспех: ${res.restoredArmorName}`);
    }
  }

  // 3. Восстанавливаем подавленный доспех, если осиротевший призванный доспех был убран.
  if (restoreCandidateIds.size > 0) {
    const hasWorn = (actor.itemTypes?.armor ?? []).some((a: Any) => a.isEquipped);
    if (!hasWorn) {
      for (const supId of restoreCandidateIds) {
        const origArmor = actor.items.get(supId);
        if (origArmor && origArmor.type === 'armor' && origArmor.system?.equipped?.carryType === 'worn') {
          await origArmor.update({ 'system.equipped.carryType': 'worn', 'system.equipped.inSlot': true });
          notes.push(`Возвращён доспех: ${origArmor.name}`);
          break;
        }
      }
    }
  }

  // 4. Призванный щит кинетика («Древесный доспех» / «Металлический панцирь») рассыпается, если выпущен из рук.
  for (const shield of [...(actor.itemTypes?.shield ?? [])]) {
    const conjShield = shield.flags?.lodge?.conjuredShield;
    if (!conjShield) continue;
    if (conjShield === 'kinetic' && shield.system?.equipped?.carryType !== 'held') {
      const sName = String(shield.name);
      await actor.deleteEmbeddedDocuments('Item', [String(shield.id)]);
      notes.push(`${sName} рассыпался (выпущен из рук)`);
    }
  }

  // 5. Если Кинетическая аура исчезла (сняли вручную), завершаем привязанные к ней стойки импульсов.
  if (!hasActiveKineticAura(actor)) {
    const ended = await clearKineticStances(actor);
    for (const s of ended) notes.push(`Завершена стойка: ${s}`);
  }

  return notes;
}

/**
 * Применяет импульс-доспех кинетика («Земляной доспех», «Древесный доспех», «Металлический панцирь»).
 */
export async function applyConjuredArmorImpulse(
  actor: Any,
  item: Any,
  slug: ConjuredArmorSlug,
  options: { ask?: AskChoiceFn | null; createShield?: boolean | null } = {},
): Promise<{ effectName: string; note: string | null }> {
  const spec = CONJURED_ARMORS[slug];
  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));

  // Спрашиваем про щит (для Древесного доспеха и Металлического панциря), если есть свободная рука.
  let wantShield = false;
  if (spec.shield) {
    // Считаем свободные руки (исключая старый призванный щит того же импульса, который заменится).
    const inv: Any[] = actor.inventory?.contents ?? [];
    const existingConjuredShieldIds = new Set<string>(
      inv.filter((it: Any) => it.flags?.lodge?.conjuredShield === 'kinetic').map((it: Any) => String(it.id)),
    );
    const busy = handsBusy(inv.filter((it: Any) => !existingConjuredShieldIds.has(String(it.id))));
    const hasFreeHand = busy.used < HANDS;
    if (hasFreeHand) {
      if (typeof options.createShield === 'boolean') {
        wantShield = options.createShield;
      } else if (options.ask) {
        const picked = await options.ask({
          title: spec.armorName,
          prompt: `Создать также «${spec.shield.name.split(' (')[0]}» в свободной руке?`,
          item: String(item?.name ?? spec.armorName),
          choices: [
            { label: `${spec.armorName} + щит в свободной руке`, img: spec.shield.img },
            { label: `Только ${spec.armorName.toLowerCase()} (без щита)`, img: typeof item?.img === 'string' ? item.img : null },
          ],
          allowNone: true,
        });
        if (picked === null || picked === undefined) {
          throw new Error('Активация отменена');
        }
        wantShield = picked === 0;
      } else {
        wantShield = true;
      }
    }
  }

  // Сначала снимаем предыдущий призванный доспех (чтобы корректно восстановить и считать настоящий доспех и его руны).
  await removeConjuredArmor(actor);

  const realWornArmor = (actor.itemTypes?.armor ?? []).find(
    (a: Any) => a.isEquipped && !a.flags?.lodge?.conjuredByEffectId,
  ) ?? null;
  const runes = armorRunesOf(realWornArmor);
  const suppressedArmorId = realWornArmor ? String(realWornArmor.id) : null;

  if (realWornArmor) {
    await realWornArmor.update({ 'system.equipped.carryType': 'worn', 'system.equipped.inSlot': false });
  }

  const category = spec.category(level);
  const acBonus = spec.acBonus(level);
  const armorTraits = spec.traits(level);
  const steps = Math.floor(Math.max(0, level - 1) / 3);
  const shieldHardness = spec.shield ? spec.shield.baseHardness + steps : 0;
  const shieldHp = spec.shield ? spec.shield.baseHp + 4 * steps : 0;

  // Правила эффекта: лучшее мастерство доспехов для призванного доспеха + специализация лат у Земляного доспеха.
  const effectRules: Any[] = [
    { key: 'MartialProficiency', kind: 'defense', label: spec.armorName, slug: `${spec.armorSlug}-prof-unarmored`, definition: [`item:slug:${spec.armorSlug}`], sameAs: 'unarmored' },
    { key: 'MartialProficiency', kind: 'defense', label: spec.armorName, slug: `${spec.armorSlug}-prof-light`, definition: [`item:slug:${spec.armorSlug}`], sameAs: 'light' },
    { key: 'MartialProficiency', kind: 'defense', label: spec.armorName, slug: `${spec.armorSlug}-prof-medium`, definition: [`item:slug:${spec.armorSlug}`], sameAs: 'medium' },
    { key: 'MartialProficiency', kind: 'defense', label: spec.armorName, slug: `${spec.armorSlug}-prof-heavy`, definition: [`item:slug:${spec.armorSlug}`], sameAs: 'heavy' },
  ];

  if (spec.armorSpecialization) {
    const slashRes = (category === 'heavy' ? 2 : 1) + runes.potency;
    effectRules.push({
      key: 'Resistance',
      type: 'slashing',
      value: slashRes,
      label: `${spec.armorName} (специализация латных доспехов)`,
    });
  }

  const alreadyHasShieldBlock = (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'shield-block');
  if (wantShield && !alreadyHasShieldBlock) {
    effectRules.push({
      key: 'GrantItem',
      uuid: SHIELD_BLOCK_UUID,
      allowDuplicate: false,
      onDeleteActions: { grantee: 'cascade' },
    });
  }

  const img = typeof item?.img === 'string' && item.img ? item.img : 'systems/pf2e/icons/equipment/armor/plate-armor.webp';
  const descHtml = String(item?.system?.description?.value ?? '');
  const categoryLabel = category === 'heavy' ? 'тяжёлый' : 'средний';
  const summaryNote =
    `<p><strong>Параметры:</strong> ${categoryLabel} доспех · КБ +${acBonus + runes.potency}` +
    `${runes.resilient ? ` · спасброски +${runes.resilient}` : ''} · предел Лов +${spec.dexCap}` +
    `${armorTraits.includes('bulwark') ? ' · Защитный' : ''}` +
    `${spec.armorSpecialization ? ` · сопротивление рубящему ${(category === 'heavy' ? 2 : 1) + runes.potency}` : ''}` +
    `${wantShield && spec.shield ? ` · щит (КБ +2, Тв ${shieldHardness}, ОЗ ${shieldHp})` : ''}.</p>`;

  const effectSource: Any = {
    type: 'effect',
    name: spec.effectName,
    img,
    system: {
      slug: spec.effectSlug,
      level: { value: level },
      description: { value: `${summaryNote}${descHtml}` },
      duration: { value: 10, unit: 'minutes', expiry: 'turn-start', sustained: false },
      rules: effectRules,
      tokenIcon: { show: true },
      traits: { value: ['impulse', 'primal'] },
      context: {
        origin: { actor: actor.uuid, token: null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
        target: { actor: actor.uuid, token: null },
        roll: null,
      },
    },
    flags: {
      lodge: {
        conjuredArmor: {
          kind: slug,
          suppressedArmorId,
          shatterOnCrit: spec.shatterOnCrit,
        },
      },
    },
  };

  const createdEffects = await actor.createEmbeddedDocuments('Item', [effectSource]);
  const createdEffect = createdEffects?.[0];
  const effectId = String(createdEffect?.id ?? '');

  const hasRunes = runes.potency > 0 || runes.resilient > 0 || runes.property.length > 0;
  const armorSource: Any = {
    type: 'armor',
    name: `${spec.armorName} (импульс)`,
    img,
    system: {
      slug: spec.armorSlug,
      level: { value: level },
      description: { value: `${summaryNote}${descHtml}` },
      category,
      group: spec.group,
      acBonus,
      dexCap: spec.dexCap,
      checkPenalty: spec.checkPenalty,
      speedPenalty: spec.speedPenalty,
      strength: spec.strength,
      bulk: { value: spec.bulk },
      price: { value: {} },
      quantity: 1,
      traits: { value: [...armorTraits], rarity: 'common' },
      runes: {
        potency: runes.potency,
        resilient: runes.resilient,
        property: [...runes.property],
      },
      equipped: {
        carryType: 'worn',
        inSlot: true,
        ...(hasRunes ? { invested: true } : {}),
      },
      identification: { status: 'identified' },
    },
    flags: {
      lodge: {
        conjuredByEffectId: effectId,
        conjuredKind: slug,
        suppressedArmorId,
      },
    },
  };

  const createdItems: Any[] = [armorSource];
  if (wantShield && spec.shield) {
    createdItems.push({
      type: 'shield',
      name: spec.shield.name,
      img: spec.shield.img,
      system: {
        slug: spec.shield.slug,
        level: { value: level },
        description: { value: descHtml },
        acBonus: spec.shield.acBonus,
        hardness: shieldHardness,
        hp: { value: shieldHp, max: shieldHp },
        speedPenalty: 0,
        bulk: { value: spec.shield.bulk },
        price: { value: {} },
        quantity: 1,
        traits: { value: [], rarity: 'common' },
        equipped: { carryType: 'held', handsHeld: 1 },
        identification: { status: 'identified' },
      },
      flags: {
        lodge: {
          conjuredByEffectId: effectId,
          conjuredShield: 'kinetic',
          freeHandForImpulses: true,
        },
      },
    });
  }

  const createdDocs = await actor.createEmbeddedDocuments('Item', createdItems);
  const armorItemId = String(createdDocs?.[0]?.id ?? '');
  const shieldItemId = wantShield && createdDocs?.[1] ? String(createdDocs[1].id) : null;

  if (createdEffect) {
    await createdEffect.update({
      'flags.lodge.conjuredArmor': {
        kind: slug,
        armorItemId,
        shieldItemId,
        suppressedArmorId,
        shatterOnCrit: spec.shatterOnCrit,
      },
    });
  }

  const details: string[] = [`КБ +${acBonus + runes.potency}`];
  if (armorTraits.includes('bulwark')) details.push('Защитный');
  if (wantShield && spec.shield) details.push(`щит Тв ${shieldHardness}/ОЗ ${shieldHp}`);
  if (realWornArmor) details.push(`руны с «${realWornArmor.name}»`);
  return {
    effectName: `${spec.effectName} (10 мин., ${details.join(', ')})`,
    note: null,
  };
}

/** Применяет заклинания временных щитов без готового эффекта в базе («Костяной щит», «Панцирная рука»). */
export async function applyConjuredShieldSpell(
  actor: Any,
  spellDoc: Any,
  rank: number,
): Promise<boolean> {
  const slug = String(spellDoc?.slug ?? spellDoc?.system?.slug ?? '');
  if (slug !== 'bone-shield' && slug !== 'shielded-arm') return false;

  const r = Math.max(1, Math.min(10, Math.trunc(rank || 1)));
  // Снимаем прежний такой же призванный щит.
  const prevEffects = (actor.itemTypes?.effect ?? []).filter((e: Any) => e.flags?.lodge?.conjuredShieldSpell === slug);
  for (const prev of prevEffects) {
    const ids = [String(prev.id)];
    if (prev.flags?.lodge?.shieldItemId) ids.push(String(prev.flags.lodge.shieldItemId));
    const live = ids.filter((id) => actor.items?.has?.(id));
    if (live.length) await actor.deleteEmbeddedDocuments('Item', live);
  }

  const alreadyHasShieldBlock = (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'shield-block');
  const rules: Any[] = [];
  if (!alreadyHasShieldBlock) {
    rules.push({
      key: 'GrantItem',
      uuid: SHIELD_BLOCK_UUID,
      allowDuplicate: false,
      onDeleteActions: { grantee: 'cascade' },
    });
  }

  const isBone = slug === 'bone-shield';
  const steps = Math.max(0, Math.floor((r - 1) / 2));
  const hardness = isBone ? 3 + steps * 3 : 4 + steps * 4;
  const hp = isBone ? 1 : 15 + steps * 15;
  const img = typeof spellDoc?.img === 'string' && spellDoc.img ? spellDoc.img : 'systems/pf2e/icons/spells/shield.webp';
  const descHtml = String(spellDoc?.system?.description?.value ?? '');
  const shieldName = isBone ? 'Костяной щит' : 'Панцирная рука';

  const effectSource: Any = {
    type: 'effect',
    name: `Эффект заклинания: ${shieldName}`,
    img,
    system: {
      slug: `lodge-spell-${slug}`,
      level: { value: r },
      description: { value: `<p><strong>Щит:</strong> КБ +2, Твёрдость ${hardness}, ОЗ ${hp}.</p>${descHtml}` },
      duration: { value: 1, unit: 'minutes', expiry: 'turn-start', sustained: isBone },
      rules,
      tokenIcon: { show: true },
    },
    flags: {
      lodge: {
        fromSpellUuid: spellDoc.uuid,
        conjuredShieldSpell: slug,
      },
    },
  };
  const createdEffs = await actor.createEmbeddedDocuments('Item', [effectSource]);
  const eff = createdEffs?.[0];
  const effId = String(eff?.id ?? '');

  const shieldSource: Any = {
    type: 'shield',
    name: `${shieldName} (заклинание)`,
    img,
    system: {
      slug: `lodge-${slug}`,
      level: { value: r },
      description: { value: descHtml },
      acBonus: 2,
      hardness,
      hp: { value: hp, max: hp },
      speedPenalty: 0,
      bulk: { value: 0 },
      price: { value: {} },
      quantity: 1,
      traits: { value: isBone ? [] : ['free-hand'], rarity: 'common' },
      equipped: { carryType: 'held', handsHeld: 1 },
      identification: { status: 'identified' },
    },
    flags: {
      lodge: {
        conjuredByEffectId: effId,
        conjuredShield: isBone ? 'bone-shield' : 'shielded-arm',
      },
    },
  };
  const createdShields = await actor.createEmbeddedDocuments('Item', [shieldSource]);
  const shieldId = String(createdShields?.[0]?.id ?? '');
  if (eff && shieldId) {
    await eff.update({ 'flags.lodge.shieldItemId': shieldId });
  }
  // Для «Костяного щита» по правилам щит можно сразу поднять при сотворении.
  if (isBone && G.game?.pf2e?.actions?.raiseAShield) {
    try {
      await G.game.pf2e.actions.raiseAShield({ actors: [actor] });
    } catch {
      // ignore if already raised
    }
  }
  return true;
}

/**
 * Проверяет последствия урона для призванных доспехов и щитов (вызывается из applyDamage):
 *  - «Металлический панцирь» разбивается при получении урона (> 0) от критического попадания;
 *  - Призванный щит кинетика рассыпается при поломке (isBroken / hp <= BT);
 *  - «Костяной щит» / «Панцирная рука» исчезают при 0 ОЗ.
 */
export async function handleConjuredDamageAftermath(
  actor: Any,
  opts: { critical: boolean; damageDealt: number; shieldItem: Any | null },
): Promise<string[]> {
  if (!actor) return [];
  const notes: string[] = [];

  // 1. Призванный щит: поломка или 0 ОЗ → рассыпается.
  const shield = opts.shieldItem ? actor.items?.get?.(String(opts.shieldItem.id)) : null;
  if (shield?.flags?.lodge?.conjuredShield) {
    const kind = String(shield.flags.lodge.conjuredShield);
    const hpVal = Number(shield._source?.system?.hp?.value ?? shield.system?.hp?.value ?? 0);
    const broken = Boolean(shield.isBroken) || hpVal <= Number(shield.system?.hp?.brokenThreshold ?? 0);
    const destroyed = hpVal <= 0;
    if ((kind === 'kinetic' && broken) || ((kind === 'bone-shield' || kind === 'shielded-arm') && destroyed)) {
      const sName = String(shield.name);
      const effId = shield.flags?.lodge?.conjuredByEffectId;
      const toDel = [String(shield.id)];
      if (kind === 'shielded-arm' && effId && actor.items.has(String(effId))) toDel.push(String(effId));
      await actor.deleteEmbeddedDocuments('Item', toDel.filter((id) => actor.items.has(id)));
      notes.push(`${sName} рассыпался`);
    }
  }

  // 2. «Металлический панцирь»: разбивается при получении урона от критического попадания.
  if (opts.critical && opts.damageDealt > 0) {
    const carapace = (actor.itemTypes?.effect ?? []).find(
      (e: Any) => e.flags?.lodge?.conjuredArmor?.shatterOnCrit === true,
    );
    if (carapace) {
      const res = await removeConjuredArmor(actor, String(carapace.id));
      notes.push(
        res.restoredArmorName
          ? `Металлический панцирь разбился от критического попадания (возвращён доспех: ${res.restoredArmorName})`
          : 'Металлический панцирь разбился от критического попадания',
      );
    }
  }

  return notes;
}

// --- Синтетические эффекты для способностей без готового эффекта в компендиуме ----------------

export interface SyntheticActionEffectSpec {
  targetMode: EffectTargetMode;
  label: string;
  build: (actor: Any, item: Any, ask?: AskChoiceFn | null) => Promise<{
    effectSource?: Any;
    raiseShield?: boolean;
    label: string;
    note?: string | null;
  } | null>;
}

function makeSimpleEffect(
  actor: Any,
  item: Any,
  opts: {
    name: string;
    slug: string;
    duration: { value: number; unit: 'rounds' | 'minutes' | 'hours' | 'days' | 'encounter' | 'unlimited'; expiry?: 'turn-start' | 'turn-end' | null; sustained?: boolean };
    rules?: Any[];
    isStance?: boolean;
    kineticStance?: boolean;
    extraHtml?: string;
  },
): Any {
  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));
  const timed = opts.duration.unit !== 'unlimited' && opts.duration.unit !== 'encounter';
  return {
    type: 'effect',
    name: opts.name,
    img: typeof item?.img === 'string' && item.img ? item.img : 'systems/pf2e/icons/default-icons/effect.svg',
    system: {
      slug: opts.slug,
      level: { value: level },
      description: { value: `${opts.extraHtml ?? ''}${String(item?.system?.description?.value ?? '')}` },
      duration: {
        value: timed ? Math.max(1, Math.trunc(opts.duration.value)) : -1,
        unit: opts.duration.unit,
        expiry: timed ? (opts.duration.expiry ?? 'turn-start') : null,
        sustained: Boolean(opts.duration.sustained),
      },
      rules: opts.rules ?? [],
      tokenIcon: { show: true },
      traits: { value: opts.isStance ? ['stance', ...(opts.kineticStance ? ['impulse'] : [])] : [] },
      context: {
        origin: { actor: actor.uuid, token: null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
        target: { actor: actor.uuid, token: null },
        roll: null,
      },
    },
    flags: {
      lodge: {
        ...(opts.isStance ? { isStance: true } : {}),
        ...(opts.kineticStance ? { kineticStance: true } : {}),
      },
    },
  };
}

export const SYNTHETIC_ACTION_EFFECTS: Record<string, SyntheticActionEffectSpec> = {
  'clear-as-air': {
    targetMode: 'self',
    label: 'Прозрачный как воздух (Невидимость)',
    build: async (actor, item) => ({
      label: 'Эффект: Прозрачный как воздух (Невидимость)',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Прозрачный как воздух',
        slug: 'lodge-effect-clear-as-air',
        duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: true },
        rules: [{ key: 'GrantItem', uuid: INVISIBLE_CONDITION_UUID, onDeleteActions: { grantee: 'restrict' } }],
      }),
    }),
  },
  'swim-through-earth': {
    targetMode: 'self',
    label: 'Плыть сквозь землю (скорость рытья)',
    build: async (actor, item) => ({
      label: 'Эффект: Плыть сквозь землю',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Плыть сквозь землю',
        slug: 'lodge-effect-swim-through-earth',
        duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: true },
        rules: [{ key: 'BaseSpeed', selector: 'burrow', value: '@actor.system.movement.speeds.land.value' }],
      }),
    }),
  },
  'deflecting-wave': {
    targetMode: 'self',
    label: 'Отклоняющая волна (сопротивление)',
    build: async (actor, item) => {
      const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));
      return {
        label: `Эффект: Отклоняющая волна (сопр. ${level} дробящ./рубящ., ${level * 2} огонь/кислота)`,
        effectSource: makeSimpleEffect(actor, item, {
          name: 'Эффект: Отклоняющая волна',
          slug: 'lodge-effect-deflecting-wave',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
          rules: [
            { key: 'Resistance', type: ['bludgeoning', 'slashing'], value: level },
            { key: 'Resistance', type: ['acid', 'fire'], value: level * 2 },
          ],
        }),
      };
    },
  },
  'calcifying-sand': {
    targetMode: 'self',
    label: 'Затвердевающий песок (сопротивление физ. урону)',
    build: async (actor, item) => {
      const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));
      return {
        label: `Эффект: Затвердевающий песок (сопр. физ. ${level})`,
        effectSource: makeSimpleEffect(actor, item, {
          name: 'Эффект: Затвердевающий песок',
          slug: 'lodge-effect-calcifying-sand',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
          rules: [{ key: 'Resistance', type: 'physical', value: level }],
        }),
      };
    },
  },
  'return-to-the-sea': {
    targetMode: 'ally',
    label: 'Возвращение в море (10 мин.)',
    build: async (actor, item) => ({
      label: 'Эффект: Возвращение в море (10 мин.)',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Возвращение в море',
        slug: 'lodge-effect-return-to-the-sea',
        duration: { value: 10, unit: 'minutes', expiry: 'turn-start' },
        rules: [
          { key: 'BaseSpeed', selector: 'swim', value: '@actor.system.movement.speeds.land.value' },
          {
            key: 'FlatModifier',
            selector: ['ac', 'saving-throw'],
            type: 'status',
            value: 1,
            predicate: [{ or: ['origin:trait:amphibious', 'origin:trait:aquatic', 'origin:trait:water'] }],
            label: 'Возвращение в море',
          },
        ],
      }),
    }),
  },
  'body-of-air': {
    targetMode: 'self',
    label: 'Воздушное тело (форма пара)',
    build: async (actor, item) => {
      const lvl = Math.max(14, Math.trunc(Number(actor?.level ?? 14) || 14));
      const res = 8 + Math.max(0, lvl - 14);
      return {
        label: 'Эффект: Воздушное тело',
        effectSource: makeSimpleEffect(actor, item, {
          name: 'Эффект: Воздушное тело',
          slug: 'lodge-effect-body-of-air',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: true },
          rules: [
            { key: 'BaseSpeed', selector: 'fly', value: 10 },
            { key: 'Resistance', type: 'physical', value: res },
            { key: 'Immunity', type: 'precision' },
          ],
        }),
      };
    },
  },
  'air-cushion': {
    targetMode: 'ally',
    label: 'Воздушная подушка (1 мин.)',
    build: async (actor, item) => ({
      label: 'Эффект: Воздушная подушка (1 мин.)',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Воздушная подушка',
        slug: 'lodge-effect-air-cushion',
        duration: { value: 1, unit: 'minutes', expiry: 'turn-start' },
        rules: [],
      }),
    }),
  },
  'plate-in-treasure': {
    targetMode: 'self',
    label: 'Покрыть сокровищем (10 мин.)',
    build: async (actor, item, ask) => {
      const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));
      const metals = [
        { label: 'Холодное железо (обычный)', slug: 'cold-iron' },
        { label: 'Серебро (обычный)', slug: 'silver' },
        ...(level >= 10 ? [{ label: 'Адамантин / Рассветное серебро', slug: 'adamantine' }] : []),
      ];
      let chosen = metals[0]!;
      if (ask) {
        const idx = await ask({
          title: 'Покрыть сокровищем',
          prompt: 'Выберите драгоценный металл:',
          item: String(item?.name ?? 'Покрыть сокровищем'),
          choices: metals.map((m) => ({ label: m.label, img: typeof item?.img === 'string' ? item.img : null })),
          allowNone: true,
        });
        if (idx === null || idx === undefined) throw new Error('Активация отменена');
        chosen = metals[idx] ?? metals[0]!;
      }
      return {
        label: `Покрыть сокровищем (${chosen.label})`,
        effectSource: makeSimpleEffect(actor, item, {
          name: `Эффект: Покрыть сокровищем (${chosen.label})`,
          slug: 'lodge-effect-plate-in-treasure',
          duration: { value: 10, unit: 'minutes', expiry: 'turn-start' },
          extraHtml: `<p><strong>Металл:</strong> ${chosen.label}.</p>`,
        }),
      };
    },
  },
  'two-element-infusion': {
    targetMode: 'self',
    label: 'Двухстихийное нагнетание (1 раунд)',
    build: async (actor, item) => ({
      label: 'Эффект: Двухстихийное нагнетание',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Двухстихийное нагнетание',
        slug: 'lodge-effect-two-element-infusion',
        duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
      }),
    }),
  },
  'drowning-mist': {
    targetMode: 'self',
    label: 'Стойка: Топящий туман',
    build: async (actor, item) => ({
      label: 'Стойка: Топящий туман',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Стойка: Топящий туман',
        slug: 'stance-drowning-mist',
        duration: { value: -1, unit: 'encounter' },
        isStance: true,
        kineticStance: true,
      }),
    }),
  },
  'blood-shield': {
    targetMode: 'self',
    label: 'Щит крови (+1/+2 КБ)',
    build: async (actor, item, ask) => {
      let bonus = 1;
      if (ask) {
        const idx = await ask({
          title: 'Щит крови',
          prompt: 'Сколько ОЗ сангвимантии потрачено?',
          item: String(item?.name ?? 'Щит крови'),
          choices: [
            { label: '1–9 ОЗ (+1 к КБ обстоятельством)', img: typeof item?.img === 'string' ? item.img : null },
            { label: '10 и более ОЗ (+2 к КБ обстоятельством)', img: typeof item?.img === 'string' ? item.img : null },
          ],
          allowNone: true,
        });
        if (idx === null || idx === undefined) throw new Error('Активация отменена');
        bonus = idx === 1 ? 2 : 1;
      }
      return {
        label: `Щит крови (+${bonus} КБ)`,
        effectSource: makeSimpleEffect(actor, item, {
          name: `Эффект: Щит крови (+${bonus} КБ)`,
          slug: 'lodge-effect-blood-shield',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-start' },
          rules: [{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: bonus }],
        }),
      };
    },
  },
  'defend-summoner': {
    targetMode: 'self',
    label: 'Защита призывателя (+2 КБ)',
    build: async (actor, item) => ({
      label: 'Эффект: Защита призывателя (+2 КБ)',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Защита призывателя',
        slug: 'lodge-effect-defend-summoner',
        duration: { value: 1, unit: 'rounds', expiry: 'turn-start' },
        rules: [{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 2 }],
      }),
    }),
  },
  'devoted-guardian': {
    targetMode: 'ally',
    label: 'Преданный страж (+1/+2 КБ союзнику)',
    build: async (actor, item) => {
      const held = actor.heldShield;
      const isTower = String(held?.slug ?? held?.name ?? '').toLowerCase().includes('tower') || String(held?.name ?? '').toLowerCase().includes('башенн');
      const bonus = isTower ? 2 : 1;
      return {
        label: `Преданный страж (+${bonus} КБ)`,
        effectSource: makeSimpleEffect(actor, item, {
          name: `Эффект: Преданный страж (+${bonus} КБ)`,
          slug: 'lodge-effect-devoted-guardian',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-start' },
          rules: [{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: bonus }],
        }),
      };
    },
  },
  'emergency-targe': {
    targetMode: 'self',
    label: 'Поднять щит / Щит',
    build: async (actor, item) => {
      if (actor.heldShield && !actor.heldShield.isBroken && Number(actor.heldShield.system?.hp?.value ?? 0) > 0) {
        return { raiseShield: true, label: 'Щит поднят (Экстренный щит)' };
      }
      const shieldEff = fromUuidSync(SPELL_SHIELD_EFFECT_UUID);
      if (shieldEff) {
        const src = deepClone(shieldEff.toObject());
        delete src._id;
        return { label: 'Эффект: Щит (Экстренный щит)', effectSource: src };
      }
      return {
        label: 'Эффект: Экстренный щит (+1 КБ)',
        effectSource: makeSimpleEffect(actor, item, {
          name: 'Эффект: Экстренный щит',
          slug: 'lodge-effect-emergency-targe',
          duration: { value: 1, unit: 'rounds', expiry: 'turn-start' },
          rules: [{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 1 }],
        }),
      };
    },
  },
  'soul-flare': {
    targetMode: 'self',
    label: 'Душевная вспышка (+1 КБ/атака)',
    build: async (actor, item) => ({
      label: 'Эффект: Душевная вспышка (+1 КБ/атака)',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Душевная вспышка',
        slug: 'lodge-effect-soul-flare',
        duration: { value: 1, unit: 'rounds', expiry: 'turn-end' },
        rules: [{ key: 'FlatModifier', selector: ['ac', 'attack-roll'], type: 'status', value: 1 }],
      }),
    }),
  },
  'manifest-soulforged-armament': {
    targetMode: 'self',
    label: 'Скованное душой вооружение',
    build: async (actor, item) => ({
      label: 'Эффект: Скованное душой вооружение проявлено',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Эффект: Скованное душой вооружение',
        slug: 'lodge-effect-soulforged-armament',
        duration: { value: -1, unit: 'unlimited' },
      }),
    }),
  },
  'flair-rider-stance': {
    targetMode: 'self',
    label: 'Стойка изящного всадника',
    build: async (actor, item) => ({
      label: 'Стойка: Стойка изящного всадника',
      effectSource: makeSimpleEffect(actor, item, {
        name: 'Стойка: Стойка изящного всадника',
        slug: 'stance-flair-rider-stance',
        duration: { value: -1, unit: 'encounter' },
        isStance: true,
        rules: [{ key: 'FlatModifier', selector: 'ac', type: 'circumstance', value: 1, label: 'Малое укрытие (Стойка изящного всадника)' }],
      }),
    }),
  },
};

// --- Универсальный поиск эффектов для всех остальных действий и черт -------------------------

const SLUG_PACK_CACHE = new WeakMap<object, Map<string, string>>();

function packEffectIndex(packId: string): Map<string, string> {
  const pack = G.game?.packs?.get?.(packId);
  const index = pack?.index;
  if (!index || typeof index !== 'object') return new Map();
  const cached = SLUG_PACK_CACHE.get(index);
  if (cached) return cached;
  const map = new Map<string, string>();
  const entries = typeof index.values === 'function' ? index.values() : Array.isArray(index) ? index : [];
  for (const entry of entries as Iterable<Any>) {
    if (!entry?._id) continue;
    const rawSlug = String(entry.slug ?? entry.system?.slug ?? '').trim().toLowerCase();
    const uuid = typeof entry.uuid === 'string' && entry.uuid ? entry.uuid : `Compendium.${packId}.Item.${entry._id}`;
    if (rawSlug && !map.has(rawSlug)) map.set(rawSlug, uuid);
  }
  SLUG_PACK_CACHE.set(index, map);
  return map;
}

const IMMUNITY_EFFECT_RE = /immunit|иммун/i;
const OUTCOME_SLUG_SUFFIX_RE = /-(?:critical-success|success|failure|critical-failure)(?:-or-critical-failure)?$/i;
const OUTCOME_NAME_PAREN_RE =
  /\((?:Critical Success|Success|Failure|Critical Failure|Критический успех|Успех|Провал|Критический провал)(?:\s+(?:or|или)\s+[^)]+)?\)/i;
const OUTCOME_HEADER_RE =
  /<strong>\s*(?:Critical Success|Success|Failure|Critical Failure|Критический успех|Успех|Провал|Критический провал)(?![a-zA-Zа-яА-ЯёЁ])/i;
const NON_FLAT_CHECK_RE = /@Check\[(?!\s*(?:type\s*:\s*)?flat\b)/i;
const CHECK_PROMPT_RE =
  /@Check\[(?!\s*(?:type\s*:\s*)?flat\b)|\[\[\/act\b|attempt\s+(?:a|an)\s+[^.<]{1,80}check|совершите\s+проверк|пройдите\s+проверк/i;
const UNCONDITIONAL_AURA_SLUGS = new Set(['conductive-sphere']);
const NO_AUTO_EFFECT_SLUGS = new Set(['overdrive', 'battle-medicine', 'treat-wounds']);

function isImmunityEffect(slug: string, name: string): boolean {
  return IMMUNITY_EFFECT_RE.test(slug) || IMMUNITY_EFFECT_RE.test(name);
}

function isOutcomeQualifiedEffect(slug: string, name: string): boolean {
  return OUTCOME_SLUG_SUFFIX_RE.test(slug) || OUTCOME_NAME_PAREN_RE.test(name);
}

/** Ищет готовый эффект по slug действия в безопасных наборах игрока (без bestiary-effects). */
export function findCompendiumEffectBySlug(slug: string, isCompanion = false): { uuid: string; name: string } | null {
  const clean = slug.trim().toLowerCase();
  if (!clean) return null;
  const candidates = [`effect-${clean}`, `stance-${clean}`];
  const packs = isCompanion
    ? ['pf2e-animal-companions.AC-effects', 'pf2e.feat-effects', 'pf2e.other-effects']
    : ['pf2e.feat-effects', 'pf2e.other-effects'];
  for (const packId of packs) {
    const map = packEffectIndex(packId);
    for (const c of candidates) {
      const uuid = map.get(c);
      if (!uuid) continue;
      const doc = fromUuidSync(uuid);
      if (doc && doc.type === 'effect') {
        const docSlug = String(doc.slug ?? doc.system?.slug ?? '').toLowerCase();
        const docName = String(doc.name ?? '');
        if (isImmunityEffect(docSlug, docName) || isOutcomeQualifiedEffect(docSlug, docName)) continue;
        return { uuid: doc.uuid ?? uuid, name: docName };
      }
    }
  }
  return null;
}

/** Извлекает все уникальные готовые эффекты из @UUID[...effects...] в описании действия/черты. */
export function extractDescriptionEffectLinks(item: Any): { uuid: string; name: string }[] {
  const html = String(item?.system?.description?.value ?? '');
  if (!html || !html.includes('@UUID[')) return [];
  const itemSlug = String(item?.slug ?? item?.system?.slug ?? '').toLowerCase();
  const hasOutcomeBlock = OUTCOME_HEADER_RE.test(html);
  const seen = new Set<string>();
  const found: { uuid: string; name: string }[] = [];
  for (const match of html.matchAll(new RegExp(EFFECT_LINK.source, 'g'))) {
    const uuid = match[1]!;
    if (seen.has(uuid)) continue;
    seen.add(uuid);
    const before = html.slice(0, match.index ?? 0);
    if (OUTCOME_HEADER_RE.test(before)) continue;
    if (
      !UNCONDITIONAL_AURA_SLUGS.has(itemSlug) &&
      (NON_FLAT_CHECK_RE.test(before) || (hasOutcomeBlock && CHECK_PROMPT_RE.test(before)))
    ) {
      continue;
    }
    const doc = fromUuidSync(uuid);
    if (doc && doc.documentName === 'Item' && doc.type === 'effect') {
      const docSlug = String(doc.slug ?? doc.system?.slug ?? '').toLowerCase();
      const docName = String(doc.name ?? '');
      if (isImmunityEffect(docSlug, docName) || isOutcomeQualifiedEffect(docSlug, docName)) continue;
      found.push({ uuid: doc.uuid ?? uuid, name: docName });
    }
  }
  return found;
}

/** Известные действия, чей эффект всегда вешается на врага/цель, а не на себя. */
const HOSTILE_ACTION_SLUGS = new Set([
  'debilitating-strike',
  'glimpse-vulnerability',
  'marked-for-rebuke',
  'taunt',
  'such-a-disgrace',
  'youre-an-embarrassment',
  'deep-freeze',
  'fluttering-distraction',
  'command-attention',
  'iron-command',
  'destructive-vengeance',
  'harrow-the-fiend',
  'only-you-and-i',
  'pointed-question',
  'a-challenge-for-heroes',
  'assisting-shot',
  'disarm',
]);

/** Известные действия, чей эффект вешается на союзника (или на себя, если цель не выбрана). */
const ALLY_ACTION_SLUGS = new Set([
  'oceans-balm',
  'spike-skin',
  'fresh-produce',
  'born-to-the-trees',
  'return-to-the-sea',
  'air-cushion',
  'anoint-ally',
  'bless-ally',
  'designate-ally',
  'guardians-deflection-fighter',
  'guardians-deflection-swashbuckler',
  'guiding-words',
  'overdrive-ally',
  'pride-in-arms',
  'push-back-the-dead',
  'devoted-guardian',
  'aid',
  'clue-in',
  'amulets-abeyance',
  'offer-story',
  'fear-no-pain',
  'steel-yourself',
  'coven-spell',
  'raise-the-walls',
  'watch-your-back-golden-legionnaire',
]);

/** Определяет режим выбора цели для наложения эффекта действия/черты. */
export function inferActionTargetMode(item: Any, effectDoc?: Any | null): EffectTargetMode {
  const slug = String(item?.slug ?? item?.system?.slug ?? '').toLowerCase();
  if (HOSTILE_ACTION_SLUGS.has(slug)) return 'enemy';
  if (ALLY_ACTION_SLUGS.has(slug)) return 'ally';
  if (isConjuredArmorSlug(slug)) return 'self';
  if (slug in SYNTHETIC_ACTION_EFFECTS) return SYNTHETIC_ACTION_EFFECTS[slug]!.targetMode;

  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  if (traits.includes('stance') || (effectDoc && isStanceEffect(effectDoc))) return 'self';
  if (item?.system?.selfEffect?.uuid) return 'self';

  const desc = String(item?.system?.description?.value ?? '');
  const plain = desc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  // Враждебные эффекты: явные слова про врага/противника/цель атаки со штрафами.
  if (
    /\b(?:target\s+(?:an?\s+)?(?:enemy|foe)|an?\s+enemy\s+within|the\s+target\s+takes\s+a\s+[–-]|\bцел\S*\s+(?:враг|противник)|враг\s+получает\s+штраф|выберите\s+(?:одного\s+)?врага)\b/i.test(
      plain,
    )
  ) {
    return 'enemy';
  }

  // Командные эффекты: согласное существо / союзник.
  if (
    /\b(?:target\s+(?:a|an|one|up to \w+)?\s*willing\s+creature|touch\s+a\s+willing|an?\s+ally\s+within|one\s+ally|choose\s+(?:an?\s+)?(?:ally|willing\s+creature)|коснитесь\s+согласн|выберите\s+(?:союзник|согласн)|союзник\S*\s+получает|согласн\S*\s+существ\S*\s+получает)\b/i.test(
      plain,
    )
  ) {
    return 'ally';
  }

  return 'self';
}

export interface ActionEffectResolution {
  kind: 'conjured-armor' | 'synthetic' | 'compendium' | 'stance-fallback';
  label: string;
  targetMode: EffectTargetMode;
  conjuredArmorSlug?: ConjuredArmorSlug;
  syntheticSlug?: string;
  compendiumEffects?: { uuid: string; name: string }[];
}

/**
 * Определяет, какой эффект может наложить данная черта/действие при использовании
 * (используется и при нажатии кнопки во вкладке «Действия», и для показа подсказки / кнопки ◎ на карточке).
 */
export function resolveActionEffect(actor: Any, item: Any): ActionEffectResolution | null {
  if (!item || !['action', 'feat'].includes(String(item.type))) return null;
  const slug = String(item.slug ?? item.system?.slug ?? '').toLowerCase();
  if (NO_AUTO_EFFECT_SLUGS.has(slug)) return null;
  const html = String(item.system?.description?.value ?? '');
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const gatedByCheckAndOutcome = CHECK_PROMPT_RE.test(html) && OUTCOME_HEADER_RE.test(html);
  const isPassiveFeat = item.type === 'feat' && item.system?.actionType?.value === 'passive';

  // 1. Временные доспехи кинетика.
  if (isConjuredArmorSlug(slug)) {
    const spec = CONJURED_ARMORS[slug];
    return { kind: 'conjured-armor', label: spec.effectName, targetMode: 'self', conjuredArmorSlug: slug };
  }

  // 2. Специальные синтетические эффекты без готового эффекта в базе.
  if (slug in SYNTHETIC_ACTION_EFFECTS) {
    const spec = SYNTHETIC_ACTION_EFFECTS[slug]!;
    return { kind: 'synthetic', label: spec.label, targetMode: spec.targetMode, syntheticSlug: slug };
  }

  // 3. Официальный system.selfEffect (включая Выслеживание добычи).
  const selfUuid = item.system?.selfEffect?.uuid ?? (slug === 'hunt-prey' ? 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ' : null);
  if (typeof selfUuid === 'string' && selfUuid) {
    const doc = fromUuidSync(selfUuid);
    const docSlug = String(doc?.slug ?? doc?.system?.slug ?? '').toLowerCase();
    const name = String(doc?.name ?? item.system?.selfEffect?.name ?? item.name);
    if (
      !isImmunityEffect(docSlug, name) &&
      !isOutcomeQualifiedEffect(docSlug, name) &&
      (traits.includes('stance') || !gatedByCheckAndOutcome)
    ) {
      return {
        kind: 'compendium',
        label: name,
        targetMode: 'self',
        compendiumEffects: [{ uuid: doc?.uuid ?? selfUuid, name }],
      };
    }
  }

  // 4. Готовые эффекты по ссылкам @UUID[...effects...] прямо в описании.
  const descLinks = extractDescriptionEffectLinks(item);
  if (descLinks.length > 0) {
    const firstDoc = fromUuidSync(descLinks[0]!.uuid);
    const targetMode = inferActionTargetMode(item, firstDoc);
    return {
      kind: 'compendium',
      label: descLinks.length === 1 ? descLinks[0]!.name : `${descLinks[0]!.name} (+${descLinks.length - 1})`,
      targetMode,
      compendiumEffects: descLinks,
    };
  }

  // 5. Готовый эффект с тем же slug в feat-effects / other-effects / AC-effects.
  if (!gatedByCheckAndOutcome && !isPassiveFeat) {
    const isCompanion = actor?.type === 'character' && Boolean(actor?.flags?.lodge?.companion);
    const bySlug = findCompendiumEffectBySlug(slug, isCompanion);
    if (bySlug) {
      const doc = fromUuidSync(bySlug.uuid);
      const targetMode = inferActionTargetMode(item, doc);
      return {
        kind: 'compendium',
        label: bySlug.name,
        targetMode,
        compendiumEffects: [bySlug],
      };
    }
  }

  // 6. Любая стойка без готового эффекта в базе → универсальный отслеживаемый эффект стойки.
  if (traits.includes('stance') && !gatedByCheckAndOutcome) {
    return {
      kind: 'stance-fallback',
      label: `Стойка: ${item.name}`,
      targetMode: 'self',
    };
  }

  return null;
}

/** Создаёт универсальный эффект стойки (когда у стойки нет готового эффекта в компендиуме). */
export function buildFallbackStanceEffect(actor: Any, item: Any): Any {
  const slug = String(item?.slug ?? item?.system?.slug ?? 'stance').toLowerCase();
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  const isKinetic = traits.includes('impulse') || traits.includes('kineticist');
  return makeSimpleEffect(actor, item, {
    name: `Стойка: ${String(item?.name ?? 'Стойка')}`,
    slug: `stance-${slug}`,
    duration: { value: -1, unit: 'encounter' },
    isStance: true,
    kineticStance: isKinetic,
  });
}
