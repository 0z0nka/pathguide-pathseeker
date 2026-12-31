/**
 * Спецмеханики классов :
 *  - Тауматург (Эксплуатировать уязвимость, Смертельная слабость / Личная антитеза, Орудия и Усиление)
 *  - Анимист (10 официальных Явлений духов, дневная сонастройка, переключение основного явления,
 *    автовыдача знаний, заклинаний явлений и сосудного фокус-заклинания).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

import { levelDc } from './view.ts';

type Any = any;
const G = globalThis as Any;

// ---------------------------------------------------------------------------
// Тауматург (PF2e Remaster / Dark Archive + pf2e-thaum-vuln)
// ---------------------------------------------------------------------------

export interface ThaumaturgeWeaknessInfo {
  type: string;
  label: string;
  value: number;
  exception: string | null;
}

export interface ThaumaturgeImplementView {
  slug: string;
  name: string;
  tier: 'initiate' | 'adept' | 'paragon';
  active: boolean;
  intensifyActive: boolean;
  hasToggle: boolean;
  hasIntensify: boolean;
}

export interface ThaumaturgeExploitView {
  kind: 'mortal' | 'antithesis';
  targetId: string | null;
  targetName: string;
  value: number;
  weaknesses: ThaumaturgeWeaknessInfo[];
  criticalSuccess: boolean;
}

export interface ThaumaturgeView {
  isThaumaturge: boolean;
  level: number;
  esotericSkill: { slug: string; label: string; mod: number };
  personalAntithesisValue: number;
  hasIntensify: boolean;
  hasEsotericWarden: boolean;
  activeExploit: ThaumaturgeExploitView | null;
  critFailOffGuard: boolean;
  implements: ThaumaturgeImplementView[];
  esotericWardenActive: boolean;
}

const EV_ACTOR_EFFECT_UUID = {
  mortal: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.N0jy0FFGS7ViTvs9',
  antithesis: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.EGY7Rxcxwv1aEyHL',
} as const;

const EV_TARGET_EFFECT_UUID = {
  mortal: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.q2TMJ31MwLNJV1jA',
  antithesis: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.dNpf1EDKJ6fgNL42',
} as const;

const EV_CRIT_FAIL_UUID = 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.Xuwb7a6jCWkFS0lI';
const ESOTERIC_WARDEN_UUID = 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.fufcXy1CEMvxmgWt';

interface ImplementMeta {
  slug: string;
  name: string;
  effectUuid?: string;
  effectUuidsByTier?: { initiate: string; adept?: string; paragon?: string };
  intensifyUuid?: string;
}

const IMPLEMENT_CATALOG: ImplementMeta[] = [
  {
    slug: 'amulet',
    name: 'Амулет',
    effectUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.FWdzwEJBJjq18Zep',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.icPIf1hOBOVmWtL1',
  },
  {
    slug: 'bell',
    name: 'Колокольчик',
  },
  {
    slug: 'chalice',
    name: 'Чаша',
    effectUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.ZLBlD9tMHjrNLhIn',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.AGSDsV0CL1Bx681Z',
  },
  {
    slug: 'lantern',
    name: 'Фонарь',
    effectUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.pUHhRMzKWkHeHUo4',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.atECc1SuDgUqNakg',
  },
  {
    slug: 'mirror',
    name: 'Зеркало',
  },
  {
    slug: 'regalia',
    name: 'Регалия',
    effectUuidsByTier: {
      initiate: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.W0hOUNf7dJHmJ63j',
      adept: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.lr1UVbxaToPGdSvw',
      paragon: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.rrxQvikt1U3qe4Jx',
    },
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.qHe8lT8ROOKwFNkg',
  },
  {
    slug: 'shield',
    name: 'Щит',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.1VALNTPWbaw78ktr',
  },
  {
    slug: 'tome',
    name: 'Фолиант',
    effectUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.lDKArhqx0hBtwVRQ',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.d0gHXzfsHj6OpV54',
  },
  {
    slug: 'wand',
    name: 'Жезл',
  },
  {
    slug: 'weapon',
    name: 'Оружие',
    intensifyUuid: 'Compendium.pf2e-thaum-vuln.thaumaturge-effects.Item.9tc7D61ZL6yzXYZ2',
  },
];

function itemSlug(item: Any): string {
  return String(item?.slug ?? item?.system?.slug ?? '').toLowerCase();
}

function sourceUuidOf(item: Any): string {
  return String(item?._stats?.compendiumSource ?? item?.flags?.core?.sourceId ?? '');
}

export function isThaumaturgeActor(actor: Any): boolean {
  if (!actor || actor.type !== 'character') return false;
  if (actor.class?.slug === 'thaumaturge') return true;
  for (const item of actor.items ?? []) {
    const slug = itemSlug(item);
    if (slug === 'exploit-vulnerability' || slug === 'thaumaturge' || slug === 'thaumaturge-dedication' || slug === 'glimpse-vulnerability' || slug === 'implement-initiate') return true;
  }
  return false;
}

export function findEsotericSkill(actor: Any): { slug: string; label: string; mod: number } {
  const skills: Record<string, Any> = actor?.skills ?? {};
  // Предпочтение: lore-навык Esoteric Lore
  for (const [slug, stat] of Object.entries(skills)) {
    const lbl = String(stat?.label ?? '').toLowerCase();
    if (slug === 'esoteric-lore' || slug.includes('esoteric') || lbl.includes('эзотер')) {
      return {
        slug,
        label: String(stat?.label || 'Эзотерические знания'),
        mod: Number(stat?.mod ?? stat?.value ?? 0),
      };
    }
  }
  // Иногда Esoteric Lore лежит среди lore-предметов до полной пересборки или имя отличается
  for (const item of actor?.items ?? []) {
    if (item?.type !== 'lore') continue;
    const name = String(item.name ?? '').toLowerCase();
    const slug = itemSlug(item);
    if (slug.includes('esoteric') || name.includes('esoteric') || name.includes('эзотер')) {
      const rank = Number(item.system?.proficient?.value ?? 1);
      const cha = Number(actor?.abilities?.cha?.mod ?? actor?.system?.abilities?.cha?.mod ?? 0);
      const lvl = Number(actor?.level ?? 1);
      return {
        slug: slug || 'esoteric-lore',
        label: String(item.name || 'Эзотерические знания'),
        mod: cha + (rank > 0 ? lvl + rank * 2 : 0),
      };
    }
  }
  // Запасной вариант — Знание (магические / оккультизм) или Оккультизм
  const occ = skills.occultism;
  if (occ) return { slug: 'occultism', label: String(occ.label || 'Оккультизм'), mod: Number(occ.mod ?? 0) };
  return { slug: 'arcana', label: 'Эзотерические знания', mod: Number(actor?.abilities?.cha?.mod ?? 0) };
}

function detectImplements(actor: Any): ThaumaturgeImplementView[] {
  const items: Any[] = Array.from(actor?.items ?? []);
  const ownedSlugs = new Set<string>();
  let tier: 'initiate' | 'adept' | 'paragon' = 'initiate';
  const level = Number(actor?.level ?? 1);
  if (level >= 17) tier = 'paragon';
  else if (level >= 7) tier = 'adept';

  for (const item of items) {
    const slug = itemSlug(item);
    if (slug.includes('paragon-benefit')) tier = 'paragon';
    else if (slug.includes('adept-benefit') && tier !== 'paragon') tier = 'adept';
    if (item?.type === 'effect') continue;
    for (const meta of IMPLEMENT_CATALOG) {
      if (
        slug === meta.slug ||
        slug === `${meta.slug}-implement` ||
        slug === `implement-${meta.slug}` ||
        (slug.includes(meta.slug) && (slug.includes('implement') || slug.includes('initiate')))
      ) {
        ownedSlugs.add(meta.slug);
      }
    }
  }
  // Если орудия не определены по отдельным чертам, но класс тауматург — даём выбор из базовых или тех, на которые есть эффекты
  const effectsBySource = new Set<string>();
  const effectsBySlug = new Set<string>();
  for (const item of items) {
    if (item?.type !== 'effect') continue;
    const src = sourceUuidOf(item);
    if (src) effectsBySource.add(src);
    effectsBySlug.add(itemSlug(item));
  }

  return IMPLEMENT_CATALOG.filter((m) => ownedSlugs.has(m.slug)).map((meta) => {
    const toggleUuid = meta.effectUuidsByTier ? (meta.effectUuidsByTier[tier] ?? meta.effectUuidsByTier.initiate) : meta.effectUuid;
    const toggleUuids = meta.effectUuidsByTier
      ? Object.values(meta.effectUuidsByTier).filter((u): u is string => Boolean(u))
      : toggleUuid
        ? [toggleUuid]
        : [];
    const active = toggleUuids.some((u) => effectsBySource.has(u));
    const intensifyActive = Boolean(meta.intensifyUuid && effectsBySource.has(meta.intensifyUuid));
    return {
      slug: meta.slug,
      name: meta.name,
      tier,
      active,
      intensifyActive,
      hasToggle: Boolean(toggleUuid),
      hasIntensify: Boolean(meta.intensifyUuid),
    };
  });
}

function translateWeaknessLabel(type: string, customLabel?: unknown): string {
  if (typeof customLabel === 'string' && customLabel.trim()) return customLabel.trim();
  const loc = G.game?.i18n;
  const key = `PF2E.WeaknessType.${type}`;
  if (loc?.has?.(key)) return String(loc.localize(key));
  const map: Record<string, string> = {
    fire: 'Огонь',
    cold: 'Холод',
    electricity: 'Электричество',
    acid: 'Кислота',
    sonic: 'Звук',
    vitality: 'Жизненность',
    void: 'Пустота',
    spirit: 'Дух',
    mental: 'Ментальный',
    poison: 'Яд',
    bleed: 'Кровотечение',
    slashing: 'Рубящий',
    piercing: 'Колющий',
    bludgeoning: 'Дробящий',
    silver: 'Серебро',
    'cold-iron': 'Холодное железо',
    good: 'Святой',
    evil: 'Нечестивый',
    holy: 'Святой',
    unholy: 'Нечестивый',
  };
  return map[type] ?? type;
}

export function extractTargetWeaknesses(target: Any): ThaumaturgeWeaknessInfo[] {
  const raw: Any[] = target?.system?.attributes?.weaknesses ?? target?.attributes?.weaknesses ?? [];
  const list: ThaumaturgeWeaknessInfo[] = [];
  for (const w of raw) {
    const value = Math.max(0, Math.trunc(Number(w?.value ?? 0)));
    if (value <= 0) continue;
    const type = String(w?.type ?? 'custom');
    list.push({
      type,
      label: translateWeaknessLabel(type, w?.label),
      value,
      exception: Array.isArray(w?.exceptions) && w.exceptions.length ? w.exceptions.join(', ') : (w?.exception ?? null),
    });
  }
  return list.sort((a, b) => b.value - a.value);
}

export function buildThaumaturgeView(actor: Any, allActors: Any[] = []): ThaumaturgeView | null {
  if (!isThaumaturgeActor(actor)) return null;
  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1)));
  const esotericSkill = findEsotericSkill(actor);
  const personalAntithesisValue = 2 + Math.floor(level / 2);
  let activeExploit: ThaumaturgeExploitView | null = null;
  let critFailOffGuard = false;
  let esotericWardenActive = false;

  for (const item of actor?.items ?? []) {
    if (item?.type !== 'effect') continue;
    const src = sourceUuidOf(item);
    const slug = itemSlug(item);
    if (src === EV_CRIT_FAIL_UUID || slug === 'off-guard-ev-critical-failure') {
      critFailOffGuard = true;
    }
    if (src === ESOTERIC_WARDEN_UUID || slug === 'esoteric-warden-effect') {
      esotericWardenActive = true;
    }
    const evFlag = item?.flags?.lodge?.ev;
    if (
      evFlag &&
      (src === EV_ACTOR_EFFECT_UUID.mortal ||
        src === EV_ACTOR_EFFECT_UUID.antithesis ||
        slug === 'exploit-mortal-weakness' ||
        slug === 'exploit-personal-antithesis')
    ) {
      const targetId = typeof evFlag.targetId === 'string' ? evFlag.targetId : null;
      const liveTarget = targetId ? allActors.find((a) => a.id === targetId) : null;
      activeExploit = {
        kind: evFlag.kind === 'mortal' ? 'mortal' : 'antithesis',
        targetId,
        targetName: String(liveTarget?.name ?? evFlag.targetName ?? 'Цель'),
        value: Number(evFlag.value ?? personalAntithesisValue),
        weaknesses: Array.isArray(evFlag.weaknesses) ? evFlag.weaknesses : (liveTarget ? extractTargetWeaknesses(liveTarget) : []),
        criticalSuccess: Boolean(evFlag.criticalSuccess),
      };
    }
  }

  const hasEsotericWarden =
    Boolean(actor?.rollOptions?.all?.['feat:esoteric-warden']) ||
    (actor?.items ?? []).some(
      (it: Any) =>
        (it?.type === 'feat' || it?.type === 'action') &&
        itemSlug(it) === 'esoteric-warden',
    );

  return {
    isThaumaturge: true,
    level,
    esotericSkill,
    personalAntithesisValue,
    hasIntensify: level >= 9,
    hasEsotericWarden,
    activeExploit,
    critFailOffGuard,
    implements: detectImplements(actor),
    esotericWardenActive,
  };
}

export function exploitDcForTarget(target: Any): number {
  const lvl = Math.trunc(Number(target?.level ?? target?.system?.details?.level?.value ?? 1));
  return levelDc(lvl);
}

/** Имя активной цели ЭУ на тауматурге (используется rolls.ts для target:mark:exploit-vulnerability). */
export function activeExploitTargetId(actor: Any): string | null {
  for (const item of actor?.items ?? []) {
    if (item?.type !== 'effect') continue;
    const id = item?.flags?.lodge?.evTargetId ?? item?.flags?.lodge?.ev?.targetId;
    if (typeof id === 'string' && id) return id;
  }
  return null;
}

