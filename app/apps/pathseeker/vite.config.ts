import { svelte } from '@sveltejs/vite-plugin-svelte';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { legalDocsPlugin } from '../../packages/ui/src/legal-vite-plugin.mjs';

/**
 * База правил для движка при разработке в браузере. На телефоне движок читает базу через прямой мост
 * Android (LibraryBridge.java); в браузере на ноутбуке моста нет, поэтому сервер разработки сам отвечает
 * на те же запросы из файла app/data/pathseeker-library.db. В собранное приложение это не попадает.
 */
function rulesDbDev(): Plugin {
  return {
    name: 'lodge-rules-db-dev',
    apply: 'serve',
    async configureServer(server) {
      const file = resolve(import.meta.dirname, '../../data/pathseeker-library.db');
      if (!existsSync(file)) return;
      const { DatabaseSync } = await import('node:sqlite');
      server.middlewares.use('/__rules-db', (request, response) => {
        let body = '';
        request.on('data', (chunk: Buffer) => (body += chunk.toString('utf8')));
        request.on('end', () => {
          response.setHeader('Content-Type', 'application/json; charset=utf-8');
          // База открывается на один запрос: постоянно открытый файл не дал бы сборке APK пересобрать его.
          let db: InstanceType<typeof DatabaseSync> | null = null;
          try {
            db = new DatabaseSync(file, { readOnly: true });
            const { sql, params } = JSON.parse(body) as { sql: string; params: (string | number)[] };
            const statement = db.prepare(sql);
            const rows = statement.all(...params) as Record<string, unknown>[];
            const columns = statement.columns().map((column) => column.name);
            response.end(JSON.stringify({ columns, rows: rows.map((row) => columns.map((name) => row[name] ?? null)) }));
          } catch (error) {
            response.end(JSON.stringify({ error: (error as Error).message }));
          } finally {
            db?.close();
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [svelte(), rulesDbDev(), legalDocsPlugin(resolve(import.meta.dirname, '../..'))],
  // Относительные пути: приложение открывается из файлов внутри APK, а не с сайта.
  base: './',
  build: {
    outDir: 'dist',
    // Встроенный браузер на старых телефонах отстаёт от настольного Chrome.
    target: ['chrome87'],
    rolldownOptions: {
      output: {
        keepNames: true,
        minify: {
          compress: { keepNames: { class: true, function: true } },
          mangle: { keepNames: { class: true, function: true } },
        },
      },
    },
  },
  server: {
    host: true,
    port: 5173,
  },
});
