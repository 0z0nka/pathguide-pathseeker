/**
 * Чистый снимок персонажа игрока для генерации PDF-листа .
 *
 * Главный принцип: не трогает живого актёра в кампании и не меняет базу. Создаёт временную
 * копию в памяти, очищенную от временных боевых эффектов, состояний, недугов и поднятого щита,
 * пересчитывает её родным движком PF2e и собирает все нужные данные и переводы напрямую
 * из русской базы Foundry (без пользовательских подмен терминов).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { splitHeightened, withRank } from '@lodge/data';
import { companionLinkOf, COMPANION_KIND_LABELS, COMPANION_STAGE_LABELS, type CompanionKind } from './companions.ts';
import { bookClass, fixSpellcastingAbilitiesInSource } from './spellcasting.ts';
import { buildSheetView, type SheetView, type TraitView } from './view.ts';

type Any = any;
type Json = Record<string, unknown>;

export type PdfActionGlyph = '1' | '2' | '3' | '1-2' | '1-3' | 'R' | 'F' | '';

export interface PdfEmbeddedSpellSnapshot {
  uuid: string | null;
  slug: string;
  name: string;
  nameEn: string;
  rank: number;
  baseRank: number;
  actionCost: PdfActionGlyph;
  traits: TraitView[];
  range: string | null;
  area: string | null;
  target: string | null;
  defense: { save?: string; saveLabel?: string; basic?: boolean; passive?: string } | null;
  duration: string | null;
  sustained: boolean;
  damageFormula: string | null;
  damageTypes: string[];
  healing: boolean;
  descriptionHtml: string;
}

export interface PdfRawItem {
  id: string;
  type: string;
  name: string;
  nameEn: string;
  slug: string;
  uuid: string | null;
  level: number;
  category: string | null;
  rarity: string | null;
  traits: TraitView[];
  actionCost: PdfActionGlyph;
  frequency: string | null;
  requirements: string | null;
  trigger: string | null;
  cost: string | null;
  descriptionHtml: string;
  // Заклинание
  spell?: {
    baseRank: number;
    castRank: number;
    isCantrip: boolean;
    isFocus: boolean;
    isRitual: boolean;
    entryId: string | null;
    entryCategory: string | null;
    traditions: string[];
    range: string | null;
    area: string | null;
    target: string | null;
    defense: { save?: string; saveLabel?: string; basic?: boolean; passive?: string } | null;
    duration: string | null;
    sustained: boolean;
    damageFormula: string | null;
    damageTypes: string[];
    healing: boolean;
    prepared: boolean;
  };
  // Физический предмет
  physical?: {
    quantity: number;
    bulk: string;
    carry: 'worn' | 'held' | 'stowed' | 'dropped';
    hands: number;
    equipped: boolean;
    inSlot: boolean;
    invested: boolean | null;
    identified: boolean;
    containerId: string | null;
    containerName: string | null;
    price: string | null;
    usage: string | null;
    weapon?: {
      category: string | null;
      group: string | null;
      groupLabel: string | null;
      damageDice: number | null;
      damageDie: string | null;
      damageType: string | null;
      damageTypeLabel: string | null;
      range: number | null;
      reload: string | null;
      runes: string[];
      material: string | null;
      critSpecHtml: string | null;
    };
    armor?: {
      category: string | null;
      group: string | null;
      acBonus: number;
      dexCap: number | null;
      checkPenalty: number;
      speedPenalty: number;
      strength: number | null;
      runes: string[];
      material: string | null;
    };
    shield?: {
      acBonus: number;
      hardness: number;
      hpMax: number;
      brokenThreshold: number;
      speedPenalty: number;
    };
    consumable?: {
      category: string;
      usesMax: number;
      embeddedSpell?: PdfEmbeddedSpellSnapshot | null;
    };
  };
  // Черта / особенность
  feat?: {
    category: string;
    grantedById: string | null;
    prerequisites: string[];
    isImpulse: boolean;
    otherTags: string[];
  };
}

export interface PdfBasicActionDoc {
  slug: string;
  uuid: string;
  name: string;
  nameEn: string;
  actionCost: PdfActionGlyph;
  traits: TraitView[];
  requirements: string | null;
  trigger: string | null;
  frequency: string | null;
  descriptionHtml: string;
}

export interface PdfDeityInfo {
  name: string;
  nameEn: string;
  edicts: string | null;
  anathema: string | null;
  sanctification: string | null;
  favoredWeapons: string[];
  skills: string[];
  domains: string[];
  descriptionHtml: string;
}

export interface PdfCompanionSnapshot {
  id: string;
  kind: Exclude<CompanionKind, 'summon'>;
  kindLabel: string;
  stageLabel: string;
  sharedHp: boolean;
  sheet: SheetView;
  items: PdfRawItem[];
  masterSpellMod: number | null;
}

export interface PdfActorSnapshot {
  sheet: SheetView;
  classSlug: string | null;
  className: string | null;
  ancestryName: string | null;
  heritageName: string | null;
  backgroundName: string | null;
  subclassNames: string[];
  keyAbility: string | null;
  deity: PdfDeityInfo | null;
  bookLabel: string | null;
  unpreparedBookSpells: { rank: number; name: string; nameEn: string }[];
  items: PdfRawItem[];
  basicActions: Record<string, PdfBasicActionDoc>;
  companions: PdfCompanionSnapshot[];
  labels: {
    checks: Record<string, string>;
    damage: Record<string, string>;
    shapes: Record<string, string>;
    traits: Record<string, string>;
    conditions: string[];
    uuidNames: Record<string, string>;
  };
}

const BASIC_ACTION_SLUGS = [
  'trip',
  'grapple',
  'shove',
  'disarm',
  'tumble-through',
  'feint',
  'create-a-diversion',
  'demoralize',
  'hide',
  'sneak',
  'administer-first-aid',
  'treat-poison',
  'treat-wounds',
  'treat-disease',
  'pick-a-lock',
  'disable-a-device',
  'repair',
  'recall-knowledge',
  'raise-a-shield',
  'aid',
  'command-an-animal',
] as const;

const PHYSICAL_TYPES = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'backpack', 'treasure', 'kit', 'ammo']);
const TEMP_ITEM_TYPES = new Set(['condition', 'effect', 'affliction']);

const SUBCLASS_PARENT_SLUGS = new Set([
  'hybrid-study',
  'patron',
  'doctrine',
  'druidic-order',
  'hunters-edge',
  'racket',
  'arcane-school',
  'arcane-thesis',
  'muse',
  'bloodline',
  'mystery',
  'research-field',
  'conscious-mind',
  'subconscious-mind',
  'innovation',
  'methodology',
  'way',
  'swashbuckler-style',
  'instinct',
  'cause',
  'elemental-gate',
  'kinetic-gate',
  'first-implement-and-esoterica',
]);

const AREA_LABELS: Record<string, string> = {
  burst: 'взрыв',
  cone: 'конус',
  emanation: 'эманация',
  line: 'линия',
  cube: 'куб',
  square: 'квадрат',
  cylinder: 'цилиндр',
};

const G = globalThis as Any;

function loc(key: unknown): string {
  if (typeof key !== 'string' || !key) return '';
  return String(G.game?.i18n?.localize?.(key) ?? key);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function traitViews(slugs: unknown): TraitView[] {
  const list: string[] = slugs instanceof Set ? [...slugs] : Array.isArray(slugs) ? slugs : [];
  const cfg = G.CONFIG?.PF2E ?? {};
  return list
    .filter((slug): slug is string => typeof slug === 'string' && slug.length > 0)
    .map((slug) => {
      const key =
        cfg.actionTraits?.[slug] ??
        cfg.spellTraits?.[slug] ??
        cfg.weaponTraits?.[slug] ??
        cfg.armorTraits?.[slug] ??
        cfg.shieldTraits?.[slug] ??
        cfg.equipmentTraits?.[slug] ??
        cfg.consumableTraits?.[slug] ??
        cfg.featTraits?.[slug] ??
        cfg.creatureTraits?.[slug] ??
        cfg.classTraits?.[slug] ??
        cfg.ancestryTraits?.[slug];
      return { slug, label: key ? loc(key) : slug, description: null };
    });
}

function actionCostOf(item: Any): PdfActionGlyph {
  const timeVal = text(item?.system?.time?.value);
  if (timeVal) {
    if (timeVal === '1' || timeVal === '2' || timeVal === '3') return timeVal;
    if (timeVal === 'reaction') return 'R';
    if (timeVal === 'free') return 'F';
    const range = /^([123])\s*(?:to|or|-|–)\s*([123])$/i.exec(timeVal);
    if (range) {
      const pair = `${range[1]}-${range[2]}`;
      if (pair === '1-2' || pair === '1-3') return pair;
    }
  }
  const cost = item?.actionCost;
  if (cost) {
    if (cost.type === 'reaction') return 'R';
    if (cost.type === 'free') return 'F';
    if (cost.type === 'action') {
      const v = String(cost.value ?? 1);
      if (v === '1' || v === '2' || v === '3') return v;
    }
  }
  const sysAction = item?.system?.actionType?.value;
  if (sysAction === 'reaction') return 'R';
  if (sysAction === 'free') return 'F';
  if (sysAction === 'action') {
    const v = String(item?.system?.actions?.value ?? 1);
    if (v === '1' || v === '2' || v === '3') return v;
  }
  return '';
}

function frequencyLabel(item: Any): string | null {
  const freq = item?.system?.frequency;
  if (!freq?.max) return null;
  const perKey = G.CONFIG?.PF2E?.frequencies?.[freq.per];
  const per = perKey ? loc(perKey) : String(freq.per ?? '');
  return `${freq.max} ${per}`.trim();
}

function bulkLabel(bulk: Any): string {
  if (!bulk) return '—';
  const normal = num(bulk.normal);
  const light = num(bulk.light);
  if (!normal && !light) return '—';
  return [normal ? String(normal) : null, light ? `${light} Л` : null].filter(Boolean).join(', ');
}

function priceLabel(price: Any): string | null {
  const val = price?.value;
  if (!val || typeof val !== 'object') return null;
  const parts: string[] = [];
  for (const [k, lbl] of [
    ['pp', 'пм'],
    ['gp', 'зм'],
    ['sp', 'см'],
    ['cp', 'мм'],
  ] as const) {
    const n = num(val[k]);
    if (n > 0) parts.push(`${n} ${lbl}`);
  }
  return parts.length ? parts.join(' ') : null;
}

/** Очищает исходник актёра от временных эффектов, состояний, недугов и боевых флагов. */
function cleanActorSource(raw: Json): Json {
  const copy = fixSpellcastingAbilitiesInSource(structuredClone(raw));
  if (Array.isArray(copy['items'])) {
    copy['items'] = (copy['items'] as Json[]).filter((item) => {
      const type = String(item?.['type'] ?? '');
      if (TEMP_ITEM_TYPES.has(type)) return false;
      return true;
    });
  }
  const sys = (copy['system'] ?? {}) as Json;
  const attrs = (sys['attributes'] ?? {}) as Json;
  if (attrs['hp'] && typeof attrs['hp'] === 'object') {
    (attrs['hp'] as Json)['temp'] = 0;
  }
  for (const key of ['dying', 'wounded', 'doomed']) {
    if (attrs[key] && typeof attrs[key] === 'object') {
      (attrs[key] as Json)['value'] = 0;
    }
  }
  const flags = (copy['flags'] ?? {}) as Json;
  if (flags['lodge'] && typeof flags['lodge'] === 'object') {
    const lodge = { ...(flags['lodge'] as Json) };
    delete lodge['afflictions'];
    delete lodge['sustainedSpells'];
    delete lodge['manualPrecision'];
    delete lodge['precisionHits'];
    delete lodge['medicBypassUsedAt'];
    flags['lodge'] = lodge;
  }
  // Сбрасываем ручные боевые переключатели (например, «Стойка», «Финишер», «Арканный каскад»),
  // которые могли остаться включёнными на предметах.
  if (Array.isArray(copy['items'])) {
    for (const item of copy['items'] as Json[]) {
      const rules = (item?.['system'] as Json | undefined)?.['rules'];
      if (!Array.isArray(rules)) continue;
      for (const rule of rules as Json[]) {
        if (rule?.['key'] === 'RollOption' && rule['toggleable'] === true && rule['alwaysActive'] !== true) {
          rule['value'] = Boolean(rule['defaultValue'] ?? false);
        }
      }
    }
  }
  return copy;
}

