/**
 * Действия: базовые действия правил (окно «Действия», как модуль базовых действий в Foundry)
 * и кнопка «Использовать» у действий и реакций из листа.
 *
 * Сами действия — родные действия системы PF2e (game.pf2e.actions): проверка, сложность по цели,
 * эффекты вроде «Поднять щит» или «Укрыться» — всё как в Foundry.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import {
  actionHasInlineRolls,
  applyConjuredArmorImpulse,
  buildFallbackStanceEffect,
  clearOtherStances,
  deactivateKineticAuraForOverflow,
  hasActiveKineticAura,
  isStanceEffect,
  resolveActionEffect,
  SYNTHETIC_ACTION_EFFECTS,
  type AskChoiceFn,
} from './conjured-effects.ts';

type Any = any;
const G = globalThis as Any;
const loc = (key: Any): string => (typeof key === 'string' ? G.game.i18n.localize(key) : String(key ?? ''));

export const PERFORM_VARIANTS: readonly { slug: string; label: string }[] = [
  { slug: 'acting', label: 'Актёрство' },
  { slug: 'comedy', label: 'Комедия' },
  { slug: 'dance', label: 'Танец' },
  { slug: 'keyboards', label: 'Клавишные' },
  { slug: 'oratory', label: 'Ораторство' },
  { slug: 'percussion', label: 'Ударные' },
  { slug: 'singing', label: 'Пение' },
  { slug: 'strings', label: 'Струнные' },
  { slug: 'winds', label: 'Духовые' },
];

export interface FascinatingPerformanceConfig {
  variant: string;
  variantLabel: string;
  modifier: number;
  rank: number;
  maxTargets: number | null;
  focused: boolean;
  bravado: boolean;
  hasVirtuosic: boolean;
  virtuosicType: string | null;
}

export type ActionSection = 'encounter' | 'exploration' | 'downtime';

/** Строка окна базовых действий. */
export interface BasicActionView {
  /** Ключ для запуска: имя действия и, если есть, вариант. */
  key: string;
  slug: string;
  variant: string | null;
  name: string;
  section: ActionSection;
  /** Навык проверки; null — действие без проверки (поднять щит, укрыться). */
  skill: string | null;
  /** Короткая метка навыка: «АТЛ». */
  skillShort: string | null;
  modifier: number | null;
  /** Нужна обученность, а её нет: действие показывается серым. */
  untrained: boolean;
  /** У действия признак «атака»: есть кнопки со штрафом за множественную атаку. */
  attack: boolean;
  /** Скрытая проверка (признак secret). */
  secret?: boolean;
  /** Ранг владения навыком (0–4), если применимо. */
  rank?: number;
  /** Значок действий: «1», «2», «R», «F»; null — без значка. */
  glyph: string | null;
  img: string | null;
  /** Ссылка на описание действия в библиотеке (для открытия карточки по нажатию на название). */
  uuid: string | null;
}

const BASIC_ACTION_UUIDS: Record<string, string> = {
  'raise-a-shield': 'Compendium.pf2e.actionspf2e.Item.xjGwis0uaC2305pm',
  'take-cover': 'Compendium.pf2e.actionspf2e.Item.ust1jJSCZQUhBZIz',
  'avert-gaze': 'Compendium.pf2e.actionspf2e.Item.UWdRX1VelipCzrCg',
  aid: 'Compendium.pf2e.actionspf2e.Item.HCl3pzVefiv9ZKQW',
  'point-out': 'Compendium.pf2e.actionspf2e.Item.sn2hIy1iIJX9Vpgj',
  'bon-mot': 'Compendium.pf2e.feats-srd.Item.0GF2j54roPFIDmXf',
  'dirty-trick': 'Compendium.pf2e.feats-srd.Item.5eNKs6738aykAhK2',
  repair: 'Compendium.pf2e.actionspf2e.Item.bT3skovyLUtP22ME',
  'drop-prone': 'Compendium.pf2e.actionspf2e.Item.HYNhdaPtF1QmQbR3',
  stand: 'Compendium.pf2e.actionspf2e.Item.OdIUybJ3ddfL7wzj',
  seek: 'Compendium.pf2e.actionspf2e.Item.BlAOM2X92SI6HMtJ',
  'sense-motive': 'Compendium.pf2e.actionspf2e.Item.1xRFPTFtWtGJ9ELw',
  escape: 'Compendium.pf2e.actionspf2e.Item.SkZAQRkLLkmBQNB9',
  'recall-knowledge': 'Compendium.pf2e.actionspf2e.Item.1OagaWtBpVXExToo',
  'administer-first-aid': 'Compendium.pf2e.actionspf2e.Item.MHLuKy4nQO2Z4Am1',
  balance: 'Compendium.pf2e.actionspf2e.Item.M76ycLAqHoAgbcej',
  'tumble-through': 'Compendium.pf2e.actionspf2e.Item.21WIfSu7Xd7uKqV8',
  'maneuver-in-flight': 'Compendium.pf2e.actionspf2e.Item.Qf1ylAbdVi1rkc8M',
  squeeze: 'Compendium.pf2e.actionspf2e.Item.kMcV8e5EZUxa6evt',
  climb: 'Compendium.pf2e.actionspf2e.Item.pprgrYQ1QnIDGZiy',
  'force-open': 'Compendium.pf2e.actionspf2e.Item.SjmKHgI7a5Z9JzBx',
  grapple: 'Compendium.pf2e.actionspf2e.Item.PMbdMWc2QroouFGD',
  'high-jump': 'Compendium.pf2e.actionspf2e.Item.2HJ4yuEFY1Cast4h',
  'long-jump': 'Compendium.pf2e.actionspf2e.Item.JUvAvruz7yRQXfz2',
  reposition: 'Compendium.pf2e.actionspf2e.Item.lOE4yjUnETTdaf2T',
  shove: 'Compendium.pf2e.actionspf2e.Item.7blmbDrQFNfdT731',
  swim: 'Compendium.pf2e.actionspf2e.Item.c8TGiZ48ygoSPofx',
  trip: 'Compendium.pf2e.actionspf2e.Item.ge56Lu1xXVFYUnLP',
  disarm: 'Compendium.pf2e.actionspf2e.Item.Dt6B1slsBy8ipJu9',
  'create-a-diversion': 'Compendium.pf2e.actionspf2e.Item.GkmbTGfg8KcgynOA',
  feint: 'Compendium.pf2e.actionspf2e.Item.QNAVeNKtHA0EUw4X',
  impersonate: 'Compendium.pf2e.actionspf2e.Item.AJstokjdG6iDjVjE',
  lie: 'Compendium.pf2e.actionspf2e.Item.ewwCglB7XOPLUz72',
  'gather-information': 'Compendium.pf2e.actionspf2e.Item.plBGdZhqq5JBl1D8',
  'make-an-impression': 'Compendium.pf2e.actionspf2e.Item.OX4fy22hQgUHDr0q',
  request: 'Compendium.pf2e.actionspf2e.Item.DCb62iCBrJXy0Ik6',
  coerce: 'Compendium.pf2e.actionspf2e.Item.tHCqgwjtQtzNqVvd',
  demoralize: 'Compendium.pf2e.actionspf2e.Item.2u915NdUyQan6uKF',
  'treat-wounds': 'Compendium.pf2e.actionspf2e.Item.1kGNdIIhuglAjIp9',
  'battle-medicine': 'Compendium.pf2e.feats-srd.Item.wYerMk6F1RZb0Fwt',
  'treat-disease': 'Compendium.pf2e.actionspf2e.Item.TC7OcDa7JlWbqMaN',
  'treat-poison': 'Compendium.pf2e.actionspf2e.Item.KjoCEEmPGTeFE4hh',
  'command-an-animal': 'Compendium.pf2e.actionspf2e.Item.q9nbyIF0PEBqMtYe',
  perform: 'Compendium.pf2e.actionspf2e.Item.EEDElIyin4z60PXx',
  'create-forgery': 'Compendium.pf2e.actionspf2e.Item.ftG89SjTSa9DYDOD',
  subsist: 'Compendium.pf2e.actionspf2e.Item.49y9Ec4bDii8pcD3',
  'avoid-notice': 'Compendium.pf2e.actionspf2e.Item.IE2nThCmoyhQA0Jn',
  'conceal-an-object': 'Compendium.pf2e.actionspf2e.Item.qVNVSmsgpKFGk9hV',
  hide: 'Compendium.pf2e.actionspf2e.Item.XMcnh4cSI32tljXa',
  sneak: 'Compendium.pf2e.actionspf2e.Item.VMozDqMMuK5kpoX4',
  'sense-direction': 'Compendium.pf2e.actionspf2e.Item.fJImDBQfqfjKJOhk',
  track: 'Compendium.pf2e.actionspf2e.Item.EA5vuSgJfiHH7plD',
  'palm-an-object': 'Compendium.pf2e.actionspf2e.Item.ijZ0DDFpMkWqaShd',
  steal: 'Compendium.pf2e.actionspf2e.Item.RDXXE7wMrSPCLv5k',
  'disable-device': 'Compendium.pf2e.actionspf2e.Item.cYdz2grcOcRt4jk6',
  'pick-a-lock': 'Compendium.pf2e.actionspf2e.Item.2EE4aF4SZpYf0R6H',
  'decipher-writing': 'Compendium.pf2e.actionspf2e.Item.d9gbpiQjChYDYA2L',
};

