import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { CampaignInfo } from '../shared/types';

type Json = Record<string, unknown>;

/** Версия устройства файла кампании. Меняется вместе с таблицами; старые файлы при открытии дополняются. */
const CAMPAIGN_SCHEMA = 3;
/** Сколько последних событий журнала поднимать при открытии кампании. */
const EVENTS_LOADED = 400;
/** Сколько резервных копий хранить. */
const BACKUPS_KEPT = 20;
/** Как часто делать копию, пока кампания открыта и меняется. */
const BACKUP_EVERY_MS = 15 * 60 * 1000;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;

-- Персонажи, существа, ловушки кампании. В data — актёр целиком вместе с предметами, в виде системы PF2e.
CREATE TABLE IF NOT EXISTS actors (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  name       TEXT NOT NULL,
  sort       INTEGER NOT NULL DEFAULT 0,
  data       TEXT NOT NULL,
  version    INTEGER NOT NULL DEFAULT 1,   -- растёт при каждом сохранении: по нему телефон поймёт, что пропустил
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Встречи (бои): в data — встреча целиком вместе с участниками, в виде системы PF2e .
CREATE TABLE IF NOT EXISTS encounters (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Карты : в data — сцена целиком вместе с жетонами, стенами и шаблонами, в виде системы PF2e.
CREATE TABLE IF NOT EXISTS scenes (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  data       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Журнал событий: бросок, урон, изменение листа, ход. В data — запись для показа, в undo — как её отменить.
CREATE TABLE IF NOT EXISTS events (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  at       INTEGER NOT NULL,
  kind     TEXT NOT NULL,
  actor_id TEXT,
  title    TEXT NOT NULL,
  data     TEXT NOT NULL,
  undo     TEXT,
  undone   INTEGER NOT NULL DEFAULT 0
);
`;

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

/** Имя папки кампании: латиницей, без пробелов . Русское название хранится внутри файла. */
export function folderName(title: string): string {
  const latin = title
    .toLowerCase()
    .split('')
    .map((char) => TRANSLIT[char] ?? char)
    .join('')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);
  return latin || 'kampaniya';
}

function stamp(date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

/**
 * Кампании Ведущего. Каждая — своя папка с файлом campaign.db и резервными копиями рядом.
 * Изменения пишутся в файл сразу, отдельной кнопки «Сохранить» нет.
 */
export class CampaignStore {
  private readonly root: string;
  private db: DatabaseSync | null = null;
  private current: { id: string; dir: string } | null = null;
  private dirty = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sqlite: typeof import('node:sqlite') | null = null;

  constructor(root: string) {
    this.root = root;
  }

  get rootDir(): string {
    return this.root;
  }

  get openId(): string | null {
    return this.current?.id ?? null;
  }

  private async module(): Promise<typeof import('node:sqlite')> {
    return (this.sqlite ??= await import('node:sqlite'));
  }

  private file(id: string): string {
    return join(this.root, id, 'campaign.db');
  }

  /** Все кампании в папке, новые по времени изменения — первыми. */
  async list(): Promise<CampaignInfo[]> {
    if (!existsSync(this.root)) return [];
    const sqlite = await this.module();
    const result: CampaignInfo[] = [];
    for (const entry of readdirSync(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith('_')) continue;
      const file = this.file(entry.name);
      if (!existsSync(file)) continue;
      try {
        if (this.current?.id === entry.name && this.db) {
          result.push(this.info(entry.name, this.db));
          continue;
        }
        const db = new sqlite.DatabaseSync(file, { readOnly: true });
        try {
          result.push(this.info(entry.name, db));
        } finally {
          db.close();
        }
      } catch (error) {
        result.push({ id: entry.name, name: entry.name, actors: 0, updatedAt: statSync(file).mtimeMs, createdAt: 0, error: `Файл кампании не читается: ${(error as Error).message}` });
      }
    }
    return result.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  private info(id: string, db: DatabaseSync): CampaignInfo {
    const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
    const actors = (db.prepare('SELECT count(*) AS total FROM actors').get() as { total: number }).total;
    return { id, name: meta.get('name') ?? id, actors, updatedAt: Number(meta.get('updated_at') ?? 0), createdAt: Number(meta.get('created_at') ?? 0), error: null };
  }

  /** Создаёт кампанию и возвращает её идентификатор (имя папки). */
  async create(title: string): Promise<string> {
    const name = title.trim().slice(0, 80);
    if (!name) throw new Error('У кампании должно быть название');
    const sqlite = await this.module();
    mkdirSync(this.root, { recursive: true });
    const base = folderName(name);
    let id = base;
    for (let counter = 2; existsSync(join(this.root, id)); counter++) id = `${base}_${counter}`;
    const dir = join(this.root, id);
    mkdirSync(join(dir, 'backups'), { recursive: true });
    mkdirSync(join(dir, 'assets'), { recursive: true });
    const db = new sqlite.DatabaseSync(join(dir, 'campaign.db'));
    try {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec(SCHEMA_SQL);
      const insert = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)');
      const now = String(Date.now());
      insert.run('schema_version', String(CAMPAIGN_SCHEMA));
      insert.run('name', name);
      insert.run('created_at', now);
      insert.run('updated_at', now);
      insert.run('settings', '{}');
    } finally {
      db.close();
    }
    return id;
  }

  /** Открывает кампанию: перед этим делает резервную копию файла. */
  async open(id: string): Promise<{ info: CampaignInfo; actors: Json[]; encounters: Json[]; scenes: Json[]; activeScene: string | null; worldTime: number; settings: Json }> {
    if (!/^[a-z0-9_]+$/.test(id)) throw new Error('Неверное имя кампании');
    const file = this.file(id);
    if (!existsSync(file)) throw new Error('Файл кампании не найден');
    this.close();
    const sqlite = await this.module();
    const dir = join(this.root, id);
    this.backup(dir, 'open');
    const db = new sqlite.DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
    db.exec(SCHEMA_SQL);
    this.db = db;
    this.current = { id, dir };
    this.dirty = false;
    this.timer = setInterval(() => {
      if (this.dirty && this.current) {
        this.checkpoint();
        this.backup(this.current.dir, 'auto');
        this.dirty = false;
      }
    }, BACKUP_EVERY_MS);
    const actors = (db.prepare('SELECT data FROM actors ORDER BY sort, name').all() as { data: string }[]).map((row) => JSON.parse(row.data) as Json);
    const encounters = (db.prepare('SELECT data FROM encounters').all() as { data: string }[]).map((row) => JSON.parse(row.data) as Json);
    const scenes = (db.prepare('SELECT data FROM scenes').all() as { data: string }[]).map((row) => JSON.parse(row.data) as Json);
    const activeScene = (db.prepare("SELECT value FROM meta WHERE key = 'active_scene'").get() as { value: string } | undefined)?.value || null;
    const worldTime = Number((db.prepare("SELECT value FROM meta WHERE key = 'world_time'").get() as { value: string } | undefined)?.value ?? 0) || 0;
    db.prepare("INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(CAMPAIGN_SCHEMA));
    writeFileSync(join(this.root, 'last.json'), JSON.stringify({ id }));
    return { info: this.info(id, db), actors, encounters, scenes, activeScene, worldTime, settings: this.settings() };
  }

  /** Кампания, открытая в прошлый раз (если её папка на месте). */
  lastOpened(): string | null {
    try {
      const { id } = JSON.parse(readFileSync(join(this.root, 'last.json'), 'utf8')) as { id?: string };
      return typeof id === 'string' && existsSync(this.file(id)) ? id : null;
    } catch {
      return null;
    }
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.db && this.current) {
      this.checkpoint();
      this.db.close();
      if (this.dirty) this.backup(this.current.dir, 'close');
    }
    this.db = null;
    this.current = null;
    this.dirty = false;
  }

  /** Папка картинок открытой кампании. */
  assetsDir(): string | null {
    return this.current ? join(this.current.dir, 'assets') : null;
  }

  /**
   * Удаляет кампанию из списка. Папка не стирается, а переезжает в «_udalennye» рядом :
   * передумал — её можно вернуть на место руками.
   */
  remove(id: string): string {
    if (!/^[a-z0-9_]+$/.test(id)) throw new Error('Неверное имя кампании');
    const dir = join(this.root, id);
    if (!existsSync(this.file(id))) throw new Error('Файл кампании не найден');
    if (this.current?.id === id) this.close();
    const bin = join(this.root, '_udalennye');
    mkdirSync(bin, { recursive: true });
    const target = join(bin, `${id}_${stamp()}`);
    renameSync(dir, target);
    return target;
  }

  currentInfo(): CampaignInfo | null {
    return this.db && this.current ? this.info(this.current.id, this.db) : null;
  }

  settings(): Json {
    if (!this.db) return {};
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'settings'").get() as { value: string } | undefined;
    try {
      return row ? (JSON.parse(row.value) as Json) : {};
    } catch {
      return {};
    }
  }

  setSetting(key: string, value: unknown): void {
    if (!this.db) throw new Error('Кампания не открыта');
    const settings = { ...this.settings(), [key]: value };
    this.setMeta('settings', JSON.stringify(settings));
  }

  /** Добыча и торговцы кампании: одной записью. */
  stashes(): unknown[] {
    if (!this.db) return [];
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'stashes'").get() as { value: string } | undefined;
    try {
      const parsed = row ? (JSON.parse(row.value) as unknown) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveStashes(list: unknown[]): void {
    this.setMeta('stashes', JSON.stringify(list));
  }

  /** Сцены подсистем PF2e кампании (часть 10.6): одной записью в meta. */
  subsystems(): unknown[] {
    if (!this.db) return [];
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'subsystems'").get() as { value: string } | undefined;
    try {
      const parsed = row ? (JSON.parse(row.value) as unknown) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  saveSubsystems(list: unknown[]): void {
    this.setMeta('subsystems', JSON.stringify(list));
  }

  /** Настройки камеры карты текущей кампании (постоянные привязки героев, режим фона и др.). */
  cameraConfig(): Json {
    if (!this.db) return {};
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'camera_config'").get() as { value: string } | undefined;
    try {
      const parsed = row ? (JSON.parse(row.value) as unknown) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : {};
    } catch {
      return {};
    }
  }

  saveCameraConfig(config: Json): void {
    this.setMeta('camera_config', JSON.stringify(config));
  }

  rename(title: string): void {
    const name = title.trim().slice(0, 80);
    if (!name) throw new Error('У кампании должно быть название');
    this.setMeta('name', name);
  }

  private setMeta(key: string, value: string): void {
    if (!this.db) throw new Error('Кампания не открыта');
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
    this.touch();
  }

  private touch(): void {
    this.db?.prepare("INSERT INTO meta (key, value) VALUES ('updated_at', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(Date.now()));
    this.dirty = true;
  }

  /** Сохраняет актёра целиком. Вызывается после каждого изменения. */
  saveActor(source: Json): number {
    if (!this.db) throw new Error('Кампания не открыта');
    const id = String(source['_id'] ?? '');
    if (!id) throw new Error('У актёра нет идентификатора');
    this.db
      .prepare(
        `INSERT INTO actors (id, type, name, sort, data, version, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT(id) DO UPDATE SET type = excluded.type, name = excluded.name, sort = excluded.sort, data = excluded.data,
           version = actors.version + 1, updated_at = excluded.updated_at`,
      )
      .run(id, String(source['type'] ?? ''), String(source['name'] ?? ''), Number(source['sort'] ?? 0) || 0, JSON.stringify(source), Date.now());
    this.touch();
    return (this.db.prepare('SELECT version FROM actors WHERE id = ?').get(id) as { version: number }).version;
  }

  deleteActor(id: string): void {
    if (!this.db) return;
    this.db.prepare('DELETE FROM actors WHERE id = ?').run(id);
    this.touch();
  }

  /** Сохраняет встречу целиком. */
  saveEncounter(source: Json): void {
    if (!this.db) throw new Error('Кампания не открыта');
    const id = String(source['_id'] ?? '');
    if (!id) throw new Error('У встречи нет идентификатора');
    this.db
      .prepare('INSERT INTO encounters (id, name, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, data = excluded.data, updated_at = excluded.updated_at')
      .run(id, String(source['name'] ?? ''), JSON.stringify(source), Date.now());
    this.touch();
  }

  deleteEncounter(id: string): void {
    if (!this.db) return;
    this.db.prepare('DELETE FROM encounters WHERE id = ?').run(id);
    this.touch();
  }

  /** Сохраняет карту целиком: с жетонами, стенами и шаблонами. */
  saveScene(source: Json): void {
    if (!this.db) throw new Error('Кампания не открыта');
    const id = String(source['_id'] ?? '');
    if (!id) throw new Error('У карты нет идентификатора');
    this.db
      .prepare('INSERT INTO scenes (id, name, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name, data = excluded.data, updated_at = excluded.updated_at')
      .run(id, String(source['name'] ?? ''), JSON.stringify(source), Date.now());
    this.touch();
  }

  deleteScene(id: string): void {
    if (!this.db) return;
    this.db.prepare('DELETE FROM scenes WHERE id = ?').run(id);
    this.touch();
  }

  /** Какая карта открыта: при следующем открытии кампании откроется она же. */
  saveActiveScene(id: string | null): void {
    if (!this.db) return;
    this.setMeta('active_scene', id ?? '');
  }

  /** Мировое время кампании (секунды): по нему истекают эффекты. */
  saveWorldTime(value: number): void {
    if (!this.db) return;
    this.setMeta('world_time', String(Math.max(0, Math.trunc(value))));
  }

  /** Добавляет событие в журнал; возвращает его номер. */
  addEvent(event: { at: number; kind: string; actorId: string | null; title: string; data: unknown; undo: unknown }): number {
    if (!this.db) throw new Error('Кампания не открыта');
    const result = this.db
      .prepare('INSERT INTO events (at, kind, actor_id, title, data, undo, undone) VALUES (?, ?, ?, ?, ?, ?, 0)')
      .run(event.at, event.kind, event.actorId, event.title, JSON.stringify(event.data), event.undo ? JSON.stringify(event.undo) : null);
    this.touch();
    return Number(result.lastInsertRowid);
  }

  updateEvent(id: number, data: unknown, undone: boolean): void {
    if (!this.db) return;
    this.db.prepare('UPDATE events SET data = ?, undone = ? WHERE id = ?').run(JSON.stringify(data), undone ? 1 : 0, id);
    this.touch();
  }

  updateEventUndo(id: number, undo: unknown): void {
    if (!this.db) return;
    this.db.prepare('UPDATE events SET undo = ? WHERE id = ?').run(undo ? JSON.stringify(undo) : null, id);
    this.touch();
  }

  /** Как отменить событие; null — отменять нечего. */
  eventUndo(id: number): unknown {
    if (!this.db) return null;
    const row = this.db.prepare('SELECT undo FROM events WHERE id = ?').get(id) as { undo: string | null } | undefined;
    return row?.undo ? (JSON.parse(row.undo) as unknown) : null;
  }

  /** Последние события журнала, старые — первыми. */
  events(limit = EVENTS_LOADED): { id: number; data: unknown; undone: boolean; undoable: boolean }[] {
    if (!this.db) return [];
    const rows = this.db.prepare('SELECT id, data, undone, undo IS NOT NULL AS undoable FROM events ORDER BY id DESC LIMIT ?').all(limit) as { id: number; data: string; undone: number; undoable: number }[];
    return rows.reverse().map((row) => ({ id: row.id, data: JSON.parse(row.data) as unknown, undone: row.undone === 1, undoable: row.undoable === 1 }));
  }

  maxEventId(): number {
    if (!this.db) return 0;
    const row = this.db.prepare('SELECT COALESCE(MAX(id), 0) AS maxId FROM events').get() as { maxId: number } | undefined;
    return Number(row?.maxId ?? 0) || 0;
  }

  lodgeJournalFloor(): number {
    if (!this.db) return 0;
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'lodge_journal_floor'").get() as { value: string } | undefined;
    return Number(row?.value ?? 0) || 0;
  }

  setLodgeJournalFloor(floor: number): void {
    this.setMeta('lodge_journal_floor', String(Math.max(0, Math.trunc(floor))));
  }

  playerJournalFloors(): Record<string, number> {
    if (!this.db) return {};
    const row = this.db.prepare("SELECT value FROM meta WHERE key = 'player_journal_floors'").get() as { value: string } | undefined;
    try {
      const parsed = row ? (JSON.parse(row.value) as unknown) : {};
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
    } catch {
      return {};
    }
  }

  setPlayerJournalFloor(actorId: string | null, floor: number): void {
    const current = this.playerJournalFloors();
    const key = actorId || '*';
    const next = { ...current, [key]: Math.max(0, Math.trunc(floor)) };
    this.setMeta('player_journal_floors', JSON.stringify(next));
  }

  /** Очищает журнал событий (отменить очищенное уже нельзя). */
  clearEvents(): void {
    if (!this.db) return;
    this.db.prepare('DELETE FROM events').run();
    this.touch();
  }

  /** Переносит записанное из журнала в основной файл: копия файла должна быть полной. */
  private checkpoint(): void {
    try {
      this.db?.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // База занята: копия возьмёт состояние на прошлую контрольную точку.
    }
  }

  private backup(dir: string, reason: string): void {
    try {
      const file = join(dir, 'campaign.db');
      if (!existsSync(file) || statSync(file).size === 0) return;
      const backups = join(dir, 'backups');
      mkdirSync(backups, { recursive: true });
      const existing = readdirSync(backups)
        .filter((name) => name.endsWith('.db'))
        .sort();
      // Копия при открытии не нужна, если файл не менялся с прошлой копии.
      const last = existing[existing.length - 1];
      if (reason === 'open' && last && statSync(join(backups, last)).mtimeMs >= statSync(file).mtimeMs) return;
      copyFileSync(file, join(backups, `campaign_${stamp()}.db`));
      for (const old of existing.slice(0, Math.max(0, existing.length + 1 - BACKUPS_KEPT))) rmSync(join(backups, old), { force: true });
    } catch (error) {
      console.error('Резервная копия кампании не сделана:', error);
    }
  }

  /** Список резервных копий открытой кампании, новые — первыми. */
  backups(): { file: string; at: number; sizeKb: number }[] {
    if (!this.current) return [];
    const dir = join(this.current.dir, 'backups');
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => name.endsWith('.db'))
      .map((name) => {
        const stats = statSync(join(dir, name));
        return { file: name, at: stats.mtimeMs, sizeKb: Math.round(stats.size / 1024) };
      })
      .sort((a, b) => b.at - a.at);
  }
}