/** Ищет английское originalName записи по UUID или слагу в индексах компендиумов движка. */
function buildOriginalNameLookup(): {
  byUuid: (uuid: string | null | undefined) => string | null;
  bySlug: (type: string, slug: string | null | undefined) => string | null;
  findActionBySlug: (slug: string) => { uuid: string; doc: Any; originalName: string } | null;
} {
  const uuidMap = new Map<string, string>();
  const slugMap = new Map<string, string>();
  const actionBySlug = new Map<string, { pack: Any; id: string; uuid: string; originalName: string }>();

  const packs: Any[] = G.game?.packs?.contents ?? [...(G.game?.packs?.values?.() ?? [])];
  for (const pack of packs) {
    const packId = String(pack?.collection ?? pack?.metadata?.id ?? '');
    if (!packId) continue;
    const indexEntries: Any[] = pack.index?.contents ?? [...(pack.index?.values?.() ?? [])];
    for (const entry of indexEntries) {
      const id = String(entry?._id ?? '');
      const orig = text(entry?.originalName);
      if (!id || !orig) continue;
      const uuid = `Compendium.${packId}.Item.${id}`;
      uuidMap.set(uuid, orig);
      const slug = text(entry?.slug);
      const type = text(entry?.type);
      if (slug && type && !slugMap.has(`${type}:${slug}`)) {
        slugMap.set(`${type}:${slug}`, orig);
      }
      if (packId === 'pf2e.actionspf2e' && slug) {
        actionBySlug.set(slug, { pack, id, uuid, originalName: orig });
      }
    }
  }

  return {
    byUuid(uuid) {
      if (!uuid) return null;
      return uuidMap.get(uuid) ?? null;
    },
    bySlug(type, slug) {
      if (!slug) return null;
      return slugMap.get(`${type}:${slug}`) ?? null;
    },
    findActionBySlug(slug) {
      const hit = actionBySlug.get(slug);
      if (!hit) return null;
      const doc = G.fromUuidSync?.(hit.uuid) ?? hit.pack?.getDocument?.(hit.id);
      if (!doc) return null;
      return { uuid: hit.uuid, doc, originalName: hit.originalName };
    },
  };
}

