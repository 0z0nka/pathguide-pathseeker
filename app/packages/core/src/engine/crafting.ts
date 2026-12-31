/**
 * Ремесло и книга формул по правилам PF2e Remaster :
 *  - Книга формул: изучение, покупка по таблице уровней, удаление;
 *  - «Изготовить» по правилам: проверка Ремесла, время подготовки (1 день с формулой / 2 дня без формулы
 *    + дополнительные дни для удешевления по Earn Income), честное списание монет и возврат при провале;
 *  - Алхимик (Remaster): Универсальные склянки (восстановление +2 каждые 10 мин и полностью на отдыхе),
 *    Продвинутая алхимия (дневной лимит 4 + ИНТ, настоянные предметы исчезают при отдыхе), Быстрая алхимия;
 *  - Изобретатель: Перегрузка (проверка Ремесла + официальный эффект + урон при крит. провале),
 *    Взрыв (Nd6 огня + чистая проверка нестабильности КС 15 / 17), ежедневные гаджеты (Gadget Specialist).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { detectSpellContainer } from '@lodge/data';
import { fromUuidSync } from '../foundry/runtime.ts';
import { embedSpellIntoItem } from './builder.ts';
import type { Outcome } from './rolls.ts';

type Any = any;
const G = globalThis as Any;

export const EFFECT_OVERDRIVE_UUID = 'Compendium.pf2e.feat-effects.Item.1XlJ9xLzL19GHoOL';
export const EFFECT_UNSTABLE_FAILURE_UUID = 'Compendium.pf2e.feat-effects.Item.olpkQDGDzmYZCvQH';

/** Цена формулы в медных монетах по уровню предмета (PF2e Player Core, табл. 4-1). */
export const FORMULA_PRICE_CP: readonly number[] = [
  50, // 0 ур.: 5 см
  100, // 1 ур.: 1 зм
  200, // 2 ур.: 2 зм
  300, // 3 ур.: 3 зм
  500, // 4 ур.: 5 зм
  800, // 5 ур.: 8 зм
  1300, // 6 ур.: 13 зм
  1800, // 7 ур.: 18 зм
  2500, // 8 ур.: 25 зм
  3500, // 9 ур.: 35 зм
  5000, // 10 ур.: 50 зм
  7000, // 11 ур.: 70 зм
  10000, // 12 ур.: 100 зм
  15000, // 13 ур.: 150 зм
  22500, // 14 ур.: 225 зм
  32500, // 15 ур.: 325 зм
  50000, // 16 ур.: 500 зм
  75000, // 17 ур.: 750 зм
  120000, // 18 ур.: 1200 зм
  200000, // 19 ур.: 2000 зм
  350000, // 20 ур.: 3500 зм
];

/** Скидка за один дополнительный день работы по таблице Earn Income (в медных монетах: уровень 0..21 -> [О, Э, М, Л]). */
const EARN_INCOME_CP: readonly [number, number, number, number][] = [
  [5, 5, 5, 5], // 0
  [20, 20, 20, 20], // 1
  [30, 30, 30, 30], // 2
  [50, 50, 50, 50], // 3
  [70, 80, 80, 80], // 4
  [90, 100, 100, 100], // 5
  [150, 200, 200, 200], // 6
  [200, 250, 250, 250], // 7
  [250, 300, 300, 300], // 8
  [300, 400, 400, 400], // 9
  [400, 500, 600, 600], // 10
  [500, 600, 800, 800], // 11
  [600, 800, 1000, 1000], // 12
  [700, 1000, 1500, 1500], // 13
  [800, 1500, 2000, 2000], // 14
  [1000, 2000, 2800, 2800], // 15
  [1300, 2500, 3600, 4000], // 16
  [1500, 3000, 4500, 5500], // 17
  [2000, 4500, 7000, 9000], // 18
  [3000, 6000, 10000, 13000], // 19
  [4000, 7500, 15000, 20000], // 20
  [5000, 9000, 17500, 30000], // 21 (крит. успех на 20 ур.)
];

const DC_BY_LEVEL = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const RARITY_DC: Record<string, number> = { common: 0, uncommon: 2, rare: 5, unique: 10 };

export function craftDcFor(level: number, rarity = 'common'): number {
  const idx = Math.max(0, Math.min(DC_BY_LEVEL.length - 1, Math.trunc(Number(level) || 0)));
  return DC_BY_LEVEL[idx]! + (RARITY_DC[rarity] ?? 0);
}

export function formulaPriceCp(level: number): number {
  const idx = Math.max(0, Math.min(FORMULA_PRICE_CP.length - 1, Math.trunc(Number(level) || 0)));
  return FORMULA_PRICE_CP[idx]!;
}

export function formatCopper(copper: number): string {
  const total = Math.max(0, Math.round(copper));
  const gp = Math.floor(total / 100);
  const sp = Math.floor((total % 100) / 10);
  const cp = total % 10;
  const parts: string[] = [];
  if (gp > 0) parts.push(`${gp} зм`);
  if (sp > 0) parts.push(`${sp} см`);
  if (cp > 0) parts.push(`${cp} мм`);
  return parts.join(' ') || '0 зм';
}

export function unitPriceCpOf(doc: Any): number {
  const raw = doc?.price?.value?.copperValue ?? doc?.system?.price?.value;
  let total = 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    total = raw;
  } else if (raw && typeof raw === 'object') {
    total =
      (Number(raw.pp) || 0) * 1000 +
      (Number(raw.gp) || 0) * 100 +
      (Number(raw.sp) || 0) * 10 +
      (Number(raw.cp) || 0);
  }
  const per = Math.max(1, Number(doc?.system?.price?.per ?? 1) || 1);
  return Math.max(0, Math.round(total / per));
}

