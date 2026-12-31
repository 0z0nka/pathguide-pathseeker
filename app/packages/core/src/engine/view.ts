/**
 * «Вид листа»: всё, что экран показывает об актёре, одним простым объектом без ссылок на движок.
 * Его можно передать в окно программы и отправить на телефон: ноутбук считает, остальные только показывают.
 *
 * Данные берутся из актёра, подготовленного кодом PF2e. Каждый раздел собирается отдельно:
 * сбой в одном (например, в заклинаниях) не лишает лист остальных разделов.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { expandLocalizeTags, parseAfflictionFromHtml, resolveActorFormulas, type FormulaContext, type ParsedAffliction } from '@lodge/data';
import { parseAbilityRechargeFormula, readAbilityRecharges, type AbilityRechargeView } from './npc-creature-auto.ts';
import { actionHasInlineRolls, resolveActionEffect } from './conjured-effects.ts';
import { creatureRecallKnowledge, fascinatingPerformanceConfig, type FascinatingPerformanceConfig, type RecallKnowledgeView } from './actions.ts';
import { actorActivations, actorActivationsAsync, lightToggleOptionsOf, type ItemActivationView } from './activations.ts';
import { gearRow, strikeBadges, type GearRow } from './gear.ts';
import { isAlchemicalBomb, weaponAmmoControl, type AmmoReloadMode, type WeaponAmmoControlView } from './ammo.ts';
import { secretStealthSummaries } from './stealth.ts';
import { afflictionViews, sustainedSpellViews, type AfflictionView, type SustainedSpellView } from './afflictions.ts';
import { COMPANION_KIND_LABELS, companionLinkOf, listMasterCompanions, type CompanionKind, type CompanionView } from './companions.ts';
import { detectSpellCounteract } from './counteract.ts';
import { buildCraftingView, type CraftingView } from './crafting.ts';
import { hasVersatileFont, isFontEntry, itemCastingView, itemCastingViewAsync, type ItemCastingView } from './spellcasting.ts';
import { affixedTargetId, compatibleAffixHosts, isSpellheart } from './spellhearts.ts';
import { buildAnimistView, buildThaumaturgeView, type AnimistView, type ThaumaturgeView } from './special-classes.ts';
import { buildBardView, buildMagusView, type BardView, type MagusView } from './bard-magus.ts';
import { translateToggleLabel } from './toggle-labels.ts';
import { classifyOneShotToggle, type OneShotToggleKind } from './one-shot-toggles.ts';
import { detectExpandingAuraSpell, spellAreaKind, type AreaKind, type AreaSide } from './spell-areas.ts';
import { resolveSpellMechanics, spellHasHalfOnFailureUnified } from './spell-catalog.ts';
import type { SpellCastChannel, SpellTabletopHint, SpellAuditStatus } from './spell-mechanics.ts';
import { spellSummonInfo, type SpellSummonView } from './summons.ts';

type Any = any;

export interface TraitView {
  slug: string;
  label: string;
  description: string | null;
}

export interface ModifierView {
  slug: string;
  label: string;
  value: number;
  /** Вид бонуса или штрафа: состояния, обстоятельства, предмета, без типа, владение, атрибут. */
  type: string;
  enabled: boolean;
  /** Предмет, черта или эффект в листе этого актёра, от которого пришла строка: по нему открывается карточка. */
  itemId: string | null;
}

export interface StatView {
  slug: string;
  label: string;
  /** Модификатор проверки. */
  value: number;
  /** Сложность (КС) этой характеристики, если она есть. */
  dc: number | null;
  /** Владение: 0 — нет, 1 — обучен, 2 — эксперт, 3 — мастер, 4 — легенда. */
  rank: number | null;
  rankLabel: string | null;
  trained?: boolean;
  breakdown: string;
  modifiers: ModifierView[];
  /** Короткое название атрибута: «Мдр». */
  attribute?: string | null;
  lore?: boolean;
  note?: string | null;
}

export interface StrikeView {
  gearLabels?: string[];
  fallen?: boolean;
  slug: string;
  itemId: string | null;
  label: string;
  img: string | null;
  /** Оружие в руках и им можно бить. */
  ready: boolean;
  melee: boolean;
  traits: TraitView[];
  /** Подписи трёх ударов с учётом штрафа за множественную атаку: «+16», «+11 (ШМА −5)», «+6 (ШМА −10)». */
  variants: string[];
  damage: string | null;
  critical: string | null;
  /** Сырая формула PF2e с сохранёнными тегами типов/компонентов ([precision], [splash], [bleed,persistent]). */
  damageFormula?: string | null;
  criticalFormula?: string | null;
  range?: number | null;
  breakdown: string;
  /** Дополнительные эффекты атаки существа: «Хватание», «Яд». */
  effects: string[];
  /** Мастерство персонажа в этом оружии: 0–4 и «Эксперт»; у существ — null. */
  rank?: number | null;
  rankLabel?: string | null;
  /** Алхимическая бомба (списывается при броске, Блок 3.4). */
  isBomb?: boolean;
  /** Остаток штук для бомб. */
  quantity?: number;
  /** Закончились (0 шт., когда включена опция «оставлять потраченные бомбы»). */
  outOfStock?: boolean;
  /** Контроль боеприпасов и перезарядки (присутствует только если включён в настройках). */
  ammoControl?: WeaponAmmoControlView | null;
}

export interface ActionView {
  id: string;
  name: string;
  img: string | null;
  /** Значок действий: '1', '2', '3', 'R' (реакция), 'F' (свободное); null — пассивная способность. */
  glyph: string | null;
  traits: TraitView[];
  frequency: string | null;
  /** Для существ: «interaction», «defensive», «offensive». */
  category?: string | null;
  /** Эффект, который повесит кнопка «Использовать». */
  selfEffect?: string | null;
  /** В описании есть броски урона/спасброски (смешанная способность: при нажатии и эффект, и карточка). */
  hasRolls?: boolean;
  /** Использования кончились: кнопка «Использовать» неактивна. */
  exhausted?: boolean;
  /** Описание — у существ, ловушек и фамильяров: в стат-блоке и карточке оно раскрыто сразу. */
  description?: string | null;
  /** Если способность содержит недуг (болезнь/яд/проклятие) — готовые данные для наложения. */
  affliction?: ParsedAffliction | null;
  /** Особая кнопка действия (запускает проверку или классовое умение вместо карточки). */
  specialAction?: 'battle-medicine' | 'bon-mot' | 'dirty-trick' | 'inventor-overdrive' | 'inventor-explode';
  /** Признак нестабильного действия изобретателя (чистая проверка КС 15). */
  unstable?: boolean;
  /** Счётчик перезарядки способности существа (Блок 6.3). */
  recharge?: AbilityRechargeView | null;
}

export interface ToggleView {
  domain: string;
  option: string;
  itemId: string | null;
  label: string;
  checked: boolean;
  enabled: boolean;
  suboptions: { value: string; label: string; selected: boolean }[];
  /** Пояснение рядом с переключателем (например, цели «Выслеживания добычи»). */
  detail?: string | null;
  /** Постоянно активный выбор варианта (напр. «Древнее долголетие», Фолиант Тауматурга) — без галочки выключения. */
  alwaysActive?: boolean;
  /** Одноразовый переключатель: автоматически сбрасывается после удара или сотворения заклинания. */
  oneShot?: OneShotToggleKind | null;
}

export interface ItemRowView {
  gear?: GearRow;
  id: string;
  name: string;
  img: string | null;
  type: string;
  quantity: number;
  bulk: string;
  level: number;
  price: string | null;
  /** Где предмет: надет, в руках, убран, брошен. */
  carry: 'worn' | 'held' | 'stowed' | 'dropped';
  hands: number;
  /** Предмет надевается на место на теле (доспех, носимое) и сейчас надет. */
  inSlot: boolean;
  /** Действует ли предмет сейчас (в руках или надет). */
  equipped: boolean;
  /** Признак «свободная рука» (free-hand): надевается на кисть и не мешает держать другие предметы. */
  freeHand?: boolean;
  /** null — предмет не требует инвестирования. */
  invested: boolean | null;
  identified: boolean;
  /** Настоящее название неопознанной вещи — только Ведущему (телефону не уходит). */
  realName?: string | null;
  /** Как опознать : какими навыками и с каким КС — по уровню и редкости вещи. */
  identify?: { skills: string[]; dc: number; alchemical: boolean } | null;
  /** Как предмет положено использовать: в руках (и сколько рук), носить, просто нести. */
  usage: { type: string; hands: number; where: string | null };
  /** Где предмет сейчас — одним словом из carryChoices. */
  carryValue: string;
  /** Куда предмет можно переложить по правилам. disabled — почему сейчас нельзя («руки заняты»). */
  carryChoices: { value: string; label: string; disabled: string | null; containerId?: string | null }[];
  hp: { value: number; max: number; brokenThreshold: number; hardness: number; broken: boolean; destroyed: boolean; repairDc: number } | null;
  affliction?: ParsedAffliction | null;
  /** Сердце заклинаний: к какой вещи прикреплено (Блок 3.5). */
  isSpellheart?: boolean;
  affixedToId?: string | null;
  affixedToName?: string | null;
  /** Сломанная перегрузкой палочка (Блок 3.5). */
  wandBroken?: boolean;
  wandRepairDc?: number | null;
  children: ItemRowView[];
}

export interface InventoryView {
  sections: { type: string; label: string; items: ItemRowView[] }[];
  coins: { pp: number; gp: number; sp: number; cp: number };
  wealth: string;
  bulk: { value: string; encumberedAfter: number; max: number; encumbered: boolean; overMax: boolean };
  invested: { value: number; max: number } | null;
  /** Сколько рук занято и чем. */
  hands: { used: number; max: number; items: string[] };
}

export type { ItemActivationView, ItemCastingView };

export interface SpellVariantView {
  id: string;
  overlayId: string | null;
  actions: 1 | 2 | 3 | null;
  label: string;
  formula: string | null;
  hasDamage: boolean;
  healing: boolean;
  maxTargets: number | null;
  areaShape: SpellView['areaShape'];
  area: string | null;
  target: string | null;
  vitality?: { heals: string; harms: string; bonus: number };
  /** Сколько снарядов у варианта (например, для «Шквала силы»). */
  shards?: number | null;
  /** Требует ли этот вариант спасброска (false для 3-действенного «Силового дождя», лечения «Исцелением» и т. п.). */
  hasSave?: boolean;
  /** Спасбросок именно этого варианта (если отличается от базового или задан только в оверлее). */
  save?: { statistic: string; basic: boolean } | null;
  /** Наносит ли атака этого варианта половину урона при обычном провале. */
  halfOnFailure?: boolean;
  /** Сдвиг степени успеха спасброска цели (например, +1 у 1-действенного «Направить гордыню»). */
  degreeShift?: number | null;
}

export interface SpellView {
  id: string;
  slug?: string | null;
  name: string;
  img: string | null;
  rank: number;
  glyph: string | null;
  expended: boolean;
  signature: boolean;
  uses: { value: number; max: number } | null;
  /** Заклинание с броском атаки. */
  attack: boolean;
  /** Заклинание нацелено на КБ (признак «атака» или защита КБ). */
  targetsAc?: boolean;
  /** У заклинания есть урон или лечение. */
  damage: boolean;
  /** Характер формулы: только лечение, только урон или оба варианта (например, «Исцеление» / «Позитивная настройка»). */
  damageKind?: 'damage' | 'healing' | 'both' | null;
  /** Спасбросок цели: какой, простой ли и сложность. */
  save: { statistic: string; basic: boolean; dc: number | null } | null;
  /** Заклинание по области (для испытания нескольких целей). */
  area: string | null;
  /** Область для шаблона на карте: вид и размер в футах (цилиндр — как всплеск); нет — у заклинания нет такой области. */
  areaShape: { type: 'burst' | 'cone' | 'line' | 'emanation'; size: number } | null;
  /** Дистанция в футах («30 футов»); null — касание, на себя или не указана. */
  range: number | null;
  /** В описании есть ссылка на готовый эффект заклинания («Эффект заклинания: Гимн отваги»). */
  effect: boolean;
  /** Эффект по области: аура или разовая эманация и кому он; null — готового эффекта нет. */
  areaEffect: { kind: AreaKind; side: AreaSide } | null;
  /** Чары: ничего не тратят. */
  cantrip: boolean;
  /** Поддерживаемое заклинание (Sustain). */
  sustained: boolean;
  /** Аура, которую можно расширять кнопкой Поддержать («Благословение», «Проклятие» и др.). */
  expandableAura?: boolean;
  /** В описании есть проверка Противодействия. */
  counteract?: boolean;
  /** Ранг заклинания без усиления. */
  baseRank: number;
  /** Максимум целей для заклинания без вариантов по действиям (напр. «Хлёсткий ветер» — 2, «Пронзить небо» — 3). */
  maxTargets?: number | null;
  /** Варианты сотворения (1/2/3 действия или выбор оверлея). */
  variants?: SpellVariantView[];
  /** Если это заклинание призыва («Summon ...») — параметры существ для выбора. */
  summon?: SpellSummonView | null;
  /** Главный канал единой кнопки «Сотворить» (v0.5.4). */
  castChannel?: SpellCastChannel;
  /** Есть ли прямой накладываемый эффект/превращение/TempHP/выбор. */
  hasDirectEffect?: boolean;
  /** Есть ли выбор стихии/режима/облика перед применением. */
  hasChoices?: boolean;
  /** Двухфазное Воплощение (Прибытие + Уход). */
  isIncarnate?: boolean;
  /** Подсказка Ведущему под живой стол (толчки, стены, телепорт, свет/тьма). */
  tabletopHint?: SpellTabletopHint | null;
  /** Статус аудита единого каркаса. */
  auditStatus?: SpellAuditStatus;
}

