/**
 * Собирает код системы PF2e (открытые исходники, Apache 2.0) в один файл vendor/pf2e.mjs.
 *
 * Код берётся как есть, без правок: всё, что ему нужно от программы Foundry, во время работы даёт наша
 * прослойка (packages/core/src/foundry). Окна, стили и шаблоны Foundry в сборку не идут — вместо них пустышки.
 * При выходе новой версии PF2e достаточно скачать исходники и запустить этот скрипт заново.
 *
 * Запуск из папки app:  node packages/core/scripts/build-pf2e.mjs
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '../../..');
const sourceDir = resolve(appDir, '../lodge-downloader/pf2e-data/pf2e-source');
const outDir = resolve(here, '../vendor');

if (!existsSync(join(sourceDir, 'src/pf2e.ts'))) {
  console.error(`Нет исходников PF2e: ${sourceDir}`);
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

const started = Date.now();

// Вход сборки — сама система плюс несколько её внутренних таблиц, которых нет в CONFIG: руны, материалы,
// опознание. Код системы не меняется; таблицы просто становятся видны прослойке (globalThis.__PF2E_EXTRA__).
const entryFile = join(outDir, 'lodge-entry.ts');
const src = (path) => JSON.stringify(join(sourceDir, 'src', path).replaceAll('\\', '/'));
writeFileSync(
  entryFile,
  [
    `import ${src('pf2e.ts')};`,
    `import { RUNE_DATA, getPropertyRuneSlots, getRuneValuationData, prunePropertyRunes } from ${src('module/item/physical/runes.ts')};`,
    `import { MATERIAL_DATA, getMaterialValuationData } from ${src('module/item/physical/materials.ts')};`,
    `import { getIdentificationData } from ${src('module/item/identification.ts')};`,
    'globalThis.__PF2E_EXTRA__ = { RUNE_DATA, getPropertyRuneSlots, getRuneValuationData, prunePropertyRunes, MATERIAL_DATA, getMaterialValuationData, getIdentificationData };',
    '',
  ].join('\n'),
);
const systemJson = JSON.parse(readFileSync(join(sourceDir, 'system.pf2e.json'), 'utf8'));

// --- Разбор формул урона: грамматика превращается в код так же, как в сборке самой системы -------------
const Peggy = require('peggy');
const grammar = readFileSync(join(sourceDir, 'roll-grammar.peggy'), 'utf8');
const ROLL_PARSER = Peggy.generate(grammar, { output: 'source' }).replace(
  'return {\n    StartRules: ["Expression"],\n    SyntaxError: peg$SyntaxError,\n    parse: peg$parse,\n  };',
  'AbstractDamageRoll.parser = { StartRules: ["Expression"], SyntaxError: peg$SyntaxError, parse: peg$parse };',
);
if (!ROLL_PARSER.includes('AbstractDamageRoll.parser')) throw new Error('Не удалось подготовить разбор формул урона: изменился вывод peggy');

// --- Пустышки вместо того, что нужно только окнам Foundry ------------------------------------------
/** Пакеты для окон: редактор, списки с перетаскиванием, поиск по компендиуму и т. п. */
const STUB_PACKAGES = /^(svelte|svelecte|sortablejs|minisearch|nouislider|codemirror|showdown|@codemirror\/.*|@yaireo\/tagify|prosemirror-.*)(\/.*)?$/;
const STUB_FILES = /\.(scss|css|hbs|svelte|webp|png|jpg|svg)(\?.*)?$/;
const STUB_PREFIX = '\0lodge-stub:';

