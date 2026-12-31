/**
 * Из записи PF2e вытаскивает то, по чему навигатор ищет и фильтрует: раздел, уровень, редкость,
 * признаки, цену и т. д. Сама запись при этом хранится целиком — здесь только «оглавление».
 */
import { plainText } from '../text.ts';
import { getPath } from './babele.ts';

type Json = Record<string, unknown>;

export interface SpellRow {
  rank: number;
  spellKind: 'cantrip' | 'focus' | 'ritual' | 'spell';
  time: string | null;
  save: string | null;
  sustained: boolean;
  range: string | null;
  area: string | null;
}

export interface EquipmentRow {
  itemType: string;
  subtype: string | null;
  group: string | null;
  baseItem: string | null;
  priceCp: number | null;
  bulk: number | null;
  usage: string | null;
  hands: number | null;
}

export interface FeatRow {
  featCategory: string;
  actionType: string | null;
  actions: number | null;
}

export interface CreatureRow {
  size: string | null;
  hp: number | null;
  ac: number | null;
  perception: number | null;
  fortitude: number | null;
  reflex: number | null;
  will: number | null;
  complex: boolean | null;
}

export interface DocIndex {
  /** Раздел навигатора. null — запись в библиотеку не берём. */
  kind: string | null;
  type: string;
  slug: string | null;
  level: number | null;
  rarity: string | null;
  category: string | null;
  sourceTitle: string | null;
  remaster: boolean;
  img: string | null;
  /** Пары «свойство — значение» для фильтров. */
  tags: [tag: string, value: string][];
  spell?: SpellRow;
  equipment?: EquipmentRow;
  feat?: FeatRow;
  creature?: CreatureRow;
}

const EQUIPMENT_TYPES = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'kit']);

/** Виды записей → разделы навигатора. Чего здесь нет, в библиотеку не попадает. */
const KIND_BY_TYPE: Record<string, string> = {
  spell: 'spell',
  feat: 'feat',
  action: 'action',
  ancestry: 'ancestry',
  heritage: 'heritage',
  background: 'background',
  class: 'class',
  deity: 'deity',
  condition: 'condition',
  effect: 'effect',
  npc: 'creature',
  hazard: 'hazard',
  vehicle: 'vehicle',
  character: 'character',
  familiar: 'familiar',
  // Не берём: army и campaignFeature — подсистемы Kingmaker.
};