/** Определяет характер заклинания: только лечение, только урон или оба варианта (с учётом всех оверлеев). */
export function spellDamageKindOf(spell: Any): 'damage' | 'healing' | 'both' | null {
  let hasHeal = false;
  let hasDmg = false;
  const scan = (dmgMap: Record<string, Any> | undefined): void => {
    if (!dmgMap || typeof dmgMap !== 'object') return;
    for (const entry of Object.values(dmgMap)) {
      if (!entry || typeof entry !== 'object') continue;
      const kinds: string[] = Array.isArray(entry.kinds) ? entry.kinds.map(String) : [];
      if (kinds.includes('healing')) hasHeal = true;
      if (kinds.includes('damage')) hasDmg = true;
      if (!kinds.length && entry.formula) {
        if (entry.type === 'untyped' && /\bheal|исцел/i.test(String(spell?.name ?? ''))) hasHeal = true;
        else hasDmg = true;
      }
    }
  };
  scan(spell?.system?.damage);
  for (const ov of Object.values((spell?.system?.overlays ?? {}) as Record<string, Any>)) {
    scan(ov?.system?.damage);
  }
  const mech = resolveSpellMechanics(spell);
  if (mech.dualLivingUndead) return 'both';
  if (hasHeal && hasDmg) return 'both';
  if (hasHeal) return 'healing';
  if (hasDmg) return 'damage';
  return null;
}

/** Ссылки на готовые эффекты в тексте: наборы «…-effects» системы (spell-effects, feat-effects и другие). */
export const EFFECT_LINK = /@UUID\[(Compendium\.[\w-]+\.[\w-]*effects[\w-]*\.Item\.[^\]]+)\]/g;

/** Тип эффекта заклинания по области: по его первому готовому эффекту. */
export function areaEffectOf(spell: Any): { kind: AreaKind; side: AreaSide } | null {
  const match = new RegExp(EFFECT_LINK.source).exec(String(spell.system?.description?.value ?? ''));
  if (!match) return null;
  const document = (globalThis as Any).fromUuidSync?.(match[1]);
  const { kind, side } = spellAreaKind(spell, document ?? null);
  return { kind, side };
}

export function hasEffectLink(html: unknown): boolean {
  return typeof html === 'string' && new RegExp(EFFECT_LINK.source).test(html);
}

/** Дистанция заклинания в футах из данных системы: «30 feet», «120 ft.», «30 футов». */
export function rangeFeet(range: Any): number | null {
  const text = String(range?.value ?? range ?? '');
  const match = /(\d+)\s*(?:feet|foot|ft|фут)/i.exec(text);
  return match ? Number(match[1]) : null;
}

/** Сколько стрел выпускает «Шквал силы» на данном ранге и числе действий: (1 + ⌊(ранг−1)/2⌋) × действия. */
export function forceBarrageTotalShards(rank: number, actions: 1 | 2 | 3 | null | undefined): number {
  const r = Math.max(1, Math.trunc(Number(rank) || 1));
  const a = actions === 1 || actions === 2 || actions === 3 ? actions : 1;
  return a * (1 + Math.floor((r - 1) / 2));
}

/** Равномерное распределение снарядов по списку целей по умолчанию (например, 3 стрелы на 2 цели → 2 и 1). */
export function defaultShardAllocation(targetIds: string[], totalShards: number): Record<string, number> {
  const out: Record<string, number> = {};
  const total = Math.max(0, Math.trunc(totalShards));
  if (!targetIds.length) return out;
  const base = Math.floor(total / targetIds.length);
  const rem = total % targetIds.length;
  for (let i = 0; i < targetIds.length; i++) {
    out[targetIds[i]!] = base + (i < rem ? 1 : 0);
  }
  return out;
}

/** Ограничение числа целей для многоцелевых заклинаний (из единого каркаса v0.5.4). */
export function spellFixedMaxTargets(spell: Any): number | null {
  if (!spell) return null;
  return resolveSpellMechanics(spell).maxTargets;
}

/** Наносит ли атака заклинанием половину урона при обычном провале (из единого каркаса v0.5.4). */
export function spellHasHalfOnFailure(spell: Any, actions?: 1 | 2 | 3 | null, variantId?: string | null): boolean {
  return spellHasHalfOnFailureUnified(spell, actions, variantId);
}

export function vitalityOverlay(spell: Any, actions: number, healing: boolean): string | null {
  for (const [id, ov] of Object.entries(spell.system?.overlays ?? {}) as [string, Any][]) {
    if (Number(ov.system?.time?.value) !== actions) continue;
    if (actions !== 2 || Boolean(ov.system?.damage?.[0]?.kinds?.includes('healing')) === healing) return id;
  }
  return null;
}

/** Урон от отдельного события не бросается вместе с первым спасброском. */
export function delayedSpellDamage(spell: Any): boolean {
  return ['spellwrack', 'bloodspray-curse', 'begone', 'agitate', 'curse-of-death', 'scroungers-glee', 'divinity-leech']
    .includes(spell?.slug ?? spell?.system?.slug ?? '');
}

/** Варианты сотворения заклинания: оверлеи PF2e и развёртка диапазонов («1 to 3», «2 or 3», «2 to 2 rounds»). */
export async function spellVariantsOf(spell: Any, rank: number, manual = true): Promise<SpellVariantView[]> {
  if (!spell) return [];
  const slug = String(spell.slug ?? spell.system?.slug ?? '');
  if (!manual && (slug === 'heal' || slug === 'harm')) {
    // Вариант выбирает число действий. Вид воздействия определяет природа цели.
    const heals = slug === 'heal' ? 'живые' : 'нежить';
    const harms = slug === 'heal' ? 'нежить' : 'живые';
    return ([1, 2, 3] as const).map((actions) => ({
      id: 'actions:' + actions, actions,
      overlayId: vitalityOverlay(spell, actions, false),
      label: actions + ' действ. (' + (actions === 1 ? 'касание' : actions === 2 ? '30 фт' : 'эманация 30 фт') + ')',
      formula: rank + 'd8' + (actions === 2 ? ' (лечение +' + 8 * rank + ')' : ''),
      vitality: { heals, harms, bonus: actions === 2 ? 8 * rank : 0 },
      hasDamage: true, healing: false, maxTargets: actions === 3 ? null : 1,
      areaShape: actions === 3 ? { type: 'emanation', size: 30 } : null,
      area: actions === 3 ? 'Эманация 30 фт' : null,
      target: actions === 3 ? 'Все живые и нежить' : 'Одно существо',
      hasSave: true, save: { statistic: 'fortitude', basic: true },
    }));
  }
  const baseTime = String(spell.system?.time?.value ?? '').trim();
  const baseTarget = String(spell.system?.target?.value ?? '').trim();
  const baseArea = spell.system?.area ?? null;
  const baseSave = spell.system?.defense?.save?.statistic
    ? { statistic: String(spell.system.defense.save.statistic), basic: Boolean(spell.system.defense.save.basic) }
    : null;
  const overlays = Object.entries(spell.system?.overlays ?? {}) as [string, Any][];
  const overrideEntries = overlays.filter(([, ov]) => ov?.overlayType === 'override');
  const rangeMatch = (textValue: string): [1 | 2 | 3, 1 | 2 | 3] | null => {
    const m = /^([123])\s*(?:or|to)\s*([123])$/i.exec(textValue.trim());
    if (!m) return null;
    const lo = Number(m[1]) as 1 | 2 | 3;
    const hi = Number(m[2]) as 1 | 2 | 3;
    return lo <= hi ? [lo, hi] : null;
  };
  const isTwoRoundsRange = /^(?:2\s+to\s+2\s+rounds?|от\s+2\s+действ\S*\s+до\s+2\s+раунд\S*)$/i.test(baseTime);
  const baseRange = rangeMatch(baseTime);
  if (!overrideEntries.length && !baseRange && !isTwoRoundsRange) return [];

  const areaLabelOf = (area: Any): string | null => {
    const kind = area?.type ?? area?.areaType;
    if (!kind) return null;
    return `${AREA_LABELS[String(kind)] ?? String(kind)} ${area.value ?? ''} фт`.trim();
  };
  const resolveMergedArea = (ovArea: Any): Any => {
    if (!ovArea) return baseArea;
    // У «Вырывания духа» в данных одновременно были areaType: 'emanation' и type: 'burst' — исправляем явно.
    const resolvedType =
      slug === 'rip-the-spirit'
        ? 'emanation'
        : (ovArea.type && (!ovArea.areaType || ovArea.type === ovArea.areaType) ? ovArea.type : (ovArea.areaType ?? ovArea.type ?? baseArea?.type));
    const resolvedValue = ovArea.value ?? baseArea?.value;
    return { ...(baseArea ?? {}), ...ovArea, type: resolvedType, value: resolvedValue };
  };
  const qualifierOf = (rawName: string | null | undefined, actions: 1 | 2 | 3 | null, timeStr: string): string => {
    const clean = String(rawName ?? '').trim();
    const paren = /\(([^)]+)\)/.exec(clean)?.[1]?.trim() ?? '';
    const mapParen: Record<string, string> = {
      'vs. Living': 'живым',
      'Vs. Living': 'живым',
      'vs. Undead': 'нежити',
      'Vs. Undead': 'нежити',
      Healing: 'лечение',
      Damage: 'урон',
      'Two-Round': '2 раунда',
      'Two Round': '2 раунда',
      'two rounds': '2 раунда',
      '2 Rounds': '2 раунда',
      Air: 'Воздух',
      Earth: 'Земля',
      Fire: 'Огонь',
      Metal: 'Металл',
      Water: 'Вода',
      Wood: 'Дерево',
      Force: 'Сила',
      Spirit: 'Дух',
      Mental: 'Ментал',
      Piercing: 'Колющий',
      Slashing: 'Рубящий',
      Bludgeoning: 'Дробящий',
      Cold: 'Холод',
      Void: 'Пустота',
      Vitality: 'Жизненность',
      Reflex: 'Рефлекс',
      Fortitude: 'Стойкость',
      Will: 'Воля',
      Melee: 'в ближнем бою',
    };
    const ruParen = paren ? (mapParen[paren] ?? paren) : (/round|раунд/i.test(timeStr) ? '2 раунда' : '');
    if (actions) return ruParen ? `${actions} действ. (${ruParen})` : `${actions} действ.`;
    if (ruParen) return ruParen;
    return clean || (slug === 'ignition' ? 'Дальний бой' : timeStr || 'Вариант');
  };
  const maxTargetsOf = (actions: 1 | 2 | 3 | null, targetText: string, area: Any, isTwoRounds = false): number | null => {
    if (slug === 'blazing-bolt') return actions ?? 1;
    if (/^до 10 существ/i.test(targetText)) return 10;
    if (slug === 'force-barrage') return forceBarrageTotalShards(rank, actions);
    if (slug === 'splinter-volley') return actions === 3 ? 2 : 1;
    if (slug === 'rebuke-death') return actions ?? 1;
    if (slug === 'pin-the-spears-in-the-lamb') return actions ?? 1;
    if (slug === 'flurry-of-claws' || slug === 'slashing-gust') return 2;
    if (slug === 'pierce-the-sky') return 3;
    if (slug === 'concordant-choir') return actions === 1 ? 1 : null;
    if (slug === 'metallic-meteorite-glyph') return isTwoRounds || actions === 3 ? 3 : 1;
    if (slug === 'mutilate') return actions === 3 ? null : 1;
    if (slug === 'ibexs-harvest') return actions === 1 ? 1 : actions === 2 ? 2 : 1;
    if (slug === 'the-four-hunters') return actions === 3 ? null : 1;
    if (slug === 'spirit-ward') return actions === 3 ? null : 1;
    if (area?.type) return null;
    const lower = targetText.toLowerCase();
    if (/all\s+creatures|all\s+living|all\s+willing|enemies|foes|все\s+существ|всех\s+существ|все\s+жив|всех\s+жив|все\s+союзник|всех\s+союзник|все\s+враг|всех\s+враг/i.test(lower)) return null;
    if (/1\s*(?:to|–|-)\s*3|1\s+(?:or|или)\s+2|от\s+1\s+до\s+3/i.test(lower)) return actions === 1 ? 1 : actions === 2 ? 2 : /1\s+(?:or|или)\s+2/.test(lower) ? 2 : 3;
    const upTo =
      /(?:up to|до)\s+(\d+)\s+(?:(?:different|willing|living|undead|разных|согласн\S*|жив\S*|нежив\S*)\s+)*(?:creatures?|targets?|enemies?|allies?|существ\S*|цел\S*|враг\S*|союзник\S*)/i.exec(
        lower,
      );
    if (upTo) return Number(upTo[1]);
    const explicit =
      /^(\d+)\s+(?:(?:different|willing|living|undead|разных|согласн\S*|жив\S*|нежив\S*)\s+)*(?:creatures?|targets?|enemies?|allies?|существ\S*|цел\S*|враг\S*|союзник\S*)/i.exec(
        lower,
      );
    if (explicit && !/per action|за\s+(?:каждое\s+)?действ/i.test(lower)) return Number(explicit[1]);
    if (/per action|за\s+(?:каждое\s+)?действ/i.test(lower) && actions) return actions;
    return null;
  };
  const variantSaveOf = (ovSys: Any): { hasSave: boolean; save: { statistic: string; basic: boolean } | null } => {
    if (ovSys && 'defense' in ovSys) {
      if (ovSys.defense === null) return { hasSave: false, save: null };
      const ovSave = ovSys.defense?.save;
      if (ovSave?.statistic) {
        return { hasSave: true, save: { statistic: String(ovSave.statistic), basic: Boolean(ovSave.basic) } };
      }
      if (ovSys.defense?.passive?.statistic) return { hasSave: false, save: null };
    }
    return baseSave ? { hasSave: true, save: baseSave } : { hasSave: false, save: null };
  };
  const variantDamageInfo = async (
    overlayId: string | null,
    actions: 1 | 2 | 3 | null,
  ): Promise<{ formula: string | null; hasDamage: boolean; healing: boolean }> => {
    const loaded =
      (overlayId || rank > (spell.rank ?? 1))
        ? (spell.loadVariant?.({ castRank: rank, ...(overlayId ? { overlayIds: [overlayId] } : {}) }) ?? spell)
        : spell;
    const kinds: Set<string> = loaded.damageKinds instanceof Set ? loaded.damageKinds : new Set();
    const healing = kinds.has('healing') && !kinds.has('damage');
    if (slug === 'force-barrage') {
      const totalShards = forceBarrageTotalShards(rank, actions);
      return { formula: `${totalShards}×(1d4+1)`, hasDamage: true, healing: false };
    }
    const rawDamageKeys = Object.keys(loaded.system?.damage ?? {});
    if (!rawDamageKeys.length) return { formula: null, hasDamage: false, healing };
    try {
      const dmg = await loaded.getDamage?.({ skipDialog: true });
      const formula = text(dmg?.template?.damage?.roll?.formula) || null;
      if (formula) return { formula, hasDamage: true, healing };
    } catch {
      // fall through to raw damage formula
    }
    const raw = Object.values(loaded.system?.damage ?? {})
      .map((d: Any) => String(d?.formula ?? '').trim())
      .filter(Boolean)
      .join(' + ');
    return { formula: raw || null, hasDamage: Boolean(raw || rawDamageKeys.length > 0), healing };
  };

  const variants: SpellVariantView[] = [];
  if (overrideEntries.length > 0) {
    for (const [key, ov] of overrideEntries) {
      const ovTime = String(ov.system?.time?.value ?? '').trim();
      const mergedArea = ov.system?.area === null ? null : resolveMergedArea(ov.system?.area);
      const targetText = String(ov.system?.target?.value ?? baseTarget);
      const saveInfo = variantSaveOf(ov.system);
      const expanded = rangeMatch(ovTime);
      if (expanded) {
        for (let a = expanded[0]; a <= expanded[1]; a = (a + 1) as 1 | 2 | 3) {
          const info = await variantDamageInfo(key, a as 1 | 2 | 3);
          variants.push({
            id: `${key}:${a}`,
            overlayId: key,
            actions: a as 1 | 2 | 3,
            label: qualifierOf(ov.name, a as 1 | 2 | 3, String(a)),
            formula: info.formula,
            hasDamage: info.hasDamage,
            healing: info.healing,
            maxTargets: maxTargetsOf(a as 1 | 2 | 3, targetText, mergedArea),
            areaShape: areaShapeOf(mergedArea),
            area: areaLabelOf(mergedArea),
            target: targetText || null,
            hasSave: saveInfo.hasSave,
            save: saveInfo.save,
            ...(spellHasHalfOnFailure(spell, a as 1 | 2 | 3, key) ? { halfOnFailure: true } : {}),
          });
        }
      } else {
        const singleAction = /^[123]$/.test(ovTime) ? (Number(ovTime) as 1 | 2 | 3) : null;
        const isTwoRounds = /round/i.test(ovTime) || /two[\s-]?round|2\s*rounds?/i.test(String(ov.name ?? ''));
        const info = await variantDamageInfo(key, singleAction);
        const label =
          slug === 'channel-arrogance' && singleAction === 1
            ? '1 действ. (+1 ст. успеха цели)'
            : qualifierOf(ov.name, singleAction, ovTime);
        variants.push({
          id: key,
          overlayId: key,
          actions: singleAction,
          label,
          formula: info.formula,
          hasDamage: info.hasDamage,
          healing: info.healing,
          maxTargets: maxTargetsOf(singleAction, targetText, mergedArea, isTwoRounds),
          areaShape: areaShapeOf(mergedArea),
          area: areaLabelOf(mergedArea),
          target: targetText || null,
          hasSave: saveInfo.hasSave,
          save: saveInfo.save,
          ...(spellHasHalfOnFailure(spell, singleAction, key) ? { halfOnFailure: true } : {}),
          ...(slug === 'channel-arrogance' && singleAction === 1 ? { degreeShift: 1 } : {}),
        });
      }
    }
  } else if (isTwoRoundsRange) {
    // Например, «Глиф металлического метеорита» без оверлеев в данных (2 действ. / 3 действ. / 2 раунда).
    const info = await variantDamageInfo(null, 2);
    for (const step of [
      { id: 'actions:2', actions: 2 as const, label: '2 действ.', twoRounds: false },
      { id: 'actions:3', actions: 3 as const, label: '3 действ.', twoRounds: false },
      { id: 'rounds:2', actions: null, label: '2 раунда', twoRounds: true },
    ]) {
      variants.push({
        id: step.id,
        overlayId: null,
        actions: step.actions,
        label: step.label,
        formula: info.formula,
        hasDamage: info.hasDamage,
        healing: info.healing,
        maxTargets: maxTargetsOf(step.actions, baseTarget, baseArea, step.twoRounds),
        areaShape: areaShapeOf(baseArea),
        area: areaLabelOf(baseArea),
        target: baseTarget || null,
        hasSave: Boolean(baseSave),
        save: baseSave,
      });
    }
  } else if (baseRange) {
    for (let a = baseRange[0]; a <= baseRange[1]; a = (a + 1) as 1 | 2 | 3) {
      const info = await variantDamageInfo(null, a as 1 | 2 | 3);
      const isForceBarrage = slug === 'force-barrage';
      const shards = isForceBarrage ? forceBarrageTotalShards(rank, a as 1 | 2 | 3) : null;
      const label =
        slug === 'channel-arrogance' && a === 1
          ? '1 действ. (+1 ст. успеха цели)'
          : qualifierOf(null, a as 1 | 2 | 3, String(a));
      variants.push({
        id: `actions:${a}`,
        overlayId: null,
        actions: a as 1 | 2 | 3,
        label,
        formula: info.formula,
        hasDamage: info.hasDamage,
        healing: info.healing,
        maxTargets: maxTargetsOf(a as 1 | 2 | 3, baseTarget, baseArea),
        areaShape: areaShapeOf(baseArea),
        area: areaLabelOf(baseArea),
        target: baseTarget || null,
        ...(shards !== null ? { shards } : {}),
        hasSave: Boolean(baseSave),
        save: baseSave,
        ...(spellHasHalfOnFailure(spell, a as 1 | 2 | 3, `actions:${a}`) ? { halfOnFailure: true } : {}),
        ...(slug === 'channel-arrogance' && a === 1 ? { degreeShift: 1 } : {}),
      });
    }
  }

  variants.sort((a, b) => (a.actions ?? 9) - (b.actions ?? 9) || a.label.localeCompare(b.label, 'ru'));
  return variants;
}

