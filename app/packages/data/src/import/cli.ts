/**
 * Сборка базы библиотеки. Запуск из папки app:
 *   node packages/data/src/import/cli.ts
 * Результат: app/data/library.db и app/data/library-report.json.
 */
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildLibrary } from './build.ts';

const appDir = resolve(import.meta.dirname, '../../../..');
const dataDir = process.argv[2] ?? resolve(appDir, '../lodge-downloader/pf2e-data');
const outFile = join(appDir, 'data', 'library.db');

console.log(`Данные: ${dataDir}`);
console.log(`База:   ${outFile}`);

const report = buildLibrary({ dataDir, outFile, log: (line) => console.log('  ' + line) });
writeFileSync(join(appDir, 'data', 'library-report.json'), JSON.stringify(report, null, 2));

console.log('');
console.log(`Готово за ${report.seconds} с. Записей: ${report.documents}, файл ${report.fileSizeMb} МБ.`);
console.log(`PF2e ${report.pf2eVersion}, перевод ${report.translationVersion}.`);
for (const [kind, count] of Object.entries(report.byKind).sort((a, b) => b[1].total - a[1].total)) {
  const share = count.total ? Math.round((count.fullyTranslated / count.total) * 100) : 0;
  console.log(`  ${kind.padEnd(12)} ${String(count.total).padStart(6)}   переведено полностью ${String(count.fullyTranslated).padStart(6)} (${share}%)`);
}
console.log(`Признаков: ${report.traits.total}, из них на русском ${report.traits.translated}; без названия в словаре: ${report.traits.unresolved.length}`);
console.log(`Слов интерфейса: ${report.strings.total}, на русском ${report.strings.translated}`);
console.log(`Иконки: системы ${report.icons.system}, нет файла ${report.icons.systemMissing}, из самого Foundry ${report.icons.foundryCore}, без иконки ${report.icons.none}`);
console.log(`Ссылки по названию переведены в идентификаторы в ${report.links.converted} записях; без пары: ${report.links.unresolved.length}. Переадресаций: ${report.uuidRedirects}`);
for (const line of report.links.unresolved.slice(0, 12)) console.log(`    нет пары: ${line}`);
