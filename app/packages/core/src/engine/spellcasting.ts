/**
 * Колдовство персонажа: ячейки по рангам, подготовленное и спонтанное колдовство,
 * фокус, предметы с заклинаниями (палочки, свитки, посохи), ритуалы.
 *
 * Механику ячеек и подготовки даёт сама система PF2e (запись колдовства, «потратить ячейку», «подготовить»).
 * Чего в ней нет и что делается здесь:
 *  - запись колдовства класса: система её не создаёт — в Foundry игрок заводит её сам и вписывает число ячеек;
 *    здесь она появляется вместе с классом, а число ячеек берётся из таблиц классов (журнал «Классы» системы)
 *    и меняется с уровнем;
 *  - дополнительные ячейки «Божественного источника» жреца;
 *  - заряды посоха (в Foundry их считает отдельный модуль);
 *  - фокусные заклинания, которые дали особенности, сами встают в запись фокуса.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { addHeightenFormula } from '@lodge/data';
import {
  extractSpellDamageTypes,
  isConfluxSpell,
  isMagusActor,
  isStudiousSpell,
  recordMagusLastSpell,
  setMagusCharged,
  syncBardFeatures,
  syncMagusFeatures,
} from './bard-magus.ts';
import { parseCurriculum } from './curriculum.ts';
import { buildItemSpellView, type ItemSpellFullView } from './item-spells.ts';
import {
  getSpellheartHost,
  isSpellheart,
  isSpellheartActive,
  markSpellheartSpellSpent, spellheartSpent,
  spellheartSpellsForView,
} from './spellhearts.ts';

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

const loc = (key: Any): string => (typeof key !== 'string' ? String(key ?? '') : G.game.i18n.localize(key));
const fail = (message: string): never => {
  throw new Error(message);
};

export type Tradition = 'arcane' | 'divine' | 'occult' | 'primal';
export const TRADITIONS: Tradition[] = ['arcane', 'divine', 'occult', 'primal'];

/** Ключевой атрибут колдовства по классу (если в записи колдовства он не задан явно). */
const CLASS_CASTING_ABILITY: Record<string, string> = {
  animist: 'wis',
  cleric: 'wis',
  druid: 'wis',
  ranger: 'wis',
  monk: 'wis',
  wizard: 'int',
  witch: 'int',
  magus: 'int',
  necromancer: 'int',
  bard: 'cha',
  oracle: 'cha',
  sorcerer: 'cha',
  summoner: 'cha',
  champion: 'cha',
  thaumaturge: 'cha',
  exemplar: 'cha',
};

const VALID_ABILITIES = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha']);

function classAbilityOfActor(actor: Any, classSlugOverride?: string): string {
  const cls = actor?.class;
  const slug = String(classSlugOverride ?? cls?.slug ?? cls?.system?.slug ?? '').toLowerCase();
  if (slug && CLASS_CASTING_ABILITY[slug]) return CLASS_CASTING_ABILITY[slug]!;
  const clsSelected = String(cls?.system?.keyAbility?.selected ?? '').toLowerCase();
  if (VALID_ABILITIES.has(clsSelected)) return clsSelected;
  const clsValues = Array.isArray(cls?.system?.keyAbility?.value) ? cls.system.keyAbility.value : [];
  if (clsValues.length === 1 && VALID_ABILITIES.has(String(clsValues[0]).toLowerCase())) {
    return String(clsValues[0]).toLowerCase();
  }
  const keyAttr = String(actor?.keyAttribute ?? actor?.system?.details?.keyability?.value ?? '').toLowerCase();
  if (VALID_ABILITIES.has(keyAttr)) return keyAttr;
  return slug === 'psychic' ? 'int' : '';
}

/** Атрибут колдовства по умолчанию для записи актёра (врождённые — всегда Харизма). */
export function defaultCastingAbility(actor: Any, category: string, classSlugOverride?: string): string {
  if (category === 'innate') return 'cha';
  return classAbilityOfActor(actor, classSlugOverride) || 'cha';
}

/** Автокоррекция уже сохранённых персонажей с пустым system.ability.value в записях колдовства. */
export function fixSpellcastingAbilitiesInSource(source: Json): Json {
  if (source?.['type'] !== 'character' || !Array.isArray(source['items'])) return source;
  const items = source['items'] as Json[];
  const needsFix = items.some(
    (item) =>
      item?.['type'] === 'spellcastingEntry' &&
      !String(((item['system'] as Json | undefined)?.['ability'] as Json | undefined)?.['value'] ?? '').trim(),
  );
  if (!needsFix) return source;
  const copy = structuredClone(source) as Json;
  const copyItems = copy['items'] as Json[];
  const cls = copyItems.find((item) => item?.['type'] === 'class');
  const clsSys = (cls?.['system'] as Json | undefined) ?? {};
  const clsSlug = String(clsSys['slug'] ?? '').toLowerCase();
  const clsKey = (clsSys['keyAbility'] as Json | undefined) ?? {};
  let fallbackAbility = CLASS_CASTING_ABILITY[clsSlug] ?? '';
  if (!fallbackAbility) {
    const selected = String(clsKey['selected'] ?? '').toLowerCase();
    const values = Array.isArray(clsKey['value']) ? clsKey['value'] : [];
    const detailKey = String((((copy['system'] as Json | undefined)?.['details'] as Json | undefined)?.['keyability'] as Json | undefined)?.['value'] ?? '').toLowerCase();
    if (VALID_ABILITIES.has(selected)) fallbackAbility = selected;
    else if (values.length === 1 && VALID_ABILITIES.has(String(values[0]).toLowerCase())) fallbackAbility = String(values[0]).toLowerCase();
    else if (VALID_ABILITIES.has(detailKey)) fallbackAbility = detailKey;
    else if (clsSlug === 'psychic') fallbackAbility = 'int';
  }
  for (const item of copyItems) {
    if (item?.['type'] !== 'spellcastingEntry') continue;
    const sys = (item['system'] as Json | undefined) ?? {};
    const cur = String(((sys['ability'] as Json | undefined)?.['value'] ?? '')).trim();
    if (cur) continue;
    const cat = String(((sys['prepared'] as Json | undefined)?.['value'] ?? '')).toLowerCase();
    const resolved = cat === 'innate' ? 'cha' : (fallbackAbility || 'cha');
    sys['ability'] = { ...((sys['ability'] as Json | undefined) ?? {}), value: resolved };
    item['system'] = sys;
  }
  return copy;
}

interface CasterClass {
  kind: 'prepared' | 'spontaneous';
  /** Обычай магии класса; null — зависит от выбора (родословная чародея, покровитель ведьмы, эйдолон). */
  tradition: Tradition | null;
  /** Ячейки по уровням 1–20: цифры по рангам 0 (чары) … 10. */
  table: string;
}

/**
 * Таблицы «Заклинаний в день» из журнала «Классы» системы PF2e (Player Core, Player Core 2 и др.).
 * Сноски таблиц (ячейки «Божественного источника», заклинания явлений анимиста, пси-чары) — не здесь.
 */
const CASTERS: Record<string, CasterClass> = {
  animist: { kind: 'prepared', tradition: 'divine', table: '21000000000,22000000000,22100000000,22200000000,22210000000,22220000000,22221000000,22222000000,22222100000,22222200000,22222210000,22222220000,22222221000,22222222000,22222222100,22222222200,22222222210,22222222220,22222222220,22222222220' },
  bard: { kind: 'spontaneous', tradition: 'occult', table: '52000000000,53000000000,53200000000,53300000000,53320000000,53330000000,53332000000,53333000000,53333200000,53333300000,53333320000,53333330000,53333332000,53333333000,53333333200,53333333300,53333333320,53333333330,53333333331,53333333331' },
  cleric: { kind: 'prepared', tradition: 'divine', table: '52000000000,53000000000,53200000000,53300000000,53320000000,53330000000,53332000000,53333000000,53333200000,53333300000,53333320000,53333330000,53333332000,53333333000,53333333200,53333333300,53333333320,53333333330,53333333331,53333333331' },
  druid: { kind: 'prepared', tradition: 'primal', table: '52000000000,53000000000,53200000000,53300000000,53320000000,53330000000,53332000000,53333000000,53333200000,53333300000,53333320000,53333330000,53333332000,53333333000,53333333200,53333333300,53333333320,53333333330,53333333331,53333333331' },
  magus: { kind: 'prepared', tradition: 'arcane', table: '51000000000,52000000000,52100000000,52200000000,52210000000,52220000000,52221000000,52222000000,52222100000,52222200000,52222210000,52222220000,52222221000,52222222000,52222222100,52222222200,52222222210,52222222220,52222222220,52222222220' },
  necromancer: { kind: 'prepared', tradition: 'occult', table: '51000000000,52000000000,52100000000,52200000000,52210000000,52220000000,52221000000,52222000000,52222100000,52222200000,52222210000,52222220000,52222221000,52222222000,52222222100,52222222200,52222222210,52222222220,52222222221,52222222221' },
  oracle: { kind: 'spontaneous', tradition: 'divine', table: '53000000000,54000000000,54300000000,54400000000,54430000000,54440000000,54443000000,54444000000,54444300000,54444400000,54444430000,54444440000,54444443000,54444444000,54444444300,54444444400,54444444430,54444444440,54444444441,54444444441' },
  psychic: { kind: 'spontaneous', tradition: 'occult', table: '31000000000,32000000000,32100000000,32200000000,32210000000,32220000000,32221000000,32222000000,32222100000,32222200000,32222210000,32222220000,32222221000,32222222000,32222222100,32222222200,32222222210,32222222220,32222222221,32222222222' },
  sorcerer: { kind: 'spontaneous', tradition: null, table: '53000000000,54000000000,54300000000,54400000000,54430000000,54440000000,54443000000,54444000000,54444300000,54444400000,54444430000,54444440000,54444443000,54444444000,54444444300,54444444400,54444444430,54444444440,54444444441,54444444441' },
  summoner: { kind: 'spontaneous', tradition: null, table: '51000000000,52000000000,52100000000,52200000000,52210000000,52220000000,52221000000,52222000000,52222100000,52222200000,52222210000,52222220000,52222221000,52222222000,52222222100,52222222200,52222222210,52222222220,52222222220,52222222220' },
  witch: { kind: 'prepared', tradition: null, table: '52000000000,53000000000,53200000000,53300000000,53320000000,53330000000,53332000000,53333000000,53333200000,53333300000,53333320000,53333330000,53333332000,53333333000,53333333200,53333333300,53333333320,53333333330,53333333331,53333333331' },
  wizard: { kind: 'prepared', tradition: 'arcane', table: '52000000000,53000000000,53200000000,53300000000,53320000000,53330000000,53332000000,53333000000,53333200000,53333300000,53333320000,53333330000,53333332000,53333333000,53333333200,53333333300,53333333320,53333333330,53333333331,53333333331' },
};

/**
 * Книга заклинаний (Player Core и Impossible Magic): классы, которые готовят заклинания только из своей
 * книги. Волшебник — 10 чар и 5 заклинаний 1 ранга (+2 из учебной программы школы, +1 программы на каждый новый ранг;
 * у единой магической теории вместо программы +1 заклинание 1 ранга), +2 за каждый следующий уровень.
 * Магус — 8 и 5, +2 за уровень, прилежные заклинания на 7, 11 и 13 уровнях. Ведьма — заклинания знает фамильяр:
 * 10 и 5 и ещё одно от первого урока покровителя, +2 за уровень. Некромант — «песнь»: 8 чар, «Вред» и ещё 4 заклинания
 * 1 ранга, +2 за уровень. Остальные подготавливающие (жрец, друид, анимист) готовят из всего списка своего обычая.
 */
interface BookClass {
  label: string;
  cantrips: number;
  first: number;
  perLevel: number;
}

const BOOKS: Record<string, BookClass> = {
  wizard: { label: 'Книга заклинаний', cantrips: 10, first: 5, perLevel: 2 },
  magus: { label: 'Книга заклинаний', cantrips: 8, first: 5, perLevel: 2 },
  witch: { label: 'Заклинания фамильяра', cantrips: 10, first: 5, perLevel: 2 },
  necromancer: { label: 'Песнь некроманта', cantrips: 8, first: 5, perLevel: 2 },
};

export function bookClass(classSlug: string | null | undefined): BookClass | null {
  return (classSlug && BOOKS[classSlug]) || null;
}

/** Ячейки класса на уровне: 11 чисел (чары, 1–10 ранг); null — класс не заклинатель. */
export function classSlots(classSlug: string | null | undefined, level: number): number[] | null {
  const info = classSlug ? CASTERS[classSlug] : undefined;
  if (!info) return null;
  const row = info.table.split(',')[Math.max(1, Math.min(20, Math.trunc(level))) - 1] ?? '';
  return [...row].map((digit) => Number(digit) || 0);
}

export function casterClass(classSlug: string | null | undefined): CasterClass | null {
  return (classSlug && CASTERS[classSlug]) || null;
}

/** «Божественный источник» жреца (Player Core): 4 ячейки высшего ранга, 5 с 5 уровня, 6 с 15-го. */
export function fontSlots(level: number): number {
  return level >= 15 ? 6 : level >= 5 ? 5 : 4;
}

const highestRank = (slots: number[]): number => {
  for (let rank = slots.length - 1; rank >= 1; rank--) if ((slots[rank] ?? 0) > 0) return rank;
  return 0;
};

const isPreparedEntry = (entry: Any): boolean => entry?.system?.prepared?.value === 'prepared';
const categoryOf = (entry: Any): string => String(entry?.system?.prepared?.value ?? entry?.category ?? '');
const lodgeFlags = (item: Any): Json => (item?.flags?.lodge ?? {}) as Json;

export const FONT_SPELL_SLUGS = new Set(['heal', 'harm']);

/** Является ли запись колдовства «Божественным источником» жреца. */
export function isFontEntry(entry: Any): boolean {
  if (!entry) return false;
  if (lodgeFlags(entry)['role'] === 'font') return true;
  return /^Божественный источник|^Divine Font/i.test(String(entry.name ?? ''));
}

/** Есть ли у персонажа черта «Разносторонняя сила» (Versatile Font), позволяющая готовить и Исцеление, и Нанесение ран. */
export function hasVersatileFont(actor: Any): boolean {
  if (!actor) return false;
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  if (feats.some((feat) => String(feat.slug ?? feat.system?.slug ?? '') === 'versatile-font')) return true;
  const all = actor.rollOptions?.all;
  if (all && typeof all === 'object') {
    return Boolean(all['divine-font:heal'] && all['divine-font:harm']);
  }
  return false;
}

/** Божественная сила жреца (heal / harm) — выбор в особенности «Божественный источник». */
function divineFont(actor: Any): 'heal' | 'harm' | null {
  for (const feat of actor.itemTypes?.feat ?? []) {
    for (const rule of feat.rules ?? []) {
      if (rule?.key === 'ChoiceSet' && rule.flag === 'divineFont' && (rule.selection === 'heal' || rule.selection === 'harm')) return rule.selection;
    }
  }
  return null;
}

/** Обычай магии, который дали особенности (родословная чародея, покровитель ведьмы, эйдолон): по их правилам. */
function guessTradition(actor: Any): Tradition | null {
  const counts = new Map<Tradition, number>();
  for (const feat of actor.itemTypes?.feat ?? []) {
    if (feat.category !== 'classfeature') continue;
    const text = JSON.stringify(feat._source?.system?.rules ?? []);
    for (const match of text.matchAll(/spellcasting:tradition:(arcane|divine|occult|primal)/g)) counts.set(match[1] as Tradition, (counts.get(match[1] as Tradition) ?? 0) + 1);
    for (const match of text.matchAll(/"tradition"\s*:\s*"(arcane|divine|occult|primal)"/g)) counts.set(match[1] as Tradition, (counts.get(match[1] as Tradition) ?? 0) + 2);
  }
  let best: Tradition | null = null;
  for (const [tradition, count] of counts) if (!best || count > (counts.get(best) ?? 0)) best = tradition;
  return best;
}

function compactPrepared(raw: Any, max: number): { id: string | null; expended: boolean }[] {
  const list = Array.isArray(raw) ? raw : [];
  const filled: { id: string | null; expended: boolean }[] = [];
  for (const item of list) {
    if (item?.id) filled.push({ id: String(item.id), expended: Boolean(item.expended) });
  }
  const result = filled.slice(0, max);
  while (result.length < max) result.push({ id: null, expended: false });
  return result;
}

function slotsSource(values: number[], kind: string, previous: Any = null): Json {
  const slots: Json = {};
  for (let rank = 0; rank <= 10; rank++) {
    const max = Math.max(0, Math.trunc(values[rank] ?? 0));
    const before = previous?.[`slot${rank}`] ?? null;
    const prepared: Any[] = kind === 'prepared' ? compactPrepared(before?.prepared, max) : (Array.isArray(before?.prepared) ? before.prepared.slice(0, max) : []);
    const oldMax = Number(before?.max ?? 0) || 0;
    const oldValue = Number(before?.value ?? 0) || 0;
    // Ячейки спонтанного заклинателя: прибавились — прибавились и оставшиеся; стало меньше — не больше нового предела.
    const value = kind === 'prepared' ? max : before ? Math.max(0, Math.min(max, oldValue + Math.max(0, max - oldMax))) : max;
    slots[`slot${rank}`] = { max, value, prepared };
  }
  return slots;
}

const ENTRY_IMG = 'systems/pf2e/icons/default-icons/spellcastingEntry.svg';

