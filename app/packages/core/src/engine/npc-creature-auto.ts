/**
 * Боевая автоматика существ (Блок 6, релиз 0.4.4):
 * - 6.1: продолжения ударов (Хватание / Улучшенное хватание, Сбивание с ног / Улучшенное сбивание с ног, Толчок / Улучшенный толчок) — строго по Ремастеру (проверка Атлетики без ШМА);
 * - 6.2: Регенерация (не погибает на 0 ОЗ при активной регенерации, отключение нужным типом урона до конца следующего хода);
 * - 6.3: счётчик перезарядки дыханий и особых способностей (автозапуск и уменьшение в начале хода);
 * - 6.4: боевые ауры монстров со спасброском на карте (геометрия входа, иммунитеты по времени).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { expandLocalizeTags, type AfflictionSave } from '@lodge/data';
import { GRID, rectDistance, type Rect } from '../map/geometry.ts';
import type { SaveOutcomeKey } from './activations.ts';
import { parseNpcActionSaveOutcome, type NpcSaveOutcomeSpec } from './npc-save-outcomes.ts';

type Any = any;
const G = globalThis as Any;

// --- 6.1. Продолжения ударов (Хватание, Сбивание с ног, Толчок) ------------------------------------

export type StrikeFollowUpKind = 'grab' | 'knockdown' | 'push';

export interface StrikeFollowUpSpec {
  kind: StrikeFollowUpKind;
  improved: boolean;
  label: string;
  /** Расстояние толчка в футах (обычно 5 или 10) для `push`. */
  pushFeet: number | null;
  sourceActorId: string;
  targetId: string | null;
  strikeSlug: string;
}

function parsePushFeet(actor: Any): number {
  const actions: Any[] = [...(actor?.itemTypes?.action ?? []), ...(actor?.itemTypes?.feat ?? [])];
  for (const act of actions) {
    const slug = String(act.slug ?? act.system?.slug ?? '').toLowerCase();
    const name = String(act.name ?? '').toLowerCase();
    if (!slug.includes('push') && !name.includes('push') && !name.includes('толчок')) continue;
    const desc = String(act.system?.description?.value ?? '').replace(/<[^>]+>/g, ' ');
    const m = /(\d+)\s*(?:feet|ft|фут[а-яё]*|фт)/i.exec(desc);
    if (m) {
      const feet = Number(m[1]);
      if (Number.isFinite(feet) && feet >= 5) return Math.trunc(feet);
    }
  }
  return 5;
}

/** Определяет кнопки продолжения удара (Хватание, Сбивание с ног, Толчок) строго для существ (NPC). */
export function detectStrikeFollowUps(actor: Any, strikeItem: Any, targetId: string | null): StrikeFollowUpSpec[] {
  if (!actor || actor.type !== 'npc' || !strikeItem) return [];
  const rawEffects: unknown = strikeItem.system?.attackEffects?.value;
  if (!Array.isArray(rawEffects) || rawEffects.length === 0) return [];

  const sourceActorId = String(actor.id ?? '');
  const strikeSlug = String(strikeItem.slug ?? strikeItem.system?.slug ?? strikeItem.id ?? '');
  const seen = new Set<string>();
  const out: StrikeFollowUpSpec[] = [];

  for (const raw of rawEffects) {
    if (typeof raw !== 'string') continue;
    const slug = raw.trim().toLowerCase();
    if (!slug || seen.has(slug)) continue;
    if (slug === 'grab' || slug === 'improved-grab') {
      seen.add(slug);
      const improved = slug === 'improved-grab';
      out.push({
        kind: 'grab',
        improved,
        label: improved ? 'Улучш. хватание (◇)' : 'Схватить (◆)',
        pushFeet: null,
        sourceActorId,
        targetId,
        strikeSlug,
      });
    } else if (slug === 'knockdown' || slug === 'improved-knockdown') {
      seen.add(slug);
      const improved = slug === 'improved-knockdown';
      out.push({
        kind: 'knockdown',
        improved,
        label: improved ? 'Улучш. сбивание с ног (◇)' : 'Сбить с ног (◆)',
        pushFeet: null,
        sourceActorId,
        targetId,
        strikeSlug,
      });
    } else if (slug === 'push' || slug === 'improved-push') {
      seen.add(slug);
      const improved = slug === 'improved-push';
      out.push({
        kind: 'push',
        improved,
        label: improved ? 'Улучш. толчок (◇)' : 'Толкнуть (◆)',
        pushFeet: parsePushFeet(actor),
        sourceActorId,
        targetId,
        strikeSlug,
      });
    }
  }
  return out;
}

