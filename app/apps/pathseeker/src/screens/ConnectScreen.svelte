<script lang="ts">
  import { APP_VERSION } from '@lodge/core/version';
  import { decodePairing, DEFAULT_PORT, isIPv4 } from '@lodge/sync';
  import { backStack, Panel } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { log } from '../lib/diagnostics';
  import { startScanner, type Scanner } from '../lib/scanner';

  /** Первое подключение к Ложе: QR-код с экрана Ведущего или адрес и код вручную. */
  interface Props {
    readyMs?: number | null;
  }

  let { readyMs = null }: Props = $props();

  let scanning = $state(false);
  let scanError = $state('');
  let video = $state<HTMLVideoElement | null>(null);
  let scanner: Scanner | null = null;

  // «Назад» во время съёмки QR-кода закрывает камеру, а не приложение.
  $effect(() => {
    if (!scanning) return;
    return backStack.push(() => (scanning = false));
  });

  let manualAddress = $state('');
  let manualCode = $state('');
  let manualError = $state('');

  // Сканер запускается, когда на экране появился элемент с картинкой камеры.
  $effect(() => {
    if (!scanning || !video) return;
    let cancelled = false;
    startScanner(video, (text) => {
      const pairing = decodePairing(text);
      if (!pairing) return false; // чужой QR-код — продолжаем искать
      scanning = false;
      void connection.connect(pairing);
      return true;
    })
      .then((started) => {
        if (cancelled) started.stop();
        else scanner = started;
      })
      .catch((err: Error) => {
        log.add('error', `Сканер: ${err.message}`);
        scanError = err.message;
        scanning = false;
      });
    return () => {
      cancelled = true;
      scanner?.stop();
      scanner = null;
    };
  });

  function openScanner(): void {
    scanError = '';
    scanning = true;
  }

  function connectManually(): void {
    manualError = '';
    const [host = '', portText] = manualAddress.trim().split(':');
    const port = portText ? Number(portText) : DEFAULT_PORT;
    if (!isIPv4(host) || !Number.isInteger(port)) {
      manualError = 'Укажите адрес и порт с экрана «Связь» в Ложе (формат: IP-адрес:порт)';
      return;
    }
    if (!/^\d{4,8}$/.test(manualCode.trim())) {
      manualError = 'Код сессии — цифры с экрана Ведущего.';
      return;
    }
    void connection.connect({ hosts: [host], port, code: manualCode.trim() });
  }
</script>

<div class="connect">
  {#if scanning}
    <Panel title="Наведи камеру на QR-код">
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={video} class="camera" muted playsinline></video>
      <button class="wide" onclick={() => (scanning = false)}>Отмена</button>
    </Panel>
  {:else}
    <Panel title="Подключение к Ложе">
      {#if connection.message}<p class="error">{connection.message}</p>{/if}
      {#if scanError}<p class="error">{scanError}</p>{/if}
      <button class="primary wide" onclick={openScanner}>Сканировать QR-код</button>
      <p class="dim">QR-код — на экране Ведущего, вкладка «Связь». Телефон и ноутбук должны быть в одной сети Wi-Fi. Сканировать нужно один раз: дальше телефон подключается сам.</p>
    </Panel>

    <Panel title="Или введи вручную">
      <label>
        Адрес
        <input bind:value={manualAddress} placeholder="IP-адрес:47600" inputmode="decimal" autocomplete="off" />
      </label>
      <label>
        Код сессии
        <input bind:value={manualCode} placeholder="0000" inputmode="numeric" autocomplete="off" maxlength="8" />
      </label>
      {#if manualError}<p class="error">{manualError}</p>{/if}
      <button class="wide" onclick={connectManually}>Подключиться</button>
    </Panel>
  {/if}

  <p class="version">Путеискатель, версия {APP_VERSION}{readyMs !== null ? ` · запуск ${(readyMs / 1000).toFixed(2)} с` : ''}</p>
</div>

<style>
  .connect {
    display: flex;
    flex-direction: column;
    gap: var(--gap);
    padding: var(--gap);
  }

  .camera {
    display: block;
    width: 100%;
    aspect-ratio: 3 / 4;
    object-fit: cover;
    background: #000;
    border: 2px solid var(--gold);
    border-radius: var(--radius);
    margin-bottom: 12px;
  }

  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-bottom: 10px;
    color: var(--text-dim);
    font-size: 13px;
  }

  label input {
    font-size: 18px;
    padding: 12px;
  }

  .wide {
    width: 100%;
    padding: 14px;
    font-size: 17px;
  }

  .dim {
    color: var(--text-dim);
    margin: 10px 0 0;
  }

  .error {
    color: var(--bad);
    margin: 0 0 10px;
  }

  .version {
    text-align: center;
    color: var(--text-faint);
    font-size: 12px;
  }
</style>
