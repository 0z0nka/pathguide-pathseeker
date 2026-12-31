<script lang="ts">
  import type { BuildOptionsRequest, BuildView, ItemCustomizeInfo, ItemCustomizeInput } from '@lodge/core';
  import { ItemCustomize, ItemIcon, iconUrl, type BuilderApi } from '@lodge/ui';
  import type { CoinFields, StashEdit, StashItemView, StashKind, StashView } from '../../shared/types';
  import LibraryPicker from './LibraryPicker.svelte';

  /**
   * Добыча, торговцы и картинки (0.1.7). Ведущий заводит контейнеры добычи,
   * торговцев и картинок; настраивает руны/материалы и свитки; управляет доступом для игроков.
   */
  interface Props {
    party: { id: string; name: string }[];
    strict?: boolean;
    oncard: (uuid: string, name: string) => void;
    onclose: () => void;
  }
  let { party, strict = true, oncard, onclose }: Props = $props();

  let stashes = $state<StashView[]>([]);
  let selectedId = $state<string | null>(null);
  let message = $state('');
  let busy = $state(false);
  let picking = $state(false);
  let newCoins = $state<CoinFields>({ pp: 0, gp: 0, sp: 0, cp: 0 });
  let customizing = $state<{ stashId: string; itemId: string; info: ItemCustomizeInfo } | null>(null);
  let previewImage = $state<string | null>(null);
  let selectedImgIds = $state<Set<string>>(new Set());
  let lastImgAnchor = $state<string | null>(null);
  let imgMenuFor = $state<string | null>(null);
  let batchMenuOpen = $state(false);
  let batchAudience = $state<string[]>([]);

  $effect(() => {
    void selectedId;
    selectedImgIds = new Set();
    lastImgAnchor = null;
    imgMenuFor = null;
    batchMenuOpen = false;
    batchAudience = [];
  });

  $effect(() => {
    void window.lodge.stashList().then((list) => (stashes = list));
    return window.lodge.onStashes((list) => {
      stashes = list;
    });
  });

  const selected = $derived(stashes.find((stash) => stash.id === selectedId) ?? stashes[0] ?? null);

  async function edit(change: StashEdit): Promise<boolean> {
    busy = true;
    try {
      const result = await window.lodge.stashEdit($state.snapshot(change) as StashEdit);
      message = result.ok ? '' : (result.error ?? 'Не получилось');
      return result.ok;
    } catch (err) {
      message = err instanceof Error ? err.message : 'Не получилось';
      return false;
    } finally {
      busy = false;
    }
  }

  async function create(kind: StashKind): Promise<void> {
    const before = new Set(stashes.map((stash) => stash.id));
    const defaultName = kind === 'loot' ? 'Новая добыча' : kind === 'merchant' ? 'Новый торговец' : 'Картинка';
    if (await edit({ op: 'create', kind, name: defaultName })) {
      const list = await window.lodge.stashList();
      stashes = list;
      selectedId = list.find((stash) => !before.has(stash.id))?.id ?? selectedId;
    }
  }

  async function openCustomize(stashId: string, item: StashItemView): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const info = await window.lodge.stashCustomizeInfo(stashId, item.id);
      if (!info) {
        message = 'Эту вещь нельзя настроить рунами или материалом';
        return;
      }
      message = '';
      customizing = { stashId, itemId: item.id, info };
    } catch (err) {
      message = err instanceof Error ? err.message : 'Не получилось открыть настройку';
    } finally {
      busy = false;
    }
  }

  const customizeApi: BuilderApi = {
    view: async () => ({} as BuildView),
    options: async (request: BuildOptionsRequest) => {
      if (!customizing || request.what !== 'runes') return [];
      return window.lodge.stashRuneOptions(customizing.stashId, request.itemId, request.search);
    },
    command: async () => ({ ok: true }),
  };

  async function saveCustomize(input: ItemCustomizeInput): Promise<string | null> {
    if (!customizing) return 'Предмет закрыт';
    const current = customizing;
    const result = await window.lodge.stashEdit({
      op: 'customize-item',
      stashId: current.stashId,
      itemId: current.itemId,
      input: $state.snapshot(input) as ItemCustomizeInput,
      strict,
    });
    if (!result.ok) return result.error ?? 'Не получилось сохранить';
    message = 'Предмет обновлён';
    return null;
  }

  async function addImagesDialog(stashId: string): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const res = await window.lodge.stashAddImages(stashId);
      if (!res.canceled) message = res.ok ? '' : (res.error ?? 'Не получилось добавить картинки');
    } catch (err) {
      message = err instanceof Error ? err.message : 'Не получилось добавить картинки';
    } finally {
      busy = false;
    }
  }

  async function pasteImageFromClipboard(stashId: string, payload: { bytes: number[]; mime: 'image/png' | 'image/jpeg' } | null = null): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      const res = await window.lodge.stashPasteImage(stashId, payload);
      message = res.ok ? '' : (res.error ?? 'Не получилось вставить картинку');
    } catch (err) {
      message = err instanceof Error ? err.message : 'Не получилось вставить картинку';
    } finally {
      busy = false;
    }
  }

  async function handlePaste(event: ClipboardEvent): Promise<void> {
    if (!selected || selected.kind !== 'image') return;
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return;
    const items = [...(event.clipboardData?.items ?? [])];
    const imageItem = items.find((item) => item.type === 'image/png' || item.type === 'image/jpeg');
    if (imageItem) {
      event.preventDefault();
      const file = imageItem.getAsFile();
      if (!file) return;
      const bytes = Array.from(new Uint8Array(await file.arrayBuffer()));
      await pasteImageFromClipboard(selected.id, { bytes, mime: imageItem.type === 'image/jpeg' ? 'image/jpeg' : 'image/png' });
      return;
    }
    event.preventDefault();
    await pasteImageFromClipboard(selected.id, null);
  }

  const COINS: (keyof CoinFields)[] = ['pp', 'gp', 'sp', 'cp'];
  const LABEL: Record<keyof CoinFields, string> = { pp: 'пм', gp: 'зм', sp: 'см', cp: 'мм' };
  const num = (value: string): number => Math.max(0, Math.trunc(Number(value.replace(',', '.'))) || 0);

  /** Цена торговца: «1 зм 5 см» — свои монеты, пусто — как в книге. */
  function parsePrice(text: string): CoinFields | null {
    const clean = text.trim().toLowerCase();
    if (!clean) return null;
    const coins: CoinFields = { pp: 0, gp: 0, sp: 0, cp: 0 };
    const pattern = /(\d+)\s*(пм|зм|см|мм)?/g;
    let match: RegExpExecArray | null;
    let any = false;
    while ((match = pattern.exec(clean))) {
      any = true;
      const unit = ({ пм: 'pp', зм: 'gp', см: 'sp', мм: 'cp' } as const)[(match[2] ?? 'зм') as 'пм' | 'зм' | 'см' | 'мм'];
      coins[unit] += Number(match[1]);
    }
    return any ? coins : null;
  }
  const priceText = (coins: CoinFields | null): string => (coins ? COINS.filter((key) => coins[key] > 0).map((key) => `${coins[key]} ${LABEL[key]}`).join(' ') : '');

  function audienceHas(stash: StashView, actorId: string): boolean {
    return stash.shown && (stash.audience === 'all' || stash.audience.includes(actorId));
  }

  function toggleAudience(stash: StashView, actorId: string, on: boolean): void {
    const current = stash.shown ? (stash.audience === 'all' ? party.map((member) => member.id) : [...stash.audience]) : [];
    const next = on ? [...new Set([...current, actorId])] : current.filter((id) => id !== actorId);
    void edit({ op: 'update', stashId: stash.id, shown: next.length > 0, audience: next });
  }

  function selectImages(images: StashView['images'], id: string, event: MouseEvent, fromCheckbox: boolean): void {
    if (event.shiftKey && lastImgAnchor) {
      const a = images.findIndex((i) => i.id === lastImgAnchor);
      const b = images.findIndex((i) => i.id === id);
      if (a >= 0 && b >= 0) {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        const turnOn = fromCheckbox ? (event.currentTarget as HTMLInputElement).checked : true;
        const next = new Set(selectedImgIds);
        for (let idx = lo; idx <= hi; idx++) {
          if (turnOn) next.add(images[idx]!.id);
          else next.delete(images[idx]!.id);
        }
        selectedImgIds = next;
        window.getSelection()?.removeAllRanges();
        return;
      }
    }
    const next = new Set(selectedImgIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selectedImgIds = next;
    lastImgAnchor = id;
  }

  function imgVisSummary(img: StashView['images'][number]): string {
    if (!img.visible) return 'Скрыто';
    if (!img.visibleTo) return 'Всем';
    if (img.visibleTo.length === 0) return 'Скрыто';
    const names = img.visibleTo.map((id) => party.find((m) => m.id === id)?.name ?? '').filter(Boolean);
    return names.length ? names.join(', ') : `${img.visibleTo.length} игр.`;
  }

  function imgHasActor(img: StashView['images'][number], actorId: string): boolean {
    return img.visible && (!img.visibleTo || img.visibleTo.includes(actorId));
  }

  function toggleImgActor(stashId: string, img: StashView['images'][number], actorId: string, on: boolean): void {
    const current = img.visible ? (img.visibleTo ? [...img.visibleTo] : party.map((m) => m.id)) : [];
    const next = on ? [...new Set([...current, actorId])] : current.filter((id) => id !== actorId);
    void edit({ op: 'image-visibility', stashId, imageIds: [img.id], visible: next.length > 0, visibleTo: next });
  }

  async function applyBatchVisibility(stashId: string, visible: boolean, visibleTo: string[] | null): Promise<void> {
    const ids = [...selectedImgIds];
    if (!ids.length) return;
    batchMenuOpen = false;
    await edit({ op: 'image-visibility', stashId, imageIds: ids, visible, visibleTo });
  }

  function give(stash: StashView, target: HTMLSelectElement, part: { itemId?: string; pileId?: string }): void {
    const actorId = target.value;
    target.value = '';
    if (actorId) void edit({ op: 'give', stashId: stash.id, actorId, ...part });
  }

  const stashIcon = (kind: StashKind): string => (kind === 'loot' ? '📦' : kind === 'merchant' ? '🛒' : '🖼');
  const stashKindLabel = (kind: StashKind): string => (kind === 'loot' ? 'добыча' : kind === 'merchant' ? 'торговец' : 'картинка');
</script>

<svelte:window
  onkeydown={(event) => {
    if (event.key !== 'Escape') return;
    if (previewImage) previewImage = null;
    else if (customizing) customizing = null;
    else if (picking) picking = false;
    else onclose();
  }}
  onpaste={(event) => void handlePaste(event)}
/>

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Добыча и торговцы">
    <header>
      <h3>Добыча, торговцы и картинки</h3>
      <button class="plain" onclick={onclose}>Закрыть</button>
    </header>
    {#if message}<p class="warn">{message}</p>{/if}
    <div class="body">
      <aside>
        <div class="stash-list">
          {#each stashes as stash (stash.id)}
            {@const isShown = stash.kind === 'image' ? stash.images.some((i) => i.visible) : stash.shown}
            <button class="stash" class:active={selected?.id === stash.id} onclick={() => (selectedId = stash.id)}>
              <span class="stash-title">
                {#if isShown}<span class="vis-dot" title="Видно игрокам"></span>{/if}
                <span>{stashIcon(stash.kind)} {stash.name}</span>
              </span>
              <span class="dim small">
                {#if stash.kind === 'image'}
                  {@const shownCount = stash.images.filter((i) => i.visible).length}
                  {shownCount ? `видно: ${shownCount}/${stash.images.length}` : 'скрыто'} · {stash.images.length} изобр.
                {:else}
                  {stash.shown ? (stash.audience === 'all' ? 'видят все' : `видят: ${stash.audience.length}`) : 'скрыто'} · {stash.items.length} вещ.
                {/if}
              </span>
            </button>
          {:else}
            <p class="dim small">Пока пусто. Заведи добычу («Сундук в склепе»), торговца или картинку.</p>
          {/each}
        </div>
        <div class="stash-add">
          <button disabled={busy} onclick={() => void create('loot')}>＋ Добыча</button>
          <button disabled={busy} onclick={() => void create('merchant')}>＋ Торговец</button>
          <button disabled={busy} onclick={() => void create('image')}>＋ Картинка</button>
        </div>
      </aside>

      {#if selected}
        {@const stash = selected}
        <section>
          <div class="line">
            <input class="name" type="text" value={stash.name} maxlength="60" aria-label="Название" onchange={(event) => void edit({ op: 'update', stashId: stash.id, name: event.currentTarget.value })} />
            <span class="dim">{stashKindLabel(stash.kind)}</span>
            <button class="plain danger" disabled={busy} onclick={() => void edit({ op: 'remove', stashId: stash.id })}>Удалить</button>
          </div>
          {#if stash.kind !== 'image'}
            <div class="line vis-bar">
              <span class="dim small">Видят:</span>
              <button class="vis-btn" class:active={!stash.shown} disabled={busy} onclick={() => void edit({ op: 'update', stashId: stash.id, shown: false, audience: [] })}>Скрыто</button>
              <button class="vis-btn" class:active={stash.shown && stash.audience === 'all'} disabled={busy} onclick={() => void edit({ op: 'update', stashId: stash.id, shown: true, audience: 'all' })}>Всем</button>
              {#each party as member (member.id)}
                <label class="who"><input type="checkbox" checked={audienceHas(stash, member.id)} disabled={busy} onchange={(event) => toggleAudience(stash, member.id, event.currentTarget.checked)} /> {member.name}</label>
              {/each}
            </div>
          {/if}

          {#if stash.kind === 'image'}
            <div class="line">
              <button disabled={busy} onclick={() => void addImagesDialog(stash.id)}>＋ Загрузить (PNG/JPEG)</button>
              <button class="plain" disabled={busy} onclick={() => void pasteImageFromClipboard(stash.id, null)}>Вставить из буфера (Ctrl+V)</button>
              <span class="dim small">Новые картинки скрыты, пока не покажешь игрокам.</span>
            </div>

            {#if stash.images.length}
              <div class="line batch-bar">
                <button
                  class="vis-btn"
                  onclick={() => {
                    selectedImgIds = selectedImgIds.size === stash.images.length ? new Set() : new Set(stash.images.map((i) => i.id));
                  }}
                >
                  {selectedImgIds.size === stash.images.length ? 'Снять выбор' : 'Выбрать все'}
                </button>
                {#if selectedImgIds.size > 0}
                  <span class="dim small">Выбрано {selectedImgIds.size}:</span>
                  <button class="vis-btn" disabled={busy} onclick={() => void applyBatchVisibility(stash.id, true, null)}>Показать всем</button>
                  <span class="pop-wrap">
                    <button class="vis-btn" disabled={busy} onclick={() => {
                      if (!batchMenuOpen) batchAudience = party.map((m) => m.id);
                      batchMenuOpen = !batchMenuOpen;
                    }}>Выбранным ▾</button>
                    {#if batchMenuOpen}
                      <span class="vis-menu">
                        {#each party as member (member.id)}
                          <label class="who">
                            <input
                              type="checkbox"
                              checked={batchAudience.includes(member.id)}
                              onchange={(e) => {
                                batchAudience = e.currentTarget.checked ? [...batchAudience, member.id] : batchAudience.filter((id) => id !== member.id);
                              }}
                            /> {member.name}
                          </label>
                        {/each}
                        <button class="primary small-act" disabled={busy || batchAudience.length === 0} onclick={() => void applyBatchVisibility(stash.id, true, batchAudience)}>Показать</button>
                      </span>
                    {/if}
                  </span>
                  <button class="vis-btn" disabled={busy} onclick={() => void applyBatchVisibility(stash.id, false, null)}>Скрыть</button>
                {/if}
              </div>
              <div class="image-grid">
                {#each stash.images as img (img.id)}
                  <div class="image-tile" class:shown={img.visible} class:picked={selectedImgIds.has(img.id)}>
                    <label class="image-check" title="Выбрать картинку (Shift+клик — диапазон)">
                      <input type="checkbox" checked={selectedImgIds.has(img.id)} onclick={(event) => { event.stopPropagation(); selectImages(stash.images, img.id, event, true); }} />
                    </label>
                    <button
                      type="button"
                      class="image-open"
                      onclick={(event) => {
                        if (event.shiftKey || event.ctrlKey || event.metaKey) {
                          event.preventDefault();
                          selectImages(stash.images, img.id, event, false);
                        } else {
                          previewImage = img.img;
                        }
                      }}
                      title="Открыть покрупнее (Shift+клик — выбрать диапазон, Ctrl+клик — выбрать)"
                    >
                      <img src={iconUrl(img.img)} alt="" />
                    </button>
                    <button
                      type="button"
                      class="mini danger image-del"
                      aria-label="Удалить картинку"
                      disabled={busy}
                      onclick={() => void edit({ op: 'remove-image', stashId: stash.id, imageId: img.id })}
                    >
                      ×
                    </button>
                    <div class="image-vis">
                      <button
                        type="button"
                        class="vis-chip"
                        class:active={!img.visible}
                        disabled={busy}
                        title="Скрыть картинку"
                        onclick={() => void edit({ op: 'image-visibility', stashId: stash.id, imageIds: [img.id], visible: false, visibleTo: null })}
                      >Скрыто</button>
                      <button
                        type="button"
                        class="vis-chip"
                        class:active={img.visible && !img.visibleTo}
                        disabled={busy}
                        title="Показать всем игрокам"
                        onclick={() => void edit({ op: 'image-visibility', stashId: stash.id, imageIds: [img.id], visible: true, visibleTo: null })}
                      >Всем</button>
                      <span class="pop-wrap">
                        <button
                          type="button"
                          class="vis-chip"
                          class:active={img.visible && Array.isArray(img.visibleTo) && img.visibleTo.length > 0}
                          disabled={busy}
                          title={imgVisSummary(img)}
                          onclick={() => (imgMenuFor = imgMenuFor === img.id ? null : img.id)}
                        >Игроки ▾</button>
                        {#if imgMenuFor === img.id}
                          <span class="vis-menu up">
                            {#each party as member (member.id)}
                              <label class="who">
                                <input type="checkbox" checked={imgHasActor(img, member.id)} disabled={busy} onchange={(e) => toggleImgActor(stash.id, img, member.id, e.currentTarget.checked)} /> {member.name}
                              </label>
                            {/each}
                          </span>
                        {/if}
                      </span>
                    </div>
                  </div>
                {/each}
              </div>
            {:else}
              <p class="dim small">Картинок пока нет. Загрузи файлы PNG/JPEG или нажми Ctrl+V.</p>
            {/if}
          {:else}
            {#if stash.kind === 'merchant'}
              <div class="line">
                <label title="По правилам торговец покупает за полцены, а сокровища — по полной"><input type="checkbox" checked={stash.fullPrice} onchange={(event) => void edit({ op: 'update', stashId: stash.id, fullPrice: event.currentTarget.checked })} /> покупает всё по полной цене</label>
                <span class="dim small">Иначе — полцены, сокровища (камни, предметы искусства) — полная. Количество пусто — «сколько угодно».</span>
              </div>
            {/if}

            <div class="items">
              {#each stash.items as item (item.id)}
                <div class="item" class:spent={item.quantity === 0}>
                  <ItemIcon img={item.img} kind="equipment" type={item.type} size={28} />
                  <button class="item-name plain-link" disabled={!item.uuid} onclick={() => item.uuid && oncard(item.uuid, item.realName)} title="Описание">
                    {item.realName}{#if !item.identified}<span class="tag" title="Игроки видят: {item.name}">не опознано: «{item.name}»</span>{/if}
                    <span class="dim small">ур. {item.level} · {item.bookPrice}</span>
                  </button>
                  <input
                    class="qty"
                    type="text"
                    inputmode="numeric"
                    aria-label="Сколько"
                    placeholder={stash.kind === 'merchant' ? '∞' : ''}
                    value={item.quantity ?? ''}
                    onchange={(event) => void edit({ op: 'item', stashId: stash.id, itemId: item.id, quantity: event.currentTarget.value.trim() === '' && stash.kind === 'merchant' ? null : num(event.currentTarget.value) })}
                  />
                  {#if stash.kind === 'merchant'}
                    <input class="price" type="text" aria-label="Цена" placeholder={item.bookPrice} value={priceText(item.price)} title="Своя цена за пачку: «1 зм 5 см»; пусто — как в книге" onchange={(event) => void edit({ op: 'item', stashId: stash.id, itemId: item.id, price: parsePrice(event.currentTarget.value) })} />
                  {/if}
                  {#if item.customizable}
                    <button class="mini" title="Настроить руны, драгоценный материал и название" disabled={busy} onclick={() => void openCustomize(stash.id, item)}>Настроить</button>
                  {/if}
                  <button class="mini" title={item.identified ? 'Сделать неопознанной: игроки увидят только «странное» название' : 'Опознана: игроки увидят настоящее название'} onclick={() => void edit({ op: 'item', stashId: stash.id, itemId: item.id, identified: !item.identified })}>{item.identified ? 'опознано' : 'не опознано'}</button>
                  {#if stash.kind === 'loot'}
                    {#if (item.quantity ?? 0) > 1}<button class="mini" title="Отделить одну штуку отдельной строкой: раздать троим" onclick={() => void edit({ op: 'split-item', stashId: stash.id, itemId: item.id, count: 1 })}>Разделить</button>{/if}
                    <select class="give" aria-label="Отдать" onchange={(event) => give(stash, event.currentTarget, { itemId: item.id })}>
                      <option value="">Отдать…</option>
                      {#each party as member (member.id)}<option value={member.id}>{member.name}</option>{/each}
                    </select>
                  {/if}
                  <button class="mini danger" aria-label="Убрать" onclick={() => void edit({ op: 'remove-item', stashId: stash.id, itemId: item.id })}>×</button>
                </div>
              {:else}
                <p class="dim small">Вещей нет.</p>
              {/each}
              <button disabled={busy} onclick={() => (picking = true)}>＋ Вещь из библиотеки</button>
            </div>

            {#if stash.kind === 'loot'}
              <h4>Монеты</h4>
              {#each stash.piles as pile (pile.id)}
                <div class="item">
                  <span class="coins">
                    {#each COINS as key (key)}
                      <label><input type="text" inputmode="numeric" value={pile.coins[key]} aria-label={LABEL[key]} onchange={(event) => void edit({ op: 'pile', stashId: stash.id, pileId: pile.id, coins: { ...pile.coins, [key]: num(event.currentTarget.value) } })} />{LABEL[key]}</label>
                    {/each}
                  </span>
                  <select class="give" aria-label="Разделить" onchange={(event) => {
                    const parts = Number(event.currentTarget.value);
                    event.currentTarget.value = '';
                    if (parts > 1) void edit({ op: 'split-pile', stashId: stash.id, pileId: pile.id, parts });
                  }}>
                    <option value="">Разделить…</option>
                    {#each [2, 3, 4, 5, 6] as parts (parts)}<option value={parts}>на {parts}</option>{/each}
                  </select>
                  <select class="give" aria-label="Отдать" onchange={(event) => give(stash, event.currentTarget, { pileId: pile.id })}>
                    <option value="">Отдать…</option>
                    {#each party as member (member.id)}<option value={member.id}>{member.name}</option>{/each}
                  </select>
                  <button class="mini danger" aria-label="Убрать монеты" onclick={() => void edit({ op: 'remove-pile', stashId: stash.id, pileId: pile.id })}>×</button>
                </div>
              {/each}
              <div class="item">
                <span class="coins">
                  {#each COINS as key (key)}
                    <label><input type="text" inputmode="numeric" value={newCoins[key]} aria-label={LABEL[key]} onchange={(event) => (newCoins = { ...newCoins, [key]: num(event.currentTarget.value) })} />{LABEL[key]}</label>
                  {/each}
                </span>
                <button disabled={busy} onclick={async () => {
                  if (await edit({ op: 'pile', stashId: stash.id, coins: newCoins })) newCoins = { pp: 0, gp: 0, sp: 0, cp: 0 };
                }}>＋ Монеты</button>
              </div>
            {/if}
          {/if}
        </section>
      {/if}
    </div>
  </div>
</div>

{#if picking && selected && selected.kind !== 'image'}
  <LibraryPicker
    title={selected.kind === 'loot' ? `В добычу «${selected.name}»` : `Торговцу «${selected.name}»`}
    tabs={[{ id: 'equipment', label: 'Снаряжение' }]}
    {busy}
    withCount
    maxCount={999}
    onpick={async (uuid, count, _dur, spellUuid) => {
      if (await edit({ op: 'add-item', stashId: selected!.id, uuid, quantity: count, ...(spellUuid ? { spellUuid } : {}) })) {
        message = 'Вещь добавлена';
      }
    }}
    onclose={() => (picking = false)}
  />
{/if}

{#if customizing}
  <ItemCustomize
    api={customizeApi}
    itemId={customizing.itemId}
    info={customizing.info}
    {strict}
    coinsCopper={0}
    hideSpendCoins
    zIndex={65}
    {busy}
    {oncard}
    onsave={(input) => saveCustomize(input)}
    onclose={() => (customizing = null)}
  />
{/if}

{#if previewImage}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="preview-shade" onclick={() => (previewImage = null)}>
    <img class="preview-img" src={iconUrl(previewImage)} alt="" />
    <button type="button" class="preview-close" aria-label="Закрыть" onclick={() => (previewImage = null)}>×</button>
  </div>
{/if}

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(1040px, 94vw);
    height: min(760px, 82vh);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    background: var(--bg-raised);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
  }

  header,
  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  header {
    justify-content: space-between;
  }

  h3,
  h4 {
    margin: 0;
  }

  .body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 250px 1fr;
    gap: 14px;
  }

  aside {
    display: flex;
    flex-direction: column;
    min-height: 0;
    gap: 8px;
    border-right: 1px solid var(--line);
    padding-right: 10px;
  }

  .stash-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .stash-add {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding-top: 8px;
    border-top: 1px solid var(--line);
    flex-shrink: 0;
  }

  .stash-add button {
    padding: 6px 10px;
    font-size: 13px;
    text-align: left;
  }

  .stash {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    text-align: left;
    padding: 7px 9px;
  }

  .stash-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
  }

  .vis-dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--hp-good);
    flex-shrink: 0;
  }

  .stash.active {
    border-color: var(--gold-dim);
    background: var(--bg-panel);
  }

  section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    overflow-y: auto;
    min-height: 0;
  }

  .name {
    flex: 1;
    min-width: 200px;
    font-size: 16px;
  }

  .items {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 0;
    border-bottom: 1px solid var(--line);
  }

  .item.spent {
    opacity: 0.5;
  }

  .item-name {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    text-align: left;
    background: transparent;
    border: none;
    color: var(--text);
    padding: 0;
  }

  .qty {
    width: 52px;
    text-align: center;
  }

  .price {
    width: 110px;
  }

  .coins {
    flex: 1;
    display: flex;
    gap: 8px;
  }

  .coins input {
    width: 56px;
    text-align: center;
    margin-right: 3px;
  }

  .tag {
    margin-left: 6px;
    font-size: 11px;
    color: var(--gold-bright);
  }

  .who {
    white-space: nowrap;
  }

  .give {
    max-width: 130px;
  }

  .image-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    gap: 10px;
    padding: 4px 0;
    user-select: none;
  }

  .image-tile {
    position: relative;
    display: flex;
    flex-direction: column;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    background: var(--bg);
    overflow: visible;
  }

  .image-tile.shown {
    border-color: var(--gold);
  }

  .image-tile.picked {
    outline: 2px solid var(--gold-bright);
  }

  .image-check {
    position: absolute;
    top: 4px;
    left: 4px;
    z-index: 2;
    padding: 2px;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.55);
  }

  .image-open {
    width: 100%;
    aspect-ratio: 4 / 3;
    padding: 0;
    border: none;
    background: transparent;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    overflow: hidden;
  }

  .image-open img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }

  .image-del {
    position: absolute;
    top: 4px;
    right: 4px;
    z-index: 2;
  }

  .image-vis {
    display: flex;
    gap: 3px;
    padding: 4px;
    border-top: 1px solid var(--line);
    background: var(--bg-raised);
    flex-wrap: wrap;
  }

  .vis-bar,
  .batch-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .vis-btn,
  .vis-chip {
    font-size: 12px;
    padding: 2px 7px;
    border-radius: 12px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text-dim);
  }

  .vis-chip {
    font-size: 11px;
    padding: 1px 6px;
  }

  .vis-btn.active,
  .vis-chip.active {
    background: var(--green-deep);
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .pop-wrap {
    position: relative;
  }

  .vis-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 40;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 150px;
    padding: 8px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.7);
  }

  .vis-menu.up {
    top: auto;
    bottom: calc(100% + 4px);
  }

  .small-act {
    margin-top: 4px;
    padding: 3px 8px;
    font-size: 12px;
  }

  .preview-shade {
    position: fixed;
    inset: 0;
    z-index: 90;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.9);
    padding: 20px;
  }

  .preview-img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }

  .preview-close {
    position: fixed;
    top: 14px;
    right: 18px;
    font-size: 26px;
    line-height: 1;
    padding: 4px 12px;
  }

  .warn {
    color: var(--warn, #e0a040);
    margin: 0;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
