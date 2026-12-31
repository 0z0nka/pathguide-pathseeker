<script lang="ts">
  import { epochDayOf, epochDayOfGolarion, eraConfig, golarionDate, golarionMonthDays, GOLARION_MONTHS, GOLARION_WEEKDAYS, isoOfEpochDay, type CalendarEra } from '@lodge/core/map';
  import type { ClockView } from '../../shared/types';

  /**
   * Календарь Голариона во вкладке рядом с листом и картой.
   * Месяц сеткой по дням недели, сегодняшний день кампании подсвечен. Выбираешь день впереди и время —
   * часы идут вперёд, истёкшее снимается само, в журнале запись с отменой. Назад — только отменой в журнале.
   */
  interface Props {
    clock: ClockView;
    onset: (year: number, month: number, day: number, hours: number, minutes: number) => void;
    onstart: (iso: string) => void;
    onera?: (era: CalendarEra) => void;
  }

  let { clock, onset, onstart, onera }: Props = $props();

  const era = $derived<CalendarEra>(clock.era ?? 'ar');
  const cfg = $derived(eraConfig(era));
  const today = $derived(clock.date);
  const startDay = $derived(epochDayOf(clock.start));
  const todayEpoch = $derived(startDay === null ? null : startDay + clock.day - 1);

  // Какой месяц открыт: по умолчанию — месяц сегодняшнего дня кампании.
  let shownYear = $state(0);
  let shownMonth = $state(0);
  let followed = '';
  $effect(() => {
    // Сдвинулись часы или сменилась эра — календарь обновляет текущий месяц/год.
    const key = `${era}:${today?.year}-${today?.month}`;
    if (today && key !== followed) {
      followed = key;
      shownYear = today.year;
      shownMonth = today.month;
    }
  });

  let picked = $state<number | null>(null);
  let hours = $state(8);
  let minutes = $state(0);

  interface Cell {
    epoch: number;
    day: number;
    past: boolean;
    today: boolean;
    campaignDay: number | null;
  }

  const weeks = $derived.by((): (Cell | null)[][] => {
    if (!shownYear || !shownMonth) return [];
    const first = epochDayOfGolarion(shownYear, shownMonth, 1, era);
    if (first === null) return [];
    const count = golarionMonthDays(shownYear, shownMonth, era);
    const lead = golarionDate(first, era).weekday;
    const cells: (Cell | null)[] = Array.from({ length: lead }, () => null);
    for (let day = 1; day <= count; day++) {
      const epoch = first + day - 1;
      const campaignDay = startDay === null ? null : epoch - startDay + 1;
      cells.push({ epoch, day, past: todayEpoch !== null && epoch < todayEpoch, today: epoch === todayEpoch, campaignDay: campaignDay !== null && campaignDay >= 1 ? campaignDay : null });
    }
    while (cells.length % 7) cells.push(null);
    const rows: (Cell | null)[][] = [];
    for (let i = 0; i < cells.length; i += 7) rows.push(cells.slice(i, i + 7));
    return rows;
  });

  const pickedDate = $derived(picked === null ? null : golarionDate(picked, era));
  const pickedIsToday = $derived(picked !== null && picked === todayEpoch);

  function shift(months: number): void {
    let month = shownMonth + months;
    let year = shownYear;
    while (month < 1) {
      month += 12;
      year--;
    }
    while (month > 12) {
      month -= 12;
      year++;
    }
    shownMonth = month;
    shownYear = year;
  }

  function backToToday(): void {
    if (!today) return;
    shownYear = today.year;
    shownMonth = today.month;
    picked = null;
  }

  function pick(cell: Cell): void {
    picked = cell.epoch;
    // Сегодня — время остаётся текущим, другой день — утро.
    if (cell.epoch === todayEpoch) {
      hours = clock.hours;
      minutes = clock.minutes;
    } else {
      hours = 8;
      minutes = 0;
    }
  }

  function go(): void {
    if (!pickedDate) return;
    onset(pickedDate.year, pickedDate.month, pickedDate.day, hours, minutes);
    picked = null;
  }

  // Первый день кампании.
  let editingStart = $state(false);
  let startYear = $state(0);
  let startMonth = $state(1);
  let startDayOfMonth = $state(1);
  let startError = $state('');

  function openStart(): void {
    const date = startDay === null ? null : golarionDate(startDay, era);
    startYear = date?.year ?? new Date().getFullYear() + cfg.offset;
    startMonth = date?.month ?? 1;
    startDayOfMonth = date?.day ?? 1;
    startError = '';
    editingStart = true;
  }

  function saveStart(): void {
    const epoch = epochDayOfGolarion(startYear, startMonth, startDayOfMonth, era);
    if (epoch === null) {
      startError = 'Такого дня нет: проверь число месяца.';
      return;
    }
    onstart(isoOfEpochDay(epoch));
    editingStart = false;
  }

  const startText = $derived(startDay === null ? '—' : golarionDate(startDay, era).text);
  const EARTH_GENITIVE = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const earthText = (iso: string): string => {
    const [y, m, d] = iso.split('-');
    return `${Number(d)} ${EARTH_GENITIVE[Number(m) - 1] ?? ''} ${y}`;
  };