// --- 6.2. Регенерация и отключение нужным типом урона ----------------------------------------------

export interface RegenerationInfo {
  value: number;
  deactivatedBy: string[];
  deactivatedByLabels: string[];
  itemName: string;
}

export interface RegenerationDeactivationFlag {
  byLabel: string;
  /** true, если урон пришёлся в собственный ход существа (отключение длится до конца СЛЕДУЮЩЕГО хода). */
  skipCurrentTurnEnd: boolean;
}

const DEACTIVATE_LABELS_RU: Record<string, string> = {
  fire: 'огонь',
  acid: 'кислота',
  cold: 'холод',
  electricity: 'электричество',
  sonic: 'звук',
  force: 'сила',
  mental: 'ментальный',
  poison: 'яд',
  bleed: 'кровотечение',
  vitality: 'витальность',
  positive: 'витальность',
  void: 'пустота',
  negative: 'пустота',
  spirit: 'дух',
  holy: 'святость',
  good: 'святость',
  unholy: 'нечестивость',
  evil: 'нечестивость',
  lawful: 'закон',
  chaotic: 'хаос',
  silver: 'серебро',
  'cold-iron': 'холодное железо',
  adamantine: 'адамантин',
  orichalcum: 'орихалк',
  bludgeoning: 'дробящий',
  piercing: 'колющий',
  slashing: 'рубящий',
  light: 'свет',
  water: 'вода',
  sunlight: 'солнечный свет',
};

const DEACTIVATE_ALIASES: Record<string, string> = {
  good: 'holy',
  evil: 'unholy',
  positive: 'vitality',
  negative: 'void',
};

function normDeactivateToken(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/_/g, '-');
  return DEACTIVATE_ALIASES[s] ?? s;
}

export function deactivateLabelRu(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/_/g, '-');
  if (DEACTIVATE_LABELS_RU[key]) return DEACTIVATE_LABELS_RU[key]!;
  const aliased = DEACTIVATE_ALIASES[key];
  if (aliased && DEACTIVATE_LABELS_RU[aliased]) return DEACTIVATE_LABELS_RU[aliased]!;
  const localized = G.game?.i18n?.localize?.(
    G.CONFIG?.PF2E?.damageTypes?.[key] ?? G.CONFIG?.PF2E?.preciousMaterials?.[key] ?? G.CONFIG?.PF2E?.actionTraits?.[key] ?? '',
  );
  if (typeof localized === 'string' && localized.trim() && !localized.startsWith('PF2E.')) return localized.trim().toLowerCase();
  return key.replace(/-/g, ' ');
}

/** Ищет у существа правило регенерации (`FastHealing` с `type: 'regeneration'`). */
export function detectRegenerationInfo(actor: Any): RegenerationInfo | null {
  if (!actor) return null;
  let best: RegenerationInfo | null = null;
  for (const item of actor.items ?? []) {
    const rules: Any[] = Array.isArray(item.system?.rules) ? item.system.rules : [];
    for (const rule of rules) {
      if (rule?.key !== 'FastHealing' || rule.type !== 'regeneration') continue;
      const val = Math.max(0, Math.trunc(Number(rule.value) || 0));
      if (val <= 0) continue;
      const rawList: string[] = Array.isArray(rule.deactivatedBy)
        ? rule.deactivatedBy.filter((x: unknown): x is string => typeof x === 'string' && x.trim().length > 0)
        : [];
      const deactivatedBy = [...new Set(rawList.map((s) => s.trim().toLowerCase()))];
      const deactivatedByLabels = [...new Set(deactivatedBy.map(deactivateLabelRu))];
      if (!best || val > best.value) {
        best = {
          value: val,
          deactivatedBy,
          deactivatedByLabels,
          itemName: String(item.name ?? 'Регенерация'),
        };
      }
    }
  }
  return best;
}