export interface TreatWoundsTier {
  dc: 15 | 20 | 30 | 40;
  minRank: number;
  bonus: number;
  baseBonus: number;
  medicBonus: number;
  label: string;
  allowed: boolean;
  reason?: string;
}

export const TREAT_WOUNDS_IMMUNITY_UUID = 'Compendium.pf2e.feat-effects.Item.Lb4q2bBAgxamtix5';
export const BATTLE_MEDICINE_IMMUNITY_UUID = 'Compendium.pf2e.feat-effects.Item.2XEYQNZTCGpdkyR6';

export interface MedicineImmunityPreview {
  kind: 'treat-wounds' | 'battle-medicine';
  targetName: string;
  remaining: string;
  targets?: { id: string; name: string; remaining: string }[];
  medicBypassAvailable: boolean;
  medicBypassUsed?: boolean;
  medicBypassCooldown?: string | null;
}

export interface TreatWoundsConfig {
  skill: string;
  skillShort: string;
  mod: number;
  rank: number;
  hasMagicHands: boolean;
  hasMedic: boolean;
  tiers: TreatWoundsTier[];
}

/** Сведения о проверке «Вспомнить знания» в статблоке существа (часть 10.2). */
export interface RecallKnowledgeView {
  skills: { slug: string; label: string }[];
  standardDc: number;
  unspecificLoreDc: number;
  specificLoreDc: number;
}

/** Навык или Знание, доступные персонажу для действия «Вспомнить знания». */
export interface RecallKnowledgeSkillOption {
  slug: string;
  label: string;
  mod: number;
  lore: boolean;
  rank: number;
}

const STANDARD_RK_SKILLS = ['arcana', 'crafting', 'medicine', 'nature', 'occultism', 'religion', 'society'] as const;
const ALL_STANDARD_SKILLS = [
  'acrobatics',
  'arcana',
  'athletics',
  'crafting',
  'deception',
  'diplomacy',
  'intimidation',
  'medicine',
  'nature',
  'occultism',
  'performance',
  'religion',
  'society',
  'stealth',
  'survival',
  'thievery',
] as const;

const RK_OUTCOME_LABELS: Record<'criticalFailure' | 'failure' | 'success' | 'criticalSuccess', string> = {
  criticalFailure: 'Критический провал',
  failure: 'Провал',
  success: 'Успех',
  criticalSuccess: 'Критический успех',
};

/** Степень успеха PF2e с учётом натуральных 20 и 1. */
export function pf2eDegreeOfSuccess(
  total: number,
  die: number | null | undefined,
  dc: number,
): { outcome: 'criticalFailure' | 'failure' | 'success' | 'criticalSuccess'; label: string } {
  const diff = total - dc;
  let degree = diff >= 10 ? 3 : diff >= 0 ? 2 : diff <= -10 ? 0 : 1;
  if (die === 20) degree = Math.min(3, degree + 1);
  else if (die === 1) degree = Math.max(0, degree - 1);
  const outcomes = ['criticalFailure', 'failure', 'success', 'criticalSuccess'] as const;
  const outcome = outcomes[degree]!;
  return { outcome, label: RK_OUTCOME_LABELS[outcome] };
}

/** Возвращает навыки и КС «Вспомнить знания» для существа (с учётом редкости, элитного/слабого шаблона и PWoL). */
export function creatureRecallKnowledge(actor: Any): RecallKnowledgeView | null {
  if (!actor || actor.type !== 'npc') return null;
  const id = actor.identificationDCs;
  let standardDc = Number(id?.standard?.dc);
  if (!Number.isFinite(standardDc)) return null;
  // Защита для слабых существ уровня -1 (итоговый уровень -2 отсутствует в таблице dcByLevel и даёт 14 вместо 12).
  if (Number(actor.level) < -1 && standardDc >= 14) {
    standardDc = Math.max(10, 13 + (Number(actor.level) + 1));
  }
  const skillSlugs: string[] = Array.isArray(id?.skills) ? id.skills.map(String).filter(Boolean) : [];
  const skills = skillSlugs.map((slug) => {
    const cfg = G.CONFIG?.PF2E?.skills?.[slug];
    const label = cfg?.label ? loc(cfg.label) : SKILL_SHORT[slug] ?? slug;
    return { slug, label };
  });
  const unspecificRaw = Number(id?.lore?.[0]?.dc);
  const specificRaw = Number(id?.lore?.[1]?.dc);
  const fixedUnspecific = Number(actor.level) < -1 ? standardDc - 2 : Number.isFinite(unspecificRaw) ? unspecificRaw : standardDc - 2;
  const fixedSpecific = Number(actor.level) < -1 ? standardDc - 5 : Number.isFinite(specificRaw) ? specificRaw : standardDc - 5;
  return {
    skills,
    standardDc,
    unspecificLoreDc: fixedUnspecific,
    specificLoreDc: fixedSpecific,
  };
}

/** Все доступные навыки и Знания актёра для выбора в «Вспомнить знания». */
export function recallKnowledgeCandidates(actor: Any): RecallKnowledgeSkillOption[] {
  const seen = new Set<string>();
  const out: RecallKnowledgeSkillOption[] = [];
  const pushSlug = (slug: string): void => {
    if (!slug || seen.has(slug)) return;
    const stat = actor?.getStatistic?.(slug) ?? actor?.skills?.[slug];
    if (!stat) return;
    seen.add(slug);
    const mod = Number(stat.check?.mod ?? stat.mod ?? 0) || 0;
    const rank = Number(stat.rank ?? (stat.proficient ? 1 : 0)) || 0;
    const lore = Boolean(stat.lore || slug.endsWith('-lore'));
    const cfgLabel = G.CONFIG?.PF2E?.skills?.[slug]?.label;
    const label = stat.label ? loc(stat.label) : cfgLabel ? loc(cfgLabel) : slug;
    out.push({ slug, label, mod, lore, rank });
  };
  for (const key of Object.keys(actor?.skills ?? {})) pushSlug(key);
  for (const slug of ALL_STANDARD_SKILLS) pushSlug(slug);
  const standardSet = new Set<string>(STANDARD_RK_SKILLS);
  const groupRank = (item: RecallKnowledgeSkillOption): number => (item.lore ? 0 : standardSet.has(item.slug) ? 1 : 2);
  return out.sort((a, b) => groupRank(a) - groupRank(b) || b.mod - a.mod || a.label.localeCompare(b.label, 'ru'));
}

/** Подбирает лучший подходящий навык актёра против существа для режима «Авто» в «Вспомнить знания». */
export function pickBestRecallSkill(actor: Any, target: Any): RecallKnowledgeSkillOption {
  const rk = creatureRecallKnowledge(target);
  const preferred = rk?.skills.length ? rk.skills.map((s) => s.slug) : [...STANDARD_RK_SKILLS];
  const all = recallKnowledgeCandidates(actor);
  const pool = all.filter((opt) => preferred.includes(opt.slug));
  const list = pool.length ? pool : all;
  list.sort((a, b) => b.mod - a.mod || b.rank - a.rank || a.label.localeCompare(b.label, 'ru'));
  return list[0] ?? { slug: 'arcana', label: loc(G.CONFIG?.PF2E?.skills?.arcana?.label ?? 'Аркана'), mod: 0, lore: false, rank: 0 };
}

interface Entry {
  slug: string;
  variant?: string;
  skill?: string;
  trained?: boolean;
  section?: ActionSection;
}

