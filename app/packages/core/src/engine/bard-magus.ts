/**
 * Полная автоматика Барда и Магуса (PF2e Remaster / Impossible Magic, версия 0.4.3).
 *
 * Бард:
 *  - автовыдача бонусного заклинания Музы 1-го ранга в оккультный репертуар (и замена при смене Музы);
 *  - автовыдача стартового блока фокуса («Гимн отваги» и «Ответное выступление», а у Маэстро — «Затяжная композиция»);
 *  - только одна активная композиция Барда одновременно;
 *  - «Затяжная композиция» (КС Выступления по высшему уровню среди целей или уровню Барда: крит. успех = 4 раунда,
 *    успех = 3 раунда, провал / крит. провал = 1 раунд и ОФ НЕ тратится).
 *
 * Магус (строго Ремастер Impossible Magic):
 *  - автовыдача стартового заклинания слияния от выбранного Гибридного обучения в блок фокуса (со сменой при смене подкласса);
 *  - автовыдача «Прилежных заклинаний» на 7, 11 и 13 уровнях прямо в книгу заклинаний без дублей и без траты обычных мест книги;
 *  - «Зачарованный удар»: индикатор Заряжен / Разряжен, быстрая перезарядка (◆), автоперезарядка при сотворении заклинания слияния
 *    (conflux, ≥1 действ., но НЕ прочих фокусных заклинаний!), поддержка и атаки заклинанием, и спасброска сразу с 1-го уровня;
 *  - «Арканный каскад»: свободный вход в любой момент (◆, а после Прилежного заклинания — ◇ бесплатно), запоминание последнего
 *    сотворённого заклинания и его типа урона, ручной выбор стихии и учёт бонусов Гибридного обучения.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { clearOtherStances } from './conjured-effects.ts';
import type { ItemCastContext } from './item-spells.ts';
import { levelDc, spellHasHalfOnFailure } from './view.ts';

type Any = any;
const G = globalThis as Any;

// ---------------------------------------------------------------------------
// БАРД
// ---------------------------------------------------------------------------

export const BARD_COURAGEOUS_ANTHEM_UUID = 'Compendium.pf2e.spells-srd.Item.IAjvwqgiDr3qGYxY';
export const BARD_COUNTER_PERFORMANCE_UUID = 'Compendium.pf2e.spells-srd.Item.WILXkjU5Yq3yw10r';
export const BARD_LINGERING_COMPOSITION_UUID = 'Compendium.pf2e.spells-srd.Item.irTdhxTixU9u9YUm';

export const BARD_MUSE_SPELLS: Record<string, { uuid: string; slug: string; name: string }> = {
  enigma: { uuid: 'Compendium.pf2e.spells-srd.Item.Gb7SeieEvd0pL2Eh', slug: 'sure-strike', name: 'Верный удар' },
  maestro: { uuid: 'Compendium.pf2e.spells-srd.Item.szIyEsvihc5e1w8n', slug: 'soothe', name: 'Успокоение' },
  polymath: { uuid: 'Compendium.pf2e.spells-srd.Item.xqmHD8JIjak15lRk', slug: 'phantasmal-minion', name: 'Призрачный приспешник' },
  warrior: { uuid: 'Compendium.pf2e.spells-srd.Item.4koZzrnMXhhosn0D', slug: 'fear', name: 'Страх' },
  zoophonia: { uuid: 'Compendium.pf2e.spells-srd.Item.4YnON9JHYqtLzccu', slug: 'summon-animal', name: 'Призыв животного' },
};

export interface BardCompositionOption {
  spellId: string;
  name: string;
  rank: number;
  uuid: string | null;
}

export interface BardView {
  isBard: boolean;
  museSlug: string | null;
  hasLingering: boolean;
  focusValue: number;
  focusMax: number;
  activeComposition: string | null;
  compositions: BardCompositionOption[];
}

const ENTRY_IMG = 'systems/pf2e/icons/default-icons/spellcastingEntry.svg';

function itemSlug(item: Any): string {
  return String(item?.slug ?? item?.system?.slug ?? '').toLowerCase();
}

export function isBardActor(actor: Any): boolean {
  if (!actor || actor.type !== 'character') return false;
  if (itemSlug(actor.class) === 'bard') return true;
  if (
    (actor.itemTypes?.feat ?? []).some((f: Any) => {
      const s = itemSlug(f);
      return s === 'counter-perform' || s === 'anthemic-performance';
    })
  ) {
    return true;
  }
  return (actor.itemTypes?.spell ?? []).some((sp: Any) => isCompositionSpell(sp));
}

export function bardMuseSlug(actor: Any): string | null {
  if (!actor) return null;
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  for (const feat of feats) {
    const slug = itemSlug(feat);
    if (slug in BARD_MUSE_SPELLS) return slug;
  }
  return null;
}

export function hasLingeringComposition(actor: Any): boolean {
  if (!actor) return false;
  return (actor.items ?? []).some(
    (item: Any) =>
      (item.type === 'feat' || item.type === 'spell') &&
      (itemSlug(item) === 'lingering-composition' || item.sourceId === BARD_LINGERING_COMPOSITION_UUID),
  );
}

/** КС проверки Выступления для «Затяжной композиции» по PF2e: стандартный КС высшего уровня среди целей (или барда). */
export function lingeringCompositionDc(actor: Any, targetActors: Any[] = []): number {
  const levels = targetActors
    .filter((a) => a && typeof a.level === 'number')
    .map((a) => Math.max(0, Math.trunc(a.level)));
  const highest = levels.length ? Math.max(...levels) : Math.max(0, Math.trunc(Number(actor?.level ?? 1) || 1));
  return levelDc(highest);
}

