<script lang="ts">
  /**
   * Кружки использований: заполненный — доступно, пустой — потрачено.
   * Нажатие на заполненный тратит одно, на пустой — возвращает одно. Один набор на Ложу и телефон:
   * подготовленное место (один кружок), врождённое «N раз в день», ячейки ранга спонтанного, очки фокуса,
   * палочка, заряды посоха.
   */
  interface Props {
    /** Сколько всего. */
    max: number;
    /** Сколько осталось. */
    left: number;
    /** Что это — для подсказки и чтения с экрана: «ячейки 1 ранга», «очки фокуса». */
    label?: string;
    disabled?: boolean;
    /** Крупнее — для пальца на телефоне. */
    big?: boolean;
    onspend?: () => void;
    onrestore?: () => void;
  }

  let { max, left, label = '', disabled = false, big = false, onspend, onrestore }: Props = $props();
  const count = $derived(Math.max(0, Math.min(20, Math.trunc(max))));
  const full = $derived(Math.max(0, Math.min(count, Math.trunc(left))));
</script>

<span class="pips" class:big role="group" aria-label={label ? `${label}: ${full} из ${count}` : `${full} из ${count}`}>
  {#each { length: count } as _, index (index)}
    {@const on = index < full}
    <button
      class="pip"
      class:on
      type="button"
      {disabled}
      title={on ? `Потратить${label ? ` (${label})` : ''}` : `Вернуть${label ? ` (${label})` : ''}`}
      aria-label={on ? 'Потратить одно' : 'Вернуть одно'}
      onclick={(event) => {
        event.stopPropagation();
        if (on) onspend?.();
        else onrestore?.();
      }}
    ></button>
  {/each}
</span>

<style>
  .pips {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    flex-shrink: 0;
  }

  .pip {
    width: 20px;
    height: 20px;
    padding: 0;
    border: none;
    background: transparent;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
  }

  .pip::before {
    content: '';
    width: 11px;
    height: 11px;
    border-radius: 50%;
    box-sizing: border-box;
    border: 1.5px solid var(--gold);
    background: transparent;
  }

  .pip.on::before {
    background: var(--gold);
  }

  .big .pip {
    width: 30px;
    height: 34px;
  }

  .big .pip::before {
    width: 15px;
    height: 15px;
  }

  .pip:disabled {
    cursor: default;
    opacity: 0.5;
  }
</style>