/** Какие действия показывать и каким навыком (по модулю базовых действий xdy-pf2e-workbench). */
const ENTRIES: Entry[] = [
  { slug: 'raise-a-shield' },
  { slug: 'take-cover' },
  { slug: 'avert-gaze' },
  { slug: 'aid' },
  { slug: 'point-out' },
  { slug: 'bon-mot', skill: 'diplomacy' },
  { slug: 'dirty-trick', skill: 'thievery' },
  { slug: 'repair', skill: 'crafting', section: 'exploration' },
  { slug: 'drop-prone' },
  { slug: 'stand' },
  { slug: 'seek', skill: 'perception' },
  { slug: 'sense-motive', skill: 'perception' },
  { slug: 'escape' },
  { slug: 'recall-knowledge' },
  { slug: 'administer-first-aid', variant: 'stabilize', skill: 'medicine' },
  { slug: 'administer-first-aid', variant: 'stop-bleeding', skill: 'medicine' },
  { slug: 'balance', skill: 'acrobatics' },
  { slug: 'tumble-through', skill: 'acrobatics' },
  { slug: 'maneuver-in-flight', skill: 'acrobatics', trained: true },
  { slug: 'squeeze', skill: 'acrobatics', trained: true },
  { slug: 'climb', skill: 'athletics' },
  { slug: 'force-open', skill: 'athletics' },
  { slug: 'grapple', skill: 'athletics' },
  { slug: 'high-jump', skill: 'athletics' },
  { slug: 'long-jump', skill: 'athletics' },
  { slug: 'reposition', skill: 'athletics' },
  { slug: 'shove', skill: 'athletics' },
  { slug: 'swim', skill: 'athletics' },
  { slug: 'trip', skill: 'athletics' },
  { slug: 'disarm', skill: 'athletics', trained: true },
  { slug: 'create-a-diversion', variant: 'distracting-words', skill: 'deception' },
  { slug: 'create-a-diversion', variant: 'gesture', skill: 'deception' },
  { slug: 'create-a-diversion', variant: 'trick', skill: 'deception' },
  { slug: 'feint', skill: 'deception', trained: true },
  { slug: 'impersonate', skill: 'deception' },
  { slug: 'lie', skill: 'deception' },
  { slug: 'gather-information', skill: 'diplomacy' },
  { slug: 'make-an-impression', skill: 'diplomacy' },
  { slug: 'request', skill: 'diplomacy' },
  { slug: 'coerce', skill: 'intimidation' },
  { slug: 'demoralize', skill: 'intimidation' },
  { slug: 'treat-wounds', skill: 'medicine', trained: true },
  { slug: 'battle-medicine', skill: 'medicine', trained: true, section: 'encounter' },
  { slug: 'treat-disease', skill: 'medicine', trained: true },
  { slug: 'treat-poison', skill: 'medicine', trained: true },
  { slug: 'command-an-animal', skill: 'nature' },
  { slug: 'perform', variant: 'singing', skill: 'performance' },
  { slug: 'create-forgery', skill: 'society', trained: true },
  { slug: 'subsist', skill: 'society', section: 'downtime' },
  { slug: 'subsist', skill: 'survival', section: 'downtime' },
  { slug: 'avoid-notice', skill: 'stealth' },
  { slug: 'conceal-an-object', skill: 'stealth' },
  { slug: 'hide', skill: 'stealth' },
  { slug: 'sneak', skill: 'stealth' },
  { slug: 'sense-direction', skill: 'survival' },
  { slug: 'track', skill: 'survival', trained: true },
  { slug: 'palm-an-object', skill: 'thievery' },
  { slug: 'steal', skill: 'thievery' },
  { slug: 'disable-device', skill: 'thievery', trained: true },
  { slug: 'pick-a-lock', skill: 'thievery', trained: true },
  { slug: 'decipher-writing', skill: 'arcana', trained: true },
  { slug: 'decipher-writing', skill: 'occultism', trained: true },
  { slug: 'decipher-writing', skill: 'religion', trained: true },
  { slug: 'decipher-writing', skill: 'society', trained: true },
];

const SKILL_SHORT: Record<string, string> = {
  acrobatics: 'АКР',
  arcana: 'АРК',
  athletics: 'АТЛ',
  crafting: 'РЕМ',
  deception: 'ОБМ',
  diplomacy: 'ДИП',
  intimidation: 'ЗАП',
  medicine: 'МЕД',
  nature: 'ПРИ',
  occultism: 'ОКК',
  performance: 'ВЫС',
  religion: 'РЕЛ',
  society: 'ОБЩ',
  stealth: 'СКР',
  survival: 'ВЫЖ',
  thievery: 'ВОР',
  perception: 'ВОС',
};

const GLYPH: Record<string, string> = { '1': '1', '2': '2', '3': '3', reaction: 'R', free: 'F' };

function glyphOf(cost: Any): string | null {
  if (cost === null || cost === undefined) return null;
  return GLYPH[String(cost)] ?? null;
}

function actorHasFeat(actor: Any, slug: string): boolean {
  if (!actor) return false;
  if (actor.rollOptions?.all?.[`feat:${slug}`]) return true;
  if (actor.rollOptions?.all?.[`feature:${slug}`]) return true;
  return (actor.itemTypes?.feat ?? []).some((feat: Any) => feat.slug === slug);
}

export function virtuosicPerformanceType(actor: Any): string | null {
  if (!actor) return null;
  const feat = (actor.itemTypes?.feat ?? []).find((f: Any) => f.slug === 'virtuosic-performer');
  if (!feat) return null;
  const fromRule = (feat.system?.rules ?? []).find((r: Any) => r?.key === 'ChoiceSet' && r?.flag === 'performanceType')?.selection;
  const raw =
    feat.flags?.pf2e?.rulesSelections?.performanceType ??
    feat.flags?.system?.rulesSelections?.performanceType ??
    fromRule ??
    actor.flags?.pf2e?.rulesSelections?.performanceType ??
    null;
  return typeof raw === 'string' && PERFORM_VARIANTS.some((v) => v.slug === raw) ? raw : null;
}

export function defaultPerformVariant(actor: Any): string {
  const virt = virtuosicPerformanceType(actor);
  if (virt) return virt;
  if (actorHasFeat(actor, 'battledancer') || actor?.class?.slug === 'swashbuckler') {
    if (actorHasFeat(actor, 'battledancer')) return 'dance';
  }
  return 'singing';
}

export function performVariantModifier(actor: Any, variantSlug: string): { modifier: number; rank: number; hasVirtuosic: boolean; virtuosicType: string | null } {
  const perf = actor?.getStatistic?.('performance');
  const rank = Number(perf?.rank ?? (perf?.proficient ? 1 : 0)) || 0;
  let mod = Number(perf?.check?.mod ?? perf?.mod ?? 0) || 0;
  const virtType = virtuosicPerformanceType(actor);
  const hasVirtuosic = Boolean(virtType || actorHasFeat(actor, 'virtuosic-performer'));
  const action = systemAction('perform');
  const variant = action?.variants?.get?.(variantSlug);
  let fromPreview = false;
  try {
    const previews: Any[] = (variant ?? action)?.preview?.({ actor }) ?? [];
    const chosen = previews.find((p) => p?.slug === 'performance') ?? previews[0];
    if (chosen && typeof chosen.modifier === 'number') {
      mod = chosen.modifier;
      fromPreview = true;
    }
  } catch {
    // ignore preview errors
  }
  if (virtType && virtType === variantSlug && fromPreview) {
    // Проверь, применился ли уже circumstance бонус от Виртуозного исполнителя (если preview не передавал опцию варианта, добавим при отсутствии).
    const bonus = rank >= 3 ? 2 : 1;
    const baseMod = Number(perf?.check?.mod ?? perf?.mod ?? 0) || 0;
    const hasCircumstance = (perf?.modifiers ?? []).some((m: Any) => m?.enabled !== false && m?.type === 'circumstance' && m?.modifier >= bonus);
    if (mod === baseMod && !hasCircumstance) mod += bonus;
  }
  return { modifier: mod, rank, hasVirtuosic, virtuosicType: virtType };
}

export function fascinatingPerformanceConfig(actor: Any): FascinatingPerformanceConfig | null {
  if (!actorHasFeat(actor, 'fascinating-performance')) return null;
  const variant = defaultPerformVariant(actor);
  const variantLabel = PERFORM_VARIANTS.find((v) => v.slug === variant)?.label ?? variant;
  const { modifier, rank, hasVirtuosic, virtuosicType } = performVariantModifier(actor, variant);
  const maxTargets = rank >= 4 ? null : rank === 3 ? 10 : rank === 2 ? 4 : 1;
  return {
    variant,
    variantLabel,
    modifier,
    rank,
    maxTargets,
    focused: actorHasFeat(actor, 'focused-fascination'),
    bravado: actorHasFeat(actor, 'battledancer'),
    hasVirtuosic,
    virtuosicType,
  };
}

const RANK_LABELS = ['Необучен', 'Обучен', 'Эксперт', 'Мастер', 'Легенда'];

/** Навык, ранг и доступные пороги КС для «Лечения ран» / «Боевой медицины». */
export function treatWoundsConfig(actor: Any, kind: 'treat-wounds' | 'battle-medicine'): TreatWoundsConfig {
  const candidates = ['medicine'];
  if (actorHasFeat(actor, 'chirurgeon')) candidates.push('crafting');
  if (kind === 'treat-wounds' && actorHasFeat(actor, 'natural-medicine')) candidates.push('nature');
  if (actorHasFeat(actor, 'three-pecks-of-dew')) candidates.push('religion');

  let bestSkill = 'medicine';
  let bestRank = -1;
  let bestMod = -Infinity;
  for (const slug of candidates) {
    const stat = actor?.getStatistic?.(slug);
    if (!stat) continue;
    const rank = Number(stat.rank ?? (stat.proficient ? 1 : 0));
    const mod = Number(stat.check?.mod ?? stat.mod ?? 0);
    if (rank > bestRank || (rank === bestRank && mod > bestMod)) {
      bestSkill = slug;
      bestRank = rank;
      bestMod = mod;
    }
  }
  const rank = Math.max(0, bestRank);
  const mod = Number.isFinite(bestMod) ? bestMod : 0;
  const hasMagicHands = actorHasFeat(actor, 'magic-hands');
  const hasMedic = actorHasFeat(actor, 'medic-dedication');
  const rawTiers: { dc: 15 | 20 | 30 | 40; minRank: number; baseBonus: number; medicBonus: number; rankLabel: string }[] = [
    { dc: 15, minRank: 1, baseBonus: 0, medicBonus: 0, rankLabel: 'Обучен' },
    { dc: 20, minRank: 2, baseBonus: 10, medicBonus: 5, rankLabel: 'Эксперт' },
    { dc: 30, minRank: 3, baseBonus: 30, medicBonus: 10, rankLabel: 'Мастер' },
    { dc: 40, minRank: 4, baseBonus: 50, medicBonus: 15, rankLabel: 'Легенда' },
  ];
  const tiers: TreatWoundsTier[] = rawTiers.map((t) => {
    const medicBonus = hasMedic ? t.medicBonus : 0;
    const bonus = t.baseBonus + medicBonus;
    const allowed = rank >= t.minRank;
    return {
      dc: t.dc,
      minRank: t.minRank,
      bonus,
      baseBonus: t.baseBonus,
      medicBonus,
      label: bonus > 0 ? `КС ${t.dc} (${t.rankLabel}, +${bonus})` : `КС ${t.dc} (${t.rankLabel})`,
      allowed,
      ...(allowed ? {} : { reason: `Нужен ранг «${t.rankLabel}» (сейчас ${RANK_LABELS[rank] ?? 'Необучен'})` }),
    };
  });
  return {
    skill: bestSkill,
    skillShort: SKILL_SHORT[bestSkill] ?? bestSkill.slice(0, 3).toUpperCase(),
    mod,
    rank,
    hasMagicHands,
    hasMedic,
    tiers,
  };
}