export function isCompositionSpell(spell: Any): boolean {
  if (!spell) return false;
  const traits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
  return traits.includes('composition');
}

export async function ensureFocusEntry(actor: Any, tradition: string, ability: string): Promise<Any | null> {
  const entries: Any[] = actor.itemTypes?.spellcastingEntry ?? [];
  let focus = entries.find((entry) => String(entry.system?.prepared?.value ?? '') === 'focus');
  if (!focus) {
    const [created] = await actor.createEmbeddedDocuments('Item', [
      {
        type: 'spellcastingEntry',
        name: 'Заклинания фокусировки',
        img: ENTRY_IMG,
        system: {
          tradition: { value: tradition },
          prepared: { value: 'focus' },
          ability: { value: ability },
          proficiency: { slug: '', value: 1 },
          showSlotlessLevels: { value: false },
          slots: Object.fromEntries(
            Array.from({ length: 11 }, (_, rank) => [`slot${rank}`, { max: 0, value: 0, prepared: [] }]),
          ),
        },
        flags: { lodge: { focusEntry: true } },
      },
    ]);
    focus = created ?? null;
  }
  return focus;
}

async function ensureSpellInEntry(
  actor: Any,
  entryId: string,
  uuid: string,
  flagsLodge: Record<string, unknown>,
  heightenedLevel?: number,
): Promise<Any | null> {
  const doc = await G.fromUuid(uuid);
  if (!doc || doc.documentName !== 'Item' || doc.type !== 'spell') return null;
  const slug = String(doc.slug ?? doc.system?.slug ?? '').toLowerCase();
  const existing = (actor.itemTypes?.spell ?? []).find(
    (sp: Any) =>
      sp.system?.location?.value === entryId &&
      (sp.sourceId === doc.uuid || (slug && itemSlug(sp) === slug)),
  );
  if (existing) {
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(flagsLodge)) {
      if (existing.flags?.lodge?.[k] !== v) patch[`flags.lodge.${k}`] = v;
    }
    if (Object.keys(patch).length) await existing.update(patch);
    return existing;
  }
  const source = doc.toObject();
  delete source._id;
  source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
  source.system = {
    ...(source.system ?? {}),
    location: {
      value: entryId,
      ...(heightenedLevel !== undefined ? { heightenedLevel } : {}),
    },
  };
  source.flags = { ...(source.flags ?? {}), lodge: { ...(source.flags?.lodge ?? {}), ...flagsLodge } };
  const [created] = await actor.createEmbeddedDocuments('Item', [source]);
  return created ?? null;
}

async function ensureMinFocusPool(actor: Any, minPoints = 1): Promise<void> {
  const curMax = Number(actor.system?.resources?.focus?.max ?? 0) || 0;
  if (curMax >= minPoints) return;
  const srcMax = Number(actor._source?.system?.resources?.focus?.max ?? 0) || 0;
  const srcVal = Number(actor._source?.system?.resources?.focus?.value ?? 0) || 0;
  const delta = minPoints - curMax;
  await actor.update({
    'system.resources.focus.max': Math.min(3, srcMax + delta),
    'system.resources.focus.value': Math.min(3, Math.max(srcVal, minPoints)),
  });
}

/** Автовыдача заклинания Музы и стартовых композиций Барда (только для основного класса Барда). */
export async function syncBardFeatures(actor: Any, mainEntry: Any | null): Promise<void> {
  if (itemSlug(actor?.class) !== 'bard') return;

  // 1. Стартовые композиции (Гимн отваги + Ответное выступление) в блоке фокуса
  const focusEntry = await ensureFocusEntry(actor, 'occult', 'cha');
  if (focusEntry) {
    await ensureSpellInEntry(actor, focusEntry.id, BARD_COURAGEOUS_ANTHEM_UUID, { bardAutoComposition: true });
    await ensureSpellInEntry(actor, focusEntry.id, BARD_COUNTER_PERFORMANCE_UUID, { bardAutoComposition: true });
    const muse = bardMuseSlug(actor);
    if (muse === 'maestro' || hasLingeringComposition(actor)) {
      await ensureSpellInEntry(actor, focusEntry.id, BARD_LINGERING_COMPOSITION_UUID, { bardAutoComposition: true });
    }
    await ensureMinFocusPool(actor, 1);
  }

  // 2. Бонусное заклинание Музы 1-го ранга в оккультный репертуар (и замена при смене Музы)
  if (!mainEntry) return;
  const muse = bardMuseSlug(actor);
  const currentMuseSpells = (actor.itemTypes?.spell ?? []).filter(
    (sp: Any) => typeof sp.flags?.lodge?.museSpell === 'string' && sp.system?.location?.value === mainEntry.id,
  );
  if (!muse) {
    if (currentMuseSpells.length) {
      await actor.deleteEmbeddedDocuments('Item', currentMuseSpells.map((s: Any) => String(s.id)));
    }
    return;
  }
  const stale = currentMuseSpells.filter((sp: Any) => sp.flags?.lodge?.museSpell !== muse);
  if (stale.length) {
    await actor.deleteEmbeddedDocuments('Item', stale.map((s: Any) => String(s.id)));
  }
  const museSpec = BARD_MUSE_SPELLS[muse];
  if (museSpec) {
    await ensureSpellInEntry(actor, mainEntry.id, museSpec.uuid, { museSpell: muse }, 1);
  }
}

