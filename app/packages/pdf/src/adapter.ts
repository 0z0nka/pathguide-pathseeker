/**
 * Детерминированный адаптер: превращает чистый снимок персонажа из движка PF2e (`PdfActorSnapshot`)
 * в готовую структуру листа `PdfSheetData` для стилей «Новички» и «Смешарики».
 *
 * Строго использует русскую терминологию из базы Foundry (ОЗ, КС, Восприятие, Рефлекс, Чары,
 * ранг, Фокус, спасбросок, признаки). Столбец «Эффект» в таблицах заполняется только сухими
 * расчётными фактами без обрывков текста; подробности — в карточках «Справочника».
 */
import type {
  PdfActionGlyph,
  PdfActorSnapshot,
  PdfBasicActionDoc,
  PdfCompanionSnapshot,
  PdfRawItem,
  SheetView,
  StrikeView,
} from '@lodge/core';
import { filterListTraits } from '@lodge/data';
import { cleanFoundryDescription, formatDistanceFeet, makePdfFileName, signedPdf, type FoundryTextContext } from './text.ts';
import type {
  AbilityKey,
  CardGroup,
  PdfActionGroup,
  PdfActionRow,
  PdfCompanionData,
  PdfExportOptions,
  PdfFeatEntry,
  PdfFeatGroup,
  PdfGearItem,
  PdfInfoLine,
  PdfInlinePlateItem,
  PdfReferenceCard,
  PdfSheetData,
  PdfSkillRow,
  PdfTrackerItem,
  ProficiencyRank,
  TrackerCategory,
} from './types.ts';

// ---------- Цвета акцента классов (приглушённые тёмные, контраст с белым >= 5:1) ----------

export const CLASS_ACCENTS: Record<string, string> = {
  druid: '#3E6B48',
  barbarian: '#8C2F2F',
  bard: '#7A3E8C',
  cleric: '#A07B22',
  fighter: '#4B5D6B',
  ranger: '#3F6B5B',
  rogue: '#3A3A3A',
  alchemist: '#4F6D4A',
  oracle: '#8A6338',
  wizard: '#2F4E8C',
  sorcerer: '#8C3F6B',
  witch: '#4E2F6B',
  monk: '#A8642E',
  champion: '#2F6B8C',
  swashbuckler: '#8E3B46',
  magus: '#46447A',
  investigator: '#5A5268',
  kineticist: '#2F6B6B',
  psychic: '#5C3B7E',
  thaumaturge: '#6E4B2F',
  summoner: '#3C5E78',
  gunslinger: '#594D43',
  inventor: '#6A5A3A',
  animist: '#35635B',
  exemplar: '#8B5B29',
  commander: '#3E4F6E',
  guardian: '#4A5860',
  necromancer: '#4E3E59',
};

const DEFAULT_ACCENT = '#3E564B';

export const CARD_GROUP_ORDER: readonly CardGroup[] = ['З', 'И', 'Ф', 'Ч', 'Д', 'С'];

export const CARD_GROUP_TITLES: Record<CardGroup, string> = {
  З: 'Заклинания',
  И: 'Импульсы',
  Ф: 'Спутник',
  Ч: 'Черты и способности',
  Д: 'Действия',
  С: 'Снаряжение',
};

export const CARD_GROUP_LEGEND: Record<CardGroup, string> = {
  З: 'заклинания',
  И: 'импульсы',
  Ф: 'спутник',
  Ч: 'черты и способности',
  Д: 'действия',
  С: 'снаряжение',
};

const TRACKER_PRI: Record<TrackerCategory, number> = {
  hero: 0,
  focus: 1,
  slot: 2,
  class: 3,
  cons: 4,
};

// ---------- Фильтры и карты правил для «Новичков» / «Смешариков» ----------

/** Шаблонные особенности класса без собственной активной механики (в «Смешариках» без карточек). */
const SMESHARIKI_SKIP_CLASSFEATURES = new Set([
  'spellbook',
  'divine-font',
  'arcane-bond',
  'weapon-specialization',
  'greater-weapon-specialization',
  'lightning-reflexes',
  'great-fortitude',
  'iron-will',
  'resolve',
  'juggernaut',
  'evasion',
  'alertness',
  'incredible-senses',
  'deity-cleric',
  'doctrine',
  'druidic-order',
  'hunters-edge',
  'hybrid-study',
  'patron',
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
  'anathema-druid',
  'anathema-champion',
  'anathema-barbarian',
  'impulse-junction',
  'kinetic-aura',
  'base-kinesis',
  'channel-elements',
  'first-doctrine',
  'second-doctrine',
  'third-doctrine',
  'fourth-doctrine',
  'fifth-doctrine',
  'final-doctrine',
  'first-doctrine-warpriest',
  'second-doctrine-warpriest',
  'third-doctrine-warpriest',
  'fourth-doctrine-warpriest',
  'fifth-doctrine-warpriest',
  'final-doctrine-warpriest',
  'first-doctrine-cloistered-cleric',
  'second-doctrine-cloistered-cleric',
  'third-doctrine-cloistered-cleric',
  'fourth-doctrine-cloistered-cleric',
  'fifth-doctrine-cloistered-cleric',
  'final-doctrine-cloistered-cleric',
]);

function isBoilerplateClassFeature(slug: string): boolean {
  if (!slug) return false;
  if (SMESHARIKI_SKIP_CLASSFEATURES.has(slug)) return true;
  if (/(?:-spellcasting|-expertise|-mastery|-legend|-weapon-specialization)$/.test(slug)) return true;
  if (/^(?:first|second|third|fourth|fifth|final)-doctrine/.test(slug)) return true;
  return false;
}

/** Базовые черты, которые явно модифицируют конкретное базовое действие (оставляем это действие в «Смешариках»). */
const FEAT_MODIFIES_ACTION: Record<string, string[]> = {
  'titan-wrestler': ['trip', 'grapple', 'shove', 'disarm'],
  'intimidating-glare': ['demoralize'],
  'intimidating-prowess': ['demoralize'],
  'battle-cry': ['demoralize'],
  'terrified-retreat': ['demoralize'],
  'cooperative-nature': ['aid'],
  'cooperative-soul': ['aid'],
  'distracting-feint': ['feint'],
  'goading-feint': ['feint'],
  'overextending-feint': ['feint'],
  'tumbling-opportunist': ['tumble-through'],
  'tumble-behind': ['tumble-through'],
  'aggressive-block': ['raise-a-shield'],
  'quick-shield-block': ['raise-a-shield'],
  'shield-warden': ['raise-a-shield'],
  'magic-hands': ['treat-wounds'],
  'continual-recovery': ['treat-wounds'],
  'ward-medic': ['treat-wounds'],
  'risky-surgery': ['treat-wounds'],
  'forensic-medicine-methodology': ['treat-wounds'],
  'medic-dedication': ['treat-wounds'],
  'assurance': [],
  'swift-sneak': ['sneak'],
  'foil-senses': ['hide', 'sneak'],
  'lengthy-diversion': ['create-a-diversion'],
  'confabulator': ['create-a-diversion'],
  'quick-repair': ['repair'],
  'crafters-appraisal': ['recall-knowledge'],
  'dubious-knowledge': ['recall-knowledge'],
  'unmistakable-lore': ['recall-knowledge'],
};

const SKILL_INVESTED_FEATS: Record<string, string> = {
  'cat-fall': 'acrobatics',
  'kip-up': 'acrobatics',
  'tumbling-opportunist': 'acrobatics',
  'titan-wrestler': 'athletics',
  'quick-jump': 'athletics',
  'powerful-leap': 'athletics',
  'combat-climber': 'athletics',
  'dirty-trick': 'thievery',
  'pickpocket': 'thievery',
  'battle-medicine': 'medicine',
  'continual-recovery': 'medicine',
  'ward-medic': 'medicine',
  'magic-hands': 'medicine',
  'risky-surgery': 'medicine',
  'medic-dedication': 'medicine',
  'intimidating-glare': 'intimidation',
  'intimidating-prowess': 'intimidation',
  'battle-cry': 'intimidation',
  'bon-mot': 'diplomacy',
  'group-impression': 'diplomacy',
  'evangelize': 'diplomacy',
  'fascinating-performance': 'performance',
  'virtuosic-performer': 'performance',
  'impressive-performance': 'performance',
  'quick-repair': 'crafting',
  'magical-crafting': 'crafting',
  'alchemical-crafting': 'crafting',
  'snare-crafting': 'crafting',
  'recognize-spell': 'arcana',
  'quick-identification': 'arcana',
  'arcane-sense': 'arcana',
  'natural-medicine': 'nature',
  'train-animal': 'nature',
  'student-of-the-canon': 'religion',
  'oddity-identification': 'occultism',
  'streetwise': 'society',
  'multilingual': 'society',
  'forager': 'survival',
  'survey-wildlife': 'survival',
  'swift-sneak': 'stealth',
  'quiet-allies': 'stealth',
  'charming-liar': 'deception',
  'lengthy-diversion': 'deception',
};

const KNOWLEDGE_SKILL_SLUGS = new Set(['arcana', 'nature', 'occultism', 'religion', 'society']);

const TOOLKIT_PREFIXES = {
  healers: ['healers-toolkit', 'healers-tools'],
  thieves: ['thieves-toolkit', 'thieves-tools'],
  repair: ['repair-toolkit', 'repair-kit'],
  alchemists: ['alchemists-toolkit', 'alchemists-tools'],
} as const;

const CONSUMABLE_SIMPLE_CATS = new Set(['potion', 'elixir', 'scroll', 'wand', 'ammo', 'oil']);
const CONSUMABLE_CARD_CATS = new Set(['bomb', 'talisman', 'snare', 'catalyst', 'mutagen', 'poison', 'fulu', 'gadget']);

const ADVENTURING_SLUGS = new Set([
  'backpack', 'bedroll', 'chalk', 'flint-and-steel', 'rope', 'rations', 'torch', 'waterskin',
  'soap', 'mirror', 'compass', 'crowbar', 'grappling-hook', 'lantern-hooded', 'lantern-bullseye',
  'oil-pint', 'oil-1-pint', 'piton', 'sack', 'signal-whistle', 'tent-pup', 'writing-set', 'material-component-pouch',
  'spellbook-blank', 'religious-symbol-wooden', 'religious-symbol-silver', 'sheath', 'belt-pouch',
  'bandolier', 'adventurers-pack', 'candle', 'caltrops', 'manacles-simple', 'spyglass', 'clothing-explorers',
  'clothing-ordinary', 'clothing-winter', 'mug', 'cookware', 'climbing-kit', 'disguise-kit', 'musical-instrument-handheld',
]);

// ---------- Вспомогательные функции ----------

function normRu(s: string): string {
  return s.replace(/Ё/g, 'Е').replace(/ё/g, 'е').toLowerCase();
}

function toRank(r: number | null | undefined): ProficiencyRank {
  if (typeof r !== 'number' || !Number.isFinite(r)) return 0;
  return Math.max(0, Math.min(4, Math.trunc(r))) as ProficiencyRank;
}

function hasToolkit(items: PdfRawItem[], prefixes: readonly string[]): boolean {
  return items.some((it) => {
    const slug = it.slug.toLowerCase();
    return prefixes.some((p) => slug === p || slug.startsWith(`${p}-`));
  });
}

function isToolkitItem(item: PdfRawItem): boolean {
  const s = item.slug.toLowerCase();
  if (s.includes('toolkit') || s.includes('-tools')) return true;
  return Object.values(TOOLKIT_PREFIXES).some((list) => list.some((p) => s === p || s.startsWith(`${p}-`)));
}

function isAdventuringMisc(item: PdfRawItem): boolean {
  if (item.type === 'backpack' || item.type === 'treasure' || item.type === 'kit') return true;
  if (ADVENTURING_SLUGS.has(item.slug.toLowerCase())) return true;
  const specialTraits = new Set(['magical', 'invested', 'alchemical', 'bomb', 'poison', 'potion', 'elixir', 'scroll', 'wand', 'talisman', 'snare', 'gadget', 'fulu']);
  const hasSpecialTrait = item.traits.some((t) => specialTraits.has(t.slug));
  if (item.type === 'consumable') {
    if (item.physical?.consumable?.embeddedSpell) return false;
    if (item.level === 0 && !hasSpecialTrait && !item.actionCost) return true;
    return false;
  }
  if (item.type !== 'equipment') return false;
  if (item.level === 0 && !item.actionCost && !item.frequency && !hasSpecialTrait) {
    return true;
  }
  return false;
}