export function hasActorFeat(actor: Any, slug: string): boolean {
  return actorHasFeat(actor, slug);
}

/** Читаемая строка оставшегося времени иммунитета или перезарядки. */
export function formatImmunityRemaining(seconds: number): string {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  if (s >= 86400) {
    const days = Math.floor(s / 86400);
    const hours = Math.floor((s % 86400) / 3600);
    return hours > 0 ? `${days} дн. ${hours} ч.` : `${days} дн.`;
  }
  if (s >= 3600) {
    const hours = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    return mins > 0 ? `${hours} ч. ${mins} мин.` : `${hours} ч.`;
  }
  if (s >= 60) return `${Math.ceil(s / 60)} мин.`;
  return `${Math.max(1, Math.round(s / 6))} раунд.`;
}

/** Состояние обхода иммунитета Боевой медицины от «Посвящения врача» (1/день, с Мастером медицины — 1/час). */
export function medicBypassStatus(healer: Any, worldTime: number): {
  hasFeat: boolean;
  available: boolean;
  cooldownSeconds: number;
  remaining: string | null;
} {
  if (!actorHasFeat(healer, 'medic-dedication')) {
    return { hasFeat: false, available: false, cooldownSeconds: 0, remaining: null };
  }
  const medRank = Number(healer?.getStatistic?.('medicine')?.rank ?? 0) || 0;
  const cooldownSeconds = medRank >= 3 ? 3600 : 86400;
  const usedAt = healer?.flags?.lodge?.medicBypassUsedAt;
  if (typeof usedAt !== 'number' || !Number.isFinite(usedAt)) {
    return { hasFeat: true, available: true, cooldownSeconds, remaining: null };
  }
  const elapsed = worldTime - usedAt;
  if (elapsed < 0 || elapsed >= cooldownSeconds) {
    return { hasFeat: true, available: true, cooldownSeconds, remaining: null };
  }
  return {
    hasFeat: true,
    available: false,
    cooldownSeconds,
    remaining: formatImmunityRemaining(cooldownSeconds - elapsed),
  };
}

/** Находит активный эффект иммунитета цели к Лечению ран или Боевой медицине от данного целителя. */
export function findActiveMedicineImmunity(
  healer: Any,
  receiver: Any,
  kind: 'treat-wounds' | 'battle-medicine',
): Any | null {
  const effects: Any[] = receiver?.itemTypes?.effect ?? [];
  let best: Any = null;
  let bestRem = -1;
  for (const eff of effects) {
    if (eff.isExpired || eff.remainingDuration?.expired === true) continue;
    const unit = eff.system?.duration?.unit;
    const timed = unit && unit !== 'unlimited' && unit !== 'encounter';
    const remRaw = eff.remainingDuration?.remaining;
    if (timed && typeof remRaw === 'number' && remRaw <= 0) continue;
    const source = eff._stats?.compendiumSource ?? eff.sourceId ?? eff.flags?.core?.sourceId ?? null;
    const slug = eff.slug ?? eff.system?.slug ?? null;
    if (kind === 'treat-wounds') {
      if (slug !== 'effect-treat-wounds-immunity' && source !== TREAT_WOUNDS_IMMUNITY_UUID) continue;
    } else {
      if (slug !== 'effect-battle-medicine-immunity' && source !== BATTLE_MEDICINE_IMMUNITY_UUID) continue;
      const effHealerId = eff.flags?.lodge?.healerId ?? null;
      const originActor = eff.system?.context?.origin?.actor ?? null;
      if (effHealerId) {
        if (effHealerId !== healer?.id) continue;
      } else if (originActor) {
        if (originActor !== healer?.uuid) continue;
      }
    }
    const rem = Number(eff.remainingDuration?.remaining ?? 0);
    if (!best || rem > bestRem) {
      best = eff;
      bestRem = rem;
    }
  }
  return best;
}

/** Длительность иммунитета к Лечению ран / Боевой медицине с учётом черт целителя и цели. */
export function medicineImmunityDuration(
  healer: Any,
  receiver: Any,
  kind: 'treat-wounds' | 'battle-medicine',
): { value: number; unit: 'minutes' | 'hours' | 'days'; label: string; reason: string | null } {
  if (kind === 'treat-wounds') {
    if (actorHasFeat(healer, 'continual-recovery')) {
      return { value: 10, unit: 'minutes', label: '10 мин.', reason: 'Непрерывное выздоровление' };
    }
    return { value: 1, unit: 'hours', label: '1 ч.', reason: null };
  }
  if (actorHasFeat(healer, 'forensic-medicine-methodology')) {
    return { value: 1, unit: 'hours', label: '1 ч.', reason: 'Методика судебной медицины' };
  }
  if (actorHasFeat(receiver, 'godless-healing')) {
    return { value: 1, unit: 'hours', label: '1 ч.', reason: 'Безбожное исцеление' };
  }
  if (actorHasFeat(receiver, 'robust-health')) {
    return { value: 1, unit: 'hours', label: '1 ч.', reason: 'Надёжное здоровье' };
  }
  return { value: 1, unit: 'days', label: '1 дн.', reason: null };
}

/** Собирает предупреждение о временном иммунитете цели(ей) для окна броска. */
export function medicineImmunityPreview(
  healer: Any,
  receivers: Any[],
  kind: 'treat-wounds' | 'battle-medicine',
  worldTime: number,
): MedicineImmunityPreview | null {
  const immuneTargets: { id: string; name: string; remaining: string }[] = [];
  for (const receiver of receivers) {
    if (!receiver) continue;
    const active = findActiveMedicineImmunity(healer, receiver, kind);
    if (!active) continue;
    const remSec = Number(active.remainingDuration?.remaining ?? 0);
    immuneTargets.push({
      id: String(receiver.id),
      name: String(receiver.name ?? 'Цель'),
      remaining: formatImmunityRemaining(remSec),
    });
  }
  if (!immuneTargets.length) return null;
  const medic = kind === 'battle-medicine' ? medicBypassStatus(healer, worldTime) : { hasFeat: false, available: false, cooldownSeconds: 0, remaining: null };
  return {
    kind,
    targetName: immuneTargets.map((t) => t.name).join(', '),
    remaining: immuneTargets.length === 1 ? immuneTargets[0]!.remaining : immuneTargets.map((t) => `${t.name}: ${t.remaining}`).join('; '),
    targets: immuneTargets,
    medicBypassAvailable: medic.available,
    ...(medic.hasFeat && !medic.available ? { medicBypassUsed: true, medicBypassCooldown: medic.remaining } : {}),
  };
}

export const EFFECT_AVERT_GAZE_UUID = 'Compendium.pf2e.other-effects.Item.ZXUOdZqUW22OX3ge';

function systemAction(slug: string): Any {
  if (slug === 'raise-a-shield') return { slug, name: 'PF2E.Actions.RaiseAShield.Title', traits: [], cost: 1, img: 'systems/pf2e/icons/actions/raise-a-shield.webp', variants: null };
  if (slug === 'battle-medicine') return G.game.pf2e.actions?.get?.(slug) ?? { slug, name: 'Боевая медицина', traits: ['healing', 'manipulate'], cost: 1, img: 'systems/pf2e/icons/actions/battle-medicine.webp', variants: null };
  if (slug === 'bon-mot') {
    return G.game.pf2e.actions?.get?.(slug) ?? {
      slug,
      name: 'Острота',
      traits: ['auditory', 'concentrate', 'emotion', 'linguistic', 'mental'],
      cost: 1,
      img: 'systems/pf2e/icons/actions/OneAction.webp',
      variants: null,
    };
  }
  if (slug === 'dirty-trick') {
    return G.game.pf2e.actions?.get?.(slug) ?? {
      slug,
      name: 'Грязный трюк',
      traits: ['attack', 'manipulate'],
      cost: 1,
      img: 'systems/pf2e/icons/actions/OneAction.webp',
      variants: null,
    };
  }
  if (slug === 'avert-gaze') {
    return G.game.pf2e.actions?.get?.(slug) ?? {
      slug,
      name: 'Отвести взгляд',
      traits: [],
      cost: 1,
      img: 'systems/pf2e/icons/actions/OneAction.webp',
      variants: null,
    };
  }
  if (slug === 'repair') {
    return {
      slug,
      name: 'Починить (щит)',
      traits: ['exploration', 'manipulate'],
      cost: null,
      img: 'systems/pf2e/icons/actions/OneAction.webp',
      variants: null,
    };
  }
  return G.game.pf2e.actions?.get?.(slug) ?? null;
}

