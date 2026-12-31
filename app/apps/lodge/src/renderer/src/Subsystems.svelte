<script lang="ts">
  import {
    infiltrationCurrentDcMod,
    reputationTierOf,
    SUBSYSTEM_KIND_LABELS,
    subsystemLevelDc,
    type Outcome,
    type SubsystemCheckSpec,
    type SubsystemKind,
    type SubsystemScene,
  } from '@lodge/core';
  import type { ActorSummary, SubsystemRollRequest } from '../../shared/types';

  interface Props {
    party: { id: string; name: string }[];
    onclose: () => void;
  }

  let { party, onclose }: Props = $props();

  let list = $state<SubsystemScene[]>([]);
  let actors = $state<ActorSummary[]>([]);
  let selectedId = $state<string | null>(null);
  let activeActorId = $state<string>('');
  let status = $state('');
  let createOpen = $state(false);
  let repReason = $state<Record<string, string>>({});
  let repCustom = $state<Record<string, string>>({});

  const KINDS: SubsystemKind[] = ['victory', 'chase', 'influence', 'research', 'infiltration', 'reputation'];
  const KIND_ICONS: Record<SubsystemKind, string> = {
    victory: '★',
    chase: '🏃',
    influence: '🎭',
    research: '📚',
    infiltration: '🗝',
    reputation: '🏛',
  };

  const SKILLS: { slug: string; label: string }[] = [
    { slug: 'perception', label: 'Восприятие' },
    { slug: 'acrobatics', label: 'Акробатика' },
    { slug: 'arcana', label: 'Аркана' },
    { slug: 'athletics', label: 'Атлетика' },
    { slug: 'crafting', label: 'Ремесло' },
    { slug: 'deception', label: 'Обман' },
    { slug: 'diplomacy', label: 'Дипломатия' },
    { slug: 'intimidation', label: 'Запугивание' },
    { slug: 'medicine', label: 'Медицина' },
    { slug: 'nature', label: 'Природа' },
    { slug: 'occultism', label: 'Оккультизм' },
    { slug: 'performance', label: 'Выступление' },
    { slug: 'religion', label: 'Религия' },
    { slug: 'society', label: 'Общество' },
    { slug: 'stealth', label: 'Скрытность' },
    { slug: 'survival', label: 'Выживание' },
    { slug: 'thievery', label: 'Воровство' },
  ];

  $effect(() => {
    void window.lodge.subsystemList().then((items) => {
      list = items;
      if (!selectedId && items.length) selectedId = items[0]!.id;
    });
    void window.lodge.campaignState().then((st) => {
      actors = st.actors ?? [];
    });
    const offSub = window.lodge.onSubsystems((items) => {
      list = items;
      if (selectedId && !items.some((i) => i.id === selectedId)) {
        selectedId = items[0]?.id ?? null;
      } else if (!selectedId && items.length) {
        selectedId = items[0]!.id;
      }
    });
    return () => offSub();
  });

  $effect(() => {
    if (!activeActorId && party.length) activeActorId = party[0]!.id;
    else if (activeActorId && party.length && !party.some((p) => p.id === activeActorId)) activeActorId = party[0]!.id;
  });

  const selected = $derived(list.find((s) => s.id === selectedId) ?? null);
  const activeScenes = $derived(list.filter((s) => !s.completed));
  const completedScenes = $derived(list.filter((s) => s.completed));
  const partyLevel = $derived.by(() => {
    const heroes = actors.filter((a) => a.type === 'character' && a.alliance === 'party' && !a.masterId);
    if (!heroes.length) return 1;
    return Math.max(0, Math.round(heroes.reduce((s, h) => s + (h.level || 1), 0) / heroes.length));
  });
  const dcEasy = $derived(subsystemLevelDc(partyLevel, 'easy'));
  const dcStd = $derived(subsystemLevelDc(partyLevel, 'standard'));
  const dcHard = $derived(subsystemLevelDc(partyLevel, 'hard'));
  const dcVeryHard = $derived(subsystemLevelDc(partyLevel, 'very-hard'));
  const campaignNpcs = $derived(actors.filter((a) => a.type === 'npc'));

  const uid = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

  function flash(msg: string): void {
    status = msg;
  }

  async function createScene(kind: SubsystemKind): Promise<void> {
    createOpen = false;
    const res = await window.lodge.subsystemEdit({ type: 'create', kind });
    if (res.ok && res.id) {
      selectedId = res.id;
      flash(`Создана сцена: ${SUBSYSTEM_KIND_LABELS[kind]}`);
    } else if (res.error) flash(res.error);
  }

  async function saveScene(mutate: (copy: SubsystemScene) => void): Promise<void> {
    if (!selected) return;
    const copy = structuredClone($state.snapshot(selected)) as SubsystemScene;
    mutate(copy);
    const res = await window.lodge.subsystemEdit({ type: 'update', scene: copy });
    if (!res.ok && res.error) flash(res.error);
  }

  async function adjust(payload: Omit<Extract<import('../../shared/types').SubsystemEdit, { type: 'adjust' }>, 'type' | 'sceneId'>): Promise<void> {
    if (!selected) return;
    const res = await window.lodge.subsystemEdit({ type: 'adjust', sceneId: selected.id, ...payload });
    if (res.ok && res.note) flash(res.note);
    else if (res.error) flash(res.error);
  }

  async function nextRound(): Promise<void> {
    if (!selected) return;
    const res = await window.lodge.subsystemEdit({ type: 'nextRound', sceneId: selected.id });
    if (res.ok && res.note) flash(res.note);
    else if (res.error) flash(res.error);
  }

  async function spendEdge(): Promise<void> {
    if (!selected) return;
    const res = await window.lodge.subsystemEdit({ type: 'spendEdge', sceneId: selected.id });
    if (res.ok && res.note) flash(res.note);
    else if (res.error) flash(res.error);
  }

  async function roll(
    check: SubsystemCheckSpec,
    mode: 'lodge' | 'phone',
    targetKind: SubsystemRollRequest['targetKind'],
    targetId: string | null = null,
    participantId: string | null = null,
    title?: string,
  ): Promise<void> {
    if (!selected) return;
    if (!activeActorId) {
      flash('Выбери героя вверху панели');
      return;
    }
    const res = await window.lodge.subsystemRoll({
      sceneId: selected.id,
      actorId: activeActorId,
      mode,
      skillSlug: check.skillSlug || 'perception',
      skillLabel: check.label,
      dc: check.dc,
      secret: Boolean(check.secret),
      targetKind,
      targetId,
      participantId,
      title,
    });
    if (res.ok && res.note) flash(res.note);
    else if (!res.canceled && res.error) flash(res.error);
  }

  function makeCheck(label = 'Дипломатия', skillSlug = 'diplomacy', secret = false): SubsystemCheckSpec {
    return { id: uid(), label, skillSlug, dc: dcStd, secret, revealed: !secret };
  }

  function applyOutcomeButtons(
    targetId: string | null,
    participantId: string | null = null,
    spendEdge = false,
  ): { label: string; outcome: Outcome; cls: string }[] {
    void targetId;
    void participantId;
    void spendEdge;
    return [
      { label: 'Крит +2', outcome: 'criticalSuccess', cls: 'good' },
      { label: 'Успех +1', outcome: 'success', cls: 'good' },
      { label: 'Провал 0', outcome: 'failure', cls: 'warn' },
      { label: 'Крит.пр −1', outcome: 'criticalFailure', cls: 'bad' },
    ];
  }
</script>