/** Снимает предыдущую активную композицию этого Барда со всех актёров (только одна композиция одновременно). */
export async function clearOtherBardCompositions(
  bard: Any,
  allActors: Any[],
  exceptSpellUuidOrSlug?: string | null,
): Promise<string[]> {
  if (!bard) return [];
  const removed: string[] = [];
  const exceptNorm = exceptSpellUuidOrSlug ? exceptSpellUuidOrSlug.toLowerCase() : '';
  const bardUuid = String(bard.uuid ?? '');
  const bardId = String(bard.id ?? '');

  for (const target of allActors) {
    const toDelete: string[] = [];
    for (const eff of target.itemTypes?.effect ?? []) {
      const originActor = String(eff.system?.context?.origin?.actor ?? '');
      const lodgeOrigin = String(eff.flags?.lodge?.compositionOrigin ?? '');
      const fromThisBard = (bardId && lodgeOrigin === bardId) || (bardUuid && originActor === bardUuid);
      if (!fromThisBard) continue;

      const isComp = Boolean(eff.flags?.lodge?.isComposition);
      const effSlug = itemSlug(eff);
      const looksComp =
        isComp ||
        /courageous-anthem|rallying-anthem|song-of-strength|dirge-of-doom|triple-time|allegro|inspire-courage|inspire-defense|inspire-heroics|hymn-of-healing|anthem/.test(
          effSlug,
        );
      if (!looksComp) continue;
      const srcItem = String(eff.system?.context?.origin?.item ?? '').toLowerCase();
      if (exceptNorm && (srcItem === exceptNorm || effSlug.includes(exceptNorm))) continue;
      toDelete.push(String(eff.id));
      removed.push(String(eff.name));
    }
    if (toDelete.length) await target.deleteEmbeddedDocuments('Item', toDelete);
  }
  return [...new Set(removed)];
}

export function buildBardView(actor: Any): BardView | null {
  if (!isBardActor(actor)) return null;
  const compositions: BardCompositionOption[] = [];
  for (const sp of actor.itemTypes?.spell ?? []) {
    if (!isCompositionSpell(sp)) continue;
    const isCantrip = Boolean(sp.isCantrip);
    const dur = String(sp.system?.duration?.value ?? '').toLowerCase();
    // Показываем все чары-композиции (для «Затяжной композиции» подходят длительностью 1 раунд)
    if (!isCantrip && !/1\s*(?:round|раунд)/i.test(dur)) continue;
    compositions.push({
      spellId: String(sp.id),
      name: String(sp.name),
      rank: Math.max(1, Number(sp.rank ?? sp.system?.level?.value ?? 1) || 1),
      uuid: typeof sp.sourceId === 'string' ? sp.sourceId : null,
    });
  }
  const activeComp = typeof actor.flags?.lodge?.activeComposition === 'string' ? actor.flags.lodge.activeComposition : null;
  const focus = actor.system?.resources?.focus;
  return {
    isBard: true,
    museSlug: bardMuseSlug(actor),
    hasLingering: hasLingeringComposition(actor),
    focusValue: Math.max(0, Math.trunc(Number(focus?.value ?? 0) || 0)),
    focusMax: Math.max(0, Math.trunc(Number(focus?.max ?? 0) || 0)),
    activeComposition: activeComp,
    compositions,
  };
}

// ---------------------------------------------------------------------------
// МАГУС (Remaster / Impossible Magic)
// ---------------------------------------------------------------------------

export const MAGUS_ARCANE_CASCADE_EFFECT_UUID = 'Compendium.pf2e.feat-effects.Item.fsjO5oTKttsbpaKl';

export const MAGUS_CONFLUX_SPELLS: Record<string, { uuid: string; slug: string }> = {
  'aloof-firmament': { uuid: 'Compendium.pf2e.spells-srd.Item.2C0ftvzTwYgzb3Qt', slug: 'sky-laughs-at-waves' },
  'inexorable-iron': { uuid: 'Compendium.pf2e.spells-srd.Item.r82rqcm0MmGaBFkM', slug: 'thunderous-strike' },
  'laughing-shadow': { uuid: 'Compendium.pf2e.spells-srd.Item.5p9Y4ACrtRM4gTpN', slug: 'dimensional-assault' },
  'resurgent-maelstrom': { uuid: 'Compendium.pf2e.spells-srd.Item.eCwsj7wGQK1uBwiH', slug: 'turbulent-tide' },
  'sparkling-targe': { uuid: 'Compendium.pf2e.spells-srd.Item.53NqGTJOf4LcjVyD', slug: 'shielding-strike' },
  'starlit-span': { uuid: 'Compendium.pf2e.spells-srd.Item.nVfP43Xbs6I1PO8v', slug: 'shooting-star' },
  'twisting-tree': { uuid: 'Compendium.pf2e.spells-srd.Item.KAapTzGKJMbMQCL1', slug: 'spinning-staff' },
  'twofold-tine': { uuid: 'Compendium.pf2e.spells-srd.Item.cd6cVkRwleJvAY68', slug: 'force-fling' },
  'unfurling-brocade': { uuid: 'Compendium.pf2e.spells-srd.Item.JIphJbkWHndtFk72', slug: 'home-among-mulberry-leaves' },
  'volatile-spark': { uuid: 'Compendium.pf2e.spells-srd.Item.DNvfKfDSs9DstDfT', slug: 'booming-blast' },
};

