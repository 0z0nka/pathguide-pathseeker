import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const VIRTUAL_ID = 'virtual:legal-docs';
const RESOLVED_ID = '\0virtual:legal-docs';

const DOC_SPECS = [
  { id: 'notice', title: 'Общее уведомление (Paizo, ORC, OGL, шрифты, SQLCipher)', file: 'NOTICE' },
  { id: 'apache', title: 'Лицензия проекта — Apache 2.0', file: 'LICENSE' },
  { id: 'paizo', title: 'Paizo Community Use Policy', file: 'LICENSES/PAIZO-COMMUNITY-USE-POLICY.md' },
  { id: 'orc', title: 'ORC License и список книг', file: 'LICENSES/ORC-LICENSE.md' },
  { id: 'ogl', title: 'OGL v1.0a и Раздел 15', file: 'LICENSES/OGL-1.0a.md' },
  { id: 'modules', title: 'Модули сообщества и шрифт значков', file: 'LICENSES/COMMUNITY-MODULES.md' },
  { id: 'lora', title: 'Шрифт Lora — SIL OFL 1.1', file: 'LICENSES/FONT-LORA-OFL-1.1.txt' },
  { id: 'dejavu', title: 'Шрифты DejaVu', file: 'LICENSES/FONT-DEJAVU-LICENSE.txt' },
  { id: 'third-party', title: 'Сторонние компоненты и SQLCipher', file: 'LICENSES/THIRD-PARTY-LICENSES.txt' },
];

/**
 * Vite-плагин: отдаёт все 9 документов лицензий из `app/legal` (или корня открытого зеркала)
 * как виртуальный модуль `virtual:legal-docs` для ленивой загрузки в окне «О программе и лицензии».
 *
 * @param {string} appDir Путь к папке `app/`.
 */
export function legalDocsPlugin(appDir) {
  const candidates = [join(appDir, 'legal'), resolve(appDir, '..')];
  return {
    name: 'lodge-legal-docs',
    resolveId(id) {
      if (id === VIRTUAL_ID) return RESOLVED_ID;
      return null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const root = candidates.find((dir) => existsSync(join(dir, 'LICENSE')) && existsSync(join(dir, 'NOTICE')));
      if (!root) {
        throw new Error(`Legal documents not found in: ${candidates.join(', ')}`);
      }
      const docs = DOC_SPECS.map((spec) => {
        const fullPath = join(root, spec.file);
        if (!existsSync(fullPath)) {
          throw new Error(`Missing legal document: ${fullPath}`);
        }
        return {
          id: spec.id,
          title: spec.title,
          file: spec.file,
          text: readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n'),
        };
      });
      return `export const LEGAL_DOCS = ${JSON.stringify(docs)};\n`;
    },
  };
}
