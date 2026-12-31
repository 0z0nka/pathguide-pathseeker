<script lang="ts">
  import { APP_VERSION } from '@lodge/core';
  import { LicensesDialog, Panel, StatusDot } from '@lodge/ui';
  import type { CameraDeviceView, LodgeState, PhoneDeviceView, SaveReportResult, UpdateState } from '../../shared/types';
  import MapCameraDialog from './MapCameraDialog.svelte';
  import MarkerGeneratorDialog from './MarkerGeneratorDialog.svelte';
  import UpdateDialog from './UpdateDialog.svelte';

  /**
   * Экран «Связь»: QR-код для телефонов, подсказки по сети, запомненные телефоны —
   * к какому персонажу привязан каждый, кнопка «Отключить», — и диагностические отчёты.
   */
  let lodge = $state<LodgeState | null>(null);
  let saved = $state<SaveReportResult | null>(null);
  let saving = $state(false);
  let checking = $state(false);
  let confirmForget = $state<string | null>(null);
  let message = $state('');
  let cameraDialogOpen = $state(false);
  let markerGenOpen = $state(false);
  let cameraDevices = $state<CameraDeviceView[]>([]);
  let updateState = $state<UpdateState | null>(null);
  let updateDialogOpen = $state(false);
  let licensesOpen = $state(false);

  $effect(() => {
    // Фигурные скобки важны: обработчик не должен ничего возвращать главному процессу.
    const stop = window.lodge.onState((next) => {
      lodge = next;
    });
    const stopCam = window.lodge.onCameraDevices((list) => {
      cameraDevices = list;
    });
    const stopUpd = window.lodge.onUpdates((next) => {
      updateState = next;
    });
    void window.lodge.updatesGet().then((first) => {
      updateState = first;
    });
    void window.lodge.cameraDevices().then((list) => {
      cameraDevices = list;
    });
    void window.lodge.getState().then((first) => {
      lodge = first;
      // Экран нарисован — сообщаем главному процессу, чтобы он засёк время запуска.
      requestAnimationFrame(() => window.lodge.rendererReady());
    });
    return () => {
      stop();
      stopCam();
      stopUpd();
    };
  });

  async function saveReport(): Promise<void> {
    saving = true;
    saved = await window.lodge.saveReport();
    saving = false;
  }

  async function checkNetwork(): Promise<void> {
    checking = true;
    await window.lodge.networkCheck();
    checking = false;
  }

  async function bind(phone: PhoneDeviceView, actorId: string): Promise<void> {
    const result = await window.lodge.phoneBind(phone.id, actorId || null);
    message = result.ok ? '' : (result.error ?? 'Не получилось');
  }

  async function forget(phone: PhoneDeviceView): Promise<void> {
    confirmForget = null;
    const result = await window.lodge.phoneForget(phone.id);
    message = result.ok ? `«${phone.name}» отключён. Чтобы подключиться снова, на нём нужно отсканировать QR-код.` : (result.error ?? 'Не получилось');
  }

  const time = (stamp: number): string => new Date(stamp).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const when = (stamp: number): string => {
    if (!stamp) return 'ещё не был на связи';
    const date = new Date(stamp);
    const today = new Date();
    return date.toDateString() === today.toDateString() ? `был в ${time(stamp)}` : `был ${date.toLocaleDateString('ru-RU')} в ${time(stamp)}`;
  };
  const onlineCount = $derived(lodge?.phones.filter((phone) => phone.online).length ?? 0);
  const HINT_MARK: Record<string, string> = { ok: '✓', info: 'ⓘ', warn: '⚠', bad: '✕' };
  const updateStatusText = $derived.by(() => {
    if (!updateState) return '';
    if (updateState.checking) return 'Проверяю наличие свежей версии…';
    if (updateState.available) return `Доступно обновление v${updateState.available.version}`;
    if (updateState.manualStatus === 'up-to-date') return 'У вас установлена последняя версия.';
    if (updateState.manualStatus === 'no-releases') return 'На странице проекта пока нет опубликованных выпусков.';
    if (updateState.manualStatus === 'offline') return 'Не удалось проверить обновления (нет связи с GitHub).';
    return '';
  });
