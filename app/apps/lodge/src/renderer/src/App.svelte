<script lang="ts">
  import { APP_VERSION } from '@lodge/core';
  import { Card, type RichContext } from '@lodge/ui';
  import type { CampaignSettings, CardResult, LibraryLabels, PhoneCharacterNotice, PhoneDeviceView, RollAsk, RollInput, RollRequest, StashView, UpdateState, WaitingRollsState } from '../../shared/types';
  import Campaign from './Campaign.svelte';
  import Library from './Library.svelte';
  import LinkScreen from './LinkScreen.svelte';
  import RollDialog from './RollDialog.svelte';
  import Stashes from './Stashes.svelte';
  import Subsystems from './Subsystems.svelte';
  import UpdateDialog from './UpdateDialog.svelte';
  import WaitingRollsDialog from './WaitingRollsDialog.svelte';

  type Screen = 'actors' | 'map' | 'library' | 'link';
  let screen = $state<Screen>('actors');
  let rollAskQueue = $state<RollAsk[]>([]);
  const rollAsk = $derived(rollAskQueue[0] ?? null);
  let waitingRolls = $state<WaitingRollsState | null>(null);

  /** Полноэкранный режим окна: кнопка вверху или F11. */
  let fullScreen = $state(false);
  let showRoster = $state(true);
  let showSide = $state(true);
  let stashesOpen = $state(false);
  let subsystemsOpen = $state(false);
  let conflictsOpen = $state(false);
  let campaignPopOpen = $state(false);
  let versionPopOpen = $state(false);
  let updateDialogOpen = $state(false);
  let updateState = $state<UpdateState | null>(null);
  let renameDraft = $state('');

  let phones = $state<PhoneDeviceView[]>([]);
  let phoneCharacters = $state<PhoneCharacterNotice[]>([]);
  let stashes = $state<StashView[]>([]);
  let subsystems = $state<import('@lodge/core').SubsystemScene[]>([]);
  let labels = $state<LibraryLabels>({ checks: {}, damage: {}, shapes: {}, traits: {} });
  let stashCard = $state<CardResult | null>(null);
  let stashCardHistory = $state<string[]>([]);

  let campaignMeta = $state<{
    campaign: { id: string; name: string } | null;
    backups: number;
    settings: CampaignSettings;
    party: { id: string; name: string }[];
  } | null>(null);

  let campaignRef = $state<{
    closeCampaign: () => Promise<void>;
    notify: (res: { ok: boolean; error?: string; canceled?: boolean }) => boolean;
    openActorsView: () => void;
  } | null>(null);

  $effect(() =>
    window.lodge.onFullScreen((full) => {
      fullScreen = full;
    }),
  );
  $effect(() =>
    window.lodge.onRollAsk((req) => {
      rollAskQueue = [...rollAskQueue, req];
    }),
  );
  $effect(() =>
    window.lodge.onWaitingRolls((state) => {
      waitingRolls = state;
    }),
  );
  $effect(() => {
    void window.lodge.libraryLabels().then((value) => (labels = value));
    const stopState = window.lodge.onState((next) => {
      phones = next.phones;
      phoneCharacters = next.phoneCharacters ?? [];
    });
    void window.lodge.getState().then((first) => {
      phones = first.phones;
      phoneCharacters = first.phoneCharacters ?? [];
    });
    const stopStashes = window.lodge.onStashes((list) => {
      stashes = list;
    });
    void window.lodge.stashList().then((list) => (stashes = list));
    const stopSubsystems = window.lodge.onSubsystems((list) => {
      subsystems = list;
    });
    void window.lodge.subsystemList().then((list) => (subsystems = list));
    const stopUpdates = window.lodge.onUpdates((next) => {
      updateState = next;
    });
    void window.lodge.updatesGet().then((first) => (updateState = first));
    return () => {
      stopState();
      stopStashes();
      stopSubsystems();
      stopUpdates();
    };
  });

  $effect(() => {
    const id = campaignMeta?.campaign?.id ?? null;
    if (id) {
      void window.lodge.stashList().then((list) => (stashes = list));
      void window.lodge.subsystemList().then((list) => (subsystems = list));
      renameDraft = campaignMeta?.campaign?.name ?? '';
    } else {
      stashes = [];
      subsystems = [];
      stashesOpen = false;
      subsystemsOpen = false;
      campaignPopOpen = false;
    }
  });

  const onlineCount = $derived(phones.filter((p) => p.online).length);
  const hasShownStash = $derived(Boolean(campaignMeta?.campaign && stashes.some((s) => s.shown)));
  const hasShownSubsystem = $derived(Boolean(campaignMeta?.campaign && subsystems.some((s) => s.shown)));
  const updateBadge = $derived(updateState?.available && !updateState.dismissed ? updateState.available : null);
  const updateStatusText = $derived.by(() => {
    if (!updateState) return '';
    if (updateState.checking) return 'Проверяю обновления…';
    if (updateState.available) return `Доступна версия v${updateState.available.version}`;
    if (updateState.manualStatus === 'up-to-date') return 'Установлена последняя версия';
    if (updateState.manualStatus === 'no-releases') return 'Опубликованных выпусков пока нет';
    if (updateState.manualStatus === 'offline') return 'Не удалось проверить (нет связи с GitHub)';
    return '';
  });

  function openUpdateDialog(): void {
    campaignPopOpen = false;
    versionPopOpen = false;
    if (updateState?.available) updateDialogOpen = true;
  }

  async function toggleAutoUpdates(enabled: boolean): Promise<void> {
    updateState = await window.lodge.updatesSetAuto(enabled);
  }

  async function checkUpdatesNow(): Promise<void> {
    updateState = await window.lodge.updatesCheck();
  }

  async function toggleFullScreen(): Promise<void> {
    fullScreen = await window.lodge.toggleFullScreen();
  }

  function toggleFocus(): void {
    const restore = !showRoster && !showSide;
    showRoster = restore;
    showSide = restore;
  }

  function answerRoll(input: RollInput | null): void {
    const current = rollAskQueue[0];
    if (!current) return;
    rollAskQueue = rollAskQueue.slice(1);
    window.lodge.answerRoll(current.id, input);
  }

  async function renameCampaign(): Promise<void> {
    if (!renameDraft.trim()) return;
    const res = await window.lodge.campaignRename(renameDraft.trim());
    campaignRef?.notify(res);
    if (res.ok) campaignPopOpen = false;
  }

  async function setCampaignSetting(key: keyof CampaignSettings, value: boolean | string): Promise<void> {
    const res = await window.lodge.campaignSetting(key, value);
    campaignRef?.notify(res);
  }

  async function switchCampaign(): Promise<void> {
    campaignPopOpen = false;
    await campaignRef?.closeCampaign();
    screen = 'actors';
  }

  async function openStashCard(uuid: string, remember = false): Promise<void> {
    const loaded = await window.lodge.libraryCard(uuid);
    if (!loaded) return;
    if (remember && stashCard) stashCardHistory = [...stashCardHistory, stashCard.card.uuid];
    else if (!remember) stashCardHistory = [];
    stashCard = loaded;
  }

  function stashCardBack(): void {
    const prev = stashCardHistory[stashCardHistory.length - 1];
    if (!prev) return;
    stashCardHistory = stashCardHistory.slice(0, -1);
    void window.lodge.libraryCard(prev).then((loaded) => {
      if (loaded) stashCard = loaded;
    });
  }

  const stashCardContext = $derived<RichContext>({
    links: stashCard?.links ?? {},
    labels,
    actions: {},
  });

  const screens = $derived<{ id: Screen; label: string; count?: number }[]>([
    { id: 'actors', label: 'Участники' },
    { id: 'map', label: 'Карта' },
    { id: 'library', label: 'Библиотека' },
    { id: 'link', label: 'Связь', count: onlineCount > 0 ? onlineCount : undefined },
  ]);
