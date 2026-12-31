/**
 * Наложение русского перевода из модуля pf2e-ru.
 *
 * Перевод лежит в формате Babele: для каждого компендиума — файл, где по английскому названию записи
 * (иногда по идентификатору) даны переведённые поля, а «сопоставление» (mapping) говорит, в какое место
 * записи каждое поле попадает. Здесь из такого описания строится накладка перевода (см. patch.ts).
 *
 * Логика повторяет скрипты самого pf2e-ru (scripts/babele), но без Foundry.
 */
import type { Patch } from '../patch.ts';

export type MappingRule = string | { path: string; converter?: string };
export type Mapping = Record<string, MappingRule>;
export type TranslationEntry = Record<string, unknown>;

export interface TranslationFile {
  label?: string;
  folders?: Record<string, string>;
  mapping?: Mapping;
  entries?: Record<string, TranslationEntry>;
}

type Json = Record<string, unknown>;

/** Сопоставления по умолчанию: из pf2e-ru/scripts/babele/babele.js и встроенные в Babele. */
export const DEFAULT_MAPPINGS: Record<string, Mapping> = {
  Item: {
    name: { path: 'name', converter: 'name' },
    items: { path: 'system.items', converter: 'carefulMerge' },
    description: 'system.description.value',
    gm: 'system.description.gm',
    rules: { path: 'system.rules', converter: 'rulesConverter' },
    prerequisites: { path: 'system.prerequisites.value', converter: 'prerequisitesConverter' },
  },
  Actor: {
    name: { path: 'name', converter: 'name' },
    blurb: 'system.details.blurb',
    description: 'system.details.publicNotes',
    descriptionGM: 'system.details.privateNotes',
    language: 'system.details.languages.details',
    senses: 'system.perception.details',
    descriptionHazard: 'system.details.description',
    disable: 'system.details.disable',
    reset: 'system.details.reset',
    routine: 'system.details.routine',
    stealth: 'system.attributes.stealth.details',
    hp: 'system.attributes.hp.details',
    ac: 'system.attributes.ac.details',
    allSaves: 'system.attributes.allSaves.value',
    speed: 'system.attributes.speed.details',
    skills: { path: 'system.skills', converter: 'carefulMerge' },
    items: { path: 'items', converter: 'actorItemCollectionConverter' },
  },
  JournalEntry: {
    name: { path: 'name', converter: 'name' },
    pages: { path: 'pages', converter: 'pages' },
  },
  RollTable: {
    name: { path: 'name', converter: 'name' },
    description: 'description',
    results: { path: 'results', converter: 'tableResults' },
  },
};

/** Сопоставление компендиума: общее для его вида записей плюс особые поля из файла перевода. */
export function mappingFor(docType: string, file: TranslationFile | null): Mapping {
  return { ...(DEFAULT_MAPPINGS[docType] ?? { name: { path: 'name', converter: 'name' } }), ...(file?.mapping ?? {}) };
}

/** Перевод записи-источника: нужен встроенным предметам существ, взятым из компендиума. */
export interface SourceTranslation {
  /** Английское название записи-источника. */
  name: string;
  entry: TranslationEntry;
  mapping: Mapping;
}

export interface PatchContext {
  /** Находит перевод записи по ссылке 'Compendium.pf2e.<компендиум>.Item.<идентификатор>'. */
  source(uuid: string): SourceTranslation | null;
}

export interface PatchResult {
  patch: Patch | null;
  /** Поля перевода, для которых нет сопоставления: попадают в отчёт. */
  unknownFields: string[];
}

/** Строит накладку перевода для одной записи. */
export function buildPatch(doc: Json, entry: TranslationEntry, mapping: Mapping, context: PatchContext): PatchResult {
  const patch: Patch = {};
  const unknownFields: string[] = [];

  for (const [field, translation] of Object.entries(entry)) {
    if (translation === undefined || translation === null || translation === '') continue;
    const rule = mapping[field];
    if (!rule) {
      if (field !== 'id') unknownFields.push(field);
      continue;
    }
    const path = typeof rule === 'string' ? rule : rule.path;
    const converter = typeof rule === 'string' ? '' : (rule.converter ?? '');
    const original = getPath(doc, path);
    let value = convert(converter, original, translation, doc, context);
    if (path === 'system.description.value' && typeof original === 'string' && typeof value === 'string') {
      // Если после перевода не хватает какой-то ссылки на эффект — дописываем её без английской подписи (сравнение делаем
      // с учётом того, что в переводе часть ссылок может идти по имени или в другом порядке).
      const valueWithoutLabels = value.replace(/\{[^}]*\}/g, '');
      const effectRe = /@UUID\[(Compendium\.[\w-]+\.[\w-]*effects[\w-]*\.Item\.[^\]]+)\](?:\{[^}]*\})?/gi;
      const seenTargets = new Set<string>();
      const missingEffects: string[] = [];
      for (const m of original.matchAll(effectRe)) {
        const ref = m[0];
        const target = m[1]!;
        if (seenTargets.has(target)) continue;
        seenTargets.add(target);
        if (!valueWithoutLabels.includes(target)) {
          missingEffects.push(ref);
        }
      }
      if (missingEffects.length > 0) {
        value = `${value}\n${missingEffects.map((ref) => ref.replace(/\{[^}]*\}/, '')).map((ref) => `<p>${ref}</p>`).join('\n')}`;
      }
    }
    if (value !== undefined) setPath(patch, path, value);
  }

  return { patch: isEmpty(patch) ? null : patch, unknownFields };
}

