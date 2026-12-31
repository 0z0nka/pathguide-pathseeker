<script lang="ts">
  import { backStack } from '@lodge/ui';
  import { dice, natural } from '../lib/dice.svelte';
  import { signed } from '../lib/ui.svelte';

  /**
   * Кубики «для себя»: результат никуда не уходит.
   * Броски из листа («Атлетика +12») показываются там же и тоже попадают в эту историю .
   */
  const DICE = [4, 6, 8, 10, 12, 20, 100];

  let faces = $state(20);
  let count = $state(1);
  let modifier = $state(0);
  let confirmClear = $state(false);
  const last = $derived(dice.history[0] ?? null);
  $effect(() => {
    if (!confirmClear) return;
    return backStack.push(() => (confirmClear = false));
  });

  function roll(): void {
    dice.roll(faces, count, modifier, '');
  }

  function pick(value: number): void {
    faces = value;
  }
  const time = (at: number): string => new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
</script>

<div class="dice">
  <p class="dim small note">Бросок для себя: результат видишь только ты.</p>

  <div class="faces">
    {#each DICE as value (value)}
      <button class:active={faces === value} onclick={() => pick(value)}>d{value}</button>
    {/each}
  </div>

  <div class="controls">
    <div class="stepper">
      <span class="dim small">Сколько</span>
      <button onclick={() => (count = Math.max(1, count - 1))} aria-label="Меньше кубиков">−</button>
      <b>{count}</b>
      <button onclick={() => (count = Math.min(20, count + 1))} aria-label="Больше кубиков">+</button>
    </div>
    <div class="stepper">
      <span class="dim small">Бонус</span>
      <button onclick={() => (modifier -= 1)} aria-label="Меньше">−</button>
      <b>{signed(modifier)}</b>
      <button onclick={() => (modifier += 1)} aria-label="Больше">+</button>
    </div>
  </div>

  <button class="primary roll" onclick={roll}>Бросить {count}d{faces}{modifier ? signed(modifier) : ''}</button>

  {#if last}
    <div class="result">
      <div class="dim">{last.label}</div>
      <div class="total" class:nat20={natural(last) === 'natural 20!'} class:nat1={natural(last) === 'natural 1'}>{last.total}</div>
      {#if last.parts && last.parts.length > 0}
        <div class="dmg-parts">
          {#each last.parts as part, i (i)}
            <span class="dmg-chip" class:precision={part.type === 'precision'}>
              {#if part.persistent}
                <b>{part.formula ?? part.total}</b> {part.label} (продолж.)
              {:else}
                <b>{part.total}</b> {part.label}
                {#if part.detail}<span class="dim"> ({part.detail})</span>{:else if part.results.length}<span class="dim"> ({part.results.join('+')})</span>{/if}
              {/if}
            </span>
          {/each}
        </div>
      {:else}
        <div class="dim small">
          {last.results.join(' + ')}{last.modifier ? ` ${signed(last.modifier)}` : ''}{natural(last) ? ` · ${natural(last)}` : ''}
        </div>
      {/if}
    </div>
  {/if}

  {#if dice.history.length}
    {#if confirmClear}
      <div class="clear-row">
        <span class="dim small">Стереть все броски?</span>
        <button onclick={() => ((confirmClear = false), dice.clear())}>Стереть</button>
        <button onclick={() => (confirmClear = false)}>Оставить</button>
      </div>
    {:else}
      <button class="clear" onclick={() => (confirmClear = true)}>Стереть историю</button>
    {/if}
  {/if}
  {#if dice.history.length > 1}
    <h3>Прошлые броски</h3>
    <ul class="history">
      {#each dice.history.slice(1) as item (item.at)}
        <li>
          <span>
            {item.label}
            {#if item.parts && item.parts.length > 0}
              <span class="hist-parts">
                {item.parts.map((p) => (p.persistent ? `${p.formula ?? p.total} ${p.label} (продолж.)` : `${p.total} ${p.label}`)).join(' · ')}
              </span>
            {/if}
          </span>
          <b>{item.total}</b>
          <span class="dim small">{time(item.at)}</span>
        </li>
      {/each}
    </ul>
  {/if}
</div>

<style>
  .dice {
    padding: 12px;
  }

  .note {
    margin: 0 0 12px;
  }

  .faces {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 8px;
  }

  .faces button {
    padding: 14px 0;
    font-size: 18px;
    font-family: var(--font-head);
  }

  .faces button.active {
    border-color: var(--gold-bright);
    color: var(--gold-bright);
    background: var(--green-shade);
  }

  .controls {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin: 14px 0;
  }

  .stepper {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .stepper b {
    min-width: 28px;
    text-align: center;
    font-size: 18px;
  }

  .stepper button {
    padding: 8px 14px;
  }

  .roll {
    width: 100%;
    padding: 16px;
    font-size: 19px;
  }

  .result {
    margin: 16px 0;
    text-align: center;
  }

  .total {
    font-family: var(--font-head);
    font-size: 72px;
    line-height: 1.1;
    color: var(--gold-bright);
  }

  .total.nat20 {
    color: var(--good);
  }

  .total.nat1 {
    color: var(--bad);
  }

  h3 {
    font-size: 16px;
    margin: 8px 0 4px;
  }

  .history {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .history li {
    display: grid;
    grid-template-columns: 1fr auto auto;
    gap: 12px;
    padding: 6px 2px;
    border-bottom: 1px solid var(--line);
  }

  .clear {
    width: 100%;
    margin-top: 14px;
  }

  .clear-row {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 14px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 13px;
  }

  .dmg-parts {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 6px;
    margin-top: 6px;
  }

  .dmg-chip {
    padding: 2px 8px;
    border: 1px solid var(--gold);
    border-radius: 10px;
    font-size: 13px;
    background: var(--bg-panel);
  }

  .dmg-chip.precision {
    border-style: dashed;
  }

  .hist-parts {
    display: block;
    font-size: 12px;
    color: var(--text-dim);
  }
</style>
