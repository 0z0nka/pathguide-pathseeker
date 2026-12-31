<script lang="ts">
  import { pf2eDegreeOfSuccess, spellSaveDamageMultiplier, type StrikeFollowUpSpec } from '@lodge/core';
  import type { ApplyDamageRequest, CheckResult, JournalEvent, RollResult } from '../../shared/types';

  /**
   * Журнал событий: броски, урон, изменения листов, ходы боя. Новые — сверху.
   * У каждого события, которое что-то изменило, — «Отменить»: возвращает всё, что оно поменяло.
   * Под броском урона — кнопки «урон / половина / двойной / блок / лечение» и «Испытание…» для нескольких целей.
   */
  interface Props {
    events: JournalEvent[];
    /** Персонажи группы — для очистки журнала у выбранного игрока или у всех. */
    party?: { id: string; name: string }[];
    /** Цель для кнопок урона (выбирается вверху панели). */
    targetId: string | null;
    targetName: string | null;
    /** У цели поднят щит: только тогда «Блок» . */
    targetShieldRaised: boolean;
    onapply: (event: JournalEvent, request: ApplyDamageRequest, combinedParentIds?: number[]) => Promise<void> | void;
    ondamage: (event: JournalEvent, critical: boolean, subResult?: CheckResult, halve?: boolean) => void;
    onspellstrikedamage?: (event: JournalEvent, critical: boolean) => void;
    onspellstrikesave?: (event: JournalEvent) => void;
    onfinisherfail?: (result: CheckResult) => void;
    onpersistent: (event: JournalEvent, instances: { formula: string; type: string; label: string }[]) => void;
    onundo: (event: JournalEvent) => void;
    onreroll?: (event: JournalEvent, options: { spendHeroPoint?: boolean; dice?: number[] }) => void;
    onflatreroll?: (event: JournalEvent, options: { spendHeroPoint?: boolean; dice?: number[] }) => void;
    onsave: (event: JournalEvent) => void;
    ondeathability?: (event: JournalEvent, ability: import('@lodge/core').DeathAbilitySpec) => void;
    ontriggeredstrike?: (event: JournalEvent, effects: import('@lodge/core').TriggeredStrikeEffect[]) => void;
    onstrikefollowup?: (event: JournalEvent, spec: StrikeFollowUpSpec, fallbackTargetId: string | null) => void;
    onturnitem: (event: JournalEvent, index: number, mode?: 'sustain' | 'stop') => void;
    onclear: () => void;
    onclearplayers?: (actorId: string | null) => void;
    onlink?: (uuid: string) => void;
  }

  let { events, party = [], targetId, targetName, targetShieldRaised, onapply, ondamage, onspellstrikedamage, onspellstrikesave, onfinisherfail, onpersistent, onundo, onreroll, onflatreroll, onsave, ondeathability, ontriggeredstrike, onstrikefollowup, onturnitem, onclear, onclearplayers, onlink }: Props = $props();

  let filter = $state<'all' | 'rolls' | 'combat'>('all');
  let clearMenuOpen = $state(false);
  let rerollFor = $state<number | null>(null);
  let rerollDie = $state('');
  let rerollHero = $state(false);
  let flatRerollFor = $state<number | null>(null);
  let flatRerollDie = $state('');
  let selectedDamageIds = $state<number[]>([]);
  let partyPercDc = $state<Record<number, string>>({});

  function submitFlatReroll(event: JournalEvent): void {
    const parsed = Math.trunc(Number(flatRerollDie.trim()));
    const die = flatRerollDie.trim() !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? parsed : null;
    flatRerollFor = null;
    flatRerollDie = '';
    onflatreroll?.(event, { spendHeroPoint: true, ...(die !== null ? { dice: [die] } : {}) });
  }

  function openReroll(event: JournalEvent): void {
    const isParty = Boolean(event.actorId && party.some((p) => p.id === event.actorId));
    const isFail = event.roll?.kind === 'check' && (event.roll.outcome === 'failure' || event.roll.outcome === 'criticalFailure');
    rerollFor = event.id;
    rerollDie = '';
    rerollHero = Boolean(isParty && isFail && !event.reroll?.heroUsed);
  }

  function submitReroll(event: JournalEvent): void {
    const parsed = Math.trunc(Number(rerollDie.trim()));
    const dice = rerollDie.trim() !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? [parsed] : undefined;
    const spendHeroPoint = rerollHero;
    rerollFor = null;
    rerollDie = '';
    onreroll?.(event, { spendHeroPoint, ...(dice ? { dice } : {}) });
  }

  const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);
  const OUTCOME_CLASS: Record<string, string> = { criticalSuccess: 'crit', success: 'good', failure: 'bad', criticalFailure: 'fumble' };
  const time = (ms: number): string => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

  /** Применённый урон и критспека показываются под своим броском, а не отдельной строкой. */
  const byParent = $derived.by(() => {
    const map = new Map<number, JournalEvent[]>();
    for (const event of events) {
      if ((event.kind === 'damage' || Boolean(event.critSpec)) && typeof event.parentId === 'number') {
        const list = map.get(event.parentId) ?? [];
        list.push(event);
        map.set(event.parentId, list);
      }
    }
    return map;
  });
  /** Дочерние события save-target показываются прямо внутри строк испытания (с индивидуальной отменой). */
  const ids = $derived(new Set(events.map((event) => event.id)));
  const shown = $derived(
    [...events]
      .reverse()
      .filter((event) => event.kind !== 'save-target')
      .filter((event) => !((event.kind === 'damage' || Boolean(event.critSpec)) && typeof event.parentId === 'number' && ids.has(event.parentId)))
      .filter((event) => (filter === 'rolls' ? event.kind === 'roll' || event.kind === 'damage' || event.kind === 'save' : filter === 'combat' ? event.round !== null || event.kind === 'turn' || event.kind === 'initiative' || event.kind === 'encounter' : true)),
  );
  const SAVE_STAT_RU: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Рефлекс', will: 'Воля' };

  /** Все события бросков урона, уже применённые (включая входящие в объединённое применение урона). */
  const appliedDamageRollIds = $derived.by(() => {
    const set = new Set<number>();
    for (const event of events) {
      if (event.undone || event.kind !== 'damage') continue;
      if (typeof event.parentId === 'number') set.add(event.parentId);
      for (const cid of event.combinedParentIds ?? []) set.add(cid);
    }
    return set;
  });

  const secondaryCombinedIds = $derived.by(() => {
    const set = new Set<number>();
    for (const event of events) {
      if (event.undone || event.kind !== 'damage' || !event.combinedParentIds?.length) continue;
      for (const cid of event.combinedParentIds) {
        if (cid !== event.parentId) set.add(cid);
      }
    }
    return set;
  });

  function isCombinableDamage(event: JournalEvent): boolean {
    return (
      event.kind === 'roll' &&
      event.roll?.kind === 'damage' &&
      !event.roll.healing &&
      !event.roll.plain &&
      Boolean(event.roll.messageId) &&
      !event.undone &&
      !appliedDamageRollIds.has(event.id)
    );
  }

  /** Серия неприменённых бросков урона того же актёра по той же цели, идущих подряд до этого события. */
  const streakByEventId = $derived.by(() => {
    const map = new Map<number, number[]>();
    for (let i = 0; i < events.length; i++) {
      const cur = events[i]!;
      if (!isCombinableDamage(cur)) continue;
      const curTarget = cur.roll?.kind === 'damage' ? (cur.roll.target?.id ?? null) : null;
      const group: number[] = [cur.id];
      for (let j = i - 1; j >= 0; j--) {
        const prev = events[j]!;
        if (prev.undone) continue;
        if (prev.kind === 'turn' || prev.kind === 'encounter') break;
        if (prev.kind === 'damage') break;
        if (isCombinableDamage(prev)) {
          const prevTarget = prev.roll?.kind === 'damage' ? (prev.roll.target?.id ?? null) : null;
          if (prev.actorId === cur.actorId && prevTarget === curTarget) {
            group.unshift(prev.id);
          } else {
            break;
          }
        }
      }
      if (group.length >= 2) {
        // Показываем кнопку быстрого сложения только на самом свежем броске серии.
        const hasNewer = events.slice(i + 1).some((later) => {
          if (later.undone) return false;
          if (later.kind === 'turn' || later.kind === 'encounter' || later.kind === 'damage') return false;
          if (!isCombinableDamage(later)) return false;
          const laterTarget = later.roll?.kind === 'damage' ? (later.roll.target?.id ?? null) : null;
          return later.actorId === cur.actorId && laterTarget === curTarget;
        });
        if (!hasNewer) map.set(cur.id, group);
      }
    }
    return map;
  });

  const selectedDamageEvents = $derived(
    selectedDamageIds
      .map((id) => events.find((e) => e.id === id))
      .filter((e): e is JournalEvent => Boolean(e && isCombinableDamage(e))),
  );

  const combinedSummary = $derived.by(() => {
    if (selectedDamageEvents.length < 2) return null;
    const byType = new Map<string, number>();
    let total = 0;
    let commonTargetId: string | null = null;
    let commonTargetName: string | null = null;
    for (const ev of selectedDamageEvents) {
      if (ev.roll?.kind !== 'damage') continue;
      total += ev.roll.total;
      if (!commonTargetId && ev.roll.target) {
        commonTargetId = ev.roll.target.id;
        commonTargetName = ev.roll.target.name;
      }
      for (const inst of ev.roll.instances) {
        if (inst.persistent) continue;
        byType.set(inst.label, (byType.get(inst.label) ?? 0) + inst.total);
      }
    }
    const breakdown = [...byType.entries()].map(([label, val]) => `${val} ${label}`).join(' + ');
    const destId = commonTargetId ?? targetId;
    const destName = commonTargetId ? commonTargetName : targetName;
    const canShield = Boolean(destId) && (commonTargetId && commonTargetId !== targetId ? true : targetShieldRaised);
    return { total, breakdown, destId, destName, canShield };
  });

  function toggleDamageSelect(id: number): void {
    selectedDamageIds = selectedDamageIds.includes(id)
      ? selectedDamageIds.filter((x) => x !== id)
      : [...selectedDamageIds, id];
  }

  async function applyCombined(multiplier: number, extra: Partial<ApplyDamageRequest> = {}): Promise<void> {
    if (!combinedSummary?.destId || selectedDamageEvents.length < 2) return;
    const destId = combinedSummary.destId;
    const messageIds = selectedDamageEvents
      .map((e) => (e.roll?.kind === 'damage' ? e.roll.messageId : null))
      .filter((id): id is string => Boolean(id));
    if (messageIds.length < 2) return;
    const parentIds = selectedDamageEvents.map((e) => e.id);
    const newest = selectedDamageEvents[selectedDamageEvents.length - 1]!;
    const isCrit = extra.critical ?? selectedDamageEvents.some((e) => e.roll?.kind === 'damage' && e.roll.critical);
    selectedDamageIds = [];
    await onapply(newest, { targetId: destId, messageIds, multiplier, ...extra, ...(isCrit ? { critical: true } : {}) }, parentIds);
  }

  /** Простой спасбросок: крит. успех — без урона, успех — половина, провал — весь, крит. провал — двойной. */
  function saveMultiplier(save: NonNullable<JournalEvent['save']>, outcome: CheckResult['outcome']): number {
    return spellSaveDamageMultiplier(null, save.basic, outcome, save.damageMultipliers);
  }
  const MULTIPLIER_LABEL: Record<string, string> = { '0': 'без урона', '0.5': 'половина', '1': 'весь урон', '2': 'двойной' };

  function apply(event: JournalEvent, roll: RollResult, multiplier: number, extra: Partial<ApplyDamageRequest> = {}): void {
    const destId = roll.target?.id ?? targetId;
    if (!destId) return;
    onapply(event, { targetId: destId, messageId: roll.messageId, multiplier, ...extra });
  }

  function applySave(event: JournalEvent, targetIdForSave: string, multiplier: number): Promise<void> | void {
    const save = event.save;
    if (!save?.damageMessageId || multiplier <= 0) return;
    // Критический провал спасброска — как крит: «При смерти» растёт на 2 .
    const critical = save.targets.find((target) => target.actorId === targetIdForSave)?.result?.outcome === 'criticalFailure';
    return onapply(event, { targetId: targetIdForSave, messageId: save.damageMessageId, multiplier, critical });
  }

  async function applySaveAll(event: JournalEvent): Promise<void> {
    const save = event.save;
    if (!save?.damageMessageId) return;
    for (const target of save.targets) {
      if (!target.result || target.applied) continue;
      const multiplier = saveMultiplier(save, target.result.outcome);
      if (multiplier > 0) await applySave(event, target.actorId, multiplier);
    }
  }