/** Запись колдовства класса и ячейки по уровню. */
export async function syncClassSpellcasting(actor: Any): Promise<void> {
  if (actor.type !== 'character') return;
  const cls = actor.class;
  const slug = cls ? String(cls.slug ?? cls.system?.slug ?? '') : '';
  const info = casterClass(slug);
  const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
  const level = Math.max(1, Number(actor.level) || 1);

  // Записи прежнего класса (НЕ трогаем архетипные и ручные записи).
  const stale = entries.filter((entry) => typeof lodgeFlags(entry)['classCasting'] === 'string' && lodgeFlags(entry)['classCasting'] !== slug);
  if (stale.length) {
    const ids = new Set(stale.map((entry) => entry.id));
    const spells = (actor.itemTypes?.spell ?? []).filter((spell: Any) => ids.has(spell.system?.location?.value)).map((spell: Any) => spell.id);
    await actor.deleteEmbeddedDocuments('Item', [...ids, ...spells]);
  }
  if (!info) {
    await syncArchetypeSpellcasting(actor);
    await placeOrphanFocusSpells(actor, null);
    return;
  }
  const classTable = classSlots(slug, level)!;
  // Школа волшебника с учебной программой: ещё одна ячейка каждого ранга (и чар) — только для программы.
  const school = slug === 'wizard' ? wizardSchool(actor) : null;
  const schoolSlots = Boolean(school && !school.unified && school.curriculum.size > 0);
  const featSlugs = new Set(((actor.itemTypes?.feat ?? []) as Any[]).map((f) => String(f.slug ?? f.system?.slug ?? '').toLowerCase()));
  const hasFlexible = info.kind === 'prepared' && (featSlugs.has('flexible-spell-preparation') || featSlugs.has('flexible-spellcaster-dedication'));
  const hasWellspring = info.kind === 'spontaneous' && (featSlugs.has('wellspring-magic') || featSlugs.has('wellspring-mage-dedication'));
  let table = schoolSlots ? classTable.map((count) => (count > 0 ? count + 1 : 0)) : [...classTable];
  if (hasFlexible) {
    table = table.map((count, rank) => {
      if (rank === 0) return level >= 4 ? Math.max(count, 5) : Math.max(count, 4);
      return count > 0 ? Math.max(1, count - 1) : 0;
    });
  } else if (hasWellspring) {
    table = table.map((count, rank) => (rank === 0 ? count : count > 0 ? Math.max(1, count - 1) : 0));
  }
  const current = (actor.itemTypes?.spellcastingEntry ?? []) as Any[];
  let main = current.find((entry) => lodgeFlags(entry)['classCasting'] === slug && lodgeFlags(entry)['role'] !== 'font');
  const tradition: Tradition | null = info.tradition ?? guessTradition(actor);
  const classArchModKey = `${hasFlexible ? 'flex' : ''}${hasWellspring ? 'well' : ''}`;

  if (!main) {
    // Персонаж из файла: запись уже есть — берём её (исключая записи архетипов и ручные!), ячейки не трогаем.
    const candidates = current.filter(
      (entry) =>
        categoryOf(entry) === info.kind &&
        !lodgeFlags(entry)['classCasting'] &&
        !lodgeFlags(entry)['archetypeCasting'] &&
        !lodgeFlags(entry)['archetypeFocus'] &&
        !lodgeFlags(entry)['manualCasting'],
    );
    const score = (entry: Any): number => (Number(entry.system?.slots?.slot0?.max ?? 0) || 0) * 10 + (entry.spells?.size ?? 0);
    const adopt = candidates.sort((a, b) => score(b) - score(a))[0];
    if (adopt) {
      // Ячейки из файла уже с ячейкой школы (Pathbuilder её считает) — так и отмечаем.
      const fileSchool = schoolSlots && (Number(adopt.system?.slots?.slot1?.max ?? 0) || 0) > (classTable[1] ?? 0);
      const adoptUpdate: Record<string, unknown> = {
        'flags.lodge.classCasting': slug,
        'flags.lodge.slotsLevel': level,
        'flags.lodge.schoolSlots': fileSchool ? true : schoolSlots ? false : null,
        'flags.lodge.classArchMod': classArchModKey,
      };
      if (hasFlexible) adoptUpdate['system.prepared.flexible'] = true;
      if (!String(adopt.system?.ability?.value ?? '').trim()) adoptUpdate['system.ability.value'] = defaultCastingAbility(actor, info.kind, slug);
      await adopt.update(adoptUpdate);
      main = adopt;
    } else {
      const [created] = await actor.createEmbeddedDocuments('Item', [
        {
          type: 'spellcastingEntry',
          name: `Колдовство: ${cls.name}`,
          img: ENTRY_IMG,
          system: {
            tradition: { value: tradition ?? '' },
            prepared: { value: info.kind, flexible: hasFlexible },
            ability: { value: defaultCastingAbility(actor, info.kind, slug) },
            proficiency: { slug: '', value: 1 },
            showSlotlessLevels: { value: false },
            slots: slotsSource(table, info.kind),
          },
          flags: { lodge: { classCasting: slug, slotsLevel: level, schoolSlots, classArchMod: classArchModKey } },
        },
      ]);
      main = created;
    }
  } else if (
    Number(lodgeFlags(main)['slotsLevel'] ?? 0) !== level ||
    Boolean(lodgeFlags(main)['schoolSlots']) !== schoolSlots ||
    String(lodgeFlags(main)['classArchMod'] ?? '') !== classArchModKey
  ) {
    const mainUpdate: Record<string, unknown> = {
      'system.slots': G._replace(slotsSource(table, info.kind, main.system?.slots ?? main._source?.system?.slots)),
      'system.prepared.flexible': hasFlexible,
      'flags.lodge.slotsLevel': level,
      'flags.lodge.schoolSlots': schoolSlots,
      'flags.lodge.classArchMod': classArchModKey,
    };
    if (!String(main.system?.ability?.value ?? '').trim()) mainUpdate['system.ability.value'] = defaultCastingAbility(actor, info.kind, slug);
    await main.update(mainUpdate);
  }
  if (main && !main.system?.tradition?.value && tradition) await main.update({ 'system.tradition.value': tradition });
  if (main && !String(main.system?.ability?.value ?? '').trim()) {
    await main.update({ 'system.ability.value': defaultCastingAbility(actor, info.kind, slug) });
  }
  // Автокоррекция пустых атрибутов у остальных записей (например, фокус/врождённые).
  for (const entry of (actor.itemTypes?.spellcastingEntry ?? []) as Any[]) {
    if (String(entry.system?.ability?.value ?? '').trim()) continue;
    await entry.update({ 'system.ability.value': defaultCastingAbility(actor, categoryOf(entry), slug) });
  }

  if (slug === 'cleric') await syncDivineFont(actor, table, level);
  if (slug === 'bard') await syncBardFeatures(actor, main ?? null);
  if (slug === 'magus') await syncMagusFeatures(actor, main ?? null);
  await syncArchetypeSpellcasting(actor);
  await placeOrphanFocusSpells(actor, (main?.system?.tradition?.value as Tradition) || tradition);
}

// --- Магия архетипов (Блок А1): 12 мультиклассов, магические посвящения, фокус и врождённые заклинания ---

export interface ArchetypeCasterSpec {
  dedication: string;
  label: string;
  kind: 'prepared' | 'spontaneous';
  tradition: Tradition | null;
  ability: 'int' | 'wis' | 'cha';
  cantrips: number;
  basicFeat?: string;
  expertFeat?: string;
  masterFeat?: string;
  breadthFeat?: string;
  /** Книжный архетип: стартовые чары в мини-книге и +2 заклинания за каждый новый открытый ранг ячеек. */
  book?: { label: string; cantrips: number };
  /** Ограниченное колдовство (Магус/Призыватель — меньше слотов и чуть иной старт). */
  bounded?: boolean;
  /** Не создавать запись колдовства, пока нет хотя бы basicFeat (например, Призыватель на 2–3 ур. только с эйдолоном). */
  requireBasicForEntry?: boolean;
}

export const ARCHETYPE_CASTERS: Record<string, ArchetypeCasterSpec> = {
  'animist-dedication': {
    dedication: 'animist-dedication',
    label: 'Анимист',
    kind: 'prepared',
    tradition: 'divine',
    ability: 'wis',
    cantrips: 2,
    basicFeat: 'basic-animist-spellcasting',
    expertFeat: 'expert-animist-spellcasting',
    masterFeat: 'master-animist-spellcasting',
    breadthFeat: 'apparition-magic',
  },
  'bard-dedication': {
    dedication: 'bard-dedication',
    label: 'Бард',
    kind: 'spontaneous',
    tradition: 'occult',
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-bard-spellcasting',
    expertFeat: 'expert-bard-spellcasting',
    masterFeat: 'master-bard-spellcasting',
    breadthFeat: 'occult-breadth',
  },
  'cleric-dedication': {
    dedication: 'cleric-dedication',
    label: 'Жрец',
    kind: 'prepared',
    tradition: 'divine',
    ability: 'wis',
    cantrips: 2,
    basicFeat: 'basic-cleric-spellcasting',
    expertFeat: 'expert-cleric-spellcasting',
    masterFeat: 'master-cleric-spellcasting',
    breadthFeat: 'divine-breadth',
  },
  'druid-dedication': {
    dedication: 'druid-dedication',
    label: 'Друид',
    kind: 'prepared',
    tradition: 'primal',
    ability: 'wis',
    cantrips: 2,
    basicFeat: 'basic-druid-spellcasting',
    expertFeat: 'expert-druid-spellcasting',
    masterFeat: 'master-druid-spellcasting',
    breadthFeat: 'primal-breadth',
  },
  'magus-dedication': {
    dedication: 'magus-dedication',
    label: 'Магус',
    kind: 'prepared',
    tradition: 'arcane',
    ability: 'int',
    cantrips: 2,
    basicFeat: 'basic-magus-spellcasting',
    expertFeat: 'expert-magus-spellcasting',
    masterFeat: 'master-magus-spellcasting',
    book: { label: 'Книга заклинаний (архетип)', cantrips: 4 },
    bounded: true,
  },
  'necromancer-dedication': {
    dedication: 'necromancer-dedication',
    label: 'Некромант',
    kind: 'prepared',
    tradition: 'occult',
    ability: 'int',
    cantrips: 2,
    basicFeat: 'basic-necromancer-spellcasting',
    expertFeat: 'expert-necromancer-spellcasting',
    masterFeat: 'master-necromancer-spellcasting',
    book: { label: 'Песнь некроманта (архетип)', cantrips: 4 },
    bounded: true,
  },
  'oracle-dedication': {
    dedication: 'oracle-dedication',
    label: 'Оракул',
    kind: 'spontaneous',
    tradition: 'divine',
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-oracle-spellcasting',
    expertFeat: 'expert-oracle-spellcasting',
    masterFeat: 'master-oracle-spellcasting',
    breadthFeat: 'mysterious-breadth',
  },
  'psychic-dedication': {
    dedication: 'psychic-dedication',
    label: 'Псионик',
    kind: 'spontaneous',
    tradition: 'occult',
    ability: 'cha',
    cantrips: 1,
    basicFeat: 'basic-psychic-spellcasting',
    expertFeat: 'expert-psychic-spellcasting',
    masterFeat: 'master-psychic-spellcasting',
  },
  'sorcerer-dedication': {
    dedication: 'sorcerer-dedication',
    label: 'Чародей',
    kind: 'spontaneous',
    tradition: null,
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-sorcerer-spellcasting',
    expertFeat: 'expert-sorcerer-spellcasting',
    masterFeat: 'master-sorcerer-spellcasting',
    breadthFeat: 'bloodline-breadth',
  },
  'summoner-dedication': {
    dedication: 'summoner-dedication',
    label: 'Призыватель',
    kind: 'spontaneous',
    tradition: null,
    ability: 'cha',
    cantrips: 0,
    basicFeat: 'basic-summoner-spellcasting',
    expertFeat: 'expert-summoner-spellcasting',
    masterFeat: 'master-summoner-spellcasting',
    bounded: true,
    requireBasicForEntry: true,
  },
  'witch-dedication': {
    dedication: 'witch-dedication',
    label: 'Ведьма',
    kind: 'prepared',
    tradition: null,
    ability: 'int',
    cantrips: 1,
    basicFeat: 'basic-witch-spellcasting',
    expertFeat: 'expert-witch-spellcasting',
    masterFeat: 'master-witch-spellcasting',
    breadthFeat: 'patrons-breadth',
    book: { label: 'Заклинания фамильяра (архетип)', cantrips: 2 },
  },
  'wizard-dedication': {
    dedication: 'wizard-dedication',
    label: 'Волшебник',
    kind: 'prepared',
    tradition: 'arcane',
    ability: 'int',
    cantrips: 2,
    basicFeat: 'basic-wizard-spellcasting',
    expertFeat: 'expert-wizard-spellcasting',
    masterFeat: 'master-wizard-spellcasting',
    breadthFeat: 'arcane-breadth',
    book: { label: 'Книга заклинаний (архетип)', cantrips: 4 },
  },
  // Прочие популярные заклинательные архетипы
  'bloodrager-dedication': {
    dedication: 'bloodrager-dedication',
    label: 'Кровопийца',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-spellcasting',
    expertFeat: 'expert-spellcasting',
    masterFeat: 'master-spellcasting',
  },
  'captivator-dedication': {
    dedication: 'captivator-dedication',
    label: 'Пленитель',
    kind: 'spontaneous',
    tradition: 'occult',
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-captivator-spellcasting',
    expertFeat: 'expert-captivator-spellcasting',
  },
  'cathartic-mage-dedication': {
    dedication: 'cathartic-mage-dedication',
    label: 'Катарсический маг',
    kind: 'spontaneous',
    tradition: null,
    ability: 'cha',
    cantrips: 1,
    basicFeat: 'basic-cathartic-spellcasting',
    expertFeat: 'expert-cathartic-spellcasting',
  },
  'eldritch-archer-dedication': {
    dedication: 'eldritch-archer-dedication',
    label: 'Чародейский лучник',
    kind: 'spontaneous',
    tradition: null,
    ability: 'cha',
    cantrips: 1,
    basicFeat: 'basic-eldritch-archer-spellcasting',
    expertFeat: 'expert-eldritch-archer-spellcasting',
  },
  'beast-gunner-dedication': {
    dedication: 'beast-gunner-dedication',
    label: 'Стрелок-зверобой',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 1,
    basicFeat: 'basic-beast-gunner-spellcasting',
    expertFeat: 'expert-beast-gunner-spellcasting',
  },
  'hedge-mage-dedication': {
    dedication: 'hedge-mage-dedication',
    label: 'Деревенский маг',
    kind: 'prepared',
    tradition: 'arcane',
    ability: 'int',
    cantrips: 1,
    basicFeat: 'basic-hedge-mage-spellcasting',
    expertFeat: 'expert-hedge-mage-spellcasting',
  },
  'infernal-pactbreaker-dedication': {
    dedication: 'infernal-pactbreaker-dedication',
    label: 'Разрушитель пактов',
    kind: 'spontaneous',
    tradition: 'divine',
    ability: 'cha',
    cantrips: 1,
    basicFeat: 'basic-pactbreaker-spellcasting',
    expertFeat: 'expert-pactbreaker-spellcasting',
    masterFeat: 'master-pactbreaker-spellcasting',
  },
  'prophet-of-kalistrade-dedication': {
    dedication: 'prophet-of-kalistrade-dedication',
    label: 'Пророк Калистрейда',
    kind: 'spontaneous',
    tradition: 'occult',
    ability: 'cha',
    cantrips: 2,
    basicFeat: 'basic-prophet-spellcasting',
    expertFeat: 'expert-prophet-spellcasting',
    masterFeat: 'master-prophet-spellcasting',
    breadthFeat: 'prolific-prophet-spellcasting',
  },
  'rivethun-involutionist-dedication': {
    dedication: 'rivethun-involutionist-dedication',
    label: 'Риветун-инволюционист',
    kind: 'prepared',
    tradition: 'divine',
    ability: 'wis',
    cantrips: 1,
    basicFeat: 'basic-rivethun-spellcasting',
    expertFeat: 'expert-rivethun-spellcasting',
    masterFeat: 'master-rivethun-spellcasting',
  },
  'spellshot-dedication': {
    dedication: 'spellshot-dedication',
    label: 'Магический стрелок',
    kind: 'prepared',
    tradition: 'arcane',
    ability: 'int',
    cantrips: 2,
    basicFeat: 'basic-wizard-spellcasting',
    expertFeat: 'expert-wizard-spellcasting',
    masterFeat: 'master-wizard-spellcasting',
    book: { label: 'Книга заклинаний (маг. стрелок)', cantrips: 4 },
  },
  'runescarred-dedication': {
    dedication: 'runescarred-dedication',
    label: 'Носитель рунных шрамов',
    kind: 'innate' as 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 1,
  },
  'halcyon-speaker-dedication': {
    dedication: 'halcyon-speaker-dedication',
    label: 'Говорящий на Халкионе',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 2,
  },
  'magaambyan-attendant-dedication': {
    dedication: 'magaambyan-attendant-dedication',
    label: 'Магаамбийский послушник',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 1,
  },
  'nantambu-chime-ringer-dedication': {
    dedication: 'nantambu-chime-ringer-dedication',
    label: 'Звонарь Нантамбу',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'cha',
    cantrips: 1,
  },
  'oatia-skysage-dedication': {
    dedication: 'oatia-skysage-dedication',
    label: 'Небесный мудрец Оатии',
    kind: 'spontaneous',
    tradition: 'occult',
    ability: 'cha',
    cantrips: 2,
  },
  'eldritch-researcher-dedication': {
    dedication: 'eldritch-researcher-dedication',
    label: 'Исследователь тайн',
    kind: 'spontaneous',
    tradition: 'arcane',
    ability: 'int',
    cantrips: 1,
  },
};

/** Таблица ячеек заклинательного архетипа (PF2e Remaster). */
export function archetypeSlots(spec: ArchetypeCasterSpec, level: number, featSlugs: ReadonlySet<string>): number[] {
  const slots = new Array<number>(11).fill(0);
  slots[0] = spec.cantrips;
  if (spec.dedication === 'halcyon-speaker-dedication') {
    slots[1] = 2;
    return slots;
  }
  const hasBasic = Boolean(spec.basicFeat && featSlugs.has(spec.basicFeat));
  const hasExpert = Boolean(spec.expertFeat && featSlugs.has(spec.expertFeat));
  const hasMaster = Boolean(spec.masterFeat && featSlugs.has(spec.masterFeat));
  const hasBreadth = Boolean(spec.breadthFeat && featSlugs.has(spec.breadthFeat));

  if (spec.dedication === 'captivator-dedication') {
    if (hasBasic) {
      if (level >= 4) slots[1] = 1;
      if (level >= 6) slots[2] = 1;
      if (level >= 8) slots[3] = 1;
    }
    if (hasExpert) {
      if (level >= 10) slots[4] = 1;
      if (level >= 12) slots[5] = 1;
      if (level >= 14) slots[6] = 1;
    }
    return slots;
  }
  if (spec.dedication === 'eldritch-archer-dedication' || spec.dedication === 'beast-gunner-dedication') {
    if (hasBasic) {
      if (level >= 8) { slots[1] = 1; slots[2] = 1; }
      if (level >= 10) slots[3] = 1;
    }
    if (hasExpert) {
      if (level >= 12) slots[4] = 1;
      if (level >= 14) slots[5] = 1;
      if (level >= 16) slots[6] = 1;
    }
    return slots;
  }

  if (hasBasic) {
    if (spec.dedication === 'magus-dedication') {
      if (level >= 6) slots[1] = 1;
      if (level >= 8) slots[2] = 1;
      if (level >= 10) slots[3] = 1;
    } else if (spec.dedication === 'summoner-dedication') {
      if (level >= 4) slots[1] = 1;
      if (level >= 6) slots[2] = 1;
      if (level >= 8) slots[3] = 1;
    } else {
      if (level >= 4) slots[1] = 1;
      if (level >= 6) slots[2] = 1;
      if (level >= 8) slots[3] = 1;
    }
  }
  if (hasExpert) {
    if (level >= 12) slots[4] = 1;
    if (level >= 14) slots[5] = 1;
    if (level >= 16) slots[6] = 1;
  }
  if (hasMaster) {
    if (level >= 18) slots[7] = 1;
    if (level >= 20) slots[8] = 1;
  }
  if (hasBreadth && !spec.bounded) {
    const top = highestRank(slots);
    for (let r = 1; r <= top - 2; r++) {
      if (slots[r]! > 0) slots[r] = slots[r]! + 1;
    }
  }
  return slots;
}

