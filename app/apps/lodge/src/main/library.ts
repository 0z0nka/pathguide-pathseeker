import { existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { DatabaseSync, StatementSync } from 'node:sqlite';
import { app, net } from 'electron';
import {
  applyPatch,
  buildCard,
  cardTexts,
  buildListQuery,
  detectSpellContainer,
  Glossary,
  inlineLabels,
  isUnidentifiedDoc,
  LIBRARY_TABS,
  parseUuid,
  queryAfflictions,
  SCHEMA_VERSION,
  spellHeightenMeta,
  tokenizeInline,
  unidentifiedCard,
  type AfflictionCatalogEntry,
  type AfflictionKind,
  type CardView,
  type FormulaContext,
  type LibraryQuery,
  type LibraryRow,
  type TraitInfo,
} from '@lodge/data';
import type { CardResult, FacetOption, LibraryFacets, LibraryLabels, LibraryList, LibraryStatus, LinkTarget } from '../shared/types';
import { customTreasureUuid, parseCustomTreasureId, toPf2eItem, type CustomTreasureStore } from './custom-treasures';

type Json = Record<string, unknown>;

/** В собранной программе база лежит внутри ресурсов; при запуске из папки проекта — рядом с кодом. */
const projectDir = (): string => resolve(app.getAppPath(), '../../..');
const libraryFile = (): string =>
  app.isPackaged === true ? join(process.resourcesPath, 'data', 'library.db') : resolve(projectDir(), 'app/data/library.db');
/** Папка картинок открытой кампании (портреты): её задаёт служба движка при открытии кампании. */
let campaignAssets: string | null = null;
export function setCampaignAssets(dir: string | null): void {
  campaignAssets = dir;
}

const assetRoots = (): Record<string, string | null> => ({
  // Картинки кампании: lodge-asset://campaign/portrait_….png
  campaign: campaignAssets,
});

/**
 * Библиотека правил: открывает базу только на чтение и отвечает на запросы окна.
 * Сама база собирается загрузчиком (пакет data, папка import).
 */
export class Library {
  private db: DatabaseSync | null = null;
  private status: LibraryStatus = { ok: false, error: 'Библиотека ещё не открыта.', file: libraryFile(), documents: 0, pf2eVersion: '', translationVersion: '', builtAt: '' };
  private glossary = new Glossary({ string: () => undefined, trait: () => undefined });
  private traits = new Map<string, TraitInfo>();
  private strings = new Map<string, string>();
  private readonly facetCache = new Map<string, LibraryFacets>();
  private readonly statements = new Map<string, StatementSync>();
  private customTreasures: CustomTreasureStore | null = null;

  setCustomTreasures(store: CustomTreasureStore): void {
    this.customTreasures = store;
    this.invalidateFacets();
  }

  invalidateFacets(): void {
    this.facetCache.clear();
  }

  async open(): Promise<LibraryStatus> {
    const file = libraryFile();
    const fail = (error: string): LibraryStatus => (this.status = { ...this.status, ok: false, error, file });
    if (!existsSync(file)) {
      return fail('База библиотеки не собрана. Попроси помощника выполнить: node packages/data/src/import/cli.ts');
    }
    try {
      const sqlite = await import('node:sqlite');
      const db = new sqlite.DatabaseSync(file, { readOnly: true });
      const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
      if (Number(meta.get('schema_version')) !== SCHEMA_VERSION) {
        db.close();
        return fail(`База библиотеки собрана старой версией программы (${meta.get('schema_version')} вместо ${SCHEMA_VERSION}). Её нужно пересобрать.`);
      }
      db.exec('PRAGMA query_only = ON; PRAGMA cache_size = -16000;');

      const strings = new Map<string, string>();
      for (const row of db.prepare('SELECT key, en, ru FROM strings').all() as { key: string; en: string; ru: string | null }[]) {
        strings.set(row.key, row.ru ?? row.en);
      }
      this.traits = new Map(
        (db.prepare('SELECT slug, label, description FROM traits').all() as unknown as TraitInfo[]).map((trait) => [trait.slug, { ...trait }]),
      );
      this.strings = strings;
      this.glossary = new Glossary({ string: (key) => strings.get(key), trait: (slug) => this.traits.get(slug) });
      this.db = db;
      this.status = {
        ok: true,
        error: null,
        file,
        documents: Number(meta.get('documents') ?? 0),
        pf2eVersion: meta.get('pf2e_version') ?? '',
        translationVersion: meta.get('translation_version') ?? '',
        builtAt: meta.get('built_at') ?? '',
      };
    } catch (err) {
      fail(`База библиотеки не открылась: ${(err as Error).message}`);
    }
    return this.status;
  }

  close(): void {
    this.db?.close();
    this.db = null;
  }

  /** Открытая база — для движка правил: он читает из неё компендиумы и слова интерфейса. */
  reader(): DatabaseSync | null {
    return this.db;
  }

  /**
   * Карточка предмета, лежащего в листе актёра (а не в библиотеке): черта, заклинание, оружие с рунами.
   * Запись уже переведена, поэтому перевод не накладывается.
   */
  cardForItem(
    doc: Json,
    uuid: string,
    heightened: { rank: number; baseRank: number; damage: { formula: string; type: string }[] } | null = null,
    maskUnidentified = false,
    formulaContext: FormulaContext | null = null,
    actionEffect: { itemId?: string | null; uuid?: string | null; name: string } | null = null,
  ): CardResult {
    if (maskUnidentified && isUnidentifiedDoc(doc)) {
      return { card: unidentifiedCard(doc, uuid), links: {}, page: null };
    }
    const type = String(doc['type'] ?? '');
    const physical = ['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'kit', 'book'];
    const kind = physical.includes(type) ? 'equipment' : ['spell', 'feat', 'action', 'effect', 'condition', 'ancestry', 'heritage', 'background', 'class', 'deity'].includes(type) ? type : 'other';
    const system = (doc['system'] ?? {}) as Json;
    const level = (system['level'] as Json | undefined)?.['value'];
    const publication = (system['publication'] ?? {}) as Json;
    const localized = this.expandLocalize(doc) as Json;
    const card = buildCard(
      {
        uuid,
        kind,
        type,
        nameEn: String(doc['name'] ?? ''),
        level: typeof level === 'number' ? level : null,
        rarity: typeof (system['traits'] as Json | undefined)?.['rarity'] === 'string' ? ((system['traits'] as Json)['rarity'] as string) : null,
        img: typeof doc['img'] === 'string' ? doc['img'] : null,
        source: typeof publication['title'] === 'string' && publication['title'] ? (publication['title'] as string) : null,
        remaster: publication['remaster'] === true,
        translated: 2,
        heightened,
        formulaContext,
        actionEffect,
      },
      localized,
      this.glossary,
    );
    return { card, links: this.linksOf(card), page: null };
  }

  private linksOf(card: CardView): Record<string, LinkTarget | null> {
    const links: Record<string, LinkTarget | null> = {};
    for (const text of cardTexts(card)) {
      if (!text.includes('@')) continue;
      for (const token of tokenizeInline(text)) {
        if (token.type === 'link' && !(token.uuid in links)) links[token.uuid] = this.resolve(token.uuid);
      }
    }
    return links;
  }

  /** Куда ведут ссылки в произвольном тексте (описание существа, биография). */
  linksInTexts(texts: string[]): Record<string, LinkTarget | null> {
    const links: Record<string, LinkTarget | null> = {};
    for (const text of texts) {
      if (!text?.includes('@')) continue;
      for (const token of tokenizeInline(text)) {
        if (token.type === 'link' && !(token.uuid in links)) links[token.uuid] = this.resolve(token.uuid);
      }
    }
    return links;
  }

  getStatus(): LibraryStatus {
    return this.status;
  }

  list(query: LibraryQuery): LibraryList {
    if (query.tab === 'custom') {
      const customRows = this.customTreasures ? this.customTreasures.filterForLibrary(query) : [];
      const offset = Math.max(0, Math.trunc(query.offset));
      const limit = Math.max(1, Math.min(500, Math.trunc(query.limit)));
      return { total: customRows.length, rows: customRows.slice(offset, offset + limit) };
    }
    if (!this.db) return { total: 0, rows: [] };
    const customRows = this.customTreasures ? this.customTreasures.filterForLibrary(query) : [];
    const offset = Math.max(0, Math.trunc(query.offset));
    const limit = Math.max(1, Math.min(500, Math.trunc(query.limit)));
    const head = offset < customRows.length ? customRows.slice(offset, offset + limit) : [];
    const sqlLimit = Math.max(0, limit - head.length);
    const sqlOffset = Math.max(0, offset - customRows.length);
    const sqlQuery: LibraryQuery = { ...query, offset: sqlOffset, limit: Math.max(1, sqlLimit) };
    const built = buildListQuery(sqlQuery);
    const totalSql = (this.prepare(built.countSql).get(...built.countParams) as { total: number }).total;
    const rows =
      sqlLimit > 0
        ? (this.prepare(built.sql).all(...built.params) as unknown as (Omit<LibraryRow, 'remaster' | 'legacy'> & { remaster: number; legacy: number })[])
        : [];
    const total = totalSql + customRows.length;
    const equipIds = rows.filter((r) => r.kind === 'equipment').map((r) => r.id);
    const metaById = new Map<
      number,
      { id: number; slug: string; subtype: string; hasSpell: number; pricePer: number; isWand: number; isConsumableTrait: number; isSnare: number }
    >();
    if (equipIds.length > 0) {
      const marks = equipIds.map(() => '?').join(', ');
      const extraRows = this.db
        .prepare(
          `SELECT d.id, d.slug, COALESCE(e.subtype, '') AS subtype, (json_extract(d.data, '$.system.spell') IS NOT NULL) AS hasSpell,
                  CAST(COALESCE(json_extract(d.data, '$.system.price.per'), 1) AS INTEGER) AS pricePer,
                  EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'wand') AS isWand,
                  EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'consumable') AS isConsumableTrait,
                  EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'snare') AS isSnare
           FROM documents d
           LEFT JOIN equipment_index e ON e.doc_id = d.id
           WHERE d.id IN (${marks})`,
        )
        .all(...equipIds) as unknown as {
        id: number;
        slug: string;
        subtype: string;
        hasSpell: number;
        pricePer: number;
        isWand: number;
        isConsumableTrait: number;
        isSnare: number;
      }[];
      for (const extra of extraRows) metaById.set(extra.id, extra);
    }
    return {
      total,
      rows: [
        ...head,
        ...rows.map((row) => {
          const extra = metaById.get(row.id);
          const spellSlot = extra
            ? detectSpellContainer({
                slug: extra.slug,
                type: row.type,
                subtype: extra.subtype,
                level: row.level,
                hasSpell: Boolean(extra.hasSpell),
              })
            : null;
          const per = extra ? Math.max(1, Number(extra.pricePer) || 1) : 1;
          const maxBatchSize = extra
            ? extra.subtype === 'wand' || Boolean(extra.isWand)
              ? 1
              : per > 1
                ? per
                : row.type === 'consumable' ||
                    row.type === 'ammo' ||
                    extra.subtype === 'ammo' ||
                    extra.subtype === 'scroll' ||
                    Boolean(extra.isConsumableTrait) ||
                    Boolean(extra.isSnare)
                  ? 4
                  : 1
            : undefined;
          return {
            ...row,
            remaster: Boolean(row.remaster),
            legacy: Boolean(row.legacy),
            ...(spellSlot ? { spellSlot } : {}),
            ...(maxBatchSize !== undefined ? { maxBatchSize } : {}),
          };
        }),
      ],
    };
  }

  afflictions(filter?: { text?: string; kind?: AfflictionKind | 'all'; limit?: number }): AfflictionCatalogEntry[] {
    if (!this.db) return [];
    return queryAfflictions(this.db, { query: filter?.text, kind: filter?.kind, limit: filter?.limit });
  }

  /** Подписи, по которым окно расшифровывает вставки в текстах: виды проверок, типы урона, формы областей, признаки. */
  labels(): LibraryLabels {
    return inlineLabels(this.strings, this.glossary, this.traits.keys());
  }

  /** Что можно выбрать в фильтрах раздела и сколько записей за каждым вариантом. */
  facets(tabId: string): LibraryFacets {
    const cached = this.facetCache.get(tabId);
    if (cached) return cached;
    const empty: LibraryFacets = { total: 0, levelMin: null, levelMax: null, rarities: [], categories: [], traits: [], traditions: [], sources: [] };
    const tab = LIBRARY_TABS.find((item) => item.id === tabId);
    if (!this.db || !tab) return empty;

    const marks = tab.kinds.map(() => '?').join(', ');
    const all = <T>(sql: string): T[] => this.db!.prepare(sql).all(...tab.kinds) as unknown as T[];
    const range = all<{ total: number; lo: number | null; hi: number | null }>(
      `SELECT count(*) AS total, min(level) AS lo, max(level) AS hi FROM documents WHERE kind IN (${marks})`,
    )[0]!;
    const counted = (sql: string, label: (value: string) => string): FacetOption[] =>
      all<{ value: string | null; count: number }>(sql)
        .filter((row) => row.value !== null)
        .map((row) => ({ value: row.value!, label: label(row.value!), count: row.count }));
    const tagged = (tag: string, label: (value: string) => string): FacetOption[] =>
      counted(
        `SELECT t.value, count(*) AS count FROM document_tags t JOIN documents d ON d.id = t.doc_id
         WHERE t.tag = '${tag}' AND d.kind IN (${marks}) GROUP BY t.value`,
        label,
      ).sort((a, b) => a.label.localeCompare(b.label, 'ru'));

    const customCount = tabId === 'equipment' ? (this.customTreasures?.list().length ?? 0) : 0;
    const rarities = counted(`SELECT rarity AS value, count(*) AS count FROM documents WHERE kind IN (${marks}) GROUP BY rarity`, (value) => this.glossary.rarity(value)).sort(
      (a, b) => RARITY_ORDER.indexOf(a.value) - RARITY_ORDER.indexOf(b.value),
    );
    const categories =
      tab.kinds.length === 1
        ? counted(`SELECT category AS value, count(*) AS count FROM documents WHERE kind IN (${marks}) GROUP BY category ORDER BY count DESC`, (value) =>
            this.glossary.category(tab.kinds[0]!, value),
          )
        : [];
    if (customCount > 0) {
      const commonOpt = rarities.find((r) => r.value === 'common');
      if (commonOpt) commonOpt.count += customCount;
      else rarities.unshift({ value: 'common', label: this.glossary.rarity('common'), count: customCount });
      const treasureOpt = categories.find((c) => c.value === 'treasure');
      if (treasureOpt) treasureOpt.count += customCount;
      else categories.push({ value: 'treasure', label: this.glossary.category('equipment', 'treasure'), count: customCount });
    }

    const WEAPON_SUBTYPE_ORDER = ['simple', 'martial', 'advanced', 'unarmed'];
    const WEAPON_SUBTYPE_FALLBACK: Record<string, string> = {
      simple: 'Простое',
      martial: 'Воинское',
      advanced: 'Продвинутое',
      unarmed: 'Безоружное',
    };
    const weaponCategories =
      tab.id === 'equipment'
        ? counted(
            `SELECT e.subtype AS value, count(*) AS count FROM equipment_index e JOIN documents d ON d.id = e.doc_id
             WHERE d.kind IN (${marks}) AND e.item_type = 'weapon' AND e.subtype IN ('simple', 'martial', 'advanced', 'unarmed')
             GROUP BY e.subtype`,
            (value) => {
              const label = this.glossary.weaponCategory(value);
              return !label || label.toLowerCase() === value.toLowerCase() ? (WEAPON_SUBTYPE_FALLBACK[value] ?? label) : label;
            },
          ).sort((a, b) => WEAPON_SUBTYPE_ORDER.indexOf(a.value) - WEAPON_SUBTYPE_ORDER.indexOf(b.value))
        : [];

    const facets: LibraryFacets = {
      total: range.total + customCount,
      levelMin: customCount > 0 && (range.lo === null || 0 < range.lo) ? 0 : range.lo,
      levelMax: customCount > 0 && (range.hi === null || 0 > range.hi) ? 0 : range.hi,
      rarities,
      // У раздела из нескольких видов записей категории разнородные — фильтр по ним не показываем.
      categories,
      weaponCategories,
      traits: tagged('trait', (slug) => this.glossary.trait(slug).label),
      traditions: tab.id === 'spell' ? tagged('tradition', (slug) => this.glossary.tradition(slug)) : [],
      // Размер существ уже есть в «Виде» (у существ вид записи — это размер), отдельный фильтр не нужен.
      sizes: [],
      sources: all<{ id: number; title: string; remaster: number; count: number }>(
        `SELECT s.id, s.title, s.remaster, count(*) AS count FROM documents d JOIN sources s ON s.id = d.source_id
         WHERE d.kind IN (${marks}) GROUP BY s.id ORDER BY s.title`,
      ).map((row) => ({ ...row, remaster: Boolean(row.remaster) })),
    };
    this.facetCache.set(tabId, facets);
    return facets;
  }

  /** Карточка записи и то, куда ведут ссылки из её текста. rank — сразу усилить заклинание до этого ранга. */
  card(reference: string, rank: number | null = null): CardResult | null {
    const customId = parseCustomTreasureId(reference);
    if (customId && this.customTreasures) {
      const record = this.customTreasures.get(customId);
      if (record) return this.cardForItem(toPf2eItem(record), customTreasureUuid(record.id));
    }
    if (!this.db) return null;
    const target = this.resolve(reference);
    if (!target) return null;
    const row = this.prepare(
      `SELECT d.uuid, d.kind, d.type, d.name_en AS nameEn, d.level, d.rarity, d.category, d.img, d.remaster, d.translated, d.data, d.ru, s.title AS source
       FROM documents d LEFT JOIN sources s ON s.id = d.source_id WHERE d.uuid = ?`,
    ).get(target.uuid) as
      | { uuid: string; kind: string; type: string; nameEn: string; level: number | null; rarity: string | null; category: string | null; img: string | null; remaster: number; translated: number; data: string; ru: string | null; source: string | null }
      | undefined;
    if (!row) return null;

    const original = JSON.parse(row.data) as Json;
    const localized = this.expandLocalize(applyPatch(original, row.ru ? JSON.parse(row.ru) : null)) as Json;
    if (row.kind === 'journal') this.addBacklinks(localized);
    const heightened = row.kind === 'spell' && rank && rank > 0 ? spellHeightenMeta(localized, rank) : null;
    const card = buildCard({ ...row, remaster: Boolean(row.remaster), heightened }, localized, this.glossary);

    const links: Record<string, LinkTarget | null> = {};
    for (const text of cardTexts(card)) {
      if (!text.includes('@')) continue;
      // Ссылками становятся не только @UUID, но и @Condition и @Embed — поэтому разбираем так же, как экран.
      for (const token of tokenizeInline(text)) {
        if (token.type === 'link' && !(token.uuid in links)) links[token.uuid] = this.resolve(token.uuid);
      }
    }
    return { card, links, page: target.page };
  }

  /** Находит запись по ссылке из текста: по идентификатору или по английскому названию. */
  resolve(reference: string): LinkTarget | null {
    const customId = parseCustomTreasureId(reference);
    if (customId && this.customTreasures) {
      const record = this.customTreasures.get(customId);
      if (record) return { uuid: customTreasureUuid(record.id), name: record.name, kind: 'equipment', page: null };
    }
    if (!this.db) return null;
    const parsed = parseUuid(reference);
    if (!parsed) return null;
    const byId = this.prepare('SELECT uuid, name, kind FROM documents WHERE pack = ? AND doc_id = ?');
    const byName = this.prepare('SELECT uuid, name, kind FROM documents WHERE pack = ? AND name_en = ?');
    const row = (byId.get(parsed.pack, parsed.key) ?? byName.get(parsed.pack, parsed.key)) as { uuid: string; name: string; kind: string } | undefined;
    if (!row) return null;
    if (!parsed.page) return { ...row, page: null };
    // Ссылка на страницу журнала: подписью служит название страницы.
    const page = this.journalPages(row.uuid).find((item) => item.id === parsed.page || item.nameEn === parsed.page);
    return { uuid: row.uuid, kind: row.kind, name: page?.name ?? row.name, page: page?.name ?? null };
  }

  private readonly journals = new Map<string, { id: string; name: string; nameEn: string }[]>();

  private journalPages(uuid: string): { id: string; name: string; nameEn: string }[] {
    let pages = this.journals.get(uuid);
    if (!pages) {
      const row = this.prepare('SELECT data, ru FROM documents WHERE uuid = ?').get(uuid) as { data: string; ru: string | null } | undefined;
      const original = row ? (JSON.parse(row.data) as { pages?: { _id: string; name: string }[] }) : {};
      const localized = row?.ru ? applyPatch(original, JSON.parse(row.ru)) : original;
      pages = (original.pages ?? []).map((page, index) => ({ id: page._id, nameEn: page.name, name: localized.pages?.[index]?.name ?? page.name }));
      this.journals.set(uuid, pages);
    }
    return pages;
  }

  /** Страница журнала → карточки, которые на неё ссылаются как на своё описание (класс, родословная). */
  private backlinks: Map<string, { uuid: string; kind: string; name: string }[]> | null = null;

  /**
   * В начало страницы журнала ставит ссылку на карточку того, что страница описывает:
   * со страницы «Алхимик» журнала «Классы» можно сразу перейти к карточке класса.
   */
  private addBacklinks(journal: Json): void {
    if (!this.backlinks) {
      this.backlinks = new Map();
      const rows = this.db!.prepare("SELECT uuid, kind, name, data FROM documents WHERE kind IN ('class', 'ancestry') AND data LIKE '%JournalEntryPage.%'").all() as {
        uuid: string;
        kind: string;
        name: string;
        data: string;
      }[];
      for (const row of rows) {
        // Берём только ссылки на страницу целиком: ссылка с «#раздел» ведёт на кусок чужой страницы.
        for (const match of row.data.matchAll(/JournalEntryPage\.([A-Za-z0-9]{16})\]/g)) {
          const list = this.backlinks.get(match[1]!) ?? [];
          if (!list.some((item) => item.uuid === row.uuid)) list.push({ uuid: row.uuid, kind: row.kind, name: row.name });
          this.backlinks.set(match[1]!, list);
        }
      }
    }
    const pages = Array.isArray(journal['pages']) ? (journal['pages'] as Json[]) : [];
    for (const page of pages) {
      const targets = this.backlinks.get(String(page['_id'] ?? ''));
      const text = page['text'] as Json | undefined;
      if (!targets?.length || !text || typeof text['content'] !== 'string') continue;
      const links = targets.map((item) => `@UUID[${item.uuid}]{${item.kind === 'class' ? 'Карточка класса' : 'Карточка родословной'}: ${item.name}}`);
      text['content'] = `<p>${links.join(' · ')}</p>${text['content']}`;
    }
  }

  /** Вставки @Localize[КЛЮЧ] заменяет текстом из слов интерфейса. */
  expandText(text: string): string {
    return this.expandLocalize(text) as string;
  }

  private expandLocalize(value: unknown): unknown {
    if (typeof value === 'string') {
      return value.includes('@Localize[') ? value.replace(/@Localize\[([^\]]+)\]/g, (_, key: string) => this.glossary.t(key.trim())) : value;
    }
    if (Array.isArray(value)) return value.map((item) => this.expandLocalize(item));
    if (typeof value === 'object' && value !== null) {
      const result: Json = {};
      for (const [key, item] of Object.entries(value)) result[key] = this.expandLocalize(item);
      return result;
    }
    return value;
  }

  private prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db!.prepare(sql);
      // Текстов запросов немного (они отличаются набором фильтров), но на всякий случай не копим без меры.
      if (this.statements.size > 200) this.statements.clear();
      this.statements.set(sql, statement);
    }
    return statement;
  }
}