/** Признаки базового действия PF2e (включая вариант) — для проверки срыва манипуляции и атак. */
export function basicActionTraits(slug: string, variantSlug?: string | null): string[] {
  const action = systemAction(slug);
  if (!action) return [];
  const variant = variantSlug ? action.variants?.get?.(variantSlug) : null;
  const raw = [...(action.traits ?? []), ...(variant?.traits ?? [])];
  if (slug === 'treat-wounds' || slug === 'battle-medicine' || slug === 'administer-first-aid' || slug === 'dirty-trick' || slug === 'repair') raw.push('manipulate');
  if (slug === 'dirty-trick') raw.push('attack');
  return [...new Set(raw.map((t: Any) => String(t).toLowerCase()).filter(Boolean))];
}

const keyOf = (entry: Entry): string => [entry.slug, entry.variant ?? '', entry.skill ?? ''].join('|');

/** Список базовых действий для актёра: с бонусом его навыка и пометкой, если нужна обученность. */
export function basicActionList(actor: Any): BasicActionView[] {
  const result: BasicActionView[] = [];
  const prefPerform = defaultPerformVariant(actor);
  for (const entry of ENTRIES) {
    if (entry.slug === 'battle-medicine' && !actorHasFeat(actor, 'battle-medicine')) continue;
    if (entry.slug === 'bon-mot' && !actorHasFeat(actor, 'bon-mot')) continue;
    if (entry.slug === 'dirty-trick' && !actorHasFeat(actor, 'dirty-trick')) continue;
    const effEntry = entry.slug === 'perform' ? { ...entry, variant: prefPerform } : entry;
    const action = systemAction(effEntry.slug);
    if (!action) continue;
    const variant = effEntry.variant ? action.variants?.get?.(effEntry.variant) : null;
    if (effEntry.variant && !variant) continue;
    const traits: string[] = [...(action.traits ?? []), ...(variant?.traits ?? [])];
    const section: ActionSection = effEntry.section ?? (traits.includes('downtime') ? 'downtime' : traits.includes('exploration') ? 'exploration' : 'encounter');
    let skill = effEntry.skill ?? null;
    let modifier: number | null = null;
    let rankOverride: number | null = null;
    if (effEntry.slug === 'recall-knowledge') {
      skill = 'recall-knowledge';
      modifier = null;
      rankOverride = 0;
    } else if (effEntry.slug === 'treat-wounds' || effEntry.slug === 'battle-medicine') {
      const cfg = treatWoundsConfig(actor, effEntry.slug);
      skill = cfg.skill;
      modifier = cfg.mod;
      rankOverride = cfg.rank;
    } else if (effEntry.slug === 'perform' && effEntry.variant) {
      const info = performVariantModifier(actor, effEntry.variant);
      modifier = info.modifier;
      rankOverride = info.rank;
    } else {
      try {
        const previews: Any[] = (variant ?? action).preview?.({ actor }) ?? [];
        const chosen = skill ? previews.find((preview) => preview.slug === skill) : previews.reduce((best: Any, preview: Any) => (!best || (preview.modifier ?? -99) > (best.modifier ?? -99) ? preview : best), null);
        if (chosen) {
          skill ??= String(chosen.slug);
          modifier = typeof chosen.modifier === 'number' ? chosen.modifier : null;
        }
      } catch {
        // Действие без проверки.
      }
      if (skill && modifier === null) {
        const statistic = actor.getStatistic?.(skill);
        if (statistic) modifier = statistic.check?.mod ?? statistic.mod ?? null;
      }
    }
    const statistic = skill ? actor.getStatistic?.(skill) : null;
    const rank = rankOverride ?? (statistic?.rank ?? (statistic?.proficient ? 1 : 0));
    const name = `${loc(action.name)}${variant?.name ? ` (${loc(variant.name)})` : ''}`;
    result.push({
      key: keyOf(effEntry),
      slug: effEntry.slug,
      variant: effEntry.variant ?? null,
      name,
      section,
      skill,
      skillShort: effEntry.slug === 'recall-knowledge' ? 'АВТО' : skill ? (SKILL_SHORT[skill] ?? skill.slice(0, 3).toUpperCase()) : null,
      modifier,
      untrained: Boolean(effEntry.trained && skill && !rank),
      rank: skill ? rank : undefined,
      attack: traits.includes('attack'),
      ...(traits.includes('secret') || effEntry.slug === 'recall-knowledge' ? { secret: true } : {}),
      glyph: glyphOf(variant?.cost ?? action.cost),
      img: typeof (variant?.img ?? action.img) === 'string' ? (variant?.img ?? action.img) : null,
      uuid: BASIC_ACTION_UUIDS[effEntry.slug] ?? null,
    });
  }
  return result.sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Что запускать: действие и параметры. */
export interface BasicActionRequest {
  key: string;
  /** Штраф за множественную атаку: 0, 1 (−5) или 2 (−10). */
  map?: 0 | 1 | 2;
  targetId?: string | null;
  /** Несколько целей для одновременного броска с одним ШМА. */
  targetIds?: string[];
  /** Выбранный навык (например, для «Помощь»). */
  statistic?: string | null;
  /** Порог КС для «Лечения ран» / «Боевой медицины». */
  dcTier?: 15 | 20 | 30 | 40;
  /** Явно заданная сложность (например, из ссылки [[/act ... dc=22]] в карточке). */
  dc?: number | null;
  /** Выбранный щит для действия «Починить». */
  repairItemId?: string | null;
}

export interface AidStatisticCandidate {
  slug: string;
  label: string;
  mod: number;
  rank: number;
}

const AID_STAT_SLUGS = [
  'perception',
  'acrobatics',
  'arcana',
  'athletics',
  'crafting',
  'deception',
  'diplomacy',
  'intimidation',
  'medicine',
  'nature',
  'occultism',
  'performance',
  'religion',
  'society',
  'stealth',
  'survival',
  'thievery',
];

/** Варианты статистики для действия «Помощь»: Восприятие, все навыки и Знания актёра. */
export function aidStatisticCandidates(actor: Any): AidStatisticCandidate[] {
  const slugs = new Set<string>(AID_STAT_SLUGS);
  for (const key of Object.keys(actor?.skills ?? {})) slugs.add(key);
  const out: AidStatisticCandidate[] = [];
  for (const slug of slugs) {
    const stat = actor?.getStatistic?.(slug);
    if (!stat) continue;
    const mod = Number(stat.check?.mod ?? stat.mod ?? 0);
    const rank = Number(stat.rank ?? (stat.proficient ? 1 : 0));
    const baseLabel = loc(stat.label || SKILL_SHORT[slug] || slug);
    out.push({ slug, label: baseLabel, mod, rank });
  }
  return out.sort((a, b) => b.mod - a.mod || a.label.localeCompare(b.label, 'ru'));
}

/** Чем эффекты «одинаковые»: запись библиотеки, из которой взят эффект, исходное заклинание или его метка. */
function effectKey(effect: Any): string | null {
  const fromSpell = effect?.flags?.lodge?.fromSpellUuid;
  if (typeof fromSpell === 'string' && fromSpell) return `spell:${fromSpell}`;
  const source = effect?._stats?.compendiumSource ?? effect?.flags?.core?.sourceId ?? effect?.sourceId ?? null;
  const slug = effect?.slug ?? effect?.system?.slug ?? null;
  const perHealer =
    slug === 'effect-battle-medicine-immunity' ||
    source === 'Compendium.pf2e.feat-effects.Item.2XEYQNZTCGpdkyR6' ||
    effect?.flags?.lodge?.perHealerImmunity === true;
  const perActor = effect?.flags?.lodge?.perActorImmunity === true;
  const healerKey = perHealer
    ? String(effect?.flags?.lodge?.healerId ?? effect?.system?.context?.origin?.actor ?? '')
    : perActor
      ? String(effect?.flags?.lodge?.originActorId ?? effect?.system?.context?.origin?.actor ?? '')
      : '';
  const suffix = healerKey ? `|healer:${healerKey}` : '';
  if (typeof source === 'string' && source) return `${source}${suffix}`;
  return typeof slug === 'string' && slug ? `slug:${slug}${suffix}` : null;
}

/** Ищет активный временный эффект от конкретного актёра (иммунитет к Деморализации, настороженность к Отвлечению). */
export function findActivePerActorEffect(
  origin: Any,
  receiver: Any,
  slug: string,
): Any | null {
  const effects: Any[] = receiver?.itemTypes?.effect ?? [];
  let best: Any = null;
  let bestRem = -1;
  for (const eff of effects) {
    if (eff.isExpired || eff.remainingDuration?.expired === true) continue;
    const unit = eff.system?.duration?.unit;
    const timed = unit && unit !== 'unlimited' && unit !== 'encounter';
    const remRaw = eff.remainingDuration?.remaining;
    if (timed && typeof remRaw === 'number' && remRaw <= 0) continue;
    const effSlug = eff.slug ?? eff.system?.slug ?? null;
    if (effSlug !== slug) continue;
    const originActorId = eff.flags?.lodge?.originActorId ?? null;
    const originActorUuid = eff.system?.context?.origin?.actor ?? null;
    if (originActorId) {
      if (originActorId !== origin?.id) continue;
    } else if (originActorUuid) {
      if (originActorUuid !== origin?.uuid) continue;
    }
    const rem = Number(eff.remainingDuration?.remaining ?? 0);
    if (!best || rem > bestRem) {
      best = eff;
      bestRem = rem;
    }
  }
  return best;
}

/** Предупреждение о 10-минутном иммунитете цели к Деморализации от данного актёра. */
export function demoralizeImmunityPreview(
  actor: Any,
  targets: Any[],
): { kind: 'demoralize'; targetName: string; remaining: string; targets: { id: string; name: string; remaining: string }[] } | null {
  const immune: { id: string; name: string; remaining: string }[] = [];
  for (const t of targets) {
    if (!t) continue;
    const eff = findActivePerActorEffect(actor, t, 'lodge-demoralize-immunity');
    if (!eff) continue;
    const remSec = Number(eff.remainingDuration?.remaining ?? 0);
    immune.push({
      id: String(t.id),
      name: String(t.name ?? 'Цель'),
      remaining: formatImmunityRemaining(remSec),
    });
  }
  if (!immune.length) return null;
  return {
    kind: 'demoralize',
    targetName: immune.map((t) => t.name).join(', '),
    remaining: immune.length === 1 ? immune[0]!.remaining : immune.map((t) => `${t.name}: ${t.remaining}`).join('; '),
    targets: immune,
  };
}

/** Проверяет, есть ли общий язык между деморализующим и целью (с учётом черты «Устрашающий взгляд»). */
export function demoralizeLanguageCheck(
  actor: Any,
  target: Any | null,
): { penalty: boolean; hasGlare: boolean; sharedLanguages: string[] } {
  const hasGlare = actorHasFeat(actor, 'intimidating-glare');
  if (!target || hasGlare) {
    return { penalty: false, hasGlare, sharedLanguages: [] };
  }
  const readLangs = (a: Any): string[] => {
    const raw: unknown[] = [
      ...(Array.isArray(a?.system?.details?.languages?.value) ? a.system.details.languages.value : []),
      ...(Array.isArray(a?.system?.traits?.languages?.value) ? a.system.traits.languages.value : []),
    ];
    return [...new Set(raw.map((l) => String(l).trim().toLowerCase()).filter(Boolean))].map((l) =>
      l === 'taldane' ? 'common' : l,
    );
  };
  const actorLangs = readLangs(actor);
  const targetLangs = readLangs(target);
  const shared = actorLangs.filter((l) => targetLangs.includes(l));
  return {
    penalty: shared.length === 0,
    hasGlare: false,
    sharedLanguages: shared,
  };
}

/** Проверяет 1-минутную настороженность цели к действию «Создать отвлечение» от данного актёра (+4 к КС Восприятия). */
export function diversionAlertnessPreview(
  actor: Any,
  target: Any | null,
): { targetName: string; remaining: string; dcBonus: number } | null {
  if (!target) return null;
  const eff = findActivePerActorEffect(actor, target, 'lodge-diversion-alertness');
  if (!eff) return null;
  const remSec = Number(eff.remainingDuration?.remaining ?? 0);
  return {
    targetName: String(target.name ?? 'Цель'),
    remaining: formatImmunityRemaining(remSec),
    dcBonus: 4,
  };
}

/** Находит актёра, который сейчас держит цель (из эффекта «Схватить» / «Захватить»). */
export function findGrapplerOf(actor: Any): Any | null {
  if (!actor) return null;
  const effects: Any[] = actor.itemTypes?.effect ?? [];
  for (const eff of effects) {
    if (eff.isExpired || eff.remainingDuration?.expired === true) continue;
    const slug = eff.slug ?? eff.system?.slug ?? '';
    const grapplerId = eff.flags?.lodge?.grapplerId;
    if (typeof grapplerId === 'string' && grapplerId) {
      const grappler = G.game?.actors?.get?.(grapplerId) ?? null;
      if (grappler && !grappler.isDead) return grappler;
    }
    if (slug === 'lodge-grapple-grabbed' || slug === 'lodge-grapple-restrained') {
      const originUuid = eff.system?.context?.origin?.actor;
      if (typeof originUuid === 'string' && originUuid) {
        const originActor = G.game?.actors?.find?.((a: Any) => a.uuid === originUuid) ?? null;
        if (originActor && !originActor.isDead) return originActor;
      }
    }
  }
  return null;
}

/** КС Атлетики актёра (для действия «Вырваться»). */
export function athleticsDcOf(actor: Any): number {
  const stat = actor?.getStatistic?.('athletics') ?? actor?.skills?.athletics;
  const dc = Number(stat?.dc?.value);
  if (Number.isFinite(dc) && dc > 0) return Math.trunc(dc);
  const mod = Number(stat?.check?.mod ?? stat?.mod ?? 0) || 0;
  return 10 + Math.trunc(mod);
}

/** КС Восприятия актёра (для «Создать отвлечение»). */
export function perceptionDcOfActor(actor: Any): number {
  const dc = Number(actor?.perception?.dc?.value ?? actor?.system?.perception?.dc);
  if (Number.isFinite(dc) && dc > 0) return Math.trunc(dc);
  const mod = Number(actor?.perception?.mod ?? actor?.system?.perception?.mod ?? 0) || 0;
  return 10 + Math.trunc(mod);
}

/** Какие эффекты у актёра есть сейчас — до действия, чтобы потом найти повторы. */
export function effectIds(actor: Any): Set<string> {
  return new Set<string>((actor?.itemTypes?.effect ?? []).map((effect: Any) => String(effect.id)));
}

/**
 * Эффект от действия не накладывается повторно : «Укрыться» дважды — одно укрытие.
 * Новый эффект заменяет прежний такой же — так обновляется длительность и можно сменить степень
 * (малое → обычное укрытие), а бесконечно набрать нельзя.
 */
export async function replaceRepeatedEffects(actor: Any, before: Set<string>, options: { preserveTempHp?: boolean } = {}): Promise<void> {
  const prevTemp = Math.max(0, Number(actor?.system?.attributes?.hp?.temp ?? 0) || 0);
  const effects: Any[] = actor?.itemTypes?.effect ?? [];
  const created = effects.filter((effect) => !before.has(String(effect.id)));
  const stale = new Set<string>();
  for (const effect of created) {
    const key = effectKey(effect);
    if (!key) continue;
    for (const old of effects) if (before.has(String(old.id)) && effectKey(old) === key) stale.add(String(old.id));
  }
  const live = [...stale].filter((id) => actor.items.has(id));
  // Правило PF2e: при получении новых временных ОЗ остаётся большее значение.
  // Переводим tempSource на новый эффект ДО удаления старого, чтобы TempHPRuleElement.onDelete не сбросил hp.temp в 0.
  const hpSource = actor?._source?.system?.attributes?.hp;
  const curTempSource = hpSource?.tempSource ?? hpSource?.tempsource ?? null;
  if (options.preserveTempHp !== false && prevTemp > 0 && curTempSource && live.includes(String(curTempSource))) {
    const newTempEff = created.find((e) => Array.isArray(e?.system?.rules) && e.system.rules.some((r: Any) => r?.key === 'TempHP'));
    await actor.update({ 'system.attributes.hp.tempSource': newTempEff ? String(newTempEff.id) : null });
  }
  if (live.length) await actor.deleteEmbeddedDocuments('Item', live);
  // Дополнительная страховка: если после удаления hp.temp всё же упал — восстанавливаем максимум.
  if (options.preserveTempHp !== false && live.length) {
    const afterTemp = Math.max(0, Number(actor?.system?.attributes?.hp?.temp ?? 0) || 0);
    const keepTemp = Math.max(prevTemp, afterTemp);
    if (keepTemp > afterTemp) {
      await actor.update({ 'system.attributes.hp.temp': keepTemp });
    }
  }
}

/** Запускает базовое действие системы. */
export async function runBasicAction(
  actor: Any,
  request: BasicActionRequest,
  target: Any,
): Promise<{ title: string; checked: boolean; note: string | null; slug: string; variant: string | null; skillUsed: string | null }> {
  const [slug, variantSlug, skill] = request.key.split('|');
  const entry =
    ENTRIES.find((candidate) => keyOf(candidate) === request.key) ??
    ENTRIES.find(
      (candidate) =>
        candidate.slug === slug &&
        (!variantSlug || candidate.variant === variantSlug) &&
        (!skill || candidate.skill === skill),
    ) ??
    ENTRIES.find((candidate) => candidate.slug === slug);
  if (!entry || !slug) throw new Error('Такого действия нет');
  if (slug === 'raise-a-shield') {
    const shield = actor.heldShield;
    if (!shield) throw new Error('Щит не в руке: сначала возьми его в руку во вкладке «Инвентарь»');
    if (Number(shield.system?.hp?.value ?? 0) <= 0) throw new Error('Щит уничтожен: поднять нельзя');
    if (shield.isBroken) throw new Error('Щит сломан');
    await G.game.pf2e.actions.raiseAShield({ actors: [actor] });
    return {
      title: loc('PF2E.Actions.RaiseAShield.Title'),
      checked: false,
      note: actor.system.attributes.shield?.raised ? 'щит поднят' : 'щит опущен',
      slug,
      variant: variantSlug || null,
      skillUsed: null,
    };
  }
  if (slug === 'avert-gaze') {
    const doc = G.fromUuidSync?.(EFFECT_AVERT_GAZE_UUID);
    if (!doc || doc.documentName !== 'Item') throw new Error('Эффект «Отвести взгляд» не найден в библиотеке');
    const source = doc.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: EFFECT_AVERT_GAZE_UUID };
    source.system = {
      ...(source.system ?? {}),
      context: {
        origin: { actor: actor.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: actor.uuid, token: null },
        roll: null,
      },
    };
    const before = effectIds(actor);
    await actor.createEmbeddedDocuments('Item', [source]);
    await replaceRepeatedEffects(actor, before);
    return {
      title: 'Отвести взгляд',
      checked: false,
      note: '+2 обстоятельства к спасброскам против зрительных эффектов до начала следующего хода',
      slug,
      variant: null,
      skillUsed: null,
    };
  }
  const action = systemAction(slug);
  if (!action) throw new Error('Такого действия нет в системе');
  const chosenSkill = request.statistic || skill || entry.skill || undefined;
  const options: Any = { actors: [actor], statistic: chosenSkill, variant: variantSlug || undefined };
  if (target) options.target = target;
  if (request.map) options.multipleAttackPenalty = request.map;
  if (typeof request.dc === 'number' && Number.isFinite(request.dc) && request.dc > 0) {
    options.difficultyClass = { value: Math.trunc(request.dc) };
  }
  if (slug === 'administer-first-aid' && target && !options.difficultyClass) {
    if (variantSlug === 'stabilize') {
      const baseRecDc = Number(target.attributes?.dying?.recoveryDC ?? target.system?.attributes?.dying?.recoveryDC ?? 10) || 10;
      const dyingVal = Number(target.getCondition?.('dying')?.value ?? 0) || 0;
      if (dyingVal > 0) options.difficultyClass = { value: 5 + baseRecDc + dyingVal };
    } else if (variantSlug === 'stop-bleeding') {
      const bleed = (target.itemTypes?.condition ?? []).find(
        (c: Any) => c.slug === 'persistent-damage' && c.system?.persistent?.damageType === 'bleed',
      );
      if (bleed) options.difficultyClass = { value: Number(bleed.system?.persistent?.dc ?? 15) || 15 };
    }
  }
  if (slug === 'escape' && target && !options.difficultyClass) {
    options.difficultyClass = { value: athleticsDcOf(target), label: 'КС Атлетики' };
  }
  if (slug === 'create-a-diversion' && target && !options.difficultyClass) {
    const alert = diversionAlertnessPreview(actor, target);
    const baseDc = perceptionDcOfActor(target);
    if (alert) {
      options.difficultyClass = { value: baseDc + alert.dcBonus, label: `КС Восприятия (+${alert.dcBonus} настороженность)` };
    } else {
      options.difficultyClass = { value: baseDc };
    }
  }
  if (slug === 'perform' && variantSlug) {
    const virtType = virtuosicPerformanceType(actor);
    const extraOpts = [`action:perform:${variantSlug}`];
    if (virtType && virtType === variantSlug) {
      // Virtuosic Performer использует action:perform:{item|flags.system.rulesSelections.performanceType}
      extraOpts.push(`action:perform:${virtType}`);
    }
    options.rollOptions = extraOpts;
  }
  if (slug === 'bon-mot' || slug === 'dirty-trick') {
    const statSlug = slug === 'bon-mot' ? 'diplomacy' : 'thievery';
    const stat = actor.getStatistic?.(statSlug);
    if (!stat) throw new Error(`У актёра нет навыка «${statSlug}»`);
    const against = slug === 'bon-mot' ? 'will' : 'reflex';
    const dcObj =
      options.difficultyClass ??
      (target
        ? (() => {
            const defStat = target.getStatistic?.(against);
            const dcVal = Number(defStat?.dc?.value ?? (typeof defStat?.mod === 'number' ? 10 + defStat.mod : NaN));
            return Number.isFinite(dcVal) ? { value: Math.trunc(dcVal) } : { slug: against };
          })()
        : undefined);
    const checkParams: Any = {
      dc: dcObj,
      title: slug === 'bon-mot' ? 'Острота' : 'Грязный трюк',
      traits: basicActionTraits(slug),
      extraRollOptions: [`action:${slug}`],
      ...(slug === 'dirty-trick' ? { attackNumber: (request.map ?? 0) + 1 } : {}),
      ...(target ? { target } : {}),
    };
    await stat.check.roll(checkParams);
    return {
      title: slug === 'bon-mot' ? 'Острота' : 'Грязный трюк',
      checked: true,
      note: null,
      slug,
      variant: null,
      skillUsed: statSlug,
    };
  }
  const variant = variantSlug ? action.variants?.get?.(variantSlug) : null;
  const hasCheck = Boolean(entry.skill || chosenSkill) || typeof (variant ?? action).preview === 'function';
  const before = effectIds(actor);
  await (variant ?? action).use(options);
  await replaceRepeatedEffects(actor, before);
  return {
    title: `${loc(action.name)}${variant?.name ? ` (${loc(variant.name)})` : ''}`,
    checked: hasCheck,
    note: null,
    slug,
    variant: variantSlug || null,
    skillUsed: chosenSkill ?? null,
  };
}