async function spellDamageSummary(spell: Any, castRank: number): Promise<{ formula: string | null; types: string[]; healing: boolean }> {
  try {
    const baseRank = num(spell?.baseRank ?? spell?.system?.level?.value, 1);
    const loaded =
      castRank > baseRank && typeof spell?.loadVariant === 'function'
        ? (spell.loadVariant({ castRank }) ?? spell)
        : spell;
    const kinds: Set<string> = loaded?.damageKinds instanceof Set ? loaded.damageKinds : new Set();
    const healing = kinds.has('healing') && !kinds.has('damage');
    const rawDamage = loaded?.system?.damage ?? {};
    const rawEntries = Object.values(rawDamage) as Any[];
    if (!rawEntries.length) return { formula: null, types: [], healing };
    const types = rawEntries
      .map((d) => text(d?.type) ?? text(d?.kind))
      .filter((t): t is string => Boolean(t));
    if (typeof loaded?.getDamage === 'function') {
      const dmg = await loaded.getDamage({ skipDialog: true });
      const formula = text(dmg?.template?.damage?.roll?.formula);
      if (formula) return { formula, types, healing };
    }
    const fallback = rawEntries.map((d) => text(d?.formula)).filter(Boolean).join(' + ');
    return { formula: fallback || null, types, healing };
  } catch {
    return { formula: null, types: [], healing: false };
  }
}

function defenseOfSpell(spell: Any): { save?: string; saveLabel?: string; basic?: boolean; passive?: string } | null {
  const save = spell?.system?.defense?.save;
  if (save?.statistic) {
    const slug = String(save.statistic);
    const saveKey = G.CONFIG?.PF2E?.saves?.[slug];
    return { save: slug, saveLabel: saveKey ? loc(saveKey) : slug, basic: Boolean(save.basic) };
  }
  const overlays = Object.values(spell?.system?.overlays ?? {}) as Any[];
  const ovSave = overlays.find((o) => o?.system?.defense?.save?.statistic)?.system?.defense?.save;
  if (ovSave?.statistic) {
    const slug = String(ovSave.statistic);
    const saveKey = G.CONFIG?.PF2E?.saves?.[slug];
    return { save: slug, saveLabel: saveKey ? loc(saveKey) : slug, basic: Boolean(ovSave.basic) };
  }
  const passive = text(spell?.system?.defense?.passive?.statistic);
  if (passive) return { passive };
  return null;
}

function areaOfSpell(spell: Any): string | null {
  const area = spell?.system?.area;
  if (!area?.type) return text(area?.details);
  const label = AREA_LABELS[String(area.type)] ?? String(area.type);
  const val = num(area.value);
  return val > 0 ? `${label} ${val} фт` : label;
}

function locNonKey(key: unknown): string | null {
  if (typeof key !== 'string' || !key) return null;
  const val = String(G.game?.i18n?.localize?.(key) ?? '');
  if (!val || val === key || val.startsWith('PF2E.')) return null;
  return val;
}

