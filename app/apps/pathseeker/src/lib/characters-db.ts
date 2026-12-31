import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite';
import { CharacterStore, type CharacterDb } from './characters';
import { isNative } from './device';
import { log } from './diagnostics';

/**
 * База своих персонажей на телефоне: файл charactersSQLite.db рядом с базой правил, но отдельно от неё.
 * Обновление базы правил (распаковка из приложения, скачивание с ноутбука) этот файл не трогает:
 * модуль SQLite заменяет только файлы с теми же именами, что вшиты в приложение.
 *
 * В браузере при разработке модуля SQLite нет — там персонажи лежат в IndexedDB за тем же интерфейсом.
 */
const DB_NAME = 'characters';

class PhoneDb implements CharacterDb {
  private opening: Promise<SQLiteDBConnection> | null = null;

  private open(): Promise<SQLiteDBConnection> {
    return (this.opening ??= (async () => {
      const sqlite = new SQLiteConnection(CapacitorSQLite);
      if ((await sqlite.isConnection(DB_NAME, false)).result) await sqlite.closeConnection(DB_NAME, false);
      const db = await sqlite.createConnection(DB_NAME, false, 'no-encryption', 1, false);
      await db.open();
      return db;
    })().catch((error: unknown) => {
      this.opening = null;
      log.add('error', `База персонажей не открылась: ${(error as Error).message}`);
      throw error;
    }));
  }

  async run(sql: string, params: (string | number | null)[] = []): Promise<void> {
    const db = await this.open();
    // Каждая команда — своя операция базы: дошла до диска целиком или не дошла вовсе.
    await db.run(sql, params, true);
  }

  async query<T>(sql: string, params: (string | number | null)[] = []): Promise<T[]> {
    const db = await this.open();
    return ((await db.query(sql, params)).values ?? []) as T[];
  }
}

/** Запасное хранилище для браузера при разработке: понимает ровно те команды, что шлёт CharacterStore. */
class BrowserDb implements CharacterDb {
  private opening: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    return (this.opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('pathseeker-characters', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('characters', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB недоступна'));
    }));
  }

  private async store<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const request = action(db.transaction('characters', mode).objectStore('characters'));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('Запись не удалась'));
    });
  }

  async run(sql: string, params: (string | number | null)[] = []): Promise<void> {
    if (sql.startsWith('INSERT INTO characters')) {
      const [id, name, level, summary, img, origin, created_at, updated_at, bytes, data] = params;
      const old = await this.store<Record<string, unknown> | undefined>('readonly', (store) => store.get(String(id)));
      await this.store('readwrite', (store) => store.put({ id, name, level, summary, img, origin, created_at: old?.['created_at'] ?? created_at, updated_at, bytes, data }));
    } else if (sql.startsWith('DELETE FROM characters')) {
      await this.store('readwrite', (store) => store.delete(String(params[0])));
    }
    // Создание таблиц и служебные записи в IndexedDB не нужны.
  }

  async query<T>(sql: string, params: (string | number | null)[] = []): Promise<T[]> {
    const all = await this.store<Record<string, unknown>[]>('readonly', (store) => store.getAll());
    if (sql.includes('count(*)')) return [{ count: all.length, bytes: all.reduce((sum, row) => sum + Number(row['bytes'] ?? 0), 0) }] as T[];
    if (sql.includes('WHERE id = ?')) return all.filter((row) => row['id'] === params[0]) as T[];
    return all.sort((a, b) => Number(b['updated_at']) - Number(a['updated_at'])) as T[];
  }
}

/** Свои персонажи игрока. */
export const characters = new CharacterStore(isNative ? new PhoneDb() : new BrowserDb());