const RARITY_ORDER = ['common', 'uncommon', 'rare', 'unique'];

/**
 * Файл иконки, шрифта или картинки кампании по набору («pf2e», «campaign») и пути внутри него.
 * Наружу из папки набора выйти нельзя. Этим же пользуется сервер для телефонов.
 */
export function assetFile(set: string, path: string): string | null {
  const root = assetRoots()[set];
  if (!root) return null;
  try {
    const file = resolve(root, '.' + decodeURIComponent(path.startsWith('/') ? path : `/${path}`));
    return file.startsWith(root + sep) && existsSync(file) ? file : null;
  } catch {
    return null;
  }
}

/**
 * Отдаёт окну файлы иконок и шрифтов по адресу lodge-asset://<набор>/<путь>.
 * Наружу из папки набора выйти нельзя.
 */
export async function serveAsset(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const root = assetRoots()[url.hostname];
    if (!root) return new Response(null, { status: 404 });
    const file = resolve(root, '.' + decodeURIComponent(url.pathname));
    if (!file.startsWith(root + sep) || !existsSync(file)) return new Response(null, { status: 404 });
    const response = await net.fetch(pathToFileURL(file).toString());
    // Шрифты браузер берёт с чужого адреса только с явным разрешением.
    const headers = new Headers(response.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Cache-Control', url.hostname === 'campaign' ? 'no-cache' : 'max-age=86400');
    return new Response(response.body, { status: response.status, headers });
  } catch {
    return new Response(null, { status: 404 });
  }
}