</script>

{#snippet check(result: CheckResult)}
  {#if result.flatChecks?.length}
    <div class="flat-list">
      {#each result.flatChecks as fc, idx (`${fc.id}:${idx}`)}
        <span class="mod flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
          {fc.passed ? '✓' : '✕'} Чистая ({fc.reason}{fc.targetName ? `, ${fc.targetName}` : ''}): <b>{fc.die}</b> / КС {fc.dc}
        </span>
      {/each}
    </div>
  {/if}
  {#if result.flatCheckFailed}
    <div class="outcome fumble">{result.outcomeLabel ?? `Чистая проверка провалена (${result.flatCheckFailed.die} против КС ${result.flatCheckFailed.dc})`}</div>
  {:else}
    {#if result.recallKnowledge}
      {@const rk = result.recallKnowledge}
      <div class="rk-card">
        <div class="rk-head">
          <b>{rk.skillLabel}</b>
          {#if rk.autoPicked}<span class="tag">авто</span>{/if}
          {#if rk.isLore}<span class="tag">Знание</span>{/if}
          {#if rk.targetName}<span class="dim">→ {rk.targetName}</span>{/if}
        </div>
        <div class="numbers">
          <span class="total">{result.total}</span>
          <span class="dim">= {result.dice.length > 1 ? `[${result.dice.join(', ')}] → ` : ''}{result.die ?? '?'} {signed(result.totalModifier)}</span>
        </div>
        {#if rk.dcs}
          <div class="dim small">
            КС: стандарт {rk.dcs.standard} · неспец. Знание {rk.dcs.unspecificLore} · спец. Знание {rk.dcs.specificLore}
          </div>
          {#if rk.isLore}
            <div class="rk-lore-grid">
              {#if rk.unspecificLoreOutcome}
                <span class="rk-verdict">Неспец. (КС {rk.dcs.unspecificLore}): <b class="outcome {OUTCOME_CLASS[rk.unspecificLoreOutcome.outcome]}">{rk.unspecificLoreOutcome.label}</b></span>
              {/if}
              {#if rk.specificLoreOutcome}
                <span class="rk-verdict">Спец. (КС {rk.dcs.specificLore}): <b class="outcome {OUTCOME_CLASS[rk.specificLoreOutcome.outcome]}">{rk.specificLoreOutcome.label}</b></span>
              {/if}
            </div>
          {:else if rk.standardOutcome}
            <div class="outcome {OUTCOME_CLASS[rk.standardOutcome.outcome]}">{rk.standardOutcome.label} (против КС {rk.dcs.standard})</div>
          {/if}
        {:else if result.outcome}
          <div class="outcome {OUTCOME_CLASS[result.outcome]}">{result.outcomeLabel}</div>
        {/if}
      </div>
    {:else}
      <div class="numbers">
        <span class="total">{result.total}</span>
        {#if result.die === 20}
          <span class="nat-badge nat20" title="Натуральная 20 на d20 повышает степень успеха на 1">нат. 20</span>
        {:else if result.die === 1}
          <span class="nat-badge nat1" title="Натуральная 1 на d20 понижает степень успеха на 1">нат. 1</span>
        {/if}
        <span class="dim">= {result.dice.length > 1 ? `[${result.dice.join(', ')}] → ` : ''}{result.die ?? '?'} {signed(result.totalModifier)}</span>
        {#if result.dc}<span class="dim">против {result.target ? `${result.target.name}, ` : ''}КС {result.dc.value}</span>{/if}
      </div>
      {#if result.outcome}<div class="outcome {OUTCOME_CLASS[result.outcome]}">{result.outcomeLabel}</div>{/if}
    {/if}
  {/if}
  {#if result.situation?.lines.length}
    <div class="situation">{result.situation.lines.join(' · ')}</div>
  {/if}
  {#if result.modifiers.some((modifier) => modifier.enabled)}
    <div class="mods">
      {#each result.modifiers.filter((modifier) => modifier.enabled) as modifier, index (index)}<span class="mod">{modifier.label} {signed(modifier.value)}</span>{/each}
    </div>
  {/if}
  {#each result.notes as note, index (index)}<div class="note">{#if note.title}<b>{note.title}</b>{' '}{/if}{#if note.uuid && onlink}<button class="link inline-note-link" onclick={() => onlink?.(note.uuid!)}>{note.text}</button>{:else}{note.text}{/if}</div>{/each}
  {#if result.critSpec && !result.critSpec.execution}
    <div class="crit-spec">
      <b>Критспека ({result.critSpec.groupLabel}):</b> {result.critSpec.description}
    </div>
  {/if}
{/snippet}

{#snippet deathAbilityButtons(ev: JournalEvent)}
  {#if ev.deathAbilities?.length && !ev.undone && ondeathability}
    <div class="death-abilities">
      {#each ev.deathAbilities as ability (ability.id)}
        <button
          type="button"
          class="small-button"
          title={ability.description}
          onclick={() => ondeathability?.(ev, ability)}
        >
          🌿 {ability.name}{#if ability.distance} ({ability.distance} фт){/if}
        </button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet triggeredStrikeButtons(ev: JournalEvent)}
  {#if ev.triggeredStrikeEffects?.length && !ev.undone && ontriggeredstrike}
    {@const doneSet = new Set(ev.triggeredStrikeDoneIds ?? [])}
    {@const remaining = ev.triggeredStrikeEffects.filter((ef, i) => !doneSet.has(ef.gear?.key ?? ef.actionId ?? `${ef.name}:${i}`))}
    <div class="death-abilities">
      {#each ev.triggeredStrikeEffects as eff, i (`${eff.gear?.key ?? eff.actionId ?? eff.name}:${i}`)}
        {@const effKey = eff.gear?.key ?? eff.actionId ?? `${eff.name}:${i}`}
        {@const isDone = doneSet.has(effKey)}
        <button
          type="button"
          class="small-button"
          disabled={isDone}
          onclick={() => ontriggeredstrike?.(ev, [eff])}
        >
          {isDone ? '✓ ' : eff.triggerKind === 'critical' ? '💥 ' : '⚔ '}{eff.name}{#if !eff.gear?.arc} ({SAVE_STAT_RU[eff.statistic] ?? eff.statistic} КС {eff.dc}){/if}
        </button>
      {/each}
      {#if remaining.length >= 2}
        <button
          type="button"
          class="small-button reroll-btn"
          onclick={() => ontriggeredstrike?.(ev, remaining)}
        >
          Запросить все сразу ({remaining.length})
        </button>
      {/if}
    </div>
  {/if}
{/snippet}

{#snippet applied(child: JournalEvent)}
  {#if child.critSpec}
    <div class="applied crit-spec-applied" class:undone={child.undone}>
      <div class="crit-spec-row">
        <span class="crit-spec-head">
          <b>Критспека ({child.critSpec.groupLabel}):</b>
          {#if child.critSpec.execution}
            <span>{child.critSpec.execution.targetName} — {child.critSpec.execution.summary}</span>
          {:else}
            <span>{child.title}</span>
          {/if}
        </span>
        {#if child.undone}<span class="tag">отменено</span>{:else if child.undoable}<button class="plain" onclick={() => onundo(child)}>Отменить</button>{/if}
      </div>
      <div class="crit-spec-desc">{child.critSpec.description}</div>
    </div>
  {:else}
    <div class="applied" class:undone={child.undone}>
      <span>{child.title}</span>
      {#if child.applied}
        {#each child.applied.adjustments as adjustment, position (position)}<span class="mod">{adjustment.type} {signed(adjustment.adjustment)}</span>{/each}
        {#if child.applied.shield}<span class="mod">щит −{child.applied.shield.damage}{child.applied.shield.destroyed ? ', разрушен' : child.applied.shield.broken ? ', сломан' : ''}</span>{/if}
        <span class="dim small">ОЗ {child.applied.hp.before} → {child.applied.hp.after}</span>
        {#if child.applied.dying}<span class="mod dying">{child.applied.dying}</span>{/if}
      {/if}
      {#if child.undone}<span class="tag">отменено</span>{:else if child.undoable}<button class="plain" onclick={() => onundo(child)}>Отменить</button>{/if}
    </div>
    {#if child.lines.length}
      <div class="lines applied-notes">
        {#each child.lines as line, index (index)}<span class="line">{line}</span>{/each}
      </div>
    {/if}
    {@render deathAbilityButtons(child)}
    {@render triggeredStrikeButtons(child)}
  {/if}
{/snippet}

<div class="journal">
  <div class="head">
    <div class="seg-filter" role="group" aria-label="Что показывать">
      <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>Все</button>
      <button class:on={filter === 'rolls'} onclick={() => (filter = 'rolls')}>Броски</button>
      <button class:on={filter === 'combat'} onclick={() => (filter = 'combat')}>Бой</button>
    </div>
    <span class="spacer"></span>
    {#if onclearplayers}
      <span class="clear-wrap">
        <button class="plain" onclick={() => (clearMenuOpen = !clearMenuOpen)} title="Очистить журнал только на телефонах игроков">У игроков ▾</button>
        {#if clearMenuOpen}
          <span class="clear-menu">
            <button class="plain" onclick={() => { clearMenuOpen = false; onclearplayers(null); }}>Очистить у всех</button>
            {#each party as member (member.id)}
              <button class="plain" onclick={() => { clearMenuOpen = false; onclearplayers(member.id); }}>У {member.name}</button>
            {/each}
          </span>
        {/if}
      </span>
    {/if}
    <button class="plain" onclick={onclear} disabled={events.length === 0} title="Очистить только журнал Ведущего в Ложе (у игроков сохраняется)">Очистить</button>
  </div>
  {#if combinedSummary && selectedDamageEvents.length >= 2}
    <div class="combine-bar">
      <div class="combine-head">
        <b>Сумма урона ({selectedDamageEvents.length} бросков): {combinedSummary.total}</b>
        {#if combinedSummary.breakdown}<span class="dim small">{combinedSummary.breakdown}</span>{/if}
        <span class="dim small">· {combinedSummary.destId ? `Цель: ${combinedSummary.destName}` : 'выбери цель'}</span>
      </div>
      <div class="buttons">
        <button class="primary" disabled={!combinedSummary.destId} onclick={() => void applyCombined(1)}>Урон</button>
        <button disabled={!combinedSummary.destId} onclick={() => void applyCombined(0.5)}>Половина</button>
        <button disabled={!combinedSummary.destId} onclick={() => void applyCombined(2)}>Двойной</button>
        <button disabled={!combinedSummary.canShield} onclick={() => void applyCombined(1, { shieldBlock: true })}>Блок</button>
        <button class="plain" onclick={() => (selectedDamageIds = [])}>Сбросить</button>
      </div>
    </div>
  {/if}
  <div class="list">
    {#each shown as event (event.id)}
      <div class="entry kind-{event.kind}" class:undone={event.undone}>
        <div class="meta">
          {#if event.actorName}<span class="who">{event.actorName}</span>{/if}
          <span class="spacer"></span>
          {#if event.round !== null}<span class="dim small">раунд {event.round}</span>{/if}
          <span class="dim small">{time(event.at)}</span>
        </div>
        <div class="title">{#if event.secret}<span title="Скрытая проверка">🔒 </span>{/if}{event.title}</div>

        {#if event.partyPerception}
          {@const rawDc = (partyPercDc[event.id] ?? '').trim()}
          {@const dcVal = rawDc !== '' && Number.isFinite(Number(rawDc)) && Number(rawDc) > 0 ? Math.trunc(Number(rawDc)) : null}
          <div class="party-perc-card">
            <div class="party-perc-bar">
              <span class="dim small">Сравнить с КС (только у Ведущего):</span>
              <input
                class="perc-dc-input"
                type="text"
                inputmode="numeric"
                placeholder="КС…"
                value={partyPercDc[event.id] ?? ''}
                oninput={(e) => (partyPercDc = { ...partyPercDc, [event.id]: e.currentTarget.value })}
              />
            </div>
            <div class="party-perc-rows">
              {#each event.partyPerception.rows as row (row.actorId)}
                {@const verdict = dcVal !== null ? pf2eDegreeOfSuccess(row.total, row.die, dcVal) : null}
                <div class="party-perc-row">
                  <div class="party-perc-who">
                    <span class="save-name">{row.actorName}</span>
                    {#if row.senses.length}
                      <span class="dim small">{row.senses.join(', ')}</span>
                    {/if}
                  </div>
                  <span class="dim small tabular" class:nat20={row.die === 20} class:nat1={row.die === 1}>
                    d20={row.die} {signed(row.modifier)}
                  </span>
                  <span class="save-total">{row.total}</span>
                  {#if verdict}
                    <span class="outcome {OUTCOME_CLASS[verdict.outcome]}">{verdict.label}</span>
                  {/if}
                </div>
              {/each}
            </div>
          </div>
        {/if}

        {#if event.multiResults && event.multiResults.length > 1}
          <div class="save-list">
            {#each event.multiResults as sub, idx (`${sub.targetId ?? 'none'}:${idx}`)}
              <div class="save-row">
                <span class="save-name">{sub.targetName ?? 'Без цели'}</span>
                {#if sub.result.kind === 'check'}
                  {@const isHit = !sub.result.flatCheckFailed && (sub.result.outcome === 'success' || sub.result.outcome === 'criticalSuccess' || sub.result.outcome === null)}
                  {#if sub.result.flatChecks?.length}
                    {#each sub.result.flatChecks as fc, fIdx (`${fc.id}:${fIdx}`)}
                      <span class="mod flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
                        {fc.passed ? '✓' : '✕'} {fc.reason}: {fc.die}/{fc.dc}
                      </span>
                    {/each}
                  {/if}
                  {#if sub.result.flatCheckFailed}
                    <span class="outcome fumble">{sub.result.outcomeLabel ?? 'Провал чистой'}</span>
                  {:else}
                    <span class="save-total" title="{sub.result.die ?? '?'} {signed(sub.result.totalModifier)}">{sub.result.total}</span>
                    {#if sub.result.outcome}<span class="outcome {OUTCOME_CLASS[sub.result.outcome]}">{sub.result.outcomeLabel}</span>{/if}
                  {/if}
                  {#if !sub.result.flatCheckFailed && (sub.result.strike || sub.result.spell?.hasDamage) && !event.undone}
                    <span class="spacer"></span>
                    {#if isHit}
                      <button class="small-button" onclick={() => ondamage(event, false, sub.result as CheckResult)}>Урон</button>
                      <button class="small-button" onclick={() => ondamage(event, true, sub.result as CheckResult)}>Крит. урон</button>
                      {#if sub.result.strikeFollowUps?.length && onstrikefollowup}
                        {#each sub.result.strikeFollowUps as fu (`${fu.kind}:${fu.strikeSlug}`)}
                          <button
                            class="small-button followup-btn"
                            title={fu.improved ? 'Свободное действие (Ремастер): проверка Атлетики без ШМА' : 'Действие: проверка Атлетики без ШМА'}
                            onclick={() => onstrikefollowup?.(event, fu, sub.targetId ?? targetId)}
                          >{fu.label}</button>
                        {/each}
                      {/if}
                    {:else if sub.result.finisherFailureDamage && onfinisherfail}
                      <button class="small-button" onclick={() => onfinisherfail?.(sub.result as CheckResult)}>
                        {sub.result.finisherFailureDamage.halve ? 'Половина точного урона' : 'Точный урон (провал)'}
                      </button>
                    {:else if sub.result.outcome === 'failure' && sub.result.spell?.halfOnFailure}
                      <button class="small-button" onclick={() => ondamage(event, false, sub.result as CheckResult, true)}>
                        Половина урона (провал)
                      </button>
                    {/if}
                  {/if}
                {:else}
                  {@const subDmg = sub.result}
                  {@const subDest = subDmg.target?.id ?? targetId}
                  <span class="save-total">{subDmg.total}</span>
                  {#if !event.undone}
                    <span class="spacer"></span>
                    <button class="small-button" disabled={!subDest} onclick={() => subDest && onapply(event, { targetId: subDest, messageId: subDmg.messageId, multiplier: 1 })}>Урон</button>
                    <button class="small-button" disabled={!subDest} onclick={() => subDest && onapply(event, { targetId: subDest, messageId: subDmg.messageId, multiplier: 0.5 })}>Половина</button>
                    <button class="small-button" disabled={!subDest} onclick={() => subDest && onapply(event, { targetId: subDest, messageId: subDmg.messageId, multiplier: 2 })}>Двойной</button>
                    <button class="small-button" disabled={!subDest} onclick={() => subDest && onapply(event, { targetId: subDest, messageId: subDmg.messageId, multiplier: 1, shieldBlock: true })}>Блок</button>
                  {/if}
                {/if}
              </div>
            {/each}
          </div>
        {:else if event.roll?.kind === 'check'}
          {@const chk = event.roll}
          {@const isHit = !chk.flatCheckFailed && (chk.outcome === 'success' || chk.outcome === 'criticalSuccess' || chk.outcome === null)}
          {@render check(chk)}
          {#if !chk.flatCheckFailed && (chk.strike || chk.spell?.hasDamage || chk.spellstrike) && !event.undone}
            <div class="buttons">
              {#if chk.spellstrike}
                {@const ss = chk.spellstrike}
                {#if isHit && chk.strike}
                  <button class:primary={chk.outcome === 'success'} onclick={() => ondamage(event, false)}>Урон оружия</button>
                  <button class:primary={chk.outcome === 'criticalSuccess'} onclick={() => ondamage(event, true)}>Крит. оружия</button>
                {/if}
                {#if ss.kind === 'attack'}
                  {#if isHit && ss.hasDamage && onspellstrikedamage}
                    <button class:primary={chk.outcome === 'success'} onclick={() => onspellstrikedamage(event, false)}>Урон: {ss.spellName}</button>
                    <button class:primary={chk.outcome === 'criticalSuccess'} onclick={() => onspellstrikedamage(event, true)}>Крит: {ss.spellName}</button>
                  {:else if isHit && !ss.hasDamage && ss.spellUuid && onlink}
                    <button onclick={() => onlink(ss.spellUuid!)}>Открыть: {ss.spellName}</button>
                  {/if}
                {:else if ss.kind === 'save' && !ss.disrupted && ss.save && onspellstrikesave}
                  <button class:primary={chk.outcome === 'failure' || isHit} onclick={() => onspellstrikesave(event)}>
                    Спасбросок: {ss.spellName} (КС {ss.save.dc}){ss.save.isArea ? ' · область' : ''}
                  </button>
                {/if}
              {:else if isHit}
                <button onclick={() => ondamage(event, false)}>Урон</button>
                <button onclick={() => ondamage(event, true)}>Крит. урон</button>
                {#if chk.strikeFollowUps?.length && onstrikefollowup}
                  {#each chk.strikeFollowUps as fu (`${fu.kind}:${fu.strikeSlug}`)}
                    <button
                      class="followup-btn"
                      title={fu.improved ? 'Свободное действие (Ремастер): проверка Атлетики без ШМА' : 'Действие: проверка Атлетики без ШМА'}
                      onclick={() => onstrikefollowup?.(event, fu, targetId)}
                    >{fu.label}</button>
                  {/each}
                {/if}
              {:else if chk.finisherFailureDamage && onfinisherfail}
                <button onclick={() => onfinisherfail?.(chk)}>
                  {chk.finisherFailureDamage.halve ? 'Половина точного урона' : 'Точный урон (провал)'}
                </button>
              {:else if chk.outcome === 'failure' && chk.spell?.halfOnFailure}
                <button onclick={() => ondamage(event, false, undefined, true)}>
                  Половина урона (провал)
                </button>
              {/if}
            </div>
          {/if}
        {:else if event.roll?.kind === 'damage'}
          {@const roll = event.roll}
          {@const effectiveTargetId = roll.target?.id ?? targetId}
          {@const effectiveTargetName = roll.target?.name ?? targetName}
          {@const canShieldBlock = Boolean(effectiveTargetId) && (roll.target?.id && roll.target.id !== targetId ? true : targetShieldRaised)}
          {@const persistent = roll.instances.filter((instance) => instance.persistent && instance.formula && instance.type)}
          {#if roll.flatChecks?.length}
            <div class="flat-list">
              {#each roll.flatChecks as fc, idx (`${fc.id}:${idx}`)}
                <span class="mod flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
                  {fc.passed ? '✓' : '✕'} Чистая ({fc.reason}{fc.targetName ? `, ${fc.targetName}` : ''}): <b>{fc.die}</b> / КС {fc.dc}
                </span>
              {/each}
            </div>
          {/if}
          <div class="numbers">
            <span class="total">{roll.total}</span>
            <span class="dim">{roll.formula}</span>
          </div>
          <div class="mods">
            {#each roll.instances as instance, index (index)}
              <span class="mod type" class:precision={instance.component === 'precision'}>
                {instance.persistent ? instance.formula : instance.total} {instance.label}{instance.persistent ? ' (продолжительный)' : ''}
                {#if instance.dice?.length}<span class="dim"> ({instance.dice.map((d) => `${d.results.join('+')}`).join(', ')})</span>{/if}
              </span>
            {/each}
            {#if !roll.instances.some((inst) => inst.dice?.length)}
              {#each roll.dice as die, index (index)}<span class="mod">d{die.faces}: {die.results.join(', ')}</span>{/each}
            {/if}
          </div>
          {#each roll.notes as note, index (index)}<div class="note">{#if note.title}<b>{note.title}</b>{' '}{/if}{#if note.uuid && onlink}<button class="link inline-note-link" onclick={() => onlink?.(note.uuid!)}>{note.text}</button>{:else}{note.text}{/if}</div>{/each}
          {#if roll.critSpec}
            <div class="crit-spec">
              <b>Критспека ({roll.critSpec.groupLabel}):</b> {roll.critSpec.description}
            </div>
          {/if}
          {#if event.kind !== 'command' && !roll.plain}
            {@const combinable = isCombinableDamage(event)}
            {@const inSum = selectedDamageIds.includes(event.id)}
            {@const streak = streakByEventId.get(event.id)}
            <div class="buttons">
              <button disabled={!effectiveTargetId} title="Нанести цели весь урон" onclick={() => apply(event, roll, 1)}>Урон</button>
              <button disabled={!effectiveTargetId} title="Половина: успех в простом спасброске" onclick={() => apply(event, roll, 0.5)}>Половина</button>
              <button disabled={!effectiveTargetId} title="Двойной: критический провал в простом спасброске" onclick={() => apply(event, roll, 2)}>Двойной</button>
              <button disabled={!canShieldBlock} title={canShieldBlock ? 'Цель блокирует поднятым щитом' : 'Блокировать можно только поднятым щитом: у цели он не поднят'} onclick={() => apply(event, roll, 1, { shieldBlock: true })}>Блок</button>
              <button disabled={!effectiveTargetId} title="Вылечить цель на эту сумму" onclick={() => apply(event, roll, 1, { heal: true })}>Лечение</button>
              {#if combinable}
                <button class:sum-on={inSum} title="Добавить в общую сумму урона (сопротивления и слабости применятся 1 раз)" onclick={() => toggleDamageSelect(event.id)}>
                  {inSum ? '✓ В сумме' : '+ В сумму'}
                </button>
              {/if}
              {#if streak && streak.length >= 2}
                <button class="sum-quick" title="Сложить этот и предыдущие броски урона по той же цели до сопротивлений" onclick={() => (selectedDamageIds = [...streak])}>
                  Сложить с прошлым ({streak.length})
                </button>
              {/if}
              {#if persistent.length}
                <button disabled={!effectiveTargetId} title="Повесить на цель продолжительный урон из этого броска (с учётом крита по правилам)" onclick={() => onpersistent(event, persistent.map((item) => ({ formula: item.formula, type: item.type, label: item.label })))}>Повесить продолжительный урон</button>
              {/if}
              <button title="Спасбросок нескольких целей: у каждой свой результат и свой урон" onclick={() => onsave(event)}>Испытание…</button>
            </div>
            {#if secondaryCombinedIds.has(event.id)}
              <div class="dim small">✓ Учтено в объединённом уроне</div>
            {/if}
            <div class="dim small">{effectiveTargetId ? `Цель: ${effectiveTargetName}` : 'Выбери цель вверху панели или в бою.'}</div>
          {/if}
        {/if}

        {#if event.applied && !(typeof event.parentId === 'number' && ids.has(event.parentId))}
          {#each event.applied.adjustments as adjustment, position (position)}<span class="mod">{adjustment.type} {signed(adjustment.adjustment)}</span>{/each}
          <span class="dim small">ОЗ {event.applied.hp.before} → {event.applied.hp.after}</span>
        {/if}

        {@render deathAbilityButtons(event)}
        {@render triggeredStrikeButtons(event)}

        {#if event.save}
          {@const save = event.save}
          <div class="dim small">
            {#if save.targets.every((t) => t.directDamage)}
              Урон без спасброска · {save.damageTotal} ОЗ
            {:else if save.targets.every((t) => t.healing)}
              Лечение без спасброска · {save.damageTotal} ОЗ
            {:else}
            {save.basic ? 'простой спасбросок' : 'спасбросок'}: {save.label}, КС {save.dc}{save.damageTotal !== null ? ` · урон ${save.damageTotal}` : ''}
            {/if}
          </div>
          <div class="save-list">
            {#each save.targets as target (target.actorId)}
              {@const multiplier = target.result ? saveMultiplier(save, target.result.outcome) : 0}
              <div class="save-row" class:undone={Boolean(target.undone)}>
                <span class="save-name">
                  {target.name}{#if target.heroRerolled} <span class="tag" title="Переброшено очком героизма">★</span>{/if}
                </span>
                {#if target.result}
                  <span class="save-total" title="{target.result.die ?? '?'} {signed(target.result.totalModifier)}">{target.result.total}</span>
                  {#if target.result.die === 20}
                    <span class="nat-badge nat20" title="Натуральная 20 на d20 повышает степень успеха на 1">нат. 20</span>
                  {:else if target.result.die === 1}
                    <span class="nat-badge nat1" title="Натуральная 1 на d20 понижает степень успеха на 1">нат. 1</span>
                  {/if}
                  <span class="outcome {OUTCOME_CLASS[target.result.outcome ?? ''] ?? ''}">{target.result.outcomeLabel}</span>
                {:else}
                  <span class="dim small">{target.healing ? 'Лечение' : target.directDamage ? 'Урон' : target.error}</span>
                {/if}
                <span class="spacer"></span>
                {#if target.undone}
                  <span class="tag">отменено</span>
                {:else if target.applied || (target.effectsApplied?.length ?? 0) > 0}
                  <span class="dim small save-applied">
                    {#if target.applied}{target.applied.text}{target.applied.dying ? ` · ${target.applied.dying}` : ''}{/if}{#if target.applied && (target.effectsApplied?.length ?? 0) > 0} · {/if}{#if target.effectsApplied?.length}{target.effectsApplied.join(', ')}{/if}
                  </span>
                  {#if target.outcomeEventId && !event.undone}
                    <button class="plain small-undo" title="Отменить урон и эффекты только для этой цели" onclick={() => onundo({ id: target.outcomeEventId! } as JournalEvent)}>Отменить</button>
                  {/if}
                {:else if save.damageMessageId && target.result && !event.undone && !target.outcomeEventId}
                  {#if multiplier > 0}
                    <button class="small-button" onclick={() => applySave(event, target.actorId, multiplier)}>{MULTIPLIER_LABEL[String(multiplier)] ?? 'урон'}</button>
                  {:else}
                    <span class="dim small">без урона</span>
                  {/if}
                {/if}
              </div>
              {#if target.deathAbilities?.length && !target.undone && !event.undone && ondeathability}
                <div class="death-abilities">
                  {#each target.deathAbilities as ability (ability.id)}
                    <button type="button" class="small-button" onclick={() => ondeathability?.(event, ability)}>
                      🌿 {ability.name}{#if ability.distance} ({ability.distance} фт){/if}
                    </button>
                  {/each}
                </div>
              {/if}
            {/each}
          </div>
          {#if save.damageMessageId && save.targets.some((target) => target.result && !target.applied && !target.outcomeEventId && !target.undone)}
            <div class="buttons"><button onclick={() => applySaveAll(event)}>Урон всем по результату</button></div>
          {/if}
        {/if}

        {#if event.report}
          {#each event.report.items as item, index (index)}
            {@const done = item.done || (event.doneItems ?? []).includes(index)}
            <div class="turn-item item-{item.kind}" class:done>
              <span>{item.action?.type === 'sustain-missed' ? '🔒 ' : ''}{item.actorName && item.kind !== 'sustain' && item.kind !== 'sustain-missed' ? `${item.actorName}: ` : ''}{item.text}</span>
              {#if item.action && !done && !event.undone}
                {#if item.action.type === 'sustain-missed'}
                  <span class="sustain-missed-actions">
                    <button class="small-button" onclick={() => onturnitem(event, index, 'sustain')}>Поддержать</button>
                    <button class="small-button danger" onclick={() => onturnitem(event, index, 'stop')}>Снять заклинание</button>
                  </span>
                {:else}
                  <button class="small-button" onclick={() => onturnitem(event, index)}>
                    {item.action.type === 'apply' ? (item.action.heal ? 'Вылечить' : 'Нанести урон') : item.action.type === 'recovery' || item.action.type === 'dying' || item.action.type === 'recurring-tick' ? 'Бросить' : item.action.type === 'aura-save' ? 'Спасбросок' : item.action.type === 'affliction' ? 'Испытание' : item.action.type === 'affliction-damage' ? 'Урон' : 'Снизить'}
                  </button>
                {/if}
              {/if}
            </div>
          {/each}
        {/if}

        {#if (event.lines.length || event.gmLines?.length) && !event.report && !event.multiResults}
          <div class="lines">
            {#each event.lines as line, index (index)}<span class="line">{line}</span>{/each}
            {#each event.gmLines ?? [] as gline, index (`gm:${index}`)}<span class="line gm-only" title="Скрытый недуг — игрокам не показывается">🔒 {gline}</span>{/each}
          </div>
        {/if}

        {#each byParent.get(event.id) ?? [] as child (child.id)}{@render applied(child)}{/each}

        {#if event.undone}
          <span class="tag">отменено</span>
        {:else if event.undoable || (event.reroll && onreroll) || (event.flatReroll && !event.flatRerollUsed && onflatreroll && event.actorId && party.some((p) => p.id === event.actorId))}
          <div class="undo-line">
            {#if event.flatReroll && !event.flatRerollUsed && onflatreroll && event.actorId && party.some((p) => p.id === event.actorId)}
              {#if flatRerollFor === event.id}
                <div class="reroll-inline">
                  <input
                    class="reroll-die"
                    type="text"
                    inputmode="numeric"
                    placeholder="d20"
                    bind:value={flatRerollDie}
                    onkeydown={(e) => e.key === 'Enter' && submitFlatReroll(event)}
                  />
                  <button class="small-button reroll-btn" onclick={() => submitFlatReroll(event)}>★ Перебросить</button>
                  <button class="plain" onclick={() => (flatRerollFor = null)}>✕</button>
                </div>
              {:else}
                <button
                  class="small-button reroll-btn"
                  onclick={() => {
                    flatRerollFor = event.id;
                    flatRerollDie = '';
                  }}
                  title="Потратить 1 очко героизма и перебросить проваленную чистую проверку"
                >★ Перебросить за очко героизма</button>
              {/if}
            {/if}
            {#if event.reroll && onreroll}
              {#if rerollFor === event.id}
                <div class="reroll-inline">
                  <input
                    class="reroll-die"
                    type="text"
                    inputmode="numeric"
                    placeholder="d20"
                    bind:value={rerollDie}
                    onkeydown={(e) => e.key === 'Enter' && submitReroll(event)}
                  />
                  {#if event.actorId && party.some((p) => p.id === event.actorId)}
                    <label class="reroll-hero-check">
                      <input type="checkbox" bind:checked={rerollHero} />
                      <span>Очко героизма</span>
                    </label>
                  {/if}
                  <button class="small-button" onclick={() => submitReroll(event)}>Перебросить</button>
                  <button class="plain" onclick={() => (rerollFor = null)}>✕</button>
                </div>
              {:else}
                <button
                  class="small-button reroll-btn"
                  onclick={() => openReroll(event)}
                  title="Откатить состояние от этой проверки и перебросить заново"
                >↻ Перебросить</button>
              {/if}
            {/if}
            {#if event.undoable}
              <button class="plain" onclick={() => onundo(event)} title="Вернуть всё, что изменило это событие">Отменить</button>
            {/if}
          </div>
        {/if}
      </div>
    {:else}
      <p class="dim hint">Событий пока нет. Броски, урон, изменения листов и ходы боя появятся здесь — и любое можно будет отменить.</p>
    {/each}
  </div>
</div>

<style>
  .journal {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 1;
  }

  .death-abilities {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
    margin-top: 4px;
  }

  .small-undo {
    font-size: 11px;
    padding: 1px 6px;
    flex: none;
  }

  .save-row.undone {
    opacity: 0.55;
    text-decoration: line-through;
  }

  .reroll-inline {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .reroll-die {
    width: 54px;
    text-align: center;
    padding: 2px 5px;
    font-size: 12px;
  }

  .reroll-hero-check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 12px;
    color: var(--gold-bright);
    cursor: pointer;
  }

  .reroll-btn {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }

  .followup-btn {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }

  .inline-note-link {
    text-align: left;
    text-decoration: underline;
    color: var(--gold-bright);
    cursor: pointer;
    padding: 0;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .seg-filter {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    overflow: hidden;
    background: var(--bg-inset);
  }

  .seg-filter button {
    padding: 2px 9px;
    font-size: 12px;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
  }

  .seg-filter button.on {
    background: var(--bg-panel);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .spacer {
    flex: 1;
  }

  .list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    background: var(--bg);
  }

  .entry {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
    overflow-wrap: anywhere;
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
  }

  .entry.undone {
    opacity: 0.5;
  }

  .entry.kind-turn {
    background: var(--bg-raised);
    border-left: 3px solid var(--gold);
  }

  .meta {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }

  .who {
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-size: 14px;
    font-weight: 600;
  }

  .title {
    font-weight: 600;
    color: var(--text);
  }

  .numbers {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    font-variant-numeric: tabular-nums;
  }

  .total {
    font-family: var(--font-head);
    font-size: 22px;
    font-weight: 700;
    line-height: 1;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .outcome {
    font-weight: 600;
    text-decoration: none;
  }

  .outcome.crit {
    color: var(--crit);
    font-weight: 700;
    text-decoration: none;
  }

  .outcome.good {
    color: var(--good);
  }

  .outcome.bad {
    color: var(--warn);
  }

  .outcome.fumble {
    color: var(--bad);
  }

  .mods,
  .lines {
    display: flex;
    flex-wrap: wrap;
    gap: 3px 5px;
  }

  .mod,
  .line {
    padding: 1px 6px;
    border: 1px solid var(--line-strong);
    border-radius: 5px;
    background: var(--chip);
    color: var(--text-dim);
    font-size: 11.5px;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .line {
    white-space: normal;
  }

  .mod.type {
    border-color: var(--gold-dim);
    color: var(--text);
  }

  .mod.type.precision {
    border-style: dashed;
  }

  .line.gm-only {
    border-color: rgba(224, 169, 108, 0.45);
    color: var(--warn);
  }

  .clear-wrap {
    position: relative;
  }

  .clear-menu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 30;
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 170px;
    padding: 4px;
    background: var(--bg-panel);
    border: 1px solid var(--edge);
    border-radius: 8px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.55);
  }

  .clear-menu button {
    text-align: left;
    border-color: transparent;
    padding: 4px 8px;
  }

  .clear-menu button:hover {
    background: var(--chip);
  }

  .mod.dying {
    border-color: var(--bad);
    color: var(--bad);
  }

  .note {
    color: var(--text-dim);
    font-size: 12.5px;
  }

  .situation {
    color: var(--text-dim);
    font-size: 12px;
    font-style: italic;
  }

  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 2px;
  }

  .buttons button {
    padding: 2px 8px;
    font-size: 12px;
    background: var(--chip);
    border-color: var(--line-strong);
  }

  .buttons button:hover:not(:disabled) {
    border-color: var(--gold-dim);
  }

  .applied {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 6px;
    margin-top: 3px;
    padding: 4px 7px;
    border-left: 2px solid var(--hp-good);
    background: var(--bg-raised);
    border-radius: 0 5px 5px 0;
  }

  .applied.undone {
    opacity: 0.5;
    text-decoration: line-through;
  }

  .crit-spec {
    margin-top: 3px;
    padding: 5px 8px;
    border-left: 2px solid var(--gold);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-raised));
    border-radius: 0 5px 5px 0;
    font-size: 12.5px;
    line-height: 1.35;
  }

  .crit-spec b {
    color: var(--gold-bright);
  }

  .crit-spec-applied {
    flex-direction: column;
    align-items: stretch;
    gap: 3px;
    border-left-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-raised));
  }

  .crit-spec-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }

  .crit-spec-head b {
    color: var(--gold-bright);
    margin-right: 4px;
  }

  .crit-spec-desc {
    font-size: 12px;
    color: var(--text-dim);
    line-height: 1.35;
  }

  .save-list {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .save-row,
  .turn-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 6px;
    border-left: 2px solid var(--line-strong);
  }

  .turn-item.done {
    color: var(--text-dim);
  }

  .turn-item.item-persistent,
  .turn-item.item-recovery {
    border-left-color: var(--bad);
  }

  .turn-item.item-sustain,
  .turn-item.item-sustain-missed {
    border-left-color: var(--gold);
    flex-wrap: wrap;
  }

  .sustain-missed-actions {
    display: inline-flex;
    gap: 6px;
    flex-wrap: wrap;
    margin-left: auto;
  }

  .turn-item.item-expired {
    border-left-color: var(--line-strong);
  }

  .save-row {
    flex-wrap: wrap;
  }

  .save-applied {
    flex-basis: 100%;
    padding-left: 8px;
  }

  .save-name {
    min-width: 0;
    flex: 0 1 auto;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .save-total {
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-size: 15px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }

  .nat-badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    font-weight: 700;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }

  .nat-badge.nat20 {
    background: rgba(212, 168, 79, 0.22);
    color: var(--gold-bright);
    border: 1px solid var(--gold);
  }

  .nat-badge.nat1 {
    background: rgba(224, 92, 92, 0.24);
    color: #f38888;
    border: 1px solid #d45d5d;
  }

  .applied-notes {
    margin-left: 8px;
  }

  .small-button {
    padding: 1px 8px;
    font-size: 12px;
    margin-left: auto;
  }

  .undo-line {
    display: flex;
    justify-content: flex-end;
  }

  .tag {
    align-self: flex-start;
    padding: 0 6px;
    border: 1px solid var(--line-strong);
    border-radius: 9px;
    font-size: 11px;
    color: var(--text-dim);
  }

  .plain {
    background: transparent;
    border-color: var(--line-strong);
    padding: 2px 8px;
    font-size: 12px;
    color: var(--text-dim);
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

  .flat-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-bottom: 2px;
  }

  .flat-chip {
    white-space: normal;
  }

  .flat-chip.flat-ok {
    border-color: var(--good);
    color: var(--good);
  }

  .flat-chip.flat-fail {
    border-color: var(--bad);
    color: var(--bad);
  }

  .rk-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-left: 2px solid var(--gold);
    border-radius: 0 6px 6px 0;
    background: color-mix(in srgb, var(--gold) 8%, var(--bg-raised));
  }

  .rk-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    font-size: 13px;
  }

  .rk-lore-grid {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 12.5px;
  }

  .rk-verdict {
    color: var(--text);
  }

  .combine-bar {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px 10px;
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-raised));
    border-bottom: 1px solid var(--gold);
  }

  .combine-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 6px;
    font-size: 12.5px;
  }

  .combine-head b {
    color: var(--gold-bright);
  }

  .buttons button.sum-on,
  .buttons button.sum-quick {
    border-color: var(--gold);
    color: var(--gold-bright);
  }

  .party-perc-card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 7px 8px;
    border-left: 2px solid var(--gold);
    border-radius: 0 6px 6px 0;
    background: color-mix(in srgb, var(--gold) 8%, var(--bg-raised));
  }

  .party-perc-bar {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .perc-dc-input {
    width: 62px;
    padding: 2px 6px;
    font-size: 12.5px;
    text-align: center;
  }

  .party-perc-rows {
    display: flex;
    flex-direction: column;
    gap: 3px;
  }

  .party-perc-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 6px;
    border-radius: 5px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .party-perc-who {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .nat20 {
    color: var(--crit);
    font-weight: 700;
  }

  .nat1 {
    color: var(--bad);
    font-weight: 700;
  }
</style>
