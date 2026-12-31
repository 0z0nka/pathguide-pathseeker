<script lang="ts">
  import { backStack } from './back';
  import type { LegalDoc } from 'virtual:legal-docs';

  const PROJECT_URL = 'https://github.com/0z0nka/pathguide-pathseeker';
  const ISSUES_URL = 'https://github.com/0z0nka/pathguide-pathseeker/issues/new/choose';

  interface Props {
    appName: string;
    version: string;
    onclose: () => void;
    onopenurl?: (url: string) => void;
  }

  let { appName, version, onclose, onopenurl }: Props = $props();

  let docs = $state<LegalDoc[]>([]);
  let activeId = $state('notice');
  let loading = $state(true);
  let loadError = $state('');

  const activeDoc = $derived(docs.find((doc) => doc.id === activeId) ?? docs[0] ?? null);

  $effect(() => backStack.push(onclose));

  $effect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const mod = await import('virtual:legal-docs');
        if (cancelled) return;
        docs = mod.LEGAL_DOCS;
        if (docs.length > 0 && !docs.some((doc) => doc.id === activeId)) {
          activeId = docs[0]!.id;
        }
      } catch (err) {
        if (!cancelled) loadError = `Не удалось загрузить тексты лицензий: ${(err as Error).message}`;
      } finally {
        if (!cancelled) loading = false;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  function openLink(event: MouseEvent, url: string): void {
    if (!onopenurl) return;
    event.preventDefault();
    onopenurl(url);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(event) => event.target === event.currentTarget && onclose()}>
  <div class="modal" role="dialog" aria-modal="true" aria-label="О программе и лицензии">
    <header>
      <div>
        <h3>О программе и лицензии</h3>
        <p class="sub">{appName} · версия {version}</p>
      </div>
      <button type="button" class="close" aria-label="Закрыть" onclick={onclose}>✕</button>
    </header>

    <div class="about-card">
      <p><strong>Ложа Путеводителя и Путеискатель</strong> (Pathguide's Lodge &amp; Pathseeker)</p>
      <p class="dim">Copyright 2026 0z0nka · Лицензия программы: Apache 2.0 · Неофициальный бесплатный фан-проект по Pathfinder 2e.</p>
      <div class="links">
        <a href={PROJECT_URL} target="_blank" rel="noreferrer" onclick={(e) => openLink(e, PROJECT_URL)}>Страница проекта на GitHub</a>
        <a href={ISSUES_URL} target="_blank" rel="noreferrer" onclick={(e) => openLink(e, ISSUES_URL)}>Сообщить об ошибке</a>
      </div>
      <p class="dim small">
        Перед публикацией диагностического отчёта или скриншота убедитесь, что в них нет имени компьютера,
        названия кампании, кода подключения, адресов домашней сети и имён игроков.
      </p>
    </div>

    {#if loading}
      <p class="dim status">Загружаю тексты лицензий…</p>
    {:else if loadError}
      <p class="error status">{loadError}</p>
    {:else if docs.length > 0}
      <div class="picker-row">
        <label class="picker-label" for="legal-doc-select">Документ</label>
        <select id="legal-doc-select" bind:value={activeId}>
          {#each docs as doc (doc.id)}
            <option value={doc.id}>{doc.title}</option>
          {/each}
        </select>
      </div>

      {#if activeDoc}
        <div class="doc-meta">
          <span class="dim small">{activeDoc.file}</span>
        </div>
        <pre class="doc-text">{activeDoc.text}</pre>
      {/if}
    {/if}

    <footer>
      <button type="button" class="primary" onclick={onclose}>Закрыть</button>
    </footer>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.72);
  }

  .modal {
    width: min(860px, 100%);
    max-height: min(90vh, 860px);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: 12px;
    overflow: hidden;
  }

  header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
    flex: none;
  }

  h3 {
    margin: 0;
    font-size: 18px;
  }

  .sub {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--text-dim);
  }

  .close {
    width: 34px;
    height: 34px;
    padding: 0;
    flex: none;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  .about-card {
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 10px 12px;
    border-radius: var(--radius);
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }

  .about-card p {
    margin: 0;
    font-size: 13px;
  }

  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 10px 16px;
    margin-top: 2px;
  }

  .links a {
    color: var(--gold-bright);
    font-size: 13px;
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  .picker-row {
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  .picker-label {
    font-size: 13px;
    color: var(--text-dim);
    flex: none;
  }

  .picker-row select {
    flex: 1;
    min-width: 200px;
    font: inherit;
    font-size: 14px;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    padding: 7px 10px;
  }

  .doc-meta {
    flex: none;
  }

  .doc-text {
    flex: 1;
    min-height: 180px;
    margin: 0;
    padding: 12px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: var(--font-mono);
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-soft);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    user-select: text;
  }

  footer {
    flex: none;
    display: flex;
    justify-content: flex-end;
    padding-top: 2px;
  }

  .status {
    margin: 0;
    padding: 12px 0;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
    line-height: 1.35;
  }

  .error {
    color: var(--bad);
  }

  @media (max-width: 600px) {
    .shade {
      padding: 0;
      align-items: flex-end;
    }

    .modal {
      width: 100%;
      max-height: 92vh;
      padding: 14px 14px calc(14px + var(--safe-bottom, 0px));
      border-radius: 16px 16px 0 0;
      border-left: none;
      border-right: none;
      border-bottom: none;
    }
  }
</style>
