<script lang="ts">
  import type { EngineCommand } from '@lodge/core';
  import { ItemIcon } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { game } from '../lib/game.svelte';
  import { heroSync } from '../lib/hero-sync.svelte';
  import TargetBar from './TargetBar.svelte';

  /**
   * Бой на телефоне: порядок ходов, раунд, «твой ход», «ты следующий»,
   * журнал событий. Имена нераскрытых врагов, их здоровье и броски скрыты ещё на ноутбуке .
   */
  const combat = $derived(game.combat);
  const activeSheet = $derived(heroSync.localSheet?.sheet ?? game.sheet);
  const sustained = $derived(activeSheet?.sustainedSpells ?? []);
  let dismissedRound = $state<number | null>(null);
  let dismissedIds = $state<string[]>([]);
  $effect(() => {
    const r = combat?.round ?? null;
    if (r !== dismissedRound) {
      dismissedRound = r;
      dismissedIds = [];
    }
  });
  const visibleSustained = $derived(sustained.filter((s) => !dismissedIds.includes(s.id)));
  function dismissSustain(id: string): void {
    if (!dismissedIds.includes(id)) dismissedIds = [...dismissedIds, id];
  }
  let onlyMine = $state(false);
  const events = $derived([...game.journal].reverse().filter((event) => !onlyMine || event.mine));
  let rerollEventId = $state<number | null>(null);
  let rerollDie = $state('');
  let rerollBusy = $state(false);
  let rerollError = $state('');

  async function runJournalReroll(eventId: number, dieText?: string): Promise<void> {
    const actorId = activeSheet?.id;
    if (!actorId || rerollBusy) return;
    rerollBusy = true;
    rerollError = '';
    try {
      const trimmed = (dieText ?? '').trim();
      const parsed = Math.trunc(Number(trimmed));
      const input = trimmed !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? { dice: [parsed] } : undefined;
      const res = await connection.rerollJournal(actorId, eventId, input);
      if (!res.ok) {
        rerollError = res.error ?? 'Переброс не состоялся';
      } else {
        rerollEventId = null;
        rerollDie = '';
      }
    } finally {
      rerollBusy = false;
    }
  }

  function sustainSpell(spell: NonNullable<typeof activeSheet>['sustainedSpells'][number]): void {
    const actorId = activeSheet?.id;
    if (!actorId) return;
    const cmd: EngineCommand = { type: 'sustainSpell', spellId: spell.spellId, name: spell.name, rank: spell.rank, active: true, action: 'sustain' };
    void heroSync.command(cmd, actorId);
  }

  function stopSustain(spell: NonNullable<typeof activeSheet>['sustainedSpells'][number]): void {
    const actorId = activeSheet?.id;
    if (!actorId) return;
    const cmd: EngineCommand = { type: 'sustainSpell', spellId: spell.spellId, name: spell.name, rank: spell.rank, active: false, action: 'stop' };
    void heroSync.command(cmd, actorId);
  }

  const time = (at: number): string => new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  /**
   * Цвет здоровья в бою : полное — зелёное, к половине — жёлтое, к концу — красное, 0 — тёмное.
   * У врагов то же по словам: «невредим» зелёный … «едва держится» красный, «повержен» тёмный.
   */
  const TONES = ['#d0483b', '#e07b3c', '#d9b84a', '#a8c24e', '#5fbf6a'];
  function hpTone(value: number, max: number): string {
    if (value <= 0) return '#6b6b6b';
    const ratio = max > 0 ? Math.max(0, Math.min(1, value / max)) : 1;
    return TONES[Math.min(TONES.length - 1, Math.floor(ratio * TONES.length))]!;
  }
  const WORD_TONES: Record<string, string> = { невредим: '#5fbf6a', 'слегка ранен': '#a8c24e', ранен: '#d9b84a', 'тяжело ранен': '#e07b3c', 'едва держится': '#d0483b', повержен: '#6b6b6b', выбыл: '#6b6b6b' };
  const wordTone = (word: string): string => WORD_TONES[word] ?? 'inherit';
  const OUTCOME_CLASS: Record<string, string> = {
    criticalSuccess: 'crit',
    success: 'good',
    failure: 'bad',
    criticalFailure: 'fumble',
  };