export function itemSpellContainer(doc: Any): { maxRank: number; cantripOnly: boolean } | null {
  const level = Math.max(0, Math.trunc(Number(doc?.level ?? doc?.system?.level?.value ?? 0) || 0));
  return detectSpellContainer({
    slug: String(doc?.slug ?? doc?.system?.slug ?? ''),
    type: String(doc?.type ?? ''),
    subtype: String(doc?.category ?? doc?.system?.category ?? ''),
    level,
    hasSpell: Boolean(doc?.system?.spell || doc?.flags?.lodge?.embeddedSpell),
  });
}

export function maxBatchSizeOf(doc: Any): number {
  const type = String(doc?.type ?? '');
  const category = String(doc?.category ?? doc?.system?.category ?? '');
  const traits: string[] = Array.isArray(doc?.system?.traits?.value) ? doc.system.traits.value : [];
  const per = Math.max(1, Math.trunc(Number(doc?.system?.price?.per ?? 1) || 1));
  if (category === 'wand' || traits.includes('wand')) return 1;
  if (per > 1) return per;
  if (
    type === 'consumable' ||
    type === 'ammo' ||
    category === 'ammo' ||
    category === 'scroll' ||
    traits.includes('consumable') ||
    traits.includes('snare')
  ) {
    return 4;
  }
  return 1;
}

export function defaultBatchSizeOf(doc: Any): number {
  return maxBatchSizeOf(doc);
}

export interface FormulaEntryView {
  uuid: string;
  name: string;
  img: string | null;
  level: number;
  rarity: string;
  priceCp: number;
  priceText: string;
  batchSize: number;
  maxBatchSize: number;
  spellSlot: { maxRank: number; cantripOnly: boolean } | null;
  traits: string[];
  craftDc: number;
  alchemical: boolean;
  magical: boolean;
  gadget: boolean;
  canCraft: boolean;
  reason: string | null;
}

export interface InfusedItemView {
  itemId: string;
  name: string;
  quantity: number;
  uuid: string | null;
  quick: boolean;
}

export interface AlchemistCraftingView {
  vials: { value: number; max: number; rechargeMinutes: number };
  advancedAlchemy: { used: number; max: number; items: InfusedItemView[] };
  quickVialDamage: string;
  fieldSlug: string | null;
}

export interface InventorCraftingView {
  overdriveActive: boolean;
  overdriveCrit: boolean;
  overdriveBonus: number;
  overdriveDc: number;
  unstableFailed: boolean;
  explodeDamage: string;
  gadgets: { used: number; max: number; items: InfusedItemView[] } | null;
}

export interface CraftingView {
  skillMod: number;
  skillRank: number;
  skillRankLabel: string;
  hasAlchemicalCrafting: boolean;
  hasMagicalCrafting: boolean;
  hasSnareCrafting: boolean;
  hasInventorFeat: boolean;
  formulas: FormulaEntryView[];
  alchemist: AlchemistCraftingView | null;
  inventor: InventorCraftingView | null;
}

function featSlugsOf(actor: Any): Set<string> {
  const set = new Set<string>();
  for (const item of actor?.itemTypes?.feat ?? []) {
    const slug = item.slug ?? item.system?.slug;
    if (typeof slug === 'string' && slug) set.add(slug);
  }
  return set;
}

function intModOf(actor: Any): number {
  return Number(actor?.system?.abilities?.int?.mod ?? actor?.abilities?.int?.mod ?? 0) || 0;
}

function levelOf(actor: Any): number {
  return Math.max(0, Math.trunc(Number(actor?.level ?? actor?.system?.details?.level?.value ?? 1) || 1));
}

function alchemyCapacity(actor: Any, feats: Set<string>): { vialMax: number; dailyMax: number; fieldSlug: string | null } | null {
  const classSlug = String(actor?.class?.slug ?? actor?.system?.class?.slug ?? '');
  const isAlchemist = classSlug === 'alchemist';
  const hasAlchemy =
    isAlchemist ||
    feats.has('alchemy') ||
    feats.has('versatile-vials') ||
    feats.has('advanced-alchemy') ||
    feats.has('quick-alchemy') ||
    feats.has('alchemist-dedication');
  if (!hasAlchemy) return null;

  const intMod = intModOf(actor);
  const pf2eVialsMax = Number(actor?.system?.resources?.versatileVials?.max ?? 0) || 0;
  const volCount = ((actor?.itemTypes?.feat ?? []) as Any[]).filter((f) => String(f.slug ?? f.system?.slug ?? '') === 'voluminous-vials').length;
  const archVials = feats.has('alchemist-dedication') ? Math.min(6, 4 + volCount) : 0;
  const vialMax = isAlchemist
    ? Math.max(2, pf2eVialsMax || 2 + intMod)
    : Math.max(pf2eVialsMax, archVials, feats.has('versatile-vials') ? Math.max(1, 2 + Math.min(0, intMod)) : feats.has('quick-alchemy') ? 2 : 0);
  const hasAdvanced = isAlchemist || feats.has('advanced-alchemy');
  const dailyMax = hasAdvanced ? (isAlchemist ? Math.max(1, 4 + intMod) : 4) : 0;
  let fieldSlug: string | null = null;
  for (const slug of ['bomber', 'chirurgeon', 'mutagenist', 'toxicologist']) {
    if (feats.has(slug)) {
      fieldSlug = slug;
      break;
    }
  }
  return { vialMax, dailyMax, fieldSlug };
}