/** Определяет традицию посвящения по выданным им подклассовым особенностям (bloodline, patron, eidolon). */
function dedicationTradition(actor: Any, dedItem: Any, fallback: Tradition | null): Tradition | null {
  if (fallback) return fallback;
  const dedId = dedItem?.id;
  const children = ((actor.itemTypes?.feat ?? []) as Any[]).filter((f) => f.flags?.pf2e?.grantedBy?.id === dedId);
  const targets = [dedItem, ...children];
  const counts = new Map<Tradition, number>();
  for (const item of targets) {
    if (!item) continue;
    const text = JSON.stringify(item._source?.system?.rules ?? []);
    for (const m of text.matchAll(/spellcasting:tradition:(arcane|divine|occult|primal)/g)) {
      counts.set(m[1] as Tradition, (counts.get(m[1] as Tradition) ?? 0) + 1);
    }
    for (const m of text.matchAll(/"tradition"\s*:\s*"(arcane|divine|occult|primal)"/g)) {
      counts.set(m[1] as Tradition, (counts.get(m[1] as Tradition) ?? 0) + 2);
    }
    for (const m of text.matchAll(/bloodline:tradition:(arcane|divine|occult|primal)/g)) {
      counts.set(m[1] as Tradition, (counts.get(m[1] as Tradition) ?? 0) + 3);
    }
  }
  let best: Tradition | null = null;
  for (const [t, c] of counts) if (!best || c > (counts.get(best) ?? 0)) best = t;
  return best ?? guessTradition(actor);
}

/** Определяет ключевой атрибут для психика-посвящения (INT или CHA — по большему значению). */
function resolveArchetypeAbility(actor: Any, spec: ArchetypeCasterSpec): string {
  if (spec.dedication === 'psychic-dedication') {
    const intMod = Number(actor.abilities?.int?.mod ?? 0) || 0;
    const chaMod = Number(actor.abilities?.cha?.mod ?? 0) || 0;
    return intMod > chaMod ? 'int' : 'cha';
  }
  return spec.ability;
}

/** Наследия крови Чародея → [initial, advanced, greater]. */
const BLOODLINE_FOCUS_SPELLS: Record<string, [string, string, string]> = {
  'bloodline-aberrant': ['Compendium.pf2e.spells-srd.Item.i8PBZsnoCrK7IWph', 'Compendium.pf2e.spells-srd.Item.qhJfRnkCRrMI4G1O', 'Compendium.pf2e.spells-srd.Item.ddKBoCjmSyPSHcws'],
  'bloodline-aesir': ['Compendium.pf2e.spells-srd.Item.dQ7LrD2HxJoCzi2M', 'Compendium.pf2e.spells-srd.Item.9ZwpT9RDwCxhYQXd', 'Compendium.pf2e.spells-srd.Item.USKnG2ZSzVs4xn85'],
  'bloodline-angelic': ['Compendium.pf2e.spells-srd.Item.w3uGXDVEdbLFZVO0', 'Compendium.pf2e.spells-srd.Item.kRsmUlSWhi6PJvZ7', 'Compendium.pf2e.spells-srd.Item.9WlTR9JlEcjRmGiD'],
  'bloodline-demonic': ['Compendium.pf2e.spells-srd.Item.SdXFiQ4Py8761sNO', 'Compendium.pf2e.spells-srd.Item.iQD8OhhkwhvD8Blw', 'Compendium.pf2e.spells-srd.Item.crF4g9jRN1y84MSD'],
  'bloodline-diabolic': ['Compendium.pf2e.spells-srd.Item.Vctwx1ewa8HUOA94', 'Compendium.pf2e.spells-srd.Item.ilGsyGLGjjIPHbyP', 'Compendium.pf2e.spells-srd.Item.9LHr9SuDLTicdbXs'],
  'bloodline-draconic': ['Compendium.pf2e.spells-srd.Item.K8vvrOgW4bGakXxm', 'Compendium.pf2e.spells-srd.Item.JcobNl4iE9HmMYtE', 'Compendium.pf2e.spells-srd.Item.HWJODX2zPg5cg34F'],
  'bloodline-elemental': ['Compendium.pf2e.spells-srd.Item.0JUOgbbFCapp3HlW', 'Compendium.pf2e.spells-srd.Item.B8aCUMCHCIMUCEVK', 'Compendium.pf2e.spells-srd.Item.Qlp8G3knwLGhAxQ0'],
  'bloodline-fey': ['Compendium.pf2e.spells-srd.Item.IkS3lDGUpIOMug7v', 'Compendium.pf2e.spells-srd.Item.mBojKJatf9PTYC38', 'Compendium.pf2e.spells-srd.Item.DdXKfIjDtORUtUvY'],
  'bloodline-genie': ['Compendium.pf2e.spells-srd.Item.OyiKIbWllLZC6sGz', 'Compendium.pf2e.spells-srd.Item.PVXqMko4yGgw90uo', 'Compendium.pf2e.spells-srd.Item.B3tbO85GBpzQ3u8l'],
  'bloodline-hag': ['Compendium.pf2e.spells-srd.Item.kvm68hVtmADiIvN4', 'Compendium.pf2e.spells-srd.Item.aZg3amDcrXz3cLCz', 'Compendium.pf2e.spells-srd.Item.x2LALaHXO7644GQA'],
  'bloodline-harrow': ['Compendium.pf2e.spells-srd.Item.PaHxcqXihXkkXPsB', 'Compendium.pf2e.spells-srd.Item.82gDiXTKsCmdIF6Q', 'Compendium.pf2e.spells-srd.Item.BAu5AgqoO556clyK'],
  'bloodline-imperial': ['Compendium.pf2e.spells-srd.Item.dtOUkMC57izf93z5', 'Compendium.pf2e.spells-srd.Item.LyqqvufOUIh8U25d', 'Compendium.pf2e.spells-srd.Item.h47yv6j6x1pUtzlr'],
  'bloodline-nymph': ['Compendium.pf2e.spells-srd.Item.pHrVvoTKygXeczVG', 'Compendium.pf2e.spells-srd.Item.Q56HLIHVKY6bC5W3', 'Compendium.pf2e.spells-srd.Item.XlQBVvlDWGrGlApl'],
  'bloodline-phoenix': ['Compendium.pf2e.spells-srd.Item.lZx8jZfKrMEtyGY0', 'Compendium.pf2e.spells-srd.Item.Q1OWufw6dUiY8yEI', 'Compendium.pf2e.spells-srd.Item.tf4PMMMzR5xxJDun'],
  'bloodline-psychopomp': ['Compendium.pf2e.spells-srd.Item.3mINzPzup2m9qzFU', 'Compendium.pf2e.spells-srd.Item.pQ3NIzZXeIIcU81C', 'Compendium.pf2e.spells-srd.Item.SzKkzq3Rr6vKIxbp'],
  'bloodline-shadow': ['Compendium.pf2e.spells-srd.Item.6UafOE1ZUbHamsZJ', 'Compendium.pf2e.spells-srd.Item.0chL1b4OFIZxpN3v', 'Compendium.pf2e.spells-srd.Item.HMTloW1hvRFJ5Z2D'],
  'bloodline-undead': ['Compendium.pf2e.spells-srd.Item.FedTjedva2rYk33r', 'Compendium.pf2e.spells-srd.Item.cqdmSmQnM0q6wbWG', 'Compendium.pf2e.spells-srd.Item.2YIr0S2Gt14PMMQp'],
  'bloodline-wyrmblessed': ['Compendium.pf2e.spells-srd.Item.K8vvrOgW4bGakXxm', 'Compendium.pf2e.spells-srd.Item.JcobNl4iE9HmMYtE', 'Compendium.pf2e.spells-srd.Item.HWJODX2zPg5cg34F'],
};

const DRUID_ORDER_FOCUS: Record<string, string> = {
  'animal-order': 'Compendium.pf2e.spells-srd.Item.Zmh4ynfnCtwKeAYl',
  'cultivation-order': 'Compendium.pf2e.spells-srd.Item.vQuwLqtFFYt0K15N',
  'flame-order': 'Compendium.pf2e.spells-srd.Item.jks2h5pMsm8pCi8e',
  'leaf-order': 'Compendium.pf2e.spells-srd.Item.vQuwLqtFFYt0K15N',
  'spore-order': 'Compendium.pf2e.spells-srd.Item.xCfOskoogDf9LBlD',
  'stone-order': 'Compendium.pf2e.spells-srd.Item.AiWtiVmyasyL42J8',
  'storm-order': 'Compendium.pf2e.spells-srd.Item.ho1jSoYKrHUNnM90',
  'untamed-order': 'Compendium.pf2e.spells-srd.Item.0xR9vrt6uDFl0Umo',
  'wave-order': 'Compendium.pf2e.spells-srd.Item.zTN6zuruDUKOea6h',
};

const ORACLE_MYSTERY_FOCUS: Record<string, [string, string, string]> = {
  ancestors: ['Compendium.pf2e.spells-srd.Item.d2pi7laQkzlr3wrS', 'Compendium.pf2e.spells-srd.Item.J5KrjQKCg2PrF1vz', 'Compendium.pf2e.spells-srd.Item.xEjGEBvTfDJECSki'],
  ashes: ['Compendium.pf2e.spells-srd.Item.NtzNCW32UlPdY2xS', 'Compendium.pf2e.spells-srd.Item.OTd17oXwJH9qb1cS', 'Compendium.pf2e.spells-srd.Item.2B0C22OuX9YrIJ5y'],
  battle: ['Compendium.pf2e.spells-srd.Item.RpGB961b8FjXbGHi', 'Compendium.pf2e.spells-srd.Item.2jWVNdVlbJq84dfT', 'Compendium.pf2e.spells-srd.Item.Eed8QBWBtpufl1iP'],
  blight: ['Compendium.pf2e.spells-srd.Item.DnVTBGCsai6zqMwL', 'Compendium.pf2e.spells-srd.Item.CBPcGH1FFDG9vf4Z', 'Compendium.pf2e.spells-srd.Item.rqoWAxQv4RWbwyAr'],
  bones: ['Compendium.pf2e.spells-srd.Item.D6T17BdazhNy3KPm', 'Compendium.pf2e.spells-srd.Item.pSNLufPPsReKQtJR', 'Compendium.pf2e.spells-srd.Item.GzN9bG6cKZ96YC6l'],
  cosmos: ['Compendium.pf2e.spells-srd.Item.mlNYROcFrUF8nFgk', 'Compendium.pf2e.spells-srd.Item.L37RTc7K79OUpZ7X', 'Compendium.pf2e.spells-srd.Item.In2A7GCyxxaqZdPI'],
  flames: ['Compendium.pf2e.spells-srd.Item.AspA30tzKCHFWRf0', 'Compendium.pf2e.spells-srd.Item.Wi2HcreCfujKiCvW', 'Compendium.pf2e.spells-srd.Item.bynT1UKaDqr8dLNM'],
  life: ['Compendium.pf2e.spells-srd.Item.2gQYrCPwBmwau26O', 'Compendium.pf2e.spells-srd.Item.ziHDISWkFSwz3pmn', 'Compendium.pf2e.spells-srd.Item.9kOI14Jep97TzGO7'],
  lore: ['Compendium.pf2e.spells-srd.Item.k2QrUk7jWMAWozMh', 'Compendium.pf2e.spells-srd.Item.LbPLNWlLCxKCo5gF', 'Compendium.pf2e.spells-srd.Item.XULNb8ItUsfupxqH'],
  tempest: ['Compendium.pf2e.spells-srd.Item.EzB9i7R6aBRAtJCh', 'Compendium.pf2e.spells-srd.Item.LFSwMtQVP05EzlZe', 'Compendium.pf2e.spells-srd.Item.zhqnMOVPzVvWSUbC'],
  time: ['Compendium.pf2e.spells-srd.Item.UbHK19RYbxRXWgWX', 'Compendium.pf2e.spells-srd.Item.LbqunTurwXB3u9Vp', 'Compendium.pf2e.spells-srd.Item.MT8usUfwudDVUm5H'],
};

const WIZARD_SCHOOL_FOCUS: Record<string, string> = {
  'school-of-ars-grammatica': 'Compendium.pf2e.spells-srd.Item.lY9fOk1qBDDhBT8s',
  'school-of-battle-magic': 'Compendium.pf2e.spells-srd.Item.Hu38hoAUSYeFpkVa',
  'school-of-breathtaking-influence': 'Compendium.pf2e.spells-srd.Item.YSLaCdfIQ2xXzvHd',
  'school-of-civic-wizardry': 'Compendium.pf2e.spells-srd.Item.ffz6wlSMzhaDpjg6',
  'school-of-corentyn-armada': 'Compendium.pf2e.spells-srd.Item.dweKouFW8OdZ3LXZ',
  'school-of-gates': 'Compendium.pf2e.spells-srd.Item.cCFDnmFB1EGeQUeA',
  'school-of-kalistrade': 'Compendium.pf2e.spells-srd.Item.KR8WgdazifDBjDkW',
  'school-of-keen-inquiry': 'Compendium.pf2e.spells-srd.Item.p8HnYqIi6sl8AJT2',
  'school-of-magical-technologies': 'Compendium.pf2e.spells-srd.Item.pSepsfCrrAKuwA0N',
  'school-of-mentalism': 'Compendium.pf2e.spells-srd.Item.KMFRKzNCq7hVNH7H',
  'school-of-protean-form': 'Compendium.pf2e.spells-srd.Item.XcMObj2p9nIBp53b',
  'school-of-quantic-control': 'Compendium.pf2e.spells-srd.Item.fwPNYmpOyzRehEY4',
  'school-of-rooted-wisdom': 'Compendium.pf2e.spells-srd.Item.gpzpAAAJ1Lza2JVl',
  'school-of-shadow-veils': 'Compendium.pf2e.spells-srd.Item.NIAHICPpNILGzTd0',
  'school-of-the-boundary': 'Compendium.pf2e.spells-srd.Item.tWzxuJdbXqvskdIo',
  'school-of-the-reclamation': 'Compendium.pf2e.spells-srd.Item.cQgPIohUja0DUiRL',
  'school-of-unified-magical-theory': 'Compendium.pf2e.spells-srd.Item.bSDTWUIvgXkBaEv8',
};

const MAGUS_HYBRID_FOCUS: Record<string, string> = {
  'inexorable-iron': 'Compendium.pf2e.spells-srd.Item.r82rqcm0MmGaBFkM',
  'laughing-shadow': 'Compendium.pf2e.spells-srd.Item.5p9Y4ACrtRM4gTpN',
  'sparkling-targe': 'Compendium.pf2e.spells-srd.Item.53NqGTJOf4LcjVyD',
  'starlit-span': 'Compendium.pf2e.spells-srd.Item.nVfP43Xbs6I1PO8v',
  'twisting-tree': 'Compendium.pf2e.spells-srd.Item.KAapTzGKJMbMQCL1',
  'unfurling-brocade': 'Compendium.pf2e.spells-srd.Item.JIphJbkWHndtFk72',
};

/** Однозначные фокусные заклинания, выдаваемые чертами архетипов. */
const ARCHETYPE_FOCUS_GRANTS: Record<string, { spell: string; ability?: 'int' | 'wis' | 'cha'; tradition?: Tradition; key: string }> = {
  'blessed-one-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.zNN9212H2FGfM7VS', ability: 'cha', tradition: 'divine', key: 'blessed-one-dedication' },
  'divine-healing': { spell: 'Compendium.pf2e.spells-srd.Item.zNN9212H2FGfM7VS', ability: 'cha', tradition: 'divine', key: 'divine-healing' },
  'counter-perform': { spell: 'Compendium.pf2e.spells-srd.Item.WILXkjU5Yq3yw10r', ability: 'cha', tradition: 'occult', key: 'bard-dedication' },
  'anthemic-performance': { spell: 'Compendium.pf2e.spells-srd.Item.IAjvwqgiDr3qGYxY', ability: 'cha', tradition: 'occult', key: 'bard-dedication' },
  'achaekeks-grip': { spell: 'Compendium.pf2e.spells-srd.Item.IT1aaqDBAISlHDUV', ability: 'cha', tradition: 'divine', key: 'achaekeks-grip' },
  'beastmasters-trance': { spell: 'Compendium.pf2e.spells-srd.Item.5WM3WjshXgrkVCg6', ability: 'wis', tradition: 'primal', key: 'beastmasters-trance' },
  'blessed-sacrifice': { spell: 'Compendium.pf2e.spells-srd.Item.rQYob0QMJ0I1U2sU', ability: 'cha', tradition: 'divine', key: 'blessed-sacrifice' },
  'crystal-ward-spells': { spell: 'Compendium.pf2e.spells-srd.Item.57ulIxg3Of2wCbEh', ability: 'cha', tradition: 'arcane', key: 'crystal-ward-spells' },
  'cultivator-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.GUnw9YXaW3YyaCAU', ability: 'wis', tradition: 'occult', key: 'cultivator-dedication' },
  'dance-of-the-guiding-lights': { spell: 'Compendium.pf2e.spells-srd.Item.Yrek2Yd4k3DPC2zV', ability: 'cha', tradition: 'divine', key: 'dance-of-the-guiding-lights' },
  'familiar-form': { spell: 'Compendium.pf2e.spells-srd.Item.CHZQJg7O7991Vl4m', ability: 'int', tradition: 'arcane', key: 'familiar-form' },
  'for-love-for-lightning': { spell: 'Compendium.pf2e.spells-srd.Item.mtxMpGWpwwWSbySj', ability: 'cha', tradition: 'primal', key: 'for-love-for-lightning' },
  'gaze-of-veracity': { spell: 'Compendium.pf2e.spells-srd.Item.ZjbVgIIqMstmdkqP', ability: 'cha', tradition: 'divine', key: 'gaze-of-veracity' },
  'hallowed-necromancer-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.4bFxUA59xeq6Snhw', ability: 'wis', tradition: 'divine', key: 'hallowed-necromancer-dedication' },
  'immortal-lightness': { spell: 'Compendium.pf2e.spells-srd.Item.UGJzJRJDoonfWqqI', ability: 'wis', tradition: 'divine', key: 'immortal-lightness' },
  'invoke-the-crimson-oath': { spell: 'Compendium.pf2e.spells-srd.Item.AsKLseOo8hwv5Jha', ability: 'cha', tradition: 'divine', key: 'invoke-the-crimson-oath' },
  'libertys-promise': { spell: 'Compendium.pf2e.spells-srd.Item.aF7RiG7c8GzSQLYt', ability: 'cha', tradition: 'divine', key: 'libertys-promise' },
  'magic-warrior-aspect': { spell: 'Compendium.pf2e.spells-srd.Item.b6UnLNikoq2Std1f', ability: 'cha', tradition: 'primal', key: 'magic-warrior-aspect' },
  'magic-warrior-transformation': { spell: 'Compendium.pf2e.spells-srd.Item.tp4K7mYDL5MRHvJc', ability: 'cha', tradition: 'primal', key: 'magic-warrior-transformation' },
  'manifold-conduit': { spell: 'Compendium.pf2e.spells-srd.Item.Vg4K3dTDswNQf4Bx', ability: 'wis', tradition: 'divine', key: 'manifold-conduit' },
  'mantis-form': { spell: 'Compendium.pf2e.spells-srd.Item.bKDsmKVosexwJ80i', ability: 'cha', tradition: 'divine', key: 'mantis-form' },
  'necrotic-bomber': { spell: 'Compendium.pf2e.spells-srd.Item.cg1l2AxBenLU6JFE', ability: 'int', tradition: 'arcane', key: 'necrotic-bomber' },
  'positive-luminance': { spell: 'Compendium.pf2e.spells-srd.Item.8XuNn0h0rHE24m3B', ability: 'cha', tradition: 'divine', key: 'positive-luminance' },
  'rivethun-emissary-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.Yph1UqZU8vMc9bJG', ability: 'wis', tradition: 'divine', key: 'rivethun-emissary-dedication' },
  'seeker-of-truths': { spell: 'Compendium.pf2e.spells-srd.Item.aF7RiG7c8GzSQLYt', ability: 'cha', tradition: 'divine', key: 'seeker-of-truths' },
  'shadow-illusion': { spell: 'Compendium.pf2e.spells-srd.Item.EOWh6VVcSjB3WPjX', ability: 'cha', tradition: 'occult', key: 'shadow-illusion' },
  'shall-not-falter-shall-not-rout': { spell: 'Compendium.pf2e.spells-srd.Item.rnFAHvKpcsU4BJD4', ability: 'cha', tradition: 'divine', key: 'shall-not-falter-shall-not-rout' },
  'shielding-formation': { spell: 'Compendium.pf2e.spells-srd.Item.6QEWTuCKRQQTyoeS', ability: 'cha', tradition: 'divine', key: 'shielding-formation' },
  'spellmasters-ward': { spell: 'Compendium.pf2e.spells-srd.Item.VrhCpCIQB8PFax77', ability: 'int', tradition: 'arcane', key: 'spellmasters-ward' },
  'spirit-of-the-beast': { spell: 'Compendium.pf2e.spells-srd.Item.wgAsL86ji5hulh7x', ability: 'wis', tradition: 'primal', key: 'spirit-of-the-beast' },
  'suns-fury': { spell: 'Compendium.pf2e.spells-srd.Item.LrFUj76CHDBV0vHW', ability: 'cha', tradition: 'divine', key: 'suns-fury' },
  'time-mage-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.3wmX7htzOXiHLdAn', ability: 'cha', tradition: 'occult', key: 'time-mage-dedication' },
  'transcribe-moment': { spell: 'Compendium.pf2e.spells-srd.Item.NxOYiKCqcuAHVRCj', ability: 'cha', tradition: 'occult', key: 'transcribe-moment' },
  'vindicators-judgment': { spell: 'Compendium.pf2e.spells-srd.Item.VMABZdZyplCKTAAP', ability: 'wis', tradition: 'divine', key: 'vindicators-judgment' },
  'waking-dream': { spell: 'Compendium.pf2e.spells-srd.Item.OmhnoYOzFhrp6rXv', ability: 'cha', tradition: 'occult', key: 'waking-dream' },
};

