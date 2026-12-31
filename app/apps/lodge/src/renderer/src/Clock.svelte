<script lang="ts">
  import type { ClockView } from '../../shared/types';

  /**
   * Часы кампании : дата Голариона и время, кнопки «вперёд». Назад — отменой в журнале.
   * Нажатие на дату или «…» открывает вкладку «Календарь».
   */
  interface Props {
    clock: ClockView | null;
    onadvance: (seconds: number) => void;
    oncalendar: () => void;
    /** Ночной отдых группы: «+8 ч» и восстановление . */
    onrest?: () => void;
  }

  let { clock, onadvance, oncalendar, onrest }: Props = $props();
  /** «+8 ч» спрашивает: отдохнули или просто прошло время. */
  let askRest = $state(false);

  function press(seconds: number): void {
    if (seconds === 8 * 3600 && onrest) askRest = true;
    else onadvance(seconds);
  }

  const STEPS: { seconds: number; label: string; title: string }[] = [
    { seconds: 60, label: '+1 мин', title: 'Вперёд на минуту (10 раундов)' },
    { seconds: 600, label: '+10 мин', title: 'Вперёд на 10 минут: например, «Перевести дух»' },
    { seconds: 3600, label: '+1 ч', title: 'Вперёд на час' },
    { seconds: 8 * 3600, label: '+8 ч', title: 'Вперёд на 8 часов: спросит, был ли это ночной отдых (тогда здоровье, ячейки, фокус и дневные способности группы восстановятся)' },
  ];
</script>

{#if clock}
  <div class="clock">
    <button
      class="time"
      title="{clock.date ? `${clock.date.text} · ${clock.date.seasonLabel} · ${clock.dayText} кампании. ` : ''}Нажми — откроется календарь. Всё, у чего вышла длительность, снимается само; ошибся — «Отменить» в журнале."
      onclick={oncalendar}
    >
      🕗 <span class="date">{clock.date ? `${clock.date.weekdayName}, ${clock.date.short}` : clock.dayText}</span>, <span class="hm">{clock.time}</span>
    </button>
    {#each STEPS as step (step.seconds)}
      <button class="step" title={step.title} onclick={() => press(step.seconds)}>{step.label}</button>
    {/each}
    <button class="step" title="Календарь: поставить день и время (только вперёд)" onclick={oncalendar}>…</button>
  </div>
  {#if askRest}
    <div class="rest" role="dialog" aria-label="Ночной отдых">
      <b>Ночной отдых для группы?</b>
      <span class="dim small">Здоровье, ячейки заклинаний, фокус, палочки, посохи и способности «раз в день» восстановятся у всех персонажей группы. Отменяется в журнале.</span>
      <span class="rest-actions">
        <button class="primary" onclick={() => ((askRest = false), onrest?.())}>Да, отдохнули</button>
        <button onclick={() => ((askRest = false), onadvance(8 * 3600))}>Нет, просто прошло 8 часов</button>
        <button class="plain" onclick={() => (askRest = false)}>Отмена</button>
      </span>
    </div>
  {/if}
{/if}

<style>
  .clock {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 7px 10px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
    font-size: 13px;
    flex-wrap: wrap;
  }

  .time {
    flex: 1 1 100%;
    text-align: left;
    padding: 0 0 2px;
    border: none;
    background: transparent;
    font-family: var(--font-head);
    font-size: 13.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--gold-bright);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    cursor: pointer;
  }

  .time:hover .date {
    text-decoration: underline;
  }

  .rest {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 9px 10px;
    border-bottom: 1px solid var(--gold-dim);
    background: var(--bg-panel);
  }

  .rest-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .plain {
    background: transparent;
    border-color: var(--line-strong);
    padding: 3px 8px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .step {
    padding: 2px 8px;
    font-size: 12px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    color: var(--text-soft);
    font-variant-numeric: tabular-nums;
  }

  .step:hover {
    border-color: var(--gold-dim);
    color: var(--text);
  }
</style>
