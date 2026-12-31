<script lang="ts">
  import { onMount } from 'svelte';
  import { APP_VERSION } from '@lodge/core/version';
  import { backStack, Builder, sheetTabToBuilderSection, StatusDot, type BuilderSection } from '@lodge/ui';
  import { connection } from './lib/connection.svelte';
  import { favorites } from './lib/favorites.svelte';
  import { game } from './lib/game.svelte';
  import { library } from './lib/library.svelte';
  import { background, exitApp, onBackButton } from './lib/native';
  import { rules } from './lib/rules.svelte';
  import { nextPaint, ui, type Screen } from './lib/ui.svelte';
  import { heroSync } from './lib/hero-sync.svelte';
  import { workshop } from './lib/workshop.svelte';
  import CharactersScreen from './screens/CharactersScreen.svelte';
  import CombatScreen from './screens/CombatScreen.svelte';
  import ConnectScreen from './screens/ConnectScreen.svelte';
  import DiceScreen from './screens/DiceScreen.svelte';
  import LinkScreen from './screens/LinkScreen.svelte';
  import LootScreen from './screens/LootScreen.svelte';
  import SubsystemsScreen from './screens/SubsystemsScreen.svelte';
  import { stashes } from './lib/stashes.svelte';
  import { subsystems } from './lib/subsystems.svelte';
  import Overlays from './screens/Overlays.svelte';
  import PhoneSettingsDialog from './screens/PhoneSettingsDialog.svelte';
  import SheetScreen from './screens/SheetScreen.svelte';

  /**
   * Путеискатель : лист своего персонажа вживую, бой, кубики для себя, связь.
   * Первый раз — подключение по QR-коду; дальше телефон подключается к Ложе сам.
   */

  /** От начала загрузки страницы приложения до первого нарисованного кадра, мс. */
  let readyMs = $state<number | null>(null);
  /** «Действительно выйти?»: окон больше нет, а «Назад» нажали ещё раз. */
  let askExit = $state(false);
  let settingsOpen = $state(false);

  $effect(() => {
    if (!askExit) return;
    return backStack.push(() => (askExit = false));
  });

  onMount(() => {
    requestAnimationFrame(() => (readyMs = Math.round(performance.now())));
    void connection.resume();
    void library.ensure();
    const onVisible = (): void => {
      if (document.hidden) return;
      // Вернулись в приложение: оповещение «Твой ход» уже не нужно, связь — проверить сразу.
      void background.clearAlert();
      connection.wake();
    };
    document.addEventListener('visibilitychange', onVisible);
    // «Назад» закрывает только верхнее окно; окон нет — спрашиваем, выйти ли.
    const offBack = onBackButton(() => {
      if (backStack.back()) return;
      askExit = true;
    });
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      offBack();
    };
  });

  // Герои: список нужен и экрану листа (копия героя без связи), синхронизация с Ложей — с первого кадра.
  $effect(() => {
    void heroSync.state;
    if (!workshop.loaded) void workshop.refresh();
  });

  // Конструктор прямо из вкладки «Лист»: работает с копией этого персонажа в «Героях».
  let sheetBuilding = $state(false);
  let openingBuilder = $state(false);
  let sheetInitialBuild = $state<import('@lodge/core').BuildView | null>(null);
  let sheetBuilderSection = $state<BuilderSection>('basics');
  const sheetOwnId = $derived(heroSync.currentOwn);
  const canBuildSheet = $derived(Boolean(sheetOwnId && rules.available));

  async function toggleSheetBuilder(tab?: string): Promise<void> {
    if (sheetBuilding) {
      sheetBuilding = false;
      sheetInitialBuild = null;
      return;
    }
    if (!sheetOwnId || openingBuilder) return;
    sheetBuilderSection = sheetTabToBuilderSection(tab);
    openingBuilder = true;
    await nextPaint();
    const built = await workshop.prepareBuilder(sheetOwnId);
    openingBuilder = false;
    if (built && heroSync.currentOwn === sheetOwnId) {
      sheetInitialBuild = built;
      sheetBuilding = true;
    }
  }

  $effect(() => {
    if (!sheetOwnId || (sheetBuilding && workshop.openId !== sheetOwnId)) sheetBuilding = false;
  });

  $effect(() => {
    if (ui.screen !== 'sheet' || !sheetBuilding) return;
    return backStack.push(() => (sheetBuilding = false));
  });

  $effect(() => {
    if (ui.screen !== 'sheet' || (!sheetBuilding && !heroSync.localSheet)) return;
    const provider = (request: { itemId?: string; uuid?: string; slug?: string; rank?: number; actorId?: string }) => workshop.card(request);
    ui.localCards = provider;
    return () => {
      if (ui.localCards === provider) ui.localCards = null;
    };
  });

  const linked = $derived(connection.hasSavedPairing || connection.status === 'connecting' || connection.status === 'online' || connection.status === 'offline');

  const statusLabel = $derived(
    connection.status === 'online'
      ? `На связи: ${connection.lodgeName}`
      : connection.status === 'connecting'
        ? 'Подключаюсь…'
        : connection.status === 'offline'
          ? `Нет связи${game.savedAt ? ` — показано на ${new Date(game.savedAt).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}` : ''}`
          : connection.status === 'rejected'
            ? 'Подключение отклонено'
            : 'Не подключено',
  );
  const statusState = $derived<'ok' | 'wait' | 'off'>(connection.status === 'online' ? 'ok' : connection.status === 'connecting' ? 'wait' : 'off');

  // «Добыча» или «Лавка» — только когда Ведущий что-то показал этому персонажу.
  const lootLabel = $derived(stashes.list.some((stash) => stash.kind === 'loot' || stash.kind === 'image') ? 'Добыча' : 'Лавка');
  const NAV = $derived<{ id: Screen; label: string }[]>([
    { id: 'sheet', label: 'Игра' },
    { id: 'combat', label: 'Бой' },
    ...(stashes.list.length ? [{ id: 'loot' as Screen, label: lootLabel }] : []),
    ...(subsystems.list.length ? [{ id: 'subsystems' as Screen, label: 'Сцены' }] : []),
    { id: 'dice', label: 'Кубики' },
    { id: 'chars', label: 'Герои' },
    { id: 'link', label: 'Связь' },
  ]);
  /** Значки нижнего меню — линиями. */
  const ICONS: Record<Screen, string[]> = {
    sheet: ['M7 3h7l5 5v13H7z', 'M14 3v5h5', 'M10 13h6M10 17h6'],
    combat: ['M5 4l11 11', 'M19 4L8 15', 'M5 4h3v3M19 4h-3v3', 'M7 17l-2 2M17 17l2 2M6 14l4 4M18 14l-4 4'],
    loot: ['M4 9h16v11H4z', 'M4 9l2-5h12l2 5', 'M10 13h4'],
    subsystems: ['M4 6h16M4 12h10M4 18h14', 'M17 10l3 2-3 2'],
    dice: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M12 7l4.5 7.5h-9z'],
    chars: ['M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z', 'M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6'],
    link: ['M5 20v-3M10 20v-7M15 20V9M20 20V5'],
  };
  const turnBadge = $derived(game.combat?.yourTurn ? 'ход!' : game.combat?.youNext ? 'скоро' : game.combat ? 'бой' : '');