/** Читает флаг отключения регенерации на актёре. */
export function readRegenerationDeactivation(actor: Any): RegenerationDeactivationFlag | null {
  const flag = actor?.flags?.lodge?.regenerationDeactivated;
  if (!flag || typeof flag !== 'object') return null;
  if (typeof flag.byLabel !== 'string' || !flag.byLabel.trim()) return null;
  return {
    byLabel: flag.byLabel.trim(),
    skipCurrentTurnEnd: Boolean(flag.skipCurrentTurnEnd),
  };
}

/** Активна ли сейчас регенерация существа (есть правило и не отключена флагом). */
export function isRegenerationActive(actor: Any): boolean {
  return Boolean(detectRegenerationInfo(actor) && !readRegenerationDeactivation(actor));
}

const REVERSE_DEACTIVATE_RU: Map<string, string> = new Map(
  Object.entries(DEACTIVATE_LABELS_RU).map(([en, ru]) => [ru.toLowerCase(), normDeactivateToken(en)]),
);

function normIwrToken(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return '';
  const directRu = REVERSE_DEACTIVATE_RU.get(cleaned);
  if (directRu) return directRu;
  const snake = cleaned.replace(/_/g, '-');
  if (DEACTIVATE_LABELS_RU[snake] || DEACTIVATE_ALIASES[snake]) return normDeactivateToken(snake);
  // Пытаемся сопоставить через локализованные строки Foundry (CONFIG.PF2E.damageTypes / preciousMaterials).
  const dicts = [G.CONFIG?.PF2E?.damageTypes, G.CONFIG?.PF2E?.preciousMaterials, G.CONFIG?.PF2E?.actionTraits];
  for (const dict of dicts) {
    if (!dict || typeof dict !== 'object') continue;
    for (const [k, v] of Object.entries(dict as Record<string, string>)) {
      if (typeof v !== 'string') continue;
      const loc = String(G.game?.i18n?.localize?.(v) ?? '').trim().toLowerCase();
      if (loc && loc === cleaned) return normDeactivateToken(k);
    }
  }
  return normDeactivateToken(cleaned.replace(/\s+/g, '-'));
}