function itemRunesList(item: Any): string[] {
  const runes = item?.system?.runes;
  if (!runes) return [];
  const out: string[] = [];
  if (num(runes.potency) > 0) out.push(`+${num(runes.potency)}`);
  const strikingLabels: Record<number, string> = { 1: 'разящая', 2: 'большая разящая', 3: 'высшая разящая' };
  const resilientLabels: Record<number, string> = { 1: 'стойкая', 2: 'большая стойкая', 3: 'высшая стойкая' };
  if (num(runes.striking) > 0) out.push(strikingLabels[num(runes.striking)] ?? `разящая ${num(runes.striking)}`);
  if (num(runes.resilient) > 0) out.push(resilientLabels[num(runes.resilient)] ?? `стойкая ${num(runes.resilient)}`);
  const props: string[] = Array.isArray(runes.property) ? runes.property : [];
  for (const slug of props) {
    const label =
      locNonKey(`PF2E.WeaponPropertyRune.${slug}.Name`) ??
      locNonKey(`PF2E.ArmorPropertyRune.${slug}.Name`) ??
      locNonKey(G.CONFIG?.PF2E?.weaponPropertyRunes?.[slug]?.name) ??
      locNonKey(G.CONFIG?.PF2E?.armorPropertyRunes?.[slug]?.name) ??
      slug;
    out.push(label);
  }
  return out;
}