async function createItemFromCompendiumUuid(actor: Any, uuid: string, mutate?: (obj: Any) => void): Promise<Any | null> {
  const doc = await G.fromUuid(uuid);
  if (!doc) return null;
  const obj = doc.toObject();
  mutate?.(obj);
  const created = await actor.createEmbeddedDocuments('Item', [obj]);
  return created?.[0] ?? obj;
}

export async function clearExploitEffects(actor: Any, allActors: Any[] = []): Promise<void> {
  const toDeleteActor: string[] = [];
  const oldTargets = new Set<string>();
  for (const item of actor?.items ?? []) {
    if (item?.type !== 'effect') continue;
    const src = sourceUuidOf(item);
    const slug = itemSlug(item);
    if (
      item?.flags?.lodge?.ev ||
      src === EV_ACTOR_EFFECT_UUID.mortal ||
      src === EV_ACTOR_EFFECT_UUID.antithesis ||
      src === EV_CRIT_FAIL_UUID ||
      slug === 'exploit-mortal-weakness' ||
      slug === 'exploit-personal-antithesis' ||
      slug === 'off-guard-ev-critical-failure'
    ) {
      toDeleteActor.push(item.id);
      if (typeof item?.flags?.lodge?.evTargetId === 'string') oldTargets.add(item.flags.lodge.evTargetId);
    }
  }
  if (toDeleteActor.length > 0) {
    await actor.deleteEmbeddedDocuments('Item', toDeleteActor);
  }
  for (const tActor of allActors) {
    if (oldTargets.size > 0 && !oldTargets.has(tActor.id)) continue;
    const del: string[] = [];
    for (const item of tActor?.items ?? []) {
      if (item?.type !== 'effect') continue;
      if (item?.flags?.lodge?.evSourceId === actor.id) del.push(item.id);
    }
    if (del.length > 0) await tActor.deleteEmbeddedDocuments('Item', del);
  }
}

