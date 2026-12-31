/**
 * Навигатор библиотеки: разделы и запрос списка с поиском и фильтрами.
 * Здесь только сборка текста запроса — выполняет его тот, у кого открыта база.
 */

import type { SpellContainerSpec } from './spell-containers.ts';

export interface LibraryTab {
  id: string;
  label: string;
  /** Какие виды записей (documents.kind) показывает раздел. */
  kinds: string[];
  /** Как называется уровень в этом разделе. null — уровней нет. */
  levelLabel: string | null;
}

export const LIBRARY_TABS: LibraryTab[] = [
  { id: 'spell', label: 'Заклинания', kinds: ['spell'], levelLabel: 'Ранг' },
  { id: 'feat', label: 'Черты', kinds: ['feat'], levelLabel: 'Уровень' },
  { id: 'equipment', label: 'Снаряжение', kinds: ['equipment'], levelLabel: 'Уровень' },
  { id: 'creature', label: 'Существа', kinds: ['creature'], levelLabel: 'Уровень' },
  { id: 'hazard', label: 'Ловушки', kinds: ['hazard'], levelLabel: 'Уровень' },
  { id: 'action', label: 'Действия', kinds: ['action'], levelLabel: null },
  { id: 'ancestry', label: 'Родословные', kinds: ['ancestry', 'heritage'], levelLabel: null },
  { id: 'background', label: 'Предыстории', kinds: ['background'], levelLabel: null },
  { id: 'class', label: 'Классы', kinds: ['class'], levelLabel: null },
  { id: 'deity', label: 'Божества', kinds: ['deity'], levelLabel: null },
  { id: 'condition', label: 'Состояния', kinds: ['condition'], levelLabel: null },
  { id: 'effect', label: 'Эффекты', kinds: ['effect'], levelLabel: 'Уровень' },
  { id: 'other', label: 'Прочее', kinds: ['vehicle', 'character', 'familiar', 'journal', 'table'], levelLabel: 'Уровень' },
];

export interface LibraryQuery {
  /** Раздел; 'all' — поиск по всей библиотеке. */
  tab: string;
  text?: string;
  levelMin?: number | null;
  levelMax?: number | null;
  rarities?: string[];
  /** Признаки: у записи должны быть все. */
  traits?: string[];
  /** Обычаи магии: достаточно любого. */
  traditions?: string[];
  categories?: string[];
  subtypes?: string[];
  /** Сузить раздел до отдельных видов записей: в «Прочем» — только готовые персонажи. */
  kinds?: string[];
  sourceId?: number | null;
  remasterOnly?: boolean;
  translatedOnly?: boolean;
  /** Цена не выше, в медных монетах. */
  priceMaxCp?: number | null;
  /** Цена не ниже, в медных монетах. */
  priceMinCp?: number | null;
  /** Размер существ: tiny, sm, med, lg, huge, grg — достаточно любого. */
  sizes?: string[];
  /** Исключить указанные типы документов (например, 'kit' при ремесле). */
  excludeTypes?: string[];
  /** Поднять записи с этими обычаями магии в начало списка (например, обычаи заклинателя при выборе свитка). */
  preferTraditions?: string[];
  sort?: 'name' | 'level';
  offset: number;
  limit: number;
}

/** Строка списка. */
export interface LibraryRow {
  id: number;
  uuid: string;
  name: string;
  nameEn: string;
  kind: string;
  type: string;
  level: number | null;
  rarity: string | null;
  category: string | null;
  remaster: boolean;
  /** Запись из книги до ремастера. */
  legacy: boolean;
  translated: number;
  img: string | null;
  /** Для свитков, палочек и колод чар без встроенного заклинания: максимальный ранг выбираемого заклинания. */
  spellSlot?: SpellContainerSpec | null;
  /** Максимальный размер партии в ремесле (1 для постоянных предметов и палочек, 4 для расходников, до price.per для пачек боеприпасов). */
  maxBatchSize?: number;
}