</script>

<div class="app">
  <header class="top" class:offline={connection.status !== 'online'}>
    <StatusDot state={statusState} label={statusLabel} />
    {#if connection.activity}<span class="activity">{connection.activity}</span>{:else}<span class="app-ver">v{APP_VERSION}</span>{/if}
    <button type="button" class="top-settings" title="Настройки" aria-label="Настройки" onclick={() => (settingsOpen = true)}>⚙</button>
  </header>

  {#if connection.outdated}
    <div class="outdated-banner" role="alert">
      ⚠ Версия Путеискателя устарела{connection.serverVersion ? ` (нужна Ложа ${connection.serverVersion})` : ''} — установите свежий APK.
    </div>
  {/if}

  <main>
    {#if ui.screen === 'chars'}
      <!-- Свои персонажи и кубики работают и без Ложи. -->
      <CharactersScreen />
    {:else if ui.screen === 'dice'}
      <DiceScreen />
    {:else if !linked}
      <ConnectScreen {readyMs} />
    {:else if ui.screen === 'sheet'}
      <SheetScreen
        building={sheetBuilding}
        {openingBuilder}
        ontoggleBuild={canBuildSheet ? (tab) => void toggleSheetBuilder(tab) : undefined}
      >
        {#snippet builder()}
          <Builder
            api={workshop.api}
            stamp={workshop.stamp}
            embedded
            ownFreeArchetype={false}
            onstrict={(value) => workshop.setStrict(value)}
            oncard={(uuid, name) => void ui.openCard(name, { uuid })}
            onitem={(itemId, name) => void ui.openCard(name, { itemId })}
            ondetail={(option, detail) => void ui.openCard(option.name, { uuid: option.uuid }, detail)}
            favorites={favorites.items}
            ontogglefavorite={(uuid) => favorites.toggle(uuid)}
            initialView={sheetInitialBuild}
            initialSection={sheetBuilderSection}
            fullscreenPicker
          />
        {/snippet}
      </SheetScreen>
    {:else if ui.screen === 'combat'}
      <CombatScreen />
    {:else if ui.screen === 'loot' && stashes.list.length}
      <LootScreen />
    {:else if ui.screen === 'subsystems' && subsystems.list.length}
      <SubsystemsScreen />
    {:else}
      <LinkScreen {readyMs} />
    {/if}
  </main>

  <nav class="bottom">
      {#each NAV as item (item.id)}
        <button
          class:active={ui.screen === item.id}
          onclick={() => {
            if (item.id === 'chars' && ui.screen === 'chars' && workshop.openId) workshop.close();
            else ui.screen = item.id;
          }}
        >
          <svg class="icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            {#each ICONS[item.id] as path (path)}<path d={path}></path>{/each}
          </svg>
          <span class="label">{item.label}</span>
          {#if item.id === 'combat' && turnBadge}<span class="badge" class:hot={game.combat?.yourTurn}>{turnBadge}</span>{/if}
          {#if item.id === 'loot' && stashes.fresh}<span class="badge hot">new</span>{/if}
          {#if item.id === 'subsystems' && subsystems.fresh}<span class="badge hot">new</span>{/if}
        </button>
      {/each}
  </nav>
</div>

<Overlays />

{#if settingsOpen}
  <PhoneSettingsDialog onclose={() => (settingsOpen = false)} />
{/if}

{#if askExit}
  <div class="exit-shade" role="presentation" onclick={() => (askExit = false)}></div>
  <div class="exit" role="alertdialog" aria-label="Выход из приложения">
    <p class="exit-title">Действительно выйти?</p>
    <div class="exit-actions">
      <button onclick={() => (askExit = false)}>Остаться</button>
      <button class="primary" onclick={() => ((askExit = false), void exitApp())}>Выйти</button>
    </div>
  </div>
{/if}

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    padding-top: var(--safe-top);
  }

  .top {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 4px 14px;
    background: var(--bg);
    border-bottom: 1px solid var(--line);
    font-size: 12px;
    color: var(--text-dim);
  }

  .top.offline {
    background: color-mix(in srgb, var(--warn) 10%, var(--bg));
  }

  .outdated-banner {
    padding: 8px 12px;
    background: rgba(168, 42, 42, 0.92);
    color: #fff2f2;
    font-size: 13px;
    font-weight: 600;
    text-align: center;
    border-bottom: 1px solid rgba(255, 180, 180, 0.5);
  }

  .activity {
    margin-left: auto;
    color: var(--text-dim);
  }

  .app-ver {
    margin-left: auto;
    font-size: 11px;
    color: var(--text-faint);
  }

  .top-settings {
    padding: 2px 7px;
    font-size: 15px;
    line-height: 1.2;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-dim);
    cursor: pointer;
  }

  main {
    flex: 1;
    min-height: 0;
    /* Открытому персонажу нужна вся высота: вкладки конструктора стоят на месте, прокручивается только их содержимое. */
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    -webkit-overflow-scrolling: touch;
  }

  .bottom {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    border-top: 1px solid var(--line-strong);
    background: var(--bg);
    padding: 4px 4px calc(var(--safe-bottom) + 6px);
  }

  .bottom button {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    min-height: 52px;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
  }

  .bottom button.active {
    color: var(--gold-bright);
    font-weight: 600;
  }

  .icon {
    flex: none;
  }

  .label {
    font-size: 11px;
  }

  .badge {
    position: absolute;
    top: 3px;
    right: 12%;
    padding: 0 5px;
    border-radius: 8px;
    font-size: 10px;
    background: var(--line-strong);
    color: var(--text);
  }

  .badge.hot {
    background: var(--gold-bright);
    color: var(--bg);
  }

  .exit-shade {
    position: fixed;
    inset: 0;
    z-index: 90;
    background: rgba(0, 0, 0, 0.6);
  }

  .exit {
    position: fixed;
    left: 50%;
    top: 40%;
    z-index: 91;
    transform: translate(-50%, -50%);
    width: min(320px, calc(100vw - 32px));
    padding: 16px;
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    background: var(--bg-raised);
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.7);
  }

  .exit-title {
    margin: 0 0 14px;
    font-family: var(--font-head);
    font-size: 18px;
    color: var(--gold-bright);
  }

  .exit-actions {
    display: flex;
    gap: 8px;
  }

  .exit-actions button {
    flex: 1;
    padding: 11px;
  }
</style>
