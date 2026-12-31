<script lang="ts">
  import type { ChoiceQuestion } from '@lodge/core';

  interface Props {
    question: ChoiceQuestion;
    onanswer: (choice: number | null) => void;
    onpreview?: (uuid: string) => void;
  }

  let { question, onanswer, onpreview }: Props = $props();
  let query = $state('');

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return question.choices
      .map((choice, index) => ({ choice, index }))
      .filter(({ choice }) => !q || choice.label.toLowerCase().includes(q));
  });
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="choice-shade" onclick={(e) => e.target === e.currentTarget && onanswer(null)}>
  <div class="choice-dialog" role="dialog" aria-modal="true" aria-label={question.title || 'Выбор варианта'}>
    <header class="choice-head">
      <div class="choice-titles">
        <h3>{question.title || 'Выбор варианта'}</h3>
        {#if question.item}<div class="choice-item">{question.item}</div>{/if}
      </div>
      <button type="button" class="choice-close" aria-label="Отменить" onclick={() => onanswer(null)}>×</button>
    </header>

    {#if question.prompt}
      <p class="choice-prompt">{question.prompt}</p>
    {/if}

    {#if question.choices.length > 8}
      <input
        class="choice-search"
        type="search"
        placeholder="Поиск варианта…"
        bind:value={query}
      />
    {/if}

    <div class="choice-list">
      {#each filtered as entry (entry.index)}
        <div class="choice-row">
          <button
            type="button"
            class="choice-btn"
            onclick={() => onanswer(entry.index)}
          >
            {entry.choice.label}
          </button>
          {#if entry.choice.uuid && onpreview}
            <button
              type="button"
              class="choice-info"
              title="Открыть описание"
              aria-label="Открыть описание"
              onclick={() => onpreview?.(entry.choice.uuid!)}
            >ℹ</button>
          {/if}
        </div>
      {:else}
        <p class="choice-empty">Ничего не найдено.</p>
      {/each}
    </div>

    <footer class="choice-foot">
      {#if question.allowNone}
        <button type="button" class="choice-sec" onclick={() => onanswer(null)}>Ничего не выбирать</button>
      {/if}
      <button type="button" class="choice-sec" onclick={() => onanswer(null)}>Отменить</button>
    </footer>
  </div>
</div>

<style>
  .choice-shade {
    position: fixed;
    inset: 0;
    z-index: 120;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(0, 0, 0, 0.72);
  }

  .choice-dialog {
    width: min(460px, 100%);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: 12px;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
  }

  .choice-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
  }

  .choice-titles h3 {
    margin: 0;
    font-size: 17px;
    color: var(--gold-bright);
  }

  .choice-item {
    font-size: 13px;
    color: var(--text-dim);
  }

  .choice-close {
    min-width: 34px;
    min-height: 34px;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--text-dim);
    font-size: 22px;
    line-height: 1;
  }

  .choice-prompt {
    margin: 0;
    font-size: 14px;
    line-height: 1.35;
    color: var(--text);
  }

  .choice-search {
    width: 100%;
    min-height: 38px;
    padding: 6px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
    font-size: 14px;
  }

  .choice-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    overflow-y: auto;
    min-height: 0;
    padding: 2px 0;
  }

  .choice-row {
    display: flex;
    align-items: stretch;
    gap: 6px;
  }

  .choice-btn {
    flex: 1;
    min-height: 42px;
    padding: 8px 12px;
    text-align: left;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-soft);
    color: var(--text);
    font-size: 14px;
  }

  .choice-btn:active {
    border-color: var(--gold);
    background: var(--chip);
  }

  .choice-info {
    min-width: 40px;
    min-height: 42px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-soft);
    color: var(--gold);
    font-size: 16px;
  }

  .choice-empty {
    margin: 8px 0;
    font-size: 13px;
    color: var(--text-dim);
    text-align: center;
  }

  .choice-foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    padding-top: 4px;
    border-top: 1px solid var(--line);
  }

  .choice-sec {
    min-height: 38px;
    padding: 6px 14px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: transparent;
    color: var(--text);
    font-size: 14px;
  }
</style>