function convert(converter: string, original: unknown, translation: unknown, doc: Json, context: PatchContext): Patch | string | undefined {
  switch (converter) {
    case 'name':
    case 'itemNameConverter':
    case 'actorNameConverter':
    case 'journalPageNameConverter':
      return typeof translation === 'string' ? cleanName(translation) : undefined;

    case 'actorItemCollectionConverter':
      return Array.isArray(original) ? embeddedItems(original as Json[], translation, context) : undefined;

    case 'prerequisitesConverter': {
      const merged = shapeLike(original, translation);
      if (typeof merged !== 'object') return merged;
      for (const item of Object.values(merged)) {
        if (typeof item === 'object' && typeof item['value'] === 'string') item['value'] = capitalize(item['value']);
      }
      return merged;
    }

    case 'pages':
      return Array.isArray(original) ? journalPages(original as Json[], translation) : undefined;

    case 'tableResults':
      return Array.isArray(original) ? tableResults(original as Json[], translation) : undefined;

    case 'carefulMerge':
    case 'rulesConverter':
      return shapeLike(original, translation);

    default:
      // Обычное поле: строка кладётся как есть, даже если в оригинале это место пустует.
      if (typeof translation === 'string') return translation;
      return shapeLike(original, translation);
  }
}

/**
 * Оставляет от перевода только то, что совпадает по форме с оригиналом: перевод не может добавить
 * записи новые поля или поменять число на текст. Списки превращаются в объект с номерами.
 */
export function shapeLike(original: unknown, translation: unknown): Patch | string | undefined {
  if (translation === undefined || translation === null || original === undefined) return undefined;
  if (typeof original !== 'object' || original === null) {
    return typeof translation === 'string' && (typeof original === 'string' || original === null) ? translation : undefined;
  }
  if (typeof translation !== 'object') return undefined;
  const layer = translation as Record<string, unknown>;
  const result: Patch = {};
  if (Array.isArray(original)) {
    original.forEach((item: unknown, index) => {
      const part = shapeLike(item, layer[index]);
      if (part !== undefined) result[String(index)] = part;
    });
  } else {
    for (const [key, item] of Object.entries(original as Json)) {
      const part = shapeLike(item, layer[key]);
      if (part !== undefined) result[key] = part;
    }
  }
  return isEmpty(result) ? undefined : result;
}

/** Встроенные предметы существа: оружие, способности, заклинания в его листе. */
function embeddedItems(items: Json[], translation: unknown, context: PatchContext): Patch | undefined {
  const result: Patch = {};
  for (const item of items) {
    const id = typeof item['_id'] === 'string' ? item['_id'] : '';
    if (!id) continue;
    const own = ownTranslation(translation, id);
    const part = embeddedItem(item, own, context);
    if (part) result[id] = part;
  }
  return isEmpty(result) ? undefined : result;
}

function ownTranslation(translation: unknown, id: string): TranslationEntry | undefined {
  if (Array.isArray(translation)) {
    return (translation as TranslationEntry[]).find((item) => typeof item === 'object' && item !== null && item['id'] === id);
  }
  if (typeof translation === 'object' && translation !== null) {
    const found = (translation as Record<string, unknown>)[id];
    return typeof found === 'object' && found !== null ? (found as TranslationEntry) : undefined;
  }
  return undefined;
}

