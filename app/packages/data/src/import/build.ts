/**
 * Сборка базы библиотеки из скачанных данных PF2e и перевода pf2e-ru.
 * Работает только на ноутбуке, в обычном Node.js (не в окне программы и не на телефоне).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BUILTIN_AFFLICTIONS } from '../affliction-catalog.ts';
import { looksLikeAffliction, parseAfflictionFromHtml, type AfflictionSave, type ParsedAffliction } from '../affliction-parse.ts';
import { equipmentPatch } from './equipment.ts';
import { applyPatch } from '../patch.ts';
import { SCHEMA_SQL, SCHEMA_VERSION } from '../schema.ts';
import { fixDocument } from '../spell-fixes.ts';
import { buildPatch, cleanName, getPath, mappingFor, type PatchContext, type TranslationEntry, type TranslationFile } from './babele.ts';
import { bodyText, extractIndex, sortName } from './extract.ts';
import { convertLinks, finalizeDocument } from './finalize.ts';
import { readFoundryPack } from './leveldb.ts';

type Json = Record<string, unknown>;

export interface BuildOptions {
  /** Папка со скачанными данными: в ней pf2e-source и modules. */
  dataDir: string;
  /** Куда положить готовую базу. */
  outFile: string;
  log?: (line: string) => void;
}

export interface PackReport {
  pack: string;
  label: string;
  docType: string;
  files: number;
  imported: number;
  skipped: Record<string, number>;
  /** Есть ли файл перевода для компендиума. */
  hasTranslation: boolean;
  nameTranslated: number;
  fullyTranslated: number;
  /** Записи перевода, которым не нашлось пары в данных (переименованы или удалены в новой версии). */
  unusedEntries: string[];
  unknownFields: string[];
}

export interface BuildReport {
  schemaVersion: number;
  pf2eVersion: string;
  translationVersion: string;
  builtAt: string;
  seconds: number;
  fileSizeMb: number;
  documents: number;
  byKind: Record<string, { total: number; nameTranslated: number; fullyTranslated: number }>;
  packs: PackReport[];
  skippedPacks: { pack: string; reason: string }[];
  sources: number;
  strings: { total: number; translated: number };
  traits: { total: number; translated: number; unresolved: string[] };
  icons: { system: number; systemMissing: number; foundryCore: number; none: number; other: number; missingExamples: string[] };
  /** Ссылки по названию, переведённые в идентификаторы, и те, которым не нашлось пары. */
  links: { converted: number; unresolved: string[] };
  uuidRedirects: number;
}

/** Компендиумы, которые в библиотеку не берём. */
const SKIPPED_PACKS: Record<string, string> = {
  'action-macros': 'макросы Foundry — в Ложе действия встроены',
  'pf2e-macros': 'макросы Foundry',
  'kingmaker-features': 'подсистемы Kingmaker не включены',
};

/** Компендиумы, нужные игроку: попадут в базу Путеискателя. Бестиарии и приключения — нет. */
const PLAYER_PACKS = new Set([
  'actionspf2e',
  'ancestries',
  'ancestryfeatures',
  'backgrounds',
  'classes',
  'classfeatures',
  'familiar-abilities',
  'feats-srd',
  'heritages',
  'spells-srd',
  'conditionitems',
  'equipment-srd',
  'deities',
  'equipment-effects',
  'feat-effects',
  'spell-effects',
  'other-effects',
  'journals',
]);

const DOC_TYPE_ORDER = ['Item', 'Actor', 'JournalEntry', 'RollTable'];

/**
 * Модули, из которых берём данные. Их компендиумы — в формате LevelDB.
 * Берутся только компендиумы для PF2e с записями-предметами и существами; макросы и Starfinder — нет.
 */
const MODULES: { id: string; group: string; player: boolean }[] = [
  { id: 'pf2e-animal-companions', group: 'Модули / Спутники и эйдолоны', player: true },
  { id: 'pf2e-specific-familiars', group: 'Модули / Особые фамильяры', player: true },
  { id: 'pf2e-item-activations', group: 'Модули / Активации предметов', player: true },
  { id: 'pf2e-animist', group: 'Модули / Анимист', player: true },
  { id: 'pf2e-thaum-vuln', group: 'Модули / Тауматург', player: true },
  { id: 'pf2e-summons-assistant', group: 'Модули / Призыв', player: false },
  { id: 'xdy-pf2e-workbench', group: 'Модули / Служебные эффекты', player: false },
];

/** Компендиум к загрузке: из системы PF2e (папка с файлами JSON) или из модуля (база LevelDB). */
interface PackSource {
  /** 'pf2e' или идентификатор модуля. */
  origin: string;
  name: string;
  label: string;
  type: string;
  group: string | null;
  player: boolean;
  dir: string;
  levelDb: boolean;
}

interface SystemPack {
  name: string;
  label: string;
  path: string;
  type: string;
}