/** Выбирает подходящий вариант заклинания по числу выбранных целей. */
export function defaultSpellVariant(variants: SpellVariantView[] | undefined, targetCount: number): SpellVariantView | null {
  if (!variants?.length) return null;
  if (targetCount > 0) {
    const fitting = variants.find((v) => v.maxTargets === null || v.maxTargets >= targetCount);
    if (fitting) return fitting;
    return variants[variants.length - 1] ?? variants[0]!;
  }
  return variants.find((v) => v.actions === 1) ?? variants[0]!;
}

/** Область заклинания из данных системы — в шаблон карты. Куб и квадрат шаблоном не ставятся. */
export function areaShapeOf(area: Any): SpellView['areaShape'] {
  const size = Number(area?.value);
  if (!area?.type || !Number.isFinite(size) || size <= 0) return null;
  const type = String(area.type);
  if (type === 'burst' || type === 'cylinder') return { type: 'burst', size };
  if (type === 'cone' || type === 'line' || type === 'emanation') return { type, size };
  return null;
}

export interface SpellEntryView {
  id: string;
  name: string;
  tradition: string | null;
  /** prepared, spontaneous, innate, focus, ritual, items. */
  category: string;
  /** «Божественный источник» жреца: ячейки нельзя удалять или менять на чужие заклинания. */
  font?: boolean;
  /** Черта «Разносторонняя сила» — в источнике можно переключаться между «Исцелением» и «Нанесением ран». */
  versatileFont?: boolean;
  attack: number | null;
  dc: number | null;
  /**
   * Ряды по рангам. У подготовленного колдовства spells — ячейки по порядку (номер в списке = номер ячейки,
   * null — пустая), у каждой своё «потрачено». У спонтанного — репертуар, а uses — оставшиеся ячейки ранга.
   */
  groups: { id: string; label: string; rank: number; uses: { value: number; max: number } | null; spells: (SpellView | null)[] }[];
}

export interface FeatSlotView {
  /** Подпись ячейки: обычно уровень, на котором она появляется. */
  label: string | null;
  feat: { id: string; name: string; img: string | null; level: number | null } | null;
  children: FeatSlotView[];
}

export interface EffectView {
  id: string;
  slug: string | null;
  uuid?: string | null;
  name: string;
  img: string | null;
  /** Значение состояния («Испуган 2») или счётчик эффекта. */
  value: number | null;
  /** Состояние наложено другим состоянием или эффектом и само не снимается. */
  locked: boolean;
  custom?: boolean;
  remaining: string | null;
  expired: boolean;
  /** Видно только Ведущему в Ложе (напр., тайная скрытность от Спрятаться / Красться). */
  gmOnly?: boolean;
  kind: 'condition' | 'effect' | 'affliction';
  /** id целей (например, для эффекта «Выслеживать добычу», чтобы скрывать нераскрытых врагов на телефоне). */
  targetIds?: string[];
}

export interface SheetView {
  id: string;
  type: string;
  name: string;
  img: string | null;
  level: number;
  traits: TraitView[];
  size: string | null;
  rarity: string | null;
  rarityLabel: string | null;
  /** Строки под именем: «Дварф (Камнерождённый)», «Жрец 7», божество. */
  lines: { label: string; value: string }[];
  alliance: string | null;
  /** Существо усилено («elite») или ослаблено («weak»). */
  adjustment: 'elite' | 'weak' | null;
  xp: { value: number; max: number } | null;
  heroPoints: { value: number; max: number; permanent: number } | null;
  hp: { value: number; max: number; temp: number; breakdown: string; details: string | null } | null;
  hardness: number | null;
  /** Счётчики «При смерти», «Ранен», «Обречён». */
  dying: { value: number; max: number } | null;
  wounded: { value: number; max: number } | null;
  doomed: { value: number; max: number } | null;
  /** КБ; armor — мастерство в надетом доспехе или «без доспеха». */
  ac: (StatView & { details: string | null; armor?: { label: string; rank: number; rankLabel: string } | null }) | null;
  shield: { itemId: string | null; name: string; ac: number; hardness: number; hp: { value: number; max: number }; brokenThreshold: number; raised: boolean; broken: boolean; destroyed: boolean; repairDc: number } | null;
  perception: (StatView & { senses: string[]; details: string | null }) | null;
  initiative: { label: string; value: number } | null;
  saves: StatView[];
  savesNote: string | null;
  abilities: { slug: string; label: string; short: string; mod: number; key: boolean; partial?: boolean }[];
  skills: StatView[];
  speeds: { type: string; label: string; value: number; breakdown: string }[];
  speedNote: string | null;
  languages: string[];
  languagesNote: string | null;
  immunities: string[];
  weaknesses: string[];
  resistances: string[];
  classDCs: StatView[];
  /** Владения: value — бонус владения (уровень + ранг); null — своего числа у владения нет. */
  proficiencies: { group: 'attack' | 'defense' | 'spell'; label: string; rank: number; rankLabel: string; value: number | null }[];
  strikes: StrikeView[];
  actions: { encounter: ActionView[]; exploration: ActionView[]; downtime: ActionView[]; passive: ActionView[] };
  itemActivations: ItemActivationView[];
  toggles: ToggleView[];
  inventory: InventoryView | null;
  spellcasting: { entries: SpellEntryView[]; focus: { value: number; max: number } | null; items: ItemCastingView[] };
  feats: { id: string; label: string; slots: FeatSlotView[] }[];
  effects: EffectView[];
  /** Яды, болезни, проклятия . */
  afflictions: AfflictionView[];
  /** Заклинания, которые сейчас поддерживаются игроком. */
  sustainedSpells: SustainedSpellView[];
  /** Сведения о проверке «Вспомнить знания» для существа (только для Ведущего). */
  recallKnowledge?: RecallKnowledgeView | null;
  /** Связь со спутниками : у спутника задан masterId, у хозяина — companions. */
  masterId: string | null;
  companionKind: CompanionKind | null;
  manifested?: boolean;
  companions: CompanionView[];
  /** Текстовые разделы: биография, описание существа, заметки Ведущего, отключение ловушки. */
  texts: { id: string; label: string; html: string; gm: boolean }[];
  /** Формулы ремесла, известные персонажу. */
  formulas: { uuid: string; name: string; img: string | null; level: number }[];
  /** Ремесло, Алхимик и Изобретатель . */
  crafting?: CraftingView | null;
  /** Спецмеханики Тауматурга . */
  thaumaturge?: ThaumaturgeView | null;
  /** Спецмеханики Анимиста . */
  animist?: AnimistView | null;
  /** Автоматика Барда (0.4.3): Муза, композиции, Затяжная композиция. */
  bard?: BardView | null;
  /** Автоматика Магуса (0.4.3, Ремастер): Зачарованный удар, Арканный каскад, Прилежные заклинания. */
  magus?: MagusView | null;
  /** Завораживающее выступление (Сорвиголова / Выступление). */
  fascinatingPerformance?: FascinatingPerformanceConfig | null;
  /** Что не удалось собрать: показывается в листе мелкой строкой и попадает в отчёт. */
  problems: string[];
}

export interface ActorSummary {
  id: string;
  name: string;
  type: string;
  img: string | null;
  level: number;
  hp: { value: number; max: number; temp: number } | null;
  ac: number | null;
  alliance: string | null;
  conditions: string[];
  /** Щит в руке поднят и цел: можно «Блок щитом» . */
  shieldRaised: boolean;
  /** Если актёр — спутник: идентификатор хозяина и вид спутника . */
  masterId: string | null;
  companionKind: CompanionKind | null;
  manifested?: boolean;
  /** Краткая строка: «Жрец 7», «Существо 3». */
  line: string;
}

