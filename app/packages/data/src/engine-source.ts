/**
 * Библиотека как источник данных для движка правил: компендиумы, слова интерфейса, состояния.
 * Движку записи отдаются уже с наложенным русским переводом — так же, как их видит код PF2e
 * в русской Foundry с модулем перевода: названия русские, служебные имена (slug) и правила — прежние.
 */
import { applyPatch } from './patch.ts';
import { fixDocument } from './spell-fixes.ts';

type Json = Record<string, unknown>;

/** То немногое, что нужно от открытой базы: и node:sqlite, и база на телефоне под это подходят. */
export interface SqlReader {
  prepare(sql: string): { all(...params: (string | number)[]): unknown[]; get(...params: (string | number)[]): unknown };
}

export interface EnginePack {
  id: string;
  name: string;
  label: string;
  type: string;
  packageName: string;
}

export interface EngineIndexEntry {
  _id: string;
  name: string;
  originalName: string;
  type: string;
  img: string | null;
  [key: string]: unknown;
}

export interface CompendiumFilter {
  /** Вид предмета: feat, action, deity, heritage… */
  type: string;
  pack?: string | null;
  trait?: string | null;
  /** Служебная метка (traits.otherTags): «cleric-doctrine». */
  tag?: string | null;
  category?: string | null;
  level?: number | null;
}

export interface EngineSource {
  versions: { pf2e: string; core: string; translation: string };
  strings(): [key: string, en: string, ru: string | null][];
  conditions(): Json[];
  uuidRedirects(): Record<string, string>;
  compendium: {
    packs(): EnginePack[];
    index(pack: string): EngineIndexEntry[];
    document(pack: string, id: string): Json | null;
    documents(pack: string): Json[];
    /**
     * Записи одного вида, отобранные базой: по признаку, служебной метке, категории, уровню. Так правилу
     * «выбери учение жреца» не нужно поднимать все семь тысяч черт — на телефоне это секунды и сотни мегабайт.
     */
    find(filter: CompendiumFilter): { pack: string; source: Json }[];
  };
  /** Запись по ссылке «Compendium.…» в том же виде, что и document(). */
  byUuid(uuid: string): Json | null;
}

export function createEngineSource(db: SqlReader, options: { language: 'ru' | 'en' }): EngineSource {
  const translate = options.language === 'ru';
  const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
  const byId = db.prepare('SELECT data, ru FROM documents WHERE pack = ? AND doc_id = ?');
  const byName = db.prepare('SELECT data, ru FROM documents WHERE pack = ? AND name_en = ?');
  const byUuid = db.prepare('SELECT data, ru FROM documents WHERE uuid = ?');
  const allOfPack = db.prepare('SELECT data, ru FROM documents WHERE pack = ?');
  const indexOfPack = db.prepare('SELECT doc_id, name, name_en, type, img, level, slug FROM documents WHERE pack = ?');

  const read = (row: unknown): Json | null => {
    if (!row) return null;
    const { data, ru } = row as { data: string; ru: string | null };
    const doc = JSON.parse(data) as Json;
    // Исправления усиления заклинаний по тексту книги.
    return fixDocument(translate && ru ? applyPatch(doc, JSON.parse(ru)) : doc);
  };

  return {
    versions: { pf2e: meta.get('pf2e_version') ?? '', core: meta.get('core_version') ?? '', translation: meta.get('translation_version') ?? '' },

    strings() {
      return (db.prepare('SELECT key, en, ru FROM strings').all() as { key: string; en: string; ru: string | null }[]).map((row) => [row.key, row.en, row.ru]);
    },

    // Состояния движок переводит сам по словам интерфейса, поэтому здесь они без перевода.
    conditions() {
      const rows = db.prepare("SELECT data FROM documents WHERE type = 'condition' AND pack IN ('pf2e.conditionitems', 'pf2e.campaign-effects')").all() as { data: string }[];
      return rows.map((row) => JSON.parse(row.data) as Json);
    },

    uuidRedirects() {
      return JSON.parse(meta.get('uuid_redirects') ?? '{}') as Record<string, string>;
    },

    compendium: {
      packs() {
        const rows = db.prepare('SELECT id, name, label, doc_type, origin FROM packs').all() as { id: string; name: string; label: string; doc_type: string; origin: string }[];
        return rows.map((row) => ({ id: row.id, name: row.name, label: row.label, type: row.doc_type, packageName: row.origin }));
      },
      index(pack) {
        const rows = indexOfPack.all(pack) as { doc_id: string; name: string; name_en: string; type: string; img: string | null; level: number | null; slug: string | null }[];
        return rows.map((row) => ({ _id: row.doc_id, name: translate ? row.name : row.name_en, originalName: row.name_en, type: row.type, img: row.img, level: row.level, slug: row.slug }));
      },
      document(pack, id) {
        // Запасной путь — по английскому названию: так записаны немногие ссылки, которые загрузчик не смог перевести в идентификаторы.
        return read(byId.get(pack, id) ?? byName.get(pack, id));
      },
      documents(pack) {
        return (allOfPack.all(pack) as unknown[]).map((row) => read(row)!).filter(Boolean);
      },
      find(filter) {
        const where = ["d.doc_type = 'Item'", 'd.type = ?'];
        const params: (string | number)[] = [filter.type];
        if (filter.pack) {
          where.push('d.pack = ?');
          params.push(filter.pack);
        }
        if (filter.trait) {
          where.push("d.id IN (SELECT doc_id FROM document_tags WHERE tag = 'trait' AND value = ?)");
          params.push(filter.trait);
        }
        if (filter.tag) {
          where.push("d.id IN (SELECT doc_id FROM document_tags WHERE tag = 'other' AND value = ?)");
          params.push(filter.tag);
        }
        if (filter.category) {
          where.push('d.category = ?');
          params.push(filter.category);
        }
        if (typeof filter.level === 'number') {
          where.push('d.level = ?');
          params.push(filter.level);
        }
        const rows = db.prepare(`SELECT d.pack, d.data, d.ru FROM documents d WHERE ${where.join(' AND ')}`).all(...params) as { pack: string; data: string; ru: string | null }[];
        return rows.map((row) => ({ pack: row.pack, source: read(row)! }));
      },
    },

    byUuid(uuid) {
      return read(byUuid.get(uuid));
    },
  };
}