function inventorCapacity(actor: Any, feats: Set<string>, craftRank: number): { hasInventorClass: boolean; gadgetMax: number } | null {
  const classSlug = String(actor?.class?.slug ?? actor?.system?.class?.slug ?? '');
  const hasExplodeAction = ((actor?.itemTypes?.action ?? []) as Any[]).some((a) => String(a.slug ?? a.system?.slug ?? '') === 'explode');
  const hasInventorClass =
    classSlug === 'inventor' ||
    feats.has('overdrive') ||
    feats.has('explode') ||
    feats.has('explosion') ||
    feats.has('inventor-dedication') ||
    hasExplodeAction ||
    feats.has('innovation');
  const hasGadgetFeat = feats.has('gadget-specialist');
  if (!hasInventorClass && !hasGadgetFeat) return null;
  const gadgetMax = hasGadgetFeat ? (craftRank >= 4 ? 4 : craftRank >= 3 ? 3 : 2) : 0;
  return { hasInventorClass, gadgetMax };
}

export async function buildCraftingView(actor: Any): Promise<CraftingView> {
  const feats = featSlugsOf(actor);
  const craftStat = actor?.getStatistic?.('crafting') ?? actor?.system?.skills?.crafting;
  const skillMod = Number(craftStat?.totalModifier ?? craftStat?.mod ?? craftStat?.value ?? 0) || 0;
  const skillRank = Number(craftStat?.rank ?? actor?.system?.skills?.crafting?.rank ?? 0) || 0;
  const loc = (key: string): string => String(G.game?.i18n?.localize?.(key) ?? key);
  const skillRankLabel = loc(`PF2E.ProficiencyLevel${skillRank}`);

  const hasAlchemicalCrafting = feats.has('alchemical-crafting') || Boolean(alchemyCapacity(actor, feats));
  const hasMagicalCrafting = feats.has('magical-crafting');
  const hasSnareCrafting = feats.has('snare-crafting');
  const hasInventorFeat = feats.has('inventor');
  const heroLevel = levelOf(actor);

  const rawFormulas: Any[] = Array.isArray(actor?.system?.crafting?.formulas) ? actor.system.crafting.formulas : [];
  const formulas: FormulaEntryView[] = [];
  for (const entry of rawFormulas) {
    if (!entry?.uuid) continue;
    const doc = await G.fromUuid(entry.uuid);
    if (!doc) continue;
    const itemLevel = Math.max(0, Math.trunc(Number(doc.level ?? doc.system?.level?.value ?? 0) || 0));
    const rarity = String(doc.rarity ?? doc.system?.traits?.rarity ?? 'common');
    const traits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
    const alchemical = traits.includes('alchemical');
    const magical =
      traits.includes('magical') ||
      ['arcane', 'divine', 'occult', 'primal'].some((t) => traits.includes(t)) ||
      ['wand', 'scroll', 'staff'].includes(String(doc.type ?? ''));
    const gadget = traits.includes('gadget');
    const snare = traits.includes('snare');

    let reason: string | null = null;
    if (itemLevel > heroLevel) reason = `Нужен ${itemLevel} уровень персонажа`;
    else if (skillRank < 1) reason = 'Нужно владение Ремеслом (Обучен)';
    else if (itemLevel >= 16 && skillRank < 4) reason = 'Для предметов 16+ уровня нужна Легенда Ремесла';
    else if (itemLevel >= 9 && skillRank < 3) reason = 'Для предметов 9+ уровня нужен Мастер Ремесла';
    else if (alchemical && !hasAlchemicalCrafting) reason = 'Нужна черта «Алхимическое ремесло»';
    else if (magical && !hasMagicalCrafting) reason = 'Нужна черта «Магическое ремесло»';
    else if (snare && !hasSnareCrafting) reason = 'Нужна черта «Изготовление ловушек»';

    const priceCp = unitPriceCpOf(doc);
    const maxBatch = maxBatchSizeOf(doc);
    formulas.push({
      uuid: String(entry.uuid),
      name: String(doc.name),
      img: doc.img ? String(doc.img) : null,
      level: itemLevel,
      rarity,
      priceCp,
      priceText: formatCopper(priceCp),
      batchSize: maxBatch,
      maxBatchSize: maxBatch,
      spellSlot: itemSpellContainer(doc),
      traits,
      craftDc: craftDcFor(itemLevel, rarity),
      alchemical,
      magical,
      gadget,
      canCraft: reason === null,
      reason,
    });
  }

  const lodgeFlags = actor?.flags?.lodge ?? {};
  const infusedItems: InfusedItemView[] = [];
  for (const item of actor?.inventory?.contents ?? []) {
    if (!item?.flags?.lodge?.infused) continue;
    infusedItems.push({
      itemId: String(item.id),
      name: String(item.name),
      quantity: Math.max(0, Math.trunc(Number(item.system?.quantity ?? item.quantity ?? 0) || 0)),
      uuid: item._stats?.compendiumSource ?? item.flags?.core?.sourceId ?? null,
      quick: Boolean(item.flags.lodge.quickAlchemy),
    });
  }

  let alchemist: AlchemistCraftingView | null = null;
  const alchCap = alchemyCapacity(actor, feats);
  if (alchCap) {
    const vialsUsed = Math.max(0, Math.min(alchCap.vialMax, Math.trunc(Number(lodgeFlags.vialsUsed ?? 0) || 0)));
    const alchemyUsed = Math.max(0, Math.trunc(Number(lodgeFlags.alchemyUsed ?? 0) || 0));
    const diceCount = heroLevel >= 18 ? 4 : heroLevel >= 12 ? 3 : heroLevel >= 4 ? 2 : 1;
    alchemist = {
      vials: { value: Math.max(0, alchCap.vialMax - vialsUsed), max: alchCap.vialMax, rechargeMinutes: 10 },
      advancedAlchemy: {
        used: alchemyUsed,
        max: alchCap.dailyMax,
        items: infusedItems.filter((it) => !it.quick),
      },
      quickVialDamage: `${diceCount}d6`,
      fieldSlug: alchCap.fieldSlug,
    };
  }

  let inventor: InventorCraftingView | null = null;
  const invCap = inventorCapacity(actor, feats, skillRank);
  if (invCap) {
    const effects: Any[] = actor?.itemTypes?.effect ?? [];
    const overdriveEff = effects.find((e) => {
      const src = e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? '';
      return src === EFFECT_OVERDRIVE_UUID || e?.slug === 'effect-overdrive';
    });
    const overdriveSel = overdriveEff?.flags?.pf2e?.rulesSelections?.baseDamage ?? overdriveEff?.system?.rules?.[0]?.selection ?? null;
    const overdriveActive = Boolean(overdriveEff && (overdriveSel === 'success' || overdriveSel === 'critical-success'));
    const overdriveCrit = overdriveSel === 'critical-success';
    const intMod = intModOf(actor);
    const tierBonus = heroLevel >= 15 ? 3 : heroLevel >= 7 ? 2 : heroLevel >= 3 ? 1 : 0;
    const baseBonus = overdriveCrit ? intMod : Math.floor(intMod / 2);
    const overdriveBonus = overdriveActive ? Math.max(1, baseBonus + tierBonus) : 0;

    const unstableFailed = isInventorUnstableFailed(actor);
    const explodeDice = Math.max(2, heroLevel);
    const gadgetsUsed = Math.max(0, Math.trunc(Number(lodgeFlags.gadgetsUsed ?? 0) || 0));

    inventor = {
      overdriveActive,
      overdriveCrit,
      overdriveBonus,
      overdriveDc: craftDcFor(heroLevel, 'common'),
      unstableFailed,
      explodeDamage: `${explodeDice}d6`,
      gadgets:
        invCap.gadgetMax > 0
          ? {
              used: gadgetsUsed,
              max: invCap.gadgetMax,
              items: infusedItems.filter((it) => it.uuid && actor.items.get(it.itemId)?.flags?.lodge?.infusedKind === 'gadget'),
            }
          : null,
    };
  }

  return {
    skillMod,
    skillRank,
    skillRankLabel,
    hasAlchemicalCrafting,
    hasMagicalCrafting,
    hasSnareCrafting,
    hasInventorFeat,
    formulas,
    alchemist,
    inventor,
  };
}

