/**
 * База правил для Путеискателя: из библиотеки Ложи берутся только
 * компендиумы, нужные игроку (packs.player = 1), — без бестиариев и приключений. Устройство базы то же,
 * поэтому на телефоне работают те же запросы и карточки. Полнотекстовый поиск пересобирается заново:
 * в библиотеке он хранится без самих текстов.
 *
 * Версия базы — время сборки библиотеки (meta.built_at): по нему телефон понимает, что на ноутбуке данные новее.
 */
import { existsSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { applyPatch } from '../patch.ts';
import { SCHEMA_SQL } from '../schema.ts';
import { bodyText } from './extract.ts';

export interface PlayerDbReport {
  documents: number;
  packs: number;
  fileSizeMb: number;
  seconds: number;
  builtAt: string;
}

type Json = Record<string, unknown>;

/**
 * Устройство базы телефона. Растёт, когда в базу телефона добавляется что-то новое при тех же данных правил
 * (2 — таблица equipment_summary). Телефон с базой старого устройства распаковывает вшитую заново.
 */
export const PLAYER_DB_FORMAT = 3;

export function buildPlayerLibrary(sourceFile: string, targetFile: string): PlayerDbReport {
  const started = performance.now();
  if (!existsSync(sourceFile)) throw new Error(`Нет базы библиотеки: ${sourceFile}`);
  for (const suffix of ['', '-journal', '-wal', '-shm']) if (existsSync(targetFile + suffix)) rmSync(targetFile + suffix);

  const db = new DatabaseSync(targetFile);
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA page_size = 4096;');
    db.exec(SCHEMA_SQL);
    db.prepare('ATTACH DATABASE ? AS src').run(sourceFile);
    db.exec('BEGIN');
    db.exec(`
      INSERT INTO meta SELECT * FROM src.meta;
      INSERT INTO packs SELECT * FROM src.packs WHERE player = 1;
      INSERT INTO sources SELECT * FROM src.sources;
      INSERT INTO documents SELECT * FROM src.documents WHERE pack IN (SELECT id FROM packs);
      INSERT INTO document_tags SELECT * FROM src.document_tags WHERE doc_id IN (SELECT id FROM documents);
      INSERT INTO spell_index SELECT * FROM src.spell_index WHERE doc_id IN (SELECT id FROM documents);
      INSERT INTO equipment_index SELECT * FROM src.equipment_index WHERE doc_id IN (SELECT id FROM documents);
      INSERT INTO feat_index SELECT * FROM src.feat_index WHERE doc_id IN (SELECT id FROM documents);
      INSERT INTO traits SELECT * FROM src.traits;
      INSERT INTO strings SELECT * FROM src.strings;
      INSERT INTO term_overrides SELECT * FROM src.term_overrides;
      INSERT INTO afflictions SELECT * FROM src.afflictions;
    `);
    // Встроенная SQLite Android (мост движка на телефоне) не знает функций JSON: то, что окну покупки нужно
    // из записи снаряжения, раскладывается здесь заранее (builder-catalog.ts, equipmentRows).
    db.exec(`
      CREATE TABLE equipment_summary (doc_id INTEGER PRIMARY KEY, price TEXT, quantity REAL, damage TEXT, range REAL, has_spell INTEGER NOT NULL);
      INSERT INTO equipment_summary
        SELECT d.id, json_extract(d.data, '$.system.price'), json_extract(d.data, '$.system.quantity'),
               CASE WHEN d.type = 'weapon' THEN json_extract(d.data, '$.system.damage') END,
               CASE WHEN d.type = 'weapon' THEN json_extract(d.data, '$.system.range') END,
               json_extract(d.data, '$.system.spell') IS NOT NULL
        FROM documents d WHERE d.kind = 'equipment';
    `);
    db.prepare(`INSERT INTO meta (key, value) VALUES ('player_format', '${PLAYER_DB_FORMAT}') ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run();
    const count = (db.prepare('SELECT count(*) AS n FROM documents').get() as { n: number }).n;
    const packs = (db.prepare('SELECT count(*) AS n FROM packs').get() as { n: number }).n;
    db.prepare("INSERT INTO meta (key, value) VALUES ('player', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    db.prepare("INSERT INTO meta (key, value) VALUES ('documents', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(count));

    // Поиск: те же поля, что у библиотеки (build.ts), — название и текст на двух языках.
    const insert = db.prepare('INSERT INTO search (rowid, name, name_en, body, body_en) VALUES (?, ?, ?, ?, ?)');
    const rows = db.prepare('SELECT id, doc_type, name, name_en, data, ru FROM documents').iterate() as Iterable<{ id: number; doc_type: string; name: string; name_en: string; data: string; ru: string | null }>;
    for (const row of rows) {
      const doc = JSON.parse(row.data) as Json;
      const patch = row.ru ? (JSON.parse(row.ru) as unknown) : null;
      const bodyEn = bodyText(doc, row.doc_type);
      const body = patch ? bodyText(applyPatch(doc, patch), row.doc_type) : '';
      insert.run(row.id, row.name, row.name !== row.name_en ? row.name_en : '', body, bodyEn);
    }
    db.exec("INSERT INTO search (search) VALUES ('optimize')");
    db.exec('COMMIT');
    db.exec('DETACH DATABASE src');
    db.exec('VACUUM');
    const builtAt = (db.prepare("SELECT value FROM meta WHERE key = 'built_at'").get() as { value: string } | undefined)?.value ?? '';
    db.close();
    return { documents: count, packs, fileSizeMb: Math.round(statSync(targetFile).size / 1e5) / 10, seconds: Math.round((performance.now() - started) / 100) / 10, builtAt };
  } catch (error) {
    try {
      db.close();
    } catch {
      // уже закрыта
    }
    throw error;
  }
}
