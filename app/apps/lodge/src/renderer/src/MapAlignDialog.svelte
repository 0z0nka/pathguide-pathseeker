<script lang="ts">
  import { iconUrl } from '@lodge/ui';
  import {
    applyHomography,
    corners4ToPoints9,
    detectGridAuto,
    invertHomography,
    solveHomography,
    warpImage9Points,
    warpImageHomography,
    warpWithAutoGrid,
    type AlignPoint,
    type AutoGridResult,
  } from './map-align';

  interface Props {
    sceneId: string;
    src: string;
    width: number;
    height: number;
    onapply: (payload: { dataUrl: string; width: number; height: number; cell: number; cols: number; rows: number }) => Promise<void>;
    onclose: () => void;
  }

  let { sceneId: _sceneId, src, width, height, onapply, onclose }: Props = $props();

  type Mode = 'auto' | 'pts4' | 'pts9';
  let mode = $state<Mode>('auto');
  let crop = $state(true);
  let showPreview = $state(false);
  let busy = $state(false);
  let status = $state('');
  let autoRes = $state<AutoGridResult | null>(null);
  let cols = $state(24);
  let rows = $state(14);
  let points4 = $state<[AlignPoint, AlignPoint, AlignPoint, AlignPoint]>([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  let points9 = $state<AlignPoint[]>([]);
  let dragIdx = $state<number | null>(null);

  let sourceImg = $state<HTMLImageElement | null>(null);
  let sourceRgba = $state<Uint8ClampedArray | null>(null);
  let srcCanvas = $state<HTMLCanvasElement | null>(null);
  let previewCanvas = $state<HTMLCanvasElement | null>(null);

  // Загружаем исходную картинку в память (RGBA) и сразу запускаем автоопределение сетки.
  $effect(() => {
    const url = iconUrl(src);
    if (!url) {
      status = 'Картинка карты недоступна.';
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      sourceImg = img;
      const w = img.naturalWidth || width;
      const h = img.naturalHeight || height;
      const off = document.createElement('canvas');
      off.width = w;
      off.height = h;
      const ctx = off.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, w, h);
      const id = ctx.getImageData(0, 0, w, h);
      sourceRgba = id.data;
      const initCorners: [AlignPoint, AlignPoint, AlignPoint, AlignPoint] = [
        { x: Math.round(w * 0.05), y: Math.round(h * 0.05) },
        { x: Math.round(w * 0.95), y: Math.round(h * 0.05) },
        { x: Math.round(w * 0.95), y: Math.round(h * 0.95) },
        { x: Math.round(w * 0.05), y: Math.round(h * 0.95) },
      ];
      points4 = initCorners;
      points9 = corners4ToPoints9(initCorners);
      runAuto(id.data, w, h);
    };
    img.onerror = () => {
      status = 'Не удалось загрузить картинку карты.';
    };
    img.src = url;
  });

  function runAuto(data?: Uint8ClampedArray, w?: number, h?: number): void {
    const rgba = data ?? sourceRgba;
    const iw = w ?? (sourceImg?.naturalWidth || width);
    const ih = h ?? (sourceImg?.naturalHeight || height);
    if (!rgba || !iw || !ih) return;
    busy = true;
    status = 'Поиск сетки на фото…';
    setTimeout(() => {
      try {
        const res = detectGridAuto(rgba, iw, ih);
        autoRes = res;
        cols = res.cols;
        rows = res.rows;
        points4 = res.corners4.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) as [AlignPoint, AlignPoint, AlignPoint, AlignPoint];
        points9 = res.points9.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
        if (res.ok) {
          status = `Сетка найдена: ${res.cols}×${res.rows} кл. (шаг ${res.cellPx} пикс., угол ${res.angleDeg}°).`;
          showPreview = true;
        } else {
          status = res.warning ?? 'Сетка найдена неуверенно — поправьте точки вручную.';
          showPreview = false;
        }
      } catch (e) {
        status = `Ошибка распознавания: ${(e as Error).message}`;
      } finally {
        busy = false;
      }
    }, 20);
  }

  function switchMode(next: Mode): void {
    if (next === 'pts9' && mode === 'pts4') {
      points9 = corners4ToPoints9(points4);
    }
    mode = next;
    if (next !== 'auto') showPreview = false;
  }

  function buildAligned(): { canvas: HTMLCanvasElement; width: number; height: number; cell: number; cols: number; rows: number } | null {
    const rgba = sourceRgba;
    const iw = sourceImg?.naturalWidth || width;
    const ih = sourceImg?.naturalHeight || height;
    if (!rgba || !iw || !ih) return null;

    let outRgba: Uint8ClampedArray;
    let outW: number;
    let outH: number;
    let cell: number;
    let outCols = Math.max(2, Math.round(cols));
    let outRows = Math.max(2, Math.round(rows));

    if (mode === 'auto' && autoRes) {
      const warped = warpWithAutoGrid(rgba, iw, ih, autoRes);
      outRgba = warped.rgba;
      outW = warped.width;
      outH = warped.height;
      cell = warped.cell;
      outCols = autoRes.cols;
      outRows = autoRes.rows;
    } else if (mode === 'pts9' && points9.length === 9) {
      const topW = Math.hypot(points9[2]!.x - points9[0]!.x, points9[2]!.y - points9[0]!.y);
      const botW = Math.hypot(points9[8]!.x - points9[6]!.x, points9[8]!.y - points9[6]!.y);
      const leftH = Math.hypot(points9[6]!.x - points9[0]!.x, points9[6]!.y - points9[0]!.y);
      const rightH = Math.hypot(points9[8]!.x - points9[2]!.x, points9[8]!.y - points9[2]!.y);
      cell = Math.max(16, Math.round(((topW + botW) / (2 * outCols) + (leftH + rightH) / (2 * outRows)) * 0.5));
      outW = outCols * cell;
      outH = outRows * cell;
      outRgba = warpImage9Points(rgba, iw, ih, points9, outW, outH);
    } else {
      const [tl, tr, br, bl] = points4;
      const topW = Math.hypot(tr.x - tl.x, tr.y - tl.y);
      const botW = Math.hypot(br.x - bl.x, br.y - bl.y);
      const leftH = Math.hypot(bl.x - tl.x, bl.y - tl.y);
      const rightH = Math.hypot(br.x - tr.x, br.y - tr.y);
      cell = Math.max(16, Math.round(((topW + botW) / (2 * outCols) + (leftH + rightH) / (2 * outRows)) * 0.5));
      if (!crop) {
        // Без обрезки: переводим 4 угла исходного фото в сетку (единицы клеток), округляем до целых клеток
        const unitDst: AlignPoint[] = [
          { x: 0, y: 0 },
          { x: outCols, y: 0 },
          { x: outCols, y: outRows },
          { x: 0, y: outRows },
        ];
        const srcToCell = solveHomography(points4, unitDst);
        if (!srcToCell) return null;
        const imgCorners: AlignPoint[] = [
          { x: 0, y: 0 },
          { x: iw - 1, y: 0 },
          { x: iw - 1, y: ih - 1 },
          { x: 0, y: ih - 1 },
        ];
        const mapped = imgCorners.map((p) => applyHomography(srcToCell, p));
        const uMin = Math.max(-10, Math.floor(Math.min(...mapped.map((p) => p.x))));
        const uMax = Math.min(outCols + 10, Math.ceil(Math.max(...mapped.map((p) => p.x))));
        const vMin = Math.max(-10, Math.floor(Math.min(...mapped.map((p) => p.y))));
        const vMax = Math.min(outRows + 10, Math.ceil(Math.max(...mapped.map((p) => p.y))));
        outCols = Math.max(2, uMax - uMin);
        outRows = Math.max(2, vMax - vMin);
        cell = Math.max(8, Math.min(cell, Math.floor(4096 / Math.max(outCols, outRows)), Math.floor(Math.sqrt(16_000_000 / Math.max(1, outCols * outRows)))));
        outW = outCols * cell;
        outH = outRows * cell;
        const cellToSrc = invertHomography(srcToCell);
        if (!cellToSrc) return null;
        const outCornersInSrc: AlignPoint[] = [
          applyHomography(cellToSrc, { x: uMin, y: vMin }),
          applyHomography(cellToSrc, { x: uMax, y: vMin }),
          applyHomography(cellToSrc, { x: uMax, y: vMax }),
          applyHomography(cellToSrc, { x: uMin, y: vMax }),
        ];
        const dstCorners: AlignPoint[] = [
          { x: 0, y: 0 },
          { x: outW - 1, y: 0 },
          { x: outW - 1, y: outH - 1 },
          { x: 0, y: outH - 1 },
        ];
        const dstToSrc = solveHomography(dstCorners, outCornersInSrc);
        if (!dstToSrc) return null;
        outRgba = warpImageHomography(rgba, iw, ih, dstToSrc, outW, outH);
      } else {
        cell = Math.max(8, Math.min(cell, Math.floor(4096 / Math.max(outCols, outRows)), Math.floor(Math.sqrt(16_000_000 / Math.max(1, outCols * outRows)))));
        outW = outCols * cell;
        outH = outRows * cell;
        const dstCorners: AlignPoint[] = [
          { x: 0, y: 0 },
          { x: outW - 1, y: 0 },
          { x: outW - 1, y: outH - 1 },
          { x: 0, y: outH - 1 },
        ];
        const dstToSrc = solveHomography(dstCorners, points4);
        if (!dstToSrc) return null;
        outRgba = warpImageHomography(rgba, iw, ih, dstToSrc, outW, outH);
      }
    }

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const clamped = new Uint8ClampedArray(outRgba.length);
    clamped.set(outRgba);
    ctx.putImageData(new ImageData(clamped, outW, outH), 0, 0);
    return { canvas, width: outW, height: outH, cell, cols: outCols, rows: outRows };
  }

  // Отрисовка исходного фото с перетаскиваемыми точками.
  $effect(() => {
    const canvas = srcCanvas;
    const img = sourceImg;
    if (!canvas || !img || showPreview) return;
    const iw = img.naturalWidth || width;
    const ih = img.naturalHeight || height;
    if (canvas.width !== iw || canvas.height !== ih) {
      canvas.width = iw;
      canvas.height = ih;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, iw, ih);
    ctx.drawImage(img, 0, 0, iw, ih);

    const activePts = mode === 'pts9' ? points9 : points4;
    ctx.save();
    if (activePts.length === 4) {
      ctx.strokeStyle = '#38f5a6';
      ctx.lineWidth = Math.max(2, iw / 400);
      ctx.beginPath();
      ctx.moveTo(activePts[0]!.x, activePts[0]!.y);
      ctx.lineTo(activePts[1]!.x, activePts[1]!.y);
      ctx.lineTo(activePts[2]!.x, activePts[2]!.y);
      ctx.lineTo(activePts[3]!.x, activePts[3]!.y);
      ctx.closePath();
      ctx.stroke();
    } else if (activePts.length === 9) {
      ctx.strokeStyle = '#38f5a6';
      ctx.lineWidth = Math.max(2, iw / 450);
      const drawLine = (a: number, b: number, c: number) => {
        ctx.beginPath();
        ctx.moveTo(activePts[a]!.x, activePts[a]!.y);
        ctx.quadraticCurveTo(activePts[b]!.x * 2 - (activePts[a]!.x + activePts[c]!.x) * 0.5, activePts[b]!.y * 2 - (activePts[a]!.y + activePts[c]!.y) * 0.5, activePts[c]!.x, activePts[c]!.y);
        ctx.stroke();
      };
      drawLine(0, 1, 2);
      drawLine(3, 4, 5);
      drawLine(6, 7, 8);
      drawLine(0, 3, 6);
      drawLine(1, 4, 7);
      drawLine(2, 5, 8);
    }

    const r = Math.max(10, iw / 80);
    activePts.forEach((p, idx) => {
      ctx.fillStyle = dragIdx === idx ? '#ffd166' : 'rgba(18, 30, 24, 0.85)';
      ctx.strokeStyle = '#38f5a6';
      ctx.lineWidth = Math.max(2, iw / 450);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = dragIdx === idx ? '#111' : '#fff';
      ctx.font = `bold ${Math.round(r * 1.05)}px system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), p.x, p.y);
    });
    ctx.restore();
  });

  // Отрисовка выровненного предпросмотра с проверочной зелёной сеткой.
  $effect(() => {
    const canvas = previewCanvas;
    if (!canvas || !showPreview || !sourceRgba) return;
    const built = buildAligned();
    if (!built) return;
    canvas.width = built.width;
    canvas.height = built.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(built.canvas, 0, 0);
    ctx.strokeStyle = 'rgba(56, 245, 166, 0.85)';
    ctx.lineWidth = Math.max(1, built.cell / 32);
    ctx.beginPath();
    for (let x = 0; x <= built.width; x += built.cell) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, built.height);
    }
    for (let y = 0; y <= built.height; y += built.cell) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(built.width, y + 0.5);
    }
    ctx.stroke();
  });

  function pointerToImage(e: PointerEvent): AlignPoint | null {
    const canvas = srcCanvas;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function onDown(e: PointerEvent): void {
    if (mode === 'auto') return;
    const p = pointerToImage(e);
    if (!p) return;
    const activePts = mode === 'pts9' ? points9 : points4;
    const hitR = Math.max(24, (srcCanvas?.width ?? 1000) / 28);
    let best = -1;
    let bestD = hitR;
    activePts.forEach((pt, idx) => {
      const d = Math.hypot(pt.x - p.x, pt.y - p.y);
      if (d < bestD) {
        bestD = d;
        best = idx;
      }
    });
    if (best >= 0) {
      dragIdx = best;
      (e.currentTarget as HTMLCanvasElement).setPointerCapture(e.pointerId);
    }
  }

  function onMove(e: PointerEvent): void {
    if (dragIdx === null) return;
    const p = pointerToImage(e);
    const canvas = srcCanvas;
    if (!p || !canvas) return;
    const cx = Math.max(0, Math.min(canvas.width - 1, p.x));
    const cy = Math.max(0, Math.min(canvas.height - 1, p.y));
    if (mode === 'pts9') {
      points9 = points9.map((pt, i) => (i === dragIdx ? { x: cx, y: cy } : pt));
    } else {
      points4 = points4.map((pt, i) => (i === dragIdx ? { x: cx, y: cy } : pt)) as [AlignPoint, AlignPoint, AlignPoint, AlignPoint];
    }
  }

  function onUp(): void {
    dragIdx = null;
  }

  async function apply(): Promise<void> {
    busy = true;
    status = 'Выравнивание и сохранение…';
    try {
      const built = buildAligned();
      if (!built) {
        status = 'Не удалось выровнять изображение.';
        busy = false;
        return;
      }
      const dataUrl = built.canvas.toDataURL('image/png');
      await onapply({
        dataUrl,
        width: built.width,
        height: built.height,
        cell: built.cell,
        cols: built.cols,
        rows: built.rows,
      });
      onclose();
    } catch (e) {
      status = `Ошибка сохранения: ${(e as Error).message}`;
    } finally {
      busy = false;
    }
  }
</script>

<div class="shade" role="dialog" aria-label="Выравнивание фото карты">
  <div class="dialog">
    <header>
      <h3>Выровнять фото карты</h3>
      <button class="plain small" onclick={onclose} disabled={busy}>✕</button>
    </header>

    <div class="mode-bar">
      <button class="small" class:active={mode === 'auto'} disabled={busy} onclick={() => switchMode('auto')}>Автоматически по сетке</button>
      <button class="small" class:active={mode === 'pts4'} disabled={busy} onclick={() => switchMode('pts4')}>Вручную (4 точки)</button>
      <button class="small" class:active={mode === 'pts9'} disabled={busy} onclick={() => switchMode('pts9')}>Вручную (9 точек)</button>
      <span class="spacer"></span>
      {#if mode === 'auto'}
        <button class="small" disabled={busy || !sourceRgba} onclick={() => runAuto()}>Повторить поиск</button>
      {/if}
      <button class="small" class:active={showPreview} disabled={busy || !sourceRgba} onclick={() => (showPreview = !showPreview)}>
        {showPreview ? 'Показать оригинал' : 'Предпросмотр с сеткой'}
      </button>
    </div>

    {#if mode !== 'auto'}
      <div class="params-row">
        <label>Клеток по ширине <input type="number" min="2" max="150" bind:value={cols} /></label>
        <label>Клеток по высоте <input type="number" min="2" max="150" bind:value={rows} /></label>
        {#if mode === 'pts4'}
          <label class="check"><input type="checkbox" bind:checked={crop} /> Обрезать по рамке</label>
        {/if}
        <span class="dim small">
          {mode === 'pts4' ? 'Перетащи 4 точки в углы нужной области (по часовой стрелке: ЛВ, ПВ, ПН, ЛН).' : 'Перетащи 9 точек (3×3) по углам и серединам сторон, чтобы выровнять сгиб коврика.'}
        </span>
      </div>
    {/if}

    <div class="canvas-wrap">
      {#if showPreview}
        <canvas bind:this={previewCanvas} class="preview"></canvas>
      {:else}
        <canvas
          bind:this={srcCanvas}
          class:draggable={mode !== 'auto'}
          onpointerdown={onDown}
          onpointermove={onMove}
          onpointerup={onUp}
          onpointercancel={onUp}
        ></canvas>
      {/if}
    </div>

    <footer>
      <span class="status dim small">{status}</span>
      <div class="actions">
        {#if mode === 'auto' && autoRes}
          <button class="plain small" disabled={busy} onclick={() => switchMode('pts4')}>Подправить вручную…</button>
        {/if}
        <button class="plain" disabled={busy} onclick={onclose}>Отмена</button>
        <button class="primary" disabled={busy || !sourceRgba} onclick={() => void apply()}>
          {busy ? 'Обработка…' : 'Применить'}
        </button>
      </div>
    </footer>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.72);
  }
  .dialog {
    width: min(980px, 94vw);
    max-height: 92vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px 14px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.75);
  }
  header,
  footer,
  .mode-bar,
  .params-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
  }
  header h3 {
    margin: 0;
    font-size: 16px;
  }
  .spacer {
    flex: 1;
  }
  .mode-bar button.active {
    border-color: var(--gold);
    background: var(--bg-panel);
    color: var(--gold-bright);
  }
  .params-row input[type='number'] {
    width: 60px;
    padding: 2px 4px;
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .params-row .check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .canvas-wrap {
    flex: 1;
    min-height: 280px;
    max-height: 68vh;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    background: #0c1410;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
  }
  canvas {
    max-width: 100%;
    max-height: 66vh;
    object-fit: contain;
    touch-action: none;
  }
  canvas.draggable {
    cursor: crosshair;
  }
  footer {
    justify-content: space-between;
  }
  .actions {
    display: flex;
    gap: 8px;
  }
  .status {
    flex: 1;
    min-width: 160px;
  }
</style>