export async function addActorFormula(actor: Any, uuid: string, buy = false): Promise<{ name: string; costText: string | null }> {
  const doc = await G.fromUuid(uuid);
  if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке нет такого предмета');
  const existing: Any[] = Array.isArray(actor?.system?.crafting?.formulas) ? [...actor.system.crafting.formulas] : [];
  if (existing.some((entry) => entry?.uuid === uuid)) throw new Error(`Формула «${doc.name}» уже есть в книге`);

  let costText: string | null = null;
  if (buy) {
    const level = Math.max(0, Math.trunc(Number(doc.level ?? doc.system?.level?.value ?? 0) || 0));
    const costCp = formulaPriceCp(level);
    const haveCp = Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
    if (haveCp < costCp) throw new Error(`Не хватает монет: нужно ${formatCopper(costCp)}, у персонажа ${formatCopper(haveCp)}`);
    if (costCp > 0) await actor.inventory.removeCoins({ cp: costCp });
    costText = formatCopper(costCp);
  }
  existing.push({ uuid });
  await actor.update({ 'system.crafting.formulas': existing });
  return { name: String(doc.name), costText };
}

export async function removeActorFormula(actor: Any, uuid: string): Promise<void> {
  const existing: Any[] = Array.isArray(actor?.system?.crafting?.formulas) ? actor.system.crafting.formulas : [];
  const next = existing.filter((entry) => entry?.uuid !== uuid);
  if (next.length !== existing.length) await actor.update({ 'system.crafting.formulas': next });
}

export interface CraftPendingInfo {
  uuid: string;
  name: string;
  quantity: number;
  hasFormula: boolean;
  setupDays: number;
  outcome: 'success' | 'criticalSuccess';
  batchPriceCp: number;
  halfPriceCp: number;
  remainderCp: number;
  perDayCp: number;
  maxExtraDays: number;
  spendCoins: boolean;
  spellUuid?: string | null;
  spellName?: string | null;
}

export function actorHasFormula(actor: Any, uuid: string): boolean {
  const formulas: Any[] = Array.isArray(actor?.system?.crafting?.formulas) ? actor.system.crafting.formulas : [];
  return formulas.some((entry) => entry?.uuid === uuid);
}