/** Проверяет, отключают ли броски урона регенерацию существа (учитывая типы, материалы, признаки, иммунитеты и сопротивления). */
export function extractDamageDeactivationMatches(
  messages: Any[],
  rollOptions: Set<string>,
  deactivatedBy: string[],
  iwrApplications: Any[] = [],
): string[] {
  if (!deactivatedBy.length) return [];
  const wanted = new Map<string, string>();
  for (const raw of deactivatedBy) {
    const key = normDeactivateToken(raw);
    if (!wanted.has(key)) wanted.set(key, deactivateLabelRu(raw));
  }

  const immuneTypes = new Set<string>();
  const iwrAdjByType = new Map<string, number>();
  let hasGlobalAllImmunity = false;
  for (const app of iwrApplications) {
    const cat = String(app?.category ?? '');
    const t = normIwrToken(String(app?.type ?? ''));
    const adj = Number(app?.adjustment ?? 0) || 0;
    if (cat === 'immunity') {
      if (t === 'all-damage' || t === 'all') hasGlobalAllImmunity = true;
      else if (t) immuneTypes.add(t);
    } else if (cat === 'resistance' && t) {
      iwrAdjByType.set(t, (iwrAdjByType.get(t) ?? 0) + adj);
    }
  }
  if (hasGlobalAllImmunity) return [];

  const amountByType = new Map<string, number>();
  const presentMaterialsAndTraits = new Set<string>();
  for (const msg of messages) {
    const roll = msg?.rolls?.[0];
    const instances: Any[] = Array.isArray(roll?.instances) ? roll.instances : [];
    for (const inst of instances) {
      if (inst?.persistent && !inst?.options?.evaluatePersistent) continue;
      const tot = Number(inst?.total ?? 0);
      if (tot <= 0) continue;
      const instType = inst?.type ? normDeactivateToken(String(inst.type)) : '';
      if (instType) {
        amountByType.set(instType, (amountByType.get(instType) ?? 0) + tot);
      }
      const mats: Iterable<unknown> =
        inst?.materials instanceof Set ? inst.materials : Array.isArray(inst?.materials) ? inst.materials : [];
      for (const m of mats) {
        const key = normDeactivateToken(String(m));
        if (key && !immuneTypes.has(key)) {
          // Если сам тип урона инстанса полностью погашен иммунитетом/сопротивлением — материал тоже не пробил кожу.
          const adj = instType ? (iwrAdjByType.get(instType) ?? 0) : 0;
          if (!instType || (!immuneTypes.has(instType) && tot + adj > 0)) {
            presentMaterialsAndTraits.add(key);
          }
        }
      }
    }
    const ctxTraits: unknown[] = Array.isArray(msg?.flags?.pf2e?.context?.traits) ? msg.flags.pf2e.context.traits : [];
    const itemTraits: unknown[] = Array.isArray(msg?.item?.system?.traits?.value) ? msg.item.system.traits.value : [];
    for (const tr of [...ctxTraits, ...itemTraits]) {
      const key = normDeactivateToken(String(tr));
      if (key && !immuneTypes.has(key)) presentMaterialsAndTraits.add(key);
    }
    const itemMat = msg?.item?.system?.material?.type;
    if (typeof itemMat === 'string' && itemMat.trim()) {
      const key = normDeactivateToken(itemMat);
      if (key && !immuneTypes.has(key)) presentMaterialsAndTraits.add(key);
    }
  }

  for (const opt of rollOptions) {
    const m = /(?:^|:)trait:([a-z0-9-]+)$/.exec(opt) ?? /(?:^|:)material:([a-z0-9-]+)$/.exec(opt);
    if (m?.[1]) {
      const key = normDeactivateToken(m[1]);
      if (!immuneTypes.has(key)) presentMaterialsAndTraits.add(key);
    }
  }

  const matched: string[] = [];
  for (const [key, label] of wanted.entries()) {
    if (immuneTypes.has(key)) continue;
    if (amountByType.has(key)) {
      const net = (amountByType.get(key) ?? 0) + (iwrAdjByType.get(key) ?? 0);
      if (net > 0) matched.push(label);
      continue;
    }
    if (presentMaterialsAndTraits.has(key)) {
      // Если сопротивление полностью съело этот тип в iwrApplications — не отключаем.
      const adj = iwrAdjByType.get(key);
      if (adj !== undefined && adj < 0 && !amountByType.has(key)) continue;
      matched.push(label);
    }
  }
  return matched;
}

// --- 6.3. Счётчик перезарядки дыханий и особых способностей ----------------------------------------

export interface AbilityRechargeEntry {
  name: string;
  formula: string;
  remaining: number;
}

export interface AbilityRechargeView {
  formula: string;
  remaining: number;
}