/** Однозначные врождённые заклинания, выдаваемые чертами архетипов. */
const ARCHETYPE_INNATE_GRANTS: Record<string, { spell: string; tradition?: Tradition }> = {
  'beast-speaker': { spell: 'Compendium.pf2e.spells-srd.Item.BBvV7qoXGdw09q1C', tradition: 'primal' },
  'borrow-memories': { spell: 'Compendium.pf2e.spells-srd.Item.9BnhadUO8FMLmeZ3', tradition: 'occult' },
  'call-draconic-ally': { spell: 'Compendium.pf2e.spells-srd.Item.kghwmH3tQjMIhdH1', tradition: 'arcane' },
  'call-the-worm': { spell: 'Compendium.pf2e.spells-srd.Item.4YnON9JHYqtLzccu', tradition: 'primal' },
  'call-ursine-ally': { spell: 'Compendium.pf2e.spells-srd.Item.4YnON9JHYqtLzccu', tradition: 'primal' },
  'cloud-walk': { spell: 'Compendium.pf2e.spells-srd.Item.b5sGjGlBf58f8jn0', tradition: 'primal' },
  'desperate-wish': { spell: 'Compendium.pf2e.spells-srd.Item.Hnc7eGi7vyZenAIm', tradition: 'divine' },
  'enter-divine-realm': { spell: 'Compendium.pf2e.spells-srd.Item.5bTt2CvYHPvaR7QQ', tradition: 'divine' },
  'fit-for-the-role': { spell: 'Compendium.pf2e.spells-srd.Item.i35dpZFI7jZcRoBo', tradition: 'occult' },
  'innocent-butterfly': { spell: 'Compendium.pf2e.spells-srd.Item.VUMtDHr8CRwwr3Mj', tradition: 'occult' },
  'lorefinder': { spell: 'Compendium.pf2e.spells-srd.Item.LQzlKbYjZSMFQawP', tradition: 'arcane' },
  'moment-of-apotheosis': { spell: 'Compendium.pf2e.spells-srd.Item.ckUOoqOM7Kg7VqxB', tradition: 'divine' },
  'patrons-glamour': { spell: 'Compendium.pf2e.spells-srd.Item.i35dpZFI7jZcRoBo', tradition: 'occult' },
  'patrons-whisper': { spell: 'Compendium.pf2e.spells-srd.Item.vLzFcIaSXs7YTIqJ', tradition: 'occult' },
  'persistent-creation': { spell: 'Compendium.pf2e.spells-srd.Item.TUj8eugNqAvB1vVR', tradition: 'arcane' },
  'phoenixs-flight': { spell: 'Compendium.pf2e.spells-srd.Item.8AMvNVOUEtxBCDvJ', tradition: 'primal' },
  'primal-proportions': { spell: 'Compendium.pf2e.spells-srd.Item.wzctak6BxOW8xvFV', tradition: 'primal' },
  'prophets-lockbox': { spell: 'Compendium.pf2e.spells-srd.Item.PERUlvKPtF7dMzN4', tradition: 'occult' },
  'shadow-power': { spell: 'Compendium.pf2e.spells-srd.Item.IqJ9URobmJ9L9UBG', tradition: 'occult' },
  'shape-of-the-cloud-dragon': { spell: 'Compendium.pf2e.spells-srd.Item.5c692cCcTDXjSEzk', tradition: 'arcane' },
  'shape-of-the-dragon': { spell: 'Compendium.pf2e.spells-srd.Item.5c692cCcTDXjSEzk', tradition: 'arcane' },
  'shared-dream': { spell: 'Compendium.pf2e.spells-srd.Item.rwCh2qTYPA44KEoK', tradition: 'occult' },
  'stone-guardian': { spell: 'Compendium.pf2e.spells-srd.Item.lpT6LotUaQPfinjj', tradition: 'primal' },
  'storytellers-mask': { spell: 'Compendium.pf2e.spells-srd.Item.qsNeG9KZpODSACMq', tradition: 'occult' },
  'terrifying-countenance': { spell: 'Compendium.pf2e.spells-srd.Item.O6VQC1Bs4aSYDa6R', tradition: 'occult' },
  'time-mage-dedication': { spell: 'Compendium.pf2e.spells-srd.Item.BvNbDwFYaidKJG9j', tradition: 'occult' },
  'venomous-touch': { spell: 'Compendium.pf2e.spells-srd.Item.ayRXv0wQH00TTNZe', tradition: 'primal' },
};

/**
 * Синхронизирует автоматические записи колдовства, фокусные и врождённые заклинания от всех архетипов.
 */
export async function syncArchetypeSpellcasting(actor: Any): Promise<void> {
  if (actor.type !== 'character') return;
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const featBySlug = new Map<string, Any>();
  for (const f of feats) {
    const s = String(f.slug ?? f.system?.slug ?? '').toLowerCase();
    if (s && !featBySlug.has(s)) featBySlug.set(s, f);
  }
  const featSlugs = new Set(featBySlug.keys());
  const level = Math.max(1, Number(actor.level) || 1);
  const classSlug = String(actor.class?.slug ?? actor.class?.system?.slug ?? '').toLowerCase();

  // 1. Основные записи колдовства архетипов
  const activeDedications = new Set<string>();
  for (const spec of Object.values(ARCHETYPE_CASTERS)) {
    const dedItem = featBySlug.get(spec.dedication);
    if (!dedItem) continue;
    // Не дублируем запись, если совпадает с основным классом-архетипом (например, flexible-spellcaster).
    if (spec.requireBasicForEntry && (!spec.basicFeat || !featSlugs.has(spec.basicFeat))) continue;
    activeDedications.add(spec.dedication);
    const slots = archetypeSlots(spec, level, featSlugs);
    const tradition = dedicationTradition(actor, dedItem, spec.tradition);
    const ability = resolveArchetypeAbility(actor, spec);
    const slotsKey = `${level}|${slots.join(',')}|${tradition ?? ''}|${ability}`;
    const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
    let entry = entries.find((e) => lodgeFlags(e)['archetypeCasting'] === spec.dedication);
    if (!entry) {
      const [created] = await actor.createEmbeddedDocuments('Item', [
        {
          type: 'spellcastingEntry',
          name: `Колдовство: ${spec.label} (архетип)`,
          img: ENTRY_IMG,
          system: {
            tradition: { value: tradition ?? '' },
            prepared: { value: spec.kind, flexible: false },
            ability: { value: ability },
            proficiency: { slug: '', value: 1 },
            showSlotlessLevels: { value: false },
            slots: slotsSource(slots, spec.kind),
          },
          flags: { lodge: { archetypeCasting: spec.dedication, archetypeSlotsKey: slotsKey } },
        },
      ]);
      entry = created;
    } else if (String(lodgeFlags(entry)['archetypeSlotsKey'] ?? '') !== slotsKey) {
      await entry.update({
        'system.tradition.value': tradition ?? String(entry.system?.tradition?.value ?? ''),
        'system.ability.value': ability,
        'system.slots': G._replace(slotsSource(slots, spec.kind, entry.system?.slots ?? entry._source?.system?.slots)),
        'flags.lodge.archetypeSlotsKey': slotsKey,
      });
    }
  }

  // Удаляем записи колдовства снятых посвящений
  const staleEntries = ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).filter((entry) => {
    const ded = lodgeFlags(entry)['archetypeCasting'];
    return typeof ded === 'string' && ded && !activeDedications.has(ded);
  });
  if (staleEntries.length) {
    const staleIds = new Set(staleEntries.map((e) => e.id));
    const staleSpells = ((actor.itemTypes?.spell ?? []) as Any[])
      .filter((sp) => staleIds.has(sp.system?.location?.value))
      .map((sp) => sp.id);
    await actor.deleteEmbeddedDocuments('Item', [...staleIds, ...staleSpells]);
  }

  // 2. Фокусные заклинания от архетипов (с правильным атрибутом!)
  const wantedFocus: { featId: string; key: string; spell: string; ability: string; tradition: Tradition; label: string }[] = [];
  const addFocus = (featItem: Any | undefined, key: string, spell: string | undefined, ability: string, tradition: Tradition, label: string): void => {
    if (!featItem || !spell) return;
    wantedFocus.push({ featId: featItem.id, key, spell, ability, tradition, label });
  };

  // Чародей: basic/advanced/greater-bloodline-spell
  const sorcDed = featBySlug.get('sorcerer-dedication');
  if (sorcDed && classSlug !== 'sorcerer') {
    const bl = feats.find((f) => String(f.slug ?? '').startsWith('bloodline-') && f.flags?.pf2e?.grantedBy?.id === sorcDed.id)
      ?? feats.find((f) => String(f.slug ?? '') in BLOODLINE_FOCUS_SPELLS);
    const triple = bl ? BLOODLINE_FOCUS_SPELLS[String(bl.slug ?? '')] : undefined;
    const trad = dedicationTradition(actor, sorcDed, null) ?? 'arcane';
    if (triple) {
      addFocus(featBySlug.get('basic-bloodline-spell'), 'sorcerer-dedication', triple[0], 'cha', trad, 'Фокус: Чародей');
      addFocus(featBySlug.get('advanced-bloodline-spell'), 'sorcerer-dedication', triple[1], 'cha', trad, 'Фокус: Чародей');
      addFocus(featBySlug.get('greater-bloodline-spell'), 'sorcerer-dedication', triple[2], 'cha', trad, 'Фокус: Чародей');
    }
  }
  // Друид: order-spell
  const druidDed = featBySlug.get('druid-dedication');
  if (druidDed && classSlug !== 'druid') {
    const ord = feats.find((f) => String(f.slug ?? '') in DRUID_ORDER_FOCUS && f.flags?.pf2e?.grantedBy?.id === druidDed.id)
      ?? feats.find((f) => String(f.slug ?? '') in DRUID_ORDER_FOCUS);
    if (ord) {
      addFocus(featBySlug.get('order-spell'), 'druid-dedication', DRUID_ORDER_FOCUS[String(ord.slug ?? '')], 'wis', 'primal', 'Фокус: Друид');
    }
  }
  // Оракул: first-revelation
  const oracleDed = featBySlug.get('oracle-dedication');
  if (oracleDed && classSlug !== 'oracle') {
    const myst = feats.find((f) => String(f.slug ?? '') in ORACLE_MYSTERY_FOCUS);
    const triple = myst ? ORACLE_MYSTERY_FOCUS[String(myst.slug ?? '')] : undefined;
    if (triple) {
      addFocus(featBySlug.get('first-revelation'), 'oracle-dedication', triple[0], 'cha', 'divine', 'Фокус: Оракул');
    }
  }
  // Волшебник: arcane-school-spell
  const wizDed = featBySlug.get('wizard-dedication');
  if (wizDed && classSlug !== 'wizard') {
    const sch = feats.find((f) => String(f.slug ?? '') in WIZARD_SCHOOL_FOCUS);
    if (sch) {
      addFocus(featBySlug.get('arcane-school-spell'), 'wizard-dedication', WIZARD_SCHOOL_FOCUS[String(sch.slug ?? '')], 'int', 'arcane', 'Фокус: Волшебник');
    }
  }
  // Магус: hybrid-study-spell
  const magDed = featBySlug.get('magus-dedication');
  if (magDed && classSlug !== 'magus') {
    const hs = feats.find((f) => String(f.slug ?? '') in MAGUS_HYBRID_FOCUS);
    if (hs) {
      addFocus(featBySlug.get('hybrid-study-spell'), 'magus-dedication', MAGUS_HYBRID_FOCUS[String(hs.slug ?? '')], 'int', 'arcane', 'Фокус: Магус');
    }
  }
  // Прямая таблица 35+ фокусных черт архетипов
  for (const [slug, grant] of Object.entries(ARCHETYPE_FOCUS_GRANTS)) {
    const featItem = featBySlug.get(slug);
    if (!featItem) continue;
    addFocus(featItem, grant.key, grant.spell, grant.ability ?? 'cha', grant.tradition ?? 'divine', `Фокус: ${featItem.name}`);
  }

  // Удаляем фокусные заклинания, чья черта была удалена
  const validFeatIds = new Set(feats.map((f) => f.id));
  const staleGrantedSpells = ((actor.itemTypes?.spell ?? []) as Any[]).filter((sp) => {
    const gid = lodgeFlags(sp)['archetypeGrantFeatId'];
    return typeof gid === 'string' && gid && !validFeatIds.has(gid);
  });
  if (staleGrantedSpells.length) {
    await actor.deleteEmbeddedDocuments('Item', staleGrantedSpells.map((s) => s.id));
  }

  // Добавляем недостающие фокусные заклинания в запись с подходящим атрибутом
  for (const wf of wantedFocus) {
    const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
    // Ищем существующую запись фокуса с тем же ключом архетипа ИЛИ с тем же атрибутом
    let focusEntry =
      entries.find((e) => lodgeFlags(e)['archetypeFocus'] === wf.key) ??
      entries.find((e) => categoryOf(e) === 'focus' && String(e.system?.ability?.value ?? '') === wf.ability && !lodgeFlags(e)['archetypeFocus']);
    if (!focusEntry) {
      const [created] = await actor.createEmbeddedDocuments('Item', [
        {
          type: 'spellcastingEntry',
          name: wf.label,
          img: ENTRY_IMG,
          system: {
            tradition: { value: wf.tradition },
            prepared: { value: 'focus' },
            ability: { value: wf.ability },
            proficiency: { slug: '', value: 1 },
            showSlotlessLevels: { value: false },
            slots: slotsSource([], 'focus'),
          },
          flags: { lodge: { archetypeFocus: wf.key } },
        },
      ]);
      focusEntry = created;
    }
    if (!focusEntry) continue;
    const already = ((actor.itemTypes?.spell ?? []) as Any[]).find(
      (sp) => sp.system?.location?.value === focusEntry.id && sp.sourceId === wf.spell,
    );
    if (!already) {
      const doc = G.fromUuidSync?.(wf.spell) ?? (await G.fromUuid?.(wf.spell));
      if (doc && doc.type === 'spell') {
        const src = doc.toObject();
        delete src._id;
        src._stats = { ...(src._stats ?? {}), compendiumSource: doc.uuid };
        src.system.location = { value: focusEntry.id };
        src.flags = { ...(src.flags ?? {}), lodge: { ...(src.flags?.lodge ?? {}), archetypeGrantFeatId: wf.featId } };
        await actor.createEmbeddedDocuments('Item', [src]);
        // Увеличиваем пул Очков фокуса (минимум 1, не выше 3)
        const curMax = Number(actor.system?.resources?.focus?.max ?? 0) || 0;
        const srcMax = Number(actor._source?.system?.resources?.focus?.max ?? 0) || 0;
        const srcVal = Number(actor._source?.system?.resources?.focus?.value ?? 0) || 0;
        if (curMax < 3) {
          await actor.update({
            'system.resources.focus.max': Math.min(3, srcMax + 1),
            'system.resources.focus.value': Math.min(3, srcVal + 1),
          });
        }
      }
    }
  }

  // 3. Врождённые заклинания от черт архетипов
  for (const [slug, grant] of Object.entries(ARCHETYPE_INNATE_GRANTS)) {
    const featItem = featBySlug.get(slug);
    if (!featItem) continue;
    const trad: Tradition = grant.tradition ?? 'occult';
    const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
    let innateEntry = entries.find((e) => categoryOf(e) === 'innate' && String(e.system?.tradition?.value ?? '') === trad);
    if (!innateEntry) {
      const tradLabel = loc(G.CONFIG.PF2E.magicTraditions?.[trad] ?? trad);
      const [created] = await actor.createEmbeddedDocuments('Item', [
        {
          type: 'spellcastingEntry',
          name: `Врождённые заклинания (${tradLabel.toLowerCase()})`,
          img: ENTRY_IMG,
          system: {
            tradition: { value: trad },
            prepared: { value: 'innate' },
            ability: { value: 'cha' },
            proficiency: { slug: '', value: 1 },
            showSlotlessLevels: { value: false },
            slots: slotsSource([], 'innate'),
          },
          flags: { lodge: { archetypeInnate: true } },
        },
      ]);
      innateEntry = created;
    }
    if (!innateEntry) continue;
    const already = ((actor.itemTypes?.spell ?? []) as Any[]).find(
      (sp) => sp.system?.location?.value === innateEntry.id && sp.sourceId === grant.spell,
    );
    if (!already) {
      const doc = G.fromUuidSync?.(grant.spell) ?? (await G.fromUuid?.(grant.spell));
      if (doc && doc.type === 'spell') {
        const src = doc.toObject();
        delete src._id;
        src._stats = { ...(src._stats ?? {}), compendiumSource: doc.uuid };
        src.system.location = { value: innateEntry.id };
        src.flags = { ...(src.flags ?? {}), lodge: { ...(src.flags?.lodge ?? {}), archetypeGrantFeatId: featItem.id } };
        await actor.createEmbeddedDocuments('Item', [src]);
      }
    }
  }

  // Удаляем опустевшие автосозданные записи фокуса/врождённых архетипов
  const allSpells: Any[] = actor.itemTypes?.spell ?? [];
  const emptyAuto = ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).filter((e) => {
    if (!lodgeFlags(e)['archetypeFocus'] && !lodgeFlags(e)['archetypeInnate']) return false;
    if (lodgeFlags(e)['keepEmpty'] && featBySlug.has(String(lodgeFlags(e)['archetypeFocus']))) return false;
    return !allSpells.some((sp) => sp.system?.location?.value === e.id);
  });
  if (emptyAuto.length) {
    await actor.deleteEmbeddedDocuments('Item', emptyAuto.map((e) => e.id));
  }
  // Для посвящения Псионика гарантируем минимум 1 Очко фокуса (в PF2e derived focus.max требует focus-запись или правило).
  if (featBySlug.has('psychic-dedication') && classSlug !== 'psychic') {
    const curMax = Number(actor.system?.resources?.focus?.max ?? 0) || 0;
    const ded = featBySlug.get('psychic-dedication');
    if (curMax < 1 && ded && !((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).some((e) => lodgeFlags(e)['archetypeFocus'] === 'psychic-dedication')) {
      const psiAbility = resolveArchetypeAbility(actor, ARCHETYPE_CASTERS['psychic-dedication']!);
      await actor.createEmbeddedDocuments('Item', [
        {
          type: 'spellcastingEntry',
          name: 'Фокус: Псионик (пси-усиления)',
          img: ENTRY_IMG,
          system: {
            tradition: { value: 'occult' },
            prepared: { value: 'focus' },
            ability: { value: psiAbility },
            proficiency: { slug: '', value: 1 },
            showSlotlessLevels: { value: false },
            slots: slotsSource([], 'focus'),
          },
          flags: { lodge: { archetypeFocus: 'psychic-dedication', keepEmpty: true } },
        },
      ]);
      const srcMax = Number(actor._source?.system?.resources?.focus?.max ?? 0) || 0;
      const srcVal = Number(actor._source?.system?.resources?.focus?.value ?? 0) || 0;
      await actor.update({
        'system.resources.focus.max': Math.max(1, srcMax + 1),
        'system.resources.focus.value': Math.max(1, srcVal + 1),
      });
    }
  }
}