const STUDIOUS_BASE: { level: number; uuid: string; slug: string }[] = [
  { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.5KobTMrZeZxuXMgl', slug: 'gecko-grip' },
  { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.o6YCGx4lycsYpww4', slug: 'haste' },
  { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.A2JfEKe6BZcTG1S8', slug: 'fly' },
];

const STUDIOUS_BY_STUDY: Record<string, { level: number; uuid: string; slug: string }[]> = {
  'aloof-firmament': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.Seaah9amXg70RKw2', slug: 'water-walk' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.it4ZsAi6XgvGcodc', slug: 'wall-of-wind' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.DcmWrD0V5PWQQyDm', slug: 'variable-gravity' },
  ],
  'inexorable-iron': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.wzctak6BxOW8xvFV', slug: 'enlarge' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.gPvtmKMRpg9I9D7H', slug: 'earthbind' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.ksLCg62cLOojw3gN', slug: 'planar-tether' },
  ],
  'laughing-shadow': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.3JG1t3T4mWn6vTke', slug: 'blur' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.AMEu5zzLN7uCX645', slug: 'ghostly-weapon' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.VlNcjmYyu95vOUe8', slug: 'translocate' },
  ],
  'resurgent-maelstrom': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.Seaah9amXg70RKw2', slug: 'water-walk' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.oUDNCArkQTdhllxD', slug: 'aqueous-orb' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.aqRYNoSvxsVfqglH', slug: 'unfettered-movement' },
  ],
  'sparkling-targe': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.Fr58LDSrbndgld9n', slug: 'resist-energy' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.CIjj9CU5ekeq1oLT', slug: 'warding-aggression' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.2BV2yYPfVJ5zirZt', slug: 'mountain-resilience' },
  ],
  'starlit-span': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.mrDi3v933gsmnw25', slug: 'telekinetic-maneuver' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.it4ZsAi6XgvGcodc', slug: 'wall-of-wind' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.aqRYNoSvxsVfqglH', slug: 'unfettered-movement' },
  ],
  'twisting-tree': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.YWrfKetOqDwVFut7', slug: 'oaken-resilience' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.WsUwpfmhKrKwoIe3', slug: 'slow' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.zR67Rt3UMHKC5evy', slug: 'flicker' },
  ],
  'twofold-tine': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.3JG1t3T4mWn6vTke', slug: 'blur' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.06pzGkKTyPE3tHR8', slug: 'gravity-well' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.aqRYNoSvxsVfqglH', slug: 'unfettered-movement' },
  ],
  'unfurling-brocade': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.9s5tqqXNzcoKamWx', slug: 'web' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.k9x6bXXpIgAXMDsx', slug: 'whirling-scarves' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.ksLCg62cLOojw3gN', slug: 'planar-tether' },
  ],
  'volatile-spark': [
    { level: 7, uuid: 'Compendium.pf2e.spells-srd.Item.J6vNvrUT3b1hx2iA', slug: 'entangling-flora' },
    { level: 11, uuid: 'Compendium.pf2e.spells-srd.Item.gPvtmKMRpg9I9D7H', slug: 'earthbind' },
    { level: 13, uuid: 'Compendium.pf2e.spells-srd.Item.gfKhtVsXF3HKSdmY', slug: 'seal-fate' },
  ],
};

export interface MagusState {
  charged: boolean;
  lastSpell: {
    name: string;
    damageTypes: string[];
    isStudious: boolean;
  } | null;
  cascadeDamageType: string | null;
}

export interface MagusSpellstrikeOption {
  itemId: string;
  entryId: string;
  slotIndex: number | null;
  name: string;
  rank: number;
  cantrip: boolean;
  kind: 'attack' | 'save';
  actions: 1 | 2;
  expended: boolean;
  isArea: boolean;
  hasDamage: boolean;
  halfOnFailure?: boolean;
  damageTypes: string[];
  sourceLabel?: string | null;
  spellUuid?: string | null;
  itemCast?: ItemCastContext | null;
}

export interface MagusCascadeToggle {
  domain: string;
  option: string;
  itemId: string | null;
  label: string;
  checked: boolean;
}

export interface MagusView {
  isMagus: boolean;
  archetypeMode?: boolean;
  hybridStudy: string | null;
  hybridStudyLabel: string | null;
  isStarlitSpan: boolean;
  hasExpansive: boolean;
  hasRunningRecharge: boolean;
  charged: boolean;
  inCascade: boolean;
  cascadeDamageType: string | null;
  cascadeBonusDamage: number;
  cascadeResistance: number;
  cascadeToggle?: MagusCascadeToggle | null;
  freeCascadeAvailable: boolean;
  lastSpell: MagusState['lastSpell'];
  spellstrikeSpells: MagusSpellstrikeOption[];
}

export const ARCANE_CASCADE_DAMAGE_TYPES: { value: string; label: string }[] = [
  { value: 'force', label: 'Силовой' },
  { value: 'acid', label: 'Кислота' },
  { value: 'cold', label: 'Холод' },
  { value: 'electricity', label: 'Электричество' },
  { value: 'fire', label: 'Огонь' },
  { value: 'mental', label: 'Ментальный' },
  { value: 'poison', label: 'Яд' },
  { value: 'sonic', label: 'Звук' },
  { value: 'spirit', label: 'Духовный' },
  { value: 'vitality', label: 'Жизненность' },
  { value: 'void', label: 'Пустота' },
  { value: 'bludgeoning', label: 'Дробящий' },
  { value: 'piercing', label: 'Колющий' },
  { value: 'slashing', label: 'Рубящий' },
  { value: 'weapon-damage', label: 'Урон оружия' },
];

export function isMagusActor(actor: Any): boolean {
  if (!actor || actor.type !== 'character') return false;
  if (itemSlug(actor.class) === 'magus') return true;
  return (actor.itemTypes?.feat ?? []).some((f: Any) => itemSlug(f) === 'spellstriker');
}

export function magusHybridStudy(actor: Any): { slug: string; name: string } | null {
  if (!actor) return null;
  for (const feat of actor.itemTypes?.feat ?? []) {
    const slug = itemSlug(feat);
    if (slug in MAGUS_CONFLUX_SPELLS) return { slug, name: String(feat.name) };
  }
  return null;
}

