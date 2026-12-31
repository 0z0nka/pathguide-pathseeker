<script lang="ts">
  import { backStack, Builder, ItemIcon, PdfExportDialog, sheetTabToBuilderSection, type BuilderSection, type PdfDialogAction, type PdfDialogOptions } from '@lodge/ui';
  import type { BuildView } from '@lodge/core';
  import { connection } from '../lib/connection.svelte';
  import { favorites } from '../lib/favorites.svelte';
  import { saveFile } from '../lib/native';
  import { exportCharacterPdfOnPhone } from '../lib/pdf-export';
  import { rules } from '../lib/rules.svelte';
  import { nextPaint, ui } from '../lib/ui.svelte';
  import { heroSync } from '../lib/hero-sync.svelte';
  import { workshop } from '../lib/workshop.svelte';
  import SheetScreen from './SheetScreen.svelte';

  /**
   * «Персонажи»: свои персонажи игрока — список, конструктор и лист.
   * Работает без ноутбука и без интернета: всё считает движок правил на самом телефоне.
   */
  let confirmRemove = $state<{ id: string; name: string } | null>(null);
  let menu = $state<string | null>(null);
  let note = $state('');
  let fileInput = $state<HTMLInputElement | null>(null);
  let openingBuilder = $state(false);
  let charInitialBuild = $state<BuildView | null>(null);
  let charBuilderSection = $state<BuilderSection>('basics');
  let openingCharId = $state<string | null>(null);
  let listAction = $state<'create' | 'import' | null>(null);
  let pdfTarget = $state<{ id: string; name: string } | null>(null);
  let pdfBusy = $state(false);
  let pdfError = $state('');

  function openPdf(id: string, name: string): void {
    menu = null;
    note = '';
    pdfError = '';
    pdfTarget = { id, name };
  }

  async function runPdf(options: PdfDialogOptions, action: PdfDialogAction): Promise<void> {
    if (!pdfTarget || pdfBusy) return;
    pdfBusy = true;
    pdfError = '';
    await nextPaint();
    try {
      const res = await exportCharacterPdfOnPhone(pdfTarget.id, options, action);
      if (res.ok) {
        const msg = action === 'share' ? `Лист PDF подготовлен (${res.pageCount ?? 1} стр.).` : `PDF «${res.fileName ?? ''}» сохранён.`;
        pdfTarget = null;
        if (workshop.openId) workshop.notice = msg;
        else note = msg;
      } else if (!res.canceled) {
        pdfError = res.error ?? 'Не удалось создать PDF';
      }
    } finally {
      pdfBusy = false;
    }
  }

  $effect(() => {
    if (!workshop.loaded) void workshop.refresh();
    // Описания на этом экране собирает сам телефон.
    ui.localCards = (request) => workshop.card(request);
    return () => {
      ui.localCards = null;
    };
  });

  // «Назад»: из открытого персонажа — к списку «Героев»; меню «⋯» и вопрос «Удалить?» — закрыть.
  const isOpen = $derived(workshop.openId !== null);
  $effect(() => {
    if (!isOpen) return;
    return backStack.push(() => workshop.close());
  });
  const menuOpen = $derived(menu !== null);
  $effect(() => {
    if (!menuOpen) return;
    return backStack.push(() => (menu = null));
  });
  const removeAsked = $derived(confirmRemove !== null);
  $effect(() => {
    if (!removeAsked) return;
    return backStack.push(() => (confirmRemove = null));
  });

  const date = (ms: number): string => new Date(ms).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const busy = $derived(workshop.working !== '' || openingCharId !== null || listAction !== null);

  async function toggleCharBuilder(tab?: string): Promise<void> {
    if (workshop.building) {
      workshop.building = false;
      charInitialBuild = null;
      return;
    }
    if (openingBuilder) return;
    charBuilderSection = sheetTabToBuilderSection(tab);
    openingBuilder = true;
    await nextPaint();
    const built = await workshop.prepareBuilder();
    openingBuilder = false;
    if (built) {
      charInitialBuild = built;
      workshop.building = true;
    }
  }

  async function create(): Promise<void> {
    note = '';
    listAction = 'create';
    await nextPaint();
    try {
      await workshop.create('Новый персонаж');
    } finally {
      listAction = null;
    }
  }

  async function open(id: string): Promise<void> {
    note = '';
    menu = null;
    charInitialBuild = null;
    openingCharId = id;
    await nextPaint();
    try {
      await workshop.open(id);
    } finally {
      openingCharId = null;
    }
  }

  /** Имя файла — латиницей : кириллицу не все облака и почты переносят целой. */
  function fileName(name: string): string {
    const map: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };
    const latin = [...name.toLowerCase()].map((char) => map[char] ?? char).join('');
    return `${latin.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'personazh'}.json`;
  }

  async function toFile(id: string): Promise<void> {
    menu = null;
    note = '';
    try {
      const file = await workshop.fileOf(id);
      if (!file) throw new Error('Этого персонажа в памяти телефона уже нет');
      note = (await saveFile(fileName(file.name), file.text)) ? `«${file.name}» сохранён в файл.` : '';
    } catch (error) {
      note = `Файл не сохранился: ${(error as Error).message}`;
    }
  }

  async function fromFile(event: Event): Promise<void> {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    note = '';
    if (file.size > 5_000_000) {
      note = 'Файл слишком большой для персонажа.';
      return;
    }
    listAction = 'import';
    await nextPaint();
    try {
      await workshop.importFile(await file.text());
    } finally {
      listAction = null;
    }
  }

  async function toLodge(id: string): Promise<void> {
    menu = null;
    note = '';
    await workshop.connectToLodge(id);
  }

  const online = $derived(connection.status === 'online');
  /** Подпись героя из кампании (п. 12): откуда он и как сейчас с Ложей. */
  function linkLine(id: string): string | null {
    const link = heroSync.links[id];
    if (!link) return null;
    const where = link.campaign ? `из кампании «${link.campaign}»` : 'из кампании Ведущего';
    if (heroSync.ownId !== id || !online) return where;
    if (heroSync.state === 'ok') return `${where} · на связи, правки идут в обе стороны`;
    if (heroSync.state === 'wait') return `${where} · Ведущий выбирает версию`;
    if (heroSync.state === 'linking') return `${where} · сверяется с Ложей`;
    return where;
  }
  const openLinked = $derived(workshop.openId ? Boolean(heroSync.links[workshop.openId]) : false);

  async function remove(): Promise<void> {
    const target = confirmRemove;
    confirmRemove = null;
    if (target) await workshop.remove(target.id);
  }