async function syncDivineFont(actor: Any, table: number[], level: number): Promise<void> {
  const font = divineFont(actor);
  const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
  let entry = entries.find((item) => lodgeFlags(item)['role'] === 'font');
  if (!entry) {
    // Из файла: запись, где все подготовленные — одно и то же «Исцеление» или «Вред».
    entry = entries.find((item) => {
      if (!isPreparedEntry(item) || lodgeFlags(item)['classCasting']) return false;
      const ids = new Set<string>();
      for (let rank = 1; rank <= 10; rank++) for (const slot of item.system?.slots?.[`slot${rank}`]?.prepared ?? []) if (slot?.id) ids.add(slot.id);
      if (ids.size !== 1) return false;
      const spell = actor.items.get([...ids][0]);
      return ['heal', 'harm'].includes(String(spell?.slug ?? ''));
    });
    if (entry) await entry.update({ 'flags.lodge.classCasting': 'cleric', 'flags.lodge.role': 'font', 'flags.lodge.slotsLevel': level });
  }
  if (!font) return;
  const rank = highestRank(table);
  const count = fontSlots(level);
  const values = new Array(11).fill(0);
  values[rank] = count;
  if (!entry) {
    const [created] = await actor.createEmbeddedDocuments('Item', [
      {
        type: 'spellcastingEntry',
        name: `Божественный источник (${font === 'heal' ? 'исцеляющий' : 'губящий'})`,
        img: ENTRY_IMG,
        system: { tradition: { value: 'divine' }, prepared: { value: 'prepared', flexible: false }, ability: { value: 'wis' }, proficiency: { slug: '', value: 1 }, showSlotlessLevels: { value: false }, slots: slotsSource(values, 'prepared') },
        flags: { lodge: { classCasting: 'cleric', role: 'font', slotsLevel: 0, fontKind: font } },
      },
    ]);
    entry = created;
  }
  if (!entry) return;
  const versatile = hasVersatileFont(actor);
  const prevFontKind = lodgeFlags(entry)['fontKind'];
  const fontChanged = typeof prevFontKind === 'string' && prevFontKind !== font;
  const sameRank = Number(entry.system?.slots?.[`slot${rank}`]?.max ?? 0) === count;
  if (!fontChanged && Number(lodgeFlags(entry)['slotsLevel'] ?? 0) === level && sameRank) return;
  // Само заклинание источника — в записи; все ячейки подготовлены им (при Versatile Font сохраняем выбранные heal/harm).
  const entrySpells = (actor.itemTypes?.spell ?? []).filter((item: Any) => item.system?.location?.value === entry.id);
  let spell = entrySpells.find((item: Any) => item.slug === font);
  if (!spell) {
    // Ссылка по английскому названию: источник данных движка находит запись и так.
    const document = G.fromUuidSync(font === 'heal' ? 'Compendium.pf2e.spells-srd.Item.Heal' : 'Compendium.pf2e.spells-srd.Item.Harm');
    if (document) {
      const source = document.toObject();
      delete source._id;
      source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
      source.system.location = { value: entry.id };
      [spell] = await actor.createEmbeddedDocuments('Item', [source]);
    }
  }
  let existingChoices: (string | null)[] = [];
  if (versatile && !fontChanged) {
    for (let r = 10; r >= 1; r--) {
      const prep: Any[] = entry.system?.slots?.[`slot${r}`]?.prepared ?? [];
      if (prep.length && prep.some((p) => p?.id)) {
        existingChoices = prep.map((p) => {
          const s = p?.id ? actor.items.get(p.id) : null;
          return s && FONT_SPELL_SLUGS.has(String(s.slug ?? '')) ? String(s.id) : null;
        });
        break;
      }
    }
  }
  const slots = slotsSource(values, 'prepared');
  if (spell) {
    (slots[`slot${rank}`] as Any).prepared = new Array(count).fill(null).map((_, idx) => ({
      id: existingChoices[idx] ?? spell.id,
      expended: false,
    }));
  }
  const updateData: Record<string, unknown> = {
    'system.slots': G._replace(slots),
    'flags.lodge.slotsLevel': level,
    'flags.lodge.fontKind': font,
  };
  if (fontChanged || /^Божественный источник/.test(String(entry.name ?? ''))) {
    updateData['name'] = `Божественный источник (${font === 'heal' ? 'исцеляющий' : 'губящий'})`;
  }
  await entry.update(updateData);
}

/** Фокусные заклинания без записи (дали особенности и черты): в запись фокуса, при нужде — новую. */
async function placeOrphanFocusSpells(actor: Any, tradition: Tradition | null): Promise<void> {
  const known = new Set(((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).map((entry) => entry.id));
  const orphans = ((actor.itemTypes?.spell ?? []) as Any[]).filter((spell) => spell.isFocusSpell && !spell.isRitual && !known.has(spell.system?.location?.value));
  if (!orphans.length) return;
  let focus = ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).find((entry) => categoryOf(entry) === 'focus');
  if (!focus) {
    const spellTradition = TRADITIONS.find((item) => orphans.some((spell) => (spell.system?.traits?.traditions ?? []).includes(item)));
    [focus] = await actor.createEmbeddedDocuments('Item', [
      {
        type: 'spellcastingEntry',
        name: 'Заклинания фокусировки',
        img: ENTRY_IMG,
        system: { tradition: { value: tradition ?? spellTradition ?? 'divine' }, prepared: { value: 'focus' }, ability: { value: defaultCastingAbility(actor, 'focus') }, proficiency: { slug: '', value: 1 }, showSlotlessLevels: { value: false }, slots: slotsSource([], 'focus') },
        flags: { lodge: { focusEntry: true } },
      },
    ]);
  }
  if (!focus) return;
  await actor.updateEmbeddedDocuments('Item', orphans.map((spell) => ({ _id: spell.id, 'system.location.value': focus.id })));
}

// --- Книга заклинаний ---

/** Школа волшебника: особенность «Школа …», единая ли теория, учебная программа по рангам (ссылки — как в библиотеке). */
export function wizardSchool(actor: Any): { name: string; unified: boolean; curriculum: Map<number, Set<string>> } | null {
  const feat = ((actor.itemTypes?.feat ?? []) as Any[]).find((item) => item.category === 'classfeature' && /^school-of-/.test(String(item.slug ?? item.system?.slug ?? '')));
  if (!feat) return null;
  const unified = String(feat.slug ?? feat.system?.slug) === 'school-of-unified-magical-theory';
  const curriculum = new Map<number, Set<string>>();
  if (!unified) {
    for (const [rank, links] of parseCurriculum(String(feat._source?.system?.description?.value ?? feat.system?.description?.value ?? ''))) {
      const set = curriculum.get(rank) ?? new Set<string>();
      for (const link of links) set.add(String(G.fromUuidSync?.(link)?.uuid ?? link));
      curriculum.set(rank, set);
    }
  }
  return { name: String(feat.name), unified, curriculum };
}

export interface BookBucketView {
  id: string;
  label: string;
  used: number;
  total: number;
}

export interface BookSpellView extends SpellPickView {
  /** В какой счёт записано: cantrips, first, curriculum, any, studious, extra (сверх счёта — найдено, куплено). */
  bucket: string;
  curriculum: boolean;
  extra: boolean;
  studious?: boolean;
}

export interface BookView {
  label: string;
  /** Высший ранг, который персонаж может сотворить: в книгу пишутся заклинания не выше. */
  maxRank: number;
  buckets: BookBucketView[];
  /** Сколько ещё можно записать по правилам (сумма свободных мест). */
  remaining: number;
  extra: number;
  spells: BookSpellView[];
  /** Школа волшебника: название и программа по рангам (только ранги, которые можно сотворить). */
  school: { name: string; ranks: { rank: number; uuids: string[] }[] } | null;
}

interface Bucket {
  id: string;
  label: string;
  total: number;
  /** Подходит ли заклинание в этот счёт. */
  fits: (spell: { cantrip: boolean; rank: number; uuid: string | null }) => boolean;
}

function bookBuckets(actor: Any, entry: Any): { rules: BookClass; buckets: Bucket[]; maxRank: number; school: ReturnType<typeof wizardSchool> } | null {
  const flags = lodgeFlags(entry);
  const archDed = typeof flags['archetypeCasting'] === 'string' ? String(flags['archetypeCasting']) : '';
  if (archDed) {
    const spec = ARCHETYPE_CASTERS[archDed];
    if (!spec?.book) return null;
    const openRanks: number[] = [];
    for (let r = 1; r <= 10; r++) {
      if ((Number(entry.system?.slots?.[`slot${r}`]?.max ?? 0) || 0) > 0) openRanks.push(r);
    }
    const maxRank = openRanks.length ? openRanks[openRanks.length - 1]! : 0;
    const buckets: Bucket[] = [
      { id: 'cantrips', label: 'Чары', total: spec.book.cantrips, fits: (spell) => spell.cantrip },
    ];
    for (const r of openRanks) {
      buckets.push({
        id: `arch-${r}`,
        label: `До ${r} ранга`,
        total: 2,
        fits: (spell) => !spell.cantrip && spell.rank <= r,
      });
    }
    return {
      rules: { label: spec.book.label, cantrips: spec.book.cantrips, first: 0, perLevel: 0 },
      buckets,
      maxRank,
      school: null,
    };
  }
  const slug = typeof flags['classCasting'] === 'string' ? String(flags['classCasting']) : '';
  const rules = bookClass(slug);
  if (!rules || flags['role'] === 'font') return null;
  const level = Math.max(1, Number(actor.level) || 1);
  const slots = classSlots(slug, level) ?? [];
  const maxRank = highestRank(slots);
  const buckets: Bucket[] = [
    { id: 'cantrips', label: 'Чары', total: rules.cantrips, fits: (spell) => spell.cantrip },
    { id: 'first', label: '1 ранг', total: rules.first, fits: (spell) => !spell.cantrip && spell.rank === 1 },
  ];
  const school = slug === 'wizard' ? wizardSchool(actor) : null;
  if (school && !school.unified && school.curriculum.size) {
    // Две программы 1 ранга сразу и по одной на каждый следующий ранг, который открылся.
    for (let rank = 1; rank <= maxRank; rank++) {
      const uuids = school.curriculum.get(rank);
      if (!uuids?.size) continue;
      buckets.push({ id: `curriculum-${rank}`, label: `Программа, ${rank} ранг`, total: rank === 1 ? 2 : 1, fits: (spell) => !spell.cantrip && spell.rank === rank && Boolean(spell.uuid && uuids.has(spell.uuid)) });
    }
  }
  if (school?.unified) buckets.push({ id: 'unified', label: 'Единая теория, 1 ранг', total: 1, fits: (spell) => !spell.cantrip && spell.rank === 1 });
  if (slug === 'witch') buckets.push({ id: 'patron', label: 'Урок покровителя', total: 1, fits: (spell) => spell.cantrip || spell.rank <= maxRank });
  // «Каждый уровень — два заклинания любого ранга, для которого есть ячейки»: чары ячеек не тратят — их сюда не пишем.
  // Прилежные заклинания Магуса (7, 11, 13 ур.) теперь выдаются автоматически прямо в книгу и не тратят обычные места.
  const free = rules.perLevel * (level - 1);
  if (free > 0) buckets.push({ id: 'any', label: `Любого ранга до ${maxRank}`, total: free, fits: (spell) => !spell.cantrip && spell.rank <= maxRank });
  return { rules, buckets, maxRank, school };
}

/**
 * Раскладка книги по счетам: программа — первой (в неё подходит меньше всего), потом чары и 1 ранг, остальное —
 * «любого ранга». Что не влезло — сверх счёта. Отмеченное «выучено» (найдено, куплено) счёт не тратит.
 */
type BookItem = { cantrip: boolean; rank: number; uuid: string | null };

function layoutBook(actor: Any, entry: Any): (BookView & { overflow: string[]; fits: (item: BookItem) => boolean }) | null {
  const setup = bookBuckets(actor, entry);
  if (!setup) return null;
  const spells = ((actor.itemTypes?.spell ?? []) as Any[]).filter((spell) => spell.system?.location?.value === entry.id && !spell.isFocusSpell && !spell.isRitual);
  const used = new Map<string, number>();
  const placed = new Map<string, string>();
  const take = (item: BookItem): string | null => {
    const order = [...setup.buckets.filter((bucket) => bucket.id.startsWith('curriculum-') || bucket.id === 'patron'), ...setup.buckets.filter((bucket) => !bucket.id.startsWith('curriculum-') && bucket.id !== 'patron')];
    for (const bucket of order) {
      if ((used.get(bucket.id) ?? 0) >= bucket.total || !bucket.fits(item)) continue;
      used.set(bucket.id, (used.get(bucket.id) ?? 0) + 1);
      return bucket.id;
    }
    return null;
  };
  const counted = spells
    .filter((spell) => !lodgeFlags(spell)['bookExtra'] && !lodgeFlags(spell)['studiousAuto'])
    .sort((a, b) => Number(Boolean(a.isCantrip)) - Number(Boolean(b.isCantrip)) || (Number(b.baseRank) || 1) - (Number(a.baseRank) || 1));
  const overflow: string[] = [];
  for (const spell of counted) {
    const bucket = take({ cantrip: Boolean(spell.isCantrip), rank: Number(spell.baseRank ?? 1) || 1, uuid: typeof spell.sourceId === 'string' ? spell.sourceId : null });
    if (bucket) placed.set(spell.id, bucket);
    else overflow.push(spell.id);
  }
  const curriculumUuids = new Set<string>([...(setup.school?.curriculum.values() ?? [])].flatMap((set) => [...set]));
  const view: BookSpellView[] = spells
    .map((spell) => {
      const isStudious = Boolean(lodgeFlags(spell)['studiousAuto']);
      const extra = !isStudious && (Boolean(lodgeFlags(spell)['bookExtra']) || overflow.includes(spell.id));
      return {
        ...pick(spell),
        bucket: isStudious ? 'studious' : extra ? 'extra' : (placed.get(spell.id) ?? 'extra'),
        curriculum: Boolean(spell.sourceId && curriculumUuids.has(spell.sourceId)),
        extra,
        ...(isStudious ? { studious: true } : {}),
      };
    })
    .sort((a, b) => (a.cantrip === b.cantrip ? a.baseRank - b.baseRank || a.name.localeCompare(b.name, 'ru') : a.cantrip ? -1 : 1));
  const buckets = setup.buckets.map((bucket) => ({ id: bucket.id, label: bucket.label, used: Math.min(bucket.total, used.get(bucket.id) ?? 0), total: bucket.total }));
  return {
    label: setup.rules.label,
    maxRank: setup.maxRank,
    buckets,
    remaining: buckets.reduce((sum, bucket) => sum + Math.max(0, bucket.total - bucket.used), 0),
    extra: view.filter((spell) => spell.extra).length,
    spells: view,
    school: setup.school && !setup.school.unified && setup.school.curriculum.size
      ? { name: setup.school.name, ranks: [...setup.school.curriculum].filter(([rank]) => rank <= setup.maxRank).sort((a, b) => a[0] - b[0]).map(([rank, set]) => ({ rank, uuids: [...set] })) }
      : null,
    overflow,
    // Есть ли ещё место по правилам для такого заклинания (раскладка выше не меняется).
    fits: (item) => setup.buckets.some((bucket) => (used.get(bucket.id) ?? 0) < bucket.total && bucket.fits(item)),
  };
}

/** Книга записи колдовства (null — класс готовит не из книги). */
export function bookView(actor: Any, entry: Any): BookView | null {
  const layout = layoutBook(actor, entry);
  if (!layout) return null;
  const { overflow: _overflow, fits: _fits, ...view } = layout;
  return view;
}

/** Проверяет, подходит ли заклинание в учебную программу школы волшебника на заданном ранге. */
function isCurriculumSpell(actor: Any, spell: Any): boolean {
  if (lodgeFlags(spell)['curriculum']) return true;
  const school = wizardSchool(actor);
  if (!school) return false;
  const rank = spell.isCantrip ? 0 : Number(spell.baseRank) || 1;
  const allowed = school.curriculum.get(rank);
  const src = String(spell.sourceId ?? spell._stats?.compendiumSource ?? '');
  return Boolean(src && allowed && allowed.has(src));
}

/** Ячейка школы: помечается на последней ячейке, если в ранге ещё нет программного заклинания, либо на самом программном. */
function isCurriculumSlot(actor: Any, entry: Any, rank: number, index: number): boolean {
  if (!lodgeFlags(entry)['schoolSlots']) return false;
  const slotData = entry.system?.slots?.[`slot${rank}`] ?? {};
  const max = Number(slotData.max ?? 0) || 0;
  if (max <= 0) return false;
  const prepared: Any[] = Array.isArray(slotData.prepared) ? slotData.prepared.slice(0, max) : [];
  const school = wizardSchool(actor);
  if (!school || school.unified) return index === max - 1;
  const allowed = school.curriculum.get(rank);
  if (!allowed?.size) return index === max - 1;
  const currIdx = prepared.findIndex((p) => {
    const sp = p?.id ? actor.items.get(p.id) : null;
    return sp && allowed.has(String(sp.sourceId ?? ''));
  });
  return currIdx >= 0 ? index === currIdx : index === max - 1;
}

/** Импорт: что в книге из файла сверх правил — помечается «выучено» (найдено, куплено), а не теряется. */
export async function markBookOverflow(actor: Any, entryId: string): Promise<number> {
  const entry = actor.items.get(entryId);
  if (!entry) return 0;
  const layout = layoutBook(actor, entry);
  if (!layout?.overflow.length) return 0;
  await actor.updateEmbeddedDocuments('Item', layout.overflow.map((id) => ({ _id: id, 'flags.lodge.bookExtra': true })));
  return layout.overflow.length;
}

// --- Вид для конструктора ---