export async function applyExploitOutcome(
  actor: Any,
  target: Any,
  degree: 0 | 1 | 2 | 3,
  prefer: 'auto' | 'mortal' | 'antithesis' = 'auto',
  allActors: Any[] = [],
): Promise<{
  applied: 'mortal' | 'antithesis' | 'crit-fail' | 'fail';
  value: number;
  weaknesses: ThaumaturgeWeaknessInfo[];
  line: string;
}> {
  await clearExploitEffects(actor, allActors);
  if (degree === 0) {
    await createItemFromCompendiumUuid(actor, EV_CRIT_FAIL_UUID, (obj) => {
      obj.flags = { ...(obj.flags ?? {}), lodge: { evSourceId: actor.id } };
    });
    return {
      applied: 'crit-fail',
      value: 0,
      weaknesses: [],
      line: `${actor.name}: критический провал Эксплуатации уязвимости — застигнут врасплох`,
    };
  }
  if (degree === 1) {
    return {
      applied: 'fail',
      value: 0,
      weaknesses: [],
      line: `${actor.name}: провал Эксплуатации уязвимости против «${target.name}»`,
    };
  }

  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1)));
  const personalVal = 2 + Math.floor(level / 2);
  const weaknesses = extractTargetWeaknesses(target);
  const topWeak = weaknesses[0] ?? null;
  let kind: 'mortal' | 'antithesis' = 'antithesis';
  if (topWeak && topWeak.value > 0) {
    if (prefer === 'mortal') kind = 'mortal';
    else if (prefer === 'antithesis') kind = 'antithesis';
    else kind = topWeak.value >= personalVal ? 'mortal' : 'antithesis';
  }
  const value = kind === 'mortal' && topWeak ? topWeak.value : personalVal;
  const criticalSuccess = degree === 3;

  await createItemFromCompendiumUuid(actor, EV_ACTOR_EFFECT_UUID[kind], (obj) => {
    obj.flags = {
      ...(obj.flags ?? {}),
      lodge: {
        evTargetId: target.id,
        ev: {
          kind,
          targetId: target.id,
          targetName: target.name,
          targetUuid: target.uuid,
          value,
          weaknesses,
          criticalSuccess,
        },
      },
    };
  });

  if (target && target.id !== actor.id) {
    await createItemFromCompendiumUuid(target, EV_TARGET_EFFECT_UUID[kind], (obj) => {
      obj.system = obj.system ?? {};
      obj.system.context = { ...(obj.system.context ?? {}), origin: { actor: actor.uuid } };
      if (Array.isArray(obj.system.rules)) {
        obj.system.rules = obj.system.rules.map((r: Any) => {
          if (r?.key !== 'Weakness') return r;
          if (kind === 'mortal') {
            return { ...r, value, slug: 'mortal-weakness-weapons' };
          }
          return {
            ...r,
            value,
            predicate: ['origin:effect:exploit-personal-antithesis'],
            definition: ['action:strike'],
          };
        });
      }
      obj.flags = { ...(obj.flags ?? {}), lodge: { evSourceId: actor.id } };
    });
  }

  const kindLabel = kind === 'mortal' ? 'Смертельная слабость' : 'Личная антитеза';
  return {
    applied: kind,
    value,
    weaknesses,
    line: `${actor.name}: ${kindLabel} (+${value}) против «${target.name}»${criticalSuccess && weaknesses.length ? ` (слабости: ${weaknesses.map((w) => `${w.label} ${w.value}`).join(', ')})` : ''}`,
  };
}