/** Что получилось при «Использовать» у действия из листа. */
export interface ActionUse {
  name: string;
  /** Эффект, который повесился сам (на себя или цель). */
  selfEffect: string | null;
  /** Сколько использований осталось: «0 из 1 в день». */
  frequency: string | null;
  /** Подсказка: что делать дальше (для «Блока щитом» — нажать «Блок» под уроном). */
  hint: string | null;
  /** Нужно ли открыть карточку способности (нет эффекта или смешанная способность с бросками/уроном). */
  openCard?: boolean;
  /** Дополнительные заметки (снята прежняя стойка, Переполнение погасило ауру, напоминание про ауру и т. п.). */
  notes?: string[];
  /** Действие отменено пользователем в окне выбора. */
  cancelled?: boolean;
}

/**
 * «Использовать» действие или реакцию из листа — как кнопка в листе Foundry:
 * тратится использование (если они считаются), накладывается эффект (доспех, стойка, бафф/дебафф),
 * учитывается взаимоисключение стоек, Кинетическая аура и Переполнение.
 */
export async function useItemAction(
  actor: Any,
  itemId: string,
  options: { targetIds?: string[]; ask?: AskChoiceFn | null; createShield?: boolean | null } = {},
): Promise<ActionUse> {
  const item = actor.items.get(itemId);
  if (!item) throw new Error('Этого действия у актёра уже нет');
  const slug = String(item.slug ?? item.system?.slug ?? '').toLowerCase();
  const itemTraits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  const notes: string[] = [];

  const isHuntPrey =
    slug === 'hunt-prey' ||
    item.system?.selfEffect?.uuid === 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ';
  let preyTarget: Any = null;
  if (isHuntPrey) {
    const targetIds = (options.targetIds ?? []).filter((id) => typeof id === 'string' && id.length > 0 && id !== actor.id);
    const primaryTargetId = targetIds[0] ?? null;
    if (!primaryTargetId) throw new Error('Сначала выбери цель для «Выслеживания добычи»');
    preyTarget = G.game?.actors?.get?.(primaryTargetId) ?? null;
    if (!preyTarget) throw new Error('Выбранная цель не найдена');
  }

  const frequency = item.system?.frequency;
  if (frequency && typeof frequency.max === 'number' && frequency.max > 0) {
    if ((frequency.value ?? 0) <= 0) {
      throw new Error(`«${item.name}»: использования закончились — восстановятся по времени или после отдыха`);
    }
  }

  const resolved = resolveActionEffect(actor, item);
  const selectedTargets: Any[] = (options.targetIds ?? [])
    .filter((id) => typeof id === 'string' && id.length > 0)
    .map((id) => G.game?.actors?.get?.(id))
    .filter(Boolean);
  const selectedEnemies = selectedTargets.filter((t) => t.id !== actor.id);

  // Определяем получателей эффекта по режиму цели (себе / союзникам / врагам).
  const resolveRecipients = (mode: 'self' | 'ally' | 'enemy'): Any[] => {
    if (mode === 'self') return [actor];
    if (mode === 'enemy') {
      if (!selectedEnemies.length) throw new Error(`Сначала выбери цель для «${item.name}»`);
      return selectedEnemies;
    }
    // ally: если выбрана цель — вешаем на выбранную цель, иначе на себя.
    return selectedTargets.length ? selectedTargets : [actor];
  };

  // Проверяем выбор эффекта ДО траты использования (чтобы отмена не тратила частоту).
  let chosenCompendiumUuid: string | null = null;
  if (resolved?.kind === 'compendium' && resolved.compendiumEffects?.length) {
    if (resolved.compendiumEffects.length === 1) {
      chosenCompendiumUuid = resolved.compendiumEffects[0]!.uuid;
    } else if (options.ask) {
      const picked = await options.ask({
        title: String(item.name),
        prompt: 'Выберите эффект для наложения:',
        item: String(item.name),
        choices: resolved.compendiumEffects.map((e) => {
          const d = G.fromUuidSync?.(e.uuid);
          return { label: e.name, img: typeof d?.img === 'string' ? d.img : null, uuid: e.uuid };
        }),
        allowNone: true,
      });
      if (picked === null || picked === undefined) {
        return { name: item.name, selfEffect: null, frequency: null, hint: null, cancelled: true };
      }
      chosenCompendiumUuid = resolved.compendiumEffects[picked]?.uuid ?? resolved.compendiumEffects[0]!.uuid;
    } else {
      chosenCompendiumUuid = resolved.compendiumEffects[0]!.uuid;
    }
  }

  // Кинетик: мягкое напоминание, если Кинетическая аура не активна при использовании импульса.
  const isImpulse = itemTraits.includes('impulse') && slug !== 'channel-elements' && slug !== 'kinetic-aura';
  const isOverflow = itemTraits.includes('overflow');
  if (isImpulse && !hasActiveKineticAura(actor)) {
    notes.push('Напоминание: Кинетическая аура сейчас не активна (можно включить через «Проведение стихий»)');
  }

  let selfEffect: string | null = null;
  let extraHint: string | null = null;

  try {
    if (resolved?.kind === 'conjured-armor' && resolved.conjuredArmorSlug) {
      const armorRes = await applyConjuredArmorImpulse(actor, item, resolved.conjuredArmorSlug, {
        ask: options.ask,
        createShield: options.createShield,
      });
      selfEffect = armorRes.effectName;
      if (armorRes.note) notes.push(armorRes.note);
    } else if (resolved?.kind === 'synthetic' && resolved.syntheticSlug) {
      const spec = SYNTHETIC_ACTION_EFFECTS[resolved.syntheticSlug];
      if (spec) {
        const recipients = resolveRecipients(spec.targetMode);
        const built = await spec.build(actor, item, options.ask);
        if (built) {
          if (built.raiseShield && G.game?.pf2e?.actions?.raiseAShield) {
            await G.game.pf2e.actions.raiseAShield({ actors: [actor] });
            selfEffect = built.label;
          } else if (built.effectSource) {
            const applyingStance = isStanceEffect(built.effectSource);
            const appliedNames: string[] = [];
            for (const target of recipients) {
              const src = JSON.parse(JSON.stringify(built.effectSource));
              if (src.system?.context?.target) src.system.context.target.actor = target.uuid;
              const before = effectIds(target);
              const created = await target.createEmbeddedDocuments('Item', [src]);
              await replaceRepeatedEffects(target, before);
              if (applyingStance && target.id === actor.id) {
                const keep = new Set<string>((created ?? []).map((c: Any) => String(c.id)));
                const ended = await clearOtherStances(target, keep);
                if (ended.length) notes.push(`Снята прежняя стойка: ${ended.join(', ')}`);
              }
              appliedNames.push(target.id === actor.id ? built.label : `${built.label} → ${target.name}`);
            }
            selfEffect = appliedNames.join('; ');
          }
          if (built.note) notes.push(built.note);
        }
      }
    } else if (resolved?.kind === 'compendium' && chosenCompendiumUuid) {
      const effect = G.fromUuidSync(chosenCompendiumUuid);
      if (effect && effect.type === 'effect') {
        const recipients = isHuntPrey ? [actor] : resolveRecipients(resolved.targetMode);
        const validTraits = G.CONFIG.PF2E.effectTraits ?? {};
        const applyingStance = itemTraits.includes('stance') || isStanceEffect(effect);
        const appliedNames: string[] = [];

        for (const target of recipients) {
          const source = effect.toObject();
          delete source._id;
          source._stats = { ...(source._stats ?? {}), compendiumSource: effect.uuid ?? chosenCompendiumUuid };
          const cleanedRules = Array.isArray(source.system?.rules)
            ? source.system.rules.filter((rule: Any) => rule?.key !== 'TokenMark')
            : source.system?.rules;
          const mergedTraits = [
            ...new Set([
              ...(Array.isArray(source.system?.traits?.value) ? source.system.traits.value : []),
              ...itemTraits.filter((trait: string) => trait in validTraits),
            ]),
          ];
          const originLevel = Math.max(1, Math.trunc(Number(actor.level ?? 1) || 1));
          source.system = {
            ...(source.system ?? {}),
            ...(Array.isArray(cleanedRules) ? { rules: cleanedRules } : {}),
            level: { value: Number(source.system?.level?.value ?? 0) > 0 ? Number(source.system.level.value) : originLevel },
            context: {
              origin: {
                actor: actor.uuid,
                token: null,
                item: item.uuid,
                spellcasting: null,
                rollOptions: item.getOriginData?.().rollOptions ?? [],
              },
              target: { actor: target.uuid, token: null },
              roll: null,
            },
            traits: { ...(source.system?.traits ?? {}), value: mergedTraits },
          };
          if (applyingStance) {
            source.flags = {
              ...(source.flags ?? {}),
              lodge: {
                ...(source.flags?.lodge ?? {}),
                isStance: true,
                ...(itemTraits.includes('impulse') ? { kineticStance: true } : {}),
              },
            };
          }
          if (isHuntPrey && preyTarget) {
            source.flags = {
              ...(source.flags ?? {}),
              lodge: { ...(source.flags?.lodge ?? {}), huntedPreyTargetIds: [preyTarget.id] },
            };
          }
          const before = effectIds(target);
          const created = await target.createEmbeddedDocuments('Item', [source]);
          await replaceRepeatedEffects(target, before);
          if (applyingStance && target.id === actor.id) {
            const keep = new Set<string>((created ?? []).map((c: Any) => String(c.id)));
            const ended = await clearOtherStances(target, keep);
            if (ended.length) notes.push(`Снята прежняя стойка: ${ended.join(', ')}`);
          }
          const baseName = isHuntPrey && preyTarget ? `${effect.name}: ${preyTarget.name}` : String(effect.name);
          appliedNames.push(target.id === actor.id ? baseName : `${baseName} → ${target.name}`);
        }
        selfEffect = appliedNames.join('; ');
      }
    } else if (resolved?.kind === 'stance-fallback') {
      const src = buildFallbackStanceEffect(actor, item);
      const before = effectIds(actor);
      const created = await actor.createEmbeddedDocuments('Item', [src]);
      await replaceRepeatedEffects(actor, before);
      const keep = new Set<string>((created ?? []).map((c: Any) => String(c.id)));
      const ended = await clearOtherStances(actor, keep);
      if (ended.length) notes.push(`Снята прежняя стойка: ${ended.join(', ')}`);
      selfEffect = String(src.name);
    }
  } catch (err) {
    if ((err as Error).message === 'Активация отменена') {
      return { name: item.name, selfEffect: null, frequency: null, hint: null, cancelled: true };
    }
    throw err;
  }

  // Списываем частоту использования только после успешной активации.
  if (frequency && typeof frequency.max === 'number' && frequency.max > 0) {
    await item.update({ 'system.frequency.value': frequency.value - 1 });
  }

  // Переполнение (Overflow): автоматически гасит Кинетическую ауру и связанные с ней стойки импульсов.
  if (isOverflow) {
    const ov = await deactivateKineticAuraForOverflow(actor);
    if (ov.deactivated) {
      notes.push(
        ov.endedStances.length
          ? `Переполнение: Кинетическая аура погасла (сняты стойки: ${ov.endedStances.join(', ')})`
          : 'Переполнение: Кинетическая аура погасла',
      );
    } else if (ov.endedStances.length) {
      notes.push(`Переполнение: сняты стойки импульсов (${ov.endedStances.join(', ')})`);
    }
  }

  const after = actor.items.get(itemId)?.system?.frequency;
  const per = after?.per ? G.CONFIG.PF2E.frequencies?.[after.per] : null;
  if (slug === 'shield-block') extraHint = 'Блок щитом делается кнопкой «Блок» под броском урона';
  const hasRolls = actionHasInlineRolls(item);
  const openCard = !selfEffect || hasRolls;

  return {
    name: item.name,
    selfEffect,
    frequency: after?.max ? `${after.value} из ${after.max}${per ? ` ${loc(per).toLowerCase()}` : ''}` : null,
    hint: extraHint ?? (notes.length ? notes.join(' · ') : null),
    openCard,
    ...(notes.length ? { notes } : {}),
  };
}