export function isConfluxSpell(spell: Any): boolean {
  if (!spell) return false;
  const traits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
  const slug = itemSlug(spell);
  const isKnown = Object.values(MAGUS_CONFLUX_SPELLS).some((c) => c.slug === slug);
  const isMagusFocus = traits.includes('focus') && traits.includes('magus');
  if (!isMagusFocus && !traits.includes('conflux') && !isKnown) return false;
  // По правилам: перезаряжают только слиятельные заклинания длительностью ≥ 1 действия (не свободные/реакции).
  const timeVal = String(spell.system?.time?.value ?? '1').trim().toLowerCase();
  if (timeVal === 'free' || timeVal === 'reaction') return false;
  return true;
}

export function isStudiousSpell(actor: Any, spell: Any): boolean {
  if (!actor || !spell) return false;
  if (spell.flags?.lodge?.studiousAuto === true) return true;
  const otherTags: string[] = Array.isArray(spell.system?.traits?.otherTags) ? spell.system.traits.otherTags : [];
  if (otherTags.includes('studious-spell')) return true;
  const slug = itemSlug(spell);
  const level = Math.max(1, Number(actor.level ?? 1) || 1);
  if (STUDIOUS_BASE.some((s) => s.slug === slug && level >= s.level)) return true;
  const study = magusHybridStudy(actor);
  if (study && (STUDIOUS_BY_STUDY[study.slug] ?? []).some((s) => s.slug === slug && level >= s.level)) return true;
  return false;
}

export function readMagusState(actor: Any): MagusState {
  const raw = actor?.flags?.lodge?.magus;
  if (!raw || typeof raw !== 'object') return { charged: true, lastSpell: null, cascadeDamageType: null };
  return {
    charged: raw.charged !== false,
    lastSpell: raw.lastSpell && typeof raw.lastSpell === 'object' ? { ...raw.lastSpell, damageTypes: Array.isArray(raw.lastSpell.damageTypes) ? [...raw.lastSpell.damageTypes] : [] } : null,
    cascadeDamageType: typeof raw.cascadeDamageType === 'string' && raw.cascadeDamageType ? raw.cascadeDamageType : null,
  };
}

export async function setMagusCharged(actor: Any, charged: boolean): Promise<void> {
  const cur = readMagusState(actor);
  await actor.update({ 'flags.lodge.magus': { ...cur, charged } });
}

export async function recordMagusLastSpell(
  actor: Any,
  info: { name: string; damageTypes: string[]; isStudious: boolean },
): Promise<void> {
  if (!isMagusActor(actor)) return;
  const cur = readMagusState(actor);
  await actor.update({ 'flags.lodge.magus': { ...cur, lastSpell: info } });
}

export async function clearMagusTurnState(actor: Any): Promise<void> {
  if (!isMagusActor(actor)) return;
  const cur = readMagusState(actor);
  if (!cur.lastSpell) return;
  await actor.update({ 'flags.lodge.magus': { ...cur, lastSpell: null } });
}

export function findArcaneCascadeEffect(actor: Any): Any | null {
  return (actor.itemTypes?.effect ?? []).find(
    (e: Any) =>
      itemSlug(e) === 'stance-arcane-cascade' ||
      String(e._stats?.compendiumSource ?? e.sourceId ?? '') === MAGUS_ARCANE_CASCADE_EFFECT_UUID,
  ) ?? null;
}

/** Автовыдача стартового заклинания слияния и Прилежных заклинаний (7, 11, 13 ур.) Магуса (только для основного класса Магуса). */
export async function syncMagusFeatures(actor: Any, mainEntry: Any | null): Promise<void> {
  if (itemSlug(actor?.class) !== 'magus') return;
  const study = magusHybridStudy(actor);
  const level = Math.max(1, Math.trunc(Number(actor.level ?? 1) || 1));

  // 1. Стартовое заклинание слияния от выбранного Гибридного обучения в блок фокуса
  const focusEntry = await ensureFocusEntry(actor, 'arcane', 'int');
  if (focusEntry) {
    const prevConflux = (actor.itemTypes?.spell ?? []).filter(
      (sp: Any) => typeof sp.flags?.lodge?.magusConflux === 'string' && sp.system?.location?.value === focusEntry.id,
    );
    const stale = prevConflux.filter((sp: Any) => !study || sp.flags?.lodge?.magusConflux !== study.slug);
    if (stale.length) {
      await actor.deleteEmbeddedDocuments('Item', stale.map((s: Any) => String(s.id)));
    }
    if (study && MAGUS_CONFLUX_SPELLS[study.slug]) {
      await ensureSpellInEntry(actor, focusEntry.id, MAGUS_CONFLUX_SPELLS[study.slug]!.uuid, { magusConflux: study.slug });
      await ensureMinFocusPool(actor, 1);
    }
  }

  // 2. Автовыдача Прилежных заклинаний прямо в книгу заклинаний (7, 11, 13 ур.)
  if (!mainEntry) return;
  const wanted = [
    ...STUDIOUS_BASE.filter((s) => level >= s.level),
    ...(study ? (STUDIOUS_BY_STUDY[study.slug] ?? []).filter((s) => level >= s.level) : []),
  ];
  const wantedSlugs = new Set(wanted.map((s) => s.slug));
  // Убираем старые автовыданные Прилежные заклинания от другого Гибридного обучения (но не трогаем обычные записи игрока)
  const staleStudious = (actor.itemTypes?.spell ?? []).filter(
    (sp: Any) =>
      sp.system?.location?.value === mainEntry.id &&
      sp.flags?.lodge?.studiousAuto === true &&
      !wantedSlugs.has(itemSlug(sp)),
  );
  if (staleStudious.length) {
    await actor.deleteEmbeddedDocuments('Item', staleStudious.map((s: Any) => String(s.id)));
  }
  for (const spec of wanted) {
    await ensureSpellInEntry(actor, mainEntry.id, spec.uuid, { studiousAuto: true });
  }
}