function stubPlugin() {
  return {
    name: 'lodge-stub',
    enforce: 'pre',
    resolveId(source) {
      // Имя не должно кончаться на .scss или .css: иначе сборщик попытается обработать пустышку как стили.
      if (STUB_FILES.test(source) || STUB_PACKAGES.test(source)) return STUB_PREFIX + source.replace(/[^a-zA-Z0-9@/_-]/g, '_') + '.js';
      return null;
    },
    load(id) {
      if (!id.startsWith(STUB_PREFIX)) return null;
      // Формат CommonJS: из такого модуля можно импортировать любое имя, не перечисляя их заранее.
      return `module.exports = globalThis.__LODGE_STUB__(${JSON.stringify(id.slice(STUB_PREFIX.length, -3))});`;
    },
  };
}

await build({
  configFile: false,
  root: sourceDir,
  logLevel: 'warn',
  publicDir: false,
  define: {
    SYSTEM_ID: JSON.stringify('pf2e'),
    SYSTEM_NAME: JSON.stringify('PF2e'),
    BUILD_MODE: JSON.stringify('production'),
    // Большие таблицы прослойка даёт во время работы: условия и слова интерфейса лежат в базе библиотеки.
    CONDITION_SOURCES: 'globalThis.__PF2E_ENV__.CONDITION_SOURCES',
    EN_JSON: 'globalThis.__PF2E_ENV__.EN_JSON',
    UUID_REDIRECTS: 'globalThis.__PF2E_ENV__.UUID_REDIRECTS',
    ROLL_PARSER: JSON.stringify(ROLL_PARSER),
    fa: 'foundry.applications',
    fav1: 'foundry.appv1',
    fc: 'foundry.canvas',
    fd: 'foundry.documents',
    fh: 'foundry.helpers',
    fu: 'foundry.utils',
  },
  resolve: {
    tsconfigPaths: true,
    alias: [
      // Версии для браузера: сборка не должна зависеть от Node.js — её же возьмёт телефон.
      { find: /^remeda$/, replacement: join(appDir, 'node_modules/remeda/dist/index.js') },
      { find: /^luxon$/, replacement: join(appDir, 'node_modules/luxon/build/es6/luxon.mjs') },
      { find: /^uuid$/, replacement: join(appDir, 'node_modules/uuid/dist/index.js') },
    ],
  },
  plugins: [stubPlugin()],
  build: {
    outDir,
    emptyOutDir: false,
    minify: false,
    sourcemap: true,
    target: 'es2024',
    lib: { entry: entryFile, formats: ['es'], fileName: 'pf2e' },
    rolldownOptions: {
      external: /(?:\.\.\/icons\/[a-z]+\/[-a-z/]+\.webp|ui\/parchment\.jpg)$/,
      output: { entryFileNames: 'pf2e.mjs', codeSplitting: false },
    },
  },
});

// --- Мелкие данные, которые прослойке нужны до запуска кода системы ---------------------------------
const template = JSON.parse(readFileSync(join(sourceDir, 'static/template.json'), 'utf8'));
const env = {
  system: {
    id: 'pf2e',
    title: systemJson.title,
    version: systemJson.version,
    documentTypes: systemJson.documentTypes ?? {},
    grid: systemJson.grid ?? {},
    flags: systemJson.flags ?? {},
  },
  template,
};
writeFileSync(join(outDir, 'pf2e-env.json'), JSON.stringify(env));
writeFileSync(
  join(outDir, 'NOTICE.txt'),
  [
    'pf2e.mjs собран из исходников игровой системы «Pathfinder Second Edition» для Foundry VTT,',
    `версия ${systemJson.version}: https://github.com/foundryvtt/pf2e`,
    'Код распространяется по лицензии Apache License 2.0, авторы — The PF2e System Developers.',
    'Изменений в коде нет; окна, стили и шаблоны Foundry в сборку не включены.',
    '',
  ].join('\n'),
);

const size = statSync(join(outDir, 'pf2e.mjs')).size;
console.log(`Готово: vendor/pf2e.mjs, ${(size / 1024 / 1024).toFixed(1)} МБ, PF2e ${systemJson.version}, ${((Date.now() - started) / 1000).toFixed(1)} с`);