</script>

{#if workshop.openId}
  <div class="open">
    {#if workshop.error}<div class="error">{workshop.error} <button class="plain" onclick={() => (workshop.error = '')}>скрыть</button></div>{/if}
    {#if workshop.notice}<div class="note-bar">{workshop.notice} <button class="plain" onclick={() => (workshop.notice = '')}>скрыть</button></div>{/if}
    {#if workshop.importReport}
      <details class="report" open>
        <summary>
          <span class="report-title">Импорт из Pathbuilder: {workshop.importReport.length ? `заметок ${workshop.importReport.length}` : 'всё перенеслось'}</span>
          <button
            class="report-close"
            type="button"
            aria-label="Закрыть отчёт импорта"
            onclick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              workshop.importReport = null;
            }}>×</button>
        </summary>
        {#each workshop.importReport as item, index (index)}<p><b>{item.name}</b>: {item.note}</p>{/each}
      </details>
    {/if}
    <div class="content">
      <SheetScreen
        own={{ sheet: workshop.sheet, links: workshop.links }}
        building={workshop.building}
        openingBuilder={openingBuilder || (Boolean(workshop.working) && !workshop.sheet)}
        ontoggleBuild={(tab) => void toggleCharBuilder(tab)}
        onexportpdf={workshop.openId && rules.available ? () => openPdf(workshop.openId!, workshop.openName) : undefined}
      >
        {#snippet builder()}
          <Builder
            api={workshop.api}
            stamp={workshop.stamp}
            embedded
            ownFreeArchetype={!openLinked}
            onstrict={(value) => workshop.setStrict(value)}
            oncard={(uuid, name) => void ui.openCard(name, { uuid })}
            onitem={(itemId, name) => void ui.openCard(name, { itemId })}
            ondetail={(option, detail) => void ui.openCard(option.name, { uuid: option.uuid }, detail)}
            favorites={favorites.items}
            ontogglefavorite={(uuid) => favorites.toggle(uuid)}
            initialView={charInitialBuild}
            initialSection={charBuilderSection}
            fullscreenPicker
          />
        {/snippet}
      </SheetScreen>
    </div>
  </div>
{:else}
  <div class="list-screen">
    <h2>Свои персонажи</h2>
    <p class="dim small">Собираются и хранятся на этом телефоне — ноутбук и интернет не нужны.</p>

    <div class="actions">
      <button class="primary action-btn" disabled={busy || !rules.available} onclick={() => void create()}>
        {#if listAction === 'create'}<span class="btn-spin" aria-hidden="true"></span> Открываю…{:else}＋ Новый персонаж{/if}
      </button>
      <button class="action-btn" disabled={busy || !rules.available} onclick={() => fileInput?.click()}>
        {#if listAction === 'import'}<span class="btn-spin" aria-hidden="true"></span> Импорт…{:else}Из JSON…{/if}
      </button>
      <input bind:this={fileInput} type="file" accept=".json,application/json,text/plain,application/octet-stream" hidden onchange={(event) => void fromFile(event)} />
    </div>
    {#if !rules.available}<p class="warn">Движку правил недоступна база правил — обнови Путеискатель.</p>{/if}
    {#if workshop.working}<p class="working">{workshop.working}</p>{/if}
    {#if workshop.error}<p class="error">{workshop.error}</p>{/if}
    {#if note}<p class="note">{note}</p>{/if}
    {#if workshop.notice}<p class="note">{workshop.notice} <button class="plain" onclick={() => (workshop.notice = '')}>скрыть</button></p>{/if}
    {#if heroSync.notice}<p class="note">{heroSync.notice} <button class="plain" onclick={() => (heroSync.notice = '')}>скрыть</button></p>{/if}

    <div class="chars">
      {#each workshop.list as character (character.id)}
        <div class="char">
          <button class="char-main" disabled={busy} onclick={() => void open(character.id)}>
            <ItemIcon img={character.img} kind="character" size={40} />
            <span class="grow">
              <span class="char-name">{character.name}{#if character.origin === 'lodge'}<span class="tag" title="Лист, выданный Ведущим и сохранённый себе">от Ведущего</span>{/if}</span>
              <span class="dim small">{character.summary || `Уровень ${character.level}`} · {date(character.updatedAt)}</span>
              {#if linkLine(character.id)}<span class="linked small">📱⇄💻 {linkLine(character.id)}</span>{/if}
            </span>
            {#if openingCharId === character.id}<span class="btn-spin" aria-hidden="true"></span>{/if}
          </button>
          <button class="more" aria-label="Действия с персонажем" aria-expanded={menu === character.id} onclick={() => (menu = menu === character.id ? null : character.id)}>⋯</button>
        </div>
        {#if menu === character.id}
          <div class="menu">
            {#if online && !heroSync.links[character.id]}<button class="wide-cell" disabled={busy} title="Прислать Ведущему: в кампании появится копия, дальше правки идут в обе стороны" onclick={() => void toLodge(character.id)}>Подключить к Ложе</button>{/if}
            {#if rules.available}<button class="wide-cell" disabled={busy} onclick={() => openPdf(character.id, character.name)}>Лист в PDF…</button>{/if}
            <button disabled={busy} onclick={() => void toFile(character.id)}>В JSON…</button>
            <button disabled={busy} title="Отдельная копия на телефоне: правильную версию тогда не удалить и не перезаписать случайно" onclick={() => ((menu = null), void workshop.duplicate(character.id))}>Копия</button>
            <button class="danger" disabled={busy} onclick={() => ((menu = null), (confirmRemove = { id: character.id, name: character.name }))}>Удалить</button>
          </div>
        {/if}
      {:else}
        {#if workshop.loaded}<p class="dim empty">Персонажей пока нет. Нажми «Новый персонаж» — откроется конструктор.</p>{/if}
      {/each}
    </div>
  </div>
{/if}

{#if pdfTarget}
  <PdfExportDialog
    actorName={pdfTarget.name}
    mode="mobile"
    busy={pdfBusy}
    error={pdfError}
    onsubmit={(opts, act) => void runPdf(opts, act)}
    oncancel={() => (pdfTarget = null)}
  />
{/if}

{#if confirmRemove}
  <div class="shade">
    <div class="dialog" role="dialog" aria-label="Удалить персонажа">
      <h3>Удалить персонажа?</h3>
      <p>«{confirmRemove.name}» исчезнет из памяти телефона. Вернуть его будет нельзя — разве что из файла, если ты его сохранял.</p>
      <div class="dialog-actions">
        <button onclick={() => (confirmRemove = null)}>Оставить</button>
        <button class="danger" onclick={() => void remove()}>Удалить</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .open {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }

  .list-screen {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 12px 24px;
  }

  h2 {
    font-size: 20px;
  }

  p {
    margin: 0;
  }

  .actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .action-btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
  }

  .btn-spin {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid var(--line-strong);
    border-top-color: var(--gold-bright);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
    flex: none;
  }

  @keyframes spin {
    to { transform: rotate(360deg); }
  }

  .chars {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--line);
  }

  .char {
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--line);
  }

  .char-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 4px;
    border: none;
    border-radius: 0;
    background: transparent;
    text-align: left;
  }

  .grow {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .char-name {
    overflow-wrap: anywhere;
    font-size: 16px;
  }

  .more {
    border: none;
    background: transparent;
    padding: 0 14px;
    font-size: 22px;
    color: var(--text-dim);
  }

  .menu {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    padding: 6px 0 10px;
    border-bottom: 1px solid var(--line);
  }

  .note-bar {
    padding: 8px 10px;
    color: var(--good);
    border-bottom: 1px solid var(--line);
  }

  .report {
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
  }

  .report summary {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    list-style: none;
  }

  .report summary::-webkit-details-marker {
    display: none;
  }

  .report summary::before {
    content: '▸';
    color: var(--text-dim);
    flex: none;
  }

  .report[open] summary::before {
    content: '▾';
  }

  .report-title {
    flex: 1;
    min-width: 0;
  }

  .report-close {
    flex: none;
    padding: 2px 8px;
    border: none;
    background: transparent;
    font-size: 18px;
    line-height: 1;
    color: var(--text-dim);
  }

  .report p {
    margin: 4px 0;
  }

  .linked {
    color: var(--gold-bright);
  }

  .wide-cell {
    grid-column: 1 / -1;
  }

  .tag {
    margin-left: 8px;
    padding: 0 7px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    font-size: 11px;
    color: var(--text-dim);
    white-space: nowrap;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .empty {
    padding: 16px 4px;
  }

  .working {
    color: var(--gold-bright);
  }

  .note {
    color: var(--good);
  }

  .warn {
    color: var(--warn);
  }

  .error {
    padding: 8px 10px;
    border: 1px solid var(--bad);
    border-radius: var(--radius);
    color: #f0b5ae;
    background: #2a1512;
  }

  button.plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  button.danger {
    border-color: var(--bad);
    color: #f0b5ae;
  }

  .shade {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.65);
  }

  .dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(420px, 100%);
    padding: 16px;
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