/** Извлекает формулу перезарядки (напр. `1d4`, `1d6`, `2`) из описания способности существа. */
export function parseAbilityRechargeFormula(item: Any): string | null {
  if (!item) return null;
  const desc = String(item.system?.description?.value ?? '');
  if (!desc.trim()) return null;

  const normalize = (raw: string): string =>
    raw
      .trim()
      .toLowerCase()
      .replace(/[дк]/g, 'd')
      .replace(/\s+/g, '');

  // [[/gmr 1d4 #Recharge ...]], [[/br 2d4 #rounds]] или [[/r 1d4 #rounds]]
  for (const m of desc.matchAll(/\[\[\/(?:gmr|gr|br|r)\s+(\d+d\d+|\d+)(?:\s*#([^\]]*))?\]\]/gi)) {
    const expr = normalize(m[1]!);
    const flavor = String(m[2] ?? '').toLowerCase();
    const after = desc.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 45).toLowerCase();
    if (
      /recharge|round|перезаряд|раунд|wait|cooldown/.test(flavor) ||
      /^\s*\{?\s*(?:\d+d\d+\s*)?(?:rounds?|раунд|ходов)/.test(after)
    ) {
      return expr;
    }
  }

  const plain = desc.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const textPatterns = [
    /(?:can't|cannot)\s+use\s+[^.]{0,100}?again\s+for\s+(\d+[dдк]\d+|\d+)\s*(?:rounds?|раунд)/i,
    /не\s+может\s+(?:снова\s+)?использовать\s+[^.]{0,120}?(?:в\s+течение|на|ещё|еще)\s+(\d+[dдк]\d+|\d+)\s*(?:раунд|ход)/i,
    /(?:перезарядка|recharge)\s*[:(—–-]?\s*(\d+[dдк]\d+|\d+)/i,
  ];
  for (const re of textPatterns) {
    const m = re.exec(plain);
    if (m?.[1]) return normalize(m[1]);
  }
  return null;
}

export function readAbilityRecharges(actor: Any): Record<string, AbilityRechargeEntry> {
  const raw = actor?.flags?.lodge?.abilityRecharges;
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, AbilityRechargeEntry> = {};
  for (const [id, entry] of Object.entries(raw as Record<string, Any>)) {
    if (!entry || typeof entry !== 'object') continue;
    const rem = Math.max(0, Math.trunc(Number(entry.remaining) || 0));
    if (rem <= 0) continue;
    out[id] = {
      name: String(entry.name ?? 'Способность'),
      formula: String(entry.formula ?? '1d4'),
      remaining: rem,
    };
  }
  return out;
}

// --- 6.4. Боевые ауры монстров со спасброском на карте --------------------------------------------

export type AuraImmunityOn = 'any' | 'success' | 'critSuccess';

export interface MonsterAuraSpec {
  id: string;
  sourceActorId: string;
  sourceActorName: string;
  actionId: string;
  name: string;
  radiusFeet: number;
  statistic: AfflictionSave;
  dc: number;
  basic: boolean;
  immunitySeconds: number | null;
  immunityLabel: string | null;
  immunityOn: AuraImmunityOn;
  npcSave: NpcSaveOutcomeSpec;
}

export interface MapAuraPrompt {
  id: string;
  sourceActorId: string;
  sourceActorName: string;
  actionId: string;
  name: string;
  targetId: string;
  targetName: string;
  statistic: AfflictionSave;
  dc: number;
  basic: boolean;
  radiusFeet: number;
}

export interface AuraImmunityEntry {
  auraName: string;
  sourceName: string;
  until: number;
}

function parseAuraImmunity(plain: string): { seconds: number | null; label: string | null; on: AuraImmunityOn } {
  const hasImm = /(?:temporarily\s+immune|временн[а-яё]*\s+(?:иммунит|иммун)|иммунит[а-яё]*\s+на|иммун[а-яё]*\s+на)/i.exec(plain);
  if (!hasImm) return { seconds: null, label: null, on: 'any' };

  // Ищем длительность иммунитета в окне вокруг самой фразы об иммунитете (чтобы не схватить длительность эффекта раньше).
  const winStart = Math.max(0, hasImm.index - 25);
  const winEnd = Math.min(plain.length, hasImm.index + 160);
  const immWindow = plain.slice(winStart, winEnd);

  let seconds: number | null = null;
  let label: string | null = null;
  if (/(?<!\d)24\s*(?:hours?|час)|(?<!\d)1\s*(?:day|день|сутки)/i.test(immWindow)) {
    seconds = 86400;
    label = '24 ч.';
  } else if (/(?<!\d)10\s*(?:minutes?|мин)/i.test(immWindow)) {
    seconds = 600;
    label = '10 мин.';
  } else if (/(?<!\d)(\d+)\s*(?:minutes?|мин)/i.test(immWindow)) {
    const m = /(?<!\d)(\d+)\s*(?:minutes?|мин)/i.exec(immWindow)!;
    const mins = Math.max(1, Number(m[1]));
    seconds = mins * 60;
    label = `${mins} мин.`;
  } else if (/(?:(?<!\d)1\s*)?(?:minute|минуту|минуты)\b/i.test(immWindow)) {
    seconds = 60;
    label = '1 мин.';
  } else if (/(?<!\d)1\s*(?:hour|час)/i.test(immWindow)) {
    seconds = 3600;
    label = '1 ч.';
  } else if (/(?<!\d)(\d+)\s*(?:hours?|час)/i.test(immWindow)) {
    const m = /(?<!\d)(\d+)\s*(?:hours?|час)/i.exec(immWindow)!;
    const hrs = Math.max(1, Number(m[1]));
    seconds = hrs * 3600;
    label = `${hrs} ч.`;
  }

  let on: AuraImmunityOn = 'any';
  const before = plain.slice(Math.max(0, hasImm.index - 140), hasImm.index + 100).toLowerCase();
  if (/regardless|неважно|независимо|в\s+любом\s+случае/.test(before)) {
    on = 'any';
  } else if (
    /(?:critical\s+success|критическ[а-яё]*\s+успех)[^.]{0,120}(?:immune|иммун)/.test(before) &&
    !/(?:успех|успешн[а-яё]*|succeeds?|success)[^.]{0,140}(?:immune|иммун)/.test(
      before.replace(/критическ[а-яё]*\s+успех|critical\s+success/g, ''),
    )
  ) {
    on = 'critSuccess';
  } else if (
    /(?:успех|успешн[а-яё]*|succeeds?|success|восстанов[а-яё]*\s+от\s+тошнот|recovers?\s+from\s+sickened)[^.]{0,140}(?:immune|иммун)/i.test(before) &&
    !/(?:провал|fails?|failure)[^.]{0,80}(?:immune|иммун)/i.test(before)
  ) {
    on = 'success';
  }
  return { seconds, label, on };
}

function parseAuraRadius(item: Any, plain: string): number {
  const rules: Any[] = Array.isArray(item?.system?.rules) ? item.system.rules : [];
  for (const r of rules) {
    if (r?.key === 'Aura' && Number(r.radius) > 0) return Math.trunc(Number(r.radius));
  }
  const desc = String(item?.system?.description?.value ?? '');
  const tmpl = /@Template\[emanation\|[^\]]*distance:(\d+)/i.exec(desc);
  if (tmpl && Number(tmpl[1]) > 0) return Math.trunc(Number(tmpl[1]));
  const m = /(?:^|\s)(\d+)\s*(?:-|\s)?\s*(?:feet|foot|ft|фут[а-яё]*|фт)\b/i.exec(plain);
  if (m && Number(m[1]) > 0) return Math.trunc(Number(m[1]));
  return 0;
}

/** Находит все боевые ауры существа, требующие спасброска (Устрашающее присутствие, Зловоние и др.). */
export function detectMonsterSaveAuras(actor: Any): MonsterAuraSpec[] {
  if (!actor || actor.type !== 'npc') return [];
  const hp = actor.system?.attributes?.hp;
  if (hp && (Number(hp.max) || 0) > 0 && (Number(hp.value) || 0) <= 0) return [];
  const out: MonsterAuraSpec[] = [];
  const items: Any[] = [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])];
  for (const item of items) {
    const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
    const rules: Any[] = Array.isArray(item.system?.rules) ? item.system.rules : [];
    const isAura = traits.includes('aura') || rules.some((r) => r?.key === 'Aura');
    if (!isAura) continue;
    const npcSave = parseNpcActionSaveOutcome(actor, item);
    if (!npcSave) continue;
    const rawDesc = String(item.system?.description?.value ?? '');
    const expandedDesc = expandLocalizeTags(rawDesc, (key) => {
      const v = G.game?.i18n?.localize?.(key);
      return typeof v === 'string' && v && v !== key ? v : undefined;
    });
    const plain = expandedDesc.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const radiusFeet = parseAuraRadius(item, plain);
    if (radiusFeet <= 0) continue;
    const imm = parseAuraImmunity(plain);
    const sourceActorId = String(actor.id);
    const actionId = String(item.id);
    out.push({
      id: `${sourceActorId}:${actionId}`,
      sourceActorId,
      sourceActorName: String(actor.name ?? 'Существо'),
      actionId,
      name: String(item.name ?? npcSave.name),
      radiusFeet,
      statistic: npcSave.statistic,
      dc: npcSave.dc,
      basic: npcSave.basic,
      immunitySeconds: imm.seconds,
      immunityLabel: imm.label,
      immunityOn: imm.on,
      npcSave,
    });
  }
  return out;
}

export function shouldGrantAuraImmunity(on: AuraImmunityOn, outcome: SaveOutcomeKey): boolean {
  if (on === 'any') return true;
  if (on === 'success') return outcome === 'success' || outcome === 'criticalSuccess';
  return outcome === 'criticalSuccess';
}

export function readAuraImmunities(actor: Any): Record<string, AuraImmunityEntry> {
  const raw = actor?.flags?.lodge?.auraImmunities;
  if (!raw || typeof raw !== 'object') return {};
  return raw as Record<string, AuraImmunityEntry>;
}

export function hasAuraImmunity(actor: Any, auraId: string, worldTime: number): boolean {
  const entry = readAuraImmunities(actor)[auraId];
  return Boolean(entry && Number(entry.until) > worldTime);
}

export interface AuraRoundMark {
  encounterId: string;
  round: number;
}

export function readAuraRoundMarks(actor: Any): Record<string, AuraRoundMark> {
  const raw = actor?.flags?.lodge?.auraRoundMarks;
  if (!raw || typeof raw !== 'object') return {};
  return raw as Record<string, AuraRoundMark>;
}

export function hasRolledAuraThisRound(actor: Any, auraId: string, encounterId: string, round: number): boolean {
  const entry = readAuraRoundMarks(actor)[auraId];
  return Boolean(entry && entry.encounterId === encounterId && Number(entry.round) === Number(round));
}

/** Проверяет по сетке 5-10-5, находится ли целевой жетон в радиусе ауры жетона-источника. */
export function isTokenWithinAura(
  sourceToken: { x: number; y: number; width?: number; height?: number },
  targetToken: { x: number; y: number; width?: number; height?: number },
  radiusFeet: number,
): boolean {
  if (radiusFeet <= 0) return false;
  const sRect: Rect = {
    x: Number(sourceToken.x) || 0,
    y: Number(sourceToken.y) || 0,
    width: Math.max(1, Number(sourceToken.width) || 1) * GRID,
    height: Math.max(1, Number(sourceToken.height) || 1) * GRID,
  };
  const tRect: Rect = {
    x: Number(targetToken.x) || 0,
    y: Number(targetToken.y) || 0,
    width: Math.max(1, Number(targetToken.width) || 1) * GRID,
    height: Math.max(1, Number(targetToken.height) || 1) * GRID,
  };
  return rectDistance(sRect, tRect) <= radiusFeet;
}