/** Аккуратно форматирует формулу урона/лечения заклинания без дублирования типа урона. */
function formatSpellDamage(
  rawFormula: string,
  damageTypes: string[],
  healing: boolean,
  ctx: FoundryTextContext,
): string {
  // Раскрываем [type] внутри формулы, если они остались
  const cleaned = rawFormula
    .replace(/\[([^\]]+)\]/g, (_, inner: string) => {
      const parts = inner
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
        .map((s) => ctx.damage[s] ?? s);
      return parts.length ? ` ${parts.join(' ')}` : '';
    })
    .replace(/\s+/g, ' ')
    .trim();

  if (healing) {
    const noHealWord = cleaned.replace(/\s+(?:исцеление|healing)\b/gi, '').trim();
    return /\bОЗ\b/i.test(noHealWord) ? noHealWord : `${noHealWord} ОЗ`;
  }

  const lowerFormula = cleaned.toLowerCase();
  const missingTypes: string[] = [];
  for (const t of damageTypes) {
    const ru = (ctx.damage[t] ?? t).trim();
    if (!ru) continue;
    const ruLow = ru.toLowerCase();
    if (!lowerFormula.includes(ruLow) && !missingTypes.some((m) => m.toLowerCase() === ruLow)) {
      missingTypes.push(ru);
    }
  }
  return missingTypes.length ? `${cleaned} ${missingTypes.join(' ')}` : cleaned;
}

/** Сокращает название расходника для трекера без обрывка вида «ПРОТИВОЯДИЕ (СРЕ…». */
function formatTrackerConsumableLabel(name: string): string {
  let clean = name.trim();
  if (clean.length > 16) {
    clean = clean
      .replace(/\s*\((Малое|Малый|Малая|Среднее|Средний|Средняя|Большое|Большой|Большая|Меньшее|Меньший|Высшее|Высший)\)\s*$/i, (_, t: string) => ` (${t[0]?.toUpperCase()}.)`)
      .replace(/\s*\[(Малое|Малый|Малая|Среднее|Средний|Средняя|Большое|Большой|Большая|Меньшее|Меньший|Высшее|Высший)\]\s*$/i, (_, t: string) => ` [${t[0]?.toUpperCase()}.]`)
      .trim();
  }
  if (clean.length > 18) {
    clean = clean.replace(/\s*[\[(][^\])]+[\])]\s*$/g, '').trim();
  }
  if (clean.length > 18) {
    clean = `${clean.slice(0, 16).trimEnd()}…`;
  }
  return clean.toUpperCase();
}

function locationLabel(item: PdfRawItem): string {
  const phys = item.physical;
  if (!phys) return '—';
  if (phys.carry === 'dropped') return 'брошен';
  if (phys.carry === 'stowed') return phys.containerName ? 'рюкзак' : 'убран';
  if (phys.carry === 'held') return phys.hands >= 2 ? 'в 2 руках' : 'в руке';
  if (item.type === 'armor') return phys.equipped ? 'надет' : 'при себе';
  if (item.type === 'backpack') return 'спина';
  if (item.type === 'consumable') return 'пояс';
  return phys.inSlot || phys.equipped ? 'надет' : 'при себе';
}

function extractShortMap(variants: string[], fallbackMod: number, agile = false): string {
  const nums: number[] = [];
  for (const v of variants.slice(0, 3)) {
    const m = /([+-−]\d+)/.exec(v);
    if (m?.[1]) nums.push(Number(m[1].replace('−', '-')));
  }
  if (nums.length >= 3) {
    return `${signedPdf(nums[0]!)} [${signedPdf(nums[1]!)}/${signedPdf(nums[2]!)}]`;
  }
  const step = agile ? 4 : 5;
  return `${signedPdf(fallbackMod)} [${signedPdf(fallbackMod - step)}/${signedPdf(fallbackMod - step * 2)}]`;
}

function formatMap(mod: number, agile = false): string {
  const step = agile ? 4 : 5;
  return `${signedPdf(mod)} [${signedPdf(mod - step)}/${signedPdf(mod - step * 2)}]`;
}

/** Извлекает первую формулу @Damage[...] из описания предмета (например, зелья лечения). */
function extractDamageOrHealFromHtml(html: string, ctx: FoundryTextContext): string | null {
  const m = /@Damage\[((?:[^[\]]|\[[^[\]]*\])*)\]/i.exec(html);
  if (!m?.[1]) return null;
  const main = m[1].split('|')[0] ?? '';
  const dice = main.replace(/\[[^\]]*\]/g, '').replace(/^[()]+|[()]+$/g, '').trim();
  const types = [...main.matchAll(/\[([^\]]+)\]/g)]
    .flatMap((x) => (x[1] ?? '').split(','))
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (!dice) return null;
  if (types.includes('healing')) return `${dice} ОЗ`;
  const typeText = types.map((t) => ctx.damage[t] ?? t).filter(Boolean).join(' ');
  return typeText ? `${dice} ${typeText}` : dice;
}

/**
 * Присваивает коды карточкам (З1, И1, Ф1, Ч1, Д1, С1...) по правилам стиля:
 * - Если в группе Д 1 или 2 карточки — они автоматически переводятся в Ч.
 * - З и Ф сортируются по (sortRank, ru); И, Ч, Д, С — по русскому алфавиту (ё = е).
 */
export function assignCardCodes(rawCards: PdfReferenceCard[]): {
  groups: Record<CardGroup, PdfReferenceCard[]>;
  codes: Record<string, string>;
  presentGroups: CardGroup[];
} {
  const groups: Record<CardGroup, PdfReferenceCard[]> = { З: [], И: [], Ф: [], Ч: [], Д: [], С: [] };
  const dCount = rawCards.filter((c) => c.group === 'Д').length;
  const mergeD = dCount > 0 && dCount <= 2;

  for (const card of rawCards) {
    const g: CardGroup = mergeD && card.group === 'Д' ? 'Ч' : card.group;
    groups[g].push(g === card.group ? card : { ...card, group: g });
  }

  groups['З'].sort((a, b) => (a.sortRank ?? 0) - (b.sortRank ?? 0) || normRu(a.ru).localeCompare(normRu(b.ru), 'ru'));
  groups['Ф'].sort((a, b) => (a.sortRank ?? 2) - (b.sortRank ?? 2) || normRu(a.ru).localeCompare(normRu(b.ru), 'ru'));
  for (const g of ['И', 'Ч', 'Д', 'С'] as const) {
    groups[g].sort((a, b) => normRu(a.ru).localeCompare(normRu(b.ru), 'ru'));
  }

  const codes: Record<string, string> = {};
  const presentGroups: CardGroup[] = [];
  for (const g of CARD_GROUP_ORDER) {
    if (groups[g].length > 0) {
      presentGroups.push(g);
      groups[g].forEach((c, idx) => {
        codes[c.key] = `${g}${idx + 1}`;
      });
    }
  }
  return { groups, codes, presentGroups };
}

function makeStrikeRow(
  strike: StrikeView,
  item: PdfRawItem | undefined,
  cardKey: string | null,
): PdfActionRow {
  const isAgile = strike.traits.some((t) => t.slug === 'agile');
  const check = extractShortMap(strike.variants, 0, isAgile);
  const rangeParts: string[] = [];
  if (strike.melee) {
    const reachTrait = strike.traits.find((t) => t.slug === 'reach');
    rangeParts.push(reachTrait ? 'досягаемость 10 фт (2 кл.)' : 'вплотную');
  }
  if (strike.range && strike.range > 0) {
    const sq = Math.floor(strike.range / 5);
    const prefix = strike.melee ? 'метнуть ' : 'шаг ';
    rangeParts.push(sq > 0 ? `${prefix}${strike.range} фт (${sq} кл.)` : `${prefix}${strike.range} фт`);
  }
  const rangeAndTargets = rangeParts.join(' или ') || 'вплотную';

  const effParts: string[] = [];
  if (strike.damage) effParts.push(strike.damage);
  const traitLabels = strike.traits
    .filter((t) => !t.slug.startsWith('range-'))
    .map((t) => t.label.toLowerCase());
  if (traitLabels.length) effParts.push(traitLabels.join(', '));
  const reload = item?.physical?.weapon?.reload;
  if (reload && reload !== '0') effParts.push(`перезарядка ${reload}`);
  const labelLower = strike.label.toLowerCase();
  const runes =
    item?.physical?.weapon?.runes?.filter(
      (r) => !/^\+\d+$/.test(r) && !r.includes('разящ') && !labelLower.includes(r.toLowerCase()),
    ) ?? [];
  if (runes.length) effParts.push(`руны: ${runes.join(', ')}`);
  if (item?.physical?.weapon?.material) effParts.push(item.physical.weapon.material.toLowerCase());
  if (strike.effects.length) effParts.push(strike.effects.join(', '));

  return {
    cost: '1',
    name: strike.label,
    kind: 'удар',
    rangeAndTargets,
    check,
    effect: effParts.join('; ') || '—',
    cardKey,
  };
}

function buildFourthCell(snapshot: PdfActorSnapshot): PdfSheetData['stats']['fourthCell'] {
  const { sheet, classSlug } = snapshot;
  // У заклинателя — основная запись колдовства (атака / КС)
  const primarySpell =
    sheet.spellcasting.entries.find((e) => (e.category === 'prepared' || e.category === 'spontaneous') && !e.font && e.dc !== null) ??
    sheet.spellcasting.entries.find((e) => e.dc !== null);
  if (primarySpell && primarySpell.dc !== null) {
    const atk = primarySpell.attack !== null ? signedPdf(primarySpell.attack) : '—';
    return {
      label: 'ЗАКЛИНАНИЯ',
      value: `${atk} / КС ${primarySpell.dc}`,
      note: primarySpell.tradition ? primarySpell.tradition.toLowerCase() : '',
    };
  }
  // Немагические классы — главное число класса
  const lvl = sheet.level;
  if (classSlug === 'rogue') {
    const dice = lvl >= 17 ? '4d6' : lvl >= 11 ? '3d6' : lvl >= 5 ? '2d6' : '1d6';
    return { label: 'СКРЫТАЯ АТАКА', value: `+${dice}`, note: 'точный урон' };
  }
  if (classSlug === 'swashbuckler') {
    const bonus = lvl >= 17 ? 6 : lvl >= 13 ? 5 : lvl >= 9 ? 4 : lvl >= 5 ? 3 : 2;
    return { label: 'ТОЧНЫЙ УДАР', value: `+${bonus} / ${bonus}d6`, note: 'финишер' };
  }
  if (classSlug === 'kineticist') {
    const kdc = sheet.classDCs[0]?.dc;
    const kat = sheet.classDCs[0]?.value;
    return {
      label: 'ИМПУЛЬСЫ',
      value: kat !== undefined && kdc ? `${signedPdf(kat)} / КС ${kdc}` : kdc ? `КС ${kdc}` : '—',
      note: 'атака / КС',
    };
  }
  if (classSlug === 'ranger' && snapshot.items.some((i) => i.slug === 'precision')) {
    const dice = lvl >= 19 ? '3d8' : lvl >= 11 ? '2d8' : '1d8';
    return { label: 'МЕТКОСТЬ', value: `+${dice}`, note: 'по добыче' };
  }
  if (classSlug === 'alchemist' && sheet.crafting?.alchemist) {
    return {
      label: 'СКЛЯНКИ',
      value: `${sheet.crafting.alchemist.vials.max}`,
      note: `продв.: ${sheet.crafting.alchemist.advancedAlchemy.max}`,
    };
  }
  if (classSlug === 'barbarian') {
    return { label: 'ЯРОСТЬ', value: '+2 урона', note: '−1 к КБ' };
  }
  if (sheet.initiative) {
    return {
      label: 'ИНИЦИАТИВА',
      value: signedPdf(sheet.initiative.value),
      note: sheet.initiative.label.toLowerCase(),
    };
  }
  return { label: 'УРОВЕНЬ', value: String(lvl), note: '' };
}