export async function switchExploitKind(
  actor: Any,
  kind: 'mortal' | 'antithesis',
  allActors: Any[] = [],
): Promise<{ line: string }> {
  let ev: Any = null;
  for (const item of actor?.items ?? []) {
    if (item?.flags?.lodge?.ev) {
      ev = item.flags.lodge.ev;
      break;
    }
  }
  if (!ev) throw new Error('Нет активной Эксплуатации уязвимости');
  const target = allActors.find((a) => a.id === ev.targetId);
  if (!target) throw new Error('Цель Эксплуатации уязвимости не найдена в кампании');
  const res = await applyExploitOutcome(actor, target, ev.criticalSuccess ? 3 : 2, kind, allActors);
  return { line: res.line };
}

export async function thaumaturgeImplementAction(
  actor: Any,
  slug: string,
  mode: 'toggle' | 'intensify',
): Promise<{ active: boolean; line: string }> {
  if (!isThaumaturgeActor(actor)) throw new Error('Действие доступно только тауматургу');
  if (slug === 'esoteric-warden') {
    const existing = (actor.items ?? []).find((i: Any) => i?.type === 'effect' && (sourceUuidOf(i) === ESOTERIC_WARDEN_UUID || itemSlug(i) === 'esoteric-warden-effect'));
    if (existing) {
      await actor.deleteEmbeddedDocuments('Item', [existing.id]);
      return { active: false, line: `${actor.name}: Эзотерическая защита снята` };
    }
    await createItemFromCompendiumUuid(actor, ESOTERIC_WARDEN_UUID);
    return { active: true, line: `${actor.name}: активирована Эзотерическая защита` };
  }

  const meta = IMPLEMENT_CATALOG.find((m) => m.slug === slug);
  if (!meta) throw new Error(`Неизвестное орудие: ${slug}`);
  const level = Number(actor?.level ?? 1);
  const tier: 'initiate' | 'adept' | 'paragon' = level >= 17 ? 'paragon' : level >= 7 ? 'adept' : 'initiate';

  if (mode === 'intensify') {
    if (level < 9) throw new Error('Усиление уязвимости доступно с 9 уровня');
    if (!meta.intensifyUuid) throw new Error(`Для орудия «${meta.name}» нет постоянного эффекта усиления`);
    const existing = (actor.items ?? []).find((i: Any) => i?.type === 'effect' && sourceUuidOf(i) === meta.intensifyUuid);
    if (existing) {
      await actor.deleteEmbeddedDocuments('Item', [existing.id]);
      return { active: false, line: `${actor.name}: снято Усиление (${meta.name})` };
    }
    await createItemFromCompendiumUuid(actor, meta.intensifyUuid);
    return { active: true, line: `${actor.name}: Усиление уязвимости (${meta.name})` };
  }

  const targetUuid = meta.effectUuidsByTier ? (meta.effectUuidsByTier[tier] ?? meta.effectUuidsByTier.initiate) : meta.effectUuid;
  const allPossible = meta.effectUuidsByTier ? Object.values(meta.effectUuidsByTier).filter((u): u is string => Boolean(u)) : (targetUuid ? [targetUuid] : []);
  if (!targetUuid) throw new Error(`Для орудия «${meta.name}» нет переключаемого эффекта`);
  const existing = (actor.items ?? []).filter((i: Any) => i?.type === 'effect' && allPossible.includes(sourceUuidOf(i)));
  if (existing.length > 0) {
    await actor.deleteEmbeddedDocuments('Item', existing.map((i: Any) => i.id));
    return { active: false, line: `${actor.name}: эффект орудия «${meta.name}» выключен` };
  }
  await createItemFromCompendiumUuid(actor, targetUuid);
  return { active: true, line: `${actor.name}: эффект орудия «${meta.name}» включён` };
}

