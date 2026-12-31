<script lang="ts">
  import { backStack, iconUrl, ItemIcon } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { game } from '../lib/game.svelte';
  import { saveBinary } from '../lib/native';
  import { stashes } from '../lib/stashes.svelte';
  import { ui } from '../lib/ui.svelte';

  /**
   * «Добыча», «Лавка» и «Картинка» на телефоне (0.1.7):
   * - Одна картинка (без добычи/торговца) занимает всю область вкладки «Добыча».
   * - Несколько картинок — списком; по нажатию открывается полноэкранный просмотр со стрелками.
   * - Имена файлов никогда не показываются.
   */
  $effect(() => {
    stashes.fresh = false;
  });

  const coins = $derived((game.mainSheet ?? game.sheet)?.inventory?.coins ?? { pp: 0, gp: 0, sp: 0, cp: 0 });
  const wallet = $derived(coins.pp * 1000 + coins.gp * 100 + coins.sp * 10 + coins.cp);
  const online = $derived(connection.status === 'online');
  let selling = $state<string | null>(null);
  let lightboxIndex = $state<number | null>(null);
  let zoomScale = $state(1);
  let panX = $state(0);
  let panY = $state(0);
  let savingImage = $state(false);
  let saveNotice = $state('');
  let saveNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let touchStartX = 0;
  let touchStartY = 0;
  let panStartX = 0;
  let panStartY = 0;
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let pinchMidX = 0;
  let pinchMidY = 0;
  let pinchPanX = 0;
  let pinchPanY = 0;
  let hadPinch = false;
  let lastTapAt = 0;
  let lastDoubleTapAt = 0;
  let lastTapX = 0;
  let lastTapY = 0;
  let singleViewport = $state<HTMLElement | null>(null);
  let lightboxViewport = $state<HTMLElement | null>(null);

  type CoinKey = 'pp' | 'gp' | 'sp' | 'cp';
  type CoinSet = Record<CoinKey, number>;
  const COIN_KEYS: { key: CoinKey; label: string }[] = [
    { key: 'pp', label: 'пм' },
    { key: 'gp', label: 'зм' },
    { key: 'sp', label: 'см' },
    { key: 'cp', label: 'мм' },
  ];

  type TakePrompt =
    | { kind: 'item'; stashId: string; itemId: string; name: string; max: number; count: number }
    | { kind: 'pile'; stashId: string; pileId: string; maxText: string; max: CoinSet; chosen: CoinSet };

  let takePrompt = $state<TakePrompt | null>(null);

  $effect(() => {
    if (!takePrompt) return;
    return backStack.push(() => (takePrompt = null));
  });

  function formatCoinSet(c: CoinSet): string {
    return COIN_KEYS.filter((k) => c[k.key] > 0)
      .map((k) => `${c[k.key]} ${k.label}`)
      .join(' ') || '0 мм';
  }

  function coinCount(c: CoinSet): number {
    return c.pp + c.gp + c.sp + c.cp;
  }

  function onTakeItem(stashId: string, item: { id: string; name: string; quantity: number | null; identified: boolean }): void {
    const qty = item.quantity ?? 1;
    if (qty <= 1) {
      void stashes.request('take', stashId, { itemId: item.id });
      return;
    }
    takePrompt = {
      kind: 'item',
      stashId,
      itemId: item.id,
      name: item.identified ? item.name : `${item.name} (не опознано)`,
      max: qty,
      count: 1,
    };
  }

  function onTakePile(stashId: string, pile: { id: string; text: string; coins?: CoinSet }): void {
    if (!pile.coins || coinCount(pile.coins) <= 1) {
      void stashes.request('take', stashId, { pileId: pile.id });
      return;
    }
    takePrompt = {
      kind: 'pile',
      stashId,
      pileId: pile.id,
      maxText: pile.text,
      max: { ...pile.coins },
      chosen: { ...pile.coins },
    };
  }

  function setPileCoin(key: CoinKey, value: number): void {
    if (!takePrompt || takePrompt.kind !== 'pile') return;
    const clamped = Math.max(0, Math.min(takePrompt.max[key], Math.trunc(value) || 0));
    takePrompt = { ...takePrompt, chosen: { ...takePrompt.chosen, [key]: clamped } };
  }

  function setPileHalf(): void {
    if (!takePrompt || takePrompt.kind !== 'pile') return;
    const m = takePrompt.max;
    takePrompt = {
      ...takePrompt,
      chosen: {
        pp: Math.floor(m.pp / 2),
        gp: Math.floor(m.gp / 2),
        sp: Math.floor(m.sp / 2),
        cp: Math.floor(m.cp / 2),
      },
    };
  }

  async function confirmTake(all = false): Promise<void> {
    const p = takePrompt;
    if (!p) return;
    takePrompt = null;
    if (p.kind === 'item') {
      const qty = all ? p.max : Math.max(1, Math.min(p.max, Math.trunc(Number(p.count) || 1)));
      await stashes.request('take', p.stashId, { itemId: p.itemId, ...(qty < p.max ? { quantity: qty } : {}) });
    } else {
      if (all) {
        await stashes.request('take', p.stashId, { pileId: p.pileId });
      } else {
        if (coinCount(p.chosen) <= 0) return;
        await stashes.request('take', p.stashId, { pileId: p.pileId, coins: { ...p.chosen } });
      }
    }
  }

  const imageStashes = $derived(stashes.list.filter((s) => s.kind === 'image'));
  const otherStashes = $derived(stashes.list.filter((s) => s.kind !== 'image'));
  const allImages = $derived(imageStashes.flatMap((s) => s.images ?? []));
  const isSingleImageOnly = $derived(otherStashes.length === 0 && allImages.length === 1);

  $effect(() => {
    if (lightboxIndex === null) return;
    if (allImages.length === 0) {
      lightboxIndex = null;
      return;
    }
    if (lightboxIndex >= allImages.length) {
      lightboxIndex = allImages.length - 1;
    }
    return backStack.push(() => (lightboxIndex = null));
  });

  function resetZoom(): void {
    zoomScale = 1;
    panX = 0;
    panY = 0;
  }

  function clampPan(nextX: number, nextY: number, scale: number, box: HTMLElement | null): { x: number; y: number } {
    if (scale <= 1.01) return { x: 0, y: 0 };
    const rect = box?.getBoundingClientRect();
    const maxX = rect ? (rect.width * (scale - 1)) / 2 : 300;
    const maxY = rect ? (rect.height * (scale - 1)) / 2 : 300;
    return {
      x: Math.max(-maxX, Math.min(maxX, nextX)),
      y: Math.max(-maxY, Math.min(maxY, nextY)),
    };
  }

  function showSaveNotice(text: string): void {
    saveNotice = text;
    if (saveNoticeTimer) clearTimeout(saveNoticeTimer);
    saveNoticeTimer = setTimeout(() => {
      saveNotice = '';
      saveNoticeTimer = null;
    }, 2600);
  }

  function inferMimeAndExt(imgPath: string, contentType: string | null): { mime: string; ext: string } {
    const ct = (contentType ?? '').split(';')[0]!.trim().toLowerCase();
    if (ct === 'image/png') return { mime: 'image/png', ext: 'png' };
    if (ct === 'image/jpeg' || ct === 'image/jpg') return { mime: 'image/jpeg', ext: 'jpg' };
    if (ct === 'image/webp') return { mime: 'image/webp', ext: 'webp' };
    if (ct === 'image/gif') return { mime: 'image/gif', ext: 'gif' };
    if (ct === 'image/avif') return { mime: 'image/avif', ext: 'avif' };
    const ext = imgPath.split('?')[0]!.split('.').pop()?.toLowerCase() ?? 'png';
    if (ext === 'jpg' || ext === 'jpeg') return { mime: 'image/jpeg', ext: 'jpg' };
    if (ext === 'webp') return { mime: 'image/webp', ext: 'webp' };
    if (ext === 'gif') return { mime: 'image/gif', ext: 'gif' };
    if (ext === 'avif') return { mime: 'image/avif', ext: 'avif' };
    return { mime: 'image/png', ext: 'png' };
  }

  async function downloadImage(imgPath: string, index = 0): Promise<void> {
    if (savingImage) return;
    const url = iconUrl(imgPath);
    if (!url) return;
    savingImage = true;
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`код ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      const { mime, ext } = inferMimeAndExt(imgPath, response.headers.get('content-type'));
      const num = index > 0 ? `_${index + 1}` : '';
      const saved = await saveBinary(`kartinka${num}.${ext}`, bytes, mime);
      if (saved) showSaveNotice('Картинка сохранена');
    } catch (error) {
      showSaveNotice(`Не удалось скачать: ${(error as Error).message}`);
    } finally {
      savingImage = false;
    }
  }

  $effect(() => {
    void [lightboxIndex, isSingleImageOnly, allImages[0]?.id];
    resetZoom();
  });

  function openLightbox(index: number): void {
    if (index < 0 || index >= allImages.length) return;
    resetZoom();
    lightboxIndex = index;
  }

  function stepLightbox(delta: number): void {
    if (lightboxIndex === null || allImages.length <= 1) return;
    const len = allImages.length;
    resetZoom();
    lightboxIndex = (lightboxIndex + delta + len) % len;
  }

  function touchDist(a: Touch, b: Touch): number {
    return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  }

  function onZoomTouchStart(event: TouchEvent, box: HTMLElement | null): void {
    if ((event.target as HTMLElement | null)?.closest('button')) return;
    if (event.touches.length === 2) {
      const a = event.touches[0]!;
      const b = event.touches[1]!;
      hadPinch = true;
      pinchStartDist = Math.max(10, touchDist(a, b));
      pinchStartScale = zoomScale;
      const rect = box?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 : 0;
      const cy = rect ? rect.top + rect.height / 2 : 0;
      pinchMidX = (a.clientX + b.clientX) / 2 - cx;
      pinchMidY = (a.clientY + b.clientY) / 2 - cy;
      pinchPanX = panX;
      pinchPanY = panY;
      return;
    }
    if (event.touches.length === 1) {
      const t = event.touches[0]!;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      panStartX = panX;
      panStartY = panY;
    }
  }

  function onZoomTouchMove(event: TouchEvent, box: HTMLElement | null): void {
    if (event.touches.length === 2) {
      event.preventDefault();
      const a = event.touches[0]!;
      const b = event.touches[1]!;
      hadPinch = true;
      const dist = touchDist(a, b);
      const nextScale = Math.max(1, Math.min(5, pinchStartScale * (dist / Math.max(10, pinchStartDist))));
      const rect = box?.getBoundingClientRect();
      const cx = rect ? rect.left + rect.width / 2 : 0;
      const cy = rect ? rect.top + rect.height / 2 : 0;
      const curMidX = (a.clientX + b.clientX) / 2 - cx;
      const curMidY = (a.clientY + b.clientY) / 2 - cy;
      const ratio = nextScale / pinchStartScale;
      const rawX = curMidX - (pinchMidX - pinchPanX) * ratio;
      const rawY = curMidY - (pinchMidY - pinchPanY) * ratio;
      const clamped = clampPan(rawX, rawY, nextScale, box);
      zoomScale = nextScale;
      panX = clamped.x;
      panY = clamped.y;
      return;
    }
    if (event.touches.length === 1 && zoomScale > 1.01) {
      event.preventDefault();
      const t = event.touches[0]!;
      const clamped = clampPan(panStartX + (t.clientX - touchStartX), panStartY + (t.clientY - touchStartY), zoomScale, box);
      panX = clamped.x;
      panY = clamped.y;
    }
  }

  function onZoomTouchEnd(event: TouchEvent, box: HTMLElement | null, allowSwipe: boolean): void {
    if ((event.target as HTMLElement | null)?.closest('button')) return;
    if (event.touches.length === 1) {
      // Перешли с 2 пальцев на 1 — обновляем точку отсчёта панорамирования, чтобы не прыгнуло.
      const t = event.touches[0]!;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
      panStartX = panX;
      panStartY = panY;
      return;
    }
    if (event.touches.length === 0) {
      if (zoomScale <= 1.03) resetZoom();
      const t = event.changedTouches[0];
      if (!hadPinch && t) {
        const dx = t.clientX - touchStartX;
        const dy = t.clientY - touchStartY;
        const moved = Math.hypot(dx, dy);
        if (allowSwipe && zoomScale <= 1.03 && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.2) {
          stepLightbox(dx < 0 ? 1 : -1);
          lastTapAt = 0;
        } else if (moved < 16) {
          const now = Date.now();
          if (now - lastTapAt < 280 && Math.hypot(t.clientX - lastTapX, t.clientY - lastTapY) < 32) {
            lastTapAt = 0;
            if (zoomScale > 1.05) {
              lastDoubleTapAt = now;
              resetZoom();
            } else {
              const nextScale = 2.5;
              const rect = box?.getBoundingClientRect();
              const cx = rect ? rect.left + rect.width / 2 : 0;
              const cy = rect ? rect.top + rect.height / 2 : 0;
              const tapX = t.clientX - cx;
              const tapY = t.clientY - cy;
              const clamped = clampPan(-tapX * (nextScale - 1), -tapY * (nextScale - 1), nextScale, box);
              zoomScale = nextScale;
              panX = clamped.x;
              panY = clamped.y;
            }
          } else {
            lastTapAt = now;
            lastTapX = t.clientX;
            lastTapY = t.clientY;
          }
        }
      }
      hadPinch = false;
    }
  }

  function onZoomWheel(event: WheelEvent, box: HTMLElement | null): void {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.2 : 1 / 1.2;
    const nextScale = Math.max(1, Math.min(5, zoomScale * factor));
    const clamped = clampPan(panX * (nextScale / zoomScale), panY * (nextScale / zoomScale), nextScale, box);
    zoomScale = nextScale;
    panX = clamped.x;
    panY = clamped.y;
  }

  function short(copper: number): string {
    const gp = Math.floor(copper / 100);
    const sp = Math.floor((copper % 100) / 10);
    const cp = copper % 10;
    return [gp && `${gp} зм`, sp && `${sp} см`, cp && `${cp} мм`].filter(Boolean).join(' ') || '0 мм';
  }
</script>

{#if isSingleImageOnly}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="loot loot-single-img"
    bind:this={singleViewport}
    ontouchstart={(e) => onZoomTouchStart(e, singleViewport)}
    ontouchmove={(e) => onZoomTouchMove(e, singleViewport)}
    ontouchend={(e) => onZoomTouchEnd(e, singleViewport, false)}
    onwheel={(e) => onZoomWheel(e, singleViewport)}
  >
    <img
      class="single-img zoomable"
      src={iconUrl(allImages[0]!.img)}
      alt=""
      style:transform={`translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})`}
      draggable="false"
    />
    <div class="img-controls single-controls">
      {#if zoomScale > 1.05}
        <button type="button" class="img-tool-btn" aria-label="Сбросить масштаб" onclick={resetZoom}>1×</button>
      {/if}
      <button
        type="button"
        class="img-tool-btn"
        disabled={savingImage}
        aria-label="Скачать картинку"
        onclick={() => void downloadImage(allImages[0]!.img, 0)}
      >
        {savingImage ? '…' : '⬇ Скачать'}
      </button>
    </div>
    {#if saveNotice}
      <div class="save-notice">{saveNotice}</div>
    {/if}
  </div>
{:else}
  <div class="loot">
    {#if otherStashes.length > 0}
      <p class="money dim small">Кошелёк: {coins.pp} пм · {coins.gp} зм · {coins.sp} см · {coins.cp} мм</p>
      {#if stashes.message}<p class="ok small">{stashes.message}</p>{/if}
      {#if stashes.error}<p class="warn small">{stashes.error}</p>{/if}
      {#if !online}<p class="warn small">Нет связи с Ложей: забрать и купить можно, когда телефон на связи.</p>{/if}
    {/if}

    {#if allImages.length > 0}
      <div class="img-list">
        {#each allImages as img, index (img.id)}
          <button type="button" class="img-card" onclick={() => openLightbox(index)}>
            <img src={iconUrl(img.img)} alt="" />
          </button>
        {/each}
      </div>
    {/if}

    {#each otherStashes as stash (stash.id)}
      <section class="stash">
        <h2>{stash.kind === 'loot' ? '📦' : '🛒'} {stash.name}</h2>
        {#each stash.items as item (item.id)}
          {@const lacking = stash.kind === 'merchant' ? Math.max(0, item.priceCp - wallet) : 0}
          <div class="row">
            <button class="name" disabled={!item.uuid} onclick={() => item.uuid && void ui.openCard(item.name, { uuid: item.uuid })}>
              <ItemIcon img={item.img} kind="equipment" type={item.type} size={30} />
              <span class="grow">
                <span>{item.name}{#if !item.identified}<span class="dim small"> (не опознано)</span>{/if}</span>
                <span class="dim small">
                  {#if stash.kind === 'merchant'}{item.price}{item.quantity === null ? '' : ` · осталось ${item.quantity}`}{:else}×{item.quantity ?? 1}{/if}
                </span>
              </span>
            </button>
            {#if stash.kind === 'loot'}
              <button class="primary act" disabled={!online || stashes.busy} onclick={() => onTakeItem(stash.id, item)}>Забрать</button>
            {:else}
              <span class="buy">
                <button class="primary act" disabled={!online || stashes.busy || lacking > 0} onclick={() => void stashes.request('buy', stash.id, { itemId: item.id })}>Купить</button>
                {#if lacking > 0}<span class="warn tiny">не хватает {short(lacking)}</span>{/if}
              </span>
            {/if}
          </div>
        {:else}
          {#if !stash.piles.length}<p class="dim small">Пусто.</p>{/if}
        {/each}
        {#each stash.piles as pile (pile.id)}
          <div class="row">
            <span class="name static">🪙 <span class="grow">{pile.text}</span></span>
            <button class="primary act" disabled={!online || stashes.busy} onclick={() => onTakePile(stash.id, pile)}>Забрать</button>
          </div>
        {/each}
        {#if stash.kind === 'merchant'}
          <button class="wide" onclick={() => (selling = selling === stash.id ? null : stash.id)}>{selling === stash.id ? 'Скрыть продажу' : 'Продать свою вещь…'}</button>
          {#if selling === stash.id}
            <p class="dim small">По правилам торговец платит половину цены, за сокровища — полную.</p>
            {#each stash.offers as offer (offer.itemId)}
              <div class="row">
                <span class="name static"><span class="grow">{offer.name}<span class="dim small"> · {offer.price}</span></span></span>
                <button class="act" disabled={!online || stashes.busy} onclick={() => void stashes.request('sell', stash.id, { itemId: offer.itemId })}>Продать</button>
              </div>
            {:else}
              <p class="dim small">Продавать нечего.</p>
            {/each}
          {/if}
        {/if}
      </section>
    {/each}

    {#if otherStashes.length === 0 && allImages.length === 0}
      <p class="dim empty">Ведущий пока ничего не показал.</p>
    {/if}
  </div>
{/if}

{#if takePrompt}
  {@const tp = takePrompt}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="take-shade" onclick={(event) => event.target === event.currentTarget && (takePrompt = null)}>
    <div class="take-dialog" role="dialog" aria-modal="true" aria-label={tp.kind === 'item' ? 'Забрать из добычи' : 'Забрать монеты'}>
      {#if tp.kind === 'item'}
        {@const clamped = Math.max(1, Math.min(tp.max, Math.trunc(Number(tp.count) || 1)))}
        <header class="take-head">
          <h3>Забрать из добычи</h3>
          <div class="dim small">{tp.name} · в наличии {tp.max} шт.</div>
        </header>
        <div class="take-block">
          <div class="take-qty-row">
            <span class="dim small">Сколько забрать:</span>
            <div class="take-stepper">
              <button type="button" class="take-step" disabled={clamped <= 1} onclick={() => (takePrompt = { ...tp, count: Math.max(1, clamped - 1) })}>−</button>
              <input
                type="number"
                inputmode="numeric"
                min="1"
                max={tp.max}
                class="take-num"
                value={tp.count}
                oninput={(e) => {
                  const v = Math.trunc(Number(e.currentTarget.value));
                  if (Number.isFinite(v) && v >= 1) takePrompt = { ...tp, count: Math.min(tp.max, v) };
                }}
              />
              <button type="button" class="take-step" disabled={clamped >= tp.max} onclick={() => (takePrompt = { ...tp, count: Math.min(tp.max, clamped + 1) })}>+</button>
            </div>
          </div>
          <div class="take-pills">
            <button type="button" class="take-pill" class:on={clamped === 1} onclick={() => (takePrompt = { ...tp, count: 1 })}>1</button>
            {#if tp.max >= 4}
              {@const half = Math.floor(tp.max / 2)}
              <button type="button" class="take-pill" class:on={clamped === half} onclick={() => (takePrompt = { ...tp, count: half })}>Половина ({half})</button>
            {/if}
            <button type="button" class="take-pill" class:on={clamped === tp.max} onclick={() => (takePrompt = { ...tp, count: tp.max })}>Всё ({tp.max})</button>
          </div>
        </div>
        <div class="take-actions">
          <button type="button" class="take-btn" onclick={() => (takePrompt = null)}>Отмена</button>
          <button type="button" class="take-btn primary" disabled={!online || stashes.busy} onclick={() => void confirmTake(false)}>
            Забрать {clamped} шт.
          </button>
          {#if clamped < tp.max}
            <button type="button" class="take-btn" disabled={!online || stashes.busy} onclick={() => void confirmTake(true)}>
              Всё ({tp.max})
            </button>
          {/if}
        </div>
      {:else}
        {@const activeDenoms = COIN_KEYS.filter((k) => tp.max[k.key] > 0)}
        {@const totalSelected = coinCount(tp.chosen)}
        <header class="take-head">
          <h3>Забрать монеты</h3>
          <div class="dim small">В наличии: {tp.maxText}</div>
        </header>
        <div class="take-block">
          {#each activeDenoms as d (d.key)}
            <div class="take-qty-row">
              <span class="coin-lbl"><b>{d.label}</b> <span class="dim small">из {tp.max[d.key]}</span></span>
              <div class="take-stepper">
                <button type="button" class="take-step" disabled={tp.chosen[d.key] <= 0} onclick={() => setPileCoin(d.key, tp.chosen[d.key] - 1)}>−</button>
                <input
                  type="number"
                  inputmode="numeric"
                  min="0"
                  max={tp.max[d.key]}
                  class="take-num"
                  value={tp.chosen[d.key]}
                  oninput={(e) => setPileCoin(d.key, Number(e.currentTarget.value))}
                />
                <button type="button" class="take-step" disabled={tp.chosen[d.key] >= tp.max[d.key]} onclick={() => setPileCoin(d.key, tp.chosen[d.key] + 1)}>+</button>
              </div>
            </div>
          {/each}
          <div class="take-pills">
            <button type="button" class="take-pill" onclick={setPileHalf}>Половина</button>
            <button type="button" class="take-pill" onclick={() => (takePrompt = { ...tp, chosen: { ...tp.max } })}>Всё</button>
            <button type="button" class="take-pill" onclick={() => (takePrompt = { ...tp, chosen: { pp: 0, gp: 0, sp: 0, cp: 0 } })}>Сбросить</button>
          </div>
          <div class="dim small">Выбрано: <b>{formatCoinSet(tp.chosen)}</b></div>
        </div>
        <div class="take-actions">
          <button type="button" class="take-btn" onclick={() => (takePrompt = null)}>Отмена</button>
          <button type="button" class="take-btn primary" disabled={!online || stashes.busy || totalSelected <= 0} onclick={() => void confirmTake(false)}>
            Забрать выбранное
          </button>
          <button type="button" class="take-btn" disabled={!online || stashes.busy} onclick={() => void confirmTake(true)}>
            Забрать всё
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

{#if lightboxIndex !== null && allImages[lightboxIndex]}
  {@const curImg = allImages[lightboxIndex]!}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div
    class="lightbox"
    bind:this={lightboxViewport}
    ontouchstart={(e) => onZoomTouchStart(e, lightboxViewport)}
    ontouchmove={(e) => onZoomTouchMove(e, lightboxViewport)}
    ontouchend={(e) => onZoomTouchEnd(e, lightboxViewport, true)}
    onwheel={(e) => onZoomWheel(e, lightboxViewport)}
    onclick={(event) => event.target === event.currentTarget && zoomScale <= 1.03 && Date.now() - lastDoubleTapAt > 350 && (lightboxIndex = null)}
  >
    <img
      class="lightbox-img zoomable"
      src={iconUrl(curImg.img)}
      alt=""
      style:transform={`translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})`}
      draggable="false"
    />
    <div class="img-controls lightbox-controls">
      {#if zoomScale > 1.05}
        <button type="button" class="img-tool-btn" aria-label="Сбросить масштаб" onclick={resetZoom}>1×</button>
      {/if}
      <button
        type="button"
        class="img-tool-btn"
        disabled={savingImage}
        aria-label="Скачать картинку"
        onclick={() => void downloadImage(curImg.img, lightboxIndex ?? 0)}
      >
        {savingImage ? '…' : '⬇ Скачать'}
      </button>
      <button type="button" class="lightbox-close" aria-label="Закрыть" onclick={() => (lightboxIndex = null)}>×</button>
    </div>
    {#if allImages.length > 1 && zoomScale <= 1.05}
      <button type="button" class="lightbox-arrow prev" aria-label="Предыдущая картинка" onclick={() => stepLightbox(-1)}>‹</button>
      <button type="button" class="lightbox-arrow next" aria-label="Следующая картинка" onclick={() => stepLightbox(1)}>›</button>
      <div class="lightbox-counter">{lightboxIndex + 1} / {allImages.length}</div>
    {/if}
    {#if saveNotice}
      <div class="save-notice">{saveNotice}</div>
    {/if}
  </div>
{/if}

<style>
  .loot {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 10px 12px 20px;
  }

  .loot-single-img {
    position: relative;
    flex: 1;
    min-height: 0;
    width: 100%;
    height: 100%;
    padding: 0;
    justify-content: center;
    align-items: center;
    overflow: hidden;
    touch-action: none;
    user-select: none;
  }

  .single-img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }

  .zoomable {
    transform-origin: center center;
    will-change: transform;
    user-select: none;
    -webkit-user-drag: none;
  }

  .img-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    z-index: 5;
  }

  .single-controls {
    position: absolute;
    top: 10px;
    right: 10px;
  }

  .lightbox-controls {
    position: fixed;
    top: calc(var(--safe-top, 0px) + 10px);
    right: 12px;
  }

  .img-tool-btn {
    height: 40px;
    padding: 0 13px;
    border-radius: 999px;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .save-notice {
    position: fixed;
    bottom: calc(var(--safe-bottom, 0px) + 52px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 90;
    padding: 6px 14px;
    border-radius: 999px;
    border: 1px solid var(--gold);
    background: rgba(15, 20, 17, 0.92);
    color: #fff;
    font-size: 13px;
    white-space: nowrap;
  }

  .img-list {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .img-card {
    width: 100%;
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg-raised);
    overflow: hidden;
    display: block;
  }

  .img-card img {
    width: 100%;
    height: auto;
    max-height: 60vh;
    object-fit: contain;
    display: block;
  }

  .lightbox {
    position: fixed;
    inset: 0;
    z-index: 80;
    background: rgba(0, 0, 0, 0.96);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    touch-action: none;
    user-select: none;
    padding: calc(var(--safe-top, 0px) + 12px) 12px calc(var(--safe-bottom, 0px) + 12px);
  }

  .lightbox-img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    display: block;
  }

  .lightbox-close {
    width: 40px;
    height: 40px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.35);
    background: rgba(0, 0, 0, 0.72);
    color: #fff;
    font-size: 24px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .lightbox-arrow {
    position: fixed;
    top: 50%;
    transform: translateY(-50%);
    width: 44px;
    height: 64px;
    border-radius: var(--radius);
    border: 1px solid rgba(255, 255, 255, 0.3);
    background: rgba(0, 0, 0, 0.55);
    color: #fff;
    font-size: 32px;
    line-height: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0;
  }

  .lightbox-arrow.prev {
    left: 8px;
  }

  .lightbox-arrow.next {
    right: 8px;
  }

  .lightbox-counter {
    position: fixed;
    bottom: calc(var(--safe-bottom, 0px) + 14px);
    left: 50%;
    transform: translateX(-50%);
    padding: 4px 12px;
    border-radius: 999px;
    background: rgba(0, 0, 0, 0.7);
    color: #fff;
    font-size: 13px;
  }

  p {
    margin: 0;
  }

  h2 {
    margin: 0 0 4px;
    font-size: 16px;
    color: var(--gold-bright);
  }

  .stash {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--line-strong);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid var(--line);
    padding: 4px 0;
  }

  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    background: transparent;
    border: none;
    color: var(--text);
    padding: 4px 0;
  }

  .static {
    padding: 8px 0;
  }

  .grow {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .act {
    padding: 8px 12px;
    white-space: nowrap;
  }

  .buy {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 2px;
  }

  .wide {
    margin-top: 6px;
    padding: 8px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .tiny {
    font-size: 11px;
  }

  .warn {
    color: var(--warn, #e0a040);
  }

  .ok {
    color: var(--good, #7fbf7f);
  }

  .empty {
    padding: 30px 10px;
    text-align: center;
  }

  .take-shade {
    position: fixed;
    inset: 0;
    z-index: 65;
    background: rgba(0, 0, 0, 0.72);
    display: flex;
    align-items: flex-end;
    justify-content: center;
  }

  .take-dialog {
    width: min(560px, 100%);
    max-height: 85vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    border-radius: 16px 16px 0 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
  }

  .take-head h3 {
    margin: 0;
    font-size: 18px;
  }

  .take-block {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .take-qty-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .coin-lbl {
    font-size: 14px;
  }

  .take-stepper {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .take-step {
    min-width: 38px;
    min-height: 38px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
    font-size: 18px;
    font-weight: 600;
  }

  .take-num {
    width: 68px;
    min-height: 38px;
    text-align: center;
    font-size: 17px;
    font-weight: 600;
    border-radius: 8px;
  }

  .take-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .take-pill {
    min-height: 32px;
    padding: 4px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-soft);
    font-size: 13px;
  }

  .take-pill.on {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 18%, var(--bg));
    color: var(--gold-bright);
    font-weight: 600;
  }

  .take-actions {
    display: flex;
    gap: 8px;
  }

  .take-btn {
    flex: 1;
    min-height: 44px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
  }

  .take-btn.primary {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 22%, var(--bg));
    color: var(--gold-bright);
  }
</style>