export function extractSpellDamageTypes(spell: Any): string[] {
  const types = new Set<string>();
  for (const entry of Object.values((spell?.system?.damage ?? {}) as Record<string, Any>)) {
    const t = String(entry?.type ?? '').toLowerCase();
    if (t && t !== 'untyped' && t !== 'healing') types.add(t);
  }
  return [...types];
}

export function spellHasRealDamage(spell: Any): boolean {
  for (const entry of Object.values((spell?.system?.damage ?? {}) as Record<string, Any>)) {
    const formula = String(entry?.formula ?? '').trim();
    if (!formula) continue;
    const kinds: string[] = Array.isArray(entry?.kinds) ? entry.kinds : [];
    if (kinds.includes('healing') && !kinds.includes('damage')) continue;
    const t = String(entry?.type ?? '').toLowerCase();
    if (t === 'healing') continue;
    return true;
  }
  return false;
}

const CASCADE_TOGGLE_OPTIONS: Record<string, string> = {
  'aloof-flew-or-jumped': 'Полёт/прыжок',
  'defend-against-magic': 'От магии',
  'qi-infused-fabric': 'Ткань ци',
};

function findCascadeToggle(actor: Any): MagusCascadeToggle | null {
  for (const domain of Object.values(actor?.synthetics?.toggles ?? {}) as Any[]) {
    for (const toggle of Object.values(domain ?? {}) as Any[]) {
      const opt = String(toggle?.option ?? '');
      if (opt in CASCADE_TOGGLE_OPTIONS && toggle?.enabled !== false) {
        return {
          domain: String(toggle.domain),
          option: opt,
          itemId: toggle.itemId ? String(toggle.itemId) : null,
          label: CASCADE_TOGGLE_OPTIONS[opt]!,
          checked: Boolean(toggle.checked),
        };
      }
    }
  }
  return null;
}

/** Сбрасывает временный переключатель усиления «Небесной тверди» в конце хода / боя. */
export async function resetMagusAloofToggle(actor: Any): Promise<void> {
  if (!isMagusActor(actor)) return;
  for (const domain of Object.values(actor?.synthetics?.toggles ?? {}) as Any[]) {
    for (const toggle of Object.values(domain ?? {}) as Any[]) {
      if (toggle?.option === 'aloof-flew-or-jumped' && toggle.checked) {
        await actor.toggleRollOption(String(toggle.domain), 'aloof-flew-or-jumped', toggle.itemId ?? null, false);
      }
    }
  }
}

export async function resetMagusTurnEnd(actor: Any): Promise<void> {
  if (!isMagusActor(actor)) return;
  await clearMagusTurnState(actor);
  await resetMagusAloofToggle(actor);
}

export async function resetMagusCombatEnd(actor: Any): Promise<void> {
  if (!isMagusActor(actor)) return;
  const cur = readMagusState(actor);
  if (!cur.charged || cur.lastSpell) {
    await actor.update({ 'flags.lodge.magus': { ...cur, charged: true, lastSpell: null } });
  }
  await resetMagusAloofToggle(actor);
  await exitArcaneCascade(actor);
}

/** Для гибридного обучения «Неумолимое железо»: в Каскаде с двуручным оружием выдаёт временные ОЗ = max(floor(уровень/2), 1). */
export async function applyInexorableIronTempHp(actor: Any): Promise<number> {
  if (!isMagusActor(actor)) return 0;
  const study = magusHybridStudy(actor);
  if (study?.slug !== 'inexorable-iron') return 0;
  if (!findArcaneCascadeEffect(actor)) return 0;
  const holdsTwoHandedMelee = (actor.itemTypes?.weapon ?? []).some(
    (w: Any) =>
      w.isMelee !== false &&
      w.system?.equipped?.carryType === 'held' &&
      Number(w.system?.equipped?.handsHeld ?? 0) >= 2,
  );
  if (!holdsTwoHandedMelee) return 0;
  const amount = Math.max(1, Math.floor((Number(actor.level ?? 1) || 1) / 2));
  const curTemp = Math.max(0, Number(actor.system?.attributes?.hp?.temp ?? 0) || 0);
  if (curTemp >= amount) return 0;
  await actor.update({ 'system.attributes.hp.temp': amount });
  return amount;
}

export interface MagusItemCastCandidate {
  itemId: string;
  name: string;
  kind: ItemCastContext['kind'];
  spellUuid: string;
  spellName: string;
  rank: number;
  cantrip?: boolean;
  spent?: boolean;
}

