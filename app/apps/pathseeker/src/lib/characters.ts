/**
 * Свои персонажи игрока на телефоне .
 *
 * Лежат в отдельной базе SQLite — не в базе правил (её приложение заменяет целиком при обновлении)
 * и не в хранилище браузера (там всего 5–10 МБ на приложение, а запись доходит до диска с задержкой:
 * выбрал черту, смахнул приложение — выбор мог пропасть). Здесь каждая запись — отдельная операция базы:
 * либо записалась целиком, либо не записалась вовсе.
 *
 * Персонаж хранится в том виде, в каком его держит движок правил (как в Ложе и в файле), — одной строкой JSON.
 * Список персонажей читается без самих данных: только имя, уровень и подпись.
 */

type Json = Record<string, unknown>;

/** То немногое, что хранилищу нужно от базы: на телефоне — модуль SQLite, в тестах — node:sqlite. */
export interface CharacterDb {
  run(sql: string, params?: (string | number | null)[]): Promise<void>;
  query<T>(sql: string, params?: (string | number | null)[]): Promise<T[]>;
}

export interface CharacterBrief {
  id: string;
  name: string;
  level: number;
  /** Короткая подпись: «Жрец 5 · Дварф». */
  summary: string;
  img: string | null;
  /** own — собран или импортирован игроком; lodge — лист, выданный Ведущим и сохранённый себе . */
  origin: 'own' | 'lodge';
  createdAt: number;
  updatedAt: number;
  /** Размер данных, байт: видно в отчёте, если память телефона кончается. */
  bytes: number;
}

export const CHARACTERS_SCHEMA_VERSION = 1;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS store_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS characters (
     id         TEXT PRIMARY KEY,
     name       TEXT NOT NULL,
     level      INTEGER NOT NULL,
     summary    TEXT NOT NULL,
     img        TEXT,
     origin     TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL,
     bytes      INTEGER NOT NULL,
     data       TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS characters_updated ON characters(updated_at)`,
];

interface Row {
  id: string;
  name: string;
  level: number;
  summary: string;
  img: string | null;
  origin: string;
  created_at: number;
  updated_at: number;
  bytes: number;
}

const brief = (row: Row): CharacterBrief => ({ id: row.id, name: row.name, level: Number(row.level) || 1, summary: row.summary, img: row.img, origin: row.origin === 'lodge' ? 'lodge' : 'own', createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), bytes: Number(row.bytes) });

/** Идентификатор персонажа в виде Foundry: 16 букв и цифр. */
export function newCharacterId(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join('');
}

export class CharacterStore {
  private ready: Promise<void> | null = null;

  constructor(
    private readonly db: CharacterDb,
    private readonly now: () => number = Date.now,
  ) {}

  private prepare(): Promise<void> {
    return (this.ready ??= (async () => {
      for (const sql of SCHEMA) await this.db.run(sql);
      await this.db.run('INSERT OR IGNORE INTO store_meta (key, value) VALUES (?, ?)', ['schema', String(CHARACTERS_SCHEMA_VERSION)]);
    })().catch((error: unknown) => {
      this.ready = null;
      throw error;
    }));
  }

  /** Все персонажи, последние изменённые — сверху. */
  async list(): Promise<CharacterBrief[]> {
    await this.prepare();
    const rows = await this.db.query<Row>('SELECT id, name, level, summary, img, origin, created_at, updated_at, bytes FROM characters ORDER BY updated_at DESC, name');
    return rows.map(brief);
  }

  /** Данные персонажа для движка правил; null — такого нет. */
  async load(id: string): Promise<Json | null> {
    await this.prepare();
    const [row] = await this.db.query<{ data: string }>('SELECT data FROM characters WHERE id = ?', [id]);
    if (!row) return null;
    return JSON.parse(row.data) as Json;
  }

  /**
   * Сохраняет персонажа: нового или поверх прежнего с тем же идентификатором.
   * Подпись и уровень даёт вызывающий — их знает движок правил.
   */
  async save(character: { id: string; name: string; level: number; summary: string; img?: string | null; origin?: 'own' | 'lodge' }, data: Json): Promise<CharacterBrief> {
    await this.prepare();
    if (!/^[A-Za-z0-9]{16}$/.test(character.id)) throw new Error('У персонажа неверный идентификатор');
    const text = JSON.stringify(data);
    const stamp = this.now();
    const name = character.name.trim() || 'Без имени';
    // Одной командой: либо запись заменена целиком, либо осталась прежней. Дата создания при замене сохраняется.
    await this.db.run(
      `INSERT INTO characters (id, name, level, summary, img, origin, created_at, updated_at, bytes, data)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET name = excluded.name, level = excluded.level, summary = excluded.summary, img = excluded.img,
         origin = excluded.origin, updated_at = excluded.updated_at, bytes = excluded.bytes, data = excluded.data`,
      [character.id, name, Math.trunc(character.level) || 1, character.summary, character.img ?? null, character.origin ?? 'own', stamp, stamp, text.length, text],
    );
    const [row] = await this.db.query<Row>('SELECT id, name, level, summary, img, origin, created_at, updated_at, bytes FROM characters WHERE id = ?', [character.id]);
    if (!row) throw new Error('Персонаж не сохранился');
    return brief(row);
  }

  async remove(id: string): Promise<void> {
    await this.prepare();
    await this.db.run('DELETE FROM characters WHERE id = ?', [id]);
  }

  /** Копия персонажа под новым идентификатором: «Герой (копия)». */
  async duplicate(id: string, name?: string): Promise<CharacterBrief | null> {
    await this.prepare();
    const [row] = await this.db.query<Row & { data: string }>('SELECT * FROM characters WHERE id = ?', [id]);
    if (!row) return null;
    const copyId = newCharacterId();
    const data = JSON.parse(row.data) as Json;
    const copyName = name?.trim() || `${row.name} (копия)`;
    data['_id'] = copyId;
    data['name'] = copyName;
    return this.save({ id: copyId, name: copyName, level: row.level, summary: row.summary, img: row.img, origin: 'own' }, data);
  }

  /** Сколько персонажей и сколько они занимают, байт: для отчёта. */
  async usage(): Promise<{ count: number; bytes: number }> {
    await this.prepare();
    const [row] = await this.db.query<{ count: number; bytes: number | null }>('SELECT count(*) AS count, sum(bytes) AS bytes FROM characters');
    return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
  }
}
