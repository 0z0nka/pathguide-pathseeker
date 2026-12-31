import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'electron-vite';
import { resolve } from 'node:path';
import { legalDocsPlugin } from '../../packages/ui/src/legal-vite-plugin.mjs';

// Пакеты проекта и runtime-зависимости главного процесса вшиваются в сборку, чтобы установщик был самодостаточным.
const workspacePackages = ['@lodge/core', '@lodge/data', '@lodge/pdf', '@lodge/sync', '@lodge/ui'];
const mainBundled = [...workspacePackages, 'qrcode', 'ws'];

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: mainBundled },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
      // Preload работает в «песочнице» Electron, а она понимает только CommonJS.
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    plugins: [svelte(), legalDocsPlugin(resolve(import.meta.dirname, '../..'))],
  },
});
