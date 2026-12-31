/**
 * Сборка базы правил для Путеискателя из библиотеки Ложи. Запуск из папки app:
 *   node packages/data/src/import/player-cli.ts
 * Результат: app/data/pathseeker-library.db (его же Ложа раздаёт телефонам с более старыми данными)
 * и копия в приложение телефона: apps/pathseeker/public/assets/databases/librarySQLite.db.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { buildPlayerLibrary } from './player-db.ts';

const appDir = resolve(import.meta.dirname, '../../../..');
const source = join(appDir, 'data', 'library.db');
const target = join(appDir, 'data', 'pathseeker-library.db');

const report = buildPlayerLibrary(source, target);
console.log(`База для телефона: ${target}`);
console.log(`Записей ${report.documents}, компендиумов ${report.packs}, файл ${report.fileSizeMb} МБ, ${report.seconds} с.`);

if (process.argv.includes('--copy')) {
  const db = new DatabaseSync(target, { readOnly: true });
  const meta = new Map((db.prepare('SELECT key, value FROM meta').all() as { key: string; value: string }[]).map((row) => [row.key, row.value]));
  db.close();
  const dir = join(appDir, 'apps', 'pathseeker', 'public', 'assets', 'databases');
  mkdirSync(dir, { recursive: true });
  // Имя «…SQLite.db» требует модуль базы данных телефона, чтобы взять файл из приложения.
  copyFileSync(target, join(dir, 'librarySQLite.db'));
  writeFileSync(join(dir, 'library-version.json'), JSON.stringify({ builtAt: meta.get('built_at') ?? '', pf2e: meta.get('pf2e_version') ?? '', translation: meta.get('translation_version') ?? '', format: Number(meta.get('player_format') ?? 1) }));
  console.log(`Скопирована в приложение телефона: ${dir}`);
  // Шрифт значков действий (одно, два, три действия, реакция) — из встроенных ресурсов Ложи (с запасным путём).
  const fonts = join(appDir, 'apps', 'pathseeker', 'public', 'fonts');
  mkdirSync(fonts, { recursive: true });
  const lodgeActionFont = join(appDir, 'apps', 'lodge', 'src', 'renderer', 'public', 'fonts', 'pathfinder-2e-actions.woff2');
  const fallbackActionFont = resolve(appDir, '../lodge-downloader/pf2e-data/pf2e-source/static/fonts/pathfinder-2e-actions.woff2');
  copyFileSync(existsSync(lodgeActionFont) ? lodgeActionFont : fallbackActionFont, join(fonts, 'pathfinder-2e-actions.woff2'));
  // Шрифты для офлайн-экспорта листа персонажа в PDF.
  const pdfFontsSrc = join(appDir, 'packages', 'pdf', 'fonts');
  const pdfFontsDst = join(fonts, 'pdf');
  mkdirSync(pdfFontsDst, { recursive: true });
  cpSync(pdfFontsSrc, pdfFontsDst, { recursive: true });
  console.log(`Шрифты (значки + PDF): ${fonts}`);
  // Коммерческие иконки Foundry полностью исключаются из публикации — чистим старую папку, если осталась.
  const stalePf2e = join(appDir, 'apps', 'pathseeker', 'public', 'pf2e');
  rmSync(stalePf2e, { recursive: true, force: true });
  console.log('Иконки Foundry исключены (используются встроенные заглушки).');
}