export function extractIndex(doc: Json, docType: string): DocIndex {
  const type = typeof doc['type'] === 'string' ? doc['type'] : '';
  const system = (isObject(doc['system']) ? doc['system'] : {}) as Json;
  const index: DocIndex = {
    kind: null,
    type: type || docType,
    slug: text(system['slug']),
    level: null,
    rarity: null,
    category: null,
    sourceTitle: null,
    remaster: false,
    img: text(doc['img']),
    tags: [],
  };

  if (docType === 'JournalEntry') return { ...index, kind: 'journal', type: 'journal' };
  if (docType === 'RollTable') return { ...index, kind: 'table', type: 'table' };
  if (docType !== 'Item' && docType !== 'Actor') return index;

  index.kind = EQUIPMENT_TYPES.has(type) ? 'equipment' : (KIND_BY_TYPE[type] ?? null);
  if (!index.kind) return index;

  const actor = docType === 'Actor';
  const details = (isObject(system['details']) ? system['details'] : {}) as Json;
  const traits = (isObject(system['traits']) ? system['traits'] : {}) as Json;
  const publication = (actor ? details['publication'] : system['publication']) as Json | undefined;

  index.level = integer(actor ? getPath(details, 'level.value') : getPath(system, 'level.value'));
  index.rarity = text(traits['rarity']);
  index.sourceTitle = text(publication?.['title']);
  index.remaster = publication?.['remaster'] === true;

  for (const trait of strings(traits['value'])) index.tags.push(['trait', trait]);
  for (const tag of strings(traits['otherTags'])) index.tags.push(['other', tag]);

  switch (index.kind) {
    case 'spell':
      index.spell = spellRow(system, traits);
      index.category = index.spell.spellKind;
      for (const tradition of strings(traits['traditions'])) index.tags.push(['tradition', tradition]);
      for (const damage of Object.values(isObject(system['damage']) ? system['damage'] : {})) {
        const kind = isObject(damage) ? text(damage['type']) : null;
        if (kind) index.tags.push(['damage', kind]);
      }
      break;

    case 'feat':
      index.feat = {
        featCategory: text(system['category']) ?? 'other',
        actionType: text(getPath(system, 'actionType.value')),
        actions: integer(getPath(system, 'actions.value')),
      };
      index.category = index.feat.featCategory;
      break;

    case 'action':
      index.category = text(getPath(system, 'actionType.value'));
      break;

    case 'equipment':
      index.equipment = equipmentRow(type, system);
      index.category = type;
      break;

    case 'effect':
    case 'condition':
      break;

    case 'deity':
      index.category = text(system['category']);
      for (const font of strings(system['font'])) index.tags.push(['font', font]);
      for (const domain of strings(getPath(system, 'domains.primary'))) index.tags.push(['domain', domain]);
      break;

    case 'heritage': {
      const ancestry = text(getPath(system, 'ancestry.slug'));
      if (ancestry) index.tags.push(['ancestry', ancestry]);
      break;
    }

    case 'creature':
    case 'hazard':
    case 'vehicle':
    case 'character':
    case 'familiar': {
      const size = text(getPath(traits, 'size.value'));
      index.creature = {
        size,
        hp: integer(getPath(system, 'attributes.hp.max')) ?? integer(getPath(system, 'attributes.hp.value')),
        ac: integer(getPath(system, 'attributes.ac.value')),
        perception: integer(getPath(system, 'perception.mod')),
        fortitude: integer(getPath(system, 'saves.fortitude.value')),
        reflex: integer(getPath(system, 'saves.reflex.value')),
        will: integer(getPath(system, 'saves.will.value')),
        complex: index.kind === 'hazard' ? details['isComplex'] === true : null,
      };
      index.category = size;
      for (const language of strings(getPath(details, 'languages.value'))) index.tags.push(['language', language]);
      break;
    }
  }

  // Одинаковые пары не нужны (у заклинания может быть два урона одного типа).
  const seen = new Set<string>();
  index.tags = index.tags.filter(([tag, value]) => {
    const key = `${tag}\u0000${value}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return index;
}

function spellRow(system: Json, traits: Json): SpellRow {
  const traitList = strings(traits['value']);
  const area = isObject(system['area']) ? system['area'] : null;
  const areaType = area ? text(area['type']) : null;
  return {
    rank: integer(getPath(system, 'level.value')) ?? 1,
    spellKind: isObject(system['ritual']) ? 'ritual' : traitList.includes('cantrip') ? 'cantrip' : traitList.includes('focus') ? 'focus' : 'spell',
    time: text(getPath(system, 'time.value')),
    save: text(getPath(system, 'defense.save.statistic')),
    sustained: getPath(system, 'duration.sustained') === true,
    range: text(getPath(system, 'range.value')),
    area: areaType ? `${areaType} ${area?.['value'] ?? ''}`.trim() : null,
  };
}

function equipmentRow(type: string, system: Json): EquipmentRow {
  const usage = text(getPath(system, 'usage.value'));
  return {
    itemType: type,
    subtype: text(system['category']),
    group: text(system['group']),
    baseItem: text(system['baseItem']),
    priceCp: priceInCopper(getPath(system, 'price.value')),
    bulk: number(getPath(system, 'bulk.value')),
    usage,
    hands: usage?.startsWith('held-in-two') ? 2 : usage?.startsWith('held-in-one') ? 1 : null,
  };
}

/** Цена в медных монетах: 1 пм = 10 зм = 100 см = 1000 мм. Нет цены — null. */
export function priceInCopper(value: unknown): number | null {
  if (!isObject(value)) return null;
  const coin = (key: string): number => (typeof value[key] === 'number' ? (value[key] as number) : 0);
  const total = coin('pp') * 1000 + coin('gp') * 100 + coin('sp') * 10 + coin('cp');
  return total > 0 || 'pp' in value || 'gp' in value || 'sp' in value || 'cp' in value ? Math.round(total) : null;
}

/** Текст записи для поиска: описание без разметки. Для существ — открытые заметки, для журналов — все страницы. */
export function bodyText(doc: Json, docType: string): string {
  if (docType === 'JournalEntry') {
    const pages = Array.isArray(doc['pages']) ? (doc['pages'] as Json[]) : [];
    return pages.map((page) => `${text(page['name']) ?? ''}. ${plainText(getPath(page, 'text.content'))}`).join(' ');
  }
  if (docType === 'RollTable') {
    const rows = Array.isArray(doc['results']) ? (doc['results'] as Json[]) : [];
    return [plainText(doc['description']), ...rows.map((row) => text(row['name']) ?? text(row['text']) ?? '')].join(' ').trim();
  }
  if (docType === 'Actor') {
    const items = Array.isArray(doc['items']) ? (doc['items'] as Json[]) : [];
    // Названия способностей и атак: чтобы существо находилось по слову «Хватание» или «Dogslicer».
    const itemNames = items.filter((item) => item['type'] === 'action' || item['type'] === 'melee').map((item) => text(item['name']) ?? '');
    return [
      plainText(getPath(doc, 'system.details.publicNotes')),
      plainText(getPath(doc, 'system.details.description')),
      plainText(getPath(doc, 'system.details.blurb')),
      itemNames.join(', '),
    ]
      .filter(Boolean)
      .join(' ');
  }
  return plainText(getPath(doc, 'system.description.value'));
}

/** Название для сортировки по алфавиту: строчными, «ё» как «е», без кавычек в начале. */
export function sortName(name: string): string {
  return name
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/^[^a-zа-я0-9]+/, '');
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function integer(value: unknown): number | null {
  const parsed = number(value);
  return parsed === null ? null : Math.trunc(parsed);
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];
}