/** Проверяет требования PF2e Remaster к изготовлению предмета и возвращает параметры подготовки. */
export function checkCraftRequirements(
  actor: Any,
  doc: Any,
  options: { hasFormula?: boolean; quantity?: number; spendCoins?: boolean; spellUuid?: string } = {},
): {
  qty: number;
  batchPriceCp: number;
  halfPriceCp: number;
  setupDays: number;
  hasFormula: boolean;
  itemLevel: number;
  rarity: string;
  craftDc: number;
  spellName: string | null;
} {
  if (doc.type === 'kit') {
    throw new Error('Наборы снаряжения нельзя изготовить ремеслом — их части изготавливаются отдельно');
  }
  const feats = featSlugsOf(actor);
  const craftStat = actor?.getStatistic?.('crafting') ?? actor?.system?.skills?.crafting;
  const skillRank = Number(craftStat?.rank ?? actor?.system?.skills?.crafting?.rank ?? 0) || 0;
  const hasAlchemicalCrafting = feats.has('alchemical-crafting') || Boolean(alchemyCapacity(actor, feats));
  const hasMagicalCrafting = feats.has('magical-crafting');
  const hasSnareCrafting = feats.has('snare-crafting');
  const heroLevel = levelOf(actor);

  const itemLevel = Math.max(0, Math.trunc(Number(doc.level ?? doc.system?.level?.value ?? 0) || 0));
  const rarity = String(doc.rarity ?? doc.system?.traits?.rarity ?? 'common');
  const traits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
  const alchemical = traits.includes('alchemical');
  const magical =
    traits.includes('magical') ||
    ['arcane', 'divine', 'occult', 'primal'].some((t) => traits.includes(t)) ||
    ['wand', 'scroll', 'staff'].includes(String(doc.type ?? ''));
  const snare = traits.includes('snare');

  const uuid = String(doc.uuid ?? doc._stats?.compendiumSource ?? '');
  const hasFormula = options.hasFormula ?? actorHasFormula(actor, uuid);

  if (!hasFormula && rarity !== 'common') {
    throw new Error('Без формулы можно изготавливать только обычные предметы (PF2e Remaster)');
  }
  if (itemLevel > heroLevel) throw new Error(`Нужен ${itemLevel} уровень персонажа`);
  if (skillRank < 1) throw new Error('Нужно владение Ремеслом (минимум Обучен)');
  if (itemLevel >= 16 && skillRank < 4) throw new Error('Для предметов 16+ уровня нужна Легенда Ремесла');
  if (itemLevel >= 9 && skillRank < 3) throw new Error('Для предметов 9+ уровня нужен Мастер Ремесла');
  if (alchemical && !hasAlchemicalCrafting) throw new Error('Нужна черта «Алхимическое ремесло»');
  if (magical && !hasMagicalCrafting) throw new Error('Нужна черта «Магическое ремесло»');
  if (snare && !hasSnareCrafting) throw new Error('Нужна черта «Изготовление ловушек»');

  const maxBatch = maxBatchSizeOf(doc);
  const requestedQty = options.quantity !== undefined ? Math.trunc(Number(options.quantity) || 1) : maxBatch;
  if (requestedQty > maxBatch) {
    throw new Error(`Максимальный размер партии для «${doc.name}»: ${maxBatch} шт. (PF2e Remaster)`);
  }
  const qty = Math.max(1, Math.min(maxBatch, requestedQty));

  const spellSlot = itemSpellContainer(doc);
  let spellName: string | null = null;
  if (spellSlot) {
    if (!options.spellUuid) {
      throw new Error('Для этого предмета нужно выбрать заклинание из библиотеки');
    }
    const spellDoc = fromUuidSync(options.spellUuid);
    if (!spellDoc || spellDoc.documentName !== 'Item' || spellDoc.type !== 'spell') {
      throw new Error('Выбранное заклинание не найдено в библиотеке');
    }
    const cantrip = Boolean(spellDoc.isCantrip || (spellDoc.system?.traits?.value ?? []).includes('cantrip'));
    const baseRank = Math.max(0, Math.trunc(Number(spellDoc.baseRank ?? spellDoc.system?.level?.value ?? 1) || 1));
    if (spellSlot.cantripOnly && !cantrip) {
      throw new Error('В колоду чар можно положить только чары (0 ранг)');
    }
    if (!spellSlot.cantripOnly && !cantrip && baseRank > spellSlot.maxRank) {
      throw new Error(`«${spellDoc.name}» — заклинание ${baseRank} ранга (максимум ${spellSlot.maxRank})`);
    }
    spellName = String(spellDoc.name);
  }

  const unitPrice = unitPriceCpOf(doc);
  const batchPriceCp = unitPrice * qty;
  const halfPriceCp = Math.round(batchPriceCp * 0.5);
  const setupDays = hasFormula ? 1 : 2;

  if (options.spendCoins !== false && halfPriceCp > 0) {
    const have = Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
    if (have < halfPriceCp) {
      throw new Error(`Не хватает сырья (50% стоимости): требуется ${formatCopper(halfPriceCp)}, в кошельке ${formatCopper(have)}`);
    }
  }

  return {
    qty,
    batchPriceCp,
    halfPriceCp,
    setupDays,
    hasFormula,
    itemLevel,
    rarity,
    craftDc: craftDcFor(itemLevel, rarity),
    spellName,
  };
}

/** Расчёт остатка стоимости и дневной скидки по таблице Earn Income (PF2e Remaster). */
export function craftEarnings(
  actor: Any,
  outcome: Outcome,
  batchPriceCp: number,
): { halfPriceCp: number; remainderCp: number; perDayCp: number; maxExtraDays: number } {
  const level = levelOf(actor);
  const craftStat = actor?.getStatistic?.('crafting') ?? actor?.system?.skills?.crafting;
  const craftRank = Math.max(1, Math.min(4, Number(craftStat?.rank ?? actor?.system?.skills?.crafting?.rank ?? 1) || 1));
  const earnLevel = Math.min(21, level + (outcome === 'criticalSuccess' ? 1 : 0));
  const perDayCp = EARN_INCOME_CP[Math.max(0, earnLevel)]![craftRank - 1]!;
  const halfPriceCp = Math.round(batchPriceCp * 0.5);
  const remainderCp = Math.max(0, batchPriceCp - halfPriceCp);
  const maxExtraDays = perDayCp > 0 && remainderCp > 0 ? Math.ceil(remainderCp / perDayCp) : 0;
  return { halfPriceCp, remainderCp, perDayCp, maxExtraDays };
}