/** Прибавляет интервальное усиление к формуле костей (для свитков/палочек повышенного ранга). */
function heightenDiceFormula(base: string, add: string, steps: number): string {
  if (steps <= 0) return base;
  const parseSimple = (s: string): { count: number; die: number; flat: number } | null => {
    const m = /^\s*(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?\s*$/i.exec(s);
    if (!m) return null;
    const flat = m[4] ? (m[3] === '-' ? -Number(m[4]) : Number(m[4])) : 0;
    return { count: Number(m[1]), die: Number(m[2]), flat };
  };
  const b = parseSimple(base);
  const a = parseSimple(add);
  if (b && a && b.die === a.die) {
    const cnt = b.count + a.count * steps;
    const fl = b.flat + a.flat * steps;
    return fl === 0 ? `${cnt}d${b.die}` : fl > 0 ? `${cnt}d${b.die} + ${fl}` : `${cnt}d${b.die} - ${-fl}`;
  }
  const flatOnly = /^\s*(\d+)\s*$/.exec(add);
  if (b && flatOnly) {
    const fl = b.flat + Number(flatOnly[1]) * steps;
    return fl === 0 ? `${b.count}d${b.die}` : `${b.count}d${b.die} + ${fl}`;
  }
  return base;
}

function itemMaterialLabel(item: Any): string | null {
  const mat = item?.system?.material;
  const type = text(mat?.type);
  if (!type) return null;
  const key = G.CONFIG?.PF2E?.preciousMaterials?.[type];
  const label = key ? loc(key) : type;
  const grade = text(mat?.grade);
  const gradeKey = grade ? G.CONFIG?.PF2E?.preciousMaterialGrades?.[grade] : null;
  return gradeKey ? `${label} (${loc(gradeKey).toLowerCase()})` : label;
}

function weaponCritSpecHtml(item: Any): string | null {
  const group = text(item?.system?.group);
  if (!group) return null;
  const key = `PF2E.Item.Weapon.CriticalSpecialization.${group}`;
  const localized = loc(key);
  if (!localized || localized === key) return null;
  const potency = num(item?.system?.runes?.potency);
  return localized
    .replace(/\s*\+\s*@item\.system\.runes\.potency/g, potency > 0 ? ` + ${potency}` : '')
    .replace(/@item\.system\.runes\.potency/g, String(potency));
}

async function extractRawItems(
  actor: Any,
  sheet: SheetView,
  nameLookup: ReturnType<typeof buildOriginalNameLookup>,
): Promise<{
  items: PdfRawItem[];
  unpreparedBookSpells: { rank: number; name: string; nameEn: string }[];
}> {
  const items: PdfRawItem[] = [];
  const allItems: Any[] = actor.items?.contents ?? [...(actor.items?.values?.() ?? [])];
  const byId = new Map<string, Any>(allItems.map((it) => [String(it.id), it]));

  // Определяем, какие заклинания подготовлены сегодня (или в репертуаре / фокусе / врождённых)
  const preparedSpellIds = new Set<string>();
  const castRankBySpellId = new Map<string, number>();
  const entryCatById = new Map<string, string>();
  for (const entry of sheet.spellcasting.entries) {
    entryCatById.set(entry.id, entry.category);
    for (const grp of entry.groups) {
      for (const sp of grp.spells) {
        if (!sp) continue;
        preparedSpellIds.add(sp.id);
        const prev = castRankBySpellId.get(sp.id) ?? 0;
        if (sp.rank > prev) castRankBySpellId.set(sp.id, sp.rank);
      }
    }
  }

  const unpreparedBookSpells: { rank: number; name: string; nameEn: string }[] = [];
  const cantripRank = Math.max(1, Math.ceil(Math.max(1, num(actor.level, 1)) / 2));

  for (const item of allItems) {
    const type = String(item.type ?? '');
    if (TEMP_ITEM_TYPES.has(type) || type === 'spellcastingEntry') continue;
    const isPhysical = PHYSICAL_TYPES.has(type);
    const identified = isPhysical ? item.isIdentified !== false : true;
    const uuid = text(item._stats?.compendiumSource) ?? text(item.flags?.core?.sourceId);
    const slug = text(item.slug ?? item.system?.slug) ?? '';
    const ruName = String(item.name ?? '');
    const origName = identified
      ? (nameLookup.byUuid(uuid) ?? nameLookup.bySlug(type, slug) ?? ruName)
      : ruName;

    // Неопознанные предметы НЕ раскрывают настоящее описание, а заметки Ведущего никогда не попадают в PDF.
    const rawDesc = identified ? String(item.system?.description?.value ?? '') : String(item.system?.identification?.unidentified?.data?.description?.value ?? '');
    const traits = identified ? traitViews(item.system?.traits?.value) : [];
    const rarity = identified ? text(item.system?.traits?.rarity) : null;
    const level = num(item.level ?? item.system?.level?.value, 0);

    const base: PdfRawItem = {
      id: String(item.id),
      type,
      name: ruName,
      nameEn: origName,
      slug,
      uuid,
      level,
      category: text(item.system?.category),
      rarity: rarity && rarity !== 'common' ? rarity : null,
      traits,
      actionCost: actionCostOf(item),
      frequency: frequencyLabel(item),
      requirements: identified ? text(item.system?.requirements) : null,
      trigger: identified ? text(item.system?.trigger?.value ?? item.system?.trigger) : null,
      cost: identified ? text(item.system?.cost?.value) : null,
      descriptionHtml: rawDesc,
    };

    if (type === 'spell') {
      const traitSlugs: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
      const isCantrip = Boolean(item.isCantrip) || traitSlugs.includes('cantrip');
      const isFocus = Boolean(item.isFocusSpell) || traitSlugs.includes('focus');
      const isRitual = Boolean(item.isRitual) || Boolean(item.system?.ritual);
      const baseRank = num(item.baseRank ?? item.system?.level?.value, 1);
      const entryId = text(item.system?.location?.value);
      const entryCat = entryId ? (entryCatById.get(entryId) ?? null) : null;
      const isPrepared = preparedSpellIds.has(String(item.id)) || entryCat === 'spontaneous' || entryCat === 'innate' || entryCat === 'focus' || isRitual;
      const castRank = isCantrip || isFocus
        ? Math.max(baseRank, cantripRank)
        : (castRankBySpellId.get(String(item.id)) ?? num(item.system?.location?.heightenedLevel, baseRank));

      if (!isPrepared && entryCat === 'prepared') {
        unpreparedBookSpells.push({
          rank: isCantrip ? 0 : baseRank,
          name: ruName,
          nameEn: origName,
        });
      }

      const dmg = isPrepared ? await spellDamageSummary(item, castRank) : { formula: null, types: [], healing: false };
      const descWithRank = isPrepared ? withRank(rawDesc, castRank, baseRank) : rawDesc;
      base.descriptionHtml = descWithRank;
      base.spell = {
        baseRank,
        castRank,
        isCantrip,
        isFocus,
        isRitual,
        entryId,
        entryCategory: entryCat,
        traditions: (Array.isArray(item.system?.traits?.traditions) ? item.system.traits.traditions : []).map((t: string) =>
          loc(G.CONFIG?.PF2E?.magicTraditions?.[t] ?? t).toLowerCase(),
        ),
        range: text(item.system?.range?.value),
        area: areaOfSpell(item),
        target: text(item.system?.target?.value),
        defense: defenseOfSpell(item),
        duration: text(item.system?.duration?.value),
        sustained: Boolean(item.system?.duration?.sustained),
        damageFormula: dmg.formula,
        damageTypes: dmg.types,
        healing: dmg.healing,
        prepared: isPrepared,
      };
    } else if (isPhysical) {
      const equipped = item.system?.equipped ?? {};
      const carryRaw = String(equipped.carryType ?? 'worn');
      const carry: 'worn' | 'held' | 'stowed' | 'dropped' =
        carryRaw === 'held' || carryRaw === 'stowed' || carryRaw === 'dropped' ? carryRaw : 'worn';
      const containerId = text(item.system?.containerId);
      const containerName = containerId ? text(byId.get(containerId)?.name) : null;
      const physical: NonNullable<PdfRawItem['physical']> = {
        quantity: num(item.quantity ?? item.system?.quantity, 1),
        bulk: bulkLabel(item.bulk),
        carry,
        hands: num(equipped.handsHeld),
        equipped: Boolean(item.isEquipped),
        inSlot: Boolean(equipped.inSlot),
        invested: item.isInvested === null || item.isInvested === undefined ? null : Boolean(item.isInvested),
        identified,
        containerId,
        containerName,
        price: identified ? priceLabel(item.price ?? item.system?.price) : null,
        usage: text(item.system?.usage?.value),
      };

      if (type === 'weapon' && identified) {
        const groupSlug = text(item.system?.group);
        const dmgType = text(item.system?.damage?.damageType);
        physical.weapon = {
          category: text(item.system?.category),
          group: groupSlug,
          groupLabel: groupSlug ? loc(G.CONFIG?.PF2E?.weaponGroups?.[groupSlug] ?? groupSlug) : null,
          damageDice: typeof item.system?.damage?.dice === 'number' ? item.system.damage.dice : null,
          damageDie: text(item.system?.damage?.die),
          damageType: dmgType,
          damageTypeLabel: dmgType ? loc(`PF2E.Damage.RollFlavor.${dmgType}`) || dmgType : null,
          range: typeof item.system?.range === 'number' && item.system.range > 0 ? item.system.range : null,
          reload: text(item.system?.reload?.value) && item.system.reload.value !== '-' ? String(item.system.reload.value) : null,
          runes: itemRunesList(item),
          material: itemMaterialLabel(item),
          critSpecHtml: weaponCritSpecHtml(item),
        };
      } else if (type === 'armor' && identified) {
        physical.armor = {
          category: text(item.system?.category),
          group: text(item.system?.group),
          acBonus: num(item.system?.acBonus),
          dexCap: typeof item.system?.dexCap === 'number' ? item.system.dexCap : null,
          checkPenalty: num(item.system?.checkPenalty),
          speedPenalty: num(item.system?.speedPenalty),
          strength: typeof item.system?.strength === 'number' ? item.system.strength : null,
          runes: itemRunesList(item),
          material: itemMaterialLabel(item),
        };
      } else if (type === 'shield' && identified) {
        const hpMax = num(item.hitPoints?.max ?? item.system?.hp?.max);
        physical.shield = {
          acBonus: num(item.system?.acBonus),
          hardness: num(item.hardness ?? item.system?.hardness),
          hpMax,
          brokenThreshold: num(item.hitPoints?.brokenThreshold ?? Math.floor(hpMax / 2)),
          speedPenalty: num(item.system?.speedPenalty),
        };
      } else if (type === 'consumable' && identified) {
        const cat = text(item.system?.category) ?? 'other';
        const embRaw = item.system?.spell;
        let embeddedSpell: PdfEmbeddedSpellSnapshot | null = null;
        if (embRaw && typeof embRaw === 'object' && embRaw.name) {
          const embUuid = text(embRaw._stats?.compendiumSource) ?? text(embRaw.flags?.core?.sourceId);
          const embSlug = text(embRaw.system?.slug) ?? '';
          const embBaseRank = num(embRaw.system?.level?.value, 1);
          const embRank = num(embRaw.system?.location?.heightenedLevel, embBaseRank);
          const embName = String(embRaw.name);
          const embOrig = nameLookup.byUuid(embUuid) ?? nameLookup.bySlug('spell', embSlug) ?? embName;
          const embRawDesc = String(embRaw.system?.description?.value ?? '');
          const embDmgMap = (embRaw.system?.damage ?? {}) as Record<string, Any>;
          const embHeight = embRaw.system?.heightening;
          const embDmgParts: string[] = [];
          const embDmgTypes: string[] = [];
          let embAnyHealing = false;
          let embAnyDamage = false;
          for (const [dKey, dVal] of Object.entries(embDmgMap)) {
            let f = text(dVal?.formula);
            if (f && embRank > embBaseRank && embHeight?.type === 'interval' && num(embHeight.interval) > 0) {
              const steps = Math.floor((embRank - embBaseRank) / num(embHeight.interval));
              const addF = text(embHeight.damage?.[dKey]);
              if (addF && steps > 0) f = heightenDiceFormula(f, addF, steps);
            } else if (embRank > embBaseRank && embHeight?.type === 'fixed' && embHeight.levels) {
              const bestRank = Object.keys(embHeight.levels)
                .map(Number)
                .filter((r) => Number.isFinite(r) && r <= embRank)
                .sort((a, b) => b - a)[0];
              const fixedFormula = bestRank !== undefined ? text(embHeight.levels[String(bestRank)]?.damage?.[dKey]?.formula) : null;
              if (fixedFormula) f = fixedFormula;
            }
            if (f) embDmgParts.push(f);
            const dt = text(dVal?.type) ?? text(dVal?.kind);
            if (dt && !embDmgTypes.includes(dt)) embDmgTypes.push(dt);
            const kindsList: string[] = Array.isArray(dVal?.kinds)
              ? dVal.kinds
              : dVal?.kinds instanceof Set
                ? [...dVal.kinds]
                : dVal?.kind
                  ? [String(dVal.kind)]
                  : [];
            if (kindsList.includes('healing')) embAnyHealing = true;
            if (kindsList.includes('damage')) embAnyDamage = true;
          }
          const embDmgFormula = embDmgParts.join(' + ') || null;
          const embHealing = embAnyHealing && !embAnyDamage;
          embeddedSpell = {
            uuid: embUuid,
            slug: embSlug,
            name: embName,
            nameEn: embOrig,
            rank: embRank,
            baseRank: embBaseRank,
            actionCost: actionCostOf(embRaw),
            traits: traitViews(embRaw.system?.traits?.value),
            range: text(embRaw.system?.range?.value),
            area: areaOfSpell(embRaw),
            target: text(embRaw.system?.target?.value),
            defense: defenseOfSpell(embRaw),
            duration: text(embRaw.system?.duration?.value),
            sustained: Boolean(embRaw.system?.duration?.sustained),
            damageFormula: embDmgFormula,
            damageTypes: embDmgTypes,
            healing: embHealing,
            descriptionHtml: withRank(embRawDesc, embRank, embBaseRank),
          };
        }
        physical.consumable = {
          category: cat,
          usesMax: num(item.system?.uses?.max, 1),
          embeddedSpell,
        };
      }
      base.physical = physical;
    } else if (type === 'feat') {
      const featCat = text(item.system?.category) ?? 'general';
      const traitSlugs: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
      const otherTags: string[] = Array.isArray(item.system?.traits?.otherTags) ? item.system.traits.otherTags : [];
      const grantedById = text(item.flags?.pf2e?.grantedBy?.id);
      const prereqs: string[] = Array.isArray(item.system?.prerequisites?.value)
        ? item.system.prerequisites.value.map((p: Any) => text(p?.value)).filter((s: string | null): s is string => Boolean(s))
        : [];
      base.feat = {
        category: featCat,
        grantedById,
        prerequisites: prereqs,
        isImpulse: traitSlugs.includes('impulse'),
        otherTags,
      };
    }

    items.push(base);
  }

  return { items, unpreparedBookSpells };
}

function extractDeity(actor: Any, nameLookup: ReturnType<typeof buildOriginalNameLookup>): PdfDeityInfo | null {
  const deity = actor.deity;
  if (!deity) return null;
  const sys = deity.system ?? {};
  const uuid = text(deity._stats?.compendiumSource) ?? text(deity.flags?.core?.sourceId);
  const slug = text(deity.slug ?? sys.slug);
  const name = String(deity.name ?? '');
  const nameEn = nameLookup.byUuid(uuid) ?? nameLookup.bySlug('deity', slug) ?? name;
  const sanctWhat: string[] = Array.isArray(sys.sanctification?.what) ? sys.sanctification.what : [];
  const sanctModal = text(sys.sanctification?.modal);
  const sanctification = sanctWhat.length
    ? `${sanctModal === 'must' ? 'обязательно' : 'можно'} ${sanctWhat.map((s) => loc(G.CONFIG?.PF2E?.spellTraits?.[s] ?? s).toLowerCase()).join(' или ')}`
    : null;
  const favoredWeapons: string[] = (Array.isArray(sys.weapons) ? sys.weapons : []).map((w: string) =>
    loc(`PF2E.Weapon.Base.${w}`) || w,
  );
  const skills: string[] = (Array.isArray(sys.skill) ? sys.skill : []).map((s: string) => {
    const pascal = s.replace(/(^|-)(\w)/g, (_, __, ch: string) => ch.toUpperCase());
    return loc(`PF2E.Skill.${pascal}`) || s;
  });
  const domains: string[] = (Array.isArray(sys.domains?.primary) ? sys.domains.primary : []).map((d: string) => {
    const pascal = d.replace(/(^|-)(\w)/g, (_, __, ch: string) => ch.toUpperCase());
    return loc(`PF2E.Item.Deity.Domain.${pascal}.Label`) || d;
  });

  // Выделяем заповеди и анафемы из описания божества (если есть в тексте)
  const descHtml = String(sys.description?.value ?? '');
  const edictsMatch = /<strong>(?:Заповеди|Edicts)<\/strong>\s*([^<]+)/i.exec(descHtml);
  const anathemaMatch = /<strong>(?:Анафема|Анафемы|Anathema)<\/strong>\s*([^<]+)/i.exec(descHtml);

  return {
    name,
    nameEn,
    edicts: edictsMatch?.[1] ? stripTags(edictsMatch[1]) : null,
    anathema: anathemaMatch?.[1] ? stripTags(anathemaMatch[1]) : null,
    sanctification,
    favoredWeapons,
    skills,
    domains,
    descriptionHtml: descHtml,
  };
}

function collectUuidNames(htmlList: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const rx = /@UUID\[(Compendium\.[^\]]+)\]/g;
  for (const html of htmlList) {
    if (!html) continue;
    for (const m of html.matchAll(rx)) {
      const uuid = m[1]?.trim();
      if (!uuid || uuid in out) continue;
      if (uuid.includes('effects')) continue;
      try {
        const doc = G.fromUuidSync?.(uuid);
        if (doc?.name) out[uuid] = String(doc.name);
      } catch {
        // пропускаем неразрешимую ссылку
      }
    }
  }
  return out;
}