export function buildLibrary(options: BuildOptions): BuildReport {
  const log = options.log ?? (() => undefined);
  const started = Date.now();
  const sourceDir = join(options.dataDir, 'pf2e-source');
  const ruDir = join(options.dataDir, 'modules/pf2e-ru/data/community/pf2e');
  const system = readJson(join(sourceDir, 'system.pf2e.json')) as { version: string; packs: SystemPack[]; packFolders?: Json[]; compatibility?: { minimum?: string } };
  const coreVersion = system.compatibility?.minimum ?? '14';
  const ruModule = readJson(join(options.dataDir, 'modules/pf2e-ru/module.json')) as { version: string };

  mkdirSync(dirname(options.outFile), { recursive: true });
  const tempFile = `${options.outFile}.building`;
  for (const leftover of [tempFile, `${tempFile}-journal`, `${tempFile}-wal`, `${tempFile}-shm`]) rmSync(leftover, { force: true });

  const db = new DatabaseSync(tempFile);
  // База собирается с нуля во временный файл: защита от сбоя не нужна, нужна скорость.
  db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 8192; PRAGMA cache_size = -200000;');
  db.exec(SCHEMA_SQL);

  // --- Перевод ---------------------------------------------------------------------------------
  const overlayDir = join(import.meta.dirname, '../../translations');
  const translationCache = new Map<string, TranslationFile | null>();
  /** Файл перевода компендиума: для системы и для модулей они лежат в разных папках; поверх — локальные накладки. */
  const translationOf = (origin: string, packName: string): TranslationFile | null => {
    const key = `${origin}.${packName}`;
    if (!translationCache.has(key)) {
      const file = origin === 'pf2e' ? join(ruDir, 'packs', `${key}.json`) : join(ruDir, '../modules/packs', origin, `${key}.json`);
      const base = existsSync(file) ? (readJson(file) as TranslationFile) : null;
      const overlayFile = join(overlayDir, `${key}.json`);
      const overlay = existsSync(overlayFile) ? (readJson(overlayFile) as TranslationFile) : null;
      if (base && overlay) {
        const mergedEntries: Record<string, TranslationEntry> = { ...(base.entries ?? {}) };
        for (const [entryKey, overlayEntry] of Object.entries(overlay.entries ?? {})) {
          const baseEntry = mergedEntries[entryKey] ?? {};
          const merged: TranslationEntry = { ...baseEntry, ...overlayEntry };
          const baseItems = baseEntry['items'];
          const overlayItems = overlayEntry['items'];
          if (Array.isArray(baseItems) && Array.isArray(overlayItems)) {
            const byId = new Map<string, number>();
            const resultItems = baseItems.map((item, idx) => {
              const id = typeof item === 'object' && item !== null ? String((item as Record<string, unknown>)['id'] ?? '') : '';
              if (id) byId.set(id, idx);
              return item;
            });
            for (const oItem of overlayItems) {
              const id = typeof oItem === 'object' && oItem !== null ? String((oItem as Record<string, unknown>)['id'] ?? '') : '';
              if (id && byId.has(id)) {
                const idx = byId.get(id)!;
                const prev = resultItems[idx];
                resultItems[idx] =
                  typeof prev === 'object' && prev !== null
                    ? { ...(prev as Record<string, unknown>), ...(oItem as Record<string, unknown>) }
                    : oItem;
              } else {
                resultItems.push(oItem);
              }
            }
            merged['items'] = resultItems;
          } else if (
            typeof baseItems === 'object' &&
            baseItems !== null &&
            !Array.isArray(baseItems) &&
            typeof overlayItems === 'object' &&
            overlayItems !== null &&
            !Array.isArray(overlayItems)
          ) {
            const mergedObj: Record<string, unknown> = { ...(baseItems as Record<string, unknown>) };
            for (const [ik, iv] of Object.entries(overlayItems as Record<string, unknown>)) {
              const pv = mergedObj[ik];
              mergedObj[ik] =
                typeof pv === 'object' && pv !== null && typeof iv === 'object' && iv !== null
                  ? { ...(pv as Record<string, unknown>), ...(iv as Record<string, unknown>) }
                  : iv;
            }
            merged['items'] = mergedObj;
          }
          mergedEntries[entryKey] = merged;
        }
        translationCache.set(key, {
          ...base,
          ...overlay,
          folders: { ...(base.folders ?? {}), ...(overlay.folders ?? {}) },
          mapping: { ...(base.mapping ?? {}), ...(overlay.mapping ?? {}) },
          entries: mergedEntries,
        });
      } else {
        translationCache.set(key, overlay ?? base);
      }
    }
    return translationCache.get(key) ?? null;
  };

  /** Английские названия записей по компендиуму и идентификатору: чтобы находить перевод встроенных предметов. */
  const names = new Map<string, Map<string, string>>();
  const context: PatchContext = {
    source(uuid) {
      // 'Compendium.pf2e.equipment-srd.Item.<id>'; в старых данных — без слова Item.
      const parts = uuid.split('.');
      if (parts[0] !== 'Compendium' || parts.length < 4) return null;
      const origin = parts[1]!;
      const packName = parts[2]!;
      const id = parts[parts.length - 1]!;
      const file = translationOf(origin, packName);
      if (!file?.entries) return null;
      const name = names.get(`${origin}.${packName}`)?.get(id) ?? '';
      const entry = file.entries[id] ?? (name ? file.entries[name] : undefined);
      return entry ? { name, entry, mapping: mappingFor('Item', file) } : null;
    },
  };

  // --- Подготовленные запросы ------------------------------------------------------------------
  const insertPack = db.prepare(
    'INSERT INTO packs (id, name, origin, doc_type, label, label_en, grp, player, count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertDoc = db.prepare(
    `INSERT INTO documents (uuid, pack, doc_id, doc_type, type, kind, slug, name, name_en, sort_name, translated,
       level, rarity, category, source_id, remaster, img, folder, data, ru)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertTag = db.prepare('INSERT OR IGNORE INTO document_tags (doc_id, tag, value) VALUES (?, ?, ?)');
  const insertSpell = db.prepare('INSERT INTO spell_index (doc_id, rank, spell_kind, time, save, sustained, range, area) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const insertEquipment = db.prepare(
    'INSERT INTO equipment_index (doc_id, item_type, subtype, grp, base_item, price_cp, bulk, usage, hands) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertFeat = db.prepare('INSERT INTO feat_index (doc_id, feat_category, action_type, actions, prerequisites) VALUES (?, ?, ?, ?, ?)');
  const insertCreature = db.prepare(
    'INSERT INTO creature_index (doc_id, size, hp, ac, perception, fortitude, reflex, will, complex) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
  );
  const insertSearch = db.prepare('INSERT INTO search (rowid, name, name_en, body, body_en) VALUES (?, ?, ?, ?, ?)');
  const insertSource = db.prepare('INSERT INTO sources (id, title, remaster, count) VALUES (?, ?, ?, ?)');

  const sources = new Map<string, { id: number; remaster: boolean; count: number }>();
  const sourceId = (title: string | null, remaster: boolean): number | null => {
    if (!title) return null;
    let source = sources.get(title);
    if (!source) {
      sources.set(title, (source = { id: sources.size + 1, remaster, count: 0 }));
      insertSource.run(source.id, title, remaster ? 1 : 0, 0);
    }
    source.count++;
    return source.id;
  };

  const usedTraits = new Set<string>();
  const icons: BuildReport['icons'] = { system: 0, systemMissing: 0, foundryCore: 0, none: 0, other: 0, missingExamples: [] };
  const iconExists = new Map<string, boolean>();
  const byKind: BuildReport['byKind'] = {};
  const packReports: PackReport[] = [];
  const skippedPacks: BuildReport['skippedPacks'] = [];
  const groups = packGroups(system.packFolders ?? []);
  const LEVEL_DC = [14, 15, 16, 18, 19, 20, 22, 23, 24, 26, 27, 28, 30, 31, 32, 34, 35, 36, 38, 39, 40];
  const spellDefaultDc = (rank: number | null): number => {
    const minLevel = Math.max(1, Math.min(20, (rank ?? 1) * 2 - 1));
    return LEVEL_DC[minLevel] ?? 15;
  };
  const SKIP_AFFLICTION_SLUGS = new Set(['cleanse-affliction', 'restoration', 'remove-curse', 'remove-disease', 'neutralize-poison', 'sound-body']);
  const uuidNames = new Map<string, string>();
  interface AfflictionCandidate {
    uuid: string | null;
    name: string;
    nameEn: string;
    level: number | null;
    sourceName: string | null;
    desc: string;
    traits: string[];
    defaultSave?: AfflictionSave | null;
    defaultDc?: number | null;
    rank?: number | null;
  }
  const afflictionCandidates: AfflictionCandidate[] = [];
  const afflictionCatalog = new Map<
    string,
    { id: string; uuid: string | null; kind: string; name: string; nameEn: string; level: number | null; sourceName: string | null; affliction: ParsedAffliction }
  >();
  const pushAffliction = (
    uuid: string | null,
    name: string,
    nameEn: string,
    level: number | null,
    sourceName: string | null,
    parsed: ParsedAffliction | null,
  ): void => {
    if (!parsed || typeof parsed.dc !== 'number' || parsed.dc <= 0 || parsed.stages.length === 0) return;
    const key = `${parsed.kind}:${sortName(name)}:${parsed.dc}`;
    const existing = afflictionCatalog.get(key);
    if (existing) {
      if (sourceName) {
        const currentSources = (existing.sourceName ?? '').split(', ').filter(Boolean);
        if (!currentSources.includes(sourceName) && currentSources.length < 4) {
          existing.sourceName = [...currentSources, sourceName].join(', ');
        }
      }
      const betterUuid = uuid && !existing.uuid;
      const betterOnset = parsed.onsetSeconds !== null && existing.affliction.onsetSeconds === null;
      const betterRu = existing.name === existing.nameEn && name !== nameEn;
      if (betterUuid || betterOnset || betterRu) {
        existing.uuid = uuid ?? existing.uuid;
        if (betterRu) existing.name = name;
        if (betterOnset || (betterUuid && !existing.uuid)) {
          existing.affliction = { ...parsed, name: existing.name, sourceUuid: existing.uuid };
        }
      }
      return;
    }
    afflictionCatalog.set(key, {
      id: `lib-${afflictionCatalog.size + 1}`,
      uuid: uuid ?? null,
      kind: parsed.kind,
      name,
      nameEn,
      level,
      sourceName: sourceName ?? null,
      affliction: { ...parsed, name, sourceUuid: uuid ?? parsed.sourceUuid ?? null },
    });
  };
  let documents = 0;

  // --- Компендиумы -----------------------------------------------------------------------------
  const packSources: PackSource[] = [];
  for (const pack of system.packs) {
    const dir = join(sourceDir, 'packs/pf2e', pack.path.replace(/^packs\//, ''));
    if (SKIPPED_PACKS[pack.name] || !DOC_TYPE_ORDER.includes(pack.type)) {
      skippedPacks.push({ pack: pack.name, reason: SKIPPED_PACKS[pack.name] ?? `вид записей ${pack.type} не нужен` });
    } else if (!existsSync(dir)) {
      skippedPacks.push({ pack: pack.name, reason: 'нет папки с данными' });
    } else {
      packSources.push({ origin: 'pf2e', name: pack.name, label: pack.label, type: pack.type, group: groups.get(pack.name) ?? null, player: PLAYER_PACKS.has(pack.name), dir, levelDb: false });
    }
  }
  for (const module of MODULES) {
    const moduleDir = join(options.dataDir, 'modules', module.id);
    if (!existsSync(join(moduleDir, 'module.json'))) {
      skippedPacks.push({ pack: module.id, reason: 'модуль не скачан' });
      continue;
    }
    const manifest = readJson(join(moduleDir, 'module.json')) as { packs?: (SystemPack & { system?: string })[] };
    for (const pack of manifest.packs ?? []) {
      const dir = join(moduleDir, pack.path.replace(/\.db$/, ''));
      // Только PF2e (не Starfinder) и только предметы и существа: макросы и служебные таблицы не нужны.
      if ((pack.system ?? 'pf2e') !== 'pf2e' || !['Item', 'Actor'].includes(pack.type) || !existsSync(dir)) continue;
      packSources.push({ origin: module.id, name: pack.name, label: pack.label, type: pack.type, group: module.group, player: module.player, dir, levelDb: true });
    }
  }

  const ordered = packSources.sort((a, b) => DOC_TYPE_ORDER.indexOf(a.type) - DOC_TYPE_ORDER.indexOf(b.type));
  for (const pack of ordered) {
    const packId = `${pack.origin}.${pack.name}`;
    const translation = translationOf(pack.origin, pack.name);
    const entries = translation?.entries ?? {};
    const mapping = mappingFor(pack.type, translation);
    const usedEntries = new Set<string>();
    const unknownFields = new Set<string>();
    const loaded = pack.levelDb ? readFoundryPack(pack.dir) : { documents: jsonFiles(pack.dir).map((path) => readJson(path) as Json), folders: readFolders(pack.dir) };
    const folders = folderPaths(loaded.folders, translation?.folders ?? {});
    const packNames = new Map<string, string>();
    names.set(packId, packNames);

    const report: PackReport = {
      pack: pack.origin === 'pf2e' ? pack.name : packId,
      label: translation?.label ?? pack.label,
      docType: pack.type,
      files: 0,
      imported: 0,
      skipped: {},
      hasTranslation: translation !== null,
      nameTranslated: 0,
      fullyTranslated: 0,
      unusedEntries: [],
      unknownFields: [],
    };

    insertPack.run(packId, pack.name, pack.origin, pack.type, report.label, pack.label, pack.group, pack.player ? 1 : 0, 0);

    db.exec('BEGIN');
    for (const doc of loaded.documents) {
      if (Array.isArray(doc) || typeof doc['_id'] !== 'string' || typeof doc['name'] !== 'string') continue;
      report.files++;
      const docId = doc['_id'];
      const nameEn = doc['name'];
      packNames.set(docId, nameEn);
      const uuid = `Compendium.${packId}.${pack.type}.${docId}`;
      // Запись доводится до вида, в котором она лежала бы в компендиуме Foundry: на него рассчитан движок правил.
      finalizeDocument(doc, { uuid, docType: pack.type, systemVersion: system.version, coreVersion });
      if (pack.type === 'Item' && doc['type'] === 'spell') {
        fixDocument(doc);
      }

      const index = extractIndex(doc, pack.type);
      if (!index.kind) {
        report.skipped[index.type] = (report.skipped[index.type] ?? 0) + 1;
        continue;
      }
      // Классы из модуля спутников — не классы игроков: «Щитоносец», «Снайпер» берут последователи,
      // «Зверь-компаньон», «Эйдолон» — сами спутники. В навигаторе они помечены и стоят после настоящих классов.
      if (index.kind === 'class') index.category = pack.origin === 'pf2e' ? 'player' : pack.name === 'AC-Followers' ? 'follower' : 'companion';

      // Перевод: сначала по идентификатору, потом по английскому названию.
      const entryKey = docId in entries ? docId : nameEn in entries ? nameEn : null;
      const entry: TranslationEntry | null = entryKey ? entries[entryKey]! : null;
      if (entryKey) usedEntries.add(entryKey);
      const built = entry ? buildPatch(doc, entry, mapping, context) : null;
      built?.unknownFields.forEach((field) => unknownFields.add(field));
      const patch = packId === 'pf2e.equipment-srd' ? equipmentPatch(doc, built?.patch ?? null) : built?.patch ?? null;
      const localized = patch ? applyPatch(doc, patch) : doc;

      const name = cleanName(String(localized['name']));
      uuidNames.set(uuid, name);
      const bodyEn = bodyText(doc, pack.type);
      const body = patch ? bodyText(localized, pack.type) : '';
      const nameTranslated = name !== nameEn;
      // Полный перевод — когда переведён и текст (или переводить в записи, кроме названия, нечего).
      const translated = !patch ? 0 : body !== bodyEn || bodyEn === '' ? 2 : nameTranslated ? 1 : 0;
      if (translated >= 1) report.nameTranslated++;
      if (translated === 2) report.fullyTranslated++;

      const folderId = typeof doc['folder'] === 'string' ? doc['folder'] : '';
      const result = insertDoc.run(
        uuid,
        packId,
        docId,
        pack.type,
        index.type,
        index.kind,
        index.slug,
        name,
        nameEn,
        sortName(name),
        translated,
        index.level,
        index.rarity,
        index.category,
        sourceId(index.sourceTitle, index.remaster),
        index.remaster ? 1 : 0,
        index.img,
        folders.get(folderId) ?? null,
        JSON.stringify(doc),
        patch ? JSON.stringify(patch) : null,
      );
      const rowId = Number(result.lastInsertRowid);

      for (const [tag, value] of index.tags) {
        insertTag.run(rowId, tag, value);
        if (tag === 'trait') usedTraits.add(value);
      }
      if (index.spell) {
        const s = index.spell;
        insertSpell.run(rowId, s.rank, s.spellKind, s.time, s.save, s.sustained ? 1 : 0, s.range, s.area);
      }
      if (index.equipment) {
        const e = index.equipment;
        insertEquipment.run(rowId, e.itemType, e.subtype, e.group, e.baseItem, e.priceCp, e.bulk, e.usage, e.hands);
      }
      if (index.feat) {
        const f = index.feat;
        insertFeat.run(rowId, f.featCategory, f.actionType, f.actions, prerequisitesLine(localized));
      }
      if (index.creature) {
        const c = index.creature;
        insertCreature.run(rowId, c.size, c.hp, c.ac, c.perception, c.fortitude, c.reflex, c.will, c.complex === null ? null : c.complex ? 1 : 0);
      }
      // Если перевода нет, английский текст кладём только в английские столбцы — без повторов.
      insertSearch.run(rowId, name, nameTranslated ? nameEn : '', body, bodyEn);

      // Собираем кандидатов болезней, ядов и проклятий (разбор пойдёт после наполнения uuidNames).
      if (['equipment', 'spell', 'action', 'feat', 'effect'].includes(index.kind)) {
        const desc = String(getPath(localized, 'system.description.value') ?? '');
        const itemTraits = Array.isArray(getPath(localized, 'system.traits.value')) ? (getPath(localized, 'system.traits.value') as string[]) : [];
        const hasStage = /(?:Stage|Стадия)\s*1\b/i.test(desc);
        const hasAffTrait = itemTraits.includes('disease') || itemTraits.includes('curse') || itemTraits.includes('poison');
        const isHealingOrCure = itemTraits.includes('healing') || SKIP_AFFLICTION_SLUGS.has(index.slug ?? '');
        if (!isHealingOrCure && (hasStage || (hasAffTrait && looksLikeAffliction([desc], itemTraits)))) {
          const saveStat = index.kind === 'spell' ? (getPath(localized, 'system.defense.save.statistic') as AfflictionSave | undefined) : undefined;
          const isBasicSave = index.kind === 'spell' && getPath(localized, 'system.defense.save.basic') === true;
          if (!isBasicSave || hasStage) {
            afflictionCandidates.push({
              uuid,
              name,
              nameEn,
              level: index.level,
              sourceName: index.sourceTitle,
              desc,
              traits: itemTraits,
              ...(saveStat ? { defaultSave: saveStat } : {}),
              ...(index.kind === 'spell' ? { defaultDc: spellDefaultDc(index.level), rank: index.level } : {}),
            });
          }
        }
      } else if ((index.kind === 'creature' || index.kind === 'hazard') && Array.isArray(localized['items'])) {
        const origItems = Array.isArray(doc['items']) ? (doc['items'] as Json[]) : [];
        const locItems = localized['items'] as Json[];
        const creatureLabel = `${name}${index.level !== null ? ` (ур. ${index.level})` : ''}`;
        for (let i = 0; i < locItems.length; i++) {
          const item = locItems[i];
          if (!item || typeof item !== 'object') continue;
          const desc = String(getPath(item, 'system.description.value') ?? '');
          const itemTraits = Array.isArray(getPath(item, 'system.traits.value')) ? (getPath(item, 'system.traits.value') as string[]) : [];
          const hasStage = /(?:Stage|Стадия)\s*1\b/i.test(desc);
          const hasAffTrait = itemTraits.includes('disease') || itemTraits.includes('curse') || itemTraits.includes('poison');
          if (!itemTraits.includes('healing') && (hasStage || (hasAffTrait && looksLikeAffliction([desc], itemTraits)))) {
            const itemName = cleanName(String(item['name'] ?? ''));
            const origName = cleanName(String(origItems[i]?.['name'] ?? itemName));
            if (!itemName) continue;
            afflictionCandidates.push({
              uuid: null,
              name: itemName,
              nameEn: origName,
              level: index.level,
              sourceName: creatureLabel,
              desc,
              traits: itemTraits,
            });
          }
        }
      }

      countIcon(index.img, sourceDir, icons, iconExists);
      const kind = (byKind[index.kind] ??= { total: 0, nameTranslated: 0, fullyTranslated: 0 });
      kind.total++;
      if (translated >= 1) kind.nameTranslated++;
      if (translated === 2) kind.fullyTranslated++;
      report.imported++;
      documents++;
    }
    db.prepare('UPDATE packs SET count = ? WHERE id = ?').run(report.imported, packId);
    db.exec('COMMIT');

    report.unusedEntries = Object.keys(entries).filter((key) => !usedEntries.has(key));
    report.unknownFields = [...unknownFields].sort();
    packReports.push(report);
    log(`${pack.name}: ${report.imported} записей, переведено ${report.fullyTranslated}`);
  }

  // --- Ссылки по названию → по идентификатору ---------------------------------------------------
  // Теперь известны названия всех записей: можно заменить ссылки вида «…Item.Power Attack» на «…Item.<id>».
  log('Ссылки между записями…');
  const ids = new Map<string, Map<string, string>>();
  for (const [packId, byId] of names) {
    const byName = new Map<string, string>();
    for (const [id, name] of byId) if (!byName.has(name)) byName.set(name, id);
    ids.set(packId, byName);
  }
  const linkMaps = { names, ids };
  const unresolvedLinks = new Set<string>();
  let convertedLinks = 0;
  db.exec('BEGIN');
  const updateData = db.prepare('UPDATE documents SET data = ? WHERE id = ?');
  const updateRu = db.prepare('UPDATE documents SET ru = ? WHERE id = ?');
  for (const row of db.prepare("SELECT id, data, ru FROM documents WHERE data LIKE '%Compendium.pf2e.%' OR ru LIKE '%Compendium.pf2e.%'").iterate() as Iterable<{ id: number; data: string; ru: string | null }>) {
    const converted = convertLinks(row.data, linkMaps, unresolvedLinks);
    if (converted !== row.data) {
      updateData.run(converted, row.id);
      convertedLinks++;
    }
    if (row.ru && row.ru.includes('Compendium.pf2e.')) {
      const convertedRu = convertLinks(row.ru, linkMaps, unresolvedLinks);
      if (convertedRu !== row.ru) {
        updateRu.run(convertedRu, row.id);
        convertedLinks++;
      }
    }
  }
  db.exec('COMMIT');

  // Переадресация устаревших ссылок: запись переименовали или перенесли в другой компендиум.
  const redirectsFile = join(sourceDir, 'build/uuid-redirects/pf2e.json');
  const redirects: Record<string, string> = {};
  if (existsSync(redirectsFile)) {
    for (const [from, to] of Object.entries(readJson(redirectsFile) as Record<string, string>)) {
      redirects[from] = convertLinks(to, linkMaps, unresolvedLinks);
    }
  }

  // --- Источники, слова интерфейса, признаки ---------------------------------------------------
  db.exec('BEGIN');
  const updateSource = db.prepare('UPDATE sources SET count = ? WHERE id = ?');
  for (const source of sources.values()) updateSource.run(source.count, source.id);

  const en = new Map<string, string>();
  const ru = new Map<string, string>();
  for (const [enFile, ruFile] of [
    ['en.json', 'pf2e.json'],
    ['action-en.json', 'action-pf2e.json'],
    ['re-en.json', 're-pf2e.json'],
  ] as const) {
    flatten(readJson(join(sourceDir, 'static/lang', enFile)), '', en);
    if (existsSync(join(ruDir, ruFile))) flatten(readJson(join(ruDir, ruFile)), '', ru);
  }
  const insertString = db.prepare('INSERT INTO strings (key, en, ru) VALUES (?, ?, ?)');
  let stringsTranslated = 0;
  for (const [key, value] of en) {
    const translated = ru.get(key);
    const differs = translated !== undefined && translated !== value ? translated : null;
    if (differs) stringsTranslated++;
    insertString.run(key, value, differs);
  }

  const traitKeys = parseTraitKeys(readFileSync(join(sourceDir, 'src/scripts/config/traits.ts'), 'utf8'));
  const insertTrait = db.prepare('INSERT INTO traits (slug, label, label_en, description, description_en) VALUES (?, ?, ?, ?, ?)');
  const unresolved: string[] = [];
  let traitsTranslated = 0;
  const allTraits = new Set([...traitKeys.keys(), ...usedTraits]);
  for (const slug of [...allTraits].sort()) {
    const keys = traitKeys.get(slug);
    const labelEn = (keys?.label && en.get(keys.label)) || titleCase(slug);
    const labelRu = keys?.label ? ru.get(keys.label) : undefined;
    if (!keys?.label || !en.has(keys.label)) {
      if (usedTraits.has(slug)) unresolved.push(slug);
    }
    if (labelRu && labelRu !== labelEn) traitsTranslated++;
    insertTrait.run(
      slug,
      labelRu ?? labelEn,
      labelEn,
      (keys?.description && (ru.get(keys.description) ?? en.get(keys.description))) || null,
      (keys?.description && en.get(keys.description)) || null,
    );
  }

  const insertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
  const resolveUuidName = (u: string): string | null => uuidNames.get(convertLinks(u, linkMaps, unresolvedLinks)) ?? uuidNames.get(u) ?? null;
  for (const cand of afflictionCandidates) {
    const parsed = parseAfflictionFromHtml(cand.name, null, [cand.desc], cand.traits, cand.uuid, {
      resolveUuid: resolveUuidName,
      defaultSave: cand.defaultSave ?? null,
      defaultDc: cand.defaultDc ?? null,
      rank: cand.rank ?? null,
    });
    pushAffliction(cand.uuid, cand.name, cand.nameEn, cand.level, cand.sourceName, parsed);
  }
  const insertAffliction = db.prepare(
    `INSERT INTO afflictions (id, uuid, kind, name, name_en, sort_name, level, dc, save, virulent, source_name, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const entry of BUILTIN_AFFLICTIONS) {
    const key = `${entry.kind}:${sortName(entry.nameEn)}:${entry.dc}`;
    if (!afflictionCatalog.has(key)) {
      afflictionCatalog.set(key, {
        id: entry.id,
        uuid: entry.uuid,
        kind: entry.kind,
        name: entry.name,
        nameEn: entry.nameEn,
        level: entry.level,
        sourceName: entry.sourceName,
        affliction: entry.affliction,
      });
    }
  }
  for (const entry of afflictionCatalog.values()) {
    insertAffliction.run(
      entry.id,
      entry.uuid,
      entry.kind,
      entry.name,
      entry.nameEn,
      sortName(entry.name),
      entry.level,
      entry.affliction.dc ?? 15,
      entry.affliction.save,
      entry.affliction.virulent ? 1 : 0,
      entry.sourceName,
      JSON.stringify(entry.affliction),
    );
  }
  const builtAt = new Date().toISOString();
  insertMeta.run('schema_version', String(SCHEMA_VERSION));
  insertMeta.run('pf2e_version', system.version);
  insertMeta.run('translation_version', ruModule.version);
  insertMeta.run('built_at', builtAt);
  insertMeta.run('documents', String(documents));
  insertMeta.run('core_version', coreVersion);
  insertMeta.run('uuid_redirects', JSON.stringify(redirects));
  db.exec('COMMIT');

  log('Индекс поиска и статистика…');
  db.exec("INSERT INTO search (search) VALUES ('optimize')");
  db.exec('ANALYZE');
  db.close();

  for (const old of [options.outFile, `${options.outFile}-wal`, `${options.outFile}-shm`]) rmSync(old, { force: true });
  renameSync(tempFile, options.outFile);

  return {
    schemaVersion: SCHEMA_VERSION,
    pf2eVersion: system.version,
    translationVersion: ruModule.version,
    builtAt,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    fileSizeMb: Math.round((statSync(options.outFile).size / (1024 * 1024)) * 10) / 10,
    documents,
    byKind,
    packs: packReports,
    skippedPacks,
    sources: sources.size,
    strings: { total: en.size, translated: stringsTranslated },
    traits: { total: allTraits.size, translated: traitsTranslated, unresolved: unresolved.sort() },
    icons,
    links: { converted: convertedLinks, unresolved: [...unresolvedLinks].sort() },
    uuidRedirects: Object.keys(redirects).length,
  };
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, ''));
}