<svelte:window onkeydown={(e) => e.key === 'Escape' && onclose()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="panel" role="dialog" aria-modal="true" aria-label="Подсистемы PF2e">
    <header class="top">
      <div class="top-left">
        <h2>Подсистемы PF2e</h2>
        <span class="dim small" title="Рекомендуемые КС по уровню группы (GM Core)">
          Ур. группы {partyLevel}: Лёгк. <b>{dcEasy}</b> · Станд. <b>{dcStd}</b> · Сложн. <b>{dcHard}</b> · Оч.сложн. <b>{dcVeryHard}</b>
        </span>
      </div>
      <div class="top-right">
        {#if party.length}
          <label class="hero-pick">
            <span class="dim small">Действует:</span>
            <select bind:value={activeActorId}>
              {#each party as member (member.id)}
                <option value={member.id}>{member.name}</option>
              {/each}
            </select>
          </label>
        {/if}
        <button class="plain" onclick={onclose}>Закрыть</button>
      </div>
    </header>

    {#if status}
      <div class="status-bar">
        <span>{status}</span>
        <button class="plain" onclick={() => (status = '')}>✕</button>
      </div>
    {/if}

    <div class="body">
      <aside class="sidebar">
        <div class="create-wrap">
          <button class="primary wide" onclick={() => (createOpen = !createOpen)}>+ Новая сцена ▾</button>
          {#if createOpen}
            <div class="create-menu">
              {#each KINDS as kind (kind)}
                <button onclick={() => void createScene(kind)}>
                  <span>{KIND_ICONS[kind]}</span>
                  <span>{SUBSYSTEM_KIND_LABELS[kind]}</span>
                </button>
              {/each}
            </div>
          {/if}
        </div>

        <div class="scene-list">
          {#if activeScenes.length}
            <div class="sec-title">Активные · {activeScenes.length}</div>
            {#each activeScenes as item (item.id)}
              <button class="scene-item" class:selected={selectedId === item.id} onclick={() => (selectedId = item.id)}>
                <span class="icon">{KIND_ICONS[item.kind]}</span>
                <span class="sinfo">
                  <span class="sname">{item.name}</span>
                  <span class="dim small">{SUBSYSTEM_KIND_LABELS[item.kind]}</span>
                </span>
                {#if item.shown}<span class="eye" title="Показано игрокам">👁</span>{/if}
              </button>
            {/each}
          {/if}

          {#if completedScenes.length}
            <div class="sec-title">Завершённые · {completedScenes.length}</div>
            {#each completedScenes as item (item.id)}
              <button class="scene-item done" class:selected={selectedId === item.id} onclick={() => (selectedId = item.id)}>
                <span class="icon">{KIND_ICONS[item.kind]}</span>
                <span class="sinfo">
                  <span class="sname">{item.name}</span>
                  <span class="dim small">{SUBSYSTEM_KIND_LABELS[item.kind]}</span>
                </span>
              </button>
            {/each}
          {/if}

          {#if !list.length}
            <p class="dim small pad">Сцен пока нет. Нажми «+ Новая сцена» и выбери любую из шести подсистем PF2e.</p>
          {/if}
        </div>
      </aside>

      <section class="workspace">
        {#if !selected}
          <div class="empty">
            <p>Выбери сцену слева или создай новую: Очки победы, Погоня, Влияние, Исследование, Проникновение или Репутация.</p>
            <p class="dim small">Всё сохраняется в кампании, каждая проверка и изменение очков попадает в журнал с отменой, а игрокам на телефоны уходит только открытый прогресс без КС и спойлеров.</p>
          </div>
        {:else}
          <div class="scene-head">
            <span class="badge">{KIND_ICONS[selected.kind]} {SUBSYSTEM_KIND_LABELS[selected.kind]}</span>
            <input
              class="name-input"
              type="text"
              value={selected.name}
              onchange={(e) => void saveScene((s) => (s.name = e.currentTarget.value.trim() || s.name))}
            />
            <label class="show-toggle" title="Показать карточку сцены на телефонах всех игроков">
              <input
                type="checkbox"
                checked={selected.shown}
                onchange={(e) => void window.lodge.subsystemEdit({ type: 'toggleShown', id: selected!.id, shown: e.currentTarget.checked })}
              />
              <span>Показать игрокам</span>
            </label>
            <label class="show-toggle" title="При шаге времени подсистемы сдвигать реальные часы кампании (действуют эффекты, недуги и инкубации)">
              <input
                type="checkbox"
                checked={selected.advanceClock !== false}
                onchange={(e) => void saveScene((s) => (s.advanceClock = e.currentTarget.checked))}
              />
              <span>Двигать часы кампании</span>
            </label>
            <label class="show-toggle" title="Скрыть сложность (КС) проверок подсистемы от телефонов игроков">
              <input
                type="checkbox"
                checked={Boolean(selected.hideDcFromPlayers)}
                onchange={(e) => void saveScene((s) => (s.hideDcFromPlayers = e.currentTarget.checked))}
              />
              <span>Скрывать КС от игроков</span>
            </label>
            <button class="plain" onclick={() => void window.lodge.subsystemEdit({ type: 'duplicate', id: selected!.id })}>Копия</button>
            <button
              class="plain"
              onclick={() => void window.lodge.subsystemEdit({ type: 'toggleCompleted', id: selected!.id, completed: !selected!.completed })}
            >
              {selected.completed ? 'Вернуть в активные' : 'Завершить'}
            </button>
            <button
              class="plain danger"
              onclick={() => void window.lodge.subsystemEdit({ type: 'delete', id: selected!.id })}
            >Удалить</button>
          </div>

          <!-- === 1. ОЧКИ ПОБЕДЫ === -->
          {#if selected.kind === 'victory' && selected.victory}
            {@const v = selected.victory}
            <div class="card">
              <div class="row">
                <input
                  class="grow"
                  type="text"
                  placeholder="Цель / описание сцены (видят игроки)"
                  value={v.premise}
                  onchange={(e) => void saveScene((s) => { if (s.victory) s.victory.premise = e.currentTarget.value; })}
                />
                <span class="small">Раунд: <b>{v.round}</b>{#if v.maxRounds} / {v.maxRounds}{/if}</span>
                <input
                  class="tiny"
                  type="number"
                  placeholder="макс"
                  title="Лимит раундов (пусто — без лимита)"
                  value={v.maxRounds ?? ''}
                  onchange={(e) => void saveScene((s) => { if (s.victory) s.victory.maxRounds = e.currentTarget.value ? Math.max(1, Math.trunc(Number(e.currentTarget.value))) : null; })}
                />
                <button class="small" onclick={() => void nextRound()}>+1 раунд</button>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <b>Счётчики очков победы</b>
                <button class="plain" onclick={() => void saveScene((s) => s.victory?.counters.push({ id: uid(), name: 'Новый счётчик', points: 0, target: 10 }))}>+ Счётчик</button>
              </div>
              {#each v.counters as cnt, cIdx (cnt.id)}
                {@const pct = cnt.target && cnt.target > 0 ? Math.min(100, Math.round((cnt.points / cnt.target) * 100)) : 0}
                <div class="sub-box">
                  <div class="row">
                    <input
                      class="grow"
                      type="text"
                      value={cnt.name}
                      onchange={(e) => void saveScene((s) => { if (s.victory?.counters[cIdx]) s.victory.counters[cIdx]!.name = e.currentTarget.value; })}
                    />
                    <span class="big-num">{cnt.points}{#if cnt.target} / {cnt.target}{/if}</span>
                    <input
                      class="tiny"
                      type="number"
                      placeholder="цель"
                      value={cnt.target ?? ''}
                      onchange={(e) => void saveScene((s) => { if (s.victory?.counters[cIdx]) s.victory.counters[cIdx]!.target = e.currentTarget.value ? Math.max(1, Math.trunc(Number(e.currentTarget.value))) : null; })}
                    />
                    <button class="mini" onclick={() => void adjust({ targetId: cnt.id, delta: -1 })}>−1</button>
                    <button class="mini" onclick={() => void adjust({ targetId: cnt.id, delta: 1 })}>+1</button>
                    <button class="mini" onclick={() => void adjust({ targetId: cnt.id, delta: 2 })}>+2</button>
                    {#if v.counters.length > 1}
                      <button class="plain danger" onclick={() => void saveScene((s) => { if (s.victory) s.victory.counters.splice(cIdx, 1); })}>×</button>
                    {/if}
                  </div>
                  {#if cnt.target}
                    <div class="bar"><div class="bar-fill" style="width:{pct}%"></div></div>
                  {/if}
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Проверки сцены</b>
                <button class="plain" onclick={() => void saveScene((s) => s.victory?.checks.push(makeCheck()))}>+ Проверка</button>
              </div>
              {#each v.checks as ch, idx (ch.id)}
                <div class="check-row">
                  <input class="grow" type="text" value={ch.label} onchange={(e) => void saveScene((s) => { if (s.victory?.checks[idx]) s.victory.checks[idx]!.label = e.currentTarget.value; })} />
                  <select value={ch.skillSlug} onchange={(e) => void saveScene((s) => { if (s.victory?.checks[idx]) s.victory.checks[idx]!.skillSlug = e.currentTarget.value; })}>
                    {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                  </select>
                  <label class="small">КС <input class="tiny" type="number" value={ch.dc} onchange={(e) => void saveScene((s) => { if (s.victory?.checks[idx]) s.victory.checks[idx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                  <label class="small" title="Скрытая проверка"><input type="checkbox" checked={Boolean(ch.secret)} onchange={(e) => void saveScene((s) => { if (s.victory?.checks[idx]) s.victory.checks[idx]!.secret = e.currentTarget.checked; })} /> 🔒</label>
                  <button class="small" onclick={() => void roll(ch, 'lodge', 'victory-counter', v.counters[0]?.id ?? null)}>🎲 Ложа</button>
                  <button class="small" onclick={() => void roll(ch, 'phone', 'victory-counter', v.counters[0]?.id ?? null)}>📱 Телефон</button>
                  <button class="plain danger" onclick={() => void saveScene((s) => { if (s.victory) s.victory.checks.splice(idx, 1); })}>×</button>
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Пороги результатов</b>
                <button class="plain" onclick={() => void saveScene((s) => s.victory?.thresholds.push({ id: uid(), points: 5, label: 'Новый порог', effect: '', revealed: false }))}>+ Порог</button>
              </div>
              {#each v.thresholds as th, idx (th.id)}
                {@const reached = (v.counters[0]?.points ?? 0) >= th.points}
                <div class="row" class:reached>
                  <input class="tiny" type="number" value={th.points} onchange={(e) => void saveScene((s) => { if (s.victory?.thresholds[idx]) s.victory.thresholds[idx]!.points = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                  <input type="text" placeholder="Название" value={th.label} onchange={(e) => void saveScene((s) => { if (s.victory?.thresholds[idx]) s.victory.thresholds[idx]!.label = e.currentTarget.value; })} />
                  <input class="grow" type="text" placeholder="Эффект порога…" value={th.effect} onchange={(e) => void saveScene((s) => { if (s.victory?.thresholds[idx]) s.victory.thresholds[idx]!.effect = e.currentTarget.value; })} />
                  <label class="small" title="Показать порог игрокам"><input type="checkbox" checked={th.revealed} onchange={(e) => void saveScene((s) => { if (s.victory?.thresholds[idx]) s.victory.thresholds[idx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                  <button class="plain danger" onclick={() => void saveScene((s) => { if (s.victory) s.victory.thresholds.splice(idx, 1); })}>×</button>
                </div>
              {/each}
            </div>

          <!-- === 2. ПОГОНЯ === -->
          {:else if selected.kind === 'chase' && selected.chase}
            {@const ch = selected.chase}
            <div class="card">
              <div class="row">
                <span class="small">Режим:</span>
                <button class="pill" class:on={ch.mode === 'group'} onclick={() => void saveScene((s) => { if (s.chase) s.chase.mode = 'group'; })}>Групповой</button>
                <button class="pill" class:on={ch.mode === 'individual'} onclick={() => void saveScene((s) => { if (s.chase) s.chase.mode = 'individual'; })}>Индивидуальный</button>
                <label class="small"><input type="checkbox" checked={ch.carryOverCrit} onchange={(e) => void saveScene((s) => { if (s.chase) s.chase.carryOverCrit = e.currentTarget.checked; })} /> Переносить излишек крита</label>
                <span class="spacer"></span>
                <span class="small">Раунд <b>{ch.round}</b>{#if ch.maxRounds}/{ch.maxRounds}{/if}</span>
                <button class="small primary" onclick={() => void nextRound()}>След. раунд ▶</button>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <b>Препятствия ({ch.obstacles.length})</b>
                <button class="plain" onclick={() => void saveScene((s) => s.chase?.obstacles.push({ id: uid(), name: `Препятствие ${(s.chase.obstacles.length ?? 0) + 1}`, description: '', requiredPoints: 4, currentPoints: 0, overcome: false, revealed: false, checks: [makeCheck('Атлетика', 'athletics')] }))}>+ Препятствие</button>
              </div>
              {#each ch.obstacles as obs, oIdx (obs.id)}
                {@const pct = Math.min(100, Math.round((obs.currentPoints / Math.max(1, obs.requiredPoints)) * 100))}
                <div class="sub-box" class:reached={obs.overcome}>
                  <div class="row">
                    <span class="badge">#{oIdx + 1}</span>
                    <input class="grow" type="text" value={obs.name} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]) s.chase.obstacles[oIdx]!.name = e.currentTarget.value; })} />
                    <span class="big-num">{obs.currentPoints} / {obs.requiredPoints}</span>
                    <label class="small">Нужно <input class="tiny" type="number" min="1" value={obs.requiredPoints} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]) s.chase.obstacles[oIdx]!.requiredPoints = Math.max(1, Math.trunc(Number(e.currentTarget.value) || 1)); })} /></label>
                    <label class="small" title="Показать препятствие игрокам"><input type="checkbox" checked={obs.revealed} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]) s.chase.obstacles[oIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                    <button class="plain danger" onclick={() => void saveScene((s) => { if (s.chase) s.chase.obstacles.splice(oIdx, 1); })}>×</button>
                  </div>
                  <div class="bar"><div class="bar-fill" style="width:{pct}%"></div></div>
                  <div class="row">
                    <input class="grow small" type="text" placeholder="Описание препятствия (видят игроки, когда раскрыто)…" value={obs.description} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]) s.chase.obstacles[oIdx]!.description = e.currentTarget.value; })} />
                    {#each applyOutcomeButtons(obs.id) as btn (btn.outcome)}
                      {@const activePart = ch.participants.find((p) => p.actorId === activeActorId)?.id ?? null}
                      <button class="mini {btn.cls}" onclick={() => void adjust({ targetId: obs.id, participantId: activePart, outcome: btn.outcome, actorId: activeActorId || null })}>{btn.label}</button>
                    {/each}
                  </div>
                  {#each obs.checks as ck, cIdx (ck.id)}
                    {@const activePart = ch.participants.find((p) => p.actorId === activeActorId)?.id ?? null}
                    <div class="check-row">
                      <input class="grow" type="text" value={ck.label} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]?.checks[cIdx]) s.chase.obstacles[oIdx]!.checks[cIdx]!.label = e.currentTarget.value; })} />
                      <select value={ck.skillSlug} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]?.checks[cIdx]) s.chase.obstacles[oIdx]!.checks[cIdx]!.skillSlug = e.currentTarget.value; })}>
                        {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                      </select>
                      <label class="small">КС <input class="tiny" type="number" value={ck.dc} onchange={(e) => void saveScene((s) => { if (s.chase?.obstacles[oIdx]?.checks[cIdx]) s.chase.obstacles[oIdx]!.checks[cIdx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                      <button class="small" onclick={() => void roll(ck, 'lodge', 'chase-obstacle', obs.id, activePart, `${obs.name}: ${ck.label}`)}>🎲 Ложа</button>
                      <button class="small" onclick={() => void roll(ck, 'phone', 'chase-obstacle', obs.id, activePart, `${obs.name}: ${ck.label}`)}>📱 Телефон</button>
                      <button class="plain danger" onclick={() => void saveScene((s) => { s.chase?.obstacles[oIdx]?.checks.splice(cIdx, 1); })}>×</button>
                    </div>
                  {/each}
                  <button class="plain small" onclick={() => void saveScene((s) => { s.chase?.obstacles[oIdx]?.checks.push(makeCheck('Акробатика', 'acrobatics')); })}>+ Вариант преодоления</button>
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Участники погони</b>
                <div class="row">
                  <button class="plain" onclick={() => void saveScene((s) => s.chase?.participants.push({ id: uid(), name: 'Преследователь', side: 'pursuer', actorId: null, obstacleIndex: 0, pointsOnCurrent: 0, actedThisRound: false }))}>+ Преследователь</button>
                  <button class="plain" onclick={() => void saveScene((s) => s.chase?.participants.push({ id: uid(), name: 'Участник группы', side: 'party', actorId: null, obstacleIndex: 0, pointsOnCurrent: 0, actedThisRound: false }))}>+ Герой</button>
                </div>
              </div>
              {#each ch.participants as part, pIdx (part.id)}
                <div class="row">
                  <span class="badge" class:enemy={part.side === 'pursuer'}>{part.side === 'party' ? 'Группа' : 'Преследователь'}</span>
                  <input class="grow" type="text" value={part.name} onchange={(e) => void saveScene((s) => { if (s.chase?.participants[pIdx]) s.chase.participants[pIdx]!.name = e.currentTarget.value; })} />
                  <select value={part.obstacleIndex} onchange={(e) => void saveScene((s) => { if (s.chase?.participants[pIdx]) s.chase.participants[pIdx]!.obstacleIndex = Math.trunc(Number(e.currentTarget.value)); })}>
                    {#each ch.obstacles as o, i (o.id)}<option value={i}>#{i + 1} {o.name}</option>{/each}
                  </select>
                  <label class="small"><input type="checkbox" checked={part.actedThisRound} onchange={(e) => void saveScene((s) => { if (s.chase?.participants[pIdx]) s.chase.participants[pIdx]!.actedThisRound = e.currentTarget.checked; })} /> походил</label>
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.chase?.participants.splice(pIdx, 1); })}>×</button>
                </div>
              {/each}
            </div>

          <!-- === 3. ВЛИЯНИЕ === -->
          {:else if selected.kind === 'influence' && selected.influence}
            {@const inf = selected.influence}
            <div class="card">
              <div class="row">
                <span class="small">Раунд <b>{inf.round}</b>{#if inf.maxRounds} / {inf.maxRounds}{/if}</span>
                <input class="tiny" type="number" placeholder="макс" value={inf.maxRounds ?? ''} onchange={(e) => void saveScene((s) => { if (s.influence) s.influence.maxRounds = e.currentTarget.value ? Math.max(1, Math.trunc(Number(e.currentTarget.value))) : null; })} />
                <input type="text" placeholder="длительность (15 мин)" value={inf.roundDuration} onchange={(e) => void saveScene((s) => { if (s.influence) s.influence.roundDuration = e.currentTarget.value; })} />
                <span class="spacer"></span>
                <button class="small primary" onclick={() => void nextRound()}>След. раунд ▶</button>
              </div>
              {#if party.length}
                <div class="row small">
                  <span class="dim">Походили в раунде:</span>
                  {#each party as member (member.id)}
                    {@const done = inf.actedActorIds.includes(member.id)}
                    <button
                      class="pill"
                      class:on={done}
                      onclick={() => void saveScene((s) => {
                        if (!s.influence) return;
                        s.influence.actedActorIds = done
                          ? s.influence.actedActorIds.filter((id) => id !== member.id)
                          : [...s.influence.actedActorIds, member.id];
                      })}
                    >{done ? '✓ ' : ''}{member.name}</button>
                  {/each}
                </div>
              {/if}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Персонажи Влияния ({inf.npcs.length})</b>
                <button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs.push({ id: uid(), name: 'Новый собеседник', role: '', actorId: null, revealed: true, points: 0, perceptionDc: dcStd, willDc: dcStd, discoverySkills: [makeCheck('Восприятие', 'perception', true)], influenceSkills: [makeCheck('Дипломатия', 'diplomacy', false)], weaknesses: [], resistances: [], penalties: [], thresholds: [{ id: uid(), points: 2, label: 'Порог 2', reward: '', revealed: false }] }))}>+ Собеседник</button>
              </div>
              {#each inf.npcs as npc, nIdx (npc.id)}
                <div class="sub-box">
                  <div class="row">
                    <input class="grow" type="text" value={npc.name} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]) s.influence.npcs[nIdx]!.name = e.currentTarget.value; })} />
                    <input type="text" placeholder="Роль / титул" value={npc.role} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]) s.influence.npcs[nIdx]!.role = e.currentTarget.value; })} />
                    {#if campaignNpcs.length}
                      <select
                        title="Привязать NPC из кампании"
                        value={npc.actorId ?? ''}
                        onchange={(e) => {
                          const aid = e.currentTarget.value || null;
                          const found = campaignNpcs.find((a) => a.id === aid);
                          void saveScene((s) => {
                            const target = s.influence?.npcs[nIdx];
                            if (!target) return;
                            target.actorId = aid;
                            if (found && (!target.name || target.name === 'Новый собеседник' || target.name === 'Важный собеседник')) {
                              target.name = found.name;
                            }
                          });
                        }}
                      >
                        <option value="">без привязки</option>
                        {#each campaignNpcs as cn (cn.id)}<option value={cn.id}>{cn.name}</option>{/each}
                      </select>
                    {/if}
                    <span class="big-num">{npc.points} ОВ</span>
                    <button class="mini" onclick={() => void adjust({ targetId: npc.id, delta: -1, actorId: activeActorId || null })}>−1</button>
                    <button class="mini" onclick={() => void adjust({ targetId: npc.id, delta: 1, actorId: activeActorId || null })}>+1</button>
                    <button class="mini" onclick={() => void adjust({ targetId: npc.id, delta: 2, actorId: activeActorId || null })}>+2</button>
                    <label class="small" title="Показать собеседника игрокам"><input type="checkbox" checked={npc.revealed} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]) s.influence.npcs[nIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                    <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs.splice(nIdx, 1); })}>×</button>
                  </div>

                  <div class="row small">
                    <label>КС Восприятия <input class="tiny" type="number" value={npc.perceptionDc} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]) s.influence.npcs[nIdx]!.perceptionDc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                    <label>КС Воли <input class="tiny" type="number" value={npc.willDc} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]) s.influence.npcs[nIdx]!.willDc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                  </div>

                  <div class="sub-sec">
                    <div class="row small"><b>🔍 Разведка (Discovery, тайно)</b><button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.discoverySkills.push(makeCheck('Общество', 'society', true)))}>+ Навык</button></div>
                    {#each npc.discoverySkills as ds, dIdx (ds.id)}
                      <div class="check-row">
                        <input class="grow" type="text" value={ds.label} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.discoverySkills[dIdx]) s.influence.npcs[nIdx]!.discoverySkills[dIdx]!.label = e.currentTarget.value; })} />
                        <select value={ds.skillSlug} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.discoverySkills[dIdx]) s.influence.npcs[nIdx]!.discoverySkills[dIdx]!.skillSlug = e.currentTarget.value; })}>
                          {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                        </select>
                        <label class="small">КС <input class="tiny" type="number" value={ds.dc} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.discoverySkills[dIdx]) s.influence.npcs[nIdx]!.discoverySkills[dIdx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                        <button class="small" onclick={() => void roll({ ...ds, secret: true }, 'lodge', 'influence-discovery', npc.id, null, `Разведка (${npc.name}): ${ds.label}`)}>🔒 Ложа</button>
                        <button class="small" onclick={() => void roll({ ...ds, secret: true }, 'phone', 'influence-discovery', npc.id, null, `Разведка (${npc.name}): ${ds.label}`)}>📱 Телефон</button>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.discoverySkills.splice(dIdx, 1); })}>×</button>
                      </div>
                    {/each}
                  </div>

                  <div class="sub-sec">
                    <div class="row small"><b>💬 Навыки влияния</b><button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.influenceSkills.push(makeCheck('Дипломатия', 'diplomacy', false)))}>+ Навык</button></div>
                    {#each npc.influenceSkills as infSk, sIdx (infSk.id)}
                      <div class="check-row">
                        <input class="grow" type="text" value={infSk.label} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.influenceSkills[sIdx]) s.influence.npcs[nIdx]!.influenceSkills[sIdx]!.label = e.currentTarget.value; })} />
                        <select value={infSk.skillSlug} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.influenceSkills[sIdx]) s.influence.npcs[nIdx]!.influenceSkills[sIdx]!.skillSlug = e.currentTarget.value; })}>
                          {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                        </select>
                        <label class="small">КС <input class="tiny" type="number" value={infSk.dc} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.influenceSkills[sIdx]) s.influence.npcs[nIdx]!.influenceSkills[sIdx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                        <label class="small" title="Показать навык игрокам (без КС)"><input type="checkbox" checked={Boolean(infSk.revealed)} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.influenceSkills[sIdx]) s.influence.npcs[nIdx]!.influenceSkills[sIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                        <button class="small" onclick={() => void roll(infSk, 'lodge', 'influence-npc', npc.id, null, `Влияние (${npc.name}): ${infSk.label}`)}>🎲 Ложа</button>
                        <button class="small" onclick={() => void roll(infSk, 'phone', 'influence-npc', npc.id, null, `Влияние (${npc.name}): ${infSk.label}`)}>📱 Телефон</button>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.influenceSkills.splice(sIdx, 1); })}>×</button>
                      </div>
                    {/each}
                  </div>

                  <div class="sub-sec">
                    <div class="row small">
                      <b>Слабости (−КС) / Сопротивления (+КС) / Штрафы</b>
                      <button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.weaknesses.push({ id: uid(), text: 'Слабость', dcMod: -2, revealed: false, active: false }))}>+ Слабость</button>
                      <button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.resistances.push({ id: uid(), text: 'Сопротивление', dcMod: 2, revealed: false, active: false }))}>+ Сопротивление</button>
                      <button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.penalties.push({ id: uid(), text: 'Штраф / табу', revealed: false }))}>+ Штраф</button>
                    </div>
                    {#each npc.weaknesses as w, wIdx (w.id)}
                      <div class="row small">
                        <span class="tag good">Слаб.</span>
                        <input class="grow" type="text" value={w.text} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.weaknesses[wIdx]) s.influence.npcs[nIdx]!.weaknesses[wIdx]!.text = e.currentTarget.value; })} />
                        <input class="tiny" type="number" value={w.dcMod} title="Поправка КС (обычно −2)" onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.weaknesses[wIdx]) s.influence.npcs[nIdx]!.weaknesses[wIdx]!.dcMod = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                        <label title="Учитывать сейчас"><input type="checkbox" checked={Boolean(w.active)} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.weaknesses[wIdx]) s.influence.npcs[nIdx]!.weaknesses[wIdx]!.active = e.currentTarget.checked; })} /> акт.</label>
                        <label title="Раскрыть игрокам"><input type="checkbox" checked={w.revealed} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.weaknesses[wIdx]) s.influence.npcs[nIdx]!.weaknesses[wIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.weaknesses.splice(wIdx, 1); })}>×</button>
                      </div>
                    {/each}
                    {#each npc.resistances as r, rIdx (r.id)}
                      <div class="row small">
                        <span class="tag bad">Сопр.</span>
                        <input class="grow" type="text" value={r.text} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.resistances[rIdx]) s.influence.npcs[nIdx]!.resistances[rIdx]!.text = e.currentTarget.value; })} />
                        <input class="tiny" type="number" value={r.dcMod} title="Поправка КС (обычно +2)" onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.resistances[rIdx]) s.influence.npcs[nIdx]!.resistances[rIdx]!.dcMod = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                        <label title="Учитывать сейчас"><input type="checkbox" checked={Boolean(r.active)} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.resistances[rIdx]) s.influence.npcs[nIdx]!.resistances[rIdx]!.active = e.currentTarget.checked; })} /> акт.</label>
                        <label title="Раскрыть игрокам"><input type="checkbox" checked={r.revealed} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.resistances[rIdx]) s.influence.npcs[nIdx]!.resistances[rIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.resistances.splice(rIdx, 1); })}>×</button>
                      </div>
                    {/each}
                    {#each npc.penalties as p, pIdx (p.id)}
                      <div class="row small">
                        <span class="tag warn">Штраф</span>
                        <input class="grow" type="text" value={p.text} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.penalties[pIdx]) s.influence.npcs[nIdx]!.penalties[pIdx]!.text = e.currentTarget.value; })} />
                        <label title="Раскрыть игрокам"><input type="checkbox" checked={p.revealed} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.penalties[pIdx]) s.influence.npcs[nIdx]!.penalties[pIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.penalties.splice(pIdx, 1); })}>×</button>
                      </div>
                    {/each}
                  </div>

                  <div class="sub-sec">
                    <div class="row small"><b>Пороги влияния</b><button class="plain" onclick={() => void saveScene((s) => s.influence?.npcs[nIdx]?.thresholds.push({ id: uid(), points: 2, label: 'Порог', reward: '', revealed: false }))}>+ Порог</button></div>
                    {#each npc.thresholds as th, tIdx (th.id)}
                      <div class="row small" class:reached={npc.points >= th.points}>
                        <input class="tiny" type="number" value={th.points} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.thresholds[tIdx]) s.influence.npcs[nIdx]!.thresholds[tIdx]!.points = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                        <input type="text" value={th.label} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.thresholds[tIdx]) s.influence.npcs[nIdx]!.thresholds[tIdx]!.label = e.currentTarget.value; })} />
                        <input class="grow" type="text" placeholder="Что даёт собеседник…" value={th.reward} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.thresholds[tIdx]) s.influence.npcs[nIdx]!.thresholds[tIdx]!.reward = e.currentTarget.value; })} />
                        <label title="Показать игрокам"><input type="checkbox" checked={th.revealed} onchange={(e) => void saveScene((s) => { if (s.influence?.npcs[nIdx]?.thresholds[tIdx]) s.influence.npcs[nIdx]!.thresholds[tIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                        <button class="plain danger" onclick={() => void saveScene((s) => { s.influence?.npcs[nIdx]?.thresholds.splice(tIdx, 1); })}>×</button>
                      </div>
                    {/each}
                  </div>
                </div>
              {/each}
            </div>

          <!-- === 4. ИССЛЕДОВАНИЕ === -->
          {:else if selected.kind === 'research' && selected.research}
            {@const res = selected.research}
            <div class="card">
              <div class="row">
                <span class="big-num">Очки исследования: {res.points}</span>
                <span class="spacer"></span>
                <select value={res.timeUnit} onchange={(e) => void saveScene((s) => { if (s.research) s.research.timeUnit = e.currentTarget.value as 'hours' | 'days' | 'weeks'; })}>
                  <option value="hours">Часы</option>
                  <option value="days">Дни</option>
                  <option value="weeks">Недели</option>
                </select>
                <span class="small">Прошло: <b>{res.elapsed}</b>{#if res.limit} / {res.limit}{/if}</span>
                <input class="tiny" type="number" placeholder="лимит" value={res.limit ?? ''} onchange={(e) => void saveScene((s) => { if (s.research) s.research.limit = e.currentTarget.value ? Math.max(1, Math.trunc(Number(e.currentTarget.value))) : null; })} />
                <button class="small primary" onclick={() => void nextRound()}>+1 шаг времени</button>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <b>Источники информации ({res.sources.length})</b>
                <button class="plain" onclick={() => void saveScene((s) => s.research?.sources.push({ id: uid(), name: 'Новый источник', description: '', maxPoints: 4, earnedPoints: 0, revealed: true, checks: [makeCheck('Общество', 'society')] }))}>+ Источник</button>
              </div>
              {#each res.sources as src, sIdx (src.id)}
                {@const exhausted = src.earnedPoints >= src.maxPoints}
                {@const pct = Math.min(100, Math.round((src.earnedPoints / Math.max(1, src.maxPoints)) * 100))}
                <div class="sub-box" class:reached={exhausted}>
                  <div class="row">
                    <input class="grow" type="text" value={src.name} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]) s.research.sources[sIdx]!.name = e.currentTarget.value; })} />
                    <span class="big-num">{src.earnedPoints} / {src.maxPoints}</span>
                    {#if exhausted}<span class="tag warn">Исчерпан</span>{/if}
                    <label class="small">Макс <input class="tiny" type="number" min="1" value={src.maxPoints} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]) s.research.sources[sIdx]!.maxPoints = Math.max(1, Math.trunc(Number(e.currentTarget.value) || 1)); })} /></label>
                    <label class="small" title="Показать игрокам"><input type="checkbox" checked={src.revealed} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]) s.research.sources[sIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                    <button class="plain danger" onclick={() => void saveScene((s) => { s.research?.sources.splice(sIdx, 1); })}>×</button>
                  </div>
                  <div class="bar"><div class="bar-fill" style="width:{pct}%"></div></div>
                  <div class="row">
                    <input class="grow small" type="text" placeholder="Описание источника…" value={src.description} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]) s.research.sources[sIdx]!.description = e.currentTarget.value; })} />
                    {#each applyOutcomeButtons(src.id) as btn (btn.outcome)}
                      <button class="mini {btn.cls}" disabled={exhausted && btn.outcome !== 'criticalFailure'} onclick={() => void adjust({ targetId: src.id, outcome: btn.outcome, actorId: activeActorId || null })}>{btn.label}</button>
                    {/each}
                  </div>
                  {#each src.checks as ck, cIdx (ck.id)}
                    <div class="check-row">
                      <input class="grow" type="text" value={ck.label} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]?.checks[cIdx]) s.research.sources[sIdx]!.checks[cIdx]!.label = e.currentTarget.value; })} />
                      <select value={ck.skillSlug} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]?.checks[cIdx]) s.research.sources[sIdx]!.checks[cIdx]!.skillSlug = e.currentTarget.value; })}>
                        {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                      </select>
                      <label class="small">КС <input class="tiny" type="number" value={ck.dc} onchange={(e) => void saveScene((s) => { if (s.research?.sources[sIdx]?.checks[cIdx]) s.research.sources[sIdx]!.checks[cIdx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                      <button class="small" disabled={exhausted} onclick={() => void roll(ck, 'lodge', 'research-source', src.id, null, `${src.name}: ${ck.label}`)}>🎲 Ложа</button>
                      <button class="small" disabled={exhausted} onclick={() => void roll(ck, 'phone', 'research-source', src.id, null, `${src.name}: ${ck.label}`)}>📱 Телефон</button>
                      <button class="plain danger" onclick={() => void saveScene((s) => { s.research?.sources[sIdx]?.checks.splice(cIdx, 1); })}>×</button>
                    </div>
                  {/each}
                  <button class="plain small" onclick={() => void saveScene((s) => { s.research?.sources[sIdx]?.checks.push(makeCheck('Аркана', 'arcana')); })}>+ Навык исследования</button>
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Пороги открытий</b>
                <button class="plain" onclick={() => void saveScene((s) => s.research?.thresholds.push({ id: uid(), points: 3, label: 'Открытие', discovery: '', revealed: false }))}>+ Порог</button>
              </div>
              {#each res.thresholds as th, idx (th.id)}
                <div class="row" class:reached={res.points >= th.points}>
                  <input class="tiny" type="number" value={th.points} onchange={(e) => void saveScene((s) => { if (s.research?.thresholds[idx]) s.research.thresholds[idx]!.points = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                  <input type="text" value={th.label} onchange={(e) => void saveScene((s) => { if (s.research?.thresholds[idx]) s.research.thresholds[idx]!.label = e.currentTarget.value; })} />
                  <input class="grow" type="text" placeholder="Что узнали герои…" value={th.discovery} onchange={(e) => void saveScene((s) => { if (s.research?.thresholds[idx]) s.research.thresholds[idx]!.discovery = e.currentTarget.value; })} />
                  <label class="small"><input type="checkbox" checked={th.revealed} onchange={(e) => void saveScene((s) => { if (s.research?.thresholds[idx]) s.research.thresholds[idx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.research?.thresholds.splice(idx, 1); })}>×</button>
                </div>
              {/each}
            </div>

          <!-- === 5. ПРОНИКНОВЕНИЕ === -->
          {:else if selected.kind === 'infiltration' && selected.infiltration}
            {@const inf = selected.infiltration}
            {@const curAwMod = infiltrationCurrentDcMod(inf)}
            <div class="card">
              <div class="row">
                <span class="big-num">Проникновение: {inf.infiltrationPoints}</span>
                <span class="big-num warn">Насторожённость: {inf.awarenessPoints}{#if curAwMod > 0} (+{curAwMod} к КС){/if}</span>
                <button class="mini" onclick={() => void adjust({ targetKind: 'awareness', delta: -1 })}>−1</button>
                <button class="mini" onclick={() => void adjust({ targetKind: 'awareness', delta: 1 })}>+1</button>
                <button class="mini" onclick={() => void adjust({ targetKind: 'awareness', delta: 2 })}>+2</button>
                <span class="spacer"></span>
                <span class="big-num good">Преимущество: {inf.edgePoints}</span>
                <button class="mini" onclick={() => void adjust({ targetKind: 'edge', delta: 1 })}>+1</button>
                <button class="small primary" disabled={inf.edgePoints <= 0} onclick={() => void spendEdge()}>★ Потратить (+1 шаг)</button>
              </div>
              <div class="row small">
                <label><input type="checkbox" checked={inf.autoAwarenessDcMod} onchange={(e) => void saveScene((s) => { if (s.infiltration) s.infiltration.autoAwarenessDcMod = e.currentTarget.checked; })} /> Авто +КС от порогов Насторожённости</label>
                <label><input type="checkbox" checked={inf.hideAwarenessFromPlayers} onchange={(e) => void saveScene((s) => { if (s.infiltration) s.infiltration.hideAwarenessFromPlayers = e.currentTarget.checked; })} /> Скрыть Насторожённость от игроков</label>
              </div>
            </div>

            <div class="card">
              <div class="card-head">
                <b>Цели проникновения ({inf.objectives.length})</b>
                <button class="plain" onclick={() => void saveScene((s) => s.infiltration?.objectives.push({ id: uid(), name: 'Новая цель', description: '', requiredPoints: 4, currentPoints: 0, completed: false, revealed: true, checks: [makeCheck('Скрытность', 'stealth')] }))}>+ Цель</button>
              </div>
              {#each inf.objectives as obj, oIdx (obj.id)}
                {@const pct = Math.min(100, Math.round((obj.currentPoints / Math.max(1, obj.requiredPoints)) * 100))}
                <div class="sub-box" class:reached={obj.completed}>
                  <div class="row">
                    <input class="grow" type="text" value={obj.name} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]) s.infiltration.objectives[oIdx]!.name = e.currentTarget.value; })} />
                    <span class="big-num">{obj.currentPoints} / {obj.requiredPoints}</span>
                    <label class="small">Нужно <input class="tiny" type="number" min="1" value={obj.requiredPoints} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]) s.infiltration.objectives[oIdx]!.requiredPoints = Math.max(1, Math.trunc(Number(e.currentTarget.value) || 1)); })} /></label>
                    <label class="small"><input type="checkbox" checked={obj.revealed} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]) s.infiltration.objectives[oIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                    <button class="plain danger" onclick={() => void saveScene((s) => { s.infiltration?.objectives.splice(oIdx, 1); })}>×</button>
                  </div>
                  <div class="bar"><div class="bar-fill" style="width:{pct}%"></div></div>
                  <div class="row">
                    <input class="grow small" type="text" placeholder="Описание цели…" value={obj.description} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]) s.infiltration.objectives[oIdx]!.description = e.currentTarget.value; })} />
                    {#each applyOutcomeButtons(obj.id) as btn (btn.outcome)}
                      <button class="mini {btn.cls}" onclick={() => void adjust({ targetId: obj.id, outcome: btn.outcome, actorId: activeActorId || null })}>{btn.label}</button>
                    {/each}
                  </div>
                  {#each obj.checks as ck, cIdx (ck.id)}
                    <div class="check-row">
                      <input class="grow" type="text" value={ck.label} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]?.checks[cIdx]) s.infiltration.objectives[oIdx]!.checks[cIdx]!.label = e.currentTarget.value; })} />
                      <select value={ck.skillSlug} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]?.checks[cIdx]) s.infiltration.objectives[oIdx]!.checks[cIdx]!.skillSlug = e.currentTarget.value; })}>
                        {#each SKILLS as sk (sk.slug)}<option value={sk.slug}>{sk.label}</option>{/each}
                      </select>
                      <label class="small">КС <input class="tiny" type="number" value={ck.dc} onchange={(e) => void saveScene((s) => { if (s.infiltration?.objectives[oIdx]?.checks[cIdx]) s.infiltration.objectives[oIdx]!.checks[cIdx]!.dc = Math.trunc(Number(e.currentTarget.value) || dcStd); })} /></label>
                      <button class="small" onclick={() => void roll(ck, 'lodge', 'infiltration-objective', obj.id, null, `${obj.name}: ${ck.label}`)}>🎲 Ложа</button>
                      <button class="small" onclick={() => void roll(ck, 'phone', 'infiltration-objective', obj.id, null, `${obj.name}: ${ck.label}`)}>📱 Телефон</button>
                      <button class="plain danger" onclick={() => void saveScene((s) => { s.infiltration?.objectives[oIdx]?.checks.splice(cIdx, 1); })}>×</button>
                    </div>
                  {/each}
                  <button class="plain small" onclick={() => void saveScene((s) => { s.infiltration?.objectives[oIdx]?.checks.push(makeCheck('Воровство', 'thievery')); })}>+ Подход</button>
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Пороги Насторожённости</b>
                <button class="plain" onclick={() => void saveScene((s) => s.infiltration?.awarenessThresholds.push({ id: uid(), points: 5, label: 'Новый порог', effect: '', dcMod: 1, revealed: false }))}>+ Порог</button>
              </div>
              {#each inf.awarenessThresholds as th, idx (th.id)}
                <div class="row small" class:alert-hit={inf.awarenessPoints >= th.points}>
                  <input class="tiny" type="number" value={th.points} onchange={(e) => void saveScene((s) => { if (s.infiltration?.awarenessThresholds[idx]) s.infiltration.awarenessThresholds[idx]!.points = Math.trunc(Number(e.currentTarget.value) || 0); })} />
                  <input type="text" value={th.label} onchange={(e) => void saveScene((s) => { if (s.infiltration?.awarenessThresholds[idx]) s.infiltration.awarenessThresholds[idx]!.label = e.currentTarget.value; })} />
                  <input class="grow" type="text" value={th.effect} onchange={(e) => void saveScene((s) => { if (s.infiltration?.awarenessThresholds[idx]) s.infiltration.awarenessThresholds[idx]!.effect = e.currentTarget.value; })} />
                  <label>+КС <input class="tiny" type="number" value={th.dcMod} onchange={(e) => void saveScene((s) => { if (s.infiltration?.awarenessThresholds[idx]) s.infiltration.awarenessThresholds[idx]!.dcMod = Math.trunc(Number(e.currentTarget.value) || 0); })} /></label>
                  <label title="Показать игрокам"><input type="checkbox" checked={th.revealed} onchange={(e) => void saveScene((s) => { if (s.infiltration?.awarenessThresholds[idx]) s.infiltration.awarenessThresholds[idx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.infiltration?.awarenessThresholds.splice(idx, 1); })}>×</button>
                </div>
              {/each}
            </div>

            <div class="card">
              <div class="card-head">
                <b>Осложнения и Возможности (только Ведущему)</b>
                <div class="row">
                  <button class="plain" onclick={() => void saveScene((s) => s.infiltration?.complications.push({ id: uid(), name: 'Осложнение', trigger: '', note: '', resolved: false }))}>+ Осложнение</button>
                  <button class="plain" onclick={() => void saveScene((s) => s.infiltration?.opportunities.push({ id: uid(), name: 'Возможность', note: '', used: false }))}>+ Возможность</button>
                </div>
              </div>
              {#each inf.complications as comp, idx (comp.id)}
                <div class="row small">
                  <input type="checkbox" checked={comp.resolved} title="Отработано" onchange={(e) => void saveScene((s) => { if (s.infiltration?.complications[idx]) s.infiltration.complications[idx]!.resolved = e.currentTarget.checked; })} />
                  <span class="tag warn">Осложн.</span>
                  <input type="text" value={comp.name} onchange={(e) => void saveScene((s) => { if (s.infiltration?.complications[idx]) s.infiltration.complications[idx]!.name = e.currentTarget.value; })} />
                  <input class="grow" type="text" placeholder="Триггер / описание…" value={comp.note} onchange={(e) => void saveScene((s) => { if (s.infiltration?.complications[idx]) s.infiltration.complications[idx]!.note = e.currentTarget.value; })} />
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.infiltration?.complications.splice(idx, 1); })}>×</button>
                </div>
              {/each}
              {#each inf.opportunities as opp, idx (opp.id)}
                <div class="row small">
                  <input type="checkbox" checked={opp.used} title="Использовано" onchange={(e) => void saveScene((s) => { if (s.infiltration?.opportunities[idx]) s.infiltration.opportunities[idx]!.used = e.currentTarget.checked; })} />
                  <span class="tag good">Возм.</span>
                  <input type="text" value={opp.name} onchange={(e) => void saveScene((s) => { if (s.infiltration?.opportunities[idx]) s.infiltration.opportunities[idx]!.name = e.currentTarget.value; })} />
                  <input class="grow" type="text" placeholder="Бонус / очко преимущества…" value={opp.note} onchange={(e) => void saveScene((s) => { if (s.infiltration?.opportunities[idx]) s.infiltration.opportunities[idx]!.note = e.currentTarget.value; })} />
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.infiltration?.opportunities.splice(idx, 1); })}>×</button>
                </div>
              {/each}
            </div>

          <!-- === 6. РЕПУТАЦИЯ === -->
          {:else if selected.kind === 'reputation' && selected.reputation}
            {@const rep = selected.reputation}
            <div class="card">
              <div class="row">
                <label class="small">
                  <input type="checkbox" checked={rep.showNumbersToPlayers} onchange={(e) => void saveScene((s) => { if (s.reputation) s.reputation.showNumbersToPlayers = e.currentTarget.checked; })} />
                  Показывать игрокам числа репутации (иначе — только ступень отношения)
                </label>
                <span class="spacer"></span>
                <button class="primary small" onclick={() => void saveScene((s) => s.reputation?.factions.push({ id: uid(), name: 'Новая фракция', description: '', points: 0, revealed: true, perks: '', notes: '', log: [] }))}>+ Фракция</button>
              </div>
            </div>

            {#each rep.factions as fac, fIdx (fac.id)}
              {@const tier = reputationTierOf(fac.points)}
              {@const pct = Math.round(((fac.points + 50) / 100) * 100)}
              <div class="card">
                <div class="row">
                  <input class="grow" type="text" value={fac.name} onchange={(e) => void saveScene((s) => { if (s.reputation?.factions[fIdx]) s.reputation.factions[fIdx]!.name = e.currentTarget.value; })} />
                  <span class="tier-badge tier-{tier.id}">{tier.label}</span>
                  <span class="big-num">{fac.points > 0 ? `+${fac.points}` : fac.points}</span>
                  <label class="small"><input type="checkbox" checked={fac.revealed} onchange={(e) => void saveScene((s) => { if (s.reputation?.factions[fIdx]) s.reputation.factions[fIdx]!.revealed = e.currentTarget.checked; })} /> 👁</label>
                  <button class="plain danger" onclick={() => void saveScene((s) => { s.reputation?.factions.splice(fIdx, 1); })}>×</button>
                </div>
                <div class="bar rep-bar"><div class="bar-fill" style="width:{pct}%"></div></div>
                <div class="row">
                  <input class="grow small" type="text" placeholder="Причина изменения репутации…" value={repReason[fac.id] ?? ''} oninput={(e) => (repReason = { ...repReason, [fac.id]: e.currentTarget.value })} />
                  {#each [-5, -2, -1, 1, 2, 5] as d (d)}
                    <button
                      class="mini"
                      class:good={d > 0}
                      class:bad={d < 0}
                      onclick={() => {
                        const reason = repReason[fac.id] ?? '';
                        repReason = { ...repReason, [fac.id]: '' };
                        void adjust({ targetId: fac.id, delta: d, reason });
                      }}
                    >{d > 0 ? `+${d}` : d}</button>
                  {/each}
                  <input class="tiny" type="number" placeholder="±N" value={repCustom[fac.id] ?? ''} oninput={(e) => (repCustom = { ...repCustom, [fac.id]: e.currentTarget.value })} />
                  <button
                    class="mini"
                    onclick={() => {
                      const v = Math.trunc(Number(repCustom[fac.id] ?? 0));
                      if (!v) return;
                      const reason = repReason[fac.id] ?? '';
                      repReason = { ...repReason, [fac.id]: '' };
                      repCustom = { ...repCustom, [fac.id]: '' };
                      void adjust({ targetId: fac.id, delta: v, reason });
                    }}
                  >Ок</button>
                </div>
                <input class="small" type="text" placeholder="Привилегии / бонусы фракции (видят игроки)…" value={fac.perks} onchange={(e) => void saveScene((s) => { if (s.reputation?.factions[fIdx]) s.reputation.factions[fIdx]!.perks = e.currentTarget.value; })} />
                <input class="small" type="text" placeholder="Заметки Ведущего (скрыты от игроков)…" value={fac.notes} onchange={(e) => void saveScene((s) => { if (s.reputation?.factions[fIdx]) s.reputation.factions[fIdx]!.notes = e.currentTarget.value; })} />
                {#if fac.log.length}
                  <div class="rep-log">
                    {#each [...fac.log].reverse().slice(0, 6) as entry (entry.id)}
                      <div class="small dim">
                        <b class:good={entry.delta > 0} class:bad={entry.delta < 0}>{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</b> · {entry.reason}
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          {/if}

          <div class="card">
            <span class="dim small">Заметки Ведущего (никогда не уходят на телефоны):</span>
            <textarea
              rows="2"
              placeholder="Секреты сцены, триггеры, заметки…"
              value={selected.notes}
              onchange={(e) => void saveScene((s) => (s.notes = e.currentTarget.value))}
            ></textarea>
          </div>
        {/if}
      </section>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 65;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .panel {
    width: min(1160px, 96vw);
    height: min(820px, 92vh);
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.75);
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .top-left,
  .top-right {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  h2 {
    margin: 0;
    font-size: 16px;
    color: var(--gold-bright);
  }

  .hero-pick {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .status-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 14px;
    font-size: 12.5px;
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-raised));
    border-bottom: 1px solid var(--gold-dim);
    color: var(--gold-bright);
  }

  .body {
    flex: 1;
    min-height: 0;
    display: flex;
  }

  .sidebar {
    width: 240px;
    flex: 0 0 240px;
    display: flex;
    flex-direction: column;
    border-right: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .create-wrap {
    position: relative;
    padding: 8px;
    border-bottom: 1px solid var(--line);
  }

  .wide {
    width: 100%;
  }

  .create-menu {
    position: absolute;
    left: 8px;
    right: 8px;
    top: calc(100% - 2px);
    z-index: 20;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px;
    background: var(--bg-panel);
    border: 1px solid var(--gold-dim);
    border-radius: 8px;
    box-shadow: 0 12px 28px rgba(0, 0, 0, 0.6);
  }

  .create-menu button {
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    border: none;
    background: transparent;
    padding: 6px 8px;
    border-radius: 6px;
    font-size: 13px;
  }

  .create-menu button:hover {
    background: var(--chip);
  }

  .scene-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .sec-title {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-dim);
    padding: 4px 6px 2px;
  }

  .scene-item {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 8px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: transparent;
    text-align: left;
    color: var(--text);
  }

  .scene-item:hover {
    background: var(--chip);
  }

  .scene-item.selected {
    background: var(--bg-panel);
    border-color: var(--gold-dim);
  }

  .scene-item.done {
    opacity: 0.65;
  }

  .sinfo {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
  }

  .sname {
    font-size: 13px;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .workspace {
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .empty {
    margin: auto;
    max-width: 480px;
    text-align: center;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .scene-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--line);
  }

  .name-input {
    flex: 1;
    min-width: 180px;
    font-size: 15px;
    font-weight: 600;
    padding: 4px 8px;
  }

  .show-toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    padding: 4px 8px;
    border-radius: 6px;
    border: 1px solid var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-raised));
    cursor: pointer;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 7px;
    padding: 10px 12px;
    border-radius: 8px;
    border: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .sub-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 7px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .sub-box.reached,
  .row.reached {
    border-color: var(--good);
    background: color-mix(in srgb, var(--good) 8%, var(--bg));
  }

  .row.alert-hit {
    padding: 3px 6px;
    border-radius: 6px;
    background: color-mix(in srgb, var(--bad) 14%, var(--bg));
    border: 1px solid var(--bad);
  }

  .sub-sec {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 4px;
    border-top: 1px dashed var(--line);
  }

  .row,
  .check-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }

  .grow {
    flex: 1;
    min-width: 120px;
  }

  .tiny {
    width: 56px;
    text-align: center;
    padding: 2px 5px;
    font-size: 12.5px;
  }

  .big-num {
    font-family: var(--font-head);
    font-size: 15px;
    font-weight: 700;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .bar {
    height: 7px;
    border-radius: 99px;
    background: var(--bg-inset);
    overflow: hidden;
    border: 1px solid var(--line);
  }

  .bar-fill {
    height: 100%;
    background: var(--gold);
    transition: width 150ms ease;
  }

  .badge {
    padding: 2px 7px;
    border-radius: 6px;
    font-size: 11.5px;
    font-weight: 600;
    background: var(--chip);
    border: 1px solid var(--line-strong);
  }

  .badge.enemy {
    color: var(--bad);
    border-color: var(--bad);
  }

  .pill {
    padding: 3px 9px;
    font-size: 12px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text-dim);
  }

  .pill.on {
    border-color: var(--gold);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .tag {
    padding: 1px 6px;
    border-radius: 5px;
    font-size: 11px;
    border: 1px solid var(--line-strong);
  }

  .tier-badge {
    padding: 2px 8px;
    border-radius: 99px;
    font-size: 12px;
    font-weight: 700;
    border: 1px solid var(--line-strong);
  }

  .tier-hated,
  .tier-hostile {
    color: var(--bad);
    border-color: var(--bad);
  }
  .tier-unfriendly {
    color: var(--warn);
    border-color: var(--warn);
  }
  .tier-liked,
  .tier-admired,
  .tier-revered {
    color: var(--good);
    border-color: var(--good);
  }

  .rep-log {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-top: 4px;
    border-top: 1px solid var(--line);
  }

  .good { color: var(--good); }
  .warn { color: var(--warn); }
  .bad { color: var(--bad); }
  .dim { color: var(--text-dim); }
  .small { font-size: 12px; }
  .pad { padding: 8px; }
  .spacer { flex: 1; }

  textarea {
    width: 100%;
    resize: vertical;
    padding: 6px 8px;
    font: inherit;
    font-size: 13px;
    color: var(--text);
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
  }

  .mini {
    padding: 2px 7px;
    font-size: 12px;
  }

  .plain {
    background: transparent;
    border-color: var(--line-strong);
    padding: 3px 8px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .danger {
    color: var(--bad);
    border-color: var(--bad);
  }
</style>