export async function craftItemApply(
  actor: Any,
  doc: Any,
  options: { quantity?: number; extraDays?: number; spendCoins?: boolean; outcome: Outcome; hasFormula?: boolean; spellUuid?: string },
): Promise<{ created: boolean; quantity: number; costCp: number; setupDays: number; extraDays: number; totalDays: number; note: string }> {
  const unitPrice = unitPriceCpOf(doc);
  const maxBatch = maxBatchSizeOf(doc);
  const qty = Math.max(1, Math.min(maxBatch, Math.trunc(Number(options.quantity ?? maxBatch) || 1)));
  const batchPrice = unitPrice * qty;
  const spendCoins = options.spendCoins !== false;
  const uuid = String(doc.uuid ?? doc._stats?.compendiumSource ?? '');
  const hasFormula = options.hasFormula ?? actorHasFormula(actor, uuid);
  const setupDays = hasFormula ? 1 : 2;
  const extraDays = Math.max(0, Math.min(60, Math.trunc(Number(options.extraDays ?? 0) || 0)));

  if (options.outcome === 'failure') {
    const totalDays = setupDays;
    return {
      created: false,
      quantity: 0,
      costCp: 0,
      setupDays,
      extraDays: 0,
      totalDays,
      note: `${doc.name}: провал проверки Ремесла — предмет не создан, сырьё сохранено. Потрачено дней: ${totalDays}.`,
    };
  }
  if (options.outcome === 'criticalFailure') {
    const lost = Math.round(batchPrice * 0.05);
    if (spendCoins && lost > 0) {
      const have = Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
      const toSpend = Math.min(have, lost);
      if (toSpend > 0) await actor.inventory.removeCoins({ cp: toSpend });
    }
    const totalDays = setupDays;
    return {
      created: false,
      quantity: 0,
      costCp: spendCoins ? lost : 0,
      setupDays,
      extraDays: 0,
      totalDays,
      note: `${doc.name}: критический провал — предмет не создан${spendCoins && lost > 0 ? `, потеряно ${formatCopper(lost)} сырья` : ''}. Потрачено дней: ${totalDays}.`,
    };
  }

  // Успех или крит. успех: минимум 50% стоимости + остаток за вычетом дополнительных дней по Earn Income.
  const { halfPriceCp, perDayCp } = craftEarnings(actor, options.outcome, batchPrice);
  const costCp = Math.max(halfPriceCp, batchPrice - perDayCp * extraDays);

  if (spendCoins && costCp > 0) {
    const have = Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
    if (have < costCp) {
      throw new Error(`Не хватает монет: требуется ${formatCopper(costCp)}, в кошельке ${formatCopper(have)}`);
    }
    await actor.inventory.removeCoins({ cp: costCp });
  }

  let source: Any;
  if (itemSpellContainer(doc) && options.spellUuid) {
    const spellDoc = fromUuidSync(options.spellUuid);
    if (!spellDoc || spellDoc.documentName !== 'Item' || spellDoc.type !== 'spell') {
      throw new Error('Выбранное заклинание не найдено в библиотеке');
    }
    source = embedSpellIntoItem(doc, spellDoc, options.spellUuid);
  } else {
    source = doc.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid ?? source._stats?.compendiumSource ?? null };
  }
  source.system = { ...(source.system ?? {}), quantity: qty };
  const stackable = typeof actor.inventory?.findStackableItem === 'function' ? actor.inventory.findStackableItem(source) : null;
  const sameEmbeddedSpell =
    stackable &&
    (stackable.flags?.lodge?.embeddedSpell?.uuid ?? stackable.system?.spell?._stats?.compendiumSource ?? null) ===
      (source.flags?.lodge?.embeddedSpell?.uuid ?? source.system?.spell?._stats?.compendiumSource ?? null) &&
    (stackable.flags?.lodge?.embeddedSpell?.rank ?? stackable.system?.spell?.system?.location?.heightenedLevel ?? null) ===
      (source.flags?.lodge?.embeddedSpell?.rank ?? source.system?.spell?.system?.location?.heightenedLevel ?? null);
  if (stackable && sameEmbeddedSpell) {
    await stackable.update({ 'system.quantity': Number(stackable.system?.quantity ?? stackable.quantity ?? 1) + qty });
  } else {
    await actor.createEmbeddedDocuments('Item', [source]);
  }

  const craftedName = String(source.name ?? doc.name);
  const totalDays = setupDays + extraDays;
  const daysDetail = extraDays > 0 ? ` (подготовка ${setupDays} + доп. ${extraDays})` : '';
  return {
    created: true,
    quantity: qty,
    costCp: spendCoins ? costCp : 0,
    setupDays,
    extraDays,
    totalDays,
    note: `${craftedName}${qty > 1 ? ` ×${qty}` : ''}: изготовлено (${options.outcome === 'criticalSuccess' ? 'крит. успех' : 'успех'})${spendCoins && costCp > 0 ? `, потрачено ${formatCopper(costCp)}` : ''}. Потрачено дней: ${totalDays}${daysDetail}.`,
  };
}

export async function alchemistPrepItem(actor: Any, uuid: string, kind: 'advanced' | 'quick', quantity = 1): Promise<{ name: string; quantity: number }> {
  const doc = await G.fromUuid(uuid);
  if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке нет такого предмета');
  const feats = featSlugsOf(actor);
  const cap = alchemyCapacity(actor, feats);
  if (!cap) throw new Error('У персонажа нет алхимических способностей');
  const itemLevel = Math.max(0, Math.trunc(Number(doc.level ?? doc.system?.level?.value ?? 0) || 0));
  const heroLevel = levelOf(actor);
  if (itemLevel > heroLevel) throw new Error(`Предмет ${itemLevel} уровня выше уровня персонажа (${heroLevel})`);

  const qty = Math.max(1, Math.min(4, Math.trunc(Number(quantity) || 1)));
  if (kind === 'advanced') {
    const used = Math.max(0, Math.trunc(Number(actor.flags?.lodge?.alchemyUsed ?? 0) || 0));
    if (cap.dailyMax <= 0) throw new Error('У персонажа нет Продвинутой алхимии');
    if (used + qty > cap.dailyMax) throw new Error(`Недостаточно дневных порций Продвинутой алхимии: осталось ${cap.dailyMax - used}`);
    await actor.update({ 'flags.lodge.alchemyUsed': used + qty });
  } else {
    const vialsUsed = Math.max(0, Math.trunc(Number(actor.flags?.lodge?.vialsUsed ?? 0) || 0));
    if (vialsUsed + 1 > cap.vialMax) throw new Error('Универсальные склянки закончились (отдохните 10 минут)');
    await actor.update({ 'flags.lodge.vialsUsed': vialsUsed + 1 });
  }

  const source = doc.toObject();
  delete source._id;
  source.name = `${doc.name} (Настоянный)`;
  source.system = { ...(source.system ?? {}), quantity: qty };
  source.flags = {
    ...(source.flags ?? {}),
    lodge: {
      ...((source.flags?.lodge as Record<string, unknown>) ?? {}),
      infused: true,
      infusedKind: kind,
      quickAlchemy: kind === 'quick',
    },
  };
  await actor.createEmbeddedDocuments('Item', [source]);
  return { name: String(source.name), quantity: qty };
}