function buildProficiencies(sheet: SheetView): [PdfInfoLine, PdfInfoLine] {
  const formatGroup = (group: 'attack' | 'defense', empty: string): string => {
    const entries = sheet.proficiencies.filter((p) => p.group === group && p.rank > 0);
    if (!entries.length) return empty;
    const byRank = new Map<number, { rankLabel: string; labels: string[] }>();
    for (const e of entries) {
      const bucket = byRank.get(e.rank) ?? { rankLabel: e.rankLabel.toLowerCase(), labels: [] };
      const cleanLabel = e.label.toLowerCase();
      if (!bucket.labels.includes(cleanLabel)) bucket.labels.push(cleanLabel);
      byRank.set(e.rank, bucket);
    }
    return [...byRank.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([, b]) => `${b.labels.join(', ')} — ${b.rankLabel}`)
      .join('; ');
  };
  return [
    { label: 'Оружие:', value: formatGroup('attack', 'безоружные атаки — обучен') },
    { label: 'Доспехи:', value: formatGroup('defense', 'без доспеха — обучен') },
  ];
}

function buildSpellCard(
  item: PdfRawItem,
  cardKey: string,
  sortRank: number,
  spellAtk: number | null,
  spellDc: number | null,
  ctx: FoundryTextContext,
): PdfReferenceCard {
  const sp = item.spell!;
  const levelLabel = sp.isCantrip
    ? `ЧАРЫ ${sp.baseRank}`
    : sp.isFocus
      ? `ФОКУС ${sp.baseRank}`
      : sp.isRitual
        ? `РИТУАЛ ${sp.baseRank}`
        : `ЗАКЛИНАНИЕ ${sp.baseRank}`;

  const metaParts: string[] = [];
  if (sp.traditions.length) metaParts.push(`<b>Обычаи:</b> ${sp.traditions.join(', ')}`);
  if (sp.range) metaParts.push(`<b>Дистанция:</b> ${formatDistanceFeet(sp.range)}`);
  if (sp.area) metaParts.push(`<b>Область:</b> ${formatDistanceFeet(sp.area)}`);
  if (sp.target) metaParts.push(`<b>Цели:</b> ${sp.target}`);
  if (sp.defense?.saveLabel) {
    metaParts.push(`<b>Защита:</b> ${sp.defense.basic ? 'простой спасбросок ' : 'спасбросок '}${sp.defense.saveLabel}`);
  } else if (sp.defense?.passive === 'ac') {
    metaParts.push('<b>Защита:</b> КБ');
  }
  if (sp.duration || sp.sustained) {
    const dur = [sp.sustained ? 'поддерживаемое' : null, sp.duration].filter(Boolean).join(', ');
    metaParts.push(`<b>Длительность:</b> ${dur}`);
  }
  if (item.requirements) metaParts.push(`<b>Требования:</b> ${item.requirements}`);
  if (item.cost) metaParts.push(`<b>Цена:</b> ${item.cost}`);

  const paragraphs: string[] = [];
  if (metaParts.length) paragraphs.push(metaParts.join('; '));
  paragraphs.push(...cleanFoundryDescription(item.descriptionHtml, ctx));

  const charParts: string[] = [];
  if ((sp.isCantrip || sp.isFocus || sp.castRank > sp.baseRank) && sp.castRank > sp.baseRank) {
    charParts.push(`усилено до ${sp.castRank}-го ранга`);
  }
  const isAttack = item.traits.some((t) => t.slug === 'attack') || sp.defense?.passive === 'ac';
  if (isAttack && spellAtk !== null) {
    charParts.push(`атака ${formatMap(spellAtk)}`);
  }
  if (sp.defense?.saveLabel && spellDc !== null) {
    charParts.push(`${sp.defense.saveLabel} КС ${spellDc}`);
  }
  if (sp.damageFormula) {
    const formatted = formatSpellDamage(sp.damageFormula, sp.damageTypes, sp.healing, ctx);
    charParts.push(sp.healing ? `лечение ${formatted}` : `урон ${formatted}`);
  }

  return {
    key: cardKey,
    group: 'З',
    ru: item.name,
    en: item.nameEn && item.nameEn !== item.name ? item.nameEn : undefined,
    act: item.actionCost,
    sortRank,
    levelLabel,
    traits: item.traits.map((t) => t.label.toLowerCase()),
    paragraphs,
    characterNumbers: charParts.length ? `${charParts.join('; ')}.` : undefined,
  };
}

function buildEmbeddedSpellCard(
  emb: NonNullable<NonNullable<PdfRawItem['physical']>['consumable']>['embeddedSpell'] & object,
  cardKey: string,
  spellAtk: number | null,
  spellDc: number | null,
  ctx: FoundryTextContext,
): PdfReferenceCard {
  const metaParts: string[] = [];
  if (emb.range) metaParts.push(`<b>Дистанция:</b> ${formatDistanceFeet(emb.range)}`);
  if (emb.area) metaParts.push(`<b>Область:</b> ${formatDistanceFeet(emb.area)}`);
  if (emb.target) metaParts.push(`<b>Цели:</b> ${emb.target}`);
  if (emb.defense?.saveLabel) {
    metaParts.push(`<b>Защита:</b> ${emb.defense.basic ? 'простой спасбросок ' : 'спасбросок '}${emb.defense.saveLabel}`);
  }
  if (emb.duration || emb.sustained) {
    const dur = [emb.sustained ? 'поддерживаемое' : null, emb.duration].filter(Boolean).join(', ');
    metaParts.push(`<b>Длительность:</b> ${dur}`);
  }
  const paragraphs: string[] = [];
  if (metaParts.length) paragraphs.push(metaParts.join('; '));
  paragraphs.push(...cleanFoundryDescription(emb.descriptionHtml, ctx));

  const charParts: string[] = [];
  if (emb.rank > emb.baseRank) charParts.push(`усилено до ${emb.rank}-го ранга`);
  const isAttack = emb.traits.some((t) => t.slug === 'attack') || emb.defense?.passive === 'ac';
  if (isAttack && spellAtk !== null) charParts.push(`атака ${formatMap(spellAtk)}`);
  if (emb.defense?.saveLabel && spellDc !== null) charParts.push(`${emb.defense.saveLabel} КС ${spellDc}`);
  if (emb.damageFormula) {
    const formatted = formatSpellDamage(emb.damageFormula, emb.damageTypes, emb.healing, ctx);
    charParts.push(emb.healing ? `лечение ${formatted}` : `урон ${formatted}`);
  }

  return {
    key: cardKey,
    group: 'З',
    ru: emb.name,
    en: emb.nameEn && emb.nameEn !== emb.name ? emb.nameEn : undefined,
    act: emb.actionCost,
    sortRank: emb.rank,
    levelLabel: `ЗАКЛИНАНИЕ ${emb.baseRank}`,
    traits: emb.traits.map((t) => t.label.toLowerCase()),
    paragraphs,
    characterNumbers: charParts.length ? `${charParts.join('; ')}.` : undefined,
  };
}

function buildItemMetaLine(item: PdfRawItem): string | null {
  const parts: string[] = [];
  if (item.trigger) parts.push(`<b>Триггер:</b> ${item.trigger}`);
  if (item.requirements) parts.push(`<b>Требования:</b> ${item.requirements}`);
  if (item.frequency) parts.push(`<b>Частота:</b> ${item.frequency}`);
  if (item.cost) parts.push(`<b>Цена:</b> ${item.cost}`);
  const phys = item.physical;
  if (phys?.weapon) {
    const w = phys.weapon;
    if (w.damageDice && w.damageDie) {
      parts.push(`<b>Урон:</b> ${w.damageDice}${w.damageDie}${w.damageTypeLabel ? ` ${w.damageTypeLabel.toLowerCase()}` : ''}`);
    }
    if (w.groupLabel) parts.push(`<b>Группа:</b> ${w.groupLabel}`);
    if (w.range) parts.push(`<b>Дистанция:</b> ${formatDistanceFeet(`${w.range} фт`)}`);
    if (w.reload) parts.push(`<b>Перезарядка:</b> ${w.reload}`);
    if (w.runes.length) parts.push(`<b>Руны:</b> ${w.runes.join(', ')}`);
    if (w.material) parts.push(`<b>Материал:</b> ${w.material}`);
  } else if (phys?.armor) {
    const a = phys.armor;
    parts.push(`<b>Бонус КБ:</b> ${signedPdf(a.acBonus)}`);
    if (a.dexCap !== null) parts.push(`<b>Предел Лвк:</b> ${signedPdf(a.dexCap)}`);
    if (a.checkPenalty) parts.push(`<b>Штраф проверок:</b> ${signedPdf(a.checkPenalty)}`);
    if (a.speedPenalty) parts.push(`<b>Штраф скорости:</b> ${a.speedPenalty} фт`);
    if (a.runes.length) parts.push(`<b>Руны:</b> ${a.runes.join(', ')}`);
    if (a.material) parts.push(`<b>Материал:</b> ${a.material}`);
  } else if (phys?.shield) {
    const s = phys.shield;
    parts.push(`<b>КБ:</b> ${signedPdf(s.acBonus)}`);
    parts.push(`<b>Твёрдость:</b> ${s.hardness}`);
    parts.push(`<b>ОЗ:</b> ${s.hpMax} (порог поломки ${s.brokenThreshold})`);
  }
  return parts.length ? parts.join('; ') : null;
}

function buildBasicActionDryEffect(slug: string, doc: PdfBasicActionDoc): string {
  const parts: string[] = [];
  if (doc.trigger) parts.push(`триггер: ${doc.trigger}`);
  if (doc.requirements) parts.push(`треб.: ${doc.requirements}`);
  if (doc.frequency) parts.push(doc.frequency);
  const traits = doc.traits.map((t) => t.label.toLowerCase());
  if (traits.length) parts.push(traits.join(', '));
  if (!parts.length) {
    if (slug === 'raise-a-shield') return 'бонус КБ щита до начала след. хода';
    if (slug === 'aid') return 'бонус обстоятельства союзнику к проверке';
  }
  return parts.join('; ') || '—';
}