</script>

<div class="shell">
  {#if lodge}
    <main>
      <div class="column">
        <Panel title="Подключение телефонов">
          {#if lodge.serverError}
            <p class="error">{lodge.serverError}</p>
          {:else if lodge.hosts.length === 0}
            <p class="error">Ноутбук не подключён к сети. Подключись к Wi-Fi или точке доступа телефона.</p>
          {:else}
            <div class="pairing">
              <div class="qr">{@html lodge.qrSvg}</div>
              <div class="pairing-text">
                <div class="label">Код сессии</div>
                <div class="code">{lodge.code}</div>
                <button onclick={() => window.lodge.newCode()} title="Старый код перестанет подходить новым телефонам. Запомненные телефоны подключаются и без кода">Новый код</button>
                <div class="label">Адрес для ручного ввода</div>
                {#each lodge.hosts as host (host)}
                  <div class="address">{host}:{lodge.port}</div>
                {/each}
              </div>
            </div>
            <p class="dim note">Телефон сканирует QR-код один раз — дальше Ложа его помнит, и он подключается сам.</p>
          {/if}
        </Panel>

        <Panel title="Камера карты и проверка меток">
          <p class="dim">
            Проверяет распечатанные уголки, 16-сегментные жетоны, наклейки на белых обводках (2×2, 3×3, 4×4) и цветные подложки минек прямо с телефона или по фото с диска.
          </p>
          <div class="row">
            <button class="primary" onclick={() => (cameraDialogOpen = true)}>
              {cameraDevices.length > 0 ? `Открыть камеру (на связи: ${cameraDevices.length})` : 'Открыть проверку камеры и меток'}
            </button>
            <button onclick={() => (markerGenOpen = true)}>Генератор меток PDF…</button>
          </div>
          {#if cameraDevices.length > 0}
            <p class="dim small">Активные камеры: {cameraDevices.map((d) => d.deviceName).join(', ')}.</p>
          {/if}
        </Panel>

        <Panel title="Проверка сети">
          <ul class="hints">
            {#each lodge.network.hints as hint, i (i)}
              <li class="hint {hint.level}">
                <span class="mark">{HINT_MARK[hint.level]}</span>
                <span>
                  {hint.text}
                  {#if hint.fix}<span class="fix">{hint.fix}</span>{/if}
                </span>
              </li>
            {:else}
              <li class="dim">Проверяю…</li>
            {/each}
          </ul>
          <button onclick={checkNetwork} disabled={checking}>{checking ? 'Проверяю…' : 'Проверить ещё раз'}</button>
        </Panel>

        <Panel title="Обновления программы">
          <p class="dim note" style="margin-top:0">Текущая версия «Ложи Путеводителя»: <strong>v{APP_VERSION}</strong>.</p>
          <label class="upd-check">
            <input
              type="checkbox"
              checked={updateState?.autoCheck ?? true}
              onchange={(e) => void window.lodge.updatesSetAuto(e.currentTarget.checked)}
            />
            <span>Проверять обновления при запуске</span>
          </label>
          <div class="row">
            <button disabled={updateState?.checking} onclick={() => void window.lodge.updatesCheck()}>
              {updateState?.checking ? 'Проверяю…' : 'Проверить обновления'}
            </button>
            {#if updateState?.available}
              <button class="primary" onclick={() => (updateDialogOpen = true)}>
                Показать обновление v{updateState.available.version}
              </button>
            {/if}
            <button onclick={() => (licensesOpen = true)}>О программе и лицензии</button>
          </div>
          {#if updateStatusText}
            <p class="dim note">{updateStatusText}</p>
          {/if}
        </Panel>
      </div>

      <div class="column">
        <Panel title="Телефоны игроков · на связи {onlineCount} из {lodge.phones.length}">
          {#if message}<p class="message">{message} <button class="plain" onclick={() => (message = '')}>скрыть</button></p>{/if}
          {#if !lodge.campaignName}
            <p class="dim">Открой кампанию — тогда здесь можно выбрать, чей лист показывает каждый телефон.</p>
          {:else}
            <p class="dim">Кампания «{lodge.campaignName}». Привязка своя в каждой кампании.</p>
          {/if}
          {#if lodge.phones.length === 0}
            <p class="dim">Пока ни одного. Открой Путеискатель на телефоне и отсканируй QR-код слева.</p>
          {:else}
            <table class="phones">
              <tbody>
                {#each lodge.phones as phone (phone.id)}
                  <tr class:offline={!phone.online}>
                    <td class="who">
                      <StatusDot state={phone.online ? 'ok' : 'off'} label={phone.name} />
                      <div class="dim small">
                        {phone.online && phone.since ? `на связи с ${time(phone.since)}` : when(phone.lastSeenAt)} · {phone.address || '—'}{phone.appVersion ? ` · версия ${phone.appVersion}` : ''}
                      </div>
                    </td>
                    <td class="bind">
                      <select value={phone.actorId ?? ''} disabled={!lodge.campaignName} onchange={(event) => void bind(phone, event.currentTarget.value)} title="Чей лист показывает этот телефон">
                        <option value="">— никого не показывает —</option>
                        {#each lodge.characters as character (character.id)}
                          <option value={character.id}>{character.name}</option>
                        {/each}
                      </select>
                    </td>
                    <td class="actions">
                      {#if confirmForget === phone.id}
                        <span class="confirm">
                          Отключить? Ему придётся снова сканировать QR-код.
                          <button class="danger" onclick={() => void forget(phone)}>Да</button>
                          <button onclick={() => (confirmForget = null)}>Нет</button>
                        </span>
                      {:else}
                        <button onclick={() => (confirmForget = phone.id)} title="Оборвать связь и забыть телефон">Отключить</button>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </Panel>

        <details class="dev-details">
          <summary>Диагностика и отчёт об ошибке</summary>
          <div class="dev-body">
            <Panel title="Диагностический отчёт">
              <p class="dim">Замеры, состояние сети и журнал событий записываются в текстовый файл для разбора ошибок. Внимание: файл содержит имя компьютера, название кампании, код сессии, адреса домашней сети и имена телефонов и персонажей — проверьте его перед публикацией.</p>
              <div class="row">
                <button class="primary" onclick={saveReport} disabled={saving}>
                  {saving ? 'Сохраняю…' : 'Сохранить отчёт'}
                </button>
                <button onclick={() => window.lodge.openReports()}>Открыть папку</button>
              </div>
              {#if saved}
                {#if saved.ok}
                  <p class="saved">Сохранено: <span class="address">{saved.file}</span></p>
                {:else}
                  <p class="error">Не сохранилось: {saved.error}</p>
                {/if}
              {/if}
              <div class="label">Отчёты с телефонов</div>
              {#if lodge.receivedReports.length === 0}
                <p class="dim">Пока нет. На телефоне: вкладка «Связь» → «Отправить отчёт Ведущему».</p>
              {:else}
                <ul class="devices">
                  {#each lodge.receivedReports as report (report.file)}
                    <li>
                      <span>{report.device}</span>
                      <span class="dim">получен в {time(report.at)}</span>
                    </li>
                  {/each}
                </ul>
              {/if}
              <p class="dim folder">Папка: <span class="address">{lodge.reportsDir}</span></p>
            </Panel>

            <Panel title="Замеры">
              <dl class="metrics">
                <dt>От запуска до готового окна</dt>
                <dd>{lodge.metrics.startupMs === null ? '…' : `${(lodge.metrics.startupMs / 1000).toFixed(2)} с`}</dd>
                <dt>Память всех процессов</dt>
                <dd>{lodge.metrics.memoryMb} МБ</dd>
              </dl>
            </Panel>
          </div>
        </details>
      </div>
    </main>
  {:else}
    <p class="dim loading">Запуск…</p>
  {/if}
</div>

{#if cameraDialogOpen}
  <MapCameraDialog onopenmarkergen={() => { cameraDialogOpen = false; markerGenOpen = true; }} onclose={() => (cameraDialogOpen = false)} />
{/if}

{#if markerGenOpen}
  <MarkerGeneratorDialog onclose={() => (markerGenOpen = false)} />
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

{#if licensesOpen}
  <LicensesDialog
    appName="Ложа Путеводителя (Windows)"
    version={APP_VERSION}
    onopenurl={(url) => void window.lodge.openProjectUrl(url)}
    onclose={() => (licensesOpen = false)}
  />
{/if}

<style>
  .shell {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  main {
    flex: 1;
    display: grid;
    grid-template-columns: minmax(380px, 460px) 1fr;
    gap: var(--gap);
    padding: var(--gap);
    overflow: auto;
    align-items: start;
  }

  .column {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
  }

  .pairing {
    display: flex;
    gap: 16px;
    align-items: flex-start;
  }

  .qr {
    width: 220px;
    height: 220px;
    flex: none;
    border: 3px solid var(--gold);
    border-radius: var(--radius);
    overflow: hidden;
    background: #ece6d6;
  }

  .qr :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }

  .pairing-text {
    display: flex;
    flex-direction: column;
    gap: 6px;
    align-items: flex-start;
  }

  .label {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--text-faint);
    margin-top: 6px;
  }

  .code {
    font-family: var(--font-head);
    font-size: 44px;
    line-height: 1;
    letter-spacing: 0.12em;
    color: var(--gold-bright);
  }

  .address {
    font-family: var(--font-mono);
    font-size: 15px;
  }

  .note {
    margin: 10px 0 0;
  }

  .upd-check {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    cursor: pointer;
    color: var(--text);
  }

  .upd-check input {
    accent-color: var(--gold);
  }

  .hints {
    list-style: none;
    margin: 0 0 10px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .hint {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    line-height: 1.35;
  }

  .hint .mark {
    flex: none;
    width: 18px;
    text-align: center;
    font-weight: bold;
  }

  .hint.ok .mark {
    color: var(--good);
  }

  .hint.info .mark {
    color: var(--gold);
  }

  .hint.warn .mark {
    color: var(--gold-bright);
  }

  .hint.bad .mark {
    color: var(--bad);
  }

  .fix {
    display: block;
    color: var(--text-dim);
    font-size: 13px;
    margin-top: 2px;
  }

  .phones {
    width: 100%;
    border-collapse: collapse;
  }

  .phones td {
    padding: 8px 6px;
    border-bottom: 1px solid var(--line);
    vertical-align: middle;
  }

  .phones tr.offline .who {
    opacity: 0.7;
  }

  .phones .bind select {
    width: 100%;
    max-width: 260px;
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    padding: 6px 8px;
  }

  .phones .bind select:disabled {
    opacity: 0.5;
  }

  .phones .actions {
    text-align: right;
    white-space: nowrap;
  }

  .confirm {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    white-space: normal;
    font-size: 13px;
  }

  .danger {
    color: var(--bad);
    border-color: var(--bad);
  }

  .message {
    color: var(--gold-bright);
    margin: 0 0 8px;
  }

  .small {
    font-size: 12px;
    margin: 2px 0 0 18px;
  }

  .devices {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .devices li {
    display: flex;
    justify-content: space-between;
    gap: 12px;
  }

  .metrics {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 4px 16px;
    margin: 0;
  }

  .metrics dt {
    color: var(--text-dim);
  }

  .metrics dd {
    margin: 0;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .dim {
    color: var(--text-dim);
    margin: 0 0 8px;
  }

  .row {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .row button {
    margin-bottom: 12px;
  }

  .saved {
    margin: 0 0 4px;
    color: var(--good);
    overflow-wrap: anywhere;
  }

  .saved .address,
  .folder .address {
    font-size: 13px;
    color: var(--text);
  }

  .folder {
    margin: 10px 0 0;
    font-size: 13px;
    overflow-wrap: anywhere;
  }

  .error {
    color: var(--bad);
    margin: 0;
  }

  .loading {
    padding: 24px;
  }

  .dev-details {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .dev-details summary {
    padding: 9px 12px;
    font-size: 13px;
    color: var(--text-dim);
    cursor: pointer;
    user-select: none;
  }

  .dev-details summary:hover {
    color: var(--text);
  }

  .dev-body {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    padding: 0 var(--gap) var(--gap);
  }
</style>