export async function alchemistVialsUpdate(actor: Any, action: 'spend' | 'restore' | 'refill10m' | 'full'): Promise<{ value: number; max: number }> {
  const cap = alchemyCapacity(actor, featSlugsOf(actor));
  if (!cap || cap.vialMax <= 0) throw new Error('У персонажа нет Универсальных склянок');
  const curUsed = Math.max(0, Math.min(cap.vialMax, Math.trunc(Number(actor.flags?.lodge?.vialsUsed ?? 0) || 0)));
  let nextUsed = curUsed;
  if (action === 'spend') nextUsed = Math.min(cap.vialMax, curUsed + 1);
  else if (action === 'restore') nextUsed = Math.max(0, curUsed - 1);
  else if (action === 'refill10m') nextUsed = Math.max(0, curUsed - 2);
  else if (action === 'full') nextUsed = 0;
  await actor.update({ 'flags.lodge.vialsUsed': nextUsed });
  return { value: cap.vialMax - nextUsed, max: cap.vialMax };
}

export async function inventorApplyOverdrive(actor: Any, outcome: Outcome): Promise<string> {
  // Снимаем прежний эффект Перегрузки.
  const stale = (actor.itemTypes?.effect ?? [])
    .filter((e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_OVERDRIVE_UUID || e.slug === 'effect-overdrive')
    .map((e: Any) => String(e.id));
  if (stale.length) await actor.deleteEmbeddedDocuments('Item', stale);

  if (outcome === 'criticalFailure') {
    const selfDmg = Math.max(1, levelOf(actor));
    const hp = actor.system?.attributes?.hp;
    const before = Number(hp?.value ?? 0) || 0;
    const after = Math.max(0, before - selfDmg);
    if (hp) await actor.update({ 'system.attributes.hp.value': after });
    return `Перегрузка: критический провал! Изобретатель получает ${selfDmg} урона огнём (ОЗ ${before} → ${after}).`;
  }
  if (outcome === 'failure') {
    return 'Перегрузка: провал проверки Ремесла — инновация не перегружена.';
  }

  const doc = fromUuidSync(EFFECT_OVERDRIVE_UUID);
  if (!doc) throw new Error('В базе нет эффекта Перегрузки');
  const choiceValue = outcome === 'criticalSuccess' ? 'critical-success' : 'success';
  const source = doc.toObject();
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: EFFECT_OVERDRIVE_UUID };
  source.system = {
    ...(source.system ?? {}),
    context: {
      origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
      target: null,
      roll: null,
    },
  };
  if (Array.isArray(source.system?.rules) && source.system.rules[0]) {
    source.system.rules[0] = { ...source.system.rules[0], selection: choiceValue };
  }
  source.flags = {
    ...(source.flags ?? {}),
    pf2e: {
      ...((source.flags?.pf2e as Record<string, unknown>) ?? {}),
      rulesSelections: { baseDamage: choiceValue },
    },
  };
  await actor.createEmbeddedDocuments('Item', [source]);
  return outcome === 'criticalSuccess' ? 'Перегрузка: критический успех!' : 'Перегрузка: успех!';
}

