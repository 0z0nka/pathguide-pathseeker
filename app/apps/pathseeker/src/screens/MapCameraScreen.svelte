<script lang="ts">
  import { backStack } from '@lodge/ui';
  import type { CameraStreamMode } from '@lodge/sync';
  import { connection } from '../lib/connection.svelte';
  import { buzz } from '../lib/device';
  import { keepScreenOn } from '../lib/native';

  /**
   * Лёгкий режим «Камера карты»: телефон НЕ нагружается распознаванием —
   * просто передаёт JPEG-кадры с задней камеры по Wi-Fi в Ложу.
   * Стартует на «Паузе», чтобы спокойно навести и приблизить карту пальцами.
   */
  interface Props {
    onclose: () => void;
  }

  let { onclose }: Props = $props();

  let videoEl = $state<HTMLVideoElement | null>(null);
  let videoBoxEl = $state<HTMLDivElement | null>(null);
  let stageEl = $state<HTMLDivElement | null>(null);
  let mode = $state<CameraStreamMode>('paused');
  let intervalMs = $state(1500);
  let maxSide = $state(1920);
  let dimScreen = $state(false);
  let error = $state('');
  let ready = $state(false);
  let sentCount = $state(0);
  let lastSize = $state('');
  let videoAspect = $state(16 / 9);
  let flash = $state(false);

  // Модель зума и сдвига в координатах незуммированного сенсора [0..1]×[0..1]
  let zoom = $state(1);
  let centerX = $state(0.5);
  let centerY = $state(0.5);
  let hwZoomMin = $state(1);
  let hwZoomMax = $state(1);
  let appliedHwZoom = $state(1);

  let seq = 0;
  let stream: MediaStream | null = null;
  let videoTrack: MediaStreamTrack | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let wakeLock: { release(): Promise<void> } | null = null;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let hwZoomBusy = false;
  let pendingHwZoom: number | null = null;

  // Относительная область внутри текущего видеокадра (уже приближенного аппаратно в appliedHwZoom раз).
  // Одна и та же формула используется и для CSS transform превью, и для вырезки отправляемого JPEG.
  const crop = $derived.by(() => {
    const relW = Math.min(1, Math.max(0.05, appliedHwZoom / Math.max(1, zoom)));
    const half = relW * 0.5;
    const relCx = Math.max(half, Math.min(1 - half, 0.5 + (centerX - 0.5) * appliedHwZoom));
    const relCy = Math.max(half, Math.min(1 - half, 0.5 + (centerY - 0.5) * appliedHwZoom));
    return { relW, relCx, relCy };
  });

  const maxZoom = $derived(hwZoomMax > 1 ? Math.max(4, Math.min(8, hwZoomMax)) : 4);

  function clampView(z: number, cx: number, cy: number): { z: number; cx: number; cy: number } {
    const nz = Math.max(1, Math.min(maxZoom, z));
    const half = 0.5 / nz;
    const ncx = Math.max(half, Math.min(1 - half, cx));
    const ncy = Math.max(half, Math.min(1 - half, cy));
    return { z: nz, cx: ncx, cy: ncy };
  }

  function targetHwZoomFor(z: number, cx: number, cy: number): number {
    if (hwZoomMax <= 1 || hwZoomMax <= hwZoomMin) return 1;
    const half = 0.5 / Math.max(1, z);
    const reach = Math.max(Math.abs(cx - 0.5) + half, Math.abs(cy - 0.5) + half);
    const raw = 0.5 / Math.max(0.05, reach);
    return Math.max(hwZoomMin, Math.min(hwZoomMax, raw));
  }

  async function applyHwZoom(nextTarget: number): Promise<void> {
    if (!videoTrack || hwZoomMax <= 1 || hwZoomMax <= hwZoomMin) return;
    if (Math.abs(nextTarget - appliedHwZoom) < 0.04) return;
    if (hwZoomBusy) {
      pendingHwZoom = nextTarget;
      return;
    }
    hwZoomBusy = true;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ zoom: nextTarget } as MediaTrackConstraintSet],
      });
      appliedHwZoom = nextTarget;
    } catch {
      // На части устройств аппаратный зум может отклоняться — остаётся программный кроп.
    } finally {
      hwZoomBusy = false;
      if (pendingHwZoom !== null) {
        const queued = pendingHwZoom;
        pendingHwZoom = null;
        if (Math.abs(queued - appliedHwZoom) >= 0.04) {
          void applyHwZoom(queued);
        }
      }
    }
  }

  function resetZoom(ev?: Event): void {
    ev?.stopPropagation();
    zoom = 1;
    centerX = 0.5;
    centerY = 0.5;
    void applyHwZoom(hwZoomMin > 0 ? hwZoomMin : 1);
  }

  // Жесты: 2 пальца — зум + лёгкий сдвиг за средней точкой; 1 палец — сдвиг приближённой области
  let gestureMode: 'none' | 'pan' | 'pinch' = 'none';
  let panStartX = 0;
  let panStartY = 0;
  let panStartCx = 0.5;
  let panStartCy = 0.5;
  let pinchStartDist = 1;
  let pinchStartZoom = 1;
  let pinchStartMidX = 0;
  let pinchStartMidY = 0;
  let pinchStartCx = 0.5;
  let pinchStartCy = 0.5;

  function boxMetrics(): { w: number; h: number } {
    const rect = videoBoxEl?.getBoundingClientRect() ?? stageEl?.getBoundingClientRect();
    return { w: Math.max(1, rect?.width ?? 1), h: Math.max(1, rect?.height ?? 1) };
  }

  function anchorPinch(touches: TouchList): void {
    const t0 = touches[0]!;
    const t1 = touches[1]!;
    gestureMode = 'pinch';
    pinchStartDist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
    pinchStartZoom = zoom;
    pinchStartMidX = (t0.clientX + t1.clientX) * 0.5;
    pinchStartMidY = (t0.clientY + t1.clientY) * 0.5;
    pinchStartCx = centerX;
    pinchStartCy = centerY;
  }

  function anchorPan(touches: TouchList): void {
    const t0 = touches[0]!;
    gestureMode = 'pan';
    panStartX = t0.clientX;
    panStartY = t0.clientY;
    panStartCx = centerX;
    panStartCy = centerY;
  }

  function onStageTouchStart(e: TouchEvent): void {
    if (!ready || dimScreen) return;
    if ((e.target as HTMLElement | null)?.closest('.zoom-pill')) return;
    if (e.touches.length >= 2) {
      e.preventDefault();
      anchorPinch(e.touches);
    } else if (e.touches.length === 1 && zoom > 1.01) {
      e.preventDefault();
      anchorPan(e.touches);
    }
  }

  function onStageTouchMove(e: TouchEvent): void {
    if (!ready || dimScreen) return;
    if (e.touches.length >= 2) {
      if (gestureMode !== 'pinch') {
        anchorPinch(e.touches);
        return;
      }
      e.preventDefault();
      const t0 = e.touches[0]!;
      const t1 = e.touches[1]!;
      const dist = Math.max(10, Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY));
      const midX = (t0.clientX + t1.clientX) * 0.5;
      const midY = (t0.clientY + t1.clientY) * 0.5;
      const { w, h } = boxMetrics();
      const rawZoom = pinchStartZoom * (dist / pinchStartDist);
      const nextZoom = Math.max(1, Math.min(maxZoom, rawZoom));
      const dx = (midX - pinchStartMidX) / (w * nextZoom);
      const dy = (midY - pinchStartMidY) / (h * nextZoom);
      const clamped = clampView(nextZoom, pinchStartCx - dx, pinchStartCy - dy);
      zoom = clamped.z;
      centerX = clamped.cx;
      centerY = clamped.cy;
      // Если пользователь отдалился или сдвинулся за границы текущего аппаратного зума — расширяем его сразу.
      const neededHw = targetHwZoomFor(zoom, centerX, centerY);
      if (neededHw < appliedHwZoom - 0.04) {
        void applyHwZoom(neededHw);
      }
      return;
    }

    if (e.touches.length === 1 && zoom > 1.01) {
      if (gestureMode !== 'pan') {
        anchorPan(e.touches);
        return;
      }
      e.preventDefault();
      const t0 = e.touches[0]!;
      const { w, h } = boxMetrics();
      const dx = (t0.clientX - panStartX) / (w * zoom);
      const dy = (t0.clientY - panStartY) / (h * zoom);
      const clamped = clampView(zoom, panStartCx - dx, panStartCy - dy);
      centerX = clamped.cx;
      centerY = clamped.cy;
      const reach = Math.max(Math.abs(centerX - 0.5) + 0.5 / zoom, Math.abs(centerY - 0.5) + 0.5 / zoom);
      if (reach > 0.5 / appliedHwZoom + 0.005) {
        void applyHwZoom(targetHwZoomFor(zoom, centerX, centerY));
      }
    }
  }

  function onStageTouchEnd(e: TouchEvent): void {
    if (e.touches.length >= 2) {
      anchorPinch(e.touches);
      return;
    }
    if (e.touches.length === 1 && zoom > 1.01) {
      anchorPan(e.touches);
      return;
    }
    gestureMode = 'none';
    if (ready && hwZoomMax > 1) {
      void applyHwZoom(targetHwZoomFor(zoom, centerX, centerY));
    }
  }

  function captureAndSend(opts?: { forceMaxSide?: number; quality?: number }): boolean {
    if (!videoEl || !ready || videoEl.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || videoEl.videoWidth <= 0) {
      return false;
    }
    if (!canvas) {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d');
    }
    if (!ctx) return false;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const { relW, relCx, relCy } = crop;
    const sw = Math.max(1, vw * relW);
    const sh = Math.max(1, vh * relW);
    const sx = Math.max(0, Math.min(vw - sw, (relCx - relW * 0.5) * vw));
    const sy = Math.max(0, Math.min(vh - sh, (relCy - relW * 0.5) * vh));

    const limit = opts?.forceMaxSide ?? maxSide;
    const scale = Math.min(1.5, limit / Math.max(sw, sh));
    const tw = Math.max(1, Math.min(limit, Math.round(sw * scale)));
    const th = Math.max(1, Math.min(limit, Math.round(sh * scale)));
    canvas.width = tw;
    canvas.height = th;
    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, tw, th);
    const quality = opts?.quality ?? 0.88;
    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const ok = connection.sendCameraFrame({
      seq: ++seq,
      at: Date.now(),
      width: tw,
      height: th,
      dataUrl,
    });
    if (ok) {
      sentCount++;
      lastSize = `${tw}×${th}`;
    }
    return ok;
  }

  function restartTimer(): void {
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (mode !== 'capture') return;
    const wait = Math.max(800, Math.min(10_000, intervalMs));
    timer = setInterval(() => {
      if (connection.status === 'online') captureAndSend();
    }, wait);
  }

  function applyControl(nextMode: CameraStreamMode, nextInterval?: number, nextMaxSide?: number, requestShot?: boolean): void {
    const wasMode = mode;
    mode = nextMode === 'capture' ? 'capture' : 'paused';
    if (typeof nextInterval === 'number' && Number.isFinite(nextInterval)) {
      intervalMs = nextInterval;
    } else {
      intervalMs = 1500;
    }
    if (typeof nextMaxSide === 'number' && Number.isFinite(nextMaxSide)) {
      maxSide = Math.max(640, Math.min(2560, Math.round(nextMaxSide)));
    } else {
      maxSide = 1920;
    }
    restartTimer();
    if (ready) {
      connection.sendCameraStatus({
        active: true,
        mode,
        width: videoEl?.videoWidth ?? 0,
        height: videoEl?.videoHeight ?? 0,
      });
    }
    // При переходе в «Захват» или явном запросе снимка сразу отправляем кадр, чтобы Ложа обновилась мгновенно.
    if ((requestShot || (mode === 'capture' && wasMode !== 'capture')) && ready && connection.status === 'online') {
      const ok = captureAndSend({ forceMaxSide: 1920, quality: 0.9 });
      if (ok && requestShot) {
        flash = true;
        setTimeout(() => (flash = false), 180);
      }
    }
  }

  function shootNow(): void {
    if (!ready) return;
    const ok = captureAndSend({ forceMaxSide: 1920, quality: 0.9 });
    if (ok) {
      buzz(50);
      flash = true;
      setTimeout(() => (flash = false), 180);
    }
  }

  function exitCamera(): void {
    connection.sendCameraStatus({ active: false });
    onclose();
  }

  $effect(() => backStack.push(() => exitCamera()));

  $effect(() => {
    const prev = connection.onCameraControl;
    connection.onCameraControl = (msg) => {
      const safeMode: CameraStreamMode = msg.mode === 'capture' ? 'capture' : 'paused';
      applyControl(safeMode, msg.intervalMs, msg.maxSide, msg.requestShot);
    };
    return () => {
      if (connection.onCameraControl !== prev) connection.onCameraControl = prev;
    };
  });

  // Обновляем статус в Ложе при переподключении телефона
  $effect(() => {
    void connection.session;
    if (connection.status === 'online' && ready) {
      connection.sendCameraStatus({
        active: true,
        mode,
        width: videoEl?.videoWidth ?? 0,
        height: videoEl?.videoHeight ?? 0,
      });
    }
  });

  $effect(() => {
    const v = videoEl;
    if (!v) return;
    let cancelled = false;

    const start = async (): Promise<void> => {
      if (!navigator.mediaDevices?.getUserMedia) {
        error = 'Камера недоступна в этом приложении.';
        connection.sendCameraStatus({ active: false, error });
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 2560 },
            height: { ideal: 1440 },
          },
        });
      } catch (err) {
        const name = (err as DOMException)?.name ?? 'Error';
        error =
          name === 'NotAllowedError'
            ? 'Нет разрешения на камеру. Разреши доступ к камере в настройках телефона.'
            : `Не удалось запустить камеру (${name}).`;
        connection.sendCameraStatus({ active: false, error });
        return;
      }
      if (cancelled) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
        return;
      }
      videoTrack = stream.getVideoTracks()[0] ?? null;
      try {
        const caps = videoTrack?.getCapabilities?.() as { zoom?: { min?: number; max?: number } } | undefined;
        if (caps?.zoom && typeof caps.zoom.max === 'number' && typeof caps.zoom.min === 'number' && caps.zoom.max > caps.zoom.min) {
          hwZoomMin = Math.max(1, caps.zoom.min);
          hwZoomMax = caps.zoom.max;
          appliedHwZoom = hwZoomMin;
        }
      } catch {
        // getCapabilities может быть недоступен в старых WebView
      }

      v.srcObject = stream;
      v.setAttribute('playsinline', 'true');
      await v.play();
      ready = true;
      if (v.videoWidth > 0 && v.videoHeight > 0) {
        videoAspect = v.videoWidth / v.videoHeight;
      }
      lastSize = `${v.videoWidth}×${v.videoHeight}`;
      // Запускаемся на «Паузе» — пользователь сначала спокойно наводит и приближает карту.
      connection.sendCameraStatus({
        active: true,
        mode,
        width: v.videoWidth,
        height: v.videoHeight,
      });
      restartTimer();
      void keepScreenOn(true);
      try {
        const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
        if (wl) wakeLock = await wl.request('screen');
      } catch {
        // Экран просто может гаснуть по настройкам системы
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      timer = null;
      connection.sendCameraStatus({ active: false });
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
      videoTrack = null;
      v.srcObject = null;
      void keepScreenOn(false);
      void wakeLock?.release().catch(() => undefined);
      wakeLock = null;
    };
  });

  const formatSec = (ms: number): string => (ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1).replace('.', ',');
  const formatZoom = (z: number): string => `${z.toFixed(1).replace('.', ',')}×`;
  const modeLabel = $derived(mode === 'capture' ? `Захват (1 кадр / ${formatSec(intervalMs)} с)` : 'Пауза');
