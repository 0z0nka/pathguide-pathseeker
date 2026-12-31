import type { SqlReader } from '@lodge/data';
import { isNative } from './device';

/**
 * База правил для движка правил на телефоне: чтение «сразу», без ожидания.
 *
 * Движку нужен ответ базы немедленно (см. LibraryBridge.java), а модуль SQLite, которым открываются
 * карточки, отвечает только асинхронно. Поэтому у движка свой путь к тому же файлу базы:
 *  - на телефоне — прямой мост встроенного браузера window.LodgeLibrary;
 *  - в браузере при разработке — запрос к серверу разработки (vite.config.ts), он читает ту же базу с диска.
 */

interface Bridge {
  query(sql: string, params: string): string;
  close(): void;
}

interface Answer {
  columns?: string[];
  rows?: unknown[][];
  error?: string;
}

const bridge = (): Bridge | null => (window as unknown as { LodgeLibrary?: Bridge }).LodgeLibrary ?? null;

/** Есть ли у движка доступ к базе правил в этой среде. */
export function rulesDbAvailable(): boolean {
  return isNative ? bridge() !== null : import.meta.env.DEV;
}

function ask(sql: string, params: (string | number)[]): Answer {
  const native = bridge();
  if (native) return JSON.parse(native.query(sql, JSON.stringify(params))) as Answer;
  if (!import.meta.env.DEV) return { error: 'Прямого доступа к базе правил в этой среде нет' };
  const request = new XMLHttpRequest();
  request.open('POST', '/__rules-db', false);
  request.setRequestHeader('Content-Type', 'application/json');
  request.send(JSON.stringify({ sql, params }));
  if (request.status !== 200) return { error: `Сервер разработки не отдал базу правил (${request.status})` };
  return JSON.parse(request.responseText) as Answer;
}

function rows(sql: string, params: (string | number)[]): Record<string, unknown>[] {
  const answer = ask(sql, params);
  if (answer.error) throw new Error(`База правил: ${answer.error}`);
  const columns = answer.columns ?? [];
  return (answer.rows ?? []).map((row) => {
    const record: Record<string, unknown> = {};
    for (let index = 0; index < columns.length; index++) record[columns[index]!] = row[index] ?? null;
    return record;
  });
}

/** Открывает базу правил для движка. Сама база открывается при первом запросе. */
export function openRulesDb(): SqlReader {
  return {
    prepare: (sql) => ({
      all: (...params) => rows(sql, params),
      get: (...params) => rows(sql, params)[0],
    }),
  };
}

/** Кто ещё держит прочитанное из базы и должен забыть его при замене файла (словарь карточек). */
const forgetters = new Set<() => void>();

export function onRulesDbReplaced(forget: () => void): void {
  forgetters.add(forget);
}

/** Закрывает прямое соединение: перед заменой файла базы (распаковка из приложения, обновление с ноутбука). */
export function closeRulesDb(): void {
  for (const forget of forgetters) forget();
  try {
    bridge()?.close();
  } catch {
    // соединения и не было
  }
}