function buildRuntimeLabels(uuidNames: Record<string, string>): PdfActorSnapshot['labels'] {
  const cfg = G.CONFIG?.PF2E ?? {};
  const checks: Record<string, string> = {};
  for (const [slug, key] of Object.entries(cfg.skills ?? {}) as [string, Any][]) {
    checks[slug.toLowerCase()] = loc(typeof key === 'string' ? key : key?.label ?? slug);
  }
  for (const [slug, key] of Object.entries(cfg.saves ?? {}) as [string, string][]) {
    checks[slug.toLowerCase()] = loc(key);
  }
  checks['perception'] = loc('PF2E.PerceptionLabel') || 'Восприятие';
  checks['flat'] = loc('PF2E.FlatCheck') || 'Чистая проверка';

  const damage: Record<string, string> = {
    healing: 'исцеление',
    persistent: 'продолжительный',
  };
  for (const slug of [
    'acid', 'bleed', 'bludgeoning', 'cold', 'electricity', 'fire', 'force',
    'mental', 'piercing', 'poison', 'slashing', 'sonic', 'spirit', 'untyped',
    'vitality', 'void', 'precision', 'splash',
  ]) {
    const lbl = loc(`PF2E.Damage.RollFlavor.${slug}`);
    if (lbl && !lbl.startsWith('PF2E.')) damage[slug] = lbl.toLowerCase();
  }

  const shapes: Record<string, string> = { ...AREA_LABELS };
  const traits: Record<string, string> = {};
  for (const dict of [
    cfg.actionTraits, cfg.spellTraits, cfg.weaponTraits, cfg.armorTraits,
    cfg.equipmentTraits, cfg.featTraits, cfg.creatureTraits,
  ]) {
    if (!dict || typeof dict !== 'object') continue;
    for (const [slug, key] of Object.entries(dict) as [string, string][]) {
      if (!traits[slug] && typeof key === 'string') traits[slug] = loc(key);
    }
  }

  // Названия всех состояний напрямую из русской базы Foundry
  const conditions: string[] = [];
  const condPack = G.game?.packs?.get?.('pf2e.conditionitems');
  const condIndex: Any[] = condPack?.index?.contents ?? [...(condPack?.index?.values?.() ?? [])];
  for (const entry of condIndex) {
    const nm = text(entry?.name);
    if (nm) conditions.push(nm);
  }
  if (!conditions.length && G.game?.pf2e?.ConditionManager?.conditions) {
    for (const c of G.game.pf2e.ConditionManager.conditions.values()) {
      const nm = text(c?.name);
      if (nm) conditions.push(nm);
    }
  }

  return { checks, damage, shapes, traits, conditions, uuidNames };
}