export async function inventorEndOverdrive(actor: Any): Promise<void> {
  const ids = (actor.itemTypes?.effect ?? [])
    .filter((e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_OVERDRIVE_UUID || e.slug === 'effect-overdrive')
    .map((e: Any) => String(e.id));
  if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
}

export async function inventorClearUnstable(actor: Any): Promise<void> {
  const ids = (actor.itemTypes?.effect ?? [])
    .filter((e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_UNSTABLE_FAILURE_UUID || e.slug === 'effect-unstable-check-failure')
    .map((e: Any) => String(e.id));
  if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
}

export function isInventorUnstableFailed(actor: Any): boolean {
  return (actor?.itemTypes?.effect ?? []).some((e: Any) => {
    const src = e?._stats?.compendiumSource ?? e?.flags?.core?.sourceId ?? '';
    return src === EFFECT_UNSTABLE_FAILURE_UUID || e?.slug === 'effect-unstable-check-failure';
  });
}

export async function applyUnstableCheckOutcome(
  actor: Any,
  die: number,
  dc = 15,
): Promise<{
  die: number;
  dc: number;
  degree: 0 | 1 | 2 | 3;
  failed: boolean;
  selfDamage: number;
  summary: string;
}> {
  const clampedDie = Math.max(1, Math.min(20, Math.trunc(die)));
  const degree: 0 | 1 | 2 | 3 =
    clampedDie >= dc + 10 ? 3 : clampedDie >= dc ? 2 : clampedDie <= dc - 10 ? 0 : 1;
  const failed = degree <= 1;
  let selfDamage = 0;
  if (failed) {
    await inventorMarkUnstableFailed(actor);
    if (degree === 0) {
      const hp = actor?.system?.attributes?.hp;
      selfDamage = Math.max(1, Math.trunc(Number(actor?.level ?? 1) || 1));
      if (hp) {
        await actor.update({ 'system.attributes.hp.value': Math.max(0, (Number(hp.value) || 0) - selfDamage) });
      }
    }
  }
  const suffix =
    degree === 0
      ? `крит. провал — ${selfDamage} ур. огнём себе и нужен ремонт 10 мин`
      : failed
        ? 'провал — нужен ремонт 10 мин'
        : 'успех';
  return {
    die: clampedDie,
    dc,
    degree,
    failed,
    selfDamage,
    summary: `Нестабильность d20=${clampedDie} vs КС ${dc} (${suffix})`,
  };
}

export async function inventorMarkUnstableFailed(actor: Any): Promise<void> {
  const already = (actor.itemTypes?.effect ?? []).some(
    (e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_UNSTABLE_FAILURE_UUID || e.slug === 'effect-unstable-check-failure',
  );
  if (already) return;
  const doc = fromUuidSync(EFFECT_UNSTABLE_FAILURE_UUID);
  if (!doc) return;
  const source = doc.toObject();
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: EFFECT_UNSTABLE_FAILURE_UUID };
  await actor.createEmbeddedDocuments('Item', [source]);
}

export async function inventorPrepGadget(actor: Any, uuid: string): Promise<{ name: string }> {
  const doc = await G.fromUuid(uuid);
  if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке нет такого гаджета');
  const craftStat = actor?.getStatistic?.('crafting') ?? actor?.system?.skills?.crafting;
  const craftRank = Number(craftStat?.rank ?? 0) || 0;
  const cap = inventorCapacity(actor, featSlugsOf(actor), craftRank);
  if (!cap || cap.gadgetMax <= 0) throw new Error('Нужна черта «Специалист по гаджетам»');
  const used = Math.max(0, Math.trunc(Number(actor.flags?.lodge?.gadgetsUsed ?? 0) || 0));
  if (used + 1 > cap.gadgetMax) throw new Error(`Лимит дневных гаджетов исчерпан (${used}/${cap.gadgetMax})`);
  const itemLevel = Math.max(0, Math.trunc(Number(doc.level ?? doc.system?.level?.value ?? 0) || 0));
  if (itemLevel > levelOf(actor)) throw new Error(`Гаджет ${itemLevel} уровня выше уровня персонажа`);

  await actor.update({ 'flags.lodge.gadgetsUsed': used + 1 });
  const source = doc.toObject();
  delete source._id;
  source.name = `${doc.name} (Дневной гаджет)`;
  source.system = { ...(source.system ?? {}), quantity: 1 };
  source.flags = {
    ...(source.flags ?? {}),
    lodge: {
      ...((source.flags?.lodge as Record<string, unknown>) ?? {}),
      infused: true,
      infusedKind: 'gadget',
      quickAlchemy: false,
    },
  };
  await actor.createEmbeddedDocuments('Item', [source]);
  return { name: String(source.name) };
}

/** Восполнение Универсальных склянок (+2 за каждые 10 мин) и сброс Нестабильности при сдвиге времени на 10+ мин. */
export async function rechargeCraftingOnTime(actor: Any, fromSeconds: number, toSeconds: number): Promise<string[]> {
  if (actor.type !== 'character' || toSeconds <= fromSeconds) return [];
  const elapsed = toSeconds - fromSeconds;
  if (elapsed < 600) return [];

  const notes: string[] = [];
  const feats = featSlugsOf(actor);
  const cap = alchemyCapacity(actor, feats);
  const ticks = Math.floor(elapsed / 600);

  if (cap && cap.vialMax > 0) {
    const used = Math.max(0, Math.min(cap.vialMax, Math.trunc(Number(actor.flags?.lodge?.vialsUsed ?? 0) || 0)));
    if (used > 0) {
      const gained = Math.min(used, ticks * 2);
      const nextUsed = used - gained;
      await actor.update({ 'flags.lodge.vialsUsed': nextUsed });
      notes.push(`${actor.name}: восполнены склянки (+${gained}, всего ${cap.vialMax - nextUsed}/${cap.vialMax})`);
    }
  }

  const unstableIds = (actor.itemTypes?.effect ?? [])
    .filter((e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_UNSTABLE_FAILURE_UUID || e.slug === 'effect-unstable-check-failure')
    .map((e: Any) => String(e.id));
  if (unstableIds.length) {
    await actor.deleteEmbeddedDocuments('Item', unstableIds);
    notes.push(`${actor.name}: нестабильные устройства приведены в порядок (10 мин)`);
  }

  return notes;
}

/** Ночной отдых: удаляет вчерашние настоянные предметы и гаджеты, обнуляет счётчики, восполняет все склянки. */
export async function restCraftingDaily(actor: Any): Promise<void> {
  if (actor.type !== 'character') return;
  const expiredIds = (actor.inventory?.contents ?? [])
    .filter((item: Any) => Boolean(item?.flags?.lodge?.infused))
    .map((item: Any) => String(item.id));
  if (expiredIds.length) {
    await actor.deleteEmbeddedDocuments('Item', expiredIds);
  }
  const unstableIds = (actor.itemTypes?.effect ?? [])
    .filter((e: Any) => (e._stats?.compendiumSource ?? e.flags?.core?.sourceId) === EFFECT_UNSTABLE_FAILURE_UUID || e.slug === 'effect-unstable-check-failure')
    .map((e: Any) => String(e.id));
  if (unstableIds.length) {
    await actor.deleteEmbeddedDocuments('Item', unstableIds);
  }
  const updates: Record<string, unknown> = {};
  if (actor.flags?.lodge?.vialsUsed) updates['flags.lodge.vialsUsed'] = 0;
  if (actor.flags?.lodge?.alchemyUsed) updates['flags.lodge.alchemyUsed'] = 0;
  if (actor.flags?.lodge?.gadgetsUsed) updates['flags.lodge.gadgetsUsed'] = 0;
  if (Object.keys(updates).length) await actor.update(updates);
}