function buildCompanionSection(
  comp: PdfCompanionSnapshot,
  cards: PdfReferenceCard[],
  cardKeys: Set<string>,
  ctx: FoundryTextContext,
  basicActions: Record<string, PdfBasicActionDoc>,
): PdfCompanionData {
  const s = comp.sheet;
  const maxHp = s.hp?.max ?? 0;
  const ac = s.ac?.value ?? 10;
  const fort = s.saves.find((x) => x.slug === 'fortitude')?.value ?? 0;
  const ref = s.saves.find((x) => x.slug === 'reflex')?.value ?? 0;
  const will = s.saves.find((x) => x.slug === 'will')?.value ?? 0;
  const perc = s.perception?.value ?? 0;
  const speed = s.speeds[0]?.value ?? 25;
  const acrob = s.skills.find((x) => x.slug === 'acrobatics')?.value ?? 0;
  const stealth = s.skills.find((x) => x.slug === 'stealth')?.value ?? 0;
  const athl = s.skills.find((x) => x.slug === 'athletics')?.value ?? 0;

  const isFamiliar = comp.kind === 'familiar';

  // Карточка общего правила спутника / команды животному
  const ruleKey = isFamiliar ? 'companion-familiar-rule' : `companion-rule-${comp.id}`;
  if (!cardKeys.has(ruleKey)) {
    cardKeys.add(ruleKey);
    const cmdDoc = basicActions['command-an-animal'];
    const ruleParagraphs = isFamiliar
      ? [
          'За [[ACT:1]] Команда животному фамильяр получает 2 действия в ваш ход. Не может совершать Удары. ОЗ = 5 × уровень хозяина.',
          ...(cmdDoc ? cleanFoundryDescription(cmdDoc.descriptionHtml, ctx).slice(0, 3) : []),
        ]
      : [
          comp.sharedHp
            ? 'Эйдолон делит единый запас ОЗ с хозяином. В бою можно использовать [[ACT:1]] Действовать вместе (вы и эйдолон действуете в один ход).'
            : 'За [[ACT:1]] Команда животному спутник получает 2 действия в ваш ход.',
          ...(cmdDoc ? cleanFoundryDescription(cmdDoc.descriptionHtml, ctx).slice(0, 3) : []),
        ];
    cards.push({
      key: ruleKey,
      group: 'Ф',
      ru: isFamiliar ? 'Фамильяр' : `${comp.kindLabel}: ${s.name}`,
      en: isFamiliar ? 'Familiar' : undefined,
      sortRank: 0,
      traits: isFamiliar ? ['миньон'] : ['миньон', comp.kindLabel.toLowerCase()],
      paragraphs: ruleParagraphs,
    });
  }

  // Способности спутника (пропускаем чисто технические заглушки и пустые повышения характеристик без описания)
  const abilityItems = comp.items.filter((it) => {
    if (it.type !== 'action' && it.type !== 'feat') return false;
    if (it.name === 'Единое здоровье Призывателя') return false;
    const cleaned = cleanFoundryDescription(it.descriptionHtml, ctx);
    const meta = buildItemMetaLine(it);
    return cleaned.length > 0 || Boolean(meta);
  });
  const shortFamiliarAbilities: PdfRawItem[] = [];
  const longAbilities: PdfRawItem[] = [];
  for (const ab of abilityItems) {
    const cleaned = cleanFoundryDescription(ab.descriptionHtml, ctx);
    const plainLen = cleaned.join(' ').replace(/<[^>]+>/g, '').length;
    const hasDegrees = /Критический успех|Провал/i.test(cleaned.join(' '));
    const isShort = isFamiliar && plainLen <= 320 && !hasDegrees && !ab.trigger && !ab.frequency;
    if (isShort) shortFamiliarAbilities.push(ab);
    else longAbilities.push(ab);
  }

  const abilityPlates: PdfInlinePlateItem[] = [];
  if (shortFamiliarAbilities.length > 0) {
    const mergedKey = 'familiar-abilities';
    if (!cardKeys.has(mergedKey)) {
      cardKeys.add(mergedKey);
      const paragraphs = shortFamiliarAbilities.map((ab) => {
        const icon = ab.actionCost ? `[[ACT:${ab.actionCost}]] ` : '';
        const enPart = ab.nameEn && ab.nameEn !== ab.name ? ` [${ab.nameEn}]` : '';
        const body = cleanFoundryDescription(ab.descriptionHtml, ctx).join(' ');
        return `${icon}<b>${ab.name}${enPart}:</b> ${body}`;
      });
      cards.push({
        key: mergedKey,
        group: 'Ф',
        ru: 'Способности фамильяра',
        en: 'Familiar Abilities',
        sortRank: 1,
        traits: [],
        paragraphs,
        characterNumbers: `выбрано: ${shortFamiliarAbilities.map((a) => a.name).join(', ')}.`,
      });
    }
    for (const ab of shortFamiliarAbilities) {
      abilityPlates.push({ text: ab.name, cardKey: mergedKey });
    }
  }

  for (const ab of longAbilities) {
    const abKey = `comp-ab-${ab.slug || ab.id}`;
    if (!cardKeys.has(abKey)) {
      cardKeys.add(abKey);
      const meta = buildItemMetaLine(ab);
      const body = cleanFoundryDescription(ab.descriptionHtml, ctx);
      cards.push({
        key: abKey,
        group: 'Ф',
        ru: ab.name,
        en: ab.nameEn && ab.nameEn !== ab.name ? ab.nameEn : undefined,
        act: ab.actionCost,
        sortRank: 2,
        traits: ab.traits.map((t) => t.label.toLowerCase()),
        paragraphs: [...(meta ? [meta] : []), ...body],
      });
    }
    abilityPlates.push({ text: ab.name, cardKey: abKey });
  }

  const lines: PdfInfoLine[] = [];
  const whoBits = [
    s.size,
    comp.stageLabel && comp.stageLabel !== 'Обычный' ? comp.stageLabel.toLowerCase() : null,
    s.perception?.senses?.length ? s.perception.senses.join(', ') : null,
    isFamiliar ? `прочие навыки ${signedPdf(s.level)}` : null,
  ].filter(Boolean);
  if (whoBits.length) lines.push({ label: 'Кто:', value: whoBits.join('; ') });
  lines.push({
    label: 'Команда:',
    value: [
      {
        text: comp.sharedHp
          ? '[[ACT:1]] Действовать вместе (общие ОЗ с хозяином)'
          : isFamiliar
            ? '[[ACT:1]] Команда животному — 2 действия без атак'
            : '[[ACT:1]] Команда животному — 2 действия',
        cardKey: ruleKey,
      },
    ],
  });
  if (abilityPlates.length) {
    lines.push({ label: 'Способности:', value: abilityPlates });
  }

  const strikes: PdfActionRow[] = isFamiliar
    ? []
    : s.strikes.map((st) => makeStrikeRow(st, comp.items.find((it) => it.id === st.itemId), null));

  return {
    mode: isFamiliar ? 'familiar' : 'combat',
    title: `${comp.kindLabel} — ${s.name}`,
    maxHp,
    sharedHp: comp.sharedHp,
    stats: isFamiliar
      ? [
          { label: 'КБ', value: String(ac) },
          { label: 'СТОЙК.', value: signedPdf(fort) },
          { label: 'РЕФЛЕКС', value: signedPdf(ref) },
          { label: 'ВОЛЯ', value: signedPdf(will) },
          { label: 'ВОСПР.', value: signedPdf(perc) },
          { label: 'АКРОБ.', value: signedPdf(acrob) },
          { label: 'СКРЫТН.', value: signedPdf(stealth) },
          { label: 'СКОРОСТЬ', value: `${speed} фт` },
        ]
      : [
          { label: 'КБ', value: String(ac) },
          { label: 'СТОЙК.', value: signedPdf(fort) },
          { label: 'РЕФЛЕКС', value: signedPdf(ref) },
          { label: 'ВОЛЯ', value: signedPdf(will) },
          { label: 'ВОСПР.', value: signedPdf(perc) },
          { label: 'АТЛЕТ.', value: signedPdf(athl) },
          { label: 'СКРЫТН.', value: signedPdf(stealth) },
          { label: 'СКОРОСТЬ', value: `${speed} фт` },
        ],
    lines,
    strikes,
  };
}

// ---------- Главная функция сборки PdfSheetData ----------

