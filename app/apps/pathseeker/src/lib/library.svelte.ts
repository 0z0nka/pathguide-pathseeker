import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import { applyPatch, BUILTIN_AFFLICTIONS, buildCard, cardTexts, detectSpellContainer, Glossary, parseUuid, spellHeightenMeta, tokenizeInline, type AfflictionCatalogEntry, type AfflictionKind, type CardView, type ParsedAffliction, type SpellContainerSpec, type TraitInfo } from '@lodge/data';
import type { LibraryVersion, PhoneCard, PhoneLinkTarget } from '@lodge/sync';
import { isNative } from './device';
import { log } from './diagnostics';
import { closeRulesDb, openRulesDb, rulesDbAvailable } from './rules-db';

/** Имя базы для модуля SQLite: файл называется librarySQLite.db. */
const DB_NAME = 'library';

type LibraryState = 'none' | 'preparing' | 'ready' | 'updating' | 'error';

/**
 * Данные правил на телефоне. База вшита в приложение: при первом запуске она распаковывается,
 * и Путеискатель работает без ноутбука. Если на ноутбуке данные новее, Ложа сообщает об этом
 * при подключении, и телефон скачивает обновлённую базу у неё.
 *
 * По ней открываются карточки по ссылкам без связи и работает конструктор персонажей.
 */
class PhoneLibrary {
  state = $state<LibraryState>('none');
  version = $state<LibraryVersion | null>(null);
  documents = $state(0);
  error = $state('');
  note = $state('');

  private sqlite: SQLiteConnection | null = null;
  private db: SQLiteDBConnection | null = null;
  private glossary: Glossary | null = null;
  private preparing: Promise<void> | null = null;

  /** Готовит базу при запуске: распаковывает из приложения, если её нет или она старее вшитой. */
  ensure(): Promise<void> {
    return (this.preparing ??= this.prepare().finally(() => (this.preparing = null)));
  }

  private async prepare(): Promise<void> {
    if (!isNative) return;
    this.sqlite ??= new SQLiteConnection(CapacitorSQLite);
    try {
      const bundled = await fetch('./assets/databases/library-version.json')
        .then((response) => (response.ok ? (response.json() as Promise<LibraryVersion>) : null))
        .catch(() => null);
      // Файл базы есть, но не читается (приложение закрыли, пока она распаковывалась): берём вшитую заново.
      const current = await this.open().catch((error: Error) => {
        log.add('warn', `Данные правил не читаются (${error.message}) — распаковываю заново`);
        return null;
      });
      // Старее вшитой — или тех же данных, но прежнего устройства (в базе нет нового, например equipment_summary).
      const older = (have: LibraryVersion): boolean => have.builtAt < bundled!.builtAt || (have.builtAt === bundled!.builtAt && (have.format ?? 1) < (bundled!.format ?? 1));
      if (bundled?.builtAt && (!current || older(current))) {
        this.state = 'preparing';
        this.note = 'Распаковываю данные правил — это один раз после установки…';
        const started = performance.now();
        await this.close();
        await this.sqlite.copyFromAssets(true);
        const copied = await this.open();
        log.add('info', `Данные правил распакованы за ${Math.round(performance.now() - started)} мс: ${copied?.builtAt ?? '?'}`);
      }
      this.state = this.db ? 'ready' : 'error';
      if (!this.db) this.error = 'Данных правил нет в приложении';
      this.note = '';
    } catch (error) {
      this.state = 'error';
      this.error = (error as Error).message;
      log.add('error', `Данные правил: ${this.error}`);
    }
  }