</script>

<div class="combat">
  {#if game.clock}
    <div class="clock">
      🕗 {game.clock.date ? `${game.clock.date.weekdayName}, ${game.clock.date.short}` : game.clock.dayText}, {game.clock.time}
      {#if game.clock.date}<span class="dim small">· {game.clock.date.seasonLabel}</span>{/if}
    </div>
  {/if}

  <TargetBar />

  {#if game.binding?.actor && (game.binding.companions?.length ?? 0) > 0}
    <div class="companion-tabs" aria-label="Хозяин и спутники">
      <button type="button" class="comp-tab" class:active={activeSheet?.id === game.binding.actor.id} onclick={() => game.selectActor(game.binding!.actor!.id)}>{game.binding.actor.name}</button>
      {#each game.binding.companions ?? [] as comp (comp.id)}
        <button type="button" class="comp-tab" class:active={activeSheet?.id === comp.id} onclick={() => game.selectActor(comp.id)}>{comp.name}</button>
      {/each}
    </div>
  {/if}

  {#if visibleSustained.length}
    <div class="sustain-banner" class:hot={Boolean(combat?.yourTurn)}>
      <div class="sustain-title">Поддерживаемые заклинания</div>
      <div class="sustain-list">
        {#each visibleSustained as spell (spell.id)}
          <span class="sustain-chip">
            <span>
              {spell.name}{#if spell.remaining} <span class="dim">({spell.remaining})</span>{/if}{#if spell.auraRadius} <span class="dim">{spell.auraRadius} фт</span>{/if}
            </span>
            <button class="sustain-do" title={spell.canExpand ? 'Поддержать и расширить ауру (1 действ.)' : 'Поддержать заклинание (1 действ.)'} onclick={() => sustainSpell(spell)}>Поддержать</button>
            <button class="sustain-stop" title="Закончить поддержание заклинания" onclick={() => stopSustain(spell)}>снять</button>
            <button class="sustain-x" aria-label="Скрыть напоминание на этот раунд: {spell.name}" title="Скрыть напоминание (заклинание останется)" onclick={() => dismissSustain(spell.id)}>×</button>
          </span>
        {/each}
      </div>
    </div>
  {/if}

  {#if combat}
    {#if combat.yourTurn}
      <div class="banner your-turn">Твой ход!</div>
    {:else if combat.youNext}
      <div class="banner next">Ты следующий</div>
    {/if}
    <div class="round">
      <span>Раунд {combat.round}</span>
      {#if combat.currentName}<span class="dim">ходит: {combat.currentName}</span>{/if}
    </div>
    <ol class="order">
      {#each combat.combatants as item (item.id)}
        {@const tid = item.actorId || item.id}
        {@const tIdx = game.targets.indexOf(tid)}
        <li
          class="who {item.side}"
          class:current={item.current}
          class:you={item.you}
          class:out={item.defeated}
          class:t-primary={tIdx === 0}
          class:t-extra={tIdx > 0}
        >
          <span class="mark">{item.current ? '▶' : item.next ? '›' : ''}</span>
          <ItemIcon img={item.img} kind={item.side === 'party' ? 'character' : 'creature'} size={34} />
          <button type="button" class="name name-btn" onclick={() => game.toggleTarget(tid)}>
            <span class="title">
              {item.name}
              {#if item.you}<span class="you-tag">ты</span>{/if}
              {#if item.hunted}<span class="prey-tag">🎯 Добыча</span>{/if}
              {#if tIdx === 0}<span class="target-tag primary">◎ Цель</span>{:else if tIdx > 0}<span class="target-tag extra">◎ Доп.</span>{/if}
            </span>
            <span class="dim small">
              {#if item.hp}<span class="hp" style="color: {hpTone(item.hp.value, item.hp.max)}">{item.hp.value}/{item.hp.max} ОЗ{#if item.hp.temp} +{item.hp.temp}{/if}</span>{:else if item.hpWord}<span class="hp" style="color: {wordTone(item.hpWord)}">{item.hpWord}</span>{/if}
              {#if item.delayed} · ждёт{/if}
              {#if item.conditions.length} · {item.conditions.join(', ')}{/if}
            </span>
          </button>
          {#if item.initiative !== null}<span class="init" title="Инициатива">{item.initiative}</span>{/if}
        </li>
      {/each}
    </ol>
  {:else}
    <p class="dim calm">Сейчас не бой. Когда Ведущий начнёт бой, здесь появится порядок ходов.</p>
  {/if}

  <div class="journal-head">
    <h3>Журнал</h3>
    <label class="mine-only"><input type="checkbox" bind:checked={onlyMine} /> только про меня</label>
  </div>
  <ul class="journal">
    {#each events as event (event.id)}
      <li class:mine={event.mine} class="kind-{event.kind}">
        <div class="meta dim small">{time(event.at)}{event.round ? ` · раунд ${event.round}` : ''}</div>
        <div class={OUTCOME_CLASS[event.outcome ?? ''] ?? ''}>{event.text}</div>
        {#each event.lines as line, i (i)}<div class="dim small {OUTCOME_CLASS[event.lineOutcomes?.[i] ?? ''] ?? ''}">{line}</div>{/each}
        {#if event.canHeroReroll && (activeSheet?.heroPoints?.value ?? 0) > 0 && connection.status === 'online'}
          <div class="j-reroll">
            {#if rerollEventId === event.id}
              <input class="j-reroll-die" type="text" inputmode="numeric" placeholder="d20 (пусто — авто)" bind:value={rerollDie} />
              <button type="button" class="j-hero-btn" disabled={rerollBusy} onclick={() => void runJournalReroll(event.id, rerollDie)}>Перебросить</button>
              <button type="button" class="j-cancel-btn" disabled={rerollBusy} onclick={() => { rerollEventId = null; rerollDie = ''; rerollError = ''; }}>✕</button>
            {:else}
              <button
                type="button"
                class="j-hero-btn"
                disabled={rerollBusy}
                onclick={() => {
                  rerollError = '';
                  const autoForThis =
                    event.rerollKind === 'recovery'
                      ? game.settings.autoPersistentRecovery
                      : event.rerollKind === 'dying'
                        ? game.settings.autoDyingRecovery
                        : game.settings.autoRoll;
                  if (autoForThis) void runJournalReroll(event.id);
                  else {
                    rerollEventId = event.id;
                    rerollDie = '';
                  }
                }}
              >
                ★ Перебросить (очко героизма)
              </button>
            {/if}
            {#if rerollError && rerollEventId === event.id}<div class="j-err">{rerollError}</div>{/if}
          </div>
        {/if}
      </li>
    {:else}
      <li class="dim">Пока пусто.</li>
    {/each}
  </ul>
</div>

<style>
  .combat {
    padding: 10px 12px 24px;
  }

  .j-reroll {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-top: 6px;
  }

  .j-reroll-die {
    width: 132px;
    padding: 4px 8px;
    font-size: 13px;
  }

  .j-hero-btn {
    padding: 4px 10px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid var(--gold);
    border-radius: 6px;
    background: color-mix(in srgb, var(--gold) 18%, var(--bg-raised));
    color: var(--gold-bright);
  }

  .j-cancel-btn {
    padding: 4px 8px;
    font-size: 12px;
  }

  .j-err {
    width: 100%;
    color: var(--bad);
    font-size: 12px;
  }

  .clock {
    font-family: var(--font-head);
    color: var(--gold-bright);
    margin-bottom: 10px;
  }

  .banner {
    padding: 14px;
    margin-bottom: 10px;
    border-radius: var(--radius);
    text-align: center;
    font-family: var(--font-head);
    font-size: 26px;
  }

  .banner.your-turn {
    background: var(--green-deep);
    border: 2px solid var(--gold-bright);
    color: var(--gold-bright);
    animation: pulse 1.6s ease-in-out infinite;
  }

  .banner.next {
    background: var(--bg-panel);
    border: 1px solid var(--gold);
    color: var(--gold);
    font-size: 20px;
  }

  .sustain-banner {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    margin-bottom: 10px;
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .sustain-banner.hot {
    border-color: var(--gold-bright);
    background: color-mix(in srgb, var(--gold) 12%, var(--bg-raised));
  }

  .sustain-title {
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--gold);
    font-weight: 600;
  }

  .sustain-list {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .sustain-chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    border-radius: 10px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    font-size: 13px;
  }

  .sustain-do {
    padding: 1px 6px;
    border: 1px solid var(--gold-dim);
    border-radius: 6px;
    background: transparent;
    color: var(--gold-bright);
    font-size: 11px;
  }

  .sustain-stop {
    padding: 1px 6px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    background: transparent;
    color: var(--text-dim);
    font-size: 11px;
  }

  .sustain-x {
    padding: 0 4px;
    border: none;
    background: transparent;
    color: var(--text-dim);
    font-size: 15px;
    line-height: 1;
  }

  .companion-tabs {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-bottom: 10px;
  }

  .comp-tab {
    padding: 4px 10px;
    border: 1px solid var(--line);
    border-radius: 14px;
    background: var(--bg-soft);
    color: var(--text-dim);
    font-size: 13px;
  }

  .comp-tab.active {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 18%, var(--bg-soft));
    color: var(--gold-bright);
  }

  @keyframes pulse {
    50% {
      box-shadow: 0 0 18px rgba(230, 201, 136, 0.55);
    }
  }

  .round {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    margin-bottom: 6px;
    font-size: 16px;
  }

  .order {
    list-style: none;
    margin: 0 0 14px;
    padding: 0;
  }

  .who {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 6px;
    border-bottom: 1px solid var(--line);
    border-left: 3px solid transparent;
  }

  .who.party {
    border-left-color: var(--green-bright);
  }

  .who.enemy {
    border-left-color: var(--bad);
  }

  .who.current {
    background: var(--green-shade);
  }

  .who.you .title {
    color: var(--gold-bright);
  }

  .who.out {
    opacity: 0.45;
    text-decoration: line-through;
  }

  .mark {
    width: 12px;
    color: var(--gold-bright);
  }

  .name {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }

  .you-tag {
    margin-left: 6px;
    padding: 0 6px;
    border-radius: 8px;
    font-size: 11px;
    background: var(--gold);
    color: var(--bg);
  }

  .init {
    font-variant-numeric: tabular-nums;
    color: var(--text-dim);
  }

  .calm {
    margin: 6px 0 16px;
  }

  .journal-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }

  .journal-head h3 {
    font-size: 16px;
  }

  .mine-only {
    display: inline-flex;
    gap: 6px;
    align-items: center;
    color: var(--text-dim);
    font-size: 13px;
  }

  .journal {
    list-style: none;
    margin: 6px 0 0;
    padding: 0;
  }

  .journal li {
    padding: 7px 4px;
    border-bottom: 1px solid var(--line);
  }

  .journal li.mine {
    border-left: 3px solid var(--gold);
    padding-left: 8px;
  }

  .journal li.kind-turn {
    color: var(--gold-bright);
  }

  .meta {
    margin-bottom: 1px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 13px;
  }

  .hp {
    font-weight: 600;
  }

  .crit {
    color: #3be8b0;
    font-weight: 700;
  }

  .good {
    color: var(--good);
    font-weight: 600;
  }

  .bad {
    color: var(--warn);
    font-weight: 600;
  }

  .fumble {
    color: var(--bad);
    font-weight: 600;
  }

  .name-btn {
    background: transparent;
    border: none;
    color: inherit;
    text-align: left;
    padding: 0;
    cursor: pointer;
  }

  .who.t-primary {
    outline: 1px solid #e05246;
    background: color-mix(in srgb, #e05246 10%, var(--bg-raised));
  }

  .who.t-extra {
    outline: 1px solid var(--gold);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-raised));
  }

  .target-tag {
    margin-left: 6px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
  }

  .target-tag.primary {
    background: color-mix(in srgb, #e05246 25%, var(--bg));
    color: #ffb8b1;
  }

  .target-tag.extra {
    background: color-mix(in srgb, var(--gold) 25%, var(--bg));
    color: var(--gold-bright);
  }

  .prey-tag {
    margin-left: 6px;
    padding: 1px 6px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 600;
    background: color-mix(in srgb, var(--gold) 20%, var(--bg));
    color: var(--gold-bright);
    border: 1px solid color-mix(in srgb, var(--gold) 50%, transparent);
  }
</style>