/** Все файлы записей в папке компендиума, кроме служебных (_folders.json). */
function jsonFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) jsonFiles(path, out);
    else if (entry.name.endsWith('.json') && !entry.name.startsWith('_')) out.push(path);
  }
  return out;
}

/** Папки внутри компендиума: идентификатор → путь из названий («Родословная / Эльф»), по-русски, где переведено. */
function readFolders(dir: string): Json[] {
  const file = join(dir, '_folders.json');
  return existsSync(file) ? (readJson(file) as Json[]) : [];
}

function folderPaths(raw: Json[], translated: Record<string, string>): Map<string, string> {
  const result = new Map<string, string>();
  const list = raw.filter((folder) => typeof folder['_id'] === 'string' && typeof folder['name'] === 'string') as { _id: string; name: string; folder?: string | null }[];
  const byId = new Map(list.map((folder) => [folder._id, folder]));
  for (const folder of list) {
    const parts: string[] = [];
    let current: (typeof list)[number] | undefined = folder;
    for (let depth = 0; current && depth < 8; depth++) {
      parts.unshift(translated[current.name] ?? current.name);
      current = current.folder ? byId.get(current.folder) : undefined;
    }
    result.set(folder._id, parts.join(' / '));
  }
  return result;
}

/** Группы компендиумов из описания системы: компендиум → «Bestiaries / Adventure Paths». */
function packGroups(folders: Json[], prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const folder of folders) {
    const path = prefix ? `${prefix} / ${String(folder['name'])}` : String(folder['name']);
    for (const pack of Array.isArray(folder['packs']) ? (folder['packs'] as string[]) : []) out.set(pack, path);
    if (Array.isArray(folder['folders'])) packGroups(folder['folders'] as Json[], path, out);
  }
  return out;
}