export interface SpellPickView {
  itemId: string;
  uuid: string | null;
  name: string;
  img: string | null;
  /** Ранг, на котором заклинание стоит в записи (у спонтанного — ранг репертуара). */
  rank: number;
  baseRank: number;
  cantrip: boolean;
  signature: boolean;
}

export interface SpellRankBuildView {
  rank: number;
  /** Ячеек этого ранга в день. */
  slots: number;
  /** Подготовленное в каждую ячейку (только у подготовленного колдовства); curriculum — ячейка школы, только программа. */
  prepared: { index: number; spell: SpellPickView | null; curriculum: boolean }[] | null;
  /** Известные заклинания этого ранга: репертуар (спонтанное) или записанные (подготовленное). */
  known: SpellPickView[];
  /** Сколько ещё выбрать: пустые ячейки (подготовленное) или места в репертуаре (спонтанное). */
  remaining: number;
}

export interface SpellEntryBuildView {
  id: string;
  name: string;
  tradition: string | null;
  traditionLabel: string | null;
  /** prepared, spontaneous, innate, focus. */
  category: string;
  /** Запись класса: ячейки по таблице класса, меняются с уровнем. */
  fromClass: boolean;
  /** Запись архетипа: ячейки задаёт посвящение и черты прогрессии. */
  fromArchetype?: boolean;
  /** Созданная вручную запись: игрок сам настраивает ячейки. */
  manual?: boolean;
  /** Ключевой атрибут записи (int / wis / cha) и его короткая подпись. */
  ability?: string;
  abilityLabel?: string;
  /** «Божественный источник» жреца. */
  font: boolean;
  /** Черта «Разносторонняя сила» — в источнике можно менять ячейки между «Исцелением» и «Нанесением ран». */
  versatileFont: boolean;
  /** Обычай выбирается: у класса он зависит от выбора (чародей, ведьма, призыватель). */
  traditionChoice: boolean;
  ranks: SpellRankBuildView[];
  /** Все заклинания записи (фокус, врождённые). */
  spells: SpellPickView[];
  /** Книга заклинаний (волшебник, магус, ведьма, некромант): готовить можно только из неё. */
  book: BookView | null;
}

export interface SpellsBuildView {
  entries: SpellEntryBuildView[];
  /** Очки фокуса: сколько у персонажа. */
  focus: { value: number; max: number } | null;
  /** Ритуалы персонажа. */
  rituals: SpellPickView[];
  /** Заклинания без записи колдовства: их надо куда-то поставить или убрать. */
  orphans: SpellPickView[];
  /** Класс колдует, а записи колдовства ещё нет (класс не выбран и т. п.). */
  caster: boolean;
  traditions: { slug: string; label: string }[];
}

function pick(spell: Any): SpellPickView {
  return {
    itemId: String(spell.id),
    uuid: typeof spell.sourceId === 'string' ? spell.sourceId : null,
    name: String(spell.name),
    img: typeof spell.img === 'string' ? spell.img : null,
    rank: spell.isCantrip ? 0 : Number(spell.system?.location?.heightenedLevel ?? spell.baseRank ?? spell.system?.level?.value ?? 1) || 1,
    baseRank: Number(spell.baseRank ?? spell.system?.level?.value ?? 1) || 1,
    cantrip: Boolean(spell.isCantrip),
    signature: Boolean(spell.system?.location?.signature),
  };
}

export function spellsBuildView(actor: Any): SpellsBuildView {
  const entries: Any[] = (actor.itemTypes?.spellcastingEntry ?? []).slice().sort((a: Any, b: Any) => (a.sort ?? 0) - (b.sort ?? 0));
  const spells: Any[] = actor.itemTypes?.spell ?? [];
  const known = new Set(entries.map((entry) => entry.id));
  const result: SpellEntryBuildView[] = [];
  const versatile = hasVersatileFont(actor);
  for (const entry of entries) {
    const category = categoryOf(entry);
    const own = spells.filter((spell) => spell.system?.location?.value === entry.id);
    const flags = lodgeFlags(entry);
    const isFont = isFontEntry(entry);
    const ranks: SpellRankBuildView[] = [];
    if (category === 'prepared' || category === 'spontaneous') {
      for (let rank = 0; rank <= 10; rank++) {
        const slot = entry.system?.slots?.[`slot${rank}`] ?? {};
        const max = Number(slot.max ?? 0) || 0;
        const atRank = own.filter((spell) => (rank === 0 ? spell.isCantrip : !spell.isCantrip && pick(spell).rank === rank)).map(pick);
        if (max === 0 && (isFont || atRank.length === 0)) continue;
        if (category === 'prepared') {
          const prepared = (slot.prepared ?? []).slice(0, max).map((item: Any, index: number) => {
            const spell = item?.id ? actor.items.get(item.id) : null;
            return { index, spell: spell ? pick(spell) : null, curriculum: isCurriculumSlot(actor, entry, rank, index) };
          });
          ranks.push({ rank, slots: max, prepared, known: atRank, remaining: prepared.filter((item: Any) => !item.spell).length });
        } else {
          ranks.push({ rank, slots: max, prepared: null, known: atRank, remaining: Math.max(0, max - atRank.length) });
        }
      }
    }
    const tradition = String(entry.system?.tradition?.value ?? '') || null;
    const clsSlug = typeof flags['classCasting'] === 'string' ? flags['classCasting'] : null;
    const fromArchetype = Boolean(flags['archetypeCasting'] || flags['archetypeFocus'] || flags['archetypeInnate']);
    const manual = Boolean(flags['manualCasting']);
    const ability = String(entry.system?.ability?.value ?? defaultCastingAbility(actor, category, clsSlug ?? undefined)) || 'cha';
    const abilityShort: Record<string, string> = { str: 'Сил', dex: 'Лов', con: 'Тел', int: 'Инт', wis: 'Мдр', cha: 'Хар' };
    result.push({
      id: String(entry.id),
      name: String(entry.name),
      tradition,
      traditionLabel: tradition ? loc(G.CONFIG.PF2E.magicTraditions?.[tradition] ?? tradition) : null,
      category,
      fromClass: Boolean(clsSlug),
      fromArchetype,
      manual,
      ability,
      abilityLabel: abilityShort[ability] ?? ability.toUpperCase(),
      font: isFont,
      versatileFont: isFont && versatile,
      traditionChoice: Boolean(clsSlug && casterClass(clsSlug) && casterClass(clsSlug)!.tradition === null && !isFont),
      ranks,
      spells: own.map(pick).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, 'ru')),
      book: category === 'prepared' ? bookView(actor, entry) : null,
    });
  }
  const focus = actor.system?.resources?.focus;
  const cls = actor.class;
  return {
    entries: result,
    focus: focus && Number(focus.max) > 0 ? { value: Number(focus.value) || 0, max: Number(focus.max) || 0 } : null,
    rituals: spells.filter((spell) => spell.isRitual).map(pick),
    orphans: spells.filter((spell) => !spell.isRitual && !known.has(spell.system?.location?.value)).map(pick),
    caster: Boolean(cls && casterClass(String(cls.slug ?? ''))),
    traditions: TRADITIONS.map((slug) => ({ slug, label: loc(G.CONFIG.PF2E.magicTraditions?.[slug] ?? slug) })),
  };
}

// --- Команды конструктора ---

function entryOf(actor: Any, entryId: string): Any {
  const entry = actor.items.get(entryId);
  if (!entry || entry.type !== 'spellcastingEntry') fail('Этой записи колдовства у персонажа уже нет');
  return entry;
}

async function spellDocument(uuid: string): Promise<Any> {
  const document = await G.fromUuid(uuid);
  if (!document || document.documentName !== 'Item' || document.type !== 'spell') fail('В библиотеке нет такого заклинания');
  return document;
}

/**
 * Заклинание в запись: в репертуар (спонтанное — на ранге rank) или в книгу (подготовленное).
 * Книга: по правилам — пока есть место в счёте класса; extra — «Выучить заклинание» сверх счёта
 * (найдено, куплено, черта); fromFile — импорт, место не проверяется (лишнее потом помечается сверх счёта).
 */
export async function learnSpell(actor: Any, entryId: string, uuid: string, rank: number | null = null, options: { extra?: boolean; fromFile?: boolean } = {}): Promise<Any> {
  const entry = entryOf(actor, entryId);
  const document = await spellDocument(uuid);
  if (isFontEntry(entry)) {
    if (!hasVersatileFont(actor)) fail('В «Божественный источник» нельзя добавлять другие заклинания');
    const spellSlug = String(document.slug ?? document.system?.slug ?? '');
    if (!FONT_SPELL_SLUGS.has(spellSlug)) fail('В «Божественный источник» ставятся только «Исцеление» и «Нанесение ран»');
  }
  const category = categoryOf(entry);
  const cantrip = (document.system?.traits?.value ?? []).includes('cantrip');
  const focus = (document.system?.traits?.value ?? []).includes('focus');
  if (focus && category !== 'focus') fail('Фокусное заклинание ставится только в запись фокуса');
  if (!focus && category === 'focus') fail('В запись фокуса ставятся только фокусные заклинания');
  const baseRank = Number(document.system?.level?.value ?? 1) || 1;
  const at = rank === null || cantrip ? null : Math.trunc(rank);
  if (at !== null && at < baseRank) fail(`«${document.name}» — заклинание ${baseRank} ранга: ниже его не поставить`);
  const already = (actor.itemTypes?.spell ?? []).find((spell: Any) => spell.system?.location?.value === entryId && spell.sourceId === document.uuid && (category !== 'spontaneous' || cantrip || pick(spell).rank === (at ?? baseRank)));
  if (already) return already;
  const layout = category === 'prepared' && !options.fromFile ? layoutBook(actor, entry) : null;
  if (layout) {
    if (!cantrip && baseRank > layout.maxRank) fail(`«${document.name}» — заклинание ${baseRank} ранга: в книгу пишутся заклинания до ${layout.maxRank} ранга`);
    if (!options.extra && !layout.fits({ cantrip, rank: baseRank, uuid: document.uuid })) {
      fail(`В книге нет места для «${document.name}» по правилам класса. Найденное или купленное заклинание — «Выучить заклинание» (сверх счёта)`);
    }
  }
  const source = document.toObject();
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
  source.system.location = { value: entryId, ...(category === 'spontaneous' && at !== null && at > baseRank ? { heightenedLevel: at } : {}) };
  if (layout && options.extra) source.flags = { ...(source.flags ?? {}), lodge: { ...(source.flags?.lodge ?? {}), bookExtra: true } };
  const [created] = await actor.createEmbeddedDocuments('Item', [source]);
  if (!created) fail('Заклинание не добавилось');
  return created;
}

export async function forgetSpell(actor: Any, itemId: string): Promise<void> {
  const spell = actor.items.get(itemId);
  if (!spell || spell.type !== 'spell') fail('Этого заклинания у персонажа уже нет');
  // Подготовленные ячейки, где стояло это заклинание, пустеют.
  const entry = actor.items.get(spell.system?.location?.value);
  if (entry && isFontEntry(entry)) fail('Заклинания «Божественного источника» нельзя удалить');
  if (entry && isPreparedEntry(entry)) {
    const slots = G.foundry.utils.deepClone(entry.system?.slots ?? entry._source.system.slots ?? {});
    let changed = false;
    for (const slot of Object.values(slots) as Any[]) {
      if (!Array.isArray(slot?.prepared)) continue;
      const max = Math.max(Number(slot?.max ?? 0) || 0, slot.prepared.length);
      let slotChanged = false;
      for (const item of slot.prepared) {
        if (item?.id === itemId) {
          item.id = null;
          item.expended = false;
          slotChanged = true;
        }
      }
      if (slotChanged) {
        slot.prepared = compactPrepared(slot.prepared, max);
        changed = true;
      }
    }
    if (changed) await entry.update({ 'system.slots': slots });
  }
  await spell.delete();
}

/** Подготовить заклинание в ячейку (или освободить её): известное (itemId) или из библиотеки (uuid). */
export async function prepareSlot(actor: Any, entryId: string, rank: number, index: number, target: { itemId?: string | null; uuid?: string | null; fromTradition?: boolean }): Promise<void> {
  const entry = entryOf(actor, entryId);
  if (!isPreparedEntry(entry)) fail('Подготовка — только у подготовленного колдовства');
  const isFont = isFontEntry(entry);
  if (isFont) {
    if (!hasVersatileFont(actor)) fail('Ячейки «Божественного источника» нельзя менять — в них всегда стоит заклинание источника');
    if (!target.itemId && !target.uuid) fail('Ячейку «Божественного источника» нельзя оставить пустой — выбери «Исцеление» или «Нанесение ран»');
  }
  const group = Math.max(0, Math.min(10, Math.trunc(rank)));
  const slot = entry.system?.slots?.[`slot${group}`];
  const max = Number(slot?.max ?? 0) || 0;
  if (index < 0 || index >= max) fail('Такой ячейки нет');
  let spell: Any = null;
  const book = Boolean(bookView(actor, entry)) && !isFont;
  if (target.itemId) spell = actor.items.get(target.itemId);
  else if (target.uuid && book) {
    // Книга: по умолчанию готовится записанное в ней; при fromTradition — пишем сверх счёта и готовим.
    spell = ((actor.itemTypes?.spell ?? []) as Any[]).find((item) => item.system?.location?.value === entryId && item.sourceId === target.uuid) ?? null;
    if (!spell) {
      if (target.fromTradition) spell = await learnSpell(actor, entryId, target.uuid, null, { extra: true });
      else fail('Этого заклинания нет в книге: сначала запиши его в книгу');
    }
  } else if (target.uuid) spell = await learnSpell(actor, entryId, target.uuid);
  if ((target.itemId || target.uuid) && !spell) fail('Этого заклинания у персонажа нет');
  // Работаем с уже отсортированным списком entry.system.slots (как его видит PF2e и интерфейс),
  // а не с сырым _source, иначе при пустых ячейках в начале индексы расходятся с экраном.
  const currentRaw: Any[] = entry.system?.slots?.[`slot${group}`]?.prepared ?? entry._source.system.slots?.[`slot${group}`]?.prepared ?? [];
  const prepared: { id: string | null; expended: boolean }[] = currentRaw.slice(0, max).map((item: Any) => ({
    id: item?.id ? String(item.id) : null,
    expended: Boolean(item?.id && item?.expended),
  }));
  while (prepared.length < max) prepared.push({ id: null, expended: false });
  if (spell) {
    if (spell.system?.location?.value !== entryId) fail('Это заклинание из другой записи колдовства');
    if (isFont && !FONT_SPELL_SLUGS.has(String(spell.slug ?? spell.system?.slug ?? ''))) {
      fail('В «Божественный источник» ставятся только «Исцеление» и «Нанесение ран»');
    }
    if (lodgeFlags(entry)['schoolSlots'] && group > 0 && max > 0) {
      const school = wizardSchool(actor);
      const isCurr = isCurriculumSpell(actor, spell);
      if (!isCurr) {
        let otherNonCurr = 0;
        let hasCurrElsewhere = false;
        for (let i = 0; i < max; i++) {
          if (i === index) continue;
          const otherId = prepared[i]?.id;
          if (!otherId) continue;
          const otherSpell = actor.items.get(otherId);
          if (!otherSpell) continue;
          if (isCurriculumSpell(actor, otherSpell)) hasCurrElsewhere = true;
          else otherNonCurr++;
        }
        if ((!hasCurrElsewhere && index === max - 1) || otherNonCurr >= max - 1) {
          fail(`Ячейка школы — только для заклинаний учебной программы${school ? ` («${school.name}»)` : ''}`);
        }
      }
    }
    if (group === 0 && !spell.isCantrip) fail('В ячейку чар — только чары');
    if (group > 0 && spell.isCantrip) fail('Чары в ячейку ранга не готовятся');
    if (group > 0 && spell.baseRank > group) fail(`«${spell.name}» — заклинание ${spell.baseRank} ранга: в ячейку ${group} ранга не встанет`);
  }
  const prev = prepared[index];
  prepared[index] = {
    id: spell?.id ?? null,
    expended: spell && prev && prev.id === spell.id ? prev.expended : false,
  };
  await entry.update({ [`system.slots.slot${group}.prepared`]: compactPrepared(prepared, max) });
}

export async function setSignature(actor: Any, itemId: string, value: boolean): Promise<void> {
  const spell = actor.items.get(itemId);
  if (!spell || spell.type !== 'spell') fail('Этого заклинания у персонажа уже нет');
  await spell.update({ 'system.location.signature': value });
}

export async function setTradition(actor: Any, entryId: string, tradition: string): Promise<void> {
  if (!(TRADITIONS as string[]).includes(tradition)) fail('Нет такого обычая магии');
  await entryOf(actor, entryId).update({ 'system.tradition.value': tradition });
}

/** Ритуал — без записи: система сама собирает ритуалы персонажа в отдельный список. */
export async function learnRitual(actor: Any, uuid: string): Promise<void> {
  const document = await spellDocument(uuid);
  if (!document.system?.ritual) fail('Это не ритуал');
  if ((actor.itemTypes?.spell ?? []).some((spell: Any) => spell.sourceId === document.uuid)) return;
  const source = document.toObject();
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
  source.system.location = { value: null };
  await actor.createEmbeddedDocuments('Item', [source]);
}

/** Запись колдовства вручную (подготовленное, спонтанное, врождённые или фокус). */
export async function addSpellEntry(actor: Any, kind: 'prepared' | 'spontaneous' | 'focus' | 'innate', tradition: string, ability?: string | null): Promise<void> {
  if (!(TRADITIONS as string[]).includes(tradition)) fail('Нет такого обычая магии');
  const resolvedAbility = ability && VALID_ABILITIES.has(ability) ? ability : defaultCastingAbility(actor, kind);
  if (
    kind === 'focus' &&
    ((actor.itemTypes?.spellcastingEntry ?? []) as Any[]).some(
      (entry) =>
        categoryOf(entry) === 'focus' &&
        String(entry.system?.tradition?.value ?? '') === tradition &&
        String(entry.system?.ability?.value ?? '') === resolvedAbility,
    )
  ) {
    fail('Такая запись фокуса у персонажа уже есть');
  }
  const label = loc(G.CONFIG.PF2E.magicTraditions?.[tradition] ?? tradition);
  const name =
    kind === 'focus'
      ? `Заклинания фокусировки (${label.toLowerCase()})`
      : kind === 'innate'
        ? `Врождённые заклинания (${label.toLowerCase()})`
        : kind === 'prepared'
          ? `Подготовленное колдовство (${label.toLowerCase()})`
          : `Спонтанное колдовство (${label.toLowerCase()})`;
  const initSlots = kind === 'prepared' || kind === 'spontaneous' ? [2, 1] : [];
  await actor.createEmbeddedDocuments('Item', [
    {
      type: 'spellcastingEntry',
      name,
      img: ENTRY_IMG,
      system: {
        tradition: { value: tradition },
        prepared: { value: kind, flexible: false },
        ability: { value: resolvedAbility },
        proficiency: { slug: '', value: 1 },
        showSlotlessLevels: { value: false },
        slots: slotsSource(initSlots, kind),
      },
      flags: { lodge: { manualCasting: true } },
    },
  ]);
}