/** Возвращает подходящие заклинания Магуса для «Зачарованного удара» (свои непотраченные + с готовых предметов). */
export function buildMagusView(actor: Any, itemCandidates: MagusItemCastCandidate[] = []): MagusView | null {
  if (!isMagusActor(actor)) return null;
  const level = Math.max(1, Math.trunc(Number(actor.level ?? 1) || 1));
  const study = magusHybridStudy(actor);
  const state = readMagusState(actor);
  const cascadeEff = findArcaneCascadeEffect(actor);
  const feats: Any[] = actor.itemTypes?.feat ?? [];
  const hasWeaponSpec = feats.some((f) => itemSlug(f) === 'weapon-specialization') || level >= 7;
  const hasGreaterWeaponSpec = feats.some((f) => itemSlug(f) === 'greater-weapon-specialization') || level >= 15;
  const baseBonusDamage = hasGreaterWeaponSpec ? 3 : hasWeaponSpec ? 2 : 1;
  const cascadeToggle = cascadeEff ? findCascadeToggle(actor) : null;
  let bonusDamage = baseBonusDamage;
  if (cascadeEff && cascadeToggle?.checked && cascadeToggle.option === 'aloof-flew-or-jumped') {
    const freeHand = (actor.itemTypes?.weapon ?? []).some(
      (w: Any) => w.isMelee !== false && w.system?.equipped?.carryType === 'held' && Number(w.system?.equipped?.handsHeld ?? 0) === 1,
    );
    if (freeHand) bonusDamage = hasGreaterWeaponSpec ? 8 : hasWeaponSpec ? 6 : 4;
  }

  // Подходящие заклинания для «Зачарованного удара» (Ремастер: 1–2 действия, атака заклинанием ИЛИ спасбросок сразу с 1-го уровня!)
  const spellstrikeSpells: MagusSpellstrikeOption[] = [];
  const seenKeys = new Set<string>();
  const focusValue = Math.max(0, Math.trunc(Number(actor.system?.resources?.focus?.value ?? 0) || 0));

  for (const entry of actor.itemTypes?.spellcastingEntry ?? []) {
    const cat = String(entry.system?.prepared?.value ?? '');
    if (cat === 'prepared') {
      for (let rank = 0; rank <= 10; rank++) {
        const prepared: Any[] = entry.system?.slots?.[`slot${rank}`]?.prepared ?? [];
        prepared.forEach((slot, slotIdx) => {
          if (!slot?.id) return;
          const sp = actor.items.get(slot.id);
          if (!sp) return;
          const isCantrip = Boolean(sp.isCantrip);
          // Потраченные ячейки скрываем
          if (!isCantrip && slot.expended) return;
          const spec = spellstrikeEligibility(sp);
          if (!spec) return;
          const effectiveRank = rank === 0 ? Math.max(1, Math.ceil(level / 2)) : rank;
          spellstrikeSpells.push({
            itemId: String(sp.id),
            entryId: String(entry.id),
            slotIndex: slotIdx,
            name: String(sp.name),
            rank: effectiveRank,
            cantrip: isCantrip,
            kind: spec.kind,
            actions: spec.actions,
            expended: false,
            isArea: spec.isArea,
            hasDamage: spellHasRealDamage(sp),
            halfOnFailure: spellHasHalfOnFailure(sp, spec.actions),
            damageTypes: extractSpellDamageTypes(sp),
            spellUuid: typeof sp.sourceId === 'string' ? sp.sourceId : null,
          });
        });
      }
    } else if (cat === 'focus' || cat === 'spontaneous' || cat === 'innate') {
      for (const sp of actor.itemTypes?.spell ?? []) {
        if (sp.system?.location?.value !== entry.id) continue;
        const isCantrip = Boolean(sp.isCantrip);
        const rank = isCantrip ? Math.max(1, Math.ceil(level / 2)) : Math.max(1, Number(sp.rank ?? sp.system?.level?.value ?? 1) || 1);
        if (!isCantrip) {
          if (cat === 'focus') {
            const cost = Math.max(1, Number(sp.system?.cast?.focusPoints ?? 1) || 1);
            if (focusValue < cost) continue;
          } else if (cat === 'spontaneous') {
            const left = Number(entry.system?.slots?.[`slot${rank}`]?.value ?? 0) || 0;
            if (left <= 0) continue;
          } else if (cat === 'innate') {
            const uses = sp.system?.location?.uses;
            if (uses && Number(uses.max) > 0 && Number(uses.value) <= 0) continue;
          }
        }
        const spec = spellstrikeEligibility(sp);
        if (!spec) continue;
        const key = `${entry.id}:${sp.id}`;
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        spellstrikeSpells.push({
          itemId: String(sp.id),
          entryId: String(entry.id),
          slotIndex: null,
          name: String(sp.name),
          rank,
          cantrip: isCantrip,
          kind: spec.kind,
          actions: spec.actions,
          expended: false,
          isArea: spec.isArea,
          hasDamage: spellHasRealDamage(sp),
          halfOnFailure: spellHasHalfOnFailure(sp, spec.actions),
          damageTypes: extractSpellDamageTypes(sp),
          spellUuid: typeof sp.sourceId === 'string' ? sp.sourceId : null,
        });
      }
    }
  }

  // Добавляем подходящие заклинания с надетых/держащихся предметов (посох, палочка, свиток, сердце заклинаний)
  const KIND_LABELS: Record<string, string> = {
    staff: 'посох',
    wand: 'палочка',
    scroll: 'свиток',
    spellheart: 'сердце',
    activation: 'предмет',
  };
  for (const cand of itemCandidates) {
    if (cand.spent || !cand.spellUuid) continue;
    const doc = G.fromUuidSync?.(cand.spellUuid);
    if (!doc || doc.type !== 'spell') continue;
    const spec = spellstrikeEligibility(doc);
    if (!spec) continue;
    const key = `item:${cand.itemId}:${cand.spellUuid}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    const isCantrip = Boolean(cand.cantrip || doc.isCantrip || (doc.system?.traits?.value ?? []).includes('cantrip'));
    spellstrikeSpells.push({
      itemId: cand.spellUuid,
      entryId: `item:${cand.itemId}`,
      slotIndex: null,
      name: cand.spellName || String(doc.name ?? ''),
      rank: cand.rank,
      cantrip: isCantrip,
      kind: spec.kind,
      actions: spec.actions,
      expended: false,
      isArea: spec.isArea,
      hasDamage: spellHasRealDamage(doc),
      halfOnFailure: spellHasHalfOnFailure(doc, spec.actions),
      damageTypes: extractSpellDamageTypes(doc),
      sourceLabel: KIND_LABELS[cand.kind] ?? cand.name,
      spellUuid: cand.spellUuid,
      itemCast: {
        kind: cand.kind,
        itemId: cand.itemId,
        spellUuid: cand.spellUuid,
        rank: cand.rank,
      },
    });
  }

  const archetypeMode = itemSlug(actor.class) !== 'magus';
  return {
    isMagus: true,
    ...(archetypeMode ? { archetypeMode: true } : {}),
    hybridStudy: study?.slug ?? null,
    hybridStudyLabel: study?.name ?? null,
    isStarlitSpan: study?.slug === 'starlit-span',
    hasExpansive: feats.some((f) => itemSlug(f) === 'expansive-spellstrike'),
    hasRunningRecharge: feats.some((f) => itemSlug(f) === 'running-recharge'),
    charged: state.charged,
    inCascade: Boolean(cascadeEff),
    cascadeDamageType: cascadeEff
      ? String(cascadeEff.flags?.system?.rulesSelections?.stanceArcaneCascade ?? state.cascadeDamageType ?? 'force')
      : state.cascadeDamageType,
    cascadeBonusDamage: bonusDamage,
    cascadeResistance: baseBonusDamage,
    cascadeToggle,
    freeCascadeAvailable: Boolean(state.lastSpell?.isStudious),
    lastSpell: state.lastSpell,
    spellstrikeSpells,
  };
}

const EXCLUDED_SPELLSTRIKE_SLUGS = new Set(['glass-shield', 'shield']);

export function spellstrikeEligibility(spell: Any): { kind: 'attack' | 'save'; actions: 1 | 2; isArea: boolean } | null {
  const slug = itemSlug(spell);
  if (EXCLUDED_SPELLSTRIKE_SLUGS.has(slug)) return null;
  const timeVal = String(spell.system?.time?.value ?? '').trim().toLowerCase();
  let actions: 1 | 2 | null = null;
  if (timeVal === '1' || timeVal === '1 action') {
    actions = 1;
  } else if (timeVal === '2' || timeVal === '2 actions' || timeVal === '1 to 2' || timeVal === '1 to 3' || timeVal === '2 to 3') {
    actions = 2;
  } else if (/^[12]\s+(?:to|до)\s+/i.test(timeVal) && !/minute|hour|day|минут|час|дн/i.test(timeVal)) {
    actions = timeVal.startsWith('1') ? 1 : 2;
  }
  if (!actions) return null;
  const traits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
  const isAttack = traits.includes('attack') || spell.system?.defense?.passive?.statistic === 'ac';
  const hasSave = Boolean(spell.system?.defense?.save?.statistic);
  if (!isAttack && !hasSave) return null;
  const isArea = Boolean(spell.system?.area?.type && Number(spell.system?.area?.value) > 0);
  if (!isAttack && hasSave) {
    const hasTarget = Boolean(String(spell.system?.target?.value ?? '').trim());
    const hasRange = Boolean(String(spell.system?.range?.value ?? '').trim());
    // Отсекаем защитные баффы на себя со встроенным спасброском (без цели, области и дистанции).
    if (!isArea && !hasTarget && !hasRange) return null;
  }
  return { kind: isAttack ? 'attack' : 'save', actions, isArea };
}

/** Входит в стойку «Арканный каскад» (или меняет её тип урона) без лишних окон выбора. */
export async function enterArcaneCascade(actor: Any, damageType?: string | null): Promise<{ damageType: string; free: boolean }> {
  const state = readMagusState(actor);
  const autoType = state.lastSpell?.damageTypes?.[0] ?? 'force';
  const chosenType = (damageType && damageType.trim()) || autoType;
  const wasFree = Boolean(state.lastSpell?.isStudious);

  const existing = findArcaneCascadeEffect(actor);
  // Вход в стойку «Арканный каскад» автоматически снимает любую другую активную стойку.
  await clearOtherStances(actor, new Set(existing ? [String(existing.id)] : []));

  if (existing) {
    const nextRules = Array.isArray(existing._source?.system?.rules)
      ? structuredClone(existing._source.system.rules).map((r: Any) =>
          r?.key === 'ChoiceSet' && r.flag === 'stanceArcaneCascade' ? { ...r, selection: chosenType } : r,
        )
      : undefined;
    await existing.update({
      ...(nextRules ? { 'system.rules': nextRules } : {}),
      'flags.system.rulesSelections.stanceArcaneCascade': chosenType,
      'flags.pf2e.rulesSelections.stanceArcaneCascade': chosenType,
    });
  } else {
    const doc = await G.fromUuid(MAGUS_ARCANE_CASCADE_EFFECT_UUID);
    if (!doc) throw new Error('В библиотеке нет эффекта стойки «Арканный каскад»');
    const source = doc.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
    if (Array.isArray(source.system?.rules)) {
      source.system.rules = source.system.rules.map((r: Any) =>
        r?.key === 'ChoiceSet' && r.flag === 'stanceArcaneCascade' ? { ...r, selection: chosenType } : r,
      );
    }
    source.flags = {
      ...(source.flags ?? {}),
      system: { ...(source.flags?.system ?? {}), rulesSelections: { stanceArcaneCascade: chosenType } },
      pf2e: { ...(source.flags?.pf2e ?? {}), rulesSelections: { stanceArcaneCascade: chosenType } },
    };
    await actor.createEmbeddedDocuments('Item', [source]);
  }
  await actor.update({
    'flags.lodge.magus': {
      ...state,
      cascadeDamageType: chosenType,
      lastSpell: state.lastSpell ? { ...state.lastSpell, isStudious: false } : null,
    },
  });
  await applyInexorableIronTempHp(actor);
  return { damageType: chosenType, free: wasFree };
}

export async function exitArcaneCascade(actor: Any): Promise<boolean> {
  const existing = findArcaneCascadeEffect(actor);
  if (!existing) return false;
  await resetMagusAloofToggle(actor);
  await existing.delete();
  return true;
}