// ---------------------------------------------------------------------------
// Анимист (PF2e War of Immortals — 10 официальных Явлений духов)
// ---------------------------------------------------------------------------

export interface AnimistApparitionDef {
  slug: string;
  uuid: string;
  name: string;
}

export const ANIMIST_APPARITIONS: AnimistApparitionDef[] = [
  { slug: 'custodian-of-groves-and-gardens', uuid: 'Compendium.pf2e.classfeatures.Item.EyRHVD4h2eZYIsk5', name: 'Хранитель рощ и садов' },
  { slug: 'echo-of-lost-moments', uuid: 'Compendium.pf2e.classfeatures.Item.UbOFa3BBHO8HwLJR', name: 'Эхо утраченных мгновений' },
  { slug: 'impostor-in-hidden-places', uuid: 'Compendium.pf2e.classfeatures.Item.Gss5cYmRySgi1UxP', name: 'Самозванец в тайных местах' },
  { slug: 'lurker-in-devouring-dark', uuid: 'Compendium.pf2e.classfeatures.Item.NNVkvA9fmyFy68ag', name: 'Таящийся в пожирающей тьме' },
  { slug: 'monarch-of-the-fey-courts', uuid: 'Compendium.pf2e.classfeatures.Item.95maDg6AsCTLPAmS', name: 'Монарх дворов фей' },
  { slug: 'reveler-in-lost-glee', uuid: 'Compendium.pf2e.classfeatures.Item.9PYHXFMmbHyp4aTL', name: 'Гуляка утраченного веселья' },
  { slug: 'stalker-in-darkened-boughs', uuid: 'Compendium.pf2e.classfeatures.Item.ImJ09rEZW5WtS26L', name: 'Ловец в затемнённых кронах' },
  { slug: 'steward-of-stone-and-fire', uuid: 'Compendium.pf2e.classfeatures.Item.ILGq8LQBnwsAz2jK', name: 'Хранитель камня и огня' },
  { slug: 'vanguard-of-roaring-waters', uuid: 'Compendium.pf2e.classfeatures.Item.M3q0KIyuMvSgUZH7', name: 'Авангард ревущих вод' },
  { slug: 'witness-to-ancient-battles', uuid: 'Compendium.pf2e.classfeatures.Item.k9P2mXRjyy5X24rH', name: 'Свидетель древних битв' },
];

