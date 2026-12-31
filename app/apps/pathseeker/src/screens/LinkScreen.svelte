<script lang="ts">
  import { APP_VERSION } from '@lodge/core/version';
  import { backStack, LicensesDialog, Panel } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { isNative } from '../lib/device';
  import { buildReport, log } from '../lib/diagnostics';
  import { probeFacts, runEngineProbe, type EngineProbeResult } from '../lib/engine-probe';
  import { game } from '../lib/game.svelte';
  import { library } from '../lib/library.svelte';
  import { background, permissions } from '../lib/native';
  import { rules } from '../lib/rules.svelte';
  import { heroSync } from '../lib/hero-sync.svelte';
  import { workshop } from '../lib/workshop.svelte';
  import MapCameraScreen from './MapCameraScreen.svelte';

  /** Вкладка «Связь»: состояние, работа в фоне, данные правил, диагностический отчёт, отключение и лицензии. */
  interface Props {
    readyMs: number | null;
  }

  let { readyMs }: Props = $props();

  let notificationsOk = $state<boolean | null>(null);
  let batteryOk = $state<boolean | null>(null);
  let reporting = $state(false);
  let reportError = $state('');
  let confirmForget = $state(false);
  $effect(() => {
    if (!confirmForget) return;
    return backStack.push(() => (confirmForget = false));
  });
  let engineProbe = $state<EngineProbeResult | null>(null);
  let engineProbing = $state(false);
  let cameraOpen = $state(false);
  let licensesOpen = $state(false);

  async function refreshPermissions(): Promise<void> {
    notificationsOk = await permissions.notifications();
    batteryOk = await permissions.battery();
  }

  $effect(() => {
    void refreshPermissions();
    // Вернулись из системного окна настроек — перечитываем.
    const onVisible = (): void => {
      if (!document.hidden) void refreshPermissions();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  });

  async function askNotifications(): Promise<void> {
    notificationsOk = await permissions.requestNotifications();
  }

  async function sendReport(): Promise<void> {
    reporting = true;
    reportError = '';
    try {
      const report = await buildReport({
        link: connection.facts(),
        metrics: { 'Загрузка экрана, мс': readyMs, 'Синхронизация героя': heroSync.state, 'Своих персонажей': workshop.loaded ? workshop.list.length : 'список не открывали', ...probeFacts(engineProbe) },
        dbProbe: null,
      });
      if (!connection.sendReport(report)) reportError = 'Отчёт получился слишком большим и не отправлен.';
    } catch (err) {
      reportError = `Отчёт не собрался: ${(err as Error).message}`;
    }
    reporting = false;
  }

  /** Проба движка правил : запуск и сборка персонажа до 5 уровня с замером. Итог уходит в отчёте. */
  async function runEngine(): Promise<void> {
    engineProbing = true;
    engineProbe = await runEngineProbe();
    engineProbing = false;
    log.add(engineProbe.ok ? 'info' : 'error', engineProbe.ok ? `Проба движка: запуск ${engineProbe.bootMs} мс, персонаж до 5 уровня ${engineProbe.buildMs} мс, память ${engineProbe.heapMb ?? '?'} МБ` : `Проба движка не прошла: ${engineProbe.error}`);
  }

  const time = (stamp: number): string => new Date(stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const STATUS: Record<string, string> = { idle: 'не подключено', connecting: 'подключаюсь…', online: 'на связи', offline: 'нет связи — пробую снова', rejected: 'подключение отклонено' };
  const builtAt = (iso: string | undefined): string => (iso ? new Date(iso).toLocaleDateString('ru-RU') : '—');
</script>

<div class="link">
  <Panel title="Ложа">
    <dl class="facts">
      <dt>Состояние</dt>
      <dd class:good={connection.status === 'online'} class:bad={connection.status !== 'online'}>{STATUS[connection.status]}</dd>
      <dt>Ноутбук</dt>
      <dd>{connection.lodgeName || '—'}</dd>
      <dt>Адрес</dt>
      <dd>{connection.host || '—'}</dd>
      <dt>Задержка</dt>
      <dd>{connection.latencyMs === null ? '—' : `${connection.latencyMs} мс`}</dd>
      <dt>Кампания</dt>
      <dd>{game.binding?.campaign?.name ?? '—'}</dd>
      <dt>Персонаж</dt>
      <dd>{game.binding?.actor?.name ?? 'Ведущий ещё не выбрал'}</dd>
    </dl>
    {#if connection.activity}<p class="dim">{connection.activity}</p>{/if}
    {#if connection.message}<p class="error">{connection.message}</p>{/if}
    {#if connection.status === 'offline'}
      <p class="dim">
        Не подключается? 1) Телефон и ноутбук в одной сети Wi-Fi? 2) На ноутбуке открыта Ложа? 3) На экране «Связь» Ложи — подсказки по сети.
        Проверка: открой в браузере телефона адрес Ложи с экрана Ведущего — должна появиться надпись «Ложа на связи».
      </p>
    {/if}
  </Panel>

  <Panel title="Камера карты">
    <p class="dim">Превращает телефон в камеру над игровым столом. Распознавание меток, сетки и жетонов идёт на ноутбуке в Ложе — телефон только передаёт картинку по Wi-Fi.</p>
    <button
      class="wide probe"
      class:primary={connection.status === 'online'}
      disabled={connection.status !== 'online'}
      onclick={() => (cameraOpen = true)}
    >
      Режим камеры карты
    </button>
    {#if connection.status !== 'online'}
      <p class="dim small">Сначала подключись к Ложе по Wi-Fi.</p>
    {/if}
  </Panel>

  <Panel title="Работа в фоне">
    {#if !isNative}
      <p class="dim">Работает только на телефоне.</p>
    {:else}
      <div class="setting">
        <span>Служба связи {background.running ? 'работает' : 'не запущена'}<span class="dim small">Держит связь при свёрнутом приложении и выключенном экране.</span></span>
      </div>
      <div class="setting">
        <span>Уведомления<span class="dim small">«Твой ход», когда приложение свёрнуто.</span></span>
        {#if notificationsOk}<span class="good">включены</span>{:else}<button onclick={askNotifications}>Разрешить</button>{/if}
      </div>
      <div class="setting">
        <span>Без ограничений по батарее<span class="dim small">Иначе некоторые телефоны (Xiaomi, Huawei) рвут связь при выключенном экране.</span></span>
        {#if batteryOk}<span class="good">да</span>{:else}<button onclick={() => void permissions.requestBattery()}>Разрешить</button>{/if}
      </div>
    {/if}
    <p class="dim small">Вибрация, автобросок и оповещения о ходе теперь в настройках (⚙ вверху экрана).</p>
  </Panel>

  <Panel title="Правки листа">
    <p class="dim">Всё, что ты меняешь на листе и в «Героях» (ячейки, фокус, героизм, здоровье, вещи, эффекты, сборку), меняет персонажа и у Ведущего. Без связи правки ложатся в твою копию; при встрече копии сверятся, и если они разошлись, Ведущий выберет версию.</p>
  </Panel>

  <Panel title="Данные правил">
    {#if !isNative}
      <p class="dim">Вшиты в приложение на телефоне; в браузере их нет.</p>
    {:else}
      <dl class="facts">
        <dt>Состояние</dt>
        <dd>{library.state === 'ready' ? 'готовы' : library.state === 'preparing' ? 'распаковываются' : library.state === 'updating' ? 'обновляются' : library.state === 'error' ? 'ошибка' : '—'}</dd>
        <dt>Собраны</dt>
        <dd>{builtAt(library.version?.builtAt)}</dd>
        <dt>PF2e / перевод</dt>
        <dd>{library.version ? `${library.version.pf2e} / ${library.version.translation}` : '—'}</dd>
        <dt>Записей</dt>
        <dd>{library.documents || '—'}</dd>
      </dl>
      {#if library.note}<p class="dim">{library.note}</p>{/if}
      {#if library.error}<p class="error">{library.error}</p>{/if}
    {/if}
  </Panel>

  <Panel title="Диагностический отчёт">
    <button class="wide" onclick={sendReport} disabled={reporting}>{reporting ? 'Собираю…' : 'Отправить отчёт Ведущему'}</button>
    {#if reportError}
      <p class="error note">{reportError}</p>
    {:else if connection.reportStatus === 'delivered'}
      <p class="good note">Отчёт доставлен на ноутбук в {time(connection.reportDeliveredAt)}.</p>
    {:else if connection.reportStatus === 'sent'}
      <p class="dim">Отправлен, жду подтверждения от Ложи…</p>
    {:else if connection.reportStatus === 'queued'}
      <p class="dim">Нет связи с Ложей. Отчёт уйдёт сам, как только связь появится.</p>
    {:else}
      <p class="dim">Замеры и журнал приложения уходят на ноутбук Ведущего — вместо снимков экрана.</p>
    {/if}
    {#if rules.available}
      <button class="wide probe" onclick={runEngine} disabled={engineProbing}>{engineProbing ? 'Собираю пробного персонажа…' : 'Проба движка правил'}</button>
      {#if engineProbe}
        {#if engineProbe.ok}
          <p class="dim">Движок работает: запуск {engineProbe.bootMs ? `${engineProbe.bootMs} мс` : 'уже был'}, персонаж до 5 уровня — {engineProbe.buildMs} мс, самый долгий шаг — {engineProbe.worst?.label} ({engineProbe.worst?.ms} мс){engineProbe.heapMb ? `, память ${engineProbe.heapMb} МБ` : ''}. Теперь нажми «Отправить отчёт Ведущему».</p>
        {:else}
          <p class="error note">Проба не прошла: {engineProbe.error}. Нажми «Отправить отчёт Ведущему».</p>
        {/if}
      {:else if !engineProbing}
        <p class="dim">Собирает пробного персонажа и замеряет, как быстро телефон считает правила. Занимает несколько секунд.</p>
      {/if}
    {/if}
  </Panel>

  <Panel title="Отключиться">
    {#if confirmForget}
      <p>Телефон забудет Ложу. Чтобы подключиться снова, нужно будет отсканировать QR-код.</p>
      <div class="row">
        <button class="danger" onclick={() => ((confirmForget = false), connection.forget())}>Отключиться</button>
        <button onclick={() => (confirmForget = false)}>Отмена</button>
      </div>
    {:else}
      <button class="wide" onclick={() => (confirmForget = true)}>Отключиться от Ложи…</button>
    {/if}
  </Panel>

  <Panel title="О программе и лицензии">
    <p class="dim">Apache 2.0, уведомления Paizo, ORC, OGL 1.0a, шрифты Lora и DejaVu, SQLCipher и список сторонних компонентов — всё доступно без интернета.</p>
    <button class="wide probe" onclick={() => (licensesOpen = true)}>О программе и лицензии</button>
  </Panel>

  <p class="version">Путеискатель, версия {APP_VERSION}{readyMs !== null ? ` · запуск ${(readyMs / 1000).toFixed(2)} с` : ''}</p>
</div>

{#if cameraOpen}
  <MapCameraScreen onclose={() => (cameraOpen = false)} />
{/if}

{#if licensesOpen}
  <LicensesDialog appName="Путеискатель (Android)" version={APP_VERSION} onclose={() => (licensesOpen = false)} />
{/if}

<style>
  .link {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    padding: var(--gap);
  }

  .facts {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 6px 14px;
    margin: 0 0 6px;
  }

  .facts dt {
    color: var(--text-dim);
  }

  .facts dd {
    margin: 0;
    text-align: right;
  }

  .setting {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
  }

  .setting > span:first-child {
    display: flex;
    flex-direction: column;
  }

  .wide {
    width: 100%;
    padding: 12px;
  }

  .probe {
    margin-top: 10px;
  }

  .row {
    display: flex;
    gap: 8px;
  }

  .danger {
    color: var(--bad);
    border-color: var(--bad);
  }

  .good {
    color: var(--good);
  }

  .bad {
    color: var(--warn);
  }

  .error {
    color: var(--bad);
    margin: 6px 0 0;
  }

  .dim {
    color: var(--text-dim);
    margin: 6px 0 0;
  }

  .small {
    font-size: 12px;
  }

  .note {
    margin: 10px 0 0;
  }

  .version {
    text-align: center;
    color: var(--text-faint);
    font-size: 12px;
  }
</style>