export interface BuiltQuery {
  sql: string;
  params: (string | number)[];
  countSql: string;
  countParams: (string | number)[];
}

export const ROW_COLUMNS =
  'd.id, d.uuid, d.name, d.name_en AS nameEn, d.kind, d.type, d.level, d.rarity, d.category, d.remaster, ' +
  '(d.remaster = 0 AND d.source_id IS NOT NULL) AS legacy, d.translated, d.img';

/**
 * Запрос к полнотекстовому поиску: каждое слово ищется как начало слова («исцел» найдёт «Исцеление»).
 * Пустая строка — искать нечего.
 */
export function ftsQuery(text: string): string {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => `"${word}"*`)
    .join(' ');
}

/** Как название записано для сравнения: строчными, «ё» как «е». */
export function plainName(text: string): string {
  return text.toLowerCase().replace(/ё/g, 'е').trim();
}

export function buildListQuery(query: LibraryQuery): BuiltQuery {
  const where: string[] = [];
  const params: (string | number)[] = [];
  const marks = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

  const tab = LIBRARY_TABS.find((item) => item.id === query.tab);
  if (tab) {
    const wanted = query.kinds?.length ? tab.kinds.filter((kind) => query.kinds!.includes(kind)) : tab.kinds;
    const kinds = wanted.length ? wanted : tab.kinds;
    where.push(`d.kind IN (${marks(kinds.length)})`);
    params.push(...kinds);
  }
  if (typeof query.levelMin === 'number') {
    where.push('d.level >= ?');
    params.push(query.levelMin);
  }
  if (typeof query.levelMax === 'number') {
    where.push('d.level <= ?');
    params.push(query.levelMax);
  }
  if (query.rarities?.length) {
    where.push(`d.rarity IN (${marks(query.rarities.length)})`);
    params.push(...query.rarities);
  }
  if (query.categories?.length) {
    where.push(`d.category IN (${marks(query.categories.length)})`);
    params.push(...query.categories);
  }
  if (query.subtypes?.length) {
    where.push(`EXISTS (SELECT 1 FROM equipment_index e WHERE e.doc_id = d.id AND e.subtype IN (${marks(query.subtypes.length)}))`);
    params.push(...query.subtypes);
  }
  if (typeof query.sourceId === 'number') {
    where.push('d.source_id = ?');
    params.push(query.sourceId);
  }
  if (query.remasterOnly) where.push('(d.remaster = 1 OR d.source_id IS NULL)');
  if (query.translatedOnly) where.push('d.translated > 0');
  for (const trait of query.traits ?? []) {
    where.push("EXISTS (SELECT 1 FROM document_tags t WHERE t.tag = 'trait' AND t.value = ? AND t.doc_id = d.id)");
    params.push(trait);
  }
  if (query.traditions?.length) {
    where.push(`EXISTS (SELECT 1 FROM document_tags t WHERE t.tag = 'tradition' AND t.value IN (${marks(query.traditions.length)}) AND t.doc_id = d.id)`);
    params.push(...query.traditions);
  }
  if (typeof query.priceMaxCp === 'number') {
    where.push('EXISTS (SELECT 1 FROM equipment_index e WHERE e.doc_id = d.id AND e.price_cp <= ?)');
    params.push(query.priceMaxCp);
  }
  if (typeof query.priceMinCp === 'number') {
    where.push('EXISTS (SELECT 1 FROM equipment_index e WHERE e.doc_id = d.id AND e.price_cp >= ?)');
    params.push(query.priceMinCp);
  }
  if (query.sizes?.length) {
    where.push(`EXISTS (SELECT 1 FROM creature_index c WHERE c.doc_id = d.id AND c.size IN (${marks(query.sizes.length)}))`);
    params.push(...query.sizes);
  }
  if (query.excludeTypes?.length) {
    where.push(`d.type NOT IN (${marks(query.excludeTypes.length)})`);
    params.push(...query.excludeTypes);
  }

  const tradList = (query.preferTraditions ?? []).filter((t) => typeof t === 'string' && t.length > 0);
  const tradOrder = tradList.length
    ? `EXISTS (SELECT 1 FROM document_tags t WHERE t.tag = 'tradition' AND t.doc_id = d.id AND t.value IN (${marks(tradList.length)})) DESC, `
    : '';

  const match = ftsQuery(query.text ?? '');
  const limit = Math.max(1, Math.min(500, Math.trunc(query.limit)));
  const offset = Math.max(0, Math.trunc(query.offset));

  if (match) {
    const plain = plainName(query.text ?? '');
    const conditions = ['search MATCH ?', ...where].join(' AND ');
    const from = `FROM search s JOIN documents d ON d.id = s.rowid WHERE ${conditions}`;
    // Порядок: точное название; название начинается с запроса (короткие раньше); остальное по близости,
    // где совпадение в названии весит в 10 раз больше совпадения в тексте.
    const place = `CASE WHEN d.sort_name = ? OR lower(d.name_en) = ? THEN 0 WHEN d.sort_name LIKE ? || '%' OR lower(d.name_en) LIKE ? || '%' THEN 1 ELSE 2 END`;
    return {
      sql: `SELECT ${ROW_COLUMNS}, ${place} AS place ${from}
            ORDER BY place, ${tradOrder}CASE WHEN place < 2 THEN length(d.name) ELSE 0 END, bm25(search, 10, 10, 1, 1), length(d.name)
            LIMIT ? OFFSET ?`,
      params: [plain, plain, plain, plain, match, ...params, ...tradList, limit, offset],
      countSql: `SELECT count(*) AS total ${from}`,
      countParams: [match, ...params],
    };
  }

  const from = `FROM documents d${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`;
  // Названия латиницей (записи без перевода) идут после русских, а не перед ними.
  // Классы спутников и последователей (из модуля) — после классов игроков.
  const byName = "(d.kind = 'class' AND d.category IS NOT 'player'), d.sort_name < 'а', d.sort_name";
  const order = `${tradOrder}${query.sort === 'level' ? `d.level IS NULL, d.level, ${byName}` : byName}`;
  return {
    sql: `SELECT ${ROW_COLUMNS} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`,
    params: [...params, ...tradList, limit, offset],
    countSql: `SELECT count(*) AS total ${from}`,
    countParams: params,
  };
}