export interface ParsedApparition {
  slug: string;
  uuid: string;
  name: string;
  skills: string[];
  spells: { rank: number; uuid: string }[];
  vesselSpellUuid: string | null;
}

export interface AnimistAttunedView {
  slug: string;
  uuid: string;
  name: string;
  primary: boolean;
  skills: string[];
  vesselSpellUuid: string | null;
  vesselSpellName: string | null;
}

export interface AnimistView {
  isAnimist: boolean;
  level: number;
  maxAttuned: number;
  attuned: AnimistAttunedView[];
  available: AnimistApparitionDef[];
}

interface AnimistFlag {
  attuned: string[];
  primary: string | null;
  details?: Record<string, { skills: string[]; vesselSpellUuid: string | null; vesselSpellName: string | null }>;
}

const RANK_WORD: Record<string, number> = {
  cantrip: 0,
  '1st': 1,
  '2nd': 2,
  '3rd': 3,
  '4th': 4,
  '5th': 5,
  '6th': 6,
  '7th': 7,
  '8th': 8,
  '9th': 9,
  '10th': 10,
};

const LORE_SKILL_RU: Record<string, string> = {
  'Farming Lore': 'Знание: Земледелие',
  'Herbalism Lore': 'Знание: Травничество',
  'Astrology Lore': 'Знание: Астрология',
  'Time Lore': 'Знание: Время',
  'Fortune-Telling Lore': 'Знание: Гадание',
  'Deception Lore': 'Знание: Обман',
  'Thievery Lore': 'Знание: Воровство',
  'Underworld Lore': 'Знание: Преступный мир',
  'Abyss Lore': 'Знание: Бездна',
  'Void Lore': 'Знание: Пустота',
  'Ocean Lore': 'Знание: Океан',
  'Deep Sea Lore': 'Знание: Морские глубины',
  'Fey Lore': 'Знание: Феи',
  'Art Lore': 'Знание: Искусство',
  'Circus Lore': 'Знание: Цирк',
  'Theater Lore': 'Знание: Театр',
  'Alcohol Lore': 'Знание: Алкоголь',
  'Forest Lore': 'Знание: Лес',
  'Hunting Lore': 'Знание: Охота',
  'Mountain Lore': 'Знание: Горы',
  'Volcano Lore': 'Знание: Вулканы',
  'Sailing Lore': 'Знание: Мореплавание',
  'River Lore': 'Знание: Реки',
  'Battlegrounds Lore': 'Знание: Поля сражений',
  'Heraldry Lore': 'Знание: Геральдика',
  'Warfare Lore': 'Знание: Военное дело',
};

function ruLore(en: string): string {
  const clean = en.trim();
  return LORE_SKILL_RU[clean] ?? `Знание: ${clean.replace(/\s*Lore$/i, '')}`;
}

export function parseApparitionDescription(def: AnimistApparitionDef, doc: Any): ParsedApparition {
  const html = String(doc?.system?.description?.value ?? '');
  const skillsMatch = html.match(/<strong>(?:Apparition Skills|Навыки явления):?<\/strong>\s*([^<]+)/i);
  const skills = skillsMatch?.[1]
    ? skillsMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => (/[а-яё]/i.test(s) ? s.replace(/\s*\([^)]+\)\s*$/, '').trim() : ruLore(s)))
    : [];

  const spells: { rank: number; uuid: string }[] = [];
  const liRegex = /<li><strong>(Cantrip|Чары|\d+(?:st|nd|rd|th|-й)):?<\/strong>[^@]*@UUID\[([^\]]+)\]/gi;
  let m: RegExpExecArray | null;
  while ((m = liRegex.exec(html)) !== null) {
    const rawRank = m[1]!.toLowerCase();
    const rank = rawRank === 'cantrip' || rawRank === 'чары'
      ? 0
      : rawRank.endsWith('-й')
        ? Math.trunc(Number(rawRank.replace(/-й$/, '')))
        : (RANK_WORD[rawRank] ?? NaN);
    if (Number.isFinite(rank) && m[2]) spells.push({ rank, uuid: m[2] });
  }

  const vesselMatch = html.match(/<strong>(?:Vessel Spell|Заклинание сосуда):?<\/strong>[^@]*@UUID\[([^\]]+)\]/i);
  const vesselSpellUuid = vesselMatch?.[1] ?? null;

  return {
    slug: def.slug,
    uuid: def.uuid,
    name: String(doc?.name || def.name),
    skills,
    spells,
    vesselSpellUuid,
  };
}

