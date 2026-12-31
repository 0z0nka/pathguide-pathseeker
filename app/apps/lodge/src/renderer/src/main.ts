import '@lodge/ui/theme.css';
import { installTooltips } from '@lodge/ui';
import { mount } from 'svelte';
import App from './App.svelte';
import MapWindow from './MapWindow.svelte';
import PartyWindow from './PartyWindow.svelte';
import StatblockWindow from './StatblockWindow.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Нет элемента #app');

// Шрифт значков действий (одно, два, три действия, реакция) встроен прямо в ресурсы Ложи.
const glyphs = new FontFace('Pathfinder2eActions', 'url(./fonts/pathfinder-2e-actions.woff2)');
void glyphs
  .load()
  .then((font) => document.fonts.add(font))
  .catch(() => console.warn('Шрифт значков действий не загрузился'));

installTooltips();
// Окно стат-блока существа или краткий статблок группы.
const statblock = /^#statblock=(.+)$/.exec(location.hash);
if (statblock) mount(StatblockWindow, { target, props: { actorId: decodeURIComponent(statblock[1]!) } });
else if (location.hash === '#party') mount(PartyWindow, { target });
else if (location.hash === '#map') mount(MapWindow, { target });
else mount(App, { target });
