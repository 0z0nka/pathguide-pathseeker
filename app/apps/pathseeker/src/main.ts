import '@lodge/ui/theme.css';
import './phone.css';
import { installIteratorPolyfill } from '@lodge/core';
import { installTapTips } from '@lodge/ui';

installIteratorPolyfill();
import { mount } from 'svelte';
import App from './App.svelte';
import { watchErrors } from './lib/diagnostics';
import { watchInsets } from './lib/insets';

watchErrors();
watchInsets();
// Описание признака — по касанию .
installTapTips();

// Шрифт значков действий (одно, два, три действия, реакция) — из файлов системы PF2e, вшит в приложение.
const glyphs = new FontFace('Pathfinder2eActions', 'url(./fonts/pathfinder-2e-actions.woff2)');
void glyphs
  .load()
  .then((font) => document.fonts.add(font))
  .catch(() => console.warn('Шрифт значков действий не загрузился'));

const target = document.getElementById('app');
if (!target) throw new Error('Нет элемента #app');

mount(App, { target });