/**
 * Ссылка из текста → куда она ведёт. В данных встречаются три записи одного и того же:
 *   Compendium.pf2e.spells-srd.Item.<идентификатор>      (перевод)
 *   Compendium.pf2e.spells-srd.Item.Fireball             (английский оригинал: по названию)
 *   Compendium.pf2e.spells-srd.<идентификатор>           (старые данные)
 * а для журналов — ещё и страница: …JournalEntry.<id>.JournalEntryPage.<id страницы>.
 */
export interface ParsedUuid {
  /** 'pf2e.spells-srd' */
  pack: string;
  /** Идентификатор или английское название записи. */
  key: string;
  /** Идентификатор или название страницы журнала. */
  page: string | null;
}

export function parseUuid(uuid: string): ParsedUuid | null {
  const body = uuid.trim().split('#')[0]!;
  if (!body.startsWith('Compendium.')) return null;
  const parts = body.slice('Compendium.'.length).split('.');
  if (parts.length < 3) return null;
  const pack = `${parts[0]}.${parts[1]}`;
  let rest = parts.slice(2);
  if (['Item', 'Actor', 'JournalEntry', 'RollTable', 'Macro'].includes(rest[0]!) && rest.length > 1) rest = rest.slice(1);
  const pageAt = rest.indexOf('JournalEntryPage');
  if (pageAt > 0) return { pack, key: rest.slice(0, pageAt).join('.'), page: rest.slice(pageAt + 1).join('.') || null };
  // В названии записи может быть точка («Dr. Scratch»): всё оставшееся — это название.
  return { pack, key: rest.join('.'), page: null };
}