const G = globalThis as Any;
const loc = (key: Any, data?: Any): string => (typeof key !== 'string' ? String(key ?? '') : data ? G.game.i18n.format(key, data) : G.game.i18n.localize(key));
const num = (value: Any, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const text = (value: Any): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
/** Короткая приписка из данных без разметки: у ловушек пояснение к Скрытности записано как HTML. */
const plain = (value: Any): string =>
  typeof value === 'string'
    ? value
        .replace(/<[^>]+>/g, ' ')
        .replace(/ +/g, ' ')
        .trim()
    : '';

function rankLabel(rank: Any): string | null {
  if (typeof rank !== 'number') return null;
  return loc(`PF2E.ProficiencyLevel${rank}`);
}

function isClassTraitSlug(slug: string): boolean {
  const dict = G.CONFIG?.PF2E?.classTraits;
  return Boolean(dict && slug in dict);
}

function traitViews(slugs: Any, dictionary?: Any): TraitView[] {
  const list: string[] = slugs instanceof Set ? [...slugs] : Array.isArray(slugs) ? slugs : [];
  const descriptions = G.CONFIG.PF2E.traitsDescriptions ?? {};
  return list
    .filter((slug) => typeof slug === 'string')
    .map((slug) => {
      const key = dictionary?.[slug] ?? G.CONFIG.PF2E.actionTraits?.[slug] ?? G.CONFIG.PF2E.creatureTraits?.[slug] ?? G.CONFIG.PF2E.weaponTraits?.[slug] ?? G.CONFIG.PF2E.featTraits?.[slug] ?? G.CONFIG.PF2E.spellTraits?.[slug] ?? G.CONFIG.PF2E.npcAttackTraits?.[slug];
      void descriptions;
      return { slug, label: key ? loc(key) : slug, description: null };
    });
}

/** Идентификатор предмета актёра из ссылки вида «Actor.<id>.Item.<id>»; null — строка не от предмета этого актёра. */
function ownItemId(actor: Any, source: Any): string | null {
  if (typeof source !== 'string' || !actor) return null;
  const id = source.split('.Item.')[1];
  return id && source.startsWith(`Actor.${actor.id}.`) && actor.items?.has(id) ? id : null;
}

/**
 * Строки разбивки числа. actor нужен, чтобы строка от предмета вела на его карточку.
 * all — со всем, что сейчас не действует, даже со скрытым системой (в окне броска — всё, с галочками).
 */
export function modifierViews(modifiers: Any, actor: Any = null, all = false): ModifierView[] {
  if (!Array.isArray(modifiers)) return [];
  return modifiers
    .filter((modifier) => modifier && (all || !(modifier.hideIfDisabled && !modifier.enabled)))
    .map((modifier) => ({
      slug: String(modifier.slug ?? ''),
      label: loc(String(modifier.label ?? modifier.slug ?? '')),
      value: num(modifier.modifier ?? modifier.value),
      type: String(modifier.type ?? 'untyped'),
      enabled: modifier.enabled !== false && !modifier.ignored,
      itemId: ownItemId(actor, modifier.source ?? modifier.rule?.item?.uuid),
    }));
}

/** Актёр, чей лист сейчас собирается (сборка идёт без пауз до первых бросков, так что перепутать актёров нельзя). */
let viewActor: Any = null;

/** Характеристика из «следа» PF2e (system.saves.will, system.skills.athletics и т. п.). */
function statView(trace: Any, slug: string, fallbackLabel?: string, actor: Any = viewActor): StatView {
  const rank = typeof trace?.rank === 'number' ? trace.rank : null;
  const attribute = text(trace?.attribute);
  return {
    slug,
    label: loc(trace?.label ?? fallbackLabel ?? slug),
    value: num(trace?.totalModifier ?? trace?.value ?? trace?.mod),
    dc: typeof trace?.dc === 'number' ? trace.dc : typeof trace?.dc?.value === 'number' ? trace.dc.value : null,
    rank,
    rankLabel: rankLabel(rank),
    breakdown: String(trace?.breakdown ?? ''),
    modifiers: modifierViews(trace?.modifiers ?? trace?._modifiers, actor, true),
    attribute: attribute ? loc(`PF2E.AbilityId.${attribute}`) : null,
    lore: Boolean(trace?.lore),
  };
}

const GLYPHS: Record<string, string> = { '1': '1', '2': '2', '3': '3', reaction: 'R', free: 'F' };
export const AREA_LABELS: Record<string, string> = { burst: 'взрыв', cone: 'конус', emanation: 'эманация', line: 'линия', cube: 'куб', square: 'квадрат', cylinder: 'цилиндр' };

function actionGlyph(item: Any): string | null {
  const cost = item?.actionCost;
  if (!cost) return null;
  if (cost.type === 'reaction') return 'R';
  if (cost.type === 'free') return 'F';
  return GLYPHS[String(cost.value ?? 1)] ?? '1';
}

function frequencyText(item: Any): string | null {
  const frequency = item?.system?.frequency;
  if (!frequency?.max) return null;
  const per = G.CONFIG.PF2E.frequencies?.[frequency.per];
  return `${frequency.value ?? frequency.max}/${frequency.max}${per ? ` ${loc(per)}` : ''}`;
}

function itemBrief(item: Any): { id: string; name: string; img: string | null; level: number | null } {
  return { id: item.id, name: item.name, img: text(item.img), level: typeof item.level === 'number' ? item.level : null };
}

function coinsText(coins: Any): string {
  if (!coins) return '';
  const parts: string[] = [];
  for (const [key, label] of [
    ['pp', 'пм'],
    ['gp', 'зм'],
    ['sp', 'см'],
    ['cp', 'мм'],
  ] as const) {
    if (num(coins[key]) > 0) parts.push(`${coins[key]} ${label}`);
  }
  return parts.join(' ');
}

function bulkText(bulk: Any): string {
  if (!bulk) return '—';
  const normal = num(bulk.normal);
  const light = num(bulk.light);
  if (!normal && !light) return '—';
  return [normal ? String(normal) : null, light ? `${light}Л` : null].filter(Boolean).join(', ');
}

// --- Разделы ----------------------------------------------------------------------------------------

/** Сколько рук у персонажа. Левая и правая не различаются: в правилах разницы нет. */
export const HANDS = 2;

/** Имеет ли предмет признак «свободная рука» (free-hand): надевается на руку, но не занимает её для других вещей. */
export function isFreeHandItem(item: Any): boolean {
  const traits: string[] = Array.isArray(item?.system?.traits?.value) ? item.system.traits.value : [];
  return traits.includes('free-hand');
}

/** Сколько рук занято обычными предметами (кроме except и free-hand) и сколько занято предметами «свободная рука». */
export function handsBusy(all: Any[], except?: Any): { used: number; items: string[]; freeHandUsed: number; freeHandItems: string[] } {
  const heldRegular = all.filter(
    (other) =>
      other !== except &&
      other.system?.equipped?.carryType === 'held' &&
      num(other.system.equipped.handsHeld) > 0 &&
      !isFreeHandItem(other),
  );
  const heldFreeHand = all.filter(
    (other) =>
      other !== except &&
      other.system?.equipped?.carryType === 'held' &&
      num(other.system.equipped.handsHeld) > 0 &&
      isFreeHandItem(other),
  );
  return {
    used: heldRegular.reduce((sum, other) => sum + num(other.system.equipped.handsHeld), 0),
    items: heldRegular.map((other) => String(other.name)),
    freeHandUsed: heldFreeHand.reduce((sum, other) => sum + num(other.system.equipped.handsHeld), 0),
    freeHandItems: heldFreeHand.map((other) => String(other.name)),
  };
}

/**
 * Куда предмет можно переложить. В руки берётся только то, что по правилам держат в руках;
 * «в двух руках» — только если это что-то меняет: двуручный предмет или оружие с признаком «двуручное».
 * Предметы со «свободной рукой» (free-hand) надеваются на руку (не более одного на руку) и не мешают
 * держать другое оружие или предметы.
 */
function carryChoices(item: Any, all: Any[]): { value: string; choices: ItemRowView['carryChoices'] } {
  const equipped = item.system?.equipped ?? {};
  const usage = item.system?.usage ?? {};
  const carry = equipped.carryType;
  const spellheartHostId = isSpellheart(item) ? affixedTargetId(item) : null;
  const value = spellheartHostId && all.some((other) => String(other.id) === spellheartHostId)
    ? `affix:${spellheartHostId}`
    : carry === 'held' ? (num(equipped.handsHeld) >= 2 ? 'held2' : 'held1') : carry === 'worn' ? (equipped.inSlot ? 'slot' : 'worn') : carry === 'stowed' ? 'stowed' : carry === 'dropped' ? 'dropped' : 'worn';
  const choices: ItemRowView['carryChoices'] = [];
  if (isSpellheart(item)) {
    const ownerActor = item.parent ?? viewActor;
    for (const host of compatibleAffixHosts(ownerActor, item)) {
      const hostId = String(host.item.id);
      const isCurrent = hostId === spellheartHostId;
      choices.push({
        value: `affix:${hostId}`,
        label: `прикрепить: ${host.item.name}`,
        disabled: !isCurrent && host.occupiedBy ? `занято: ${host.occupiedBy}` : null,
      });
    }
  }
  const slotted = item.type === 'armor' || (usage.type === 'worn' && text(usage.where) !== null);
  const wornLoose = usage.type === 'worn' && !slotted;
  if (slotted) choices.push({ value: 'slot', label: 'надето', disabled: null });
  if (usage.type === 'held') {
    const traits: string[] = item.system?.traits?.value ?? [];
    const freeHand = traits.includes('free-hand');
    const hands = num(usage.hands, 1);
    const flexible = usage.value === 'held-in-one-plus-hands' || traits.some((trait) => trait.startsWith('two-hand-') || trait.startsWith('fatal-aim-'));
    const busy = handsBusy(all, item);
    if (freeHand) {
      const blockedFree = busy.freeHandUsed + 1 > HANDS ? `обе руки заняты (св. рука): ${busy.freeHandItems.join(', ')}` : null;
      choices.push({ value: 'held1', label: 'надето (св. рука)', disabled: blockedFree });
    } else {
      const blocked = (need: number): string | null => (busy.used + need > HANDS ? `руки заняты: ${busy.items.join(', ')}` : null);
      // Двуручный предмет можно держать и одной рукой, но бить им так нельзя.
      choices.push({ value: 'held1', label: hands < 2 ? 'в одной руке' : 'в одной руке (бить нельзя)', disabled: blocked(1) });
      if (hands >= 2 || flexible) choices.push({ value: 'held2', label: 'в двух руках', disabled: blocked(2) });
    }
  }
  choices.push({ value: 'worn', label: slotted ? 'снято, при себе' : wornLoose ? 'надето' : 'при себе', disabled: null });
  if (carry === 'stowed') choices.push({ value: 'stowed', label: 'в сумке', disabled: null });
  else if (item.type !== 'backpack') {
    // Убрать в рюкзак: в первую сумку или рюкзак, что есть у персонажа.
    const bag = all.find((other) => other.type === 'backpack' && other !== item && other.system?.equipped?.carryType !== 'dropped');
    if (bag) choices.push({ value: 'stowed', label: `убрать: ${bag.name}`, disabled: null, containerId: bag.id });
  }
  choices.push({ value: 'dropped', label: 'брошено', disabled: null });
  // Предмет уже лежит так, как по правилам не предлагается (старые данные): показываем как есть.
  if (!choices.some((choice) => choice.value === value)) choices.unshift({ value, label: value === 'held2' ? 'в двух руках' : value === 'held1' ? 'в одной руке' : value, disabled: null });
  return { value, choices };
}

/** КС по уровню (Руководство Ведущего, таблица КС по уровню); редкость: необычная +2, редкая +5, уникальная +10. */
const LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const RARITY_DC: Record<string, number> = { common: 0, uncommon: 2, rare: 5, unique: 10 };
const TRADITION_SKILL: Record<string, string> = { arcane: 'arcana', divine: 'religion', occult: 'occultism', primal: 'nature' };

export function levelDc(level: number, rarity = 'common'): number {
  const index = Math.max(0, Math.min(LEVEL_DC.length - 1, Math.trunc(Number(level) || 0)));
  return LEVEL_DC[index]! + (RARITY_DC[rarity] ?? 0);
}

/**
 * «Опознать магию»: навык по обычаю вещи (тайная магия — Аркана, божественная — Религия, оккультная —
 * Оккультизм, природная — Природа; без обычая — любой из четырёх); алхимия — «Опознать алхимию» Ремеслом.
 */
export function identifyCheck(item: Any): { skills: string[]; dc: number; alchemical: boolean } {
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const level = Math.max(0, Math.min(LEVEL_DC.length - 1, Math.trunc(Number(item.level ?? item.system?.level?.value ?? 0)) || 0));
  const rarity = String(item.rarity ?? item.system?.traits?.rarity ?? 'common');
  const dc = levelDc(level, rarity);
  const alchemical = traits.includes('alchemical') && !traits.includes('magical');
  if (alchemical) return { skills: ['crafting'], dc, alchemical };
  const byTradition = traits.map((trait) => TRADITION_SKILL[trait]).filter((skill): skill is string => Boolean(skill));
  return { skills: byTradition.length ? byTradition : ['arcana', 'nature', 'occultism', 'religion'], dc, alchemical };
}

function resolveUuidName(uuid: string): string | null {
  const doc = G.fromUuidSync?.(uuid);
  return typeof doc?.name === 'string' && doc.name ? doc.name : null;
}

function itemRow(item: Any, all: Any[]): ItemRowView {
  const equipped = item.system?.equipped ?? {};
  const usage = item.system?.usage ?? {};
  const placement = carryChoices(item, all);
  const hp = item.hitPoints ?? item.system?.hp;
  // Прочность и поломка сейчас — только для щитов (для остальных предметов прочность не отслеживается).
  const hasHp = item.type === 'shield' && num(hp?.max) > 0;
  const hpVal = num(hp?.value);
  const hpMax = num(hp?.max);
  const itemTraits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const category = String(item.system?.category ?? '');
  const itemDesc = text(item.system?.description?.value);
  const isAffItem = category !== 'drug' && (itemTraits.includes('poison') || itemTraits.includes('disease') || itemTraits.includes('curse') || category === 'poison');
  const defaultAffKind = itemTraits.includes('disease') ? 'disease' : itemTraits.includes('curse') ? 'curse' : 'poison';
  const affliction =
    isAffItem && itemDesc
      ? parseAfflictionFromHtml(String(item.name), defaultAffKind, [itemDesc], itemTraits, item._stats?.compendiumSource ?? null, { resolveUuid: resolveUuidName })
      : null;
  const sh = isSpellheart(item);
  const shHostId = sh ? affixedTargetId(item) : null;
  const shHost = shHostId ? all.find((other) => String(other.id) === shHostId) : null;
  const wandBroken = Boolean(item.flags?.lodge?.wandBroken);
  return {
    id: item.id,
    name: item.name,
    img: text(item.img),
    type: item.type,
    quantity: num(item.quantity, 1),
    bulk: bulkText(item.bulk),
    level: num(item.level),
    price: coinsText(item.price?.value) || null,
    carry: ['worn', 'held', 'stowed', 'dropped'].includes(equipped.carryType) ? equipped.carryType : 'worn',
    hands: num(equipped.handsHeld),
    inSlot: Boolean(equipped.inSlot),
    equipped: Boolean(item.isEquipped),
    ...(itemTraits.includes('free-hand') ? { freeHand: true } : {}),
    invested: item.isInvested === null || item.isInvested === undefined ? null : Boolean(item.isInvested),
    identified: item.isIdentified !== false,
    realName: item.isIdentified === false ? String(item._source?.name ?? '') || null : null,
    identify: item.isIdentified === false ? identifyCheck(item) : null,
    usage: { type: String(usage.type ?? 'carried'), hands: num(usage.hands), where: text(usage.where) },
    carryValue: placement.value,
    carryChoices: placement.choices,
    hp: hasHp ? { value: hpVal, max: hpMax, brokenThreshold: num(hp.brokenThreshold), hardness: num(item.hardness ?? item.system?.hardness), broken: Boolean(item.isBroken) || (hpVal > 0 && hpVal <= num(hp.brokenThreshold)), destroyed: hpVal <= 0, repairDc: levelDc(num(item.level), String(item.rarity ?? 'common')) } : null,
    ...(affliction ? { affliction } : {}),
    ...(sh ? { isSpellheart: true, affixedToId: shHost ? String(shHost.id) : null, affixedToName: shHost ? String(shHost.name) : null } : {}),
    ...(wandBroken ? { wandBroken: true, wandRepairDc: levelDc(num(item.level), String(item.rarity ?? 'common')) } : {}),
    gear:gearRow(item,all),
    children: all.filter((child) => child.system?.containerId === item.id || child.flags?.lodge?.gearHost===item.id).map((child) => itemRow(child, all)),
  };
}

function inventoryView(actor: Any): InventoryView | null {
  const inventory = actor.inventory;
  if (!inventory) return null;
  const items: Any[] = inventory.contents ?? [];
  const top = items.filter((item) => !items.some((other) => other.id === (item.flags?.lodge?.gearHost ?? item.system?.containerId)));
  const sorted = [...top].sort((a, b) => num(a.sort) - num(b.sort));
  const sectionOf: Record<string, string> = { weapon: 'weapon', shield: 'weapon', armor: 'armor', equipment: 'equipment', consumable: 'consumable', ammo: 'consumable', treasure: 'treasure', backpack: 'backpack', book: 'equipment' };
  const labels: [string, string][] = [
    ['weapon', 'Оружие и щиты'],
    ['armor', 'Доспехи'],
    ['equipment', 'Снаряжение'],
    ['consumable', 'Расходуемое'],
    ['treasure', 'Ценности'],
    ['backpack', 'Сумки и контейнеры'],
  ];
  const sections = labels
    .map(([type, label]) => ({ type, label, items: sorted.filter((item) => (sectionOf[item.type] ?? 'equipment') === type).map((item) => itemRow(item, items)) }))
    .filter((section) => section.items.length > 0);
  const coins = inventory.coins ?? {};
  const bulk = inventory.bulk;
  const invested = inventory.invested;
  return {
    sections,
    coins: { pp: num(coins.pp), gp: num(coins.gp), sp: num(coins.sp), cp: num(coins.cp) },
    wealth: coinsText(inventory.totalWealth) || '0',
    bulk: { value: bulkText(bulk?.value), encumberedAfter: num(bulk?.encumberedAfter), max: num(bulk?.max), encumbered: Boolean(bulk?.isEncumbered), overMax: Boolean(bulk?.isOverMax) },
    invested: invested ? { value: num(invested.value), max: num(invested.max) } : null,
    hands: { used: handsBusy(items).used, items: handsBusy(items).items, max: HANDS },
  };
}

/** Мастерство персонажа в оружии удара: категория и особые владения из черт (по свойствам предмета). */
function strikeRank(actor: Any, item: Any): number | null {
  if (actor?.type !== 'character' || !item) return null;
  const attacks = actor.system?.proficiencies?.attacks ?? {};
  const category = String(item.category ?? item.system?.category ?? '');
  let rank = num(attacks[category]?.rank);
  let options: Set<string> | null = null;
  try {
    options = new Set<string>(item.getRollOptions?.('item') ?? []);
  } catch {
    options = null;
  }
  if (options) {
    for (const proficiency of Object.values(attacks) as Any[]) {
      if (!proficiency?.definition || typeof proficiency.definition.test !== 'function') continue;
      try {
        if (!proficiency.definition.test(options)) continue;
      } catch {
        continue;
      }
      rank = Math.max(rank, proficiency.sameAs ? num(attacks[proficiency.sameAs]?.rank) : num(proficiency.rank));
    }
  }
  return rank;
}

/** Мастерство в надетом доспехе (или «без доспеха»): учитывает особые владения (например, «Земляной доспех»). */
function armorRankView(actor: Any): { label: string; rank: number; rankLabel: string } | null {
  if (actor?.type !== 'character') return null;
  const armor = actor.wornArmor;
  const category = String(armor?.category ?? 'unarmored');
  const defenses = actor.system?.proficiencies?.defenses ?? {};
  let rank = num(defenses[category]?.rank);
  if (typeof actor.armorClass?.rank === 'number') {
    rank = Math.max(rank, actor.armorClass.rank);
  }
  if (armor) {
    let options: Set<string> | null = null;
    try {
      options = new Set<string>(armor.getRollOptions?.('item') ?? []);
    } catch {
      options = null;
    }
    if (options) {
      for (const prof of Object.values(defenses) as Any[]) {
        if (!prof?.definition || typeof prof.definition.test !== 'function') continue;
        try {
          if (!prof.definition.test(options)) continue;
        } catch {
          continue;
        }
        rank = Math.max(rank, prof.sameAs ? num(defenses[prof.sameAs]?.rank) : num(prof.rank));
      }
    }
  }
  const label = armor ? `${armor.name} (${loc(G.CONFIG.PF2E.armorCategories?.[category] ?? category).toLowerCase()})` : 'Без доспеха';
  return { label, rank, rankLabel: rankLabel(rank) ?? '' };
}

function precisionStateOf(actor: Any): { hasEdge: boolean; hasPrey: boolean; manualOn: boolean; used: number; max: number } {
  const manualOn = actor?.flags?.lodge?.manualPrecision === 'on';
  const hasPrey = (actor?.itemTypes?.effect ?? []).some(
    (entry: Any) =>
      entry.slug === 'effect-hunt-prey' ||
      entry.sourceId === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ' ||
      entry._stats?.compendiumSource === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ',
  );
  const feats: Any[] = actor?.itemTypes?.feat ?? [];
  const hasEdge =
    Boolean(actor?.rollOptions?.all?.['feature:precision']) ||
    feats.some((f: Any) => f.slug === 'precision') ||
    Object.values(actor?.synthetics?.toggles ?? {}).some((dom: Any) =>
      Object.values(dom ?? {}).some((t: Any) => t?.option === 'precision-hunters-edge'),
    );
  const hasMasterful = feats.some((f: Any) => f.slug === 'masterful-hunter' || f.slug === 'masterful-hunter-precision');
  const max = !hasMasterful ? 1 : Number(actor?.level ?? 0) >= 19 ? 3 : 2;
  const combat = G.game?.combat ?? G.game?.combats?.active ?? null;
  const roundKey = combat && combat.started ? `${combat.id}:${Number(combat.round) || 0}` : null;
  const used = roundKey && actor?.flags?.lodge?.precisionHits?.key === roundKey ? Number(actor.flags.lodge.precisionHits.count ?? 0) : 0;
  return { hasEdge, hasPrey, manualOn, used, max };
}

async function strikeViews(actor: Any, problems: string[], ammoMode: AmmoReloadMode = { enabled: false, strict: false }): Promise<StrikeView[]> {
  const result: StrikeView[] = [];
  const prec = precisionStateOf(actor);
  const showPrecision = prec.manualOn || (prec.hasEdge && prec.hasPrey && prec.used < prec.max);
  const rollOpts = {
    options: [
      ...(showPrecision ? ['target:mark:hunted-prey', 'precision-hunters-edge', 'precision-hunters-edge:first-hit'] : []),
      'lodge:sheet-formula',
    ],
  };
  const attacks=(actor.system?.actions??[]).flatMap((base:Any)=>[
    {strike:base,thrown:false},
    ...(base.altUsages??[]).filter((alt:Any)=>alt.item?.isThrown && !alt.item?.isMelee && alt.variants).map((strike:Any)=>({strike,thrown:true}))
  ]);
  for (const {strike,thrown} of attacks) {
    if (strike?.type !== 'strike' && !strike?.variants) continue;
    if (strike.visible === false) continue;
    let damage: string | null = null;
    let critical: string | null = null;
    let damageFormula: string | null = null;
    let criticalFormula: string | null = null;
    try {
      const dmgRoll = await strike.damage?.({ createMessage: false, skipDialog: true, ...rollOpts });
      if (dmgRoll && typeof dmgRoll === 'object' && 'formula' in dmgRoll) {
        damage = text(dmgRoll.formula);
        damageFormula = text((dmgRoll.instances ?? []).map((inst: Any) => inst?.head?.formula ?? inst?.formula).filter(Boolean).join(' + '));
      } else {
        damage = text(typeof dmgRoll === 'string' ? dmgRoll : await strike.damage?.({ getFormula: true, ...rollOpts }));
      }
      const critRoll = await strike.critical?.({ createMessage: false, skipDialog: true, ...rollOpts });
      if (critRoll && typeof critRoll === 'object' && 'formula' in critRoll) {
        critical = text(critRoll.formula);
        criticalFormula = text((critRoll.instances ?? []).map((inst: Any) => inst?.head?.formula ?? inst?.formula).filter(Boolean).join(' + '));
      } else {
        critical = text(typeof critRoll === 'string' ? critRoll : await strike.critical?.({ getFormula: true, ...rollOpts }));
      }
    } catch (error) {
      problems.push(`урон атаки «${strike.label}»: ${(error as Error).message}`);
    }
    const item = strike.item;
    const traits = [...(strike.traits ?? []), ...(strike.weaponTraits ?? [])];
    const rawRange = item?.range?.increment ?? item?.system?.range;
    const traitRange = traits
      .map((trait: Any) => /^range(?:-increment)?-(\d+)$/.exec(String(trait?.name ?? trait?.slug ?? trait ?? '')))
      .find((match) => match);
    const range = typeof rawRange === 'number' && rawRange > 0 ? rawRange : traitRange ? Number(traitRange[1]) : null;
    result.push({
      slug: String(strike.slug ?? '')+(thrown?'--thrown':''),
      itemId: item?.id ?? null,
      label: (thrown?'Бросок · ':'')+String(strike.label ?? item?.name ?? ''),
      gearLabels:strikeBadges(item,actor),fallen:Boolean(actor.items.get(item?.id)?.flags?.lodge?.fallen),
      img: text(item?.img ?? strike.imageUrl),
      ready: strike.ready !== false,
      melee: item?.isMelee ?? !String(strike.attackRollType ?? '').includes('Ranged'),
      traits: traits
        .map((trait: Any) => ({ slug: String(trait.name ?? trait.slug ?? ''), label: loc(trait.label ?? trait.name), description: null }))
        .filter((trait) => !isClassTraitSlug(trait.slug)),
      variants: (strike.variants ?? []).map((variant: Any) => String(variant.label ?? '')),
      damage,
      critical,
      ...(damageFormula ? { damageFormula } : {}),
      ...(criticalFormula ? { criticalFormula } : {}),
      range,
      breakdown: String(strike.breakdown ?? ''),
      effects: (strike.additionalEffects ?? []).map((effect: Any) => String(effect.label ?? effect.tag ?? '')),
      ...(() => {
        const rank = strikeRank(actor, item);
        return { rank, rankLabel: rank === null ? null : rankLabel(rank) };
      })(),
      ...(() => {
        if (!item) return {};
        if (isAlchemicalBomb(item)) {
          const qty = Math.max(0, Math.trunc(num(item.quantity ?? item.system?.quantity, 1)));
          return { isBomb: true, quantity: qty, ...(qty <= 0 ? { outOfStock: true } : {}) };
        }
        const ammoControl = weaponAmmoControl(actor, item, ammoMode);
        return ammoControl ? { ammoControl } : {};
      })(),
    });
  }
  return result;
}

function buildNpcFormulaContext(actor: Any, item?: Any): FormulaContext {
  const actorLevel = Math.max(1, Number(actor?.level ?? actor?.system?.details?.level?.value ?? 1) || 1);
  const itemLevel = Math.max(1, Number(item?.level ?? item?.system?.level?.value ?? actorLevel) || actorLevel);
  const abilities: Record<string, number> = {};
  for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
    const mod = actor?.system?.abilities?.[ab]?.mod;
    if (typeof mod === 'number' && Number.isFinite(mod)) abilities[ab] = mod;
  }
  const dcs: Record<string, number> = {};
  for (const entry of actor?.itemTypes?.spellcastingEntry ?? []) {
    const dc = Number(entry?.statistic?.dc?.value ?? entry?.system?.spelldc?.dc);
    if (Number.isFinite(dc) && dc > 0) {
      dcs['spell'] = dc;
      dcs['class-spell'] = dc;
      break;
    }
  }
  return {
    level: actorLevel,
    fromActor: true,
    itemLevel,
    rank: item?.system?.location?.heightenedLevel ?? itemLevel,
    abilities,
    dcs,
  };
}