function embeddedItem(item: Json, own: TranslationEntry | undefined, context: PatchContext): Patch | null {
  const system = (item['system'] ?? {}) as Json;

  // Знание (Lore): переводится только название.
  if (item['type'] === 'lore') {
    return typeof own?.['name'] === 'string' ? { name: cleanName(own['name']) } : null;
  }

  const sourceUuid = compendiumSource(item);
  const source = sourceUuid ? context.source(sourceUuid) : null;

  // Свиток, жезл, самоцвет заклинания: название — из перевода существа, заклинание внутри — из перевода заклинаний.
  const embeddedSpell = system['spell'];
  if (item['type'] === 'consumable' && ['scroll', 'wand', 'spell-gem'].includes(String(system['category'])) && isObject(embeddedSpell)) {
    const spellUuid = compendiumSource(embeddedSpell);
    const spell = spellUuid ? context.source(spellUuid) : null;
    const entry: TranslationEntry = { ...(own ?? {}) };
    if (entry['description'] === undefined && typeof source?.entry['description'] === 'string') {
      entry['description'] = (spellUuid ? `<p>@UUID[${spellUuid}]</p><hr />` : '') + source.entry['description'];
    }
    const patch = buildPatch(item, entry, source?.mapping ?? DEFAULT_MAPPINGS['Item']!, context).patch ?? {};
    if (spell) {
      const spellPatch = buildPatch(embeddedSpell, spell.entry, spell.mapping, context).patch;
      if (spellPatch) setPath(patch, 'system.spell', spellPatch);
    }
    return isEmpty(patch) ? null : patch;
  }

  if (source) {
    // Предмет взят из компендиума: берём его общий перевод, перевод из листа существа — поверх.
    const entry: TranslationEntry = { ...source.entry, ...(own ?? {}) };
    // Если Ведущий-автор переименовал предмет в листе («Длинный меч +1»), общее название не подходит.
    if (own?.['name'] === undefined && item['name'] !== source.name) delete entry['name'];
    // Если описание в глоссарии — шаблон с заглушками («0 футов», «dc:», «(0)», «0d6», «[Указанный размер]», «Разрыв [0]»),
    // не затираем им реальные числа и КС конкретного существа, если у существа нет своего перевода описания.
    if (own?.['description'] === undefined && typeof entry['description'] === 'string') {
      const desc = entry['description'];
      const orig = typeof (system['description'] as Json | undefined)?.['value'] === 'string' ? String((system['description'] as Json)['value']) : '';
      const hasPlaceholder = /(?:\b0\s*(?:фут|фт|d\d)|dc:\s*(?:0\b|[\|\]])|\(0\)|\[Указанный|Разрыв\s*\[0\])/i.test(desc);
      const origHasPlaceholder = /(?:\b0\s*(?:feet|ft|d\d)|dc:\s*(?:0\b|[\|\]])|\(0\))/i.test(orig);
      if (hasPlaceholder && !origHasPlaceholder) delete entry['description'];
    }
    return buildPatch(item, entry, source.mapping, context).patch;
  }

  return own ? buildPatch(item, own, DEFAULT_MAPPINGS['Item']!, context).patch : null;
}

/** Откуда встроенный предмет: ссылка на запись компендиума, если он оттуда. */
export function compendiumSource(item: Json): string | null {
  const stats = item['_stats'];
  const fromStats = isObject(stats) ? stats['compendiumSource'] : undefined;
  const flags = item['flags'];
  const core = isObject(flags) ? flags['core'] : undefined;
  const fromFlags = isObject(core) ? core['sourceId'] : undefined;
  const uuid = typeof fromStats === 'string' && fromStats ? fromStats : typeof fromFlags === 'string' ? fromFlags : '';
  return uuid.startsWith('Compendium.') ? uuid : null;
}

/** Страницы журнала: в переводе они записаны по английскому названию страницы. */
function journalPages(pages: Json[], translation: unknown): Patch | undefined {
  if (!isObject(translation)) return undefined;
  const result: Patch = {};
  for (const page of pages) {
    const id = String(page['_id'] ?? '');
    const found = translation[String(page['name'])] ?? translation[id];
    if (!id || !isObject(found)) continue;
    const part: Patch = {};
    if (typeof found['name'] === 'string') part['name'] = cleanName(found['name']);
    if (typeof found['text'] === 'string') part['text'] = { content: found['text'] };
    if (!isEmpty(part)) result[id] = part;
  }
  return isEmpty(result) ? undefined : result;
}

/** Строки таблицы случайных результатов: в переводе — по идентификатору строки или по диапазону «1-6». */
function tableResults(results: Json[], translation: unknown): Patch | undefined {
  if (!isObject(translation)) return undefined;
  const result: Patch = {};
  for (const row of results) {
    const id = String(row['_id'] ?? '');
    const range = Array.isArray(row['range']) ? `${row['range'][0]}-${row['range'][1]}` : '';
    const text = translation[id] ?? translation[range];
    if (!id || typeof text !== 'string') continue;
    // В новых данных текст строки лежит в name, в старых — в text или description.
    const field = typeof row['name'] === 'string' ? 'name' : typeof row['text'] === 'string' ? 'text' : 'description';
    result[id] = { [field]: text };
  }
  return isEmpty(result) ? undefined : result;
}

/** Пометку «[Legacy]» в названии убираем: старое и новое различает отметка ремастера. */
export function cleanName(name: string): string {
  return name.replace(/\s*\[Legacy\]/i, '').trim();
}

function capitalize(text: string): string {
  return text ? text[0]!.toUpperCase() + text.slice(1) : text;
}

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEmpty(value: object): boolean {
  for (const _ in value) return false;
  return true;
}

export function getPath(root: unknown, path: string): unknown {
  let current: unknown = root;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Json)[key];
  }
  return current;
}

function setPath(root: Patch, path: string, value: Patch | string): void {
  const keys = path.split('.');
  let current = root;
  for (const key of keys.slice(0, -1)) {
    const next = current[key];
    if (typeof next === 'object') current = next;
    else current = current[key] = {};
  }
  const last = keys[keys.length - 1]!;
  const existing = current[last];
  // Два поля перевода могут попасть в одно место (например, заклинание внутри свитка) — объединяем.
  if (typeof existing === 'object' && typeof value === 'object') current[last] = { ...existing, ...value };
  else current[last] = value;
}