export function isAnimistActor(actor: Any): boolean {
  if (!actor || actor.type !== 'character') return false;
  if (actor.class?.slug === 'animist') return true;
  for (const item of actor.items ?? []) {
    const slug = itemSlug(item);
    if (slug === 'animist' || slug === 'animist-dedication' || slug === 'apparition-attunement' || slug === 'circle-of-spirits') return true;
  }
  return false;
}

export function maxAnimistAttuned(actor: Any): number {
  if (actor?.class?.slug !== 'animist') return 1;
  const lvl = Math.max(1, Math.trunc(Number(actor?.level ?? 1)));
  if (lvl >= 15) return 4;
  if (lvl >= 7) return 3;
  return 2;
}

export function buildAnimistView(actor: Any): AnimistView | null {
  if (!isAnimistActor(actor)) return null;
  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1)));
  const maxAttuned = maxAnimistAttuned(actor);
  const flag: AnimistFlag | undefined = actor?.flags?.lodge?.animist ?? actor?._source?.flags?.lodge?.animist;
  const attunedSlugs = Array.isArray(flag?.attuned) ? flag.attuned : [];
  const primarySlug = flag?.primary ?? attunedSlugs[0] ?? null;

  const attuned: AnimistAttunedView[] = attunedSlugs
    .map((slug) => {
      const def = ANIMIST_APPARITIONS.find((a) => a.slug === slug);
      if (!def) return null;
      const detail = flag?.details?.[slug];
      return {
        slug: def.slug,
        uuid: def.uuid,
        name: def.name,
        primary: slug === primarySlug,
        skills: detail?.skills ?? [],
        vesselSpellUuid: detail?.vesselSpellUuid ?? null,
        vesselSpellName: detail?.vesselSpellName ?? null,
      };
    })
    .filter((x): x is AnimistAttunedView => x !== null);

  return {
    isAnimist: true,
    level,
    maxAttuned,
    attuned,
    available: ANIMIST_APPARITIONS,
  };
}

function buildApparitionSlots(level: number, prevSlots?: Record<string, Any>): Record<string, Any> {
  const maxRank = Math.min(9, Math.max(1, Math.ceil(level / 2)));
  const out: Record<string, Any> = {};
  for (let r = 0; r <= 10; r++) {
    const key = `slot${r}`;
    if (r === 0) {
      out[key] = { max: 5, value: 5, prepared: [] };
      continue;
    }
    if (r <= maxRank) {
      // У анимиста на каждый открытый ранг явлений: 1 ячейка при открытии, 2 ячейки со следующего чётного/следующего ранга
      const max = level >= r * 2 + 2 ? 2 : 1;
      const prev = prevSlots?.[key];
      const val = prev && typeof prev.value === 'number' ? Math.min(max, Math.max(0, prev.value)) : max;
      out[key] = { max, value: val, prepared: [] };
    } else {
      out[key] = { max: 0, value: 0, prepared: [] };
    }
  }
  return out;
}