function expandNpcHtml(actor: Any, raw: string, item?: Any): string {
  if (!raw) return raw;
  const localized = expandLocalizeTags(raw, (key) => {
    const val = G.game?.i18n?.localize?.(key);
    return typeof val === 'string' && val !== key ? val : undefined;
  });
  return resolveActorFormulas(localized, buildNpcFormulaContext(actor, item));
}

function actionViews(actor: Any): SheetView['actions'] {
  const result: SheetView['actions'] = { encounter: [], exploration: [], downtime: [], passive: [] };
  const isNpcOrHazard = actor.type === 'npc' || actor.type === 'hazard';
  const showDesc = isNpcOrHazard || actor.type === 'familiar';
  const recharges = isNpcOrHazard ? readAbilityRecharges(actor) : {};
  const items: Any[] = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? []).filter((feat: Any) => feat.actionCost)];
  for (const item of items.sort((a, b) => num(a.sort) - num(b.sort))) {
    const traits: string[] = item.system?.traits?.value ?? [];
    const frequency = item.system?.frequency;
    const rawDesc = text(item.system?.description?.value);
    const desc = showDesc && rawDesc ? expandNpcHtml(actor, rawDesc, item) : rawDesc;
    const affliction =
      isNpcOrHazard && desc
        ? parseAfflictionFromHtml(String(item.name), null, [desc], traits, item._stats?.compendiumSource ?? null, { resolveUuid: resolveUuidName })
        : null;
    const rechargeFormula = isNpcOrHazard ? parseAbilityRechargeFormula(item) : null;
    const rechargeState = recharges[item.id];
    const recharge: AbilityRechargeView | null =
      rechargeFormula || rechargeState
        ? { formula: rechargeFormula ?? rechargeState?.formula ?? '1d4', remaining: rechargeState?.remaining ?? 0 }
        : null;
    const resolvedEffect = resolveActionEffect(actor, item);
    const hasRolls = actionHasInlineRolls(item);
    const slug = String(item.slug ?? item.system?.slug ?? '').toLowerCase();
    const specialAction: ActionView['specialAction'] =
      slug === 'battle-medicine'
        ? 'battle-medicine'
        : slug === 'bon-mot'
          ? 'bon-mot'
          : slug === 'dirty-trick'
            ? 'dirty-trick'
            : slug === 'overdrive'
              ? 'inventor-overdrive'
              : slug === 'explode'
                ? 'inventor-explode'
                : undefined;
    const isUnstable = traits.includes('unstable') || Boolean(item.traits?.has?.('unstable'));
    const view: ActionView = {
      id: item.id,
      name: item.name,
      img: text(item.img),
      glyph: actionGlyph(item),
      traits: traitViews(traits).filter((trait) => !isClassTraitSlug(trait.slug)),
      frequency: frequencyText(item),
      category: text(item.system?.category),
      selfEffect: resolvedEffect?.label ?? null,
      ...(hasRolls ? { hasRolls: true } : {}),
      exhausted: Boolean(frequency?.max && num(frequency.value) <= 0),
      ...(showDesc ? { description: desc } : {}),
      ...(affliction ? { affliction } : {}),
      ...(specialAction ? { specialAction } : {}),
      ...(isUnstable ? { unstable: true } : {}),
      ...(recharge ? { recharge } : {}),
    };
    if (traits.includes('downtime')) result.downtime.push(view);
    else if (traits.includes('exploration')) result.exploration.push(view);
    else if (view.glyph) result.encounter.push(view);
    else result.passive.push(view);
  }
  return result;
}

