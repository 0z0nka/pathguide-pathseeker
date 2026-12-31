<script lang="ts">
  import { backStack } from './back';

  export interface PdfDialogOptions {
    style: 'novichki' | 'smeshariki';
    cardSplit: boolean;
    includeReference: boolean;
  }

  export type PdfDialogAction = 'save' | 'share';

  interface Props {
    actorName: string;
    mode?: 'desktop' | 'mobile';
    busy?: boolean;
    error?: string;
    onsubmit: (options: PdfDialogOptions, action: PdfDialogAction) => void;
    oncancel: () => void;
  }

  let { actorName, mode = 'desktop', busy = false, error = '', onsubmit, oncancel }: Props = $props();

  let style = $state<'smeshariki' | 'novichki'>('smeshariki');
  let includeReference = $state(true);
  let cardSplit = $state(true);

  $effect(() => backStack.push(() => { if (!busy) oncancel(); }));

  function submit(action: PdfDialogAction): void {
    if (busy) return;
    onsubmit({ style, cardSplit, includeReference }, action);
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && !busy && oncancel()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && !busy && oncancel()}>
  <div class="dialog" role="dialog" aria-label="Экспорт листа в PDF">
    <div class="head">
      <h3>Лист в PDF</h3>
      {#if actorName}<span class="dim small">{actorName}</span>{/if}
    </div>

    <div class="field">
      <div class="label">Стиль листа</div>
      <div class="style-grid" role="radiogroup" aria-label="Стиль листа">
        <button
          type="button"
          class="choice"
          class:active={style === 'smeshariki'}
          disabled={busy}
          aria-pressed={style === 'smeshariki'}
          onclick={() => (style = 'smeshariki')}
        >
          <span class="choice-title">Смешарики</span>
          <span class="choice-sub">Компактный пульт без очевидных базовых действий и лишних карточек</span>
        </button>
        <button
          type="button"
          class="choice"
          class:active={style === 'novichki'}
          disabled={busy}
          aria-pressed={style === 'novichki'}
          onclick={() => (style = 'novichki')}
        >
          <span class="choice-title">Новички</span>
          <span class="choice-sub">Полный боевой пульт с подсказками базовых действий и полный справочник</span>
        </button>
      </div>
    </div>

    <label class="check-row">
      <input type="checkbox" bind:checked={includeReference} disabled={busy} />
      <span>Включить справочник карточек</span>
    </label>

    {#if includeReference}
      <div class="field">
        <div class="label">Раскладка карточек</div>
        <div class="seg" role="radiogroup" aria-label="Раскладка карточек">
          <button
            type="button"
            class="seg-btn"
            class:active={cardSplit}
            disabled={busy}
            aria-pressed={cardSplit}
            onclick={() => (cardSplit = true)}
          >Сплошной поток</button>
          <button
            type="button"
            class="seg-btn"
            class:active={!cardSplit}
            disabled={busy}
            aria-pressed={!cardSplit}
            onclick={() => (cardSplit = false)}
          >Карточки целиком</button>
        </div>
        <span class="dim hint">
          {cardSplit
            ? 'Меньше страниц: длинные карточки плавно переносятся с сохранением полосы слева.'
            : 'Удобнее для печати: карточка не разрывается между страницами.'}
        </span>
      </div>
    {/if}

    {#if error}
      <div class="error">{error}</div>
    {/if}

    {#if busy}
      <div class="working">
        <span class="spin" aria-hidden="true"></span>
        <span>Собираю PDF-лист…</span>
      </div>
    {/if}

    <div class="actions">
      <button type="button" class="plain" disabled={busy} onclick={oncancel}>Отмена</button>
      {#if mode === 'mobile'}
        <button type="button" disabled={busy} onclick={() => submit('save')}>Сохранить в папку</button>
        <button type="button" class="primary" disabled={busy} onclick={() => submit('share')}>Поделиться</button>
      {:else}
        <!-- svelte-ignore a11y_autofocus -->
        <button type="button" class="primary" autofocus disabled={busy} onclick={() => submit('save')}>Сохранить PDF…</button>
      {/if}
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 85;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.65);
  }

  .dialog {
    width: min(460px, 100%);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.72);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .head h3 {
    margin: 0;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .label {
    font-size: 12px;
    font-weight: 600;
    color: var(--text-dim);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .style-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }

  .choice {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 4px;
    padding: 9px 10px;
    text-align: left;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    color: var(--text);
    cursor: pointer;
  }

  .choice.active {
    border-color: var(--gold-bright);
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-inset));
  }

  .choice-title {
    font-weight: 600;
    font-size: 14px;
  }

  .choice.active .choice-title {
    color: var(--gold-bright);
  }

  .choice-sub {
    font-size: 11.5px;
    line-height: 1.3;
    color: var(--text-dim);
  }

  .check-row {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    cursor: pointer;
    user-select: none;
  }

  .check-row input {
    width: 16px;
    height: 16px;
    accent-color: var(--gold);
  }

  .seg {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px;
  }

  .seg-btn {
    padding: 7px 10px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    color: var(--text-dim);
    font-size: 13px;
    cursor: pointer;
  }

  .seg-btn.active {
    border-color: var(--gold-bright);
    color: var(--gold-bright);
    font-weight: 600;
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-inset));
  }

  .hint {
    font-size: 11.5px;
    line-height: 1.3;
  }

  .working {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .spin {
    display: inline-block;
    width: 14px;
    height: 14px;
    border: 2px solid var(--line-strong);
    border-top-color: var(--gold-bright);
    border-radius: 50%;
    animation: pdf-spin 0.7s linear infinite;
    flex: none;
  }

  @keyframes pdf-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .error {
    padding: 8px 10px;
    border: 1px solid var(--bad);
    border-radius: var(--radius);
    color: #f0b5ae;
    background: #2a1512;
    font-size: 12.5px;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 2px;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 13px;
  }
</style>
