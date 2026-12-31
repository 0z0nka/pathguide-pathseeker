import { existsSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { app } from 'electron';
import type { LibraryVersion, ServerMessage } from '@lodge/sync';

/** База правил для телефонов: в собранной программе — в ресурсах; из проекта — рядом с библиотекой Ложи. */
const phoneLibraryFile = (): string =>
  app.isPackaged === true ? join(process.resourcesPath, 'data', 'pathseeker-library.db') : resolve(app.getAppPath(), '../../data/pathseeker-library.db');

/**
 * Данные правил для Путеискателя : они вшиты в приложение, а если на ноутбуке новее —
 * телефон скачивает их у Ложи при подключении.
 */
export class PhoneLibrary {
  private version: LibraryVersion | null = null;
  private checkedAt = 0;
  private bytes = 0;

  /** Версия базы для телефонов; null — она не собрана. Файл перечитывается не чаще раза в минуту. */
  current(): { file: string; version: LibraryVersion; bytes: number } | null {
    const file = phoneLibraryFile();
    if (Date.now() - this.checkedAt > 60_000) {
      this.checkedAt = Date.now();
      this.version = null;
      if (existsSync(file)) {
        try {
          // node:sqlite подключается здесь, а не наверху: файл нужен только при подключении телефона.
          const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
          const db = new DatabaseSync(file, { readOnly: true });
          const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
          db.close();
          this.version = { builtAt: meta.get('built_at') ?? '', pf2e: meta.get('pf2e_version') ?? '', translation: meta.get('translation_version') ?? '' };
          this.bytes = statSync(file).size;
        } catch {
          this.version = null;
        }
      }
    }
    return this.version ? { file, version: this.version, bytes: this.bytes } : null;
  }

  /** Сообщение «есть данные новее» для телефона с такой версией; null — обновлять нечего. */
  updateFor(phone: LibraryVersion | null): Extract<ServerMessage, { t: 'library-update' }> | null {
    const current = this.current();
    if (!current || !current.version.builtAt) return null;
    // Телефон без сведений о данных (браузер при разработке) обновлять не нужно: у него нет базы.
    if (!phone || typeof phone.builtAt !== 'string') return null;
    if (phone.builtAt >= current.version.builtAt) return null;
    return { t: 'library-update', version: current.version, path: '/library/librarySQLite.db', bytes: current.bytes };
  }
}