</script>

<div class="calendar">
  {#if today}
    <header class="now">
      <div class="now-row">
        <div>
          <div class="big">{today.text}</div>
          <div class="dim">{clock.time} · {today.seasonLabel} · {clock.dayText} кампании</div>
        </div>
        {#if onera}
          <div class="era-switch" role="group" aria-label="Летоисчисление">
            <button class:primary={era === 'ar'} onclick={() => onera('ar')} title="Абсаломское летоисчисление (от О.А.)">Абсаломское (О.А.)</button>
            <button class:primary={era === 'ic'} onclick={() => onera('ic')} title="Имперский календарь Тянь-Ся (от основания Империи, +2500 лет к О.А.)">Имперский Тянь-Ся (ОИ)</button>
          </div>
        {/if}
      </div>
    </header>

    <div class="month-head">
      <button onclick={() => shift(-12)} title="На год назад">«</button>
      <button onclick={() => shift(-1)} title="На месяц назад">‹</button>
      <h3>{GOLARION_MONTHS[shownMonth - 1]?.name} {shownYear} {cfg.label} <span class="dim small">({GOLARION_MONTHS[shownMonth - 1]?.earth} {shownYear - cfg.offset})</span></h3>
      <button onclick={() => shift(1)} title="На месяц вперёд">›</button>
      <button onclick={() => shift(12)} title="На год вперёд">»</button>
      {#if shownYear !== today.year || shownMonth !== today.month}<button class="primary" onclick={backToToday}>К сегодняшнему дню</button>{/if}
    </div>

    <table class="grid">
      <thead>
        <tr>
          {#each GOLARION_WEEKDAYS as weekday (weekday.name)}
            <th title="{weekday.meaning} ({weekday.earth})">{weekday.name}<span class="meaning">{weekday.meaning}</span></th>
          {/each}
        </tr>
      </thead>
      <tbody>
        {#each weeks as week, w (w)}
          <tr>
            {#each week as cell, c (c)}
              <td>
                {#if cell}
                  <button
                    class="day"
                    class:past={cell.past}
                    class:today={cell.today}
                    class:picked={picked === cell.epoch}
                    title={cell.campaignDay ? `День ${cell.campaignDay} кампании` : 'До начала кампании'}
                    onclick={() => pick(cell)}
                  >
                    <span class="num">{cell.day}</span>
                    {#if cell.campaignDay}<span class="cday">д. {cell.campaignDay}</span>{/if}
                  </button>
                {/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>

    {#if pickedDate}
      <div class="go">
        <b>{pickedDate.text}</b>
        {#if picked !== null && todayEpoch !== null && picked < todayEpoch}
          <span class="dim">— этот день уже прошёл. Часы идут только вперёд; вернуть время можно отменой в журнале.</span>
        {:else}
          <label>
            время
            <input type="number" min="0" max="23" bind:value={hours} />:<input type="number" min="0" max="59" bind:value={minutes} />
          </label>
          <button class="primary" onclick={go}>{pickedIsToday ? 'Поставить время' : 'Перейти к этому дню'}</button>
          <span class="dim small">Истёкшие эффекты снимутся сами, в журнале будет запись с «Отменить».</span>
        {/if}
        <button onclick={() => (picked = null)}>Отмена</button>
      </div>
    {:else}
      <p class="dim small hint">
        {#if era === 'ic'}
          Нажми на день, чтобы перейти к нему. Имперский календарь Тянь-Ся (ОИ): год = О.А. + 2500 (земной + 5200), месяцы и дни недели совпадают.
        {:else}
          Нажми на день, чтобы перейти к нему. Год от О.А. = земной год + 2700, месяцы и дни недели совпадают с земными, високосный день — 29 Калистрил. Названия — как в переводе pf2e-ru.
        {/if}
      </p>
    {/if}

    <footer class="start">
      <span><span class="dim">Первый день кампании (День 1):</span> {startText}{#if clock.start} <span class="dim small">· по-земному {earthText(clock.start)}</span>{/if}</span>
      {#if !editingStart}
        <button onclick={openStart} title="Сдвигает весь календарь. Время в игре и эффекты не меняются">Изменить…</button>
      {:else}
        <span class="edit">
          <input type="number" min="1" max="31" bind:value={startDayOfMonth} />
          <select bind:value={startMonth}>
            {#each GOLARION_MONTHS as month, i (month.name)}<option value={i + 1}>{month.genitive}</option>{/each}
          </select>
          <input class="year" type="number" min={cfg.offset + 1} max={cfg.offset + 9999} bind:value={startYear} /> {cfg.label}
          <button class="primary" onclick={saveStart}>Сохранить</button>
          <button onclick={() => (editingStart = false)}>Отмена</button>
          {#if startError}<span class="error">{startError}</span>{/if}
        </span>
      {/if}
    </footer>
  {:else}
    <p class="dim">Календарь появится, когда откроется кампания.</p>
  {/if}
</div>

<style>
  .calendar {
    height: 100%;
    overflow: auto;
    padding: 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .now .big {
    font-family: var(--font-head);
    font-size: 24px;
    color: var(--gold-bright);
  }

  .now-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }

  .era-switch {
    display: inline-flex;
    gap: 4px;
  }

  .era-switch button {
    font-size: 12px;
    padding: 4px 10px;
  }

  .month-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .month-head h3 {
    min-width: 260px;
    text-align: center;
    font-size: 18px;
  }

  .grid {
    border-collapse: separate;
    border-spacing: 4px;
    width: 100%;
    max-width: 760px;
    table-layout: fixed;
  }

  .grid th {
    font-weight: normal;
    color: var(--gold);
    font-size: 13px;
    padding-bottom: 2px;
  }

  .meaning {
    display: block;
    color: var(--text-faint);
    font-size: 11px;
  }

  .grid td {
    padding: 0;
  }

  .day {
    width: 100%;
    height: 54px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: space-between;
    padding: 4px 6px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
  }

  .day .num {
    font-size: 16px;
  }

  .day .cday {
    color: var(--text-faint);
    font-size: 11px;
  }

  .day.past {
    opacity: 0.55;
  }

  .day.today {
    border-color: var(--gold);
    box-shadow: inset 0 0 0 1px var(--gold);
    color: var(--gold-bright);
  }

  .day.picked {
    background: var(--green-shade);
    border-color: var(--gold-bright);
  }

  .go,
  .start,
  .start .edit {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .go input,
  .start input {
    width: 52px;
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 2px 4px;
  }

  .start input.year {
    width: 70px;
  }

  .start {
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid var(--line);
  }

  .small {
    font-size: 12px;
  }

  .hint {
    margin: 0;
  }

  .error {
    color: var(--bad);
  }
</style>