function detectSubclassNames(actor: Any): string[] {
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const byId = new Map<string, Any>(feats.map((f) => [String(f.id), f]));
  const parentIds = new Set<string>();
  for (const f of feats) {
    const slug = text(f.slug ?? f.system?.slug) ?? '';
    if (SUBCLASS_PARENT_SLUGS.has(slug)) parentIds.add(String(f.id));
  }
  const names: string[] = [];
  for (const f of feats) {
    if (f.system?.category !== 'classfeature') continue;
    const grantedBy = text(f.flags?.pf2e?.grantedBy?.id);
    if (grantedBy && parentIds.has(grantedBy)) {
      const nm = text(f.name);
      if (nm && !names.includes(nm)) names.push(nm);
    } else if (f.slug && !SUBCLASS_PARENT_SLUGS.has(String(f.slug))) {
      // Например, у Ведьмы/Друида/Следопыта выбор подкласса бывает напрямую с тегом класса
      const parent = grantedBy ? byId.get(grantedBy) : null;
      if (parent && SUBCLASS_PARENT_SLUGS.has(String(parent.slug ?? ''))) {
        const nm = text(f.name);
        if (nm && !names.includes(nm)) names.push(nm);
      }
    }
  }
  return names.slice(0, 3);
}

async function buildPdfSnapshotCore(
  world: Any,
  rawMasterSource: Json,
  rawCompanionSources: { raw: Json; link: NonNullable<ReturnType<typeof companionLinkOf>> }[],
): Promise<PdfActorSnapshot | null> {
  if (!rawMasterSource || rawMasterSource['type'] !== 'character') return null;

  const ActorClass = world.CONFIG.Actor.documentClass;
  const cleanSource = cleanActorSource(rawMasterSource);
  // Конструктор ActorClass сам выполняет полный расчёт prepareData без записи в хранилище мира
  const cleanActor = new ActorClass(cleanSource, { strict: false });

  const sheet = await buildSheetView(cleanActor);
  const nameLookup = buildOriginalNameLookup();
  const { items, unpreparedBookSpells } = await extractRawItems(cleanActor, sheet, nameLookup);

  // Постоянные спутники хозяина (временный боевой призыв summon не попадает в PDF)
  const companions: PdfCompanionSnapshot[] = [];
  for (const { raw: compRaw, link } of rawCompanionSources) {
    if (link.kind === 'summon') continue;
    const compCleanSrc = cleanActorSource(compRaw);
    if (compCleanSrc['type'] === 'familiar') {
      const sys = (compCleanSrc['system'] ?? {}) as Json;
      sys['master'] = { ...((sys['master'] ?? {}) as Json), id: cleanActor.id };
      compCleanSrc['system'] = sys;
    }
    const cleanComp = new ActorClass(compCleanSrc, { strict: false });
    // Подставляем чистого хозяина фамильяру и пересчитываем через reset
    if (cleanComp.type === 'familiar') {
      try {
        Object.defineProperty(cleanComp, 'master', { get: () => cleanActor, configurable: true });
        if (typeof cleanComp.reset === 'function') cleanComp.reset();
      } catch {
        // оставляем стандартного master
      }
    }
    const compSheet = await buildSheetView(cleanComp);
    const { items: compItems } = await extractRawItems(cleanComp, compSheet, nameLookup);
    const masterSpellMod = cleanActor.spellcasting?.contents
      ?.map((e: Any) => e?.statistic?.attributeModifier?.value)
      .find((v: unknown) => typeof v === 'number') ?? null;

    companions.push({
      id: String(compRaw['_id'] ?? cleanComp.id ?? ''),
      kind: link.kind,
      kindLabel: COMPANION_KIND_LABELS[link.kind],
      stageLabel: COMPANION_STAGE_LABELS[link.stage] ?? '',
      sharedHp: link.kind === 'eidolon',
      sheet: compSheet,
      items: compItems,
      masterSpellMod,
    });
  }

  // Базовые действия из русской базы pf2e.actionspf2e
  const basicActions: Record<string, PdfBasicActionDoc> = {};
  for (const slug of BASIC_ACTION_SLUGS) {
    const found = nameLookup.findActionBySlug(slug);
    if (!found) continue;
    const doc = found.doc;
    basicActions[slug] = {
      slug,
      uuid: found.uuid,
      name: String(doc.name ?? found.originalName),
      nameEn: found.originalName,
      actionCost: actionCostOf(doc),
      traits: traitViews(doc.system?.traits?.value),
      requirements: text(doc.system?.requirements),
      trigger: text(doc.system?.trigger?.value ?? doc.system?.trigger),
      frequency: frequencyLabel(doc),
      descriptionHtml: String(doc.system?.description?.value ?? ''),
    };
  }

  const deity = extractDeity(cleanActor, nameLookup);
  const classSlug = text(cleanActor.class?.slug ?? cleanActor.class?.system?.slug);

  // Собираем все @UUID из текстов для подстановки русских названий
  const allHtml: string[] = [
    ...items.map((it) => it.descriptionHtml),
    ...items.map((it) => it.physical?.weapon?.critSpecHtml ?? ''),
    ...items.map((it) => it.physical?.consumable?.embeddedSpell?.descriptionHtml ?? ''),
    ...companions.flatMap((c) => c.items.map((it) => it.descriptionHtml)),
    ...Object.values(basicActions).map((a) => a.descriptionHtml),
    deity?.descriptionHtml ?? '',
  ];
  const uuidNames = collectUuidNames(allHtml);
  const labels = buildRuntimeLabels(uuidNames);

  // Убираем пустое дублирование splitHeightened-импорта
  void splitHeightened;

  return {
    sheet,
    classSlug,
    className: text(cleanActor.class?.name),
    ancestryName: text(cleanActor.ancestry?.name),
    heritageName: text(cleanActor.heritage?.name),
    backgroundName: text(cleanActor.background?.name),
    subclassNames: detectSubclassNames(cleanActor),
    keyAbility: text(cleanActor.keyAttribute ?? cleanActor.system?.details?.keyability?.value),
    deity,
    bookLabel: bookClass(classSlug)?.label ?? null,
    unpreparedBookSpells,
    items,
    basicActions,
    companions,
    labels,
  };
}