</script>

<div class="cam-overlay" class:dimmed={dimScreen}>
  <div class="cam-top">
    <div class="status-pill">
      <span class="dot" class:ok={connection.status === 'online' && ready}></span>
      <span>{connection.status === 'online' ? `На связи с Ложей · ${modeLabel}` : 'Нет связи с Ложей…'}</span>
    </div>
    <div class="meta">
      {lastSize || 'запуск…'} · кадров: {sentCount}{#if !dimScreen && ready && zoom <= 1.02} · зум двумя пальцами{/if}
    </div>
  </div>

  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    bind:this={stageEl}
    class="stage"
    class:flash
    ontouchstart={onStageTouchStart}
    ontouchmove={onStageTouchMove}
    ontouchend={onStageTouchEnd}
    ontouchcancel={onStageTouchEnd}
  >
    <div
      bind:this={videoBoxEl}
      class="video-box"
      class:hidden={dimScreen}
      style:aspect-ratio={String(videoAspect)}
    >
      <!-- svelte-ignore a11y_media_has_caption -->
      <video
        bind:this={videoEl}
        class="preview"
        muted
        playsinline
        style:transform={`scale(${1 / crop.relW}) translate(${(0.5 - crop.relCx) * 100}%, ${(0.5 - crop.relCy) * 100}%)`}
      ></video>
    </div>

    {#if !dimScreen && ready && zoom > 1.02}
      <div class="zoom-pill" ontouchstart={(e) => e.stopPropagation()}>
        <span>{formatZoom(zoom)}</span>
        <button type="button" class="zoom-reset" onclick={resetZoom}>1×</button>
      </div>
    {/if}

    {#if error}
      <div class="err-box">{error}</div>
    {:else if dimScreen}
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="eco-box" onclick={() => (dimScreen = false)}>
        <p class="eco-title">{connection.status === 'online' ? 'На связи с Ложей' : 'Нет связи с Ложей'}</p>
        <p class="eco-sub">{modeLabel} · кадров: {sentCount}</p>
        <button class="btn" onclick={() => (dimScreen = false)}>Показать видео</button>
      </div>
    {/if}
  </div>

  <div class="controls">
    {#if !dimScreen}
      <div class="row">
        <button class="btn primary" disabled={!ready || connection.status !== 'online'} onclick={shootNow}>
          Снять кадр сейчас
        </button>
      </div>
      <div class="row">
        <button
          class="btn"
          class:active={mode === 'capture'}
          onclick={() => applyControl('capture', intervalMs, 1920)}
        >Раз в {formatSec(intervalMs)} с</button>
        <button
          class="btn"
          class:active={mode === 'paused'}
          onclick={() => applyControl('paused')}
        >Пауза</button>
        <button class="btn" onclick={() => (dimScreen = true)}>Затемнить</button>
      </div>
    {/if}
    <button class="btn exit" onclick={exitCamera}>Выйти из режима камеры</button>
  </div>
</div>

<style>
  .cam-overlay {
    position: fixed;
    inset: 0;
    z-index: 80;
    display: flex;
    flex-direction: column;
    background: #070a08;
    color: var(--text);
    padding: calc(var(--safe-top) + 8px) 12px calc(var(--safe-bottom) + 12px);
    gap: 10px;
  }

  .cam-overlay.dimmed {
    background: #020302;
    color: #7d867f;
  }

  .cam-top {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .status-pill {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    font-weight: 600;
  }

  .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--warn);
    flex: none;
  }

  .dot.ok {
    background: var(--good);
  }

  .meta {
    font-size: 12px;
    color: var(--text-dim);
  }

  .stage {
    position: relative;
    flex: 1;
    min-height: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    overflow: hidden;
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    touch-action: none;
    user-select: none;
  }

  .stage.flash {
    border-color: var(--gold-bright);
    box-shadow: inset 0 0 0 4px var(--gold-bright);
  }

  .video-box {
    max-width: 100%;
    max-height: 100%;
    width: 100%;
    height: auto;
    overflow: hidden;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #000;
  }

  .video-box.hidden {
    opacity: 0.04;
  }

  .preview {
    width: 100%;
    height: 100%;
    display: block;
    object-fit: fill;
    transform-origin: center center;
    will-change: transform;
  }

  .zoom-pill {
    position: absolute;
    top: 10px;
    right: 10px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 4px 4px 10px;
    border-radius: 999px;
    background: rgba(7, 10, 8, 0.78);
    border: 1px solid var(--gold);
    color: var(--gold-bright);
    font-size: 13px;
    font-weight: 600;
    z-index: 4;
  }

  .zoom-reset {
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
    font-size: 12px;
    font-weight: 600;
  }

  .err-box {
    position: absolute;
    inset: 16px;
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    color: var(--bad);
    font-size: 15px;
    padding: 16px;
  }

  .eco-box {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    text-align: center;
  }

  .eco-title {
    margin: 0;
    font-size: 16px;
    color: #9ba69e;
  }

  .eco-sub {
    margin: 0;
    font-size: 13px;
    color: #6b736d;
  }

  .controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .row {
    display: flex;
    gap: 8px;
  }

  .btn {
    flex: 1;
    padding: 11px 8px;
    font-size: 13px;
    border-radius: var(--radius);
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
  }

  .btn.primary {
    background: var(--green, #227e4e);
    border-color: var(--gold);
    font-weight: 600;
    color: #f6f2e6;
  }

  .btn.active {
    border-color: var(--gold-bright);
    color: var(--gold-bright);
  }

  .btn.exit {
    padding: 12px;
    color: var(--bad);
    border-color: color-mix(in srgb, var(--bad) 55%, var(--line));
  }
</style>