export function buildPdfSheetData(snapshot: PdfActorSnapshot, options: PdfExportOptions): PdfSheetData {
  const { sheet, items, basicActions, deity } = snapshot;
  const isNovichki = options.style === 'novichki';
  const ctx: FoundryTextContext = snapshot.labels;
  const accentHex = (snapshot.classSlug && CLASS_ACCENTS[snapshot.classSlug.toLowerCase()]) || DEFAULT_ACCENT;

  const cards: PdfReferenceCard[] = [];
  const cardKeys = new Set<string>();
  const addCard = (card: PdfReferenceCard): string => {
    if (!cardKeys.has(card.key)) {
      cardKeys.add(card.key);
      cards.push(card);
    }
    return card.key;
  };

  const itemsById = new Map<string, PdfRawItem>(items.map((it) => [it.id, it]));
  const featSlugs = new Set<string>(items.filter((i) => i.type === 'feat' || i.type === 'action').map((i) => i.slug.toLowerCase()));

  // Карта «какое базовое действие модифицируется какими чертами персонажа»
  const modifiedActions = new Map<string, PdfRawItem[]>();
  for (const it of items) {
    if (it.type !== 'feat') continue;
    const targets = FEAT_MODIFIES_ACTION[it.slug.toLowerCase()];
    if (!targets) continue;
    for (const actSlug of targets) {
      const list = modifiedActions.get(actSlug) ?? [];
      list.push(it);
      modifiedActions.set(actSlug, list);
    }
  }

  // --- 1. Шапка ---
  const subline: string[] = [];
  if (snapshot.ancestryName) {
    subline.push(
      snapshot.heritageName
        ? `${snapshot.ancestryName.toLowerCase()} (${snapshot.heritageName.toLowerCase()})`
        : snapshot.ancestryName.toLowerCase(),
    );
  }
  if (snapshot.backgroundName) subline.push(snapshot.backgroundName.toLowerCase());
  if (snapshot.className) subline.push(`${snapshot.className.toLowerCase()} ${sheet.level}`);
  for (const sc of snapshot.subclassNames) subline.push(sc.toLowerCase());
  if (deity) {
    if (isNovichki) {
      subline.push(`божество: ${deity.name}`);
    } else {
      const deityBits = [
        `божество: ${deity.name}`,
        deity.sanctification ? `освящение: ${deity.sanctification}` : null,
        deity.favoredWeapons.length ? `оружие: ${deity.favoredWeapons.join(', ')}` : null,
        deity.skills.length ? `навык: ${deity.skills.join(', ')}` : null,
        deity.anathema ? `анафема: ${deity.anathema.slice(0, 70)}` : null,
      ].filter(Boolean);
      subline.push(deityBits.join(', '));
    }
  }

  const header = {
    name: sheet.name,
    className: snapshot.className ?? '',
    level: sheet.level,
    subline,
    accentHex,
    fileName: makePdfFileName(sheet.name, snapshot.className, sheet.level, options.style),
  };

  // --- 2. Здоровье и сетка показателей ---
  const hasDiehard = featSlugs.has('diehard');
  const health = {
    maxHp: sheet.hp?.max ?? 1,
    dyingMax: (hasDiehard || (sheet.dying?.max ?? 4) >= 5 ? 5 : 4) as 4 | 5,
    woundedMax: 3 as const,
  };

  const baseAc = sheet.ac?.value ?? 10;
  let acNote = '';
  if (sheet.shield && sheet.shield.ac > 0) {
    acNote = `${baseAc + sheet.shield.ac} со щитом`;
  } else if (items.some((i) => i.type === 'spell' && i.slug === 'shield' && i.spell?.prepared)) {
    acNote = `${baseAc + 1} со Щитом`;
  } else if (sheet.ac?.armor && sheet.ac.armor.label === 'Без доспеха') {
    acNote = 'без доспеха';
  }

  const fortStat = sheet.saves.find((s) => s.slug === 'fortitude');
  const refStat = sheet.saves.find((s) => s.slug === 'reflex');
  const willStat = sheet.saves.find((s) => s.slug === 'will');
  const landSpeed = sheet.speeds.find((s) => s.type === 'land')?.value ?? sheet.speeds[0]?.value ?? 25;
  const extraSpeeds = sheet.speeds
    .filter((s) => s.type !== 'land' && s.value > 0)
    .map((s) => `${s.label.toLowerCase()} ${s.value}`);
  const speedNote = extraSpeeds.length
    ? `${Math.floor(landSpeed / 5)} кл.; ${extraSpeeds.join(', ')}`
    : `${Math.floor(landSpeed / 5)} кл.`;

  const classDcs = sheet.classDCs.slice(0, 2).map((d) => ({
    label: d.label.replace(/^КС класса\s*/i, '').trim().toLowerCase() || (snapshot.className?.toLowerCase() ?? 'класс'),
    value: d.dc ?? 10 + d.value,
  }));
  if (!classDcs.length) {
    classDcs.push({ label: snapshot.className?.toLowerCase() ?? 'класс', value: 10 + sheet.level });
  }

  const abilMap: Record<AbilityKey, number> = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
  for (const a of sheet.abilities) {
    if (a.slug in abilMap) abilMap[a.slug as AbilityKey] = a.mod;
  }

  const stats: PdfSheetData['stats'] = {
    ac: baseAc,
    acNote,
    perception: sheet.perception?.value ?? 0,
    perceptionRank: toRank(sheet.perception?.rank),
    speedFeet: landSpeed,
    speedNote,
    classDcs,
    saves: {
      fort: { value: fortStat?.value ?? 0, rank: toRank(fortStat?.rank), note: fortStat?.note ?? undefined },
      ref: { value: refStat?.value ?? 0, rank: toRank(refStat?.rank), note: refStat?.note ?? undefined },
      will: { value: willStat?.value ?? 0, rank: toRank(willStat?.rank), note: willStat?.note ?? undefined },
    },
    fourthCell: buildFourthCell(snapshot),
    abilities: abilMap,
  };

  // --- 3. Заклинания на сегодня + карточки группы З ---
  const cantripRank = Math.max(1, Math.ceil(Math.max(1, sheet.level) / 2));
  const primarySpellEntry =
    sheet.spellcasting.entries.find((e) => (e.category === 'prepared' || e.category === 'spontaneous') && !e.font && e.dc !== null) ??
    sheet.spellcasting.entries.find((e) => e.dc !== null) ??
    null;
  const mainSpellAtk = primarySpellEntry?.attack ?? null;
  const mainSpellDc = primarySpellEntry?.dc ?? null;

  const spellGroupsMap = new Map<string, { title: string; order: number; rows: PdfActionRow[] }>();
  const slotCountsByRank = new Map<number, number>();
  const fontCountsByRank = new Map<number, number>();
  const spellCardBySlug = new Map<string, string>();

  const pushSpellRow = (key: string, title: string, order: number, row: PdfActionRow): void => {
    const grp = spellGroupsMap.get(key) ?? { title, order, rows: [] };
    const existing = grp.rows.find(
      (r) => r.name.replace(/ ×\d+$/, '') === row.name && r.kind === row.kind && r.cardKey === row.cardKey,
    );
    if (existing) {
      const m = / ×(\d+)$/.exec(existing.name);
      existing.name = m ? existing.name.replace(/ ×\d+$/, ` ×${Number(m[1]) + 1}`) : `${existing.name} ×2`;
      return;
    }
    grp.rows.push(row);
    spellGroupsMap.set(key, grp);
  };

  for (const entry of sheet.spellcasting.entries) {
    const atk = entry.attack ?? mainSpellAtk;
    const dc = entry.dc ?? mainSpellDc;
    for (const grp of entry.groups) {
      const activeSpells = grp.spells.filter((s): s is NonNullable<typeof s> => s !== null);
      const slotMax = entry.category === 'prepared' ? grp.spells.length : (grp.uses?.max ?? 0);
      if (grp.rank > 0 && slotMax > 0 && entry.category !== 'focus' && entry.category !== 'innate' && entry.category !== 'ritual') {
        if (entry.font) {
          fontCountsByRank.set(grp.rank, (fontCountsByRank.get(grp.rank) ?? 0) + slotMax);
        } else {
          slotCountsByRank.set(grp.rank, (slotCountsByRank.get(grp.rank) ?? 0) + slotMax);
        }
      }

      for (const spView of activeSpells) {
        const raw = itemsById.get(spView.id);
        if (!raw || !raw.spell) continue;
        const sp = raw.spell;
        const sortRank = sp.isCantrip ? 0 : sp.isFocus ? 99 : spView.rank;
        const cKey = `spell-${raw.slug || raw.id}${!sp.isCantrip && !sp.isFocus && spView.rank > sp.baseRank ? `-r${spView.rank}` : ''}`;
        addCard(buildSpellCard({ ...raw, spell: { ...sp, castRank: sp.isCantrip || sp.isFocus ? Math.max(sp.baseRank, cantripRank) : spView.rank } }, cKey, sortRank, atk, dc, ctx));
        if (raw.slug) spellCardBySlug.set(raw.slug, cKey);

        // Формируем сухие факты столбца «Эффект»
        const effParts: string[] = [];
        let dmgStrLower = '';
        if (sp.damageFormula) {
          const formatted = formatSpellDamage(sp.damageFormula, sp.damageTypes, sp.healing, ctx);
          effParts.push(formatted);
          dmgStrLower = formatted.toLowerCase();
        }
        if (sp.sustained) effParts.push('поддерживаемое');
        if (sp.duration && sp.duration.toLowerCase() !== 'sustained') effParts.push(sp.duration);
        if (raw.trigger) effParts.push(`триггер: ${raw.trigger}`);
        const importantTraits = raw.traits
          .filter((t) => !['cantrip', 'focus', 'concentrate', 'manipulate'].includes(t.slug))
          .map((t) => t.label.toLowerCase())
          .filter((lbl) => !dmgStrLower.includes(lbl))
          .slice(0, 4);
        if (importantTraits.length) effParts.push(importantTraits.join(', '));

        const rangeParts: string[] = [];
        if (sp.range) rangeParts.push(formatDistanceFeet(sp.range));
        if (sp.area) rangeParts.push(formatDistanceFeet(sp.area));
        if (sp.target) rangeParts.push(sp.target);

        let checkStr = '—';
        const isAtk = spView.attack || spView.targetsAc;
        if (isAtk && atk !== null) {
          checkStr = `атака ${formatMap(atk)}`;
        } else if (sp.defense?.saveLabel && dc !== null) {
          checkStr = `${sp.defense.basic ? 'прост. ' : ''}${sp.defense.saveLabel}, КС ${dc}`;
        }

        let groupKey: string;
        let groupTitle: string;
        let groupOrder: number;
        let kind: string;

        if (sp.isCantrip) {
          groupKey = 'cantrips';
          groupTitle = `Чары — ${cantripRank}-й ранг`;
          groupOrder = 0;
          kind = 'чары';
        } else if (sp.isFocus) {
          const focusMax = sheet.spellcasting.focus?.max ?? 1;
          groupKey = 'focus';
          groupTitle = `Фокусные заклинания — 1 ОФ (запас ${focusMax})`;
          groupOrder = 99;
          kind = 'фокус';
        } else if (entry.category === 'innate') {
          groupKey = 'innate';
          groupTitle = 'Врождённые заклинания';
          groupOrder = 95;
          kind = spView.uses?.max ? `${spView.uses.max}/день` : 'врожд.';
        } else if (entry.category === 'ritual' || sp.isRitual) {
          groupKey = 'ritual';
          groupTitle = 'Ритуалы';
          groupOrder = 98;
          kind = 'ритуал';
        } else if (entry.font) {
          const cnt = fontCountsByRank.get(grp.rank) ?? slotMax;
          groupKey = `font-${grp.rank}`;
          groupTitle = `${entry.name} (${grp.rank}-й ранг — ${cnt})`;
          groupOrder = grp.rank + 0.5;
          kind = `${grp.rank}-й ранг`;
        } else {
          const cnt = slotCountsByRank.get(grp.rank) ?? slotMax;
          groupKey = `rank-${grp.rank}`;
          groupTitle = `${grp.rank}-й ранг — ${cnt} ${cnt === 1 ? 'ячейка' : cnt >= 2 && cnt <= 4 ? 'ячейки' : 'ячеек'}`;
          groupOrder = grp.rank;
          kind = `${grp.rank}-й ранг`;
        }

        pushSpellRow(groupKey, groupTitle, groupOrder, {
          cost: raw.actionCost,
          name: raw.name,
          kind,
          rangeAndTargets: rangeParts.join(', ') || '—',
          check: checkStr,
          effect: effParts.join('; ') || '—',
          cardKey: cKey,
        });
      }
    }
  }

  // Свитки и палочки со встроенными заклинаниями — в отдельную группу таблицы заклинаний
  const scrollWandItemIds = new Set<string>();
  for (const item of items) {
    const emb = item.physical?.consumable?.embeddedSpell;
    if (!emb || !item.physical?.identified) continue;
    const cat = item.physical.consumable?.category;
    if (cat !== 'scroll' && cat !== 'wand') continue;
    scrollWandItemIds.add(item.id);
    const existingKey = emb.slug ? spellCardBySlug.get(emb.slug) : undefined;
    const cKey = existingKey ?? addCard(buildEmbeddedSpellCard(emb, `spell-emb-${emb.slug || item.id}-r${emb.rank}`, mainSpellAtk, mainSpellDc, ctx));
    const rangeParts = [
      emb.range ? formatDistanceFeet(emb.range) : null,
      emb.area ? formatDistanceFeet(emb.area) : null,
      emb.target,
    ].filter(Boolean);
    let checkStr = '—';
    const isAtk = emb.traits.some((t) => t.slug === 'attack') || emb.defense?.passive === 'ac';
    if (isAtk && mainSpellAtk !== null) checkStr = `атака ${formatMap(mainSpellAtk)}`;
    else if (emb.defense?.saveLabel && mainSpellDc !== null) checkStr = `${emb.defense.basic ? 'прост. ' : ''}${emb.defense.saveLabel}, КС ${mainSpellDc}`;
    const effParts: string[] = [];
    if (emb.damageFormula) {
      effParts.push(formatSpellDamage(emb.damageFormula, emb.damageTypes, emb.healing, ctx));
    }
    if (emb.sustained) effParts.push('поддерживаемое');
    if (emb.duration) effParts.push(emb.duration);
    if (item.physical.quantity > 1) effParts.push(`${item.physical.quantity} шт.`);
    pushSpellRow('items', 'Свитки и палочки', 110, {
      cost: emb.actionCost || '2',
      name: `${emb.name} (${cat === 'wand' ? 'палочка' : 'свиток'} ${emb.rank} р.)`,
      kind: cat === 'wand' ? 'палочка' : 'свиток',
      rangeAndTargets: rangeParts.join(', ') || '—',
      check: checkStr,
      effect: effParts.join('; ') || '—',
      cardKey: cKey,
    });
  }

  const spellTable: PdfActionGroup[] | undefined =
    spellGroupsMap.size > 0
      ? [...spellGroupsMap.values()]
          .sort((a, b) => a.order - b.order)
          .map((g) => ({ title: g.title, rows: g.rows }))
      : undefined;

  // --- 4. Карточки снаряжения (С) ---
  const itemCardKeyById = new Map<string, string>();
  const strikeByItemId = new Map<string, StrikeView>();
  for (const st of sheet.strikes) {
    if (st.itemId) strikeByItemId.set(st.itemId, st);
  }

  for (const item of items) {
    if (!item.physical || !item.physical.identified) continue;
    if (item.type === 'ammo' || item.type === 'treasure' || item.type === 'backpack' || item.type === 'kit') continue;
    if (isToolkitItem(item) || isAdventuringMisc(item)) continue;
    if (item.physical.carry === 'dropped') continue;

    // Свитки/палочки с заклинанием уже ссылаются на карточку заклинания в З
    if (scrollWandItemIds.has(item.id) && item.physical.consumable?.embeddedSpell) {
      const emb = item.physical.consumable.embeddedSpell;
      const spKey = (emb.slug && spellCardBySlug.get(emb.slug)) || `spell-emb-${emb.slug || item.id}-r${emb.rank}`;
      if (cardKeys.has(spKey)) {
        itemCardKeyById.set(item.id, spKey);
        continue;
      }
    }

    let needsCard = false;
    if (item.type === 'weapon' || item.type === 'armor' || item.type === 'shield') {
      needsCard = item.physical.equipped || item.physical.carry === 'held' || item.physical.carry === 'worn';
    } else if (item.type === 'consumable') {
      const cat = item.physical.consumable?.category ?? 'other';
      if (cat === 'ammo') {
        needsCard = false;
      } else if (isNovichki) {
        needsCard = true;
      } else {
        // В «Смешариках» простые зелья/эликсиры с очевидной формулой лечения/урона — без карточки;
        // бомбы, талисманы, яды, мутагены и предметы без формулы (чтобы не потерять правила!) — с карточкой.
        const simpleFormula = extractDamageOrHealFromHtml(item.descriptionHtml, ctx);
        const plainDescLen = cleanFoundryDescription(item.descriptionHtml, ctx).join(' ').replace(/<[^>]+>/g, '').length;
        if (CONSUMABLE_CARD_CATS.has(cat)) needsCard = true;
        else if (CONSUMABLE_SIMPLE_CATS.has(cat) && simpleFormula && plainDescLen <= 260) needsCard = false;
        else needsCard = plainDescLen > 40;
      }
    } else if (item.type === 'equipment') {
      needsCard = Boolean(item.actionCost || item.frequency || item.physical.invested !== null || item.traits.some((t) => t.slug === 'magical' || t.slug === 'invested' || t.slug === 'alchemical'));
    }

    if (!needsCard) continue;
    const cKey = `gear-${item.slug || item.id}`;
    const meta = buildItemMetaLine(item);
    const body = cleanFoundryDescription(item.descriptionHtml, ctx);
    const extraBlocks: string[] = [];
    if (item.physical.weapon?.critSpecHtml) {
      extraBlocks.push('---');
      extraBlocks.push(`<b>Критическая специализация (${item.physical.weapon.groupLabel ?? item.physical.weapon.group}):</b> ${cleanFoundryDescription(item.physical.weapon.critSpecHtml, ctx).join(' ')}`);
    }
    const st = strikeByItemId.get(item.id);
    const charNums = st
      ? `атака ${extractShortMap(st.variants, 0, st.traits.some((t) => t.slug === 'agile'))}${st.damage ? `, урон ${st.damage}` : ''}.`
      : undefined;

    addCard({
      key: cKey,
      group: 'С',
      ru: item.name,
      en: item.nameEn && item.nameEn !== item.name ? item.nameEn : undefined,
      act: item.actionCost,
      levelLabel: `ПРЕДМЕТ ${item.level}`,
      traits: item.traits.map((t) => t.label.toLowerCase()),
      paragraphs: [...(meta ? [meta] : []), ...body, ...extraBlocks],
      characterNumbers: charNums,
    });
    itemCardKeyById.set(item.id, cKey);
  }

  // --- 5. Карточки черт, особенностей и импульсов (Ч / И) ---
  const featCardKeyById = new Map<string, string>();
  for (const item of items) {
    if (item.type === 'background') {
      if (isNovichki) {
        const cKey = `bg-${item.slug || item.id}`;
        addCard({
          key: cKey,
          group: 'Ч',
          ru: item.name,
          en: item.nameEn && item.nameEn !== item.name ? item.nameEn : undefined,
          traits: [],
          paragraphs: cleanFoundryDescription(item.descriptionHtml, ctx),
        });
        featCardKeyById.set(item.id, cKey);
      }
      continue;
    }
    if (item.type === 'deity') {
      if (isNovichki && deity) {
        const cKey = `deity-${item.slug || item.id}`;
        const dMeta: string[] = [];
        if (deity.sanctification) dMeta.push(`<b>Освящение:</b> ${deity.sanctification}`);
        if (deity.favoredWeapons.length) dMeta.push(`<b>Избранное оружие:</b> ${deity.favoredWeapons.join(', ')}`);
        if (deity.skills.length) dMeta.push(`<b>Навык:</b> ${deity.skills.join(', ')}`);
        if (deity.domains.length) dMeta.push(`<b>Домены:</b> ${deity.domains.join(', ')}`);
        addCard({
          key: cKey,
          group: 'Ч',
          ru: deity.name,
          en: deity.nameEn && deity.nameEn !== deity.name ? deity.nameEn : undefined,
          traits: [],
          paragraphs: [...(dMeta.length ? [dMeta.join('; ')] : []), ...cleanFoundryDescription(deity.descriptionHtml, ctx)],
        });
        featCardKeyById.set(item.id, cKey);
      }
      continue;
    }
    if (item.type === 'heritage') {
      const body = cleanFoundryDescription(item.descriptionHtml, ctx);
      if (body.length) {
        const cKey = `heritage-${item.slug || item.id}`;
        addCard({
          key: cKey,
          group: 'Ч',
          ru: item.name,
          en: item.nameEn && item.nameEn !== item.name ? item.nameEn : undefined,
          traits: item.traits.map((t) => t.label.toLowerCase()),
          paragraphs: body,
        });
        featCardKeyById.set(item.id, cKey);
      }
      continue;
    }
    if (item.type !== 'feat' && item.type !== 'action') continue;

    const cat = item.feat?.category ?? '';
    if (!isNovichki && item.type === 'feat' && cat === 'classfeature' && isBoilerplateClassFeature(item.slug.toLowerCase())) {
      continue;
    }

    const isImpulse = Boolean(item.feat?.isImpulse) || item.traits.some((t) => t.slug === 'impulse');
    const group: CardGroup = isImpulse ? 'И' : 'Ч';
    const cKey = `${isImpulse ? 'imp' : 'feat'}-${item.slug || item.id}`;
    const levelLabel = isImpulse
      ? `ИМПУЛЬС ${item.level}`
      : item.type === 'action'
        ? ''
        : cat === 'classfeature' || cat === 'ancestryfeature'
          ? `ОСОБЕННОСТЬ ${item.level}`
          : `ЧЕРТА ${item.level}`;

    const meta = buildItemMetaLine(item);
    const body = cleanFoundryDescription(item.descriptionHtml, ctx);
    if (!body.length && !meta) continue;

    // Расчётные числа для черт-атак/навыков
    let charNums: string | undefined;
    if (item.slug === 'battle-medicine') {
      const med = sheet.skills.find((s) => s.slug === 'medicine');
      if (med) charNums = `Медицина ${signedPdf(med.value)}, КС 15 (2d8 ОЗ)${hasToolkit(items, TOOLKIT_PREFIXES.healers) ? '; набор лекаря есть' : ''}.`;
    } else if (item.slug === 'dirty-trick') {
      const th = sheet.skills.find((s) => s.slug === 'thievery');
      if (th) charNums = `Воровство ${formatMap(th.value)}.`;
    } else if (isImpulse && sheet.classDCs[0]) {
      charNums = `атака импульсом ${formatMap(sheet.classDCs[0].value)}, КС ${sheet.classDCs[0].dc ?? 10 + sheet.classDCs[0].value}.`;
    }

    addCard({
      key: cKey,
      group,
      ru: item.name,
      en: item.nameEn && item.nameEn !== item.name ? item.nameEn : undefined,
      act: item.actionCost,
      levelLabel,
      traits: item.traits.map((t) => t.label.toLowerCase()),
      paragraphs: [...(meta ? [meta] : []), ...body],
      characterNumbers: charNums,
    });
    featCardKeyById.set(item.id, cKey);
  }

  // --- 6. Действия в бою (пульт) + базовые действия и действия наборов (Д) ---
  const skillBySlug = new Map(sheet.skills.map((s) => [s.slug, s]));
  const hasHealers = hasToolkit(items, TOOLKIT_PREFIXES.healers);
  const hasThieves = hasToolkit(items, TOOLKIT_PREFIXES.thieves);
  const hasRepair = hasToolkit(items, TOOLKIT_PREFIXES.repair);

  const strikeRows: PdfActionRow[] = [];
  const classFeatRows: PdfActionRow[] = [];
  const skillActionRows: PdfActionRow[] = [];
  const itemActionRows: PdfActionRow[] = [];

  // 6a. Удары (+ гарантия наличия безоружного удара кулаком)
  let hasUnarmed = false;
  for (const st of sheet.strikes) {
    const raw = st.itemId ? itemsById.get(st.itemId) : undefined;
    const isUnarmed = st.slug === 'unarmed' || st.slug === 'fist' || st.traits.some((t) => t.slug === 'unarmed');
    if (isUnarmed) hasUnarmed = true;
    // Показываем готовое оружие, безоружные атаки и надетое оружие (не брошенное/не убранное в рюкзак)
    if (!isUnarmed && raw?.physical && (raw.physical.carry === 'stowed' || raw.physical.carry === 'dropped')) continue;
    const cKey = st.itemId ? (itemCardKeyById.get(st.itemId) ?? null) : null;
    strikeRows.push(makeStrikeRow(st, raw, cKey));
  }
  if (!hasUnarmed) {
    const unarmedProf = sheet.proficiencies.find((p) => p.group === 'attack' && /безоруж/i.test(p.label));
    const profVal = unarmedProf?.value ?? (2 + sheet.level);
    const atkMod = Math.max(abilMap.str, abilMap.dex) + profVal;
    const dmgMod = abilMap.str;
    const dmgStr = dmgMod === 0 ? '1d4 дробящий' : `1d4${dmgMod > 0 ? `+${dmgMod}` : `−${-dmgMod}`} дробящий`;
    strikeRows.push({
      cost: '1',
      name: 'Удар кулаком',
      kind: 'удар',
      rangeAndTargets: 'вплотную',
      check: formatMap(atkMod, true),
      effect: `${dmgStr}; быстрое, безоружное, несмертельное, фехтовальное`,
      cardKey: null,
    });
  }

  // 6b. Боевые действия класса, черт и импульсов
  const seenActionIds = new Set<string>();
  for (const actView of sheet.actions.encounter) {
    const raw = itemsById.get(actView.id);
    if (!raw || !raw.actionCost) continue;
    if (seenActionIds.has(raw.id)) continue;
    seenActionIds.add(raw.id);

    const isImpulse = Boolean(raw.feat?.isImpulse) || raw.traits.some((t) => t.slug === 'impulse');
    const cKey = featCardKeyById.get(raw.id) ?? null;
    const effParts: string[] = [];
    const dmg = extractDamageOrHealFromHtml(raw.descriptionHtml, ctx);
    if (dmg) effParts.push(dmg);
    if (raw.trigger) effParts.push(`триггер: ${raw.trigger}`);
    if (raw.requirements) effParts.push(`треб.: ${raw.requirements}`);
    if (raw.frequency) effParts.push(raw.frequency);
    const tr = filterListTraits(raw.traits).filter((t) => t.slug !== 'impulse').slice(0, 4).map((t) => t.label.toLowerCase());
    if (tr.length) effParts.push(tr.join(', '));

    let checkStr = '—';
    if (raw.slug === 'battle-medicine') {
      const med = skillBySlug.get('medicine');
      if (med) checkStr = `Медицина ${signedPdf(med.value)}, КС 15`;
    } else if (raw.slug === 'dirty-trick') {
      const th = skillBySlug.get('thievery');
      if (th) checkStr = `Воровство ${formatMap(th.value)}, Рефлекс`;
    } else if (isImpulse && sheet.classDCs[0]) {
      checkStr = `атака ${formatMap(sheet.classDCs[0].value)} / КС ${sheet.classDCs[0].dc ?? 10 + sheet.classDCs[0].value}`;
    }

    const kind = isImpulse
      ? 'импульс'
      : raw.traits.some((t) => t.slug === 'stance')
        ? 'стойка'
        : raw.feat?.category === 'classfeature'
          ? 'класс'
          : 'черта';

    classFeatRows.push({
      cost: raw.actionCost,
      name: raw.name,
      kind,
      rangeAndTargets: raw.slug === 'battle-medicine' ? 'вплотную, набор лекаря' : '—',
      check: checkStr,
      effect: effParts.join('; ') || '—',
      cardKey: cKey,
    });
  }

  // 6c. Базовые боевые действия и действия наборов
  const addBasicActionCard = (slug: string, charNote?: string): string | null => {
    const doc = basicActions[slug];
    if (!doc) return null;
    const cKey = `act-${slug}`;
    const mods = modifiedActions.get(slug);
    const fullNote = [
      charNote,
      mods?.length ? `изменено чертой: ${mods.map((m) => m.name).join(', ')}` : null,
    ]
      .filter(Boolean)
      .join('; ');
    const metaParts: string[] = [];
    if (doc.trigger) metaParts.push(`<b>Триггер:</b> ${doc.trigger}`);
    if (doc.requirements) metaParts.push(`<b>Требования:</b> ${doc.requirements}`);
    if (doc.frequency) metaParts.push(`<b>Частота:</b> ${doc.frequency}`);
    addCard({
      key: cKey,
      group: 'Д',
      ru: doc.name,
      en: doc.nameEn && doc.nameEn !== doc.name ? doc.nameEn : undefined,
      act: doc.actionCost,
      traits: doc.traits.map((t) => t.label.toLowerCase()),
      paragraphs: [...(metaParts.length ? [metaParts.join('; ')] : []), ...cleanFoundryDescription(doc.descriptionHtml, ctx)],
      characterNumbers: fullNote ? `${fullNote}.` : undefined,
    });
    return cKey;
  };

  // Определяем дескрипторы надетого оружия (для исключения в «Смешариках»: trip/shove/grapple/disarm)
  const weaponTraitSource = new Map<string, string>();
  for (const st of sheet.strikes) {
    const raw = st.itemId ? itemsById.get(st.itemId) : undefined;
    if (raw?.physical && (raw.physical.carry === 'stowed' || raw.physical.carry === 'dropped')) continue;
    for (const tr of st.traits) {
      if (['trip', 'shove', 'grapple', 'disarm'].includes(tr.slug) && !weaponTraitSource.has(tr.slug)) {
        weaponTraitSource.set(tr.slug, `${st.label} (${tr.label.toLowerCase()})`);
      }
    }
  }

  const pushBasicSkillAction = (
    slug: string,
    opts: {
      skillSlug?: string;
      defenseLabel?: string;
      isAttack?: boolean;
      range: string;
      extraEffect?: string;
      charNote?: string;
      forceInSmeshariki?: boolean;
    },
  ): void => {
    const doc = basicActions[slug];
    if (!doc) return;
    const modFeats = modifiedActions.get(slug);
    const weaponReason = weaponTraitSource.get(slug);
    const allowedInSmeshariki = Boolean(opts.forceInSmeshariki || weaponReason || (modFeats && modFeats.length > 0));
    if (!isNovichki && !allowedInSmeshariki) return;

    const sk = opts.skillSlug ? skillBySlug.get(opts.skillSlug) : undefined;
    const checkStr = sk
      ? `${sk.label} ${opts.isAttack ? formatMap(sk.value) : signedPdf(sk.value)}${opts.defenseLabel ? `, ${opts.defenseLabel}` : ''}`
      : '—';

    const effBits: string[] = [];
    if (weaponReason) effBits.push(`${weaponReason}, свободная рука не нужна`);
    if (opts.extraEffect) effBits.push(opts.extraEffect);
    const baseEff = buildBasicActionDryEffect(slug, doc);
    if (baseEff !== '—') effBits.push(baseEff);

    const cardKey = addBasicActionCard(slug, opts.charNote ?? (sk ? `${sk.label} ${signedPdf(sk.value)}` : undefined));
    skillActionRows.push({
      cost: doc.actionCost || '1',
      name: doc.name,
      kind: opts.skillSlug ? 'навык' : 'действие',
      rangeAndTargets: opts.range,
      check: checkStr,
      effect: effBits.join('; ') || '—',
      cardKey,
    });
  };

  const athl = skillBySlug.get('athletics');
  if (athl && ((athl.rank ?? 0) >= 1 || weaponTraitSource.has('trip') || weaponTraitSource.has('shove') || weaponTraitSource.has('grapple') || weaponTraitSource.has('disarm'))) {
    if ((athl.rank ?? 0) >= 1 || weaponTraitSource.has('trip')) {
      pushBasicSkillAction('trip', { skillSlug: 'athletics', defenseLabel: 'Рефлекс', isAttack: true, range: 'вплотную' });
    }
    if ((athl.rank ?? 0) >= 1 || weaponTraitSource.has('grapple')) {
      pushBasicSkillAction('grapple', { skillSlug: 'athletics', defenseLabel: 'Стойкость', isAttack: true, range: 'вплотную' });
    }
    if ((athl.rank ?? 0) >= 1 || weaponTraitSource.has('shove')) {
      pushBasicSkillAction('shove', { skillSlug: 'athletics', defenseLabel: 'Стойкость', isAttack: true, range: 'вплотную' });
    }
    if (weaponTraitSource.has('disarm') || (isNovichki && (athl.rank ?? 0) >= 1 && modifiedActions.has('disarm'))) {
      pushBasicSkillAction('disarm', { skillSlug: 'athletics', defenseLabel: 'Рефлекс', isAttack: true, range: 'вплотную' });
    }
  }
  const acrob = skillBySlug.get('acrobatics');
  if (acrob && (acrob.rank ?? 0) >= 1) {
    pushBasicSkillAction('tumble-through', { skillSlug: 'acrobatics', defenseLabel: 'Рефлекс', range: 'сквозь клетку врага' });
  }
  const dec = skillBySlug.get('deception');
  if (dec && (dec.rank ?? 0) >= 1) {
    pushBasicSkillAction('feint', { skillSlug: 'deception', defenseLabel: 'Восприятие', range: 'вплотную' });
    pushBasicSkillAction('create-a-diversion', { skillSlug: 'deception', defenseLabel: 'Восприятие', range: 'видящие вас' });
  }
  const intim = skillBySlug.get('intimidation');
  if (intim && (intim.rank ?? 0) >= 1) {
    pushBasicSkillAction('demoralize', { skillSlug: 'intimidation', defenseLabel: 'Воля', range: '30 фт (6 кл.), 1 цель' });
  }
  const stealth = skillBySlug.get('stealth');
  if (stealth && (stealth.rank ?? 0) >= 1) {
    pushBasicSkillAction('hide', { skillSlug: 'stealth', defenseLabel: 'Восприятие', range: 'укрытие / скрытность' });
    pushBasicSkillAction('sneak', { skillSlug: 'stealth', defenseLabel: 'Восприятие', range: '½ Скорости' });
  }
  const med = skillBySlug.get('medicine');
  if (med && (med.rank ?? 0) >= 1 && hasHealers) {
    pushBasicSkillAction('administer-first-aid', {
      skillSlug: 'medicine',
      range: 'вплотную, набор лекаря',
      charNote: `Медицина ${signedPdf(med.value)}, набор лекаря есть`,
      forceInSmeshariki: true,
    });
    pushBasicSkillAction('treat-poison', {
      skillSlug: 'medicine',
      range: 'вплотную, набор лекаря',
      charNote: `Медицина ${signedPdf(med.value)}, набор лекаря есть`,
    });
  }

  // Вспомнить информацию (сводная строка для Новичков или если есть модифицирующая черта)
  const trainedKnowledge = sheet.skills.filter((s) => (s.rank ?? 0) >= 1 && (KNOWLEDGE_SKILL_SLUGS.has(s.slug) || s.lore));
  if (trainedKnowledge.length > 0 && (isNovichki || modifiedActions.has('recall-knowledge'))) {
    const rkDoc = basicActions['recall-knowledge'];
    if (rkDoc) {
      const rkList = trainedKnowledge.map((s) => `${s.label} ${signedPdf(s.value)}`).join(', ');
      const cKey = addBasicActionCard('recall-knowledge', rkList);
      skillActionRows.push({
        cost: rkDoc.actionCost || '1',
        name: rkDoc.name,
        kind: 'навык',
        rangeAndTargets: '—',
        check: trainedKnowledge.slice(0, 2).map((s) => `${s.label} ${signedPdf(s.value)}`).join('; '),
        effect: trainedKnowledge.length > 2 ? `${rkList}; тайное` : 'тайное, концентрация',
        cardKey: cKey,
      });
    }
  }

  // Поднять щит (если экипирован щит)
  if (sheet.shield && (isNovichki || modifiedActions.has('raise-a-shield'))) {
    pushBasicSkillAction('raise-a-shield', {
      range: 'вы',
      extraEffect: `+${sheet.shield.ac} к КБ (${baseAc + sheet.shield.ac}), твёрдость ${sheet.shield.hardness}`,
      charNote: `${sheet.shield.name}: КБ ${baseAc + sheet.shield.ac}, твёрдость ${sheet.shield.hardness}, ОЗ ${sheet.shield.hp.max}`,
    });
  }

  // Помощь (всегда у Новичков, у Смешариков — если есть черта вроде Cooperative Nature)
  if (isNovichki || modifiedActions.has('aid')) {
    pushBasicSkillAction('aid', { range: 'союзник' });
  }

  // Внебоевые действия наборов (карточки в Д)
  let treatWoundsCardKey: string | null = null;
  if (med && (med.rank ?? 0) >= 1 && hasHealers) {
    treatWoundsCardKey = addBasicActionCard('treat-wounds', `Медицина ${signedPdf(med.value)}, набор лекаря есть`);
    if (isNovichki) {
      addBasicActionCard('treat-disease', `Медицина ${signedPdf(med.value)}, набор лекаря есть`);
    }
  }
  const thievery = skillBySlug.get('thievery');
  if (isNovichki && hasThieves && thievery) {
    addBasicActionCard('pick-a-lock', `Воровство ${signedPdf(thievery.value)}, инструменты вора есть`);
    addBasicActionCard('disable-a-device', `Воровство ${signedPdf(thievery.value)}, инструменты вора есть`);
  }
  const crafting = skillBySlug.get('crafting');
  if (isNovichki && hasRepair && crafting) {
    addBasicActionCard('repair', `Ремесло ${signedPdf(crafting.value)}, набор для ремонта есть`);
  }

  // 6d. Боевые расходники и активации предметов (кроме свитков/палочек из таблицы заклинаний, боеприпасов и походной мелочи)
  for (const item of items) {
    if (!item.physical || !item.physical.identified) continue;
    if (item.physical.carry === 'dropped' || item.physical.carry === 'stowed') continue;
    if (scrollWandItemIds.has(item.id)) continue;
    if (item.type !== 'consumable') continue;
    if (isAdventuringMisc(item)) continue;
    const cat = item.physical.consumable?.category ?? 'other';
    if (cat === 'ammo') continue;
    // Бомбы уже в ударах (если strike создан движком)
    if (cat === 'bomb' && sheet.strikes.some((st) => st.itemId === item.id)) continue;

    const dmgOrHeal = extractDamageOrHealFromHtml(item.descriptionHtml, ctx);
    const effParts: string[] = [];
    if (dmgOrHeal) effParts.push(dmgOrHeal);
    if (item.trigger) effParts.push(`триггер: ${item.trigger}`);
    if (item.frequency) effParts.push(item.frequency);
    const tr = filterListTraits(item.traits).filter((t) => t.slug !== 'consumable').slice(0, 3).map((t) => t.label.toLowerCase());
    if (tr.length) effParts.push(tr.join(', '));
    if (item.physical.quantity > 1) effParts.push(`${item.physical.quantity} шт.`);

    itemActionRows.push({
      cost: item.actionCost || '1',
      name: item.name,
      kind: 'предмет',
      rangeAndTargets: cat === 'potion' || cat === 'elixir' || cat === 'mutagen' ? 'вы' : '—',
      check: '—',
      effect: effParts.join('; ') || `уровень ${item.level}`,
      cardKey: itemCardKeyById.get(item.id) ?? null,
    });
  }

  const combatActions: PdfActionRow[] = [
    ...strikeRows,
    ...classFeatRows,
    ...skillActionRows,
    ...itemActionRows,
  ];

  // --- 7. Навыки (3 колонки, плашка только у вложенного навыка) ---
  const skillCardMap = new Map<string, string>();
  if (treatWoundsCardKey) skillCardMap.set('medicine', treatWoundsCardKey);
  for (const it of items) {
    if (it.type !== 'feat') continue;
    const targetSkill = SKILL_INVESTED_FEATS[it.slug.toLowerCase()];
    const cKey = featCardKeyById.get(it.id);
    if (targetSkill && cKey && !skillCardMap.has(targetSkill)) {
      skillCardMap.set(targetSkill, cKey);
    }
  }

  const abilShortToKey: Record<string, AbilityKey> = {
    сил: 'str', str: 'str',
    лвк: 'dex', dex: 'dex',
    тел: 'con', con: 'con',
    инт: 'int', int: 'int',
    мдр: 'wis', wis: 'wis',
    хар: 'cha', cha: 'cha',
  };

  const skills: PdfSkillRow[] = sheet.skills.map((sk) => {
    const abRaw = (sk.attribute ?? '').toLowerCase();
    const ability: AbilityKey = abilShortToKey[abRaw] ?? (sk.lore ? 'int' : 'dex');
    return {
      slug: sk.slug,
      name: sk.label,
      ability,
      rank: toRank(sk.rank),
      total: sk.value,
      cardKey: skillCardMap.get(sk.slug) ?? null,
    };
  });

  // --- 8. Трекеры ресурсов (строгий порядок hero → focus → slot → class → cons, без боеприпасов) ---
  const trackers: PdfTrackerItem[] = [];
  trackers.push({ label: 'ГЕРОИЗМ', count: sheet.heroPoints?.max ?? 3, shape: 'ci', category: 'hero' });
  if (sheet.spellcasting.focus && sheet.spellcasting.focus.max > 0) {
    trackers.push({ label: 'ФОКУС', count: sheet.spellcasting.focus.max, shape: 'ci', category: 'focus' });
  }
  for (const [rank, count] of [...slotCountsByRank.entries()].sort((a, b) => a[0] - b[0])) {
    if (count > 0) trackers.push({ label: `${rank}-Й РАНГ`, count, shape: 'sq', category: 'slot' });
  }
  for (const [rank, count] of [...fontCountsByRank.entries()].sort((a, b) => a[0] - b[0])) {
    if (count > 0) trackers.push({ label: `ИСТОЧНИК (${rank}Р)`, count, shape: 'sq', category: 'class' });
  }
  // Классовые трекеры
  if (snapshot.classSlug === 'magus') {
    trackers.push({ label: 'ЗАЧАР. УДАР', count: 1, shape: 'sq', category: 'class' });
  }
  if (snapshot.classSlug === 'swashbuckler') {
    trackers.push({ label: 'КУРАЖ', count: 1, shape: 'sq', category: 'class' });
  }
  if (sheet.crafting?.alchemist) {
    trackers.push({ label: 'СКЛЯНКИ', count: sheet.crafting.alchemist.vials.max, shape: 'sq', category: 'class' });
  }
  if (sheet.crafting?.inventor) {
    trackers.push({ label: 'НЕСТАБИЛЬНОСТЬ', count: 1, shape: 'sq', category: 'class' });
  }
  // Расходники (зелья, свитки, бомбы, мази, талисманы, палочки — без боеприпасов и походной мелочи)
  for (const item of items) {
    if (!item.physical || !item.physical.identified || item.physical.carry === 'dropped') continue;
    if (item.type !== 'consumable') continue;
    if (isAdventuringMisc(item)) continue;
    const cat = item.physical.consumable?.category ?? 'other';
    if (cat === 'ammo') continue;
    const count = Math.min(6, Math.max(1, item.physical.quantity * (item.physical.consumable?.usesMax ?? 1)));
    trackers.push({ label: formatTrackerConsumableLabel(item.name), count, shape: 'sq', category: 'cons' });
  }
  trackers.sort((a, b) => TRACKER_PRI[a.category] - TRACKER_PRI[b.category]);

  // --- 9. Снаряжение (кратко и подробно) ---
  const gearBrief: PdfGearItem[] = [];
  const gearDetailed: PdfGearItem[] = [];
  const miscNames: string[] = [];

  const invItems = items.filter((it) => it.physical && it.type !== 'treasure' && it.physical.carry !== 'dropped');
  for (const it of invItems) {
    const qtySuffix = (it.physical?.quantity ?? 1) > 1 ? ` ×${it.physical!.quantity}` : '';
    if (it.type === 'backpack') continue;
    if (isAdventuringMisc(it) || (it.physical?.carry === 'stowed' && !itemCardKeyById.has(it.id))) {
      miscNames.push(`${it.name.toLowerCase()}${qtySuffix}`);
      continue;
    }
    const row: PdfGearItem = {
      name: `${it.name}${qtySuffix}`,
      location: locationLabel(it),
      bulkLabel: it.physical?.bulk ?? '—',
      cardKey: itemCardKeyById.get(it.id) ?? null,
    };
    gearDetailed.push(row);
    if (gearBrief.length < 8) {
      gearBrief.push(row);
    }
  }
  const hasBackpack = items.some((i) => i.type === 'backpack');
  if (miscNames.length > 0 || hasBackpack) {
    gearBrief.push({
      name: 'рюкзак: походная мелочь',
      location: 'спина',
      bulkLabel: '—',
      cardKey: null,
    });
  }
  const backpackMisc = miscNames.length ? miscNames.join(', ') : '—';

  // --- 10. Вес, деньги, языки, владение, инфо-строки ---
  const inv = sheet.inventory;
  const bulkCurrent = inv?.bulk.value ?? '—';
  const bulkLimit = inv?.bulk.encumberedAfter ?? (5 + abilMap.str);
  const coins = inv?.coins ?? { pp: 0, gp: 0, sp: 0, cp: 0 };
  const languages = sheet.languages.length ? sheet.languages.map((l) => l.toLowerCase()).join(', ') : 'всеобщий';
  const senses = sheet.perception?.senses?.length ? sheet.perception.senses.map((s) => s.toLowerCase()).join(', ') : 'обычное зрение';
  const proficiencies = buildProficiencies(sheet);

  const infoLines: PdfInfoLine[] = [];
  if (inv?.invested && inv.invested.value > 0) {
    infoLines.push({ label: 'Вложено предметов:', value: `${inv.invested.value} из ${inv.invested.max}` });
  }
  if (sheet.resistances.length) infoLines.push({ label: 'Сопротивления:', value: sheet.resistances.join(', ') });
  if (sheet.immunities.length) infoLines.push({ label: 'Иммунитеты:', value: sheet.immunities.join(', ') });
  if (sheet.weaknesses.length) infoLines.push({ label: 'Слабости:', value: sheet.weaknesses.join(', ') });
  if (sheet.shield) {
    infoLines.push({
      label: 'Щит:',
      value: `${sheet.shield.name} (+${sheet.shield.ac} КБ, твёрдость ${sheet.shield.hardness}, ОЗ ${sheet.shield.hp.max})`,
    });
  }

  // --- 11. Спутники (фамильяр + боевые спутники, без призывов) ---
  const companions: PdfCompanionData[] = snapshot.companions.map((comp) =>
    buildCompanionSection(comp, cards, cardKeys, ctx, basicActions),
  );

  // --- 12. Ежедневная подготовка (во всю ширину простым текстом + неподготовленные заклинания книги) ---
  const dailyPrep: string[] = [];
  const restHeal = Math.max(1, abilMap.con) * Math.max(1, sheet.level);
  dailyPrep.push(`<b>Ночной отдых:</b> +${restHeal} ОЗ (Тел × уровень, мин. +${sheet.level}), снять утомление и снизить ранение`);

  if (slotCountsByRank.size > 0 || fontCountsByRank.size > 0) {
    const slotText = [...slotCountsByRank.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, c]) => `${r}-й ранг: ${c}`)
      .join(', ');
    const fontText = [...fontCountsByRank.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([r, c]) => `источник ${r}-й ранг: ${c}`)
      .join(', ');
    const combined = [slotText, fontText].filter(Boolean).join('; ');
    dailyPrep.push(`<b>Ячейки заклинаний:</b> восстанавливаются — ${combined}`);
  }
  if (sheet.spellcasting.focus && sheet.spellcasting.focus.max > 0) {
    dailyPrep.push(`<b>Фокус:</b> ${sheet.spellcasting.focus.max} ОФ (восстановление — 10 минут отдыха)`);
  }
  if (snapshot.classSlug === 'magus') {
    dailyPrep.push('<b>Магус:</b> Зачарованный удар заряжен');
  }
  if (sheet.crafting?.alchemist) {
    dailyPrep.push(`<b>Алхимик:</b> Универсальные склянки — ${sheet.crafting.alchemist.vials.max}; Продвинутая алхимия — ${sheet.crafting.alchemist.advancedAlchemy.max} предметов`);
  }
  if (sheet.crafting?.inventor?.gadgets && sheet.crafting.inventor.gadgets.max > 0) {
    dailyPrep.push(`<b>Изобретатель:</b> ежедневные гаджеты — ${sheet.crafting.inventor.gadgets.max}`);
  }
  if (sheet.animist && sheet.animist.attuned.length > 0) {
    dailyPrep.push(`<b>Явления анимиста:</b> сонастроено ${sheet.animist.attuned.length} из ${sheet.animist.maxAttuned} (${sheet.animist.attuned.map((a) => a.name).join(', ')})`);
  }
  if (snapshot.companions.some((c) => c.kind === 'familiar')) {
    dailyPrep.push('<b>Фамильяр:</b> выбрать ежедневные способности фамильяра');
  }
  // Неподготовленные заклинания из книги заклинаний / памяти фамильяра — только для книжных классов!
  if (snapshot.bookLabel && snapshot.unpreparedBookSpells.length > 0) {
    const byRank = new Map<number, string[]>();
    for (const sp of snapshot.unpreparedBookSpells) {
      const list = byRank.get(sp.rank) ?? [];
      if (!list.includes(sp.name)) list.push(sp.name);
      byRank.set(sp.rank, list);
    }
    const bookChunks = [...byRank.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([rank, names]) => {
        names.sort((a, b) => normRu(a).localeCompare(normRu(b), 'ru'));
        return `${rank === 0 ? 'Чары' : `${rank}-й ранг`} — ${names.join(', ')}`;
      });
    dailyPrep.push(`<b>${snapshot.bookLabel} (не подготовлены сегодня):</b> ${bookChunks.join('; ')}`);
  }

  // --- 13. Черты и способности (стр. 2, левая колонка) ---
  const feats: PdfFeatGroup[] = [];
  const flattenSlots = (slots: SheetView['feats'][number]['slots'], indent = 0, parentName?: string): PdfFeatEntry[] => {
    const out: PdfFeatEntry[] = [];
    for (const sl of slots) {
      let curName = parentName;
      if (sl.feat) {
        const isDupOfParent = indent > 0 && parentName && normRu(sl.feat.name) === normRu(parentName);
        if (!isDupOfParent) {
          const raw = itemsById.get(sl.feat.id);
          const lv = sl.feat.level ?? raw?.level ?? (Number(sl.label) || 1);
          out.push({
            name: indent > 0 ? `→ ${sl.feat.name}` : sl.feat.name,
            level: lv,
            indent,
            cardKey: featCardKeyById.get(sl.feat.id) ?? null,
          });
        }
        curName = sl.feat.name;
      }
      if (sl.children?.length) {
        out.push(...flattenSlots(sl.children, Math.min(2, indent + 1), curName));
      }
    }
    return out;
  };

  // Добавляем наследие в группу родословной, если оно есть
  const heritageItem = items.find((i) => i.type === 'heritage');
  const bgItem = items.find((i) => i.type === 'background');

  for (const fg of sheet.feats) {
    const entries = flattenSlots(fg.slots, 0);
    if (fg.id === 'ancestry' && heritageItem) {
      entries.unshift({
        name: `${heritageItem.name} (наследие)`,
        level: 1,
        indent: 0,
        cardKey: featCardKeyById.get(heritageItem.id) ?? null,
      });
    }
    if (!entries.length) continue;
    let sourceLabel = fg.label;
    if (fg.id === 'ancestry' && snapshot.ancestryName) sourceLabel = `Родословная: ${snapshot.ancestryName}`;
    else if (fg.id === 'class' && snapshot.className) sourceLabel = `Класс: ${snapshot.className}`;
    else if (fg.id === 'classfeature' && snapshot.className) sourceLabel = `Особенности класса: ${snapshot.className}`;
    feats.push({ source: sourceLabel, items: entries });
  }
  if (bgItem && isNovichki && featCardKeyById.has(bgItem.id)) {
    feats.splice(Math.min(1, feats.length), 0, {
      source: `Предыстория: ${bgItem.name}`,
      items: [{ name: bgItem.name, level: 1, cardKey: featCardKeyById.get(bgItem.id) ?? null }],
    });
  }

  // --- 14. Врезка перед заклинаниями в справочнике ---
  let spellReferenceNote: string | undefined;
  if (spellTable && spellTable.length > 0) {
    const bits: string[] = [];
    if (mainSpellAtk !== null && mainSpellDc !== null) {
      bits.push(`Атака заклинанием ${formatMap(mainSpellAtk)}, КС ${mainSpellDc}.`);
    } else if (mainSpellDc !== null) {
      bits.push(`КС заклинаний ${mainSpellDc}.`);
    }
    if (slotCountsByRank.size > 0) {
      const slotDesc = [...slotCountsByRank.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([r, c]) => `${r}-й ранг — ${c}`)
        .join(', ');
      bits.push(`Ячейки: ${slotDesc}.`);
    }
    bits.push(`Чары усилены до ${cantripRank}-го ранга.`);
    if (sheet.spellcasting.focus && sheet.spellcasting.focus.max > 0) {
      bits.push(`Фокус: ${sheet.spellcasting.focus.max} ОФ (восстановление — 10 минут отдыха, +1 ОФ).`);
    }
    spellReferenceNote = bits.join(' ');
  }

  // --- 15. Если справочник выключен — очищаем карточки и все cardKey ---
  const finalCards = options.includeReference ? cards : [];
  const validKeys = new Set(finalCards.map((c) => c.key));
  const checkKey = (k: string | null): string | null => (k && validKeys.has(k) ? k : null);

  for (const sk of skills) sk.cardKey = checkKey(sk.cardKey);
  for (const act of combatActions) act.cardKey = checkKey(act.cardKey);
  if (spellTable) {
    for (const grp of spellTable) {
      for (const r of grp.rows) r.cardKey = checkKey(r.cardKey);
    }
  }
  for (const g of gearBrief) g.cardKey = checkKey(g.cardKey);
  for (const g of gearDetailed) g.cardKey = checkKey(g.cardKey);
  for (const fg of feats) {
    for (const it of fg.items) it.cardKey = checkKey(it.cardKey);
  }
  for (const comp of companions) {
    for (const ln of comp.lines) {
      if (Array.isArray(ln.value)) {
        for (const item of ln.value) item.cardKey = checkKey(item.cardKey);
      }
    }
    for (const st of comp.strikes) st.cardKey = checkKey(st.cardKey);
  }

  return {
    options,
    header,
    health,
    stats,
    skills,
    trackers,
    combatActions,
    spellTable,
    gearBrief,
    gearDetailed,
    backpackMisc,
    bulkCurrent,
    bulkLimit,
    investedCount: inv?.invested?.value,
    coins,
    languages,
    senses,
    proficiencies,
    infoLines,
    companions,
    dailyPrep,
    feats,
    spellReferenceNote,
    cantripRank,
    cards: finalCards,
  };
}