/**
 * Собирает чистый снимок персонажа игрока и его постоянных спутников без изменения живых данных.
 */
export async function buildPdfActorSnapshot(world: Any, actor: Any): Promise<PdfActorSnapshot | null> {
  if (!actor || actor.type !== 'character') return null;
  const allActors: Any[] = world.game.actors?.contents ?? [];
  const companionSources: { raw: Json; link: NonNullable<ReturnType<typeof companionLinkOf>> }[] = [];
  for (const comp of allActors) {
    const link = companionLinkOf(comp);
    if (!link || link.masterId !== actor.id || link.kind === 'summon') continue;
    companionSources.push({ raw: comp.toObject(), link });
  }
  return buildPdfSnapshotCore(world, actor.toObject(), companionSources);
}

/**
 * Собирает чистый снимок из сохранённого документа персонажа (включая упакованных спутников
 * в flags.lodge.ownedCompanions), не трогая открытых актёров в движке.
 */
export async function buildPdfActorSnapshotFromSource(world: Any, rawSource: Json): Promise<PdfActorSnapshot | null> {
  if (!rawSource || rawSource['type'] !== 'character') return null;
  const masterId = String(rawSource['_id'] ?? 'pdf-temp');
  const packed = (rawSource['flags'] as { lodge?: { ownedCompanions?: unknown[] } } | undefined)?.lodge?.ownedCompanions;
  const companionSources: { raw: Json; link: NonNullable<ReturnType<typeof companionLinkOf>> }[] = [];
  if (Array.isArray(packed)) {
    for (const entry of packed) {
      if (!entry || typeof entry !== 'object') continue;
      const raw = structuredClone(entry) as Json;
      const flags = (raw['flags'] ?? {}) as Json;
      const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
      const compFlag = { ...((lodge['companion'] as Json | undefined) ?? {}) };
      if (!compFlag['masterId']) compFlag['masterId'] = masterId;
      lodge['companion'] = compFlag;
      raw['flags'] = { ...flags, lodge };
      const link = companionLinkOf({ flags: raw['flags'] });
      if (link && link.kind !== 'summon') {
        companionSources.push({ raw, link });
      }
    }
  }
  return buildPdfSnapshotCore(world, rawSource, companionSources);
}