export async function attuneApparitions(
  actor: Any,
  slugs: string[],
  primarySlug?: string | null,
): Promise<{ attuned: string[]; primary: string | null; line: string }> {
  if (!isAnimistActor(actor)) throw new Error('Сонастройка явлений доступна только анимисту');
  const maxAttuned = maxAnimistAttuned(actor);
  const unique = Array.from(new Set(slugs.filter((s) => ANIMIST_APPARITIONS.some((a) => a.slug === s))));
  if (unique.length > maxAttuned) {
    throw new Error(`На уровне ${actor.level ?? 1} можно сонастроить не более ${maxAttuned} явлений`);
  }
  const chosenPrimary = unique.length === 0
    ? null
    : primarySlug && unique.includes(primarySlug)
      ? primarySlug
      : unique[0]!;

  // Сохранить текущее число оставшихся ячеек, если запись явлений уже существовала
  let prevSlots: Record<string, Any> | undefined;
  const toDelete: string[] = [];
  for (const item of actor.items ?? []) {
    if (item?.flags?.lodge?.apparitionMana === true) {
      if (item.type === 'spellcastingEntry' && item.system?.prepared?.value === 'spontaneous') {
        prevSlots = item.system?.slots;
      }
      toDelete.push(item.id);
    }
  }
  if (toDelete.length > 0) {
    await actor.deleteEmbeddedDocuments('Item', toDelete);
  }

  const level = Math.max(1, Math.trunc(Number(actor?.level ?? 1)));
  const loreRank = level >= 16 ? 3 : level >= 8 ? 2 : 1;
  const details: Record<string, { skills: string[]; vesselSpellUuid: string | null; vesselSpellName: string | null }> = {};
  const toCreate: Any[] = [];

  const isFullAnimist = actor?.class?.slug === 'animist';
  if (unique.length > 0) {
    // Для посвящения Анимиста (не основной класс): только Знания выбранного явления, без полноклассовых слотов до 9 ранга и сосудного фокуса!
    let appEntryId: string | undefined;
    let vesselEntryId: string | undefined;
    if (isFullAnimist) {
      // 1. Создаём записи заклинаний первыми, чтобы получить их точные id от Foundry/движка
      const createdEntries = await actor.createEmbeddedDocuments('Item', [
        {
          name: 'Заклинания явлений',
          type: 'spellcastingEntry',
          img: 'systems/pf2e/icons/default-icons/spellcastingEntry.svg',
          system: {
            ability: { value: 'wis' },
            tradition: { value: 'divine' },
            prepared: { value: 'spontaneous' },
            showSlotlessLevels: { value: false },
            slots: buildApparitionSlots(level, prevSlots),
          },
          flags: { lodge: { apparitionMana: true } },
        },
        {
          name: 'Сосуд явления (Фокус)',
          type: 'spellcastingEntry',
          img: 'systems/pf2e/icons/default-icons/spellcastingEntry.svg',
          system: {
            ability: { value: 'wis' },
            tradition: { value: 'divine' },
            prepared: { value: 'focus' },
            showSlotlessLevels: { value: true },
            slots: {},
          },
          flags: { lodge: { apparitionMana: true } },
        },
      ]);
      appEntryId = createdEntries?.[0]?.id;
      vesselEntryId = createdEntries?.[1]?.id;
    }

    const maxRank = Math.min(9, Math.max(1, Math.ceil(level / 2)));

    for (const slug of unique) {
      const def = ANIMIST_APPARITIONS.find((a) => a.slug === slug)!;
      const appDoc = await G.fromUuid(def.uuid);
      if (!appDoc) continue;
      const parsed = parseApparitionDescription(def, appDoc);

      // Черта самого явления (для отображения на листе/Телефоне)
      const featObj = appDoc.toObject();
      delete featObj._id;
      featObj.flags = { ...(featObj.flags ?? {}), lodge: { apparitionMana: true, apparitionSlug: slug } };
      toCreate.push(featObj);

      // Знания (Lore) от явления
      for (const loreName of parsed.skills) {
        toCreate.push({
          name: loreName,
          type: 'lore',
          img: 'systems/pf2e/icons/default-icons/lore.svg',
          system: {
            mod: { value: 0 },
            proficient: { value: loreRank },
          },
          flags: { lodge: { apparitionMana: true, apparitionSlug: slug } },
        });
      }

      if (isFullAnimist) {
        // Заклинания явления до доступного круга
        for (const sp of parsed.spells) {
          if (sp.rank > maxRank) continue;
          const spDoc = await G.fromUuid(sp.uuid);
          if (!spDoc) continue;
          const spObj = spDoc.toObject();
          delete spObj._id;
          spObj.system = spObj.system ?? {};
          spObj.system.location = { value: appEntryId, heightenedLevel: sp.rank };
          spObj.flags = { ...(spObj.flags ?? {}), lodge: { apparitionMana: true, apparitionSlug: slug } };
          toCreate.push(spObj);
        }

        // Сосудное заклинание (имя запоминаем для карточки, но выдаём только от основного явления)
        let vesselSpellName: string | null = null;
        if (parsed.vesselSpellUuid) {
          const vsDoc = await G.fromUuid(parsed.vesselSpellUuid);
          if (vsDoc) {
            vesselSpellName = String(vsDoc.name);
            if (slug === chosenPrimary) {
              const vsObj = vsDoc.toObject();
              delete vsObj._id;
              vsObj.system = vsObj.system ?? {};
              vsObj.system.location = { value: vesselEntryId };
              vsObj.flags = { ...(vsObj.flags ?? {}), lodge: { apparitionMana: true, apparitionSlug: slug, primaryVessel: true } };
              toCreate.push(vsObj);
            }
          }
        }

        details[slug] = {
          skills: parsed.skills,
          vesselSpellUuid: parsed.vesselSpellUuid,
          vesselSpellName,
        };
      } else {
        details[slug] = {
          skills: parsed.skills,
          vesselSpellUuid: null,
          vesselSpellName: null,
        };
      }
    }
  }

  if (toCreate.length > 0) {
    await actor.createEmbeddedDocuments('Item', toCreate);
  }
  await actor.update({ 'flags.lodge.animist': { attuned: unique, primary: chosenPrimary, details } });

  if (unique.length === 0) {
    return { attuned: [], primary: null, line: `${actor.name}: сонастроенные явления сняты` };
  }
  const names = unique.map((s) => ANIMIST_APPARITIONS.find((a) => a.slug === s)?.name ?? s);
  const primName = ANIMIST_APPARITIONS.find((a) => a.slug === chosenPrimary)?.name ?? chosenPrimary;
  return {
    attuned: unique,
    primary: chosenPrimary,
    line: `${actor.name}: явления [${names.join(', ')}], основное — «${primName}»`,
  };
}

export async function setPrimaryApparition(
  actor: Any,
  primarySlug: string,
): Promise<{ attuned: string[]; primary: string | null; line: string }> {
  const flag: AnimistFlag | undefined = actor?.flags?.lodge?.animist ?? actor?._source?.flags?.lodge?.animist;
  const attuned = Array.isArray(flag?.attuned) ? flag.attuned : [];
  if (!attuned.includes(primarySlug)) {
    throw new Error('Сначала выберите это явление в списке сонастроенных');
  }
  return attuneApparitions(actor, attuned, primarySlug);
}