function prerequisitesLine(doc: Json): string | null {
  const list = getPath(doc, 'system.prerequisites.value');
  if (!Array.isArray(list)) return null;
  const line = list
    .map((item) => (typeof item === 'object' && item !== null ? String((item as Json)['value'] ?? '') : ''))
    .filter(Boolean)
    .join('; ');
  return line || null;
}

function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof value === 'string') {
    out.set(prefix, value);
  } else if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    for (const [key, item] of Object.entries(value)) flatten(item, prefix ? `${prefix}.${key}` : key, out);
  }
}

/**
 * Словари признаков в исходниках системы — это строки вида `fire: "PF2E.TraitFire",`.
 * Вытаскиваем из них ключи названия и описания каждого признака.
 */
export function parseTraitKeys(source: string): Map<string, { label?: string; description?: string }> {
  const result = new Map<string, { label?: string; description?: string }>();
  const line = /^\s*(?:"([^"]+)"|([A-Za-z0-9_]+)):\s*"(PF2E\.[A-Za-z0-9_.]+)",?\s*$/gm;
  for (const match of source.matchAll(line)) {
    const slug = match[1] ?? match[2]!;
    const key = match[3]!;
    const entry = result.get(slug) ?? {};
    if (key.includes('TraitDescription')) entry.description ??= key;
    else entry.label ??= key;
    result.set(slug, entry);
  }
  return result;
}

function safeDecode(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

function titleCase(slug: string): string {
  return slug
    .split('-')
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : word))
    .join(' ');
}

function countIcon(img: string | null, sourceDir: string, icons: BuildReport['icons'], cache: Map<string, boolean>): void {
  if (!img) {
    icons.none++;
  } else if (img.startsWith('systems/pf2e/')) {
    let exists = cache.get(img);
    // В путях встречаются закодированные знаки (%27 — апостроф).
    if (exists === undefined) cache.set(img, (exists = existsSync(join(sourceDir, 'static', safeDecode(img.slice('systems/pf2e/'.length))))));
    if (exists) icons.system++;
    else {
      icons.systemMissing++;
      if (icons.missingExamples.length < 15 && !icons.missingExamples.includes(img)) icons.missingExamples.push(img);
    }
  } else if (img.startsWith('icons/')) {
    icons.foundryCore++;
  } else {
    icons.other++;
  }
}