/** Изменить число ячеек ранга в вручную созданной записи колдовства. */
export async function setEntrySlots(actor: Any, entryId: string, rank: number, max: number): Promise<void> {
  const entry = entryOf(actor, entryId);
  const category = categoryOf(entry);
  if (category !== 'prepared' && category !== 'spontaneous') fail('Ячейки можно менять только у подготовленного и спонтанного колдовства');
  if (lodgeFlags(entry)['classCasting'] || lodgeFlags(entry)['archetypeCasting']) fail('Ячейки класса и автоархетипа считаются автоматически по правилам');
  const r = Math.max(0, Math.min(10, Math.trunc(rank)));
  const clamped = Math.max(0, Math.min(10, Math.trunc(max)));
  const cur = entry.system?.slots ?? entry._source?.system?.slots ?? {};
  const values = Array.from({ length: 11 }, (_, idx) => (idx === r ? clamped : Math.max(0, Number(cur?.[`slot${idx}`]?.max ?? 0) || 0)));
  await entry.update({ 'system.slots': G._replace(slotsSource(values, category, cur)) });
}

export async function removeSpellEntry(actor: Any, entryId: string): Promise<void> {
  const entry = entryOf(actor, entryId);
  if (lodgeFlags(entry)['classCasting']) fail('Колдовство класса уходит вместе с классом');
  if (lodgeFlags(entry)['archetypeCasting']) fail('Колдовство архетипа уходит вместе с посвящением');
  const spells = (actor.itemTypes?.spell ?? []).filter((spell: Any) => spell.system?.location?.value === entryId).map((spell: Any) => spell.id);
  await actor.deleteEmbeddedDocuments('Item', [entryId, ...spells]);
}

// --- Сотворение в игре (лист Ложи) ---

/**
 * Сотворить заклинание: потратить ячейку (подготовленное — ту самую ячейку slot), ячейку ранга (спонтанное),
 * очко фокуса или использование врождённого. Чары и ритуалы ничего не тратят.
 */
export async function castSpell(actor: Any, entryId: string, spellId: string, rank: number, slot: number | null): Promise<void> {
  const entry = entryOf(actor, entryId);
  const spell = actor.items.get(spellId);
  if (!spell || spell.type !== 'spell') fail('Этого заклинания у персонажа уже нет');
  const trackMagus = async (): Promise<void> => {
    if (!isMagusActor(actor)) return;
    await recordMagusLastSpell(actor, {
      name: String(spell.name ?? ''),
      damageTypes: extractSpellDamageTypes(spell),
      isStudious: isStudiousSpell(actor, spell),
    });
    if (isConfluxSpell(spell)) {
      await setMagusCharged(actor, true);
    }
  };
  if (spell.isCantrip) {
    await trackMagus();
    return;
  }
  const category = categoryOf(entry);
  if (category === 'prepared') {
    const group = Math.max(1, Math.min(10, Math.trunc(rank)));
    const prepared: Any[] = entry.system?.slots?.[`slot${group}`]?.prepared ?? [];
    const index = slot !== null && prepared[slot]?.id === spellId ? slot : prepared.findIndex((item) => item?.id === spellId && !item.expended);
    if (index < 0) fail(`Ячеек с «${spell.name}» ${group} ранга не осталось`);
    if (prepared[index].expended) fail('Эта ячейка уже потрачена');
    await entry.spells.setSlotExpendedState(group, index, true);
    await trackMagus();
    return;
  }
  if (category === 'focus' || spell.isFocusSpell) {
    const cost = Math.max(1, Number(spell.system?.cast?.focusPoints ?? 1) || 1);
    const points = Number(actor.system?.resources?.focus?.value ?? 0) || 0;
    if (points < cost) fail('Очков фокуса не осталось');
    await actor.update({ 'system.resources.focus.value': points - cost });
    await trackMagus();
    return;
  }
  if (category === 'innate') {
    const uses = spell.system?.location?.uses;
    if (!uses || !(Number(uses.max) > 0)) {
      await trackMagus();
      return;
    }
    if (!(Number(uses.value) > 0)) fail(`«${spell.name}» на сегодня уже сотворено`);
    await spell.update({ 'system.location.uses.value': Number(uses.value) - 1 });
    await trackMagus();
    return;
  }
  if (category === 'spontaneous') {
    const group = Math.max(1, Math.min(10, Math.trunc(rank)));
    const value = Number(entry.system?.slots?.[`slot${group}`]?.value ?? 0) || 0;
    if (value <= 0) fail(`Ячеек ${group} ранга не осталось`);
    await entry.update({ [`system.slots.slot${group}.value`]: value - 1 });
    await trackMagus();
  }
}

/** Вернуть потраченное: ячейку (подготовленную slot или ранга), очко фокуса, использование врождённого. */
export async function restoreSpell(actor: Any, entryId: string, rank: number, slot: number | null, spellId: string | null): Promise<void> {
  const entry = entryOf(actor, entryId);
  const category = categoryOf(entry);
  if (category === 'prepared') {
    const group = Math.max(1, Math.min(10, Math.trunc(rank)));
    const prepared: Any[] = entry.system?.slots?.[`slot${group}`]?.prepared ?? [];
    const index = slot !== null ? slot : prepared.findIndex((item) => item?.id === spellId && item.expended);
    if (index < 0 || !prepared[index]) fail('Такой ячейки нет');
    await entry.spells.setSlotExpendedState(group, index, false);
    return;
  }
  if (category === 'focus') {
    const focus = actor.system?.resources?.focus;
    await actor.update({ 'system.resources.focus.value': Math.min(Number(focus?.max ?? 0) || 0, (Number(focus?.value ?? 0) || 0) + 1) });
    return;
  }
  if (category === 'innate') {
    const spell = spellId ? actor.items.get(spellId) : null;
    const uses = spell?.system?.location?.uses;
    if (!spell || !uses) return;
    await spell.update({ 'system.location.uses.value': Math.min(Number(uses.max) || 0, (Number(uses.value) || 0) + 1) });
    return;
  }
  const group = Math.max(1, Math.min(10, Math.trunc(rank)));
  const slots = entry.system?.slots?.[`slot${group}`];
  await entry.update({ [`system.slots.slot${group}.value`]: Math.min(Number(slots?.max ?? 0) || 0, (Number(slots?.value ?? 0) || 0) + 1) });
}

// --- Предметы с заклинаниями ---

export interface ItemSpellView extends ItemSpellFullView {}

export interface PreparedSlotOption {
  entryId: string;
  entryName: string;
  rank: number;
  slot: number;
  spellName: string;
}

export interface SpontaneousStaffEntryOption {
  entryId: string;
  name: string;
  slotsByRank: Record<number, number>;
}

export interface ItemCastingView {
  itemId: string;
  name: string;
  img: string | null;
  kind: 'wand' | 'scroll' | 'staff' | 'spellheart';
  /** Палочка — использование в день; посох — заряды; свиток — сколько штук. */
  uses: { value: number; max: number } | null;
  quantity: number;
  /** Палочка сломана перегрузкой (не восстанавливается отдыхом, чинится Ремеслом). */
  broken?: boolean;
  /** Можно ли перегрузить палочку (заряд потрачен и не сломана). */
  canOvercharge?: boolean;
  /** КС ремонта сломанной палочки (по уровню предмета). */
  repairDc?: number;
  /** Посох: подготовлен ли на сегодня. */
  staffPrepared?: boolean;
  /** Посох: можно ли подготовить на день (2+ посохов). */
  canPrepareStaff?: boolean;
  /** Если сегодня уже подготовлен другой посох — его название. */
  otherStaffPreparedName?: string | null;
  /** Посох: можно ли подготовленному магу вложить свою ячейку (+ранг зарядов). */
  canInvestSlot?: boolean;
  /** Посох: ранг ячейки, уже вложенной сегодня. */
  investedSlotRank?: number | null;
  /** Посох: доступные непотраченные подготовленные ячейки для вложения. */
  preparedSlotOptions?: PreparedSlotOption[];
  /** Посох: доступные спонтанные записи и их свободные ячейки (для оплаты «1 заряд + ячейка»). */
  spontaneousEntries?: SpontaneousStaffEntryOption[];
  /** Сердце заклинаний: название предмета, к которому прикреплено. */
  hostName?: string | null;
  spells: ItemSpellView[];
}

const ITEM_LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40, 42, 44, 46, 48, 50];
const ITEM_RARITY_DC: Record<string, number> = { common: 0, uncommon: 2, rare: 5, unique: 10 };

function wandRepairDc(item: Any): number {
  const lvl = Math.max(0, Math.min(ITEM_LEVEL_DC.length - 1, Math.trunc(Number(item?.level ?? item?.system?.level?.value ?? 1) || 1)));
  const rarity = String(item?.rarity ?? item?.system?.traits?.rarity ?? 'common');
  return ITEM_LEVEL_DC[lvl]! + (ITEM_RARITY_DC[rarity] ?? 0);
}

const isSpecialtyWand = (item: Any): boolean => {
  if (!item || (item.type !== 'equipment' && !(item.type==='consumable' && item.category==='wand' && !item.system.spell))) return false;
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  if (!traits.includes('wand')) return false;
  const html = String(item.system?.description?.value ?? '');
  return /spells-srd\.Item\./.test(html);
};

export function specialtyWandSpellRef(item: Any): { uuid: string; name: string; rank: number } | null {
  const html = String(item.system?.description?.value ?? '');
  const m = /@UUID\[(Compendium\.[\w-]+\.spells-srd\.Item\.[^\]]+)\](?:\{([^}]*)\})?/i.exec(html);
  if (!m) return null;
  const doc = G.fromUuidSync?.(m[1]!);
  if (!doc || doc.type !== 'spell') return null;
  const itemLevel = Number(item.level ?? item.system?.level?.value ?? 3) || 3;
  const rankMatch = /(\d+)[-\sа-яёstndrdth]*(?:ранг|уровн|rank|level)/i.exec(`${item.name ?? ''} ${html}`);
  const baseRank = Math.max(1, Number(doc.baseRank ?? doc.system?.level?.value ?? Math.floor((itemLevel - 1) / 2)) || 1);
  const rank = rankMatch ? Math.max(baseRank, Math.min(10, Number(rankMatch[1]))) : baseRank;
  return { uuid: String(doc.uuid ?? m[1]!), name: String(doc.name ?? m[2] ?? ''), rank };
}

function preparedSlotOptionsOf(actor: Any): PreparedSlotOption[] {
  const out: PreparedSlotOption[] = [];
  for (const entry of (actor.itemTypes?.spellcastingEntry ?? []) as Any[]) {
    if (!isPreparedEntry(entry) || isFontEntry(entry)) continue;
    for (let rank = 1; rank <= 10; rank++) {
      const prepared: Any[] = entry.system?.slots?.[`slot${rank}`]?.prepared ?? [];
      prepared.forEach((slot, idx) => {
        if (!slot?.id || slot.expended) return;
        const spell = actor.items.get(slot.id);
        if (!spell || spell.isCantrip) return;
        out.push({
          entryId: String(entry.id),
          entryName: String(entry.name ?? 'Колдовство'),
          rank,
          slot: idx,
          spellName: String(spell.name ?? ''),
        });
      });
    }
  }
  return out;
}

function spontaneousStaffEntriesOf(actor: Any): SpontaneousStaffEntryOption[] {
  const out: SpontaneousStaffEntryOption[] = [];
  for (const entry of (actor.itemTypes?.spellcastingEntry ?? []) as Any[]) {
    if (categoryOf(entry) !== 'spontaneous') continue;
    const slotsByRank: Record<number, number> = {};
    let hasAny = false;
    for (let rank = 1; rank <= 10; rank++) {
      const val = Number(entry.system?.slots?.[`slot${rank}`]?.value ?? 0) || 0;
      if (val > 0) {
        slotsByRank[rank] = val;
        hasAny = true;
      }
    }
    if (hasAny) {
      out.push({ entryId: String(entry.id), name: String(entry.name ?? 'Спонтанное'), slotsByRank });
    }
  }
  return out;
}

function actorStaves(actor: Any): Any[] {
  return ((actor.inventory?.contents ?? []) as Any[]).filter(
    (item) => item.isIdentified !== false && isStaff(item) && staffSpells(item).length > 0,
  );
}

/** Заряды талисмана расходуются до основных. Вне боя срок равен одному раунду. */
export function temporaryStaffCharges(item:Any):number{
  const bonus=lodgeFlags(item)['rubyCharges'] as {until:number;value:number}|undefined;
  return bonus && bonus.until>Number(G.game?.time?.worldTime??0)?Math.max(0,Number(bonus.value)||0):0;
}

/** Определяет, какой посох сейчас подготовлен на день (если посох один — всегда он). */
export function activePreparedStaffId(actor: Any): string | null {
  const staves = actorStaves(actor);
  if (!staves.length) return null;
  if (staves.length === 1) return String(staves[0]!.id);
  const saved = actor?.flags?.lodge?.preparedStaffId;
  if (typeof saved === 'string' && staves.some((s) => String(s.id) === saved)) return saved;
  return null;
}

const STAFF_RANK = /<(?:li|p)>\s*(?:<p>\s*)?<strong>([^<]*)<\/strong>([\s\S]*?)<\/(?:li|p)>/g;
const UUID_LINK = /@UUID\[([^\]]+)\](?:\{([^}]*)\})?/g;

function spellCanApplyEffect(spellDoc: Any): boolean {
  if (!spellDoc) return false;
  const durVal = String(spellDoc.system?.duration?.value ?? '').trim();
  if (durVal.length > 0 || spellDoc.system?.duration?.sustained === true) return true;
  const html = String(spellDoc.system?.description?.value ?? '');
  for (const match of html.matchAll(UUID_LINK)) {
    const target = G.fromUuidSync?.(match[1]!);
    if (target && target.type === 'effect') return true;
  }
  return false;
}

/** Список заклинаний посоха из описания: «Чары @UUID…», «1-й @UUID…». */
export function staffSpells(item: Any): ItemSpellView[] {
  if(item.slug==='bountys-light')item=G.fromUuidSync?.('Compendium.pf2e.equipment-srd.Item.KcjaeMgrsBGgwUWL')??item;
  const html = String(item.system?.description?.value ?? '');
  const result: ItemSpellView[] = [];
  for (const match of html.matchAll(STAFF_RANK)) {
    const label = match[1] ?? '';
    const digit = /(\d+)/.exec(label);
    const rank = digit ? Number(digit[1]) : /cantrip|чар/i.test(label) ? 0 : -1;
    if (rank < 0) continue;
    for (const link of (match[2] ?? '').matchAll(UUID_LINK)) {
      const uuid = link[1]!;
      const document = G.fromUuidSync?.(uuid);
      if (document && document.type !== 'spell') continue;
      result.push({
        uuid,
        name: String(link[2] || document?.name || uuid.split('.').pop()),
        rank,
        cost: rank,
        ...(spellCanApplyEffect(document) ? { canApplyEffect: true } : {}),
      });
    }
  }
  return result;
}

const STAFF_MAGIC_TRAITS = ['magical', 'arcane', 'divine', 'occult', 'primal', 'coda', 'artifact'];
const isStaff = (item: Any): boolean => {
  if (!item || (item.type !== 'weapon' && item.type !== 'equipment')) return false;
  const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
  if (!traits.includes('staff')) return false;
  return traits.some((t) => STAFF_MAGIC_TRAITS.includes(String(t).toLowerCase()));
};

/** Наибольший ранг ячеек персонажа: столько зарядов посох получает при ежедневной подготовке. */
export function staffChargesMax(actor: Any): number {
  let best = 0;
  for (const entry of (actor.itemTypes?.spellcastingEntry ?? []) as Any[]) {
    if (!['prepared', 'spontaneous'].includes(categoryOf(entry))) continue;
    for (let rank = 10; rank >= 1; rank--) {
      if ((Number(entry.system?.slots?.[`slot${rank}`]?.max ?? 0) || 0) > 0) {
        best = Math.max(best, rank);
        break;
      }
    }
  }
  return best;
}

export function itemCastingView(actor: Any): ItemCastingView[] {
  const result: ItemCastingView[] = [];
  const staves = actorStaves(actor);
  const multiStaves = staves.length >= 2;
  const preparedStaffId = activePreparedStaffId(actor);
  const preparedStaffName = preparedStaffId ? String(actor.items.get(preparedStaffId)?.name ?? '') : null;
  const prepSlots = preparedSlotOptionsOf(actor);
  const spontEntries = spontaneousStaffEntriesOf(actor);

  for (const item of (actor.inventory?.contents ?? []) as Any[]) {
    if (item.isIdentified === false) continue;
    const embedded = item.flags?.lodge?.embeddedSpell;
    const broken = Boolean(item.flags?.lodge?.wandBroken);
    if (item.type === 'consumable' && ['wand', 'scroll'].includes(item.category) && item.system?.spell) {
      const spell = item.system.spell;
      const spellUuid = typeof spell._stats?.compendiumSource === 'string' ? spell._stats.compendiumSource : null;
      const spellDoc = spellUuid ? G.fromUuidSync?.(spellUuid) ?? spell : spell;
      const uses = item.system?.uses;
      const isWand = item.category === 'wand';
      const uVal = isWand && uses ? Number(uses.value) || 0 : 0;
      const uMax = isWand && uses ? Number(uses.max) || 0 : 0;
      result.push({
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        kind: item.category,
        uses: isWand && uses ? { value: uVal, max: uMax } : null,
        quantity: Number(item.system?.quantity ?? 1) || 1,
        ...(isWand && broken ? { broken: true, repairDc: wandRepairDc(item) } : {}),
        ...(isWand && !broken && uVal <= 0 ? { canOvercharge: true } : {}),
        spells: [
          {
            uuid: spellUuid,
            name: String(spell.name ?? ''),
            rank: Number(spell.system?.location?.heightenedLevel ?? spell.system?.level?.value ?? 1) || 1,
            cost: 0,
            ...(spellCanApplyEffect(spellDoc) ? { canApplyEffect: true } : {}),
          },
        ],
      });
    } else if (embedded && typeof embedded === 'object') {
      const isWand = embedded.kind === 'wand';
      const uVal = Number(embedded.uses ?? 1);
      const uMax = Number(embedded.max ?? 1);
      const uses = isWand ? { value: uVal, max: uMax } : null;
      const embUuid = typeof embedded.uuid === 'string' ? embedded.uuid : null;
      const embDoc = embUuid ? G.fromUuidSync?.(embUuid) : null;
      result.push({
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        kind: isWand ? 'wand' : 'scroll',
        uses,
        quantity: Number(item.system?.quantity ?? 1) || 1,
        ...(isWand && broken ? { broken: true, repairDc: wandRepairDc(item) } : {}),
        ...(isWand && !broken && uVal <= 0 ? { canOvercharge: true } : {}),
        spells: [
          {
            uuid: embUuid,
            name: String(embedded.name ?? ''),
            rank: Number(embedded.rank ?? 1) || 0,
            cost: 0,
            ...(spellCanApplyEffect(embDoc) ? { canApplyEffect: true } : {}),
          },
        ],
      });
    } else if (isSpecialtyWand(item)) {
      const ref = specialtyWandSpellRef(item);
      if (!ref) continue;
      const max = Math.max(1, Number(item.system?.uses?.max ?? 1) || 1);
      const savedUses = lodgeFlags(item)['wandUses'];
      const value = Math.max(0, Math.min(max, typeof savedUses === 'number' ? savedUses : max));
      const doc = G.fromUuidSync?.(ref.uuid);
      result.push({
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        kind: 'wand',
        uses: { value, max },
        quantity: Number(item.system?.quantity ?? 1) || 1,
        ...(broken ? { broken: true, repairDc: wandRepairDc(item) } : {}),
        ...(!broken && value <= 0 ? { canOvercharge: true } : {}),
        spells: [
          {
            uuid: ref.uuid,
            name: ref.name,
            rank: ref.rank,
            cost: 0,
            ...(spellCanApplyEffect(doc) ? { canApplyEffect: true } : {}),
          },
        ],
      });
    } else if (isStaff(item)) {
      const spells = staffSpells(item);
      if (!spells.length) continue;
      const isPreparedToday = !multiStaves || preparedStaffId === String(item.id);
      const baseMax = staffChargesMax(actor);
      const bonusCharges = Math.max(0, Number(lodgeFlags(item)['staffBonusCharges'] ?? 0) || 0);
      const max = isPreparedToday ? baseMax + bonusCharges : baseMax;
      const charges = lodgeFlags(item)['staffCharges'];
      const value = isPreparedToday ? Math.min(max, typeof charges === 'number' ? charges : max) : 0;
      const temporary=isPreparedToday?temporaryStaffCharges(item):0;
      const invested = Boolean(lodgeFlags(item)['staffSlotInvested']);
      const investedRank = invested ? (Number(lodgeFlags(item)['staffBonusCharges'] ?? 0) || null) : null;
      result.push({
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        kind: 'staff',
        uses: { value:value+temporary, max:max+temporary },
        quantity: 1,
        staffPrepared: isPreparedToday,
        ...(multiStaves && !isPreparedToday ? { canPrepareStaff: true, otherStaffPreparedName: preparedStaffName } : {}),
        ...(isPreparedToday && !invested && prepSlots.length ? { canInvestSlot: true, preparedSlotOptions: prepSlots } : {}),
        ...(invested && investedRank ? { investedSlotRank: investedRank } : {}),
        ...(isPreparedToday && spontEntries.length ? { spontaneousEntries: spontEntries } : {}),
        spells,
      });
    } else if (isSpellheart(item) && isSpellheartActive(actor, item)) {
      const host = getSpellheartHost(actor, item);
      const shSpells = spellheartSpellsForView(item);
      if (!shSpells.length) continue;
      result.push({
        itemId: String(item.id),
        name: String(item.name),
        img: typeof item.img === 'string' ? item.img : null,
        kind: 'spellheart',
        uses: null,
        quantity: 1,
        hostName: host ? String(host.name ?? '') : null,
        spells: shSpells.map((s) => {
          const doc = G.fromUuidSync?.(s.uuid);
          return {
            uuid: s.uuid,
            name: s.name,
            rank: s.rank,
            cost: 0,
            cantrip: s.cantrip,
            ...(s.spent ? { spent: true } : {}),
            ...(spellCanApplyEffect(doc) ? { canApplyEffect: true } : {}),
          };
        }),
      });
    }
  }
  return result;
}

