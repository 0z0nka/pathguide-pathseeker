<script lang="ts">
  import { ItemIcon } from '@lodge/ui';
  import type { ActorSummary, EncounterBrief, EncounterCommand, EncounterView, JournalEvent } from '../../shared/types';

  /**
   * Трекер боя: встреча, участники в порядке инициативы, раунды и ходы, задержка, скрытые участники,
   * счётчик трёх действий (ручные галочки), напоминания, сложность встречи и опыт.
   */
  interface Props {
    encounter: EncounterView | null;
    encounters: EncounterBrief[];
    actors: ActorSummary[];
    selectedId: string | null;
    targetId: string | null;
    extraTargetIds?: string[];
    /** Последнее событие хода: из него напоминания для того, чей ход. */
    lastTurn: JournalEvent | null;
    oncommand: (command: EncounterCommand) => void;
    onselect: (actorId: string) => void;
    ontarget: (actorId: string | null) => void;
    ontoggleTarget?: (actorId: string) => void;
    onclearTargets?: () => void;
    /** Добавить существ из бестиария. */
    onlibrary: () => void;
    onturnitem: (event: JournalEvent, index: number, mode?: 'sustain' | 'stop') => void;
    scout?: { active: boolean; bonus: 1 | 2 };
    onscout?: () => void;
    onpartyperception?: () => void;
  }

  let { encounter, encounters, actors, selectedId, targetId, extraTargetIds = [], lastTurn, oncommand, onselect, ontarget, ontoggleTarget, onclearTargets, onlibrary, onturnitem, scout = { active: false, bonus: 1 }, onscout, onpartyperception }: Props = $props();

  let menuFor = $state<string | null>(null);
  let combatMenuOpen = $state(false);
  let renaming = $state(false);
  let renameValue = $state('');
  let confirmEnd = $state(false);
  let confirmCancel = $state(false);
  let confirmXp = $state(false);
  let addPick = $state('');

  const inEncounter = $derived(new Set(encounter?.combatants.map((combatant) => combatant.actorId) ?? []));
  const outside = $derived(actors.filter((actor) => !inEncounter.has(actor.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru')));
  const party = $derived(actors.filter((actor) => actor.type === 'character' && actor.alliance === 'party' && !inEncounter.has(actor.id)));
  const activeList = $derived((encounter?.combatants ?? []).filter((combatant) => !combatant.delayed));
  const unrolled = $derived(encounter?.combatants.filter((combatant) => combatant.initiative === null).length ?? 0);
  /** Напоминания и невыполненные подсказки последнего хода (только во время активного боя). */
  const reminders = $derived(
    encounter?.started && lastTurn?.report && !lastTurn.undone
      ? lastTurn.report.items.map((item, index) => ({ item, index })).filter(({ item, index }) => item.kind === 'sustain' || (item.action && !item.done && !(lastTurn.doneItems ?? []).includes(index)))
      : [],
  );
  const THREAT_CLASS: Record<string, string> = { trivial: 'good', low: 'good', moderate: 'warn', severe: 'bad', extreme: 'bad' };

  function hpClass(hp: { value: number; max: number }): string {
    const ratio = hp.max > 0 ? hp.value / hp.max : 0;
    return ratio <= 0 ? 'down' : ratio < 0.34 ? 'low' : ratio < 0.67 ? 'mid' : 'high';
  }

  function setInitiative(combatantId: string, raw: string): void {
    const trimmed = raw.trim();
    const value = Number(trimmed.replace('−', '-'));
    if (trimmed === '') oncommand({ type: 'initiative', combatantId, value: null });
    else if (Number.isFinite(value)) oncommand({ type: 'initiative', combatantId, value: Math.trunc(value) });
  }

  function addFromCampaign(): void {
    if (!addPick) return;
    oncommand({ type: 'add', actorIds: [addPick] });
    addPick = '';
  }

  function rename(): void {
    if (encounter && renameValue.trim()) oncommand({ type: 'rename', encounterId: encounter.id, name: renameValue.trim() });
    renaming = false;
  }
</script>

<div class="tracker">
  {#if !encounter || !encounter.started}
    <div class="encounter-bar">
      {#if renaming && encounter}
        <input type="text" maxlength="60" bind:value={renameValue} onkeydown={(event) => (event.key === 'Enter' ? rename() : event.key === 'Escape' ? (renaming = false) : null)} />
        <button class="plain" onclick={rename}>Сохранить</button>
      {:else}
        <select value={encounter?.id ?? ''} onchange={(event) => event.currentTarget.value && oncommand({ type: 'activate', encounterId: event.currentTarget.value })} aria-label="Встреча">
          {#if !encounter}<option value="">встречи нет</option>{/if}
          {#each encounters as item (item.id)}<option value={item.id}>{item.name}{item.round ? ` · раунд ${item.round}` : ''}</option>{/each}
        </select>
        {#if encounter}<button class="plain" title="Переименовать встречу" onclick={() => ((renameValue = encounter!.name), (renaming = true))}>✎</button>{/if}
        <button class="plain" onclick={() => oncommand({ type: 'create' })} title="Новая встреча">+ Новая</button>
      {/if}
    </div>

    {#if onpartyperception || onscout}
      <div class="automation">
        {#if onpartyperception}
          <button
            class="plain perc-btn"
            title="Тайно бросить Восприятие за всех живых героев группы (результат виден только Ведущему)"
            onclick={onpartyperception}
          >👁 Восприятие группы</button>
        {/if}
        {#if onscout}
          <span class="spacer"></span>
          <button
            class="plain scout-btn"
            class:on={scout.active}
            title={scout.active ? `Разведка (+${scout.bonus} к инициативе) активна — нажми, чтобы снять со всей группы` : `Повесить «Разведку» (+${scout.bonus} обстоятельств к следующей инициативе) на всю группу и спутников`}
            onclick={onscout}
          >{scout.active ? `✓ Разведка +${scout.bonus}` : `Разведка +${scout.bonus}`}</button>
        {/if}
      </div>
    {/if}

    {#if !encounter}
      <p class="dim hint">Встречи нет. Нажми «+ Новая», затем добавь участников: группу, существ из кампании или из бестиария.</p>
    {:else}
      <div class="add-bar">
        <button disabled={!party.length} onclick={() => oncommand({ type: 'add', actorIds: party.map((actor) => actor.id) })} title="Все персонажи группы, которых ещё нет во встрече">Группа</button>
        <select bind:value={addPick} onchange={addFromCampaign} aria-label="Добавить из кампании">
          <option value="">из кампании…</option>
          {#each outside as actor (actor.id)}<option value={actor.id}>{actor.name} · {actor.line}</option>{/each}
        </select>
        <button onclick={onlibrary} title="Существа из бестиария: можно сразу несколько одинаковых">Из бестиария…</button>
      </div>

      {#if encounter.metrics}
        <div class="metrics">
          <span>Сложность: <b class={THREAT_CLASS[encounter.metrics.threat]}>{encounter.metrics.threatLabel}</b></span>
          <span class="dim">опыт {encounter.metrics.xpPerPlayer} каждому</span>
          <span
            class="dim small"
            title={`${encounter.metrics.breakdown?.length ? `${encounter.metrics.breakdown.map((b) => `${b.name} (${b.kind === 'simple-hazard' ? 'простая ловушка, 1/5 опыта, ' : b.kind === 'complex-hazard' ? 'сложная ловушка, ' : ''}ур. ${b.level}): ${b.xp} оп.`).join('\n')}\n\n` : ''}Бюджет встречи для группы этого размера: тривиальная ${encounter.metrics.budget.trivial}, низкая ${encounter.metrics.budget.low}, умеренная ${encounter.metrics.budget.moderate}, серьёзная ${encounter.metrics.budget.severe}, смертельная ${encounter.metrics.budget.extreme}`}
            >{encounter.metrics.xpTotal} оп. · ур. {encounter.metrics.partyLevel}, {encounter.metrics.partySize} перс.</span
          >
          <button class="plain" onclick={() => (confirmXp = true)}>Выдать опыт</button>
        </div>
      {/if}

      <div class="controls">
        <button class="primary" disabled={!encounter.combatants.length} onclick={() => oncommand({ type: 'start' })}>Начать бой</button>
        <span class="spacer"></span>
        <div class="init-buttons">
          <span class="dim small">Инициатива:</span>
          <button class="plain" onclick={() => oncommand({ type: 'rollInitiative', which: 'all' })} title="Бросить всем: персонажам — окно с кубиком, существам — бросит программа">всем</button>
          <button class="plain" onclick={() => oncommand({ type: 'rollInitiative', which: 'npc' })}>существам</button>
          {#if unrolled}<button class="plain" onclick={() => oncommand({ type: 'rollInitiative', which: 'unrolled' })}>без броска ({unrolled})</button>{/if}
        </div>
      </div>
    {/if}
  {:else}
    <div class="combat-head">
      <span class="round">Раунд {encounter.round}</span>
      {#if encounter.metrics}
        <span class="threat-pill {THREAT_CLASS[encounter.metrics.threat]}" title="Опыт {encounter.metrics.xpPerPlayer} каждому · всего {encounter.metrics.xpTotal}">
          {encounter.metrics.threatLabel}
        </span>
      {/if}
      <span class="spacer"></span>
      <button class="plain step-turn" title="Ход назад (без отмены событий хода — для этого есть «Отменить» в журнале)" onclick={() => oncommand({ type: 'previous' })}>◀</button>
      <button class="primary next-turn" onclick={() => oncommand({ type: 'next' })}>Ход ▶</button>
      <div class="menu-wrap">
        <button class="plain combat-menu-btn" class:on={combatMenuOpen} title="Участники, инициатива, настройки и завершение боя" onclick={() => (combatMenuOpen = !combatMenuOpen)}>⋯</button>
        {#if combatMenuOpen}
          <div class="combat-menu">
            <div class="encounter-bar">
              {#if renaming}
                <input type="text" maxlength="60" bind:value={renameValue} onkeydown={(event) => (event.key === 'Enter' ? rename() : event.key === 'Escape' ? (renaming = false) : null)} />
                <button class="plain" onclick={rename}>Сохранить</button>
              {:else}
                <select value={encounter.id} onchange={(event) => { combatMenuOpen = false; if (event.currentTarget.value) oncommand({ type: 'activate', encounterId: event.currentTarget.value }); }} aria-label="Встреча">
                  {#each encounters as item (item.id)}<option value={item.id}>{item.name}{item.round ? ` · раунд ${item.round}` : ''}</option>{/each}
                </select>
                <button class="plain" title="Переименовать встречу" onclick={() => ((renameValue = encounter!.name), (renaming = true))}>✎</button>
                <button class="plain" onclick={() => { combatMenuOpen = false; oncommand({ type: 'create' }); }}>+ Новая</button>
              {/if}
            </div>
            <div class="add-bar">
              <button disabled={!party.length} onclick={() => oncommand({ type: 'add', actorIds: party.map((actor) => actor.id) })}>Группа</button>
              <select bind:value={addPick} onchange={addFromCampaign} aria-label="Добавить из кампании">
                <option value="">из кампании…</option>
                {#each outside as actor (actor.id)}<option value={actor.id}>{actor.name} · {actor.line}</option>{/each}
              </select>
              <button onclick={() => { combatMenuOpen = false; onlibrary(); }}>Из бестиария…</button>
            </div>
            <div class="init-buttons">
              <span class="dim small">Инициатива:</span>
              <button class="plain" onclick={() => { combatMenuOpen = false; oncommand({ type: 'rollInitiative', which: 'all' }); }}>всем</button>
              <button class="plain" onclick={() => { combatMenuOpen = false; oncommand({ type: 'rollInitiative', which: 'npc' }); }}>существам</button>
              {#if unrolled}<button class="plain" onclick={() => { combatMenuOpen = false; oncommand({ type: 'rollInitiative', which: 'unrolled' }); }}>без броска ({unrolled})</button>{/if}
              {#if onpartyperception}
                <button
                  class="plain perc-btn"
                  title="Тайно бросить Восприятие за всех живых героев группы"
                  onclick={() => { combatMenuOpen = false; onpartyperception?.(); }}
                >👁 Восприятие группы</button>
              {/if}
              {#if onscout}
                <button
                  class="plain scout-btn"
                  class:on={scout.active}
                  title={scout.active ? 'Снять «Разведку» со всей группы' : `Повесить «Разведку» (+${scout.bonus} к инициативе) на всю группу`}
                  onclick={() => { onscout?.(); }}
                >{scout.active ? `✓ Разведка +${scout.bonus}` : `Разведка +${scout.bonus}`}</button>
              {/if}
            </div>
            {#if encounter.metrics}
              <div class="metrics">
                <span class="dim small">Опыт: {encounter.metrics.xpPerPlayer} каждому ({encounter.metrics.xpTotal} всего)</span>
                <button class="plain" onclick={() => { combatMenuOpen = false; confirmXp = true; }}>Выдать опыт</button>
              </div>
            {/if}
            <div class="menu-foot">
              <button class="plain" title="Вернуть встречу к подготовке, сохранив участников и инициативу" onclick={() => { combatMenuOpen = false; confirmCancel = true; }}>Отменить бой</button>
              <button class="plain danger" onclick={() => { combatMenuOpen = false; confirmEnd = true; }}>Закончить бой</button>
            </div>
          </div>
        {/if}
      </div>
    </div>
  {/if}

  {#if encounter}
    {#if reminders.length}
      <div class="reminders">
        {#each reminders as { item, index } (index)}
          <div class="reminder">
            <span>{item.action?.type === 'sustain-missed' ? '🔒 ' : ''}{item.text}</span>
            {#if item.action && lastTurn}
              {#if item.action.type === 'sustain-missed'}
                <button class="plain" onclick={() => onturnitem(lastTurn!, index, 'sustain')}>Поддержать</button>
                <button class="plain danger" onclick={() => onturnitem(lastTurn!, index, 'stop')}>Снять</button>
              {:else}
                <button class="plain" onclick={() => onturnitem(lastTurn!, index)}>{item.action.type === 'apply' ? 'Применить' : item.action.type === 'recovery' || item.action.type === 'dying' ? 'Бросить' : item.action.type === 'aura-save' ? 'Спасбросок' : item.action.type === 'affliction' ? 'Испытание' : item.action.type === 'affliction-damage' ? 'Урон' : 'Снизить'}</button>
              {/if}
            {/if}
          </div>
        {/each}
      </div>
    {/if}

    <div class="list">
      {#each encounter.combatants as combatant (combatant.id)}
        <div class="combatant" class:current={combatant.id === encounter.currentId} class:defeated={combatant.defeated} class:delayed={combatant.delayed} class:hidden={combatant.hidden} class:selected={combatant.actorId === selectedId}>
          <div class="row">
            <input
              class="init"
              type="text"
              inputmode="numeric"
              value={combatant.initiative ?? ''}
              placeholder={combatant.initiativeMod !== null ? (combatant.initiativeMod >= 0 ? `+${combatant.initiativeMod}` : String(combatant.initiativeMod)) : '—'}
              title={combatant.initiativeStatistic ? `Инициатива (${combatant.initiativeStatistic}). Можно вписать число` : 'Инициатива: впиши число или брось кубик'}
              onchange={(event) => setInitiative(combatant.id, event.currentTarget.value)}
            />
            <button class="who" onclick={() => onselect(combatant.actorId)} title="Открыть лист">
              <ItemIcon img={combatant.img} kind={combatant.type === 'character' ? 'character' : combatant.type === 'hazard' ? 'hazard' : 'creature'} size={28} />
              <span class="names">
                <span class="name" class:enemy={combatant.alliance === 'opposition'}>
                  {combatant.name}
                  {#if combatant.hidden}<span class="badge" title="Скрыт от игроков">скрыт</span>{/if}
                  {#if combatant.alliance === 'opposition' && !combatant.revealed}<span class="badge dim" title="Игроки видят «неизвестное существо», пока имя не раскрыто">имя скрыто</span>{/if}
                  {#if combatant.delayed}<span class="badge" title="Отложил ход (Задержка)">ждёт</span>{/if}
                  {#if combatant.huntedBy?.length}<span class="badge prey" title="Цель отмечена как «Добыча» следопыта">🎯 Добыча</span>{/if}
                  {#if combatant.regeneration}
                    {@const rg = combatant.regeneration}
                    {#if !rg.active}
                      <span class="badge bad" title="Регенерация отключена{rg.byLabel ? ` (${rg.byLabel})` : ''} до конца следующего хода">🚫 Рег. откл.</span>
                    {:else if rg.atZeroAlive}
                      <span class="badge regen-alive" title="Регенерация активна — существо не погибло на 0 ОЗ{rg.deactivatedBy.length ? `. Отключает: ${rg.deactivatedBy.join(', ')}` : ''}">♻ Рег. {rg.value} (живо)</span>
                    {:else}
                      <span class="badge regen" title="Регенерация {rg.value}{rg.deactivatedBy.length ? `. Отключает: ${rg.deactivatedBy.join(', ')}` : ''}">♻ Рег. {rg.value}</span>
                    {/if}
                  {/if}
                  {#if combatant.recharges?.length}
                    {#each combatant.recharges as rc (rc.itemId)}
                      <span class="badge recharge" title="Способность «{rc.name}» перезаряжается: осталось {rc.remaining} раунд.">⏳ {rc.name}: {rc.remaining} р.</span>
                    {/each}
                  {/if}
                  {#if combatant.defeated}<span class="badge bad">выбыл</span>{/if}
                </span>
                {#if combatant.conditions.length || combatant.effects.length}
                  <span class="dim small conditions">
                    {combatant.conditions.map((condition) => condition.name).join(', ')}{combatant.conditions.length && combatant.effects.length ? ' · ' : ''}{combatant.effects.map((effect) => (effect.remaining ? `${effect.name} (${effect.remaining})` : effect.name)).join(', ')}
                  </span>
                {/if}
              </span>
            </button>
            {#if combatant.hp}
              <span class="hp {hpClass(combatant.hp)}" title="Очки здоровья{combatant.hp.temp ? ` и ${combatant.hp.temp} временных` : ''}">{combatant.hp.value}/{combatant.hp.max}{combatant.hp.temp ? `+${combatant.hp.temp}` : ''}</span>
            {/if}
            {#if combatant.ac !== null}<span class="dim small ac" title="Класс брони">КБ {combatant.ac}</span>{/if}
            <button
              class="mini target"
              class:on={targetId === combatant.actorId}
              class:extra={extraTargetIds.includes(combatant.actorId)}
              title={targetId === combatant.actorId ? 'Основная цель (атаки и эффекты) — нажми, чтобы снять' : extraTargetIds.includes(combatant.actorId) ? 'Дополнительная цель (только эффекты) — нажми, чтобы снять' : targetId ? 'Добавить дополнительной целью (только эффекты)' : 'Сделать основной целью'}
              onclick={() => (ontoggleTarget ? ontoggleTarget(combatant.actorId) : ontarget(targetId === combatant.actorId ? null : combatant.actorId))}
            >◎</button>
            <button class="mini" title="Ещё" onclick={() => (menuFor = menuFor === combatant.id ? null : combatant.id)}>⋯</button>
          </div>
          {#if menuFor === combatant.id}
            <div class="menu">
              {#if !combatant.delayed}
                {@const pos = activeList.findIndex((c) => c.id === combatant.id)}
                <button disabled={pos <= 0} onclick={() => oncommand({ type: 'move', combatantId: combatant.id, direction: 'up' })} title="Поднять на одну позицию выше по инициативе">↑ Выше</button>
                <button disabled={pos < 0 || pos >= activeList.length - 1} onclick={() => oncommand({ type: 'move', combatantId: combatant.id, direction: 'down' })} title="Опустить на одну позицию ниже по инициативе">↓ Ниже</button>
              {/if}
              <button onclick={() => oncommand({ type: 'rollInitiative', combatantIds: [combatant.id] })}>Бросить инициативу</button>
              {#if combatant.id === encounter.currentId}<button onclick={() => oncommand({ type: 'delay', combatantId: combatant.id })} title="Задержка: выйти из порядка ходов и вернуться позже">Отложить ход</button>{/if}
              {#if combatant.delayed}<button onclick={() => oncommand({ type: 'return', combatantId: combatant.id })} title="Вернуться в бой: ходит сразу после того, чей сейчас ход">Вернуться сейчас</button>{/if}
              <button onclick={() => oncommand({ type: 'hidden', combatantId: combatant.id, value: !combatant.hidden })}>{combatant.hidden ? 'Показать игрокам' : 'Скрыть от игроков'}</button>
              {#if combatant.alliance === 'opposition'}<button onclick={() => oncommand({ type: 'reveal', combatantId: combatant.id, value: !combatant.revealed })}>{combatant.revealed ? 'Скрыть имя' : 'Раскрыть имя'}</button>{/if}
              <button onclick={() => oncommand({ type: 'defeated', combatantId: combatant.id, value: !combatant.defeated })}>{combatant.defeated ? 'Вернуть в бой' : 'Выбыл из боя'}</button>
              <button class="danger" onclick={() => ((menuFor = null), oncommand({ type: 'remove', combatantId: combatant.id }))}>Убрать из встречи</button>
            </div>
          {/if}
        </div>
      {:else}
        <p class="dim hint">Во встрече никого. Добавь группу, существ из кампании или из бестиария.</p>
      {/each}
    </div>
  {/if}
</div>

{#if confirmCancel && encounter}
  <div class="shade">
    <div class="dialog" role="dialog" aria-label="Отменить бой">
      <h3>Отменить бой и вернуться к подготовке?</h3>
      <p>Встреча «{encounter.name}», все участники и их инициатива останутся на месте. Раунд сбросится, а активный бой скроется на телефонах игроков.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmCancel = false)}>Оставить бой</button>
        <button class="primary" onclick={() => ((confirmCancel = false), oncommand({ type: 'cancel' }))}>Отменить бой</button>
      </div>
    </div>
  </div>
{/if}

{#if confirmEnd && encounter}
  <div class="shade">
    <div class="dialog" role="dialog" aria-label="Закончить бой">
      <h3>Закончить бой?</h3>
      <p>Встреча «{encounter.name}» закроется. Эффекты «до конца боя» снимутся сами.</p>
      <p class="dim small">Передумаешь — нажми «Отменить» у события «Бой окончен» в журнале.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmEnd = false)}>Продолжить бой</button>
        <button class="danger" onclick={() => ((confirmEnd = false), oncommand({ type: 'end' }))}>Закончить</button>
      </div>
    </div>
  </div>
{/if}

{#if confirmXp && encounter?.metrics}
  <div class="shade">
    <div class="dialog" role="dialog" aria-label="Выдать опыт">
      <h3>Выдать опыт?</h3>
      <p>Каждый персонаж группы во встрече получит {encounter.metrics.xpPerPlayer} опыта.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmXp = false)}>Не сейчас</button>
        <button class="primary" onclick={() => ((confirmXp = false), oncommand({ type: 'awardXp' }))}>Выдать</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .tracker {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
    font-size: 13px;
  }

  .encounter-bar,
  .add-bar,
  .controls,
  .metrics {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 5px 10px;
  }

  .encounter-bar select {
    flex: 1;
    min-width: 0;
  }

  .combat-head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .threat-pill {
    padding: 1px 7px;
    border-radius: 5px;
    font-size: 11px;
    font-weight: 600;
    border: 1px solid var(--line-strong);
    background: var(--chip);
    color: var(--text-dim);
  }
  .threat-pill.good {
    color: var(--good);
    border-color: rgba(124, 207, 142, 0.35);
  }
  .threat-pill.warn {
    color: var(--warn);
    border-color: rgba(224, 169, 108, 0.4);
  }
  .threat-pill.bad {
    color: var(--bad);
    border-color: rgba(224, 122, 106, 0.45);
  }

  .step-turn,
  .next-turn,
  .combat-menu-btn {
    padding: 3px 9px;
    font-size: 12.5px;
  }

  .menu-wrap {
    position: relative;
  }

  .combat-menu {
    position: absolute;
    top: calc(100% + 4px);
    right: 0;
    z-index: 45;
    width: 310px;
    max-width: calc(100vw - 24px);
    padding: 6px 2px;
    border-radius: 8px;
    background: var(--bg-panel);
    border: 1px solid var(--edge);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .combat-menu .init-buttons {
    padding: 4px 10px;
  }

  .menu-foot {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px 2px;
    border-top: 1px solid var(--line);
  }

  .automation {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px 5px;
  }

  .encounter-bar input {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
  }

  select {
    font: inherit;
    font-size: 12.5px;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    padding: 3px 5px;
    min-width: 0;
  }

  .add-bar select {
    flex: 1;
  }

  .add-bar button,
  .controls button {
    padding: 3px 9px;
    font-size: 12.5px;
  }

  .metrics {
    border-top: 1px solid var(--line);
  }

  .metrics .good {
    color: var(--good);
  }

  .metrics .warn {
    color: var(--warn);
  }

  .metrics .bad {
    color: var(--bad);
  }

  .controls {
    border-top: 1px solid var(--line);
    padding-top: 6px;
    padding-bottom: 6px;
  }

  .round {
    font-family: var(--font-head);
    font-size: 15px;
    font-weight: 700;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .init-buttons {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-wrap: wrap;
  }

  .reminders {
    margin: 6px 10px;
    padding: 6px 8px;
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    background: var(--bg-panel);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .reminder {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-left: 6px;
    border-left: 2px solid var(--gold);
  }

  .reminder span {
    flex: 1;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    background: var(--bg);
  }

  .combatant {
    border-bottom: 1px solid var(--line);
  }

  .combatant.current {
    background: var(--bg-panel);
    box-shadow: inset 3px 0 0 var(--gold);
  }

  .combatant.selected .name {
    text-decoration: underline;
  }

  .combatant.defeated {
    opacity: 0.45;
  }

  .combatant.delayed {
    background: repeating-linear-gradient(135deg, transparent 0 8px, rgba(255, 255, 255, 0.02) 8px 16px);
  }

  .combatant.hidden .name {
    font-style: italic;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 5px 8px;
  }

  .init {
    width: 38px;
    text-align: center;
    padding: 2px;
    font-size: 14px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    font-family: var(--font-head);
    color: var(--gold-bright);
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
  }

  .who {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 6px;
    background: transparent;
    border: none;
    padding: 0;
    text-align: left;
  }

  .names {
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.25;
  }

  .name,
  .conditions {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .name.enemy {
    color: #e0a48a;
  }

  .badge {
    margin-left: 4px;
    padding: 0 5px;
    font-size: 10px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    color: var(--text-dim);
  }

  .badge.bad {
    border-color: var(--bad);
    color: var(--bad);
  }

  .badge.prey {
    border-color: var(--gold);
    color: var(--gold-bright);
    background: rgba(212, 168, 79, 0.12);
  }

  .badge.regen {
    border-color: rgba(124, 207, 142, 0.45);
    color: var(--good);
    background: rgba(124, 207, 142, 0.12);
  }

  .badge.regen-alive {
    border-color: var(--gold);
    color: var(--gold-bright);
    background: rgba(124, 207, 142, 0.2);
    font-weight: 700;
  }

  .badge.recharge {
    border-color: rgba(224, 169, 108, 0.5);
    color: var(--warn);
    background: rgba(224, 169, 108, 0.12);
  }

  .hp {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    font-size: 12.5px;
    font-weight: 600;
  }

  .hp.high {
    color: var(--hp-good);
  }

  .hp.mid {
    color: var(--gold-bright);
  }

  .hp.low {
    color: var(--warn);
  }

  .hp.down {
    color: var(--bad);
  }

  .ac {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }

  .mini {
    padding: 1px 6px;
    font-size: 13px;
    border-color: var(--line-strong);
    background: var(--chip);
  }

  .target.on {
    border-color: var(--bad);
    color: var(--bad);
    background: rgba(224, 122, 106, 0.12);
  }

  .target.extra {
    border-color: #e5b83b;
    color: #e5b83b;
    background: rgba(229, 184, 59, 0.12);
  }

  .menu {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 2px 8px 6px 52px;
  }

  .menu button {
    padding: 2px 8px;
    font-size: 12px;
  }

  .plain {
    background: transparent;
    border-color: var(--line-strong);
    padding: 2px 8px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .plain.on {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }

  .danger {
    border-color: var(--bad);
    color: var(--bad);
  }

  .scout-btn,
  .perc-btn {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
    white-space: nowrap;
  }

  .scout-btn.on {
    background: color-mix(in srgb, var(--green) 30%, var(--bg-raised));
    border-color: var(--green-bright);
    color: var(--green-bright);
  }

  .spacer {
    flex: 1;
  }

  .hint {
    padding: 12px;
    font-size: 13.5px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .shade {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .dialog {
    width: min(440px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