</script>

<div class="app">
  <header class="top">
    <div class="top-left">
      {#if campaignMeta?.campaign}
        <div class="camp-wrap">
          <button
            type="button"
            class="camp-btn"
            class:open={campaignPopOpen}
            aria-expanded={campaignPopOpen}
            onclick={() => {
              renameDraft = campaignMeta?.campaign?.name ?? '';
              campaignPopOpen = !campaignPopOpen;
            }}
          >
            <span class="camp-dot"></span>
            <span class="camp-name">{campaignMeta.campaign.name}</span>
            <span class="chev">▾</span>
          </button>
          {#if campaignPopOpen}
            <div class="pop-shade" role="presentation" onclick={() => (campaignPopOpen = false)}></div>
            <div class="camp-pop" role="dialog" aria-label="Кампания и настройки">
              <div class="camp-rename">
                <input
                  type="text"
                  maxlength="80"
                  bind:value={renameDraft}
                  aria-label="Название кампании"
                  onkeydown={(e) => e.key === 'Enter' && void renameCampaign()}
                />
                <button class="small" onclick={() => void renameCampaign()}>Ок</button>
              </div>
              <div class="pop-sec">Настройки кампании</div>
              <label class="pop-check" title="Вариантное правило: дополнительные черты архетипа на чётных уровнях">
                <span>Свободный архетип</span>
                <input type="checkbox" checked={campaignMeta.settings.freeArchetype} onchange={(e) => void setCampaignSetting('freeArchetype', e.currentTarget.checked)} />
              </label>
              <label class="pop-check" title="Строгий конструктор: недоступную черту, лишний навык или чужое наследие взять нельзя">
                <span>Строгий конструктор</span>
                <input type="checkbox" checked={campaignMeta.settings.strictBuild} onchange={(e) => void setCampaignSetting('strictBuild', e.currentTarget.checked)} />
              </label>
              <label class="pop-check" title="Существа бросают сразу, без окна броска">
                <span>Существа бросают без окна</span>
                <input type="checkbox" checked={campaignMeta.settings.creaturesWithoutDialog} onchange={(e) => void setCampaignSetting('creaturesWithoutDialog', e.currentTarget.checked)} />
              </label>
              <label class="pop-check" title="Показывать напоминание в начале хода для персонажей без телефона и NPC">
                <span>Напоминания о поддержании заклинаний</span>
                <input type="checkbox" checked={campaignMeta.settings.sustainReminders} onchange={(e) => void setCampaignSetting('sustainReminders', e.currentTarget.checked)} />
              </label>
              <label class="pop-check" title="Для героев без подключённого телефона: списывать стрелы/патроны и учитывать перезарядку оружия (подключённые игроки настраивают у себя в Путеискателе)">
                <span>Учёт боеприпасов и перезарядки (офлайн)</span>
                <input type="checkbox" checked={campaignMeta.settings.trackAmmoReload} onchange={(e) => void setCampaignSetting('trackAmmoReload', e.currentTarget.checked)} />
              </label>
              {#if campaignMeta.settings.trackAmmoReload}
                <label class="pop-check" style="padding-left:18px" title="Запрещать выстрел без патронов или при разряженном оружии (по умолчанию — мягкий режим с предупреждением)">
                  <span>Блокировать выстрел без патронов</span>
                  <input type="checkbox" checked={campaignMeta.settings.strictAmmoReload} onchange={(e) => void setCampaignSetting('strictAmmoReload', e.currentTarget.checked)} />
                </label>
              {/if}
              <label class="pop-check" title="Для героев без подключённого телефона: оставлять потраченные алхимические бомбы в списке с пометкой «0 шт.»">
                <span>Оставлять бомбы с «0 шт.» (офлайн)</span>
                <input type="checkbox" checked={campaignMeta.settings.keepSpentBombs} onchange={(e) => void setCampaignSetting('keepSpentBombs', e.currentTarget.checked)} />
              </label>
              <label class="pop-check" title="Для героев без подключённого телефона: автоматически списывать свитки, заряды палочек и посохов при сотворении заклинания">
                <span>Автоматически тратить свитки/палочки/посохи (офлайн)</span>
                <input type="checkbox" checked={campaignMeta.settings.autoSpendItemSpells} onchange={(e) => void setCampaignSetting('autoSpendItemSpells', e.currentTarget.checked)} />
              </label>
              <div class="pop-foot">
                <span class="dim small">Резервных копий: {campaignMeta.backups}</span>
                <button class="small plain" onclick={() => void window.lodge.campaignFolder()}>Открыть папку</button>
              </div>
              <div class="pop-actions">
                <button class="wide-btn" onclick={() => void switchCampaign()}>Сменить / создать кампанию…</button>
              </div>
              <div class="pop-updates">
                <label class="pop-check">
                  <span>Проверять обновления при запуске</span>
                  <input type="checkbox" checked={updateState?.autoCheck ?? true} onchange={(e) => void toggleAutoUpdates(e.currentTarget.checked)} />
                </label>
                <button class="wide-btn small" disabled={updateState?.checking} onclick={() => void checkUpdatesNow()}>
                  {updateState?.checking ? 'Проверяю…' : 'Проверить обновления'}
                </button>
                {#if updateStatusText}
                  <div class="pop-upd-status dim">
                    {updateStatusText}
                    {#if updateState?.available}
                      <button type="button" class="plain small pop-upd-link" onclick={openUpdateDialog}>Открыть</button>
                    {/if}
                  </div>
                {/if}
              </div>
              <div class="pop-ver dim">Ложа Путеводителя · v{APP_VERSION}</div>
            </div>
          {/if}
        </div>
      {:else}
        <div class="camp-wrap">
          <button
            type="button"
            class="camp-btn"
            class:open={versionPopOpen}
            aria-expanded={versionPopOpen}
            onclick={() => (versionPopOpen = !versionPopOpen)}
          >
            <span class="camp-dot"></span>
            <span class="camp-name">Ложа Путеводителя</span>
            <span class="brand-ver">v{APP_VERSION}</span>
            <span class="chev">▾</span>
          </button>
          {#if versionPopOpen}
            <div class="pop-shade" role="presentation" onclick={() => (versionPopOpen = false)}></div>
            <div class="camp-pop" role="dialog" aria-label="Версия и обновления">
              <div class="pop-sec" style="padding-top:0;border-top:none">Обновления программы</div>
              <label class="pop-check">
                <span>Проверять обновления при запуске</span>
                <input type="checkbox" checked={updateState?.autoCheck ?? true} onchange={(e) => void toggleAutoUpdates(e.currentTarget.checked)} />
              </label>
              <button class="wide-btn small" disabled={updateState?.checking} onclick={() => void checkUpdatesNow()}>
                {updateState?.checking ? 'Проверяю…' : 'Проверить обновления'}
              </button>
              {#if updateStatusText}
                <div class="pop-upd-status dim">
                  {updateStatusText}
                  {#if updateState?.available}
                    <button type="button" class="plain small pop-upd-link" onclick={openUpdateDialog}>Открыть</button>
                  {/if}
                </div>
              {/if}
              <div class="pop-ver dim">Ложа Путеводителя · v{APP_VERSION}</div>
            </div>
          {/if}
        </div>
      {/if}
    </div>

    <nav class="top-nav">
      {#each screens as item (item.id)}
        <button
          class="tab"
          class:active={screen === item.id}
          onclick={() => {
            if (item.id === 'actors') campaignRef?.openActorsView();
            screen = item.id;
          }}
        >
          {item.label}{#if item.count}<span class="tab-count tabular"> · {item.count}</span>{/if}
        </button>
      {/each}
    </nav>

    <div class="top-right">
      {#if campaignMeta?.campaign}
        <button
          type="button"
          class="top-pill"
          title="Открыть краткий статблок группы в отдельном окне"
          onclick={() => void window.lodge.openPartyStatblock()}
        >
          <span>Статблок группы</span>
        </button>
        <button
          type="button"
          class="top-pill"
          class:on={stashesOpen}
          title="Добыча, торговцы и показ картинок игрокам"
          onclick={() => (stashesOpen = !stashesOpen)}
        >
          {#if hasShownStash}<span class="live-dot" title="Сейчас показано игрокам"></span>{/if}
          <span>Добыча</span>
        </button>
        <button
          type="button"
          class="top-pill"
          class:on={subsystemsOpen}
          title="Подсистемы PF2e: Очки победы, Погоня, Влияние, Исследование, Проникновение, Репутация"
          onclick={() => (subsystemsOpen = !subsystemsOpen)}
        >
          {#if hasShownSubsystem}<span class="live-dot" title="Сцена показана игрокам"></span>{/if}
          <span>Подсистемы</span>
        </button>
        {#if phoneCharacters.length}
          <button
            type="button"
            class="top-pill conflict"
            title="Разошедшиеся копии персонажей с телефонов"
            onclick={() => {
              screen = 'actors';
              conflictsOpen = true;
            }}
          >
            🔔 Сверка ({phoneCharacters.length})
          </button>
        {/if}
        {#if screen === 'actors' || screen === 'map'}
          <div class="focus-group">
            <button
              type="button"
              class="icon-btn"
              class:on={showRoster}
              title={showRoster ? 'Скрыть список участников' : 'Показать список участников'}
              aria-label="Список участников"
              onclick={() => (showRoster = !showRoster)}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
                <line x1="6" y1="2.5" x2="6" y2="13.5" />
              </svg>
            </button>
            <button
              type="button"
              class="icon-btn"
              class:on={showSide}
              title={showSide ? 'Скрыть правую панель (часы, бой и журнал)' : 'Показать правую панель (часы, бой и журнал)'}
              aria-label="Правая панель"
              onclick={() => (showSide = !showSide)}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
                <line x1="10" y1="2.5" x2="10" y2="13.5" />
              </svg>
            </button>
            <button
              type="button"
              class="icon-btn"
              class:on={!showRoster && !showSide}
              title={showRoster || showSide ? 'Свернуть обе панели' : 'Вернуть обе панели'}
              aria-label="Фокус"
              onclick={toggleFocus}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5">
                <path d="M5.5 2.5H2.5v3M10.5 2.5h3v3M5.5 13.5H2.5v-3M10.5 13.5h3v-3" />
              </svg>
            </button>
          </div>
        {/if}
      {/if}
      {#if updateBadge}
        <button
          type="button"
          class="top-pill update"
          title="Вышла новая версия «Ложи Путеводителя»"
          onclick={openUpdateDialog}
        >
          ↑ Обновление v{updateBadge.version}
        </button>
      {/if}
      <button
        type="button"
        class="icon-btn"
        class:on={fullScreen}
        title={fullScreen ? 'Выйти из полноэкранного режима (F11)' : 'Во весь экран (F11)'}
        aria-label="Полноэкранный режим"
        onclick={() => void toggleFullScreen()}
      >
        {fullScreen ? '⤡' : '⤢'}
      </button>
    </div>
  </header>

  <!-- Все экраны живут постоянно: связь с телефонами и состояние кампании не сбрасываются при переключении вкладок. -->
  <div class="screen" hidden={screen !== 'actors' && screen !== 'map'}>
    <Campaign
      bind:this={campaignRef}
      activeScreen={screen === 'map' ? 'map' : 'actors'}
      bind:showRoster
      bind:showSide
      bind:conflictsOpen
      {phones}
      {phoneCharacters}
      onopenMap={() => (screen = 'map')}
      onopenActors={() => (screen = 'actors')}
      onmeta={(meta) => (campaignMeta = meta)}
    />
  </div>
  <div class="screen" hidden={screen !== 'library'}><Library /></div>
  <div class="screen" hidden={screen !== 'link'}><LinkScreen /></div>
</div>

{#if stashesOpen && campaignMeta?.campaign}
  <Stashes
    party={campaignMeta.party}
    strict={campaignMeta.settings.strictBuild}
    oncard={(uuid) => void openStashCard(uuid, false)}
    onclose={() => (stashesOpen = false)}
  />
{/if}

{#if subsystemsOpen && campaignMeta?.campaign}
  <Subsystems
    party={campaignMeta.party}
    onclose={() => (subsystemsOpen = false)}
  />
{/if}

{#if stashCard}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade card-layer" onclick={(e) => e.target === e.currentTarget && (stashCard = null)}>
    <div class="card-dialog">
      <div class="card-bar">
        {#if stashCardHistory.length > 0}<button class="small plain" onclick={stashCardBack}>← Назад</button>{/if}
        <span class="spacer"></span>
        <button class="small plain" onclick={() => (stashCard = null)}>Закрыть</button>
      </div>
      <div class="card-host"><Card card={stashCard.card} context={stashCardContext} page={stashCard.page} onlink={(uuid) => void openStashCard(uuid, true)} /></div>
    </div>
  </div>
{/if}

{#if waitingRolls && !rollAsk}
  <WaitingRollsDialog
    state={waitingRolls}
    onoverride={(askId) => void window.lodge.overridePhoneRoll(askId)}
    onoverrideall={() => void window.lodge.overrideAllPhoneRolls()}
    oncancel={() => void window.lodge.cancelWaitingPhoneRolls()}
    onconfirm={() => void window.lodge.confirmWaitingSaveRolls()}
    onreroll={(actorId, opts) => void window.lodge.rerollWaitingSaveTarget(actorId, opts)}
    onresend={(askId) => void window.lodge.resendPhoneRoll(askId)}
    onskip={(askId) => void window.lodge.skipPhoneRoll(askId)}
  />
{/if}

{#if rollAsk}
  <RollDialog
    preview={rollAsk.preview}
    onswitchvariant={rollAsk.context
      ? (variantId) => {
          const ctx = rollAsk!.context!;
          const v = rollAsk!.preview.variants?.find((item) => item.id === variantId);
          if (!v) return Promise.resolve(null);
          const nextReq = { ...$state.snapshot(ctx.request), variantId: v.id, overlayId: v.overlayId, actions: v.actions } as RollRequest;
          return window.lodge.previewRoll(ctx.actorId, nextReq, {
            ...(ctx.targetIds?.length ? { targetIds: $state.snapshot(ctx.targetIds) } : {}),
            ...(ctx.entryId ? { entryId: ctx.entryId } : {}),
            ...(ctx.slot !== undefined ? { slot: ctx.slot } : {}),
            ...(ctx.spendSlot !== undefined ? { spendSlot: ctx.spendSlot } : {}),
          });
        }
      : undefined}
    onroll={(input) => answerRoll(input)}
    oncancel={() => answerRoll(null)}
  />
{/if}

{#if updateDialogOpen && updateState?.available}
  <UpdateDialog
    currentVersion={updateState.currentVersion}
    release={updateState.available}
    ondownload={() => void window.lodge.updatesOpenDownload()}
    ondismiss={() => {
      const version = updateState?.available?.version;
      updateDialogOpen = false;
      if (version) void window.lodge.updatesDismiss(version);
    }}
    onclose={() => (updateDialogOpen = false)}
  />
{/if}

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100vh;
    background: var(--bg);
  }

  .top {
    position: relative;
    z-index: 20;
    flex: none;
    height: 46px;
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    gap: 12px;
    padding: 0 14px;
    background: var(--bg);
    border-bottom: 1px solid var(--line-strong);
  }

  .top-left {
    display: flex;
    align-items: center;
    min-width: 0;
  }

  .brand-ver {
    font-size: 12px;
    font-weight: 400;
    color: var(--text-faint);
  }

  .camp-wrap {
    position: relative;
    min-width: 0;
  }

  .camp-btn {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    max-width: 240px;
    padding: 5px 10px;
    border: 1px solid transparent;
    border-radius: var(--radius);
    background: transparent;
    color: var(--gold-bright);
    font-size: 14px;
    font-weight: 600;
  }

  .camp-btn:hover:not(:disabled),
  .camp-btn.open {
    background: var(--bg-raised);
    border-color: var(--line-strong);
  }

  .camp-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--gold);
    flex: none;
  }

  .camp-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .chev {
    color: var(--text-dim);
    font-size: 12px;
    flex: none;
  }

  .pop-shade {
    position: fixed;
    inset: 0;
    z-index: 35;
  }

  .camp-pop {
    position: absolute;
    left: 0;
    top: calc(100% + 6px);
    z-index: 40;
    width: 310px;
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 9px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    box-shadow: 0 16px 40px rgba(0, 0, 0, 0.7);
    font-size: 13px;
  }

  .camp-rename {
    display: flex;
    gap: 6px;
  }

  .camp-rename input {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
    font-size: 13px;
  }

  .pop-sec {
    padding-top: 8px;
    border-top: 1px solid var(--line);
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--text-dim);
  }

  .pop-check {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    cursor: pointer;
    color: var(--text);
  }

  .pop-check input {
    accent-color: var(--gold);
  }

  .pop-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-top: 6px;
    border-top: 1px solid var(--line);
  }

  .pop-actions {
    display: flex;
  }

  .wide-btn {
    width: 100%;
    padding: 6px 10px;
    font-size: 13px;
  }

  .pop-ver {
    font-size: 11px;
    text-align: center;
  }

  .top-nav {
    display: flex;
    align-items: stretch;
    gap: 20px;
    height: 100%;
  }

  .tab {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 0 2px;
    border: none;
    border-bottom: 2px solid transparent;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
    font-size: 14px;
    white-space: nowrap;
  }

  .tab:hover:not(:disabled) {
    color: var(--text);
  }

  .tab.active {
    border-bottom-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .tab-count {
    font-size: 12px;
    color: var(--hp-good);
  }

  .top-right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
  }

  .top-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
    background: var(--bg-raised);
    color: var(--text-soft);
    font-size: 12px;
    white-space: nowrap;
  }

  .top-pill.on,
  .top-pill:hover:not(:disabled) {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }

  .top-pill.conflict {
    border-color: var(--warn);
    color: var(--warn);
  }

  .live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--hp-good);
    flex: none;
  }

  .focus-group {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding-left: 6px;
    border-left: 1px solid var(--line);
  }

  .icon-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    color: var(--text-dim);
    font-size: 14px;
    line-height: 1;
  }

  .icon-btn:hover:not(:disabled) {
    background: var(--bg-raised);
    color: var(--text);
    border-color: var(--line-strong);
  }

  .icon-btn.on {
    color: var(--gold-bright);
    background: var(--bg-panel);
    border-color: var(--line-strong);
  }

  .screen {
    flex: 1;
    min-height: 0;
  }

  .screen[hidden] {
    display: none;
  }

  .small {
    padding: 4px 10px;
    font-size: 12px;
  }

  .plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .shade.card-layer {
    position: fixed;
    inset: 0;
    z-index: 75;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .card-dialog {
    width: min(720px, 94vw);
    height: min(720px, 90vh);
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.75);
    overflow: hidden;
  }

  .card-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .spacer {
    flex: 1;
  }

  .pop-updates {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
  }

  .pop-upd-status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    font-size: 12px;
  }

  .pop-upd-link {
    padding: 0 2px;
    color: var(--gold-bright);
    text-decoration: underline;
  }

  .top-pill.update {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
    background: var(--green-dark);
  }

  .top-pill.update:hover:not(:disabled) {
    border-color: var(--gold);
  }

  .card-host {
    flex: 1;
    min-height: 0;
  }
</style>