function hasBuiltEffect(actor: Any, slug: string, uuid: string): boolean {
  return (actor.itemTypes?.effect ?? []).some(
    (effect: Any) => effect.slug === slug || effect.sourceId === uuid || effect._stats?.compendiumSource === uuid,
  );
}

function toggleViews(actor: Any): ToggleView[] {
  const result: ToggleView[] = [];
  const prec = precisionStateOf(actor);
  const managedLightToggles = lightToggleOptionsOf(actor);
  for (const domain of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
    for (const toggle of Object.values(domain) as Any[]) {
      if (!toggle) continue;
      const isAlways = Boolean(toggle.alwaysActive);
      const hasMultiSuboptions = Array.isArray(toggle.suboptions) && toggle.suboptions.length > 1;
      if (isAlways && !hasMultiSuboptions) continue;
      if (toggle.itemId) {
        const srcItem = actor.items?.get?.(toggle.itemId);
        if (srcItem && srcItem.isIdentified === false) continue;
      }
      const option = String(toggle.option);
      if (toggle.itemId && managedLightToggles.has(`${toggle.itemId}:${option}`)) continue;
      const pairedToggle = option === 'precision-hunters-edge' || option === 'finisher';
      const checked = option === 'precision-hunters-edge' ? prec.manualOn : Boolean(toggle.checked);
      let label = loc(toggle.label);
      if (option === 'precision-hunters-edge') {
        if (prec.manualOn) {
          label = 'Меткость (вручную)';
        } else if (prec.hasPrey) {
          const ready = prec.used < prec.max;
          label = ready
            ? prec.max > 1
              ? `Меткость · авто (${prec.used}/${prec.max})`
              : 'Меткость · авто (готова)'
            : prec.max > 1
              ? `Меткость · авто (${prec.used}/${prec.max}, исп.)`
              : 'Меткость · авто (исп. в раунде)';
        } else {
          label = 'Меткость (авто по добыче)';
        }
      }
      const oneShot = classifyOneShotToggle(actor, toggle);
      result.push({
        domain: String(toggle.domain),
        option,
        itemId: toggle.itemId ?? null,
        label: translateToggleLabel(label),
        checked,
        enabled: pairedToggle ? true : toggle.enabled !== false,
        suboptions: (toggle.suboptions ?? []).map((suboption: Any) => ({
          value: String(suboption.value),
          label: translateToggleLabel(loc(suboption.label)),
          selected: Boolean(suboption.selected),
        })),
        ...(isAlways ? { alwaysActive: true } : {}),
        ...(oneShot ? { oneShot } : {}),
      });
    }
  }
  if (actor?.type === 'character') {
    const panacheFull = hasBuiltEffect(actor, 'effect-panache', 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj');
    const panacheTemp = hasBuiltEffect(actor, 'effect-panache-temporary', 'Compendium.pf2e.feat-effects.Item.paKKHPds77fq5VTH');
    const hasPanache =
      actor.class?.slug === 'swashbuckler' ||
      (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'panache' || f.slug === 'swashbuckler-dedication') ||
      (actor.itemTypes?.action ?? []).some((a: Any) => a.slug === 'panache') ||
      result.some((t) => t.option === 'finisher') ||
      panacheFull ||
      panacheTemp;
    if (hasPanache && !result.some((t) => t.domain === 'lodge' && t.option === 'panache')) {
      result.unshift({
        domain: 'lodge',
        option: 'panache',
        itemId: null,
        label: 'Кураж',
        checked: panacheFull || panacheTemp,
        enabled: true,
        ...(panacheTemp ? { detail: 'до конца след. хода' } : {}),
        suboptions: [],
      });
    }
  }
  return result;
}

async function spellcastingView(actor: Any, problems: string[]): Promise<SheetView['spellcasting']> {
  const entries: SpellEntryView[] = [];
  const collections: Any[] = actor.spellcasting?.contents ?? [];
  for (const entry of collections) {
    try {
      const data = await entry.getSheetData?.();
      if (!data) continue;
      // Свитки и палочки система показывает отдельными «записями» — у нас они в списке предметов (items).
      if (data.category === 'items') continue;
      const groups = await Promise.all(
        (data.groups ?? []).map(async (group: Any) => ({
          id: String(group.id),
          label: loc(group.label ?? ''),
          rank: group.id === 'cantrips' ? 0 : num(group.number ?? group.id),
          uses: group.uses ? { value: num(group.uses.value), max: num(group.uses.max) } : null,
          spells: await Promise.all(
            (group.active ?? []).map(async (slot: Any): Promise<SpellView | null> => {
              const spell = slot?.spell;
              if (!spell) return null;
              const time = String(spell.system?.time?.value ?? '');
              const spellTraits: string[] = spell.system?.traits?.value ?? [];
              const defense = spell.system?.defense?.save;
              const overlaySave =
                defense?.statistic
                  ? defense
                  : (Object.values(spell.system?.overlays ?? {}) as Any[]).find((ov) => ov?.system?.defense?.save?.statistic)?.system?.defense?.save;
              const dc = typeof data.statistic?.dc?.value === 'number' ? data.statistic.dc.value : (entry.statistic?.dc?.value ?? null);
              const castRank = Math.max(1, num(slot.castRank || (spell.isCantrip || group.id === 'cantrips' ? spell.rank : group.number || Number(group.id)) || spell.rank || spell.baseRank, 1));
              const variants = await spellVariantsOf(spell, castRank, false);
              const ranked = spell.loadVariant?.({ castRank }) ?? spell;
              const area = ranked.system?.area;
              const hasVariantDamage = variants.some((variant) => variant.hasDamage);
              const isRangeTime = /^[123]\s*(?:or|to)\s*[123]$/i.test(time.trim());
              const glyph = /^[123]$/.test(time)
                ? time
                : time === 'reaction'
                  ? 'R'
                  : time === 'free'
                    ? 'F'
                    : isRangeTime
                      ? time.replace(/\s*(?:or|to)\s*/i, '–')
                      : null;
              const mech = resolveSpellMechanics(spell, castRank);
              const hasDirectEffect = Boolean(
                hasEffectLink(spell.system?.description?.value) ||
                mech.directEffects.effectUuids.length ||
                mech.directEffects.syntheticEffect ||
                mech.directEffects.tempHp ||
                mech.directEffects.conjuredShield,
              );
              return {
                id: spell.id,
                slug: text(spell.slug ?? spell.system?.slug) || null,
                name: spell.name,
                img: text(spell.img),
                rank: castRank,
                glyph,
                expended: Boolean(slot.expended),
                signature: Boolean(slot.signature),
                uses: slot.uses ? { value: num(slot.uses.value), max: num(slot.uses.max) } : null,
                attack: spellTraits.includes('attack') || spell.system?.defense?.passive?.statistic === 'ac',
                targetsAc: spellTraits.includes('attack') || spell.system?.defense?.passive?.statistic === 'ac',
                damage: Object.keys(spell.system?.damage ?? {}).length > 0 || hasVariantDamage,
                damageKind: spellDamageKindOf(spell),
                save: overlaySave?.statistic ? { statistic: String(overlaySave.statistic), basic: Boolean(overlaySave.basic), dc } : null,
                area: area?.type ? `${AREA_LABELS[String(area.type)] ?? String(area.type)} ${area.value ?? ''} фт`.trim() : null,
                areaShape: areaShapeOf(area),
                range: rangeFeet(ranked.system?.range),
                effect: hasEffectLink(spell.system?.description?.value),
                areaEffect: areaEffectOf(spell),
                cantrip: Boolean(spell.isCantrip),
                sustained: Boolean(spell.system?.duration?.sustained),
                ...(detectExpandingAuraSpell(spell) ? { expandableAura: true } : {}),
                ...(mech.counteract ? { counteract: true } : {}),
                baseRank: num(spell.baseRank ?? spell.system?.level?.value, 1),
                ...(mech.maxTargets ? { maxTargets: mech.maxTargets } : {}),
                ...(variants.length ? { variants } : {}),
                summon: mech.summon,
                castChannel: mech.castChannel,
                ...(hasDirectEffect ? { hasDirectEffect: true } : {}),
                ...(mech.choices.length || mech.directEffects.effectSelection === 'choose-one' ? { hasChoices: true } : {}),
                ...(mech.incarnate ? { isIncarnate: true } : {}),
                ...(mech.tabletopHint ? { tabletopHint: mech.tabletopHint } : {}),
                auditStatus: mech.auditStatus,
              };
            }),
          ),
        })),
      );
      // Пустые ритуалы и пустые записи не показываем.
      if (!groups.some((group: Any) => group.spells.length > 0) && data.category === 'ritual') continue;
      // Ряды без заклинаний и без ячеек — заглушки системы (у «Божественной силы» — «Чары» и 1–3 ранг
      // при «Исцелении» в 4-м): не показываем . Пустая ячейка подготовки остаётся.
      const shown = groups.filter((group: Any) => group.spells.some((spell: Any) => spell) || (group.uses?.max ?? 0) > 0);
      groups.length = 0;
      groups.push(...shown);
      const isFont = isFontEntry(entry) || /^Божественный источник|^Divine Font/i.test(String(data.name ?? entry.name ?? ''));
      const versatileFont = isFont && hasVersatileFont(actor);
      entries.push({
        id: String(data.id ?? entry.id),
        name: String(data.name ?? entry.name ?? ''),
        tradition: data.tradition ? loc(G.CONFIG.PF2E.magicTraditions?.[data.tradition] ?? data.tradition) : null,
        category: String(data.category ?? ''),
        ...(isFont ? { font: true } : {}),
        ...(versatileFont ? { versatileFont: true } : {}),
        attack: typeof data.statistic?.check?.mod === 'number' ? data.statistic.check.mod : (entry.statistic?.check?.mod ?? null),
        dc: typeof data.statistic?.dc?.value === 'number' ? data.statistic.dc.value : (entry.statistic?.dc?.value ?? null),
        groups,
      });
    } catch (error) {
      problems.push(`заклинания «${entry?.name ?? ''}»: ${(error as Error).message}`);
    }
  }
  const focus = actor.system?.resources?.focus;
  let items: ItemCastingView[] = [];
  try {
    items = await itemCastingViewAsync(actor);
  } catch (error) {
    try {
      items = itemCastingView(actor);
    } catch {
      problems.push(`предметы с заклинаниями: ${(error as Error).message}`);
    }
  }
  return { entries, focus: focus && num(focus.max) > 0 ? { value: num(focus.value), max: num(focus.max) } : null, items };
}

function featSlot(slot: Any): FeatSlotView {
  return {
    label: slot?.label !== undefined && slot?.label !== null ? String(slot.label) : slot?.level ? String(slot.level) : null,
    feat: slot?.feat ? itemBrief(slot.feat) : null,
    children: (slot?.children ?? []).map((child: Any) => featSlot(child)),
  };
}

function featViews(actor: Any): SheetView['feats'] {
  const groups: SheetView['feats'] = [];
  const collection = actor.feats;
  if (!collection) return groups;
  for (const group of collection.contents ?? [...collection.values()]) {
    const slots = (group.feats ?? []).map((slot: Any) => featSlot(slot));
    if (!slots.length) continue;
    groups.push({ id: String(group.id), label: loc(group.label ?? group.id), slots });
  }
  const bonus = collection.bonus ?? collection.unorganized;
  if (bonus?.feats?.length && !groups.some((group) => group.id === String(bonus.id))) {
    groups.push({ id: String(bonus.id ?? 'bonus'), label: loc(bonus.label ?? 'PF2E.FeatBonusHeader'), slots: bonus.feats.map((slot: Any) => featSlot(slot)) });
  }
  return groups;
}

function effectViews(actor: Any): EffectView[] {
  const result: EffectView[] = [];
  for (const condition of actor.conditions?.active ?? []) {
    result.push({
      id: condition.id,
      slug: condition.slug ?? null,
      uuid: condition.sourceId ?? condition._stats?.compendiumSource ?? null,
      name: condition.name,
      img: text(condition.img),
      value: typeof condition.value === 'number' ? condition.value : null,
      // Состояние, которое система вешает сама на время подготовки (например, «Перегружен» от веса), не снять.
      locked: Boolean(condition.isLocked) || !actor.items?.has?.(condition.id),
      custom: false,
      remaining: null,
      expired: false,
      kind: 'condition',
    });
  }
  for (const effect of [...(actor.itemTypes?.effect ?? []), ...(actor.itemTypes?.affliction ?? [])]) {
    if (effect.flags?.lodge?.afflictionEffectId) continue;
    const badge = effect.badge;
    const duration = effect.system?.duration;
    const remaining = effect.remainingDuration;
    let left: string | null = null;
    if (effect.flags?.lodge?.untilDailyPrep === true) left = 'до подг.';
    else if (duration?.unit === 'unlimited') left = 'без ограничения';
    else if (duration?.unit === 'encounter') left = 'до конца боя';
    else if (remaining && !remaining.expired && typeof remaining.remaining === 'number' && Number.isFinite(remaining.remaining)) {
      const seconds = remaining.remaining;
      left = seconds >= 86400 ? `${Math.round(seconds / 86400)} дн.` : seconds >= 3600 ? `${Math.round(seconds / 3600)} ч.` : seconds >= 60 ? `${Math.round(seconds / 60)} мин.` : `${Math.max(1, Math.round(seconds / 6))} раунд.`;
    }
    const effectUuid = effect.sourceId ?? effect._stats?.compendiumSource ?? null;
    const hasCustomRules =
      effect.type === 'effect' &&
      (effect.flags?.lodge?.customEffect === true ||
        (!effectUuid &&
          Array.isArray(effect.system?.rules) &&
          effect.system.rules.some((rule: Any) => rule?.key === 'FlatModifier') &&
          !String(effect.system?.description?.value ?? '').trim()));
    const isHuntPreyEffect =
      effect.slug === 'effect-hunt-prey' ||
      effectUuid === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ';
    const preyId = isHuntPreyEffect && Array.isArray(effect.flags?.lodge?.huntedPreyTargetIds)
      ? String(effect.flags.lodge.huntedPreyTargetIds[0] ?? '')
      : '';
    const preyActor = preyId ? G.game?.actors?.get?.(preyId) : null;
    const effectName = preyActor?.name ? `${effect.name}: ${preyActor.name}` : effect.name;
    result.push({
      id: effect.id,
      slug: effect.slug ?? null,
      uuid: effectUuid,
      name: effectName,
      img: text(effect.img),
      ...(preyId ? { targetIds: [preyId] } : {}),
      value: typeof badge?.value === 'number' ? badge.value : null,
      locked: false,
      custom: hasCustomRules,
      remaining: left,
      expired: Boolean(effect.isExpired),
      kind: effect.type === 'affliction' ? 'affliction' : 'effect',
    });
  }
  for (const s of secretStealthSummaries(actor)) {
    result.push({
      id: s.id,
      slug: `secret-${s.state}`,
      uuid: null,
      name: s.name,
      img: s.state === 'undetected' ? 'systems/pf2e/icons/conditions-2/status_undetected.webp' : 'systems/pf2e/icons/conditions-2/status_hidden.webp',
      value: null,
      locked: false,
      custom: false,
      remaining: 'тайно',
      expired: false,
      gmOnly: true,
      kind: 'effect',
    });
  }
  return result;
}

function iwrLabels(list: Any): string[] {
  if (!Array.isArray(list)) return [];
  return list.map((entry) => {
    const label = text(entry?.label);
    if (label) return label;
    return `${entry?.type ?? ''}${typeof entry?.value === 'number' ? ` ${entry.value}` : ''}`;
  });
}

function counter(actor: Any, slug: string): { value: number; max: number } | null {
  const data = actor.system?.attributes?.[slug];
  if (!data || typeof data !== 'object') return null;
  return { value: num(data.value), max: num(data.max, slug === 'dying' ? 4 : 3) };
}

/** Какие атрибуты имеют половинчатое повышение (при достижении +4 одно повышение остаётся в запасе до второго). */
export function partialBoosts(actor: Any): Set<string> {
  if (actor?.type !== 'character') return new Set();
  const build = actor.system?.build?.attributes;
  if (!build || build.manual) return new Set();
  const slugs = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
  const mod: Record<string, number> = Object.fromEntries(slugs.map((slug) => [slug, 0]));
  const partial: Record<string, boolean> = Object.fromEntries(slugs.map((slug) => [slug, false]));
  for (const flaw of (Array.isArray(build.flaws?.ancestry) ? build.flaws.ancestry : []) as unknown[]) {
    if (typeof flaw === 'string' && flaw in mod) mod[flaw]!--;
  }
  const boosts = build.boosts ?? {};
  const level = num(actor.level, 1);
  const lists: unknown[][] = [
    Array.isArray(boosts.ancestry) ? boosts.ancestry : [],
    Array.isArray(boosts.background) ? boosts.background : [],
    typeof boosts.class === 'string' && boosts.class ? [boosts.class] : [],
    ...[1, 5, 10, 15, 20].filter((lv) => lv <= level).map((lv) => (Array.isArray(boosts[lv]) ? boosts[lv] : [])),
  ];
  for (const list of lists) {
    for (const slug of list) {
      if (typeof slug !== 'string' || !(slug in mod)) continue;
      if (mod[slug]! < 4) mod[slug]!++;
      else if (!partial[slug]) partial[slug] = true;
      else {
        mod[slug]!++;
        partial[slug] = false;
      }
    }
  }
  return new Set(slugs.filter((slug) => partial[slug]));
}

/** Собирает вид листа. section — что именно не удалось собрать, складывается в problems. */
export async function buildSheetView(actor: Any, opts: { ammoMode?: AmmoReloadMode } = {}): Promise<SheetView> {
  const problems: string[] = [];
  viewActor = actor;
  const system = actor.system ?? {};
  const attributes = system.attributes ?? {};
  const details = system.details ?? {};
  const safe =<T>(label: string, fallback: T, build: () => T): T => {
    try {
      return build();
    } catch (error) {
      problems.push(`${label}: ${(error as Error).message}`);
      return fallback;
    }
  };
  const isCharacter = actor.type === 'character';
  const isCreature = isCharacter || actor.type === 'npc' || actor.type === 'familiar';

  const lines: SheetView['lines'] = safe('заголовок', [], () => {
    const out: SheetView['lines'] = [];
    if (isCharacter) {
      const ancestry = [actor.ancestry?.name, actor.heritage?.name].filter(Boolean).join(' · ');
      if (ancestry) out.push({ label: 'Родословная', value: ancestry });
      if (actor.background) out.push({ label: 'Предыстория', value: actor.background.name });
      if (actor.class) out.push({ label: 'Класс', value: actor.class.name });
      if (actor.deity) out.push({ label: 'Божество', value: actor.deity.name });
    } else if (text(details.blurb)) {
      out.push({ label: '', value: details.blurb });
    }
    const source = text(details.publication?.title);
    if (source && !isCharacter) out.push({ label: 'Источник', value: source });
    return out;
  });

  const hpData = attributes.hp;
  const compLink = companionLinkOf(actor);
  const allActors: Any[] = (globalThis as Any).game?.actors?.contents ?? [];
  const view: SheetView = {
    id: actor.id,
    type: actor.type,
    name: actor.name,
    img: text(actor.img),
    level: num(actor.level ?? details.level?.value),
    masterId: compLink?.masterId ?? null,
    companionKind: compLink?.kind ?? null,
    ...(compLink?.kind === 'eidolon' ? { manifested: compLink.manifested !== false } : {}),
    companions: listMasterCompanions(allActors, actor.id),
    traits: safe('признаки', [], () => traitViews(system.traits?.value, { ...G.CONFIG.PF2E.creatureTraits, ...G.CONFIG.PF2E.hazardTraits })),
    size: safe('размер', null, () => (system.traits?.size?.value ? loc(G.CONFIG.PF2E.actorSizes?.[system.traits.size.value] ?? system.traits.size.value) : null)),
    rarity: text(system.traits?.rarity),
    rarityLabel: safe('редкость', null, () => (text(system.traits?.rarity) ? loc(G.CONFIG.PF2E.rarityTraits?.[system.traits.rarity] ?? system.traits.rarity) : null)),
    lines,
    alliance: actor.alliance ?? null,
    adjustment: actor.isElite ? 'elite' : actor.isWeak ? 'weak' : null,
    xp: isCharacter && details.xp ? { value: num(details.xp.value), max: num(details.xp.max, 1000) } : null,
    heroPoints: !compLink && isCharacter && system.resources?.heroPoints
      ? (() => {
          const max = Math.max(1, num(system.resources.heroPoints.max, 3));
          const value = Math.max(0, Math.min(max, num(system.resources.heroPoints.value)));
          const permanent = Math.max(0, Math.min(value, Math.trunc(Number(actor.flags?.lodge?.heroPointsPermanent ?? 0) || 0)));
          return { value, max, permanent };
        })()
      : null,
    hp: hpData && typeof hpData.max === 'number' ? { value: num(hpData.value), max: num(hpData.max), temp: num(hpData.temp), breakdown: String(hpData.breakdown ?? ''), details: text(hpData.details) } : null,
    hardness: typeof attributes.hardness === 'number' && (attributes.hardness > 0 || actor.type === 'hazard') ? attributes.hardness : null,
    dying: isCharacter ? counter(actor, 'dying') : null,
    wounded: isCharacter ? counter(actor, 'wounded') : null,
    doomed: isCharacter ? counter(actor, 'doomed') : null,
    ac: safe('КБ', null, () => (attributes.ac && typeof attributes.ac.value === 'number' ? { ...statView({ ...attributes.ac, totalModifier: attributes.ac.value, dc: attributes.ac.value }, 'ac', 'PF2E.ArmorClassLabel'), details: text(attributes.ac.details), armor: armorRankView(actor) } : null)),
    shield: safe('щит', null, () => {
      const shield = attributes.shield;
      if (!shield?.itemId) return null;
      const item = actor.items?.get?.(shield.itemId);
      const hpVal = num(shield.hp?.value);
      const identified = !item || item.isIdentified !== false;
      return {
        itemId: shield.itemId,
        name: loc(shield.name),
        ac: num(shield.ac),
        hardness: num(shield.hardness),
        hp: { value: hpVal, max: num(shield.hp?.max) },
        brokenThreshold: num(shield.brokenThreshold),
        raised: Boolean(shield.raised),
        broken: Boolean(shield.broken) && hpVal > 0,
        destroyed: hpVal <= 0,
        repairDc: levelDc(num(item?.level), String(item?.rarity ?? 'common')),
        ...(identified ? {} : { identified: false }),
      };
    }),
    perception: safe('Восприятие', null, () => {
      const perception = system.perception;
      if (!perception || actor.type === 'hazard') return null;
      const senses: string[] = (actor.perception?.senses?.contents ?? perception.senses ?? []).map((sense: Any) => text(sense.label) ?? String(sense.type ?? '')).filter(Boolean);
      return { ...statView(perception, 'perception', 'PF2E.PerceptionLabel'), senses, details: text(perception.details) };
    }),
    initiative: safe('инициатива', null, () => {
      const statistic = actor.initiative?.statistic;
      if (!statistic) return null;
      return { label: String(statistic.label ?? ''), value: num(statistic.mod ?? statistic.check?.mod) };
    }),
    saves: safe('спасброски', [], () =>
      ['fortitude', 'reflex', 'will']
        .filter((slug) => system.saves?.[slug] && (typeof system.saves[slug].value === 'number' || typeof system.saves[slug].totalModifier === 'number') && !(actor.type === 'hazard' && !system.saves[slug].value))
        .map((slug) => ({ ...statView(system.saves[slug], slug, G.CONFIG.PF2E.saves?.[slug]), note: text(system.saves[slug].saveDetail) })),
    ),
    savesNote: text(attributes.allSaves?.value),
    abilities: safe('атрибуты', [], () => {
      if (!isCreature || !system.abilities) return [];
      const partials = partialBoosts(actor);
      return ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((slug) => ({
        slug,
        label: loc(`PF2E.Ability${slug[0]!.toUpperCase()}${slug.slice(1)}`),
        short: loc(`PF2E.AbilityId.${slug}`),
        mod: num(system.abilities[slug]?.mod),
        key: isCharacter && details.keyability?.value === slug,
        partial: partials.has(slug),
      }));
    }),
    skills: safe('навыки', [], () =>
      Object.entries(system.skills ?? {})
        .filter(([, skill]: [string, Any]) => Boolean(skill) && (actor.type === 'npc' || skill.visible !== false))
        .map(([slug, skill]: [string, Any]) => ({
          ...statView(skill, slug),
          trained: isCharacter ? num(skill.rank) > 0 : Boolean(skill.visible !== false || skill.lore || actor.skills?.[slug]?.proficient),
          note: text(skill.note),
        }))
        .sort((a, b) => Number(a.lore) - Number(b.lore) || a.label.localeCompare(b.label, 'ru')),
    ),
    speeds: safe('скорость', [], () => {
      const speeds = system.movement?.speeds;
      if (speeds) {
        return Object.values(speeds)
          .filter((speed: Any) => speed && typeof speed.value === 'number' && speed.type !== 'travel')
          .map((speed: Any) => ({ type: String(speed.type), label: String(speed.label ?? speed.type), value: speed.value, breakdown: String(speed.breakdown ?? '') }));
      }
      const speed = attributes.speed;
      if (!speed) return [];
      const clampSpeed = (rawBase: unknown, totalVal: unknown): number => {
        const total = num(totalVal);
        const base = typeof rawBase === 'number' ? rawBase : total;
        return base > 0 ? Math.max(5, total) : 0;
      };
      const main = typeof (speed.total ?? speed.value) === 'number' ? [{ type: 'land', label: loc('PF2E.Actor.Speed.Type.Land'), value: clampSpeed(speed.value, speed.total ?? speed.value), breakdown: String(speed.breakdown ?? '') }] : [];
      return [...main, ...(speed.otherSpeeds ?? []).map((other: Any) => ({ type: String(other.type), label: String(other.label ?? other.type), value: clampSpeed(other.value, other.total ?? other.value), breakdown: String(other.breakdown ?? '') }))];
    }),
    speedNote: text(attributes.speed?.details),
    languages: safe('языки', [], () => (details.languages?.value ?? []).map((slug: string) => loc(G.CONFIG.PF2E.languages?.[slug] ?? slug))),
    languagesNote: text(details.languages?.details),
    immunities: safe('иммунитеты', [], () => iwrLabels(attributes.immunities)),
    weaknesses: safe('слабости', [], () => iwrLabels(attributes.weaknesses)),
    resistances: safe('сопротивления', [], () => iwrLabels(attributes.resistances)),
    classDCs: safe('КС класса', [], () =>
      Object.entries(system.proficiencies?.classDCs ?? {}).map(([slug, data]: [string, Any]) => ({ ...statView(data, slug), value: num(data.totalModifier), dc: num(data.value ?? data.dc) })),
    ),
    proficiencies: safe('владения', [], () => {
      const out: SheetView['proficiencies'] = [];
      const add = (group: 'attack' | 'defense', entries: Any, labels: Any): void => {
        for (const [slug, data] of Object.entries(entries ?? {}) as [string, Any][]) {
          if (!data || data.visible === false) continue;
          // Доспехи для животных без владения только засоряют список.
          if (slug.endsWith('-barding') && !num(data.rank)) continue;
          const label = data.label ? loc(data.label) : labels?.[slug] ? loc(labels[slug]) : slug;
          // Бонус владения числом : 2 × ранг + уровень, без обучения — 0.
          const rank = num(data.rank);
          out.push({ group, label, rank, rankLabel: rankLabel(rank) ?? '', value: typeof data.value === 'number' ? data.value : rank > 0 ? rank * 2 + num(actor.level) : 0 });
        }
      };
      add('attack', system.proficiencies?.attacks, G.CONFIG.PF2E.weaponCategories);
      add('defense', system.proficiencies?.defenses, G.CONFIG.PF2E.armorCategories);
      const spellcasting = system.proficiencies?.spellcasting;
      // Колдовство — тоже бонус владения числом: 2 × ранг + уровень; к атаке добавится атрибут.
      if (spellcasting && num(spellcasting.rank) > 0) out.push({ group: 'spell', label: 'Колдовство', rank: num(spellcasting.rank), rankLabel: rankLabel(num(spellcasting.rank)) ?? '', value: num(spellcasting.rank) * 2 + num(actor.level) });
      return out;
    }),
    strikes: [],
    actions: safe('действия', { encounter: [], exploration: [], downtime: [], passive: [] }, () => actionViews(actor)),
    itemActivations: safe('активации', [], () => actorActivations(actor)),
    toggles: safe('переключатели', [], () => toggleViews(actor)),
    inventory: safe('инвентарь', null, () => inventoryView(actor)),
    spellcasting: { entries: [], focus: null, items: [] },
    feats: safe('черты', [], () => (isCharacter ? featViews(actor) : [])),
    effects: safe('эффекты', [], () => effectViews(actor)),
    afflictions: safe('недуги', [], () => afflictionViews(actor, Number((globalThis as Any).game?.time?.worldTime) || 0)),
    sustainedSpells: safe('поддержание', [], () => sustainedSpellViews(actor, Number((globalThis as Any).game?.time?.worldTime) || 0)),
    recallKnowledge: actor.type === 'npc' ? safe('вспомнить знания', null, () => creatureRecallKnowledge(actor)) : null,
    texts: safe('тексты', [], () => {
      const out: SheetView['texts'] = [];
      const push = (id: string, label: string, html: Any, gm = false): void => {
        if (text(html)) out.push({ id, label, html, gm });
      };
      if (isCharacter) {
        const bio = details.biography ?? {};
        push('appearance', 'Внешность', bio.appearance);
        push('backstory', 'Предыстория', bio.backstory);
        push('attitude', 'Характер', bio.attitude);
        push('beliefs', 'Убеждения', bio.beliefs);
        push('likes', 'Нравится', bio.likes);
        push('dislikes', 'Не нравится', bio.dislikes);
        push('catchphrases', 'Любимые фразы', bio.catchphrases);
        push('allies', 'Союзники', bio.allies);
        push('enemies', 'Враги', bio.enemies);
        push('organizations', 'Организации', bio.organizations);
        push('campaignNotes', 'Заметки кампании', bio.campaignNotes);
      } else {
        const exp = (val: Any): string | null => {
          const s = text(val);
          return s ? expandNpcHtml(actor, s) : null;
        };
        push('description', 'Описание', exp(details.publicNotes ?? details.description));
        push('disable', 'Отключение', exp(details.disable));
        push('routine', 'Рутина', exp(details.routine));
        push('reset', 'Сброс', exp(details.reset));
        push('private', 'Заметки Ведущего', exp(details.privateNotes), true);
      }
      return out;
    }),
    formulas: [],
    problems,
  };

  if (actor.type === 'hazard') {
    const stealth = attributes.stealth;
    if (stealth && typeof stealth.value === 'number') {
      view.lines.push({ label: 'Скрытность', value: `${details.isComplex ? (stealth.value >= 0 ? `+${stealth.value}` : `${stealth.value}`) : `КС ${stealth.dc ?? stealth.value + 10}`}${plain(stealth.details) ? ` ${plain(stealth.details)}` : ''}` });
    }
  }

  try {
    view.itemActivations = await actorActivationsAsync(actor);
  } catch (error) {
    problems.push(`активации (заклинания): ${(error as Error).message}`);
  }
  try {
    view.strikes = await strikeViews(actor, problems, opts.ammoMode ?? { enabled: false, strict: false });
  } catch (error) {
    problems.push(`атаки: ${(error as Error).message}`);
  }
  if (actor.type === 'npc' || actor.type === 'hazard') {
    try {
      const seenNames = new Set(
        [...view.actions.encounter, ...view.actions.exploration, ...view.actions.downtime, ...view.actions.passive].map((a) =>
          a.name.trim().toLowerCase(),
        ),
      );
      const seenSlugs = new Set<string>();
      for (const item of actor.items ?? []) {
        const s = String(item.slug ?? item.system?.slug ?? '').trim().toLowerCase();
        if (s && (item.type === 'action' || item.type === 'feat')) seenSlugs.add(s);
      }
      const invItems: Any[] = actor.inventory?.contents ?? [];
      for (const item of invItems) {
        const itemTraits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
        const category = String(item.system?.category ?? '');
        const isAff = itemTraits.includes('poison') || itemTraits.includes('disease') || itemTraits.includes('curse') || category === 'poison';
        if (!isAff) continue;
        const itemSlug = String(item.slug ?? item.system?.slug ?? '').trim().toLowerCase();
        const itemNameLower = String(item.name ?? '').trim().toLowerCase();
        if (seenNames.has(itemNameLower) || (itemSlug && seenSlugs.has(itemSlug))) continue;
        const desc = text(item.system?.description?.value);
        if (!desc) continue;
        const defaultKind = itemTraits.includes('disease') ? 'disease' : itemTraits.includes('curse') ? 'curse' : 'poison';
        const affliction = parseAfflictionFromHtml(String(item.name), defaultKind, [desc], itemTraits, item._stats?.compendiumSource ?? null, { resolveUuid: resolveUuidName });
        if (!affliction) continue;
        seenNames.add(itemNameLower);
        if (itemSlug) seenSlugs.add(itemSlug);
        view.actions.passive.push({
          id: item.id,
          name: String(item.name),
          img: text(item.img),
          glyph: null,
          traits: traitViews(itemTraits),
          frequency: frequencyText(item),
          category: category || null,
          selfEffect: null,
          exhausted: false,
          description: desc,
          affliction,
        });
      }
      const strikeItems: Any[] = [...(actor.itemTypes?.melee ?? []), ...(actor.itemTypes?.ranged ?? [])];
      const attackEffectSlugs = new Set<string>();
      for (const strikeItem of strikeItems) {
        const list = strikeItem.system?.attackEffects?.value;
        if (Array.isArray(list)) {
          for (const slug of list) {
            if (typeof slug === 'string' && slug.trim()) attackEffectSlugs.add(slug.trim().toLowerCase());
          }
        }
      }
      if (attackEffectSlugs.size > 0) {
        const eqPack = G.game?.packs?.get?.('pf2e.equipment-srd');
        const eqIndex = eqPack?.index;
        const slugToId = new Map<string, string>();
        if (eqIndex) {
          const entries = typeof eqIndex.values === 'function' ? eqIndex.values() : Array.isArray(eqIndex) ? eqIndex : [];
          for (const entry of entries as Iterable<Any>) {
            const s = String(entry?.slug ?? entry?.system?.slug ?? '').trim().toLowerCase();
            if (s && entry?._id && !slugToId.has(s)) slugToId.set(s, String(entry._id));
          }
        }
        for (const effectSlug of attackEffectSlugs) {
          if (seenSlugs.has(effectSlug)) continue;
          const docId = slugToId.get(effectSlug);
          if (!docId || !eqPack?.getDocument) continue;
          const doc = await eqPack.getDocument(docId);
          if (!doc) continue;
          const docNameLower = String(doc.name ?? '').trim().toLowerCase();
          if (seenNames.has(docNameLower)) continue;
          const docTraits: string[] = Array.isArray(doc.system?.traits?.value) ? doc.system.traits.value : [];
          const docCat = String(doc.system?.category ?? '');
          const isAff = docTraits.includes('poison') || docTraits.includes('disease') || docTraits.includes('curse') || docCat === 'poison';
          if (!isAff) continue;
          const desc = text(doc.system?.description?.value);
          if (!desc) continue;
          const defaultKind = docTraits.includes('disease') ? 'disease' : docTraits.includes('curse') ? 'curse' : 'poison';
          const affliction = parseAfflictionFromHtml(String(doc.name), defaultKind, [desc], docTraits, doc.uuid ?? null, { resolveUuid: resolveUuidName });
          if (!affliction) continue;
          seenNames.add(docNameLower);
          seenSlugs.add(effectSlug);
          view.actions.passive.push({
            id: `attack-effect-${effectSlug}`,
            name: String(doc.name),
            img: text(doc.img),
            glyph: null,
            traits: traitViews(docTraits),
            frequency: null,
            category: docCat || null,
            selfEffect: null,
            exhausted: false,
            description: desc,
            affliction,
          });
        }
      }
    } catch (error) {
      problems.push(`яды/недуги: ${(error as Error).message}`);
    }
  }
  try {
    // Заклинания бывают только у персонажей и существ.
    if (isCharacter || actor.type === 'npc') view.spellcasting = await spellcastingView(actor, problems);
  } catch (error) {
    problems.push(`заклинания: ${(error as Error).message}`);
  }
  if (isCharacter) {
    try {
      const formulas: Any[] = system.crafting?.formulas ?? [];
      for (const formula of formulas) {
        const item = await G.fromUuid(formula.uuid);
        if (item) view.formulas.push({ uuid: formula.uuid, name: item.name, img: text(item.img), level: num(item.level) });
      }
    } catch (error) {
      problems.push(`формулы: ${(error as Error).message}`);
    }
    try {
      view.crafting = await buildCraftingView(actor);
    } catch (error) {
      problems.push(`ремесло: ${(error as Error).message}`);
    }
    try {
      const allActors = Array.from(G.game?.actors ?? []);
      view.thaumaturge = buildThaumaturgeView(actor, allActors);
      view.animist = buildAnimistView(actor);
      view.bard = buildBardView(actor);
      const itemCandidates: import('./bard-magus.ts').MagusItemCastCandidate[] = [];
      for (const ic of view.spellcasting.items ?? []) {
        if (ic.broken) continue;
        if (ic.kind === 'staff' && ic.staffPrepared === false) continue;
        if (ic.kind === 'wand' && ic.uses && ic.uses.value <= 0) continue;
        if (ic.kind === 'scroll' && ic.quantity <= 0) continue;
        for (const sp of ic.spells ?? []) {
          if (!sp.uuid || sp.spent) continue;
          if (ic.kind === 'staff' && !sp.cantrip && ic.uses && ic.uses.value < sp.cost) continue;
          itemCandidates.push({
            itemId: ic.itemId,
            name: ic.name,
            kind: ic.kind,
            spellUuid: sp.uuid,
            spellName: sp.name,
            rank: sp.rank,
            cantrip: sp.cantrip,
            spent: sp.spent,
          });
        }
      }
      view.magus = buildMagusView(actor, itemCandidates);
      view.fascinatingPerformance = fascinatingPerformanceConfig(actor);
    } catch (error) {
      problems.push(`особенности класса: ${(error as Error).message}`);
    }
  }
  return view;
}

export function buildSummary(actor: Any): ActorSummary {
  const system = actor.system ?? {};
  const hp = system.attributes?.hp;
  const level = num(actor.level ?? system.details?.level?.value);
  const link = companionLinkOf(actor);
  let line = '';
  if (link) line = `${COMPANION_KIND_LABELS[link.kind]} ${level}`;
  else if (actor.type === 'character') line = [actor.class?.name, level].filter((part) => part !== undefined && part !== null && part !== '').join(' ');
  else if (actor.type === 'npc') line = `Существо ${level}`;
  else if (actor.type === 'hazard') line = `Ловушка ${level} (${actor.isComplex ? 'сложная' : 'простая'})`;
  else line = loc(`TYPES.Actor.${actor.type}`);
  return {
    id: actor.id,
    name: actor.name,
    type: actor.type,
    img: text(actor.img),
    level,
    hp: hp && typeof hp.max === 'number' ? { value: num(hp.value), max: num(hp.max), temp: num(hp.temp) } : null,
    ac: typeof system.attributes?.ac?.value === 'number' ? system.attributes.ac.value : null,
    alliance: actor.alliance ?? null,
    conditions: (actor.conditions?.active ?? []).map((condition: Any) => String(condition.name)),
    shieldRaised: Boolean(system.attributes?.shield?.raised && !system.attributes?.shield?.broken),
    masterId: link?.masterId ?? null,
    companionKind: link?.kind ?? null,
    ...(link?.kind === 'eidolon' ? { manifested: link.manifested !== false } : {}),
    line,
  };
}