  /** Открывает базу и читает её версию; null — базы нет. */
  private async open(): Promise<LibraryVersion | null> {
    if (!this.sqlite) return null;
    if (!(await this.sqlite.isDatabase(DB_NAME)).result) return null;
    if ((await this.sqlite.isConnection(DB_NAME, true)).result) await this.sqlite.closeConnection(DB_NAME, true);
    const db = await this.sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, true);
    await db.open();
    const rows = (await db.query('SELECT key, value FROM meta')).values as { key: string; value: string }[] | undefined;
    const meta = new Map((rows ?? []).map((row) => [row.key, row.value]));
    this.db = db;
    this.glossary = null;
    this.version = { builtAt: meta.get('built_at') ?? '', pf2e: meta.get('pf2e_version') ?? '', translation: meta.get('translation_version') ?? '', format: Number(meta.get('player_format') ?? 1) };
    this.documents = Number(meta.get('documents') ?? 0);
    return this.version;
  }

  private async close(): Promise<void> {
    if (!this.sqlite) return;
    // Файл базы сейчас заменят: движок правил тоже отпускает своё соединение и откроет базу заново сам.
    closeRulesDb();
    try {
      if ((await this.sqlite.isConnection(DB_NAME, true)).result) await this.sqlite.closeConnection(DB_NAME, true);
    } catch {
      // уже закрыта
    }
    this.db = null;
  }

  /** На ноутбуке данные новее: скачать их у Ложи. */
  async update(url: string, version: LibraryVersion, bytes: number): Promise<void> {
    if (!isNative || !this.sqlite || this.state === 'updating') return;
    // Дожидаемся первичной распаковки, чтобы не открыть два соединения с одной и той же базой.
    if (this.preparing) await this.preparing;
    if (
      this.version &&
      this.version.builtAt >= version.builtAt &&
      (this.version.builtAt > version.builtAt || (this.version.format ?? 1) >= (version.format ?? 1))
    ) {
      return;
    }
    this.state = 'updating';
    this.note = `Скачиваю новые данные правил с ноутбука (${Math.round(bytes / 1e6)} МБ)…`;
    log.add('info', `Обновление данных правил: ${this.version?.builtAt ?? 'нет'} → ${version.builtAt}`);
    const started = performance.now();
    try {
      await this.close();
      await this.sqlite.getFromHTTPRequest(url, true);
      const opened = await this.open();
      this.state = 'ready';
      this.note = '';
      log.add('info', `Данные правил обновлены за ${Math.round((performance.now() - started) / 1000)} с: ${opened?.builtAt ?? '?'}`);
    } catch (error) {
      this.error = `Обновление не скачалось: ${(error as Error).message}`;
      log.add('error', this.error);
      // Старая база осталась — открываем её снова.
      await this.open().catch(() => null);
      this.state = this.db ? 'ready' : 'error';
      this.note = '';
    }
  }

  // --- Карточки без связи ---

  private async rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    if (!this.db) return [];
    return ((await this.db.query(sql, values)).values ?? []) as T[];
  }

  private async words(): Promise<Glossary> {
    if (this.glossary) return this.glossary;
    const strings = new Map((await this.rows<{ key: string; en: string; ru: string | null }>('SELECT key, en, ru FROM strings')).map((row) => [row.key, row.ru ?? row.en]));
    const traits = new Map((await this.rows<TraitInfo>('SELECT slug, label, description FROM traits')).map((row) => [row.slug, row]));
    this.glossary = new Glossary({ string: (key) => strings.get(key), trait: (slug) => traits.get(slug) });
    return this.glossary;
  }

  async resolve(reference: string): Promise<PhoneLinkTarget | null> {
    const parsed = parseUuid(reference);
    if (!parsed || !this.db) return null;
    const [row] = await this.rows<{ uuid: string; name: string; kind: string }>(
      'SELECT uuid, name, kind FROM documents WHERE pack = ? AND (doc_id = ? OR name_en = ?) LIMIT 1',
      [parsed.pack, parsed.key, parsed.key],
    );
    return row ? { ...row, page: null } : null;
  }

  /** Карточка записи правил по ссылке — когда ноутбук недоступен; rank — сразу усилить заклинание. */
  async card(reference: string, rank: number | null = null): Promise<PhoneCard | null> {
    if (this.state !== 'ready') return null;
    try {
      const target = await this.resolve(reference);
      if (!target) return null;
      const [row] = await this.rows<{ uuid: string; kind: string; type: string; nameEn: string; level: number | null; rarity: string | null; category: string | null; img: string | null; remaster: number; translated: number; data: string; ru: string | null; source: string | null }>(
        `SELECT d.uuid, d.kind, d.type, d.name_en AS nameEn, d.level, d.rarity, d.category, d.img, d.remaster, d.translated, d.data, d.ru, s.title AS source
         FROM documents d LEFT JOIN sources s ON s.id = d.source_id WHERE d.uuid = ?`,
        [target.uuid],
      );
      if (!row) return null;
      const glossary = await this.words();
      const localized = applyPatch(JSON.parse(row.data) as Record<string, unknown>, row.ru ? (JSON.parse(row.ru) as unknown) : null);
      const heightened = row.kind === 'spell' && rank && rank > 0 ? spellHeightenMeta(localized as Record<string, unknown>, rank) : null;
      const card = buildCard({ ...row, remaster: Boolean(row.remaster), heightened }, localized, glossary);
      const links: Record<string, PhoneLinkTarget | null> = {};
      for (const text of cardTexts(card)) {
        if (!text.includes('@')) continue;
        for (const token of tokenizeInline(text)) if (token.type === 'link' && !(token.uuid in links)) links[token.uuid] = await this.resolve(token.uuid);
      }
      return { card, links, page: null };
    } catch (error) {
      log.add('warn', `Карточка без связи не собралась: ${(error as Error).message}`);
      return null;
    }
  }

  /** Карточка по slug (в первую очередь состояния) — запасной путь, если у элемента не было uuid. */
  async cardBySlug(slug: string): Promise<PhoneCard | null> {
    if (this.state !== 'ready' || !slug) return null;
    try {
      const [row] = await this.rows<{ uuid: string }>(
        `SELECT uuid FROM documents WHERE slug = ? ORDER BY CASE WHEN kind = 'condition' THEN 0 ELSE 1 END, id LIMIT 1`,
        [slug],
      );
      return row ? this.card(row.uuid) : null;
    } catch {
      return null;
    }
  }

  async afflictions(text = '', kind: AfflictionKind | 'all' = 'all', limit = 100): Promise<AfflictionCatalogEntry[]> {
    const clean = text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    if (this.state === 'ready' && this.db) {
      try {
        const where: string[] = [];
        const params: unknown[] = [];
        if (kind !== 'all') {
          where.push('kind = ?');
          params.push(kind);
        }
        if (clean) {
          const like = `%${clean}%`;
          where.push('(sort_name LIKE ? OR lower(name_en) LIKE ? OR lower(coalesce(source_name, \'\')) LIKE ?)');
          params.push(like, like, like);
        }
        const sql = `SELECT id, uuid, kind, name, name_en AS nameEn, level, dc, save, virulent, source_name AS sourceName, data FROM afflictions${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY sort_name, level LIMIT ?`;
        const rows = await this.rows<{
          id: string;
          uuid: string | null;
          kind: AfflictionKind;
          name: string;
          nameEn: string;
          level: number | null;
          dc: number;
          save: string;
          virulent: number;
          sourceName: string | null;
          data: string;
        }>(sql, [...params, limit]);
        return rows.map((row) => ({
          id: row.id,
          uuid: row.uuid,
          kind: row.kind,
          name: row.name,
          nameEn: row.nameEn,
          level: row.level,
          dc: row.dc,
          save: (row.save as AfflictionCatalogEntry['save']) || 'fortitude',
          virulent: Boolean(row.virulent),
          sourceName: row.sourceName,
          affliction: JSON.parse(row.data) as ParsedAffliction,
        }));
      } catch {
        // Если таблица afflictions ещё не собрана, используем встроенный справочник.
      }
    }
    return BUILTIN_AFFLICTIONS.filter((e) => {
      if (kind !== 'all' && e.kind !== kind) return false;
      if (!clean) return true;
      const hay = `${e.name.toLocaleLowerCase('ru').replaceAll('ё', 'е')} ${e.nameEn.toLowerCase()} ${(e.sourceName ?? '').toLocaleLowerCase('ru').replaceAll('ё', 'е')}`;
      return hay.includes(clean);
    }).slice(0, limit);
  }

  private async querySql<T>(sql: string, params: (string | number)[] = []): Promise<T[]> {
    if (this.state === 'ready' && this.db) {
      return this.rows<T>(sql, params);
    }
    if (!isNative && rulesDbAvailable()) {
      try {
        const db = openRulesDb();
        return db.prepare(sql).all(...params) as T[];
      } catch {
        return [];
      }
    }
    return [];
  }

  /** Поиск снаряжения (для формул ремесла, изготовления и дневных гаджетов). */
  async searchEquipment(
    text = '',
    opts: { trait?: string; maxLevel?: number; forCraftWithoutFormula?: boolean; limit?: number } = {},
  ): Promise<
    {
      uuid: string;
      name: string;
      level: number;
      type: string;
      img: string | null;
      maxBatchSize: number;
      spellSlot: SpellContainerSpec | null;
    }[]
  > {
    const clean = text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    const limit = Math.max(1, Math.min(80, Math.trunc(Number(opts.limit ?? 40) || 40)));
    const where: string[] = [`d.kind = 'equipment'`];
    const params: (string | number)[] = [];
    if (opts.forCraftWithoutFormula) {
      where.push(`d.rarity = 'common'`, `d.type != 'kit'`);
    }
    if (opts.trait) {
      where.push(`EXISTS (SELECT 1 FROM document_tags dt WHERE dt.doc_id = d.id AND dt.tag = 'trait' AND dt.value = ?)`);
      params.push(opts.trait);
    }
    if (typeof opts.maxLevel === 'number' && Number.isFinite(opts.maxLevel)) {
      where.push(`COALESCE(d.level, 0) <= ?`);
      params.push(Math.trunc(opts.maxLevel));
    }
    if (clean) {
      const like = `%${clean}%`;
      where.push(`(d.sort_name LIKE ? OR lower(d.name_en) LIKE ?)`);
      params.push(like, like);
    }
    const sql = `SELECT d.uuid, d.name, COALESCE(d.level, 0) AS level, d.type, d.img,
                        d.slug, COALESCE(e.subtype, '') AS subtype,
                        (json_extract(d.data, '$.system.spell') IS NOT NULL) AS hasSpell,
                        CAST(COALESCE(json_extract(d.data, '$.system.price.per'), 1) AS INTEGER) AS pricePer,
                        EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'wand') AS isWand,
                        EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'consumable') AS isConsumableTrait,
                        EXISTS (SELECT 1 FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait' AND t.value = 'snare') AS isSnare
                 FROM documents d
                 LEFT JOIN equipment_index e ON e.doc_id = d.id
                 WHERE ${where.join(' AND ')}
                 ORDER BY d.level, d.sort_name LIMIT ?`;
    const raw = await this.querySql<{
      uuid: string;
      name: string;
      level: number;
      type: string;
      img: string | null;
      slug: string;
      subtype: string;
      hasSpell: number;
      pricePer: number;
      isWand: number;
      isConsumableTrait: number;
      isSnare: number;
    }>(sql, [...params, limit]);
    return raw.map((r) => {
      const spellSlot = detectSpellContainer({
        slug: r.slug,
        type: r.type,
        subtype: r.subtype,
        level: r.level,
        hasSpell: Boolean(r.hasSpell),
      });
      const per = Math.max(1, Number(r.pricePer) || 1);
      const maxBatchSize =
        r.subtype === 'wand' || Boolean(r.isWand)
          ? 1
          : per > 1
            ? per
            : r.type === 'consumable' ||
                r.type === 'ammo' ||
                r.subtype === 'ammo' ||
                r.subtype === 'scroll' ||
                Boolean(r.isConsumableTrait) ||
                Boolean(r.isSnare)
              ? 4
              : 1;
      return {
        uuid: r.uuid,
        name: r.name,
        level: r.level,
        type: r.type,
        img: r.img,
        maxBatchSize,
        spellSlot,
      };
    });
  }

  /** Поиск заклинаний для встраивания в свиток, палочку или колоду чар при ремесле. */
  async searchSpells(
    text = '',
    opts: { cantripOnly?: boolean; maxRank?: number; preferTraditions?: string[]; limit?: number } = {},
  ): Promise<{ uuid: string; name: string; nameEn: string; level: number; img: string | null }[]> {
    const clean = text.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
    const limit = Math.max(1, Math.min(80, Math.trunc(Number(opts.limit ?? 50) || 50)));
    const where: string[] = [`d.kind = 'spell'`];
    const params: (string | number)[] = [];
    if (opts.cantripOnly) {
      where.push(`d.category = 'cantrip'`);
    } else {
      where.push(`d.category = 'spell'`);
      if (typeof opts.maxRank === 'number' && Number.isFinite(opts.maxRank)) {
        where.push(`COALESCE(d.level, 1) <= ?`);
        params.push(Math.max(1, Math.trunc(opts.maxRank)));
      }
    }
    if (clean) {
      const like = `%${clean}%`;
      where.push(`(d.sort_name LIKE ? OR lower(d.name_en) LIKE ?)`);
      params.push(like, like);
    }
    const trads = (opts.preferTraditions ?? []).filter((t) => typeof t === 'string' && t.length > 0);
    const tradOrder = trads.length
      ? `EXISTS (SELECT 1 FROM document_tags t WHERE t.tag = 'tradition' AND t.doc_id = d.id AND t.value IN (${trads.map(() => '?').join(', ')})) DESC, `
      : '';
    const sql = `SELECT d.uuid, d.name, d.name_en AS nameEn, COALESCE(d.level, 0) AS level, d.img
                 FROM documents d
                 WHERE ${where.join(' AND ')}
                 ORDER BY ${tradOrder}COALESCE(d.level, 0), d.sort_name < 'а', d.sort_name
                 LIMIT ?`;
    return this.querySql(sql, [...params, ...trads, limit]);
  }
}

export const library = new PhoneLibrary();