/** Полный асинхронный вид предметов с заклинаниями: со всеми боевыми кнопками (атака, спасбросок, урон, шаблон, противодействие, поддержание, призыв). */
export async function itemCastingViewAsync(actor: Any): Promise<ItemCastingView[]> {
  const list = itemCastingView(actor);
  for (const itemView of list) {
    const itemDoc = actor?.items?.get?.(itemView.itemId) ?? null;
    const enriched: ItemSpellView[] = [];
    for (const s of itemView.spells) {
      if (!s.uuid) {
        enriched.push(s);
        continue;
      }
      try {
        const full = await buildItemSpellView(actor, itemDoc, s.uuid, s.rank, s.cost, itemView.kind, {
          nameOverride: s.name,
          spent: s.spent,
        });
        enriched.push(full ?? s);
      } catch {
        enriched.push(s);
      }
    }
    itemView.spells = enriched;
  }
  return list;
}

/** Подготовить конкретный посох на день (правило PF2e: при 2+ посохах можно подготовить только 1 в день). */
export async function prepareStaffForDay(actor: Any, itemId: string): Promise<string> {
  const item = actor.items.get(itemId);
  if (!item || !isStaff(item)) throw new Error('Это не посох');
  if (item.isIdentified === false) throw new Error('Сначала опознай посох');
  const current = actor?.flags?.lodge?.preparedStaffId;
  if (typeof current === 'string' && current && current !== itemId && actor.items.has(current)) {
    const curItem = actor.items.get(current);
    const max = staffChargesMax(actor);
    const raw = lodgeFlags(curItem)['staffCharges'];
    const used = (typeof raw === 'number' && raw < max) || Boolean(lodgeFlags(curItem)['staffSlotInvested']);
    if (used) {
      throw new Error(`Сегодня уже подготовлен и использован посох «${curItem.name}» (по правилам PF2e — 1 посох в день)`);
    }
  }
  const max = staffChargesMax(actor);
  await actor.update({ 'flags.lodge.preparedStaffId': itemId });
  await item.update({
    'flags.lodge.staffCharges': max,
    'flags.lodge.staffBonusCharges': 0,
    'flags.lodge.staffSlotInvested': false,
  });
  return `Посох «${item.name}» подготовлен на день (${max} зарядов)`;
}

/** Вложить одну подготовленную ячейку в посох (+ранг зарядов сверх максимума, 1 раз в день). */
export async function chargeStaffSlot(
  actor: Any,
  itemId: string,
  entryId: string,
  rank: number,
  slot: number,
): Promise<string> {
  const item = actor.items.get(itemId);
  if (!item || !isStaff(item)) throw new Error('Это не посох');
  if (item.isIdentified === false) throw new Error('Сначала опознай посох');
  const staves = actorStaves(actor);
  if (staves.length >= 2 && activePreparedStaffId(actor) !== itemId) {
    throw new Error('Сначала подготовь этот посох на день');
  }
  if (lodgeFlags(item)['staffSlotInvested']) {
    throw new Error('Сегодня в этот посох уже вложена ячейка заклинания');
  }
  const entry = entryOf(actor, entryId);
  if (!isPreparedEntry(entry) || isFontEntry(entry)) {
    throw new Error('В посох можно вложить только обычную подготовленную ячейку заклинания');
  }
  const group = Math.max(1, Math.min(10, Math.trunc(rank)));
  const prepared: Any[] = entry.system?.slots?.[`slot${group}`]?.prepared ?? [];
  if (!prepared[slot]?.id || prepared[slot].expended) {
    throw new Error('Эта ячейка уже потрачена или пуста');
  }
  await entry.spells.setSlotExpendedState(group, slot, true);
  const baseMax = staffChargesMax(actor);
  const raw = lodgeFlags(item)['staffCharges'];
  const current = typeof raw === 'number' ? raw : baseMax;
  await item.update({
    'flags.lodge.staffCharges': current + group,
    'flags.lodge.staffBonusCharges': group,
    'flags.lodge.staffSlotInvested': true,
  });
  return `В посох «${item.name}» вложена ячейка ${group} ранга (+${group} заряд.)`;
}

/** Сотворить из предмета: палочка — использование, свиток — штука (последний исчезает), посох — заряды (или 1 заряд + ячейка), сердце — 1/день. */
export async function castFromItem(
  actor: Any,
  itemId: string,
  rank: number | null,
  restore = false,
  opts: { spellUuid?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null } = {},
): Promise<void> {
  const item = actor.items.get(itemId);
  if (!item) fail('Этого предмета у персонажа уже нет');
  if (item.isIdentified === false) fail('Сначала опознай предмет');

  const trackMagusItem = async (spellDoc: Any): Promise<void> => {
    if (restore || !isMagusActor(actor) || !spellDoc) return;
    await recordMagusLastSpell(actor, {
      name: String(spellDoc.name ?? ''),
      damageTypes: extractSpellDamageTypes(spellDoc),
      isStudious: false,
    });
  };

  if (isSpellheart(item)) {
    const spellUuid = opts.spellUuid ?? null;
    if (!spellUuid) return;
    const doc = G.fromUuidSync?.(spellUuid);
    const traits: string[] = Array.isArray(doc?.system?.traits?.value) ? doc.system.traits.value : [];
    if (traits.includes('cantrip') || doc?.isCantrip) {
      await trackMagusItem(doc);
      return;
    }
    if (restore) {
      await markSpellheartSpellSpent(item, spellUuid, false);
      return;
    }
    if (spellheartSpent(item,spellUuid)) fail(`Заклинание сердца «${item.name}» на сегодня уже потрачено`);
    await markSpellheartSpellSpent(item, spellUuid, true);
    await trackMagusItem(doc);
    return;
  }

  if (isStaff(item)) {
    const staves = actorStaves(actor);
    if (staves.length >= 2 && activePreparedStaffId(actor) !== itemId && !restore) {
      fail('Сначала подготовь этот посох на день');
    }
    const baseMax = staffChargesMax(actor);
    const bonusCharges = Math.max(0, Number(lodgeFlags(item)['staffBonusCharges'] ?? 0) || 0);
    const max = baseMax + bonusCharges;
    const raw = lodgeFlags(item)['staffCharges'];
    const value = Math.min(max, typeof raw === 'number' ? raw : baseMax);
    if (restore) {
      await item.update({ 'flags.lodge.staffCharges': Math.min(max, value + Math.max(1, Math.trunc(rank ?? 1))) });
      return;
    }
    const staffSpellDoc = opts.spellUuid ? G.fromUuidSync?.(opts.spellUuid) : null;
    const spellRank = Math.max(0, Math.trunc(rank ?? 0));
    if (spellRank === 0) {
      await trackMagusItem(staffSpellDoc);
      return;
    }

    const temporary=temporaryStaffCharges(item);
    const spend=async(cost:number)=>{
      const extra=Math.min(temporary,cost);
      await item.update({'flags.lodge.staffCharges':value-(cost-extra),...(extra?{'flags.lodge.rubyCharges.value':temporary-extra}:{})});
    };
    if (opts.staffPayMode === 'slot-plus-charge') {
      if (value+temporary < 1) fail('В посохе не осталось зарядов (нужен 1 заряд + своя ячейка)');
      const spontEntries = spontaneousStaffEntriesOf(actor);
      const picked = opts.spontaneousEntryId
        ? spontEntries.find((e) => e.entryId === opts.spontaneousEntryId && (e.slotsByRank[spellRank] ?? 0) > 0)
        : spontEntries.find((e) => (e.slotsByRank[spellRank] ?? 0) > 0);
      if (!picked) {
        fail(`Нет свободных спонтанных ячеек ${spellRank} ранга для совместной оплаты посоха`);
        return;
      }
      const entry = actor.items.get(picked.entryId);
      const curSlots = Number(entry?.system?.slots?.[`slot${spellRank}`]?.value ?? 0) || 0;
      await entry.update({ [`system.slots.slot${spellRank}.value`]: curSlots - 1 });
      await spend(1);
      await trackMagusItem(staffSpellDoc);
      return;
    }

    if (value+temporary < spellRank) fail(`В посохе ${value+temporary} заряд(ов), а нужно ${spellRank}`);
    await spend(spellRank);
    await trackMagusItem(staffSpellDoc);
    return;
  }

  if (item.flags?.lodge?.wandBroken && !restore) {
    fail(`Палочка «${item.name}» сломана — сначала почини её (Ремесло КС ${wandRepairDc(item)})`);
  }

  if (isSpecialtyWand(item)) {
    const max = Math.max(1, Number(item.system?.uses?.max ?? 1) || 1);
    const savedUses = lodgeFlags(item)['wandUses'];
    const value = Math.max(0, Math.min(max, typeof savedUses === 'number' ? savedUses : max));
    if (restore) {
      await item.update({ 'flags.lodge.wandUses': Math.min(max, value + 1) });
      return;
    }
    if (value <= 0) fail('Палочкой сегодня уже пользовались');
    await item.update({ 'flags.lodge.wandUses': value - 1 });
    const ref = specialtyWandSpellRef(item);
    await trackMagusItem(ref?.uuid ? G.fromUuidSync?.(ref.uuid) : null);
    return;
  }

  const embedded = item.flags?.lodge?.embeddedSpell;
  if (embedded && typeof embedded === 'object') {
    const embDoc = typeof embedded.uuid === 'string' ? G.fromUuidSync?.(embedded.uuid) : null;
    if (embedded.kind === 'wand') {
      const value = Number(embedded.uses ?? 1);
      const max = Number(embedded.max ?? 1);
      if (restore) {
        await item.update({ 'flags.lodge.embeddedSpell.uses': Math.min(max, value + 1) });
        return;
      }
      if (value <= 0) fail('Палочкой сегодня уже пользовались');
      await item.update({ 'flags.lodge.embeddedSpell.uses': value - 1 });
      await trackMagusItem(embDoc);
      return;
    }
    const quantity = Number(item.system?.quantity ?? 1) || 1;
    if (restore) {
      await item.update({ 'system.quantity': quantity + 1 });
      return;
    }
    if (quantity <= 1) await item.delete();
    else await item.update({ 'system.quantity': quantity - 1 });
    await trackMagusItem(embDoc);
    return;
  }
  if (item.type !== 'consumable' || !item.system?.spell) fail('В этом предмете нет заклинания');
  const consDoc = typeof item.system.spell?._stats?.compendiumSource === 'string'
    ? (G.fromUuidSync?.(item.system.spell._stats.compendiumSource) ?? item.system.spell)
    : item.system.spell;
  if (item.category === 'wand') {
    const uses = item.system.uses;
    const value = Number(uses?.value ?? 0) || 0;
    const max = Number(uses?.max ?? 1) || 1;
    if (restore) {
      await item.update({ 'system.uses.value': Math.min(max, value + 1) });
      return;
    }
    if (value <= 0) fail('Палочкой сегодня уже пользовались');
    await item.update({ 'system.uses.value': value - 1 });
    await trackMagusItem(consDoc);
    return;
  }
  const quantity = Number(item.system?.quantity ?? 1) || 1;
  if (restore) {
    await item.update({ 'system.quantity': quantity + 1 });
    return;
  }
  if (quantity <= 1) await item.delete();
  else await item.update({ 'system.quantity': quantity - 1 });
  await trackMagusItem(consDoc);
}

/** Ежедневная подготовка посохов, палочек и сердец заклинаний. Сломанные палочки отдыхом НЕ чинятся и НЕ перезаряжаются! */
export async function rechargeStaves(actor: Any): Promise<boolean> {
  const max = staffChargesMax(actor);
  const staves = actorStaves(actor);
  const prepId = activePreparedStaffId(actor);
  const updates: Json[] = [];
  let actorChanged = false;
  // Сбрасываем вчерашний выбранный посох, чтобы утром можно было подготовить любой (при 2+ посохах).
  if (actor?.flags?.lodge?.preparedStaffId) {
    await actor.update({ 'flags.lodge.-=preparedStaffId': null });
    actorChanged = true;
  }
  for (const item of (actor.inventory?.contents ?? []) as Any[]) {
    if (isStaff(item) && staffSpells(item).length > 0) {
      const isActive = staves.length === 1 || String(item.id) === prepId;
      const hadBonus = Boolean(lodgeFlags(item)['staffSlotInvested']) || Number(lodgeFlags(item)['staffBonusCharges'] ?? 0) > 0;
      if (isActive && ((lodgeFlags(item)['staffCharges'] !== max && lodgeFlags(item)['staffCharges'] !== undefined) || hadBonus)) {
        updates.push({
          _id: item.id,
          'flags.lodge.staffCharges': max,
          'flags.lodge.staffBonusCharges': 0,
          'flags.lodge.staffSlotInvested': false,
        });
      } else if (!isActive && hadBonus) {
        updates.push({
          _id: item.id,
          'flags.lodge.staffBonusCharges': 0,
          'flags.lodge.staffSlotInvested': false,
        });
      }
    }
    // Сломанные палочки отдыхом НЕ чинятся и НЕ получают дневной заряд (строго по PF2e).
    if (item.flags?.lodge?.wandBroken) {
      if (item.type === 'consumable' && item.category === 'wand' && Number(item.system?.uses?.value ?? 0) > 0) {
        updates.push({ _id: item.id, 'system.uses.value': 0 });
      }
      if (isSpecialtyWand(item) && Number(lodgeFlags(item)['wandUses'] ?? 0) > 0) {
        updates.push({ _id: item.id, 'flags.lodge.wandUses': 0 });
      }
      const emb = lodgeFlags(item)['embeddedSpell'] as Json | undefined;
      if (emb && emb['kind'] === 'wand' && Number(emb['uses'] ?? 0) > 0) {
        updates.push({ _id: item.id, 'flags.lodge.embeddedSpell.uses': 0 });
      }
      continue;
    }
    if (isSpecialtyWand(item)) {
      const wandMax = Math.max(1, Number(item.system?.uses?.max ?? 1) || 1);
      const cur = lodgeFlags(item)['wandUses'];
      if (typeof cur === 'number' && cur < wandMax) {
        updates.push({ _id: item.id, 'flags.lodge.wandUses': wandMax });
      }
    }
    const embedded = lodgeFlags(item)['embeddedSpell'] as Json | undefined;
    if (embedded && embedded['kind'] === 'wand' && Number(embedded['uses'] ?? 1) < Number(embedded['max'] ?? 1)) {
      updates.push({ _id: item.id, 'flags.lodge.embeddedSpell.uses': Number(embedded['max'] ?? 1) });
    }
    if (isSpellheart(item) && item.flags?.lodge?.spellheartUses) {
      updates.push({ _id: item.id, 'flags.lodge.-=spellheartUses': null });
    }
  }
  if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
  return actorChanged || updates.length > 0;
}

// --- Усиление ---

/**
 * Заклинание на ранге rank: вариант системы (усиление «на ранге N» уже наложено) и урон, посчитанный
 * с усилением «за каждый ранг». Для карточки: описание открывается сразу усиленным .
 */
export function heightenedSource(spell: Any, rank: number): { source: Json; rank: number; baseRank: number; damage: { formula: string; type: string }[]; times: number } {
  const baseRank = Number(spell.baseRank ?? spell.system?.level?.value ?? 1) || 1;
  const castRank = spell.isCantrip || spell.isFocusSpell ? Number(spell.rank ?? baseRank) || baseRank : Math.max(baseRank, Math.min(10, Math.trunc(rank) || baseRank));
  let variant = spell;
  try {
    variant = spell.loadVariant?.({ castRank }) ?? spell;
  } catch {
    variant = spell;
  }
  const source = variant.toObject();
  const heightening = variant.system?.heightening;
  const times = heightening?.type === 'interval' && heightening.interval ? Math.floor((castRank - baseRank) / heightening.interval) : 0;
  if (times > 0 && typeof heightening?.area === 'number' && heightening.area > 0 && source.system?.area && typeof source.system.area.value === 'number') {
    source.system.area = { ...source.system.area, value: source.system.area.value + heightening.area * times };
  }
  const damage: { formula: string; type: string }[] = [];
  for (const [id, entry] of Object.entries((variant.system?.damage ?? {}) as Record<string, Any>)) {
    let formula = String(entry?.formula ?? '');
    const scaling = times > 0 ? String(heightening?.damage?.[id] ?? '') : '';
    if (scaling && scaling !== '0') formula = addFormula(formula, scaling, times);
    damage.push({ formula, type: String(entry?.type ?? '') });
  }
  return { source, rank: castRank, baseRank, damage, times };
}

/** «6d6» + «2d6» × 2 → «10d6»; «1d10+4» + «1d10+4» × 2 → «3d10+12». */
export function addFormula(base: string, add: string, times: number): string {
  return addHeightenFormula(base, add, times);
}
