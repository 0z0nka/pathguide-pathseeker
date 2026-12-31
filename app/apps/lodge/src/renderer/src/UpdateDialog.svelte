<script lang="ts">
  import type { UpdateReleaseInfo } from '../../shared/types';

  interface Props {
    currentVersion: string;
    release: UpdateReleaseInfo;
    ondownload: () => void;
    ondismiss: () => void;
    onclose: () => void;
  }

  let { currentVersion, release, ondownload, ondismiss, onclose }: Props = $props();

  const publishedText = $derived.by(() => {
    if (!release.publishedAt) return '';
    const date = new Date(release.publishedAt);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  });

  const noteLines = $derived(release.notes ? release.notes.split('\n') : []);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-label="Доступно обновление">
    <header class="head">
      <div>
        <h2>Доступно обновление v{release.version}</h2>
        <p class="sub">
          Сейчас установлена версия v{currentVersion}{#if publishedText} · опубликовано {publishedText}{/if}
        </p>
      </div>
      <button type="button" class="plain small" onclick={onclose} aria-label="Закрыть">✕</button>
    </header>

    <div class="body">
      {#if noteLines.length > 0}
        <div class="notes-title">Что нового</div>
        <div class="notes">
          {#each noteLines as line, i (i)}
            {#if line.trim() === ''}
              <div class="spacer-line"></div>
            {:else if /^\s*[-*•]\s+/.test(line)}
              <p class="bullet">• {line.replace(/^\s*[-*•]\s+/, '')}</p>
            {:else}
              <p>{line.replace(/^#{1,6}\s+/, '')}</p>
            {/if}
          {/each}
        </div>
      {/if}

      <div class="hint-box">
        <p>
          <strong>Как обновиться:</strong> скачайте свежий установщик «Ложи Путеводителя» и запустите его поверх старой версии — все кампании и настройки сохранятся. Если вышли изменения для телефонов, на той же странице скачайте новый установочный файл «Путеискателя» — он тоже ставится поверх без потери персонажей.
        </p>
        <p class="dim">
          Подсказка для Windows: при первом запуске нового выпуска Защитник Windows может показать синее окно — нажмите «Подробнее» → «Выполнить в любом случае».
        </p>
      </div>
    </div>

    <footer class="foot">
      <button type="button" class="primary" onclick={ondownload}>Открыть страницу скачивания</button>
      <button type="button" onclick={ondismiss}>Скрыть для этой версии</button>
      <button type="button" class="plain" onclick={onclose}>Позже</button>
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
    background: rgba(0, 0, 0, 0.68);
  }

  .dialog {
    width: min(560px, 94vw);
    max-height: 88vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: 12px;
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.78);
    overflow: hidden;
  }

  .head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 18px 12px;
    border-bottom: 1px solid var(--line);
  }

  .head h2 {
    font-size: 18px;
    color: var(--gold-bright);
  }

  .sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--text-dim);
  }

  .body {
    padding: 14px 18px;
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .notes-title {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--text-dim);
  }

  .notes {
    max-height: 220px;
    overflow: auto;
    padding: 10px 12px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    font-size: 13px;
    line-height: 1.45;
    color: var(--text);
  }

  .notes p {
    margin: 0 0 4px;
    word-break: break-word;
  }

  .notes p.bullet {
    padding-left: 6px;
  }

  .spacer-line {
    height: 6px;
  }

  .hint-box {
    padding: 10px 12px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    font-size: 13px;
    line-height: 1.45;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .hint-box p {
    margin: 0;
  }

  .dim {
    color: var(--text-dim);
    font-size: 12px;
  }

  .foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 12px 18px 16px;
    border-top: 1px solid var(--line);
    background: var(--bg);
  }

  .plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .small {
    padding: 4px 8px;
    font-size: 13px;
  }
</style>
