<script lang="ts">
  import { iconUrl } from '@lodge/ui';
  import type { ActorSummary, SheetView } from '@lodge/core';
  import type { CampaignState } from '../../shared/types';

  /**
   * Отдельное окно краткого статблока группы (только просмотр, живое обновление):
   * имя, родословная/класс, ОЗ, КБ, Восприятие, спасброски, характеристики, состояния и навыки.
   * Без инвентаря, ударов, заклинаний и черт.
   */

  let campaignName = $state<string | null>(null);
  let actors = $state<ActorSummary[]>([]);
  let sheets = $state<Record<string, SheetView>>({});
  let showCompanions = $state(false);
  let trainedOnly = $state(false);
  let loading = $state(true);
  let brokenAvatars = $state<Record<string, boolean>>({});
  let percStatus = $state('');
  let percTimer: ReturnType<typeof setTimeout> | null = null;

  async function rollPartyPerception(): Promise<void> {
    const res = await window.lodge.rollPartyPerception();
    percStatus = res.ok ? 'Восприятие брошено в журнал Ложи' : (res.error ?? 'Не удалось бросить');
    if (percTimer) clearTimeout(percTimer);
    percTimer = setTimeout(() => (percStatus = ''), 3000);
  }

  const pendingReloads = new Map<string, ReturnType<typeof setTimeout>>();

  const signed = (v: number): string => (v < 0 ? `−${Math.abs(v)}` : `+${v}`);
  const RANK_LETTER = ['', 'О', 'Э', 'М', 'Л'];
  const RANK_TITLE = ['Необучен', 'Обучен', 'Эксперт', 'Мастер', 'Легенда'];

  const heroActors = $derived(
    actors
      .filter((a) => a.type === 'character' && a.alliance !== 'opposition' && !a.masterId)
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  );

  const heroIdSet = $derived(new Set(heroActors.map((a) => a.id)));

  const companionActors = $derived(
    actors
      .filter((a) => Boolean(a.masterId && heroIdSet.has(a.masterId)))
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  );

  const visibleActors = $derived(showCompanions ? [...heroActors, ...companionActors] : heroActors);
  const visibleIds = $derived(new Set(visibleActors.map((a) => a.id)));

  async function loadSheet(actorId: string): Promise<void> {
    const res = await window.lodge.actorSheet(actorId);
    if (!res) {
      const next = { ...sheets };
      delete next[actorId];
      sheets = next;
      return;
    }
    sheets = { ...sheets, [actorId]: res.view };
  }

  async function syncAll(state: CampaignState): Promise<void> {
    campaignName = state.campaign?.name ?? null;
    actors = state.actors ?? [];
    document.title = campaignName ? `Статблок группы — ${campaignName}` : 'Статблок группы — Ложа Путеводителя';

    const idsToLoad = actors
      .filter((a) => (a.type === 'character' && a.alliance !== 'opposition') || Boolean(a.masterId))
      .map((a) => a.id);
    const keep = new Set(idsToLoad);

    const pruned: Record<string, SheetView> = {};
    for (const [id, view] of Object.entries(sheets)) {
      if (keep.has(id)) pruned[id] = view;
    }
    sheets = pruned;

    await Promise.all(idsToLoad.map((id) => loadSheet(id)));
    loading = false;
  }

  function scheduleReload(actorId: string): void {
    if (!actors.some((a) => a.id === actorId)) return;
    const prev = pendingReloads.get(actorId);
    if (prev) clearTimeout(prev);
    pendingReloads.set(
      actorId,
      setTimeout(() => {
        pendingReloads.delete(actorId);
        void loadSheet(actorId);
      }, 90),
    );
  }

  $effect(() => {
    void window.lodge.campaignState().then((state) => void syncAll(state));
    const offCampaign = window.lodge.onCampaign((state) => {
      void syncAll(state);
    });
    const offActor = window.lodge.onActorChanged((id) => {
      if (visibleIds.has(id) || actors.some((a) => a.id === id && (a.type === 'character' || a.masterId))) {
        scheduleReload(id);
      }
    });
    return () => {
      offCampaign();
      offActor();
      for (const timer of pendingReloads.values()) clearTimeout(timer);
      pendingReloads.clear();
    };
  });

  function hpPercent(hp: NonNullable<SheetView['hp']>): number {
    if (hp.max <= 0) return 0;
    return Math.max(0, Math.min(100, Math.round((hp.value / hp.max) * 100)));
  }

  function hpClass(hp: NonNullable<SheetView['hp']>): string {
    const pct = hpPercent(hp);
    if (hp.value <= 0) return 'dead';
    if (pct <= 25) return 'low';
    if (pct <= 55) return 'mid';
    return 'good';
  }

  function initials(name: string): string {
    return name
      .split(/\s+/)
      .filter((p) => /\p{L}/u.test(p[0] ?? ''))
      .slice(0, 2)
      .map((p) => p[0]!.toUpperCase())
      .join('');
  }

  function subtitleOf(view: SheetView): string {
    const parts = view.lines
      .filter((line) => !/божеств/i.test(line.label))
      .map((line) => line.value)
      .filter(Boolean);
    return parts.join(' · ');
  }

  function formatCondition(name: string, value: number | null): string {
    if (value === null) return name;
    return name.trim().endsWith(String(value)) ? name : `${name} ${value}`;
  }
</script>

<div class="party-page">
  <header class="top">
    <div class="top-title">
      <span class="dot"></span>
      <h1>Статблок группы</h1>
      {#if campaignName}
        <span class="camp">{campaignName}</span>
      {/if}
      {#if heroActors.length}
        <span class="count">{heroActors.length}</span>
      {/if}
    </div>
    <div class="top-controls">
      <button
        type="button"
        class="perc-btn"
        title="Тайно бросить Восприятие за всех живых героев группы (результат появится в журнале Ложи)"
        onclick={() => void rollPartyPerception()}
      >👁 Восприятие группы</button>
      {#if percStatus}<span class="perc-msg">{percStatus}</span>{/if}
      <label class="toggle">
        <input type="checkbox" bind:checked={trainedOnly} />
        <span>Только обученные навыки</span>
      </label>
      {#if companionActors.length}
        <label class="toggle">
          <input type="checkbox" bind:checked={showCompanions} />
          <span>Спутники ({companionActors.length})</span>
        </label>
      {/if}
    </div>
  </header>

  <main class="content">
    {#if !campaignName && !loading}
      <div class="empty">Открой кампанию в главном окне Ложи, чтобы увидеть статблок группы.</div>
    {:else if loading && visibleActors.length === 0}
      <div class="empty">Загрузка группы…</div>
    {:else if visibleActors.length === 0}
      <div class="empty">В кампании пока нет персонажей группы.</div>
    {:else}
      <div class="grid">
        {#each visibleActors as actor (actor.id)}
          {@const view = sheets[actor.id]}
          {@const avatarSrc = iconUrl(view?.img ?? actor.img)}
          <article class="card" class:companion={Boolean(actor.masterId)}>
            <div class="card-head">
              <div class="avatar">
                {#if avatarSrc && !brokenAvatars[avatarSrc]}
                  <img src={avatarSrc} alt="" onerror={() => (brokenAvatars = { ...brokenAvatars, [avatarSrc]: true })} />
                {:else}
                  <span>{initials(actor.name)}</span>
                {/if}
              </div>
              <div class="identity">
                <div class="name-row">
                  <h2 title={actor.name}>{view?.name ?? actor.name}</h2>
                  <span class="lvl">Ур. {view?.level ?? actor.level}</span>
                </div>
                {#if view}
                  <div class="sub">{subtitleOf(view) || actor.line}</div>
                {:else}
                  <div class="sub">{actor.line}</div>
                {/if}
              </div>
            </div>

            {#if !view}
              <div class="card-loading">Загрузка…</div>
            {:else}
              <!-- ОЗ, КБ, Скорость, Восприятие -->
              <section class="vitals">
                {#if view.hp}
                  {@const hp = view.hp}
                  <div class="hp-box">
                    <div class="hp-row">
                      <span class="k">ОЗ</span>
                      <span class="hp-nums tabular">
                        <b>{hp.value}</b><span class="dim">/{hp.max}</span>
                        {#if hp.temp > 0}<span class="temp">+{hp.temp}</span>{/if}
                      </span>
                    </div>
                    <div class="hp-bar">
                      <div class="hp-fill {hpClass(hp)}" style:width="{hpPercent(hp)}%"></div>
                    </div>
                    {#if (view.dying?.value ?? 0) > 0 || (view.wounded?.value ?? 0) > 0 || (view.doomed?.value ?? 0) > 0}
                      <div class="danger-row">
                        {#if (view.dying?.value ?? 0) > 0}<span class="pill-bad">При смерти {view.dying!.value}/{view.dying!.max}</span>{/if}
                        {#if (view.wounded?.value ?? 0) > 0}<span class="pill-warn">Ранен {view.wounded!.value}</span>{/if}
                        {#if (view.doomed?.value ?? 0) > 0}<span class="pill-bad">Обречён {view.doomed!.value}</span>{/if}
                      </div>
                    {/if}
                  </div>
                {/if}

                <div class="core-row">
                  {#if view.ac}
                    <div class="stat-tile ac" title={view.ac.breakdown}>
                      <span class="k">КБ</span>
                      <span class="v tabular">{view.ac.value}</span>
                      {#if view.shield?.raised}
                        <span class="shield-on" title="Щит поднят (+{view.shield.ac} КБ)">🛡</span>
                      {/if}
                    </div>
                  {/if}
                  {#if view.perception}
                    <div class="stat-tile perc" title={view.perception.breakdown}>
                      <span class="k">Восприятие</span>
                      <span class="v tabular">
                        {signed(view.perception.value)}
                        {#if (view.perception.rank ?? 0) > 0}
                          <span class="rank r{view.perception.rank}" title={RANK_TITLE[view.perception.rank ?? 0]}>{RANK_LETTER[view.perception.rank ?? 0]}</span>
                        {/if}
                      </span>
                    </div>
                  {/if}
                  {#if view.speeds.length}
                    <div class="stat-tile speed" title={view.speeds.map((s) => `${s.label}: ${s.value} фт`).join(', ')}>
                      <span class="k">Скорость</span>
                      <span class="v tabular">{view.speeds[0]!.value} фт</span>
                    </div>
                  {/if}
                </div>

                {#if view.perception?.senses?.length}
                  <div class="senses">
                    {#each view.perception.senses as sense, idx (idx)}
                      <span class="sense-chip">{sense}</span>
                    {/each}
                  </div>
                {/if}
              </section>

              <!-- Спасброски -->
              {#if view.saves.length}
                <section class="sec">
                  <div class="sec-title">Спасброски</div>
                  <div class="saves">
                    {#each view.saves as save (save.slug)}
                      <div class="save-tile" title={save.breakdown}>
                        <span class="save-lbl">{save.label}</span>
                        <span class="save-val tabular">
                          {signed(save.value)}
                          {#if (save.rank ?? 0) > 0}
                            <span class="rank r{save.rank}" title={RANK_TITLE[save.rank ?? 0]}>{RANK_LETTER[save.rank ?? 0]}</span>
                          {/if}
                        </span>
                      </div>
                    {/each}
                  </div>
                </section>
              {/if}

              <!-- Характеристики -->
              {#if view.abilities.length}
                <section class="sec">
                  <div class="sec-title">Характеристики</div>
                  <div class="abilities">
                    {#each view.abilities as ab (ab.slug)}
                      <div class="ab" class:key={ab.key} title="{ab.label}: {signed(ab.mod)}">
                        <span class="ab-short">{ab.short}</span>
                        <span class="ab-mod tabular">{signed(ab.mod)}</span>
                      </div>
                    {/each}
                  </div>
                </section>
              {/if}

              <!-- Состояния, эффекты и недуги -->
              {@const conds = view.effects.filter((e) => e.kind === 'condition')}
              {@const activeEffects = view.effects.filter((e) => e.kind === 'effect' && !e.expired)}
              {@const afflictions = view.afflictions ?? []}
              <section class="sec">
                <div class="sec-title">Состояния</div>
                {#if conds.length === 0 && activeEffects.length === 0 && afflictions.length === 0}
                  <div class="none">Нет активных состояний</div>
                {:else}
                  <div class="chips">
                    {#each conds as c (c.id)}
                      <span class="chip cond" title={c.remaining ?? undefined}>
                        {formatCondition(c.name, c.value)}{#if c.remaining} <small>· {c.remaining}</small>{/if}
                      </span>
                    {/each}
                    {#each afflictions as af (af.id)}
                      <span class="chip aff">
                        {af.name} (ст. {af.stage})
                      </span>
                    {/each}
                    {#each activeEffects as ef (ef.id)}
                      <span class="chip eff" title={ef.remaining ?? undefined}>
                        {ef.name}{#if ef.remaining} <small>· {ef.remaining}</small>{/if}
                      </span>
                    {/each}
                  </div>
                {/if}
              </section>

              <!-- Иммунитеты / сопротивления / слабости (если есть) -->
              {#if view.immunities.length || view.resistances.length || view.weaknesses.length}
                <section class="sec iwr">
                  {#if view.immunities.length}
                    <div class="iwr-line"><b>Иммунитет:</b> {view.immunities.join(', ')}</div>
                  {/if}
                  {#if view.resistances.length}
                    <div class="iwr-line"><b>Сопротивление:</b> {view.resistances.join(', ')}</div>
                  {/if}
                  {#if view.weaknesses.length}
                    <div class="iwr-line"><b>Слабость:</b> {view.weaknesses.join(', ')}</div>
                  {/if}
                </section>
              {/if}

              <!-- Навыки -->
              {@const shownSkills = trainedOnly ? view.skills.filter((s) => (s.rank ?? 0) > 0) : view.skills}
              <section class="sec skills-sec">
                <div class="sec-title">Навыки</div>
                {#if shownSkills.length === 0}
                  <div class="none">Нет обученных навыков</div>
                {:else}
                  <div class="skills">
                    {#each shownSkills as skill (skill.slug)}
                      <div class="skill" class:untrained={(skill.rank ?? 0) === 0} title={skill.breakdown}>
                        <span class="rank r{skill.rank ?? 0}" title={RANK_TITLE[skill.rank ?? 0]}>{RANK_LETTER[skill.rank ?? 0] || '·'}</span>
                        <span class="skill-name">{skill.label}</span>
                        <span class="skill-val tabular">{signed(skill.value)}</span>
                      </div>
                    {/each}
                  </div>
                {/if}
              </section>
            {/if}
          </article>
        {/each}
      </div>
    {/if}
  </main>
</div>

<style>
  .party-page {
    height: 100vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--text);
    overflow: hidden;
  }

  .top {
    flex: 0 0 auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 8px 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line-strong);
  }

  .top-title {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--gold);
  }

  h1 {
    margin: 0;
    font-family: var(--font-head);
    font-size: 16px;
    color: var(--gold-bright);
    letter-spacing: 0.02em;
  }

  .camp {
    font-size: 13px;
    color: var(--text-dim);
  }

  .count {
    padding: 1px 7px;
    border-radius: 99px;
    font-size: 12px;
    background: var(--chip);
    border: 1px solid var(--line-strong);
    color: var(--text-soft);
  }

  .top-controls {
    display: flex;
    align-items: center;
    gap: 14px;
  }

  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12.5px;
    color: var(--text-soft);
    cursor: pointer;
    user-select: none;
  }

  .content {
    flex: 1 1 auto;
    overflow: auto;
    padding: 12px;
  }

  .empty {
    padding: 40px 16px;
    text-align: center;
    color: var(--text-dim);
    font-size: 14px;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(285px, 1fr));
    gap: 12px;
    align-items: start;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px;
    border-radius: 10px;
    background: var(--bg-panel);
    border: 1px solid var(--line-strong);
  }

  .card.companion {
    border-style: dashed;
    border-color: var(--gold-dim);
  }

  .card-head {
    display: flex;
    align-items: center;
    gap: 10px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--line);
  }

  .avatar {
    width: 42px;
    height: 42px;
    border-radius: 50%;
    overflow: hidden;
    flex: 0 0 42px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg-inset);
    border: 1.5px solid var(--gold-dim);
    color: var(--gold-bright);
    font-family: var(--font-head);
    font-weight: 700;
    font-size: 15px;
  }

  .avatar img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .identity {
    min-width: 0;
    flex: 1 1 auto;
  }

  .name-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 6px;
  }

  h2 {
    margin: 0;
    font-family: var(--font-head);
    font-size: 16px;
    color: var(--gold-bright);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lvl {
    flex: 0 0 auto;
    font-size: 11.5px;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    color: var(--text-soft);
  }

  .sub {
    margin-top: 2px;
    font-size: 12px;
    color: var(--text-dim);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .card-loading {
    padding: 20px 0;
    text-align: center;
    color: var(--text-dim);
    font-size: 13px;
  }

  .vitals {
    display: flex;
    flex-direction: column;
    gap: 7px;
  }

  .hp-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 7px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
  }

  .hp-row {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .hp-nums {
    font-size: 15px;
  }

  .hp-nums b {
    color: var(--text);
  }

  .hp-nums .temp {
    margin-left: 5px;
    color: #7cc4ff;
    font-size: 12.5px;
    font-weight: 600;
  }

  .hp-bar {
    height: 6px;
    border-radius: 99px;
    background: rgba(255, 255, 255, 0.08);
    overflow: hidden;
  }

  .hp-fill {
    height: 100%;
    border-radius: 99px;
    transition: width 0.2s ease;
  }

  .hp-fill.good {
    background: var(--hp-good);
  }

  .hp-fill.mid {
    background: #d9a441;
  }

  .hp-fill.low,
  .hp-fill.dead {
    background: var(--bad);
  }

  .danger-row {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 2px;
  }

  .pill-bad,
  .pill-warn {
    font-size: 11px;
    font-weight: 600;
    padding: 1px 6px;
    border-radius: 6px;
  }

  .pill-bad {
    background: color-mix(in srgb, var(--bad) 22%, var(--bg));
    border: 1px solid var(--bad);
    color: #ff9c92;
  }

  .pill-warn {
    background: color-mix(in srgb, var(--gold) 20%, var(--bg));
    border: 1px solid var(--gold);
    color: var(--gold-bright);
  }

  .core-row {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .stat-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1px;
    padding: 5px 6px;
    border-radius: 7px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    position: relative;
  }

  .stat-tile.ac {
    border-color: var(--gold-dim);
  }

  .k {
    font-size: 10.5px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: var(--text-dim);
  }

  .v {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-family: var(--font-head);
    font-size: 16px;
    font-weight: 700;
    color: var(--gold-bright);
  }

  .stat-tile.speed .v {
    font-size: 14px;
    color: var(--text);
  }

  .shield-on {
    position: absolute;
    top: 3px;
    right: 4px;
    font-size: 11px;
  }

  .senses {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .sense-chip {
    font-size: 11px;
    padding: 1px 6px;
    border-radius: 6px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    color: var(--text-soft);
  }

  .sec {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .sec-title {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-dim);
  }

  .saves {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
  }

  .save-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 5px 4px;
    border-radius: 7px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
  }

  .save-lbl {
    font-size: 11px;
    color: var(--text-dim);
  }

  .save-val {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font-size: 15px;
    font-weight: 700;
    color: var(--text);
  }

  .abilities {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 4px;
  }

  .ab {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 4px 2px;
    border-radius: 6px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
  }

  .ab.key {
    border-color: var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-inset));
  }

  .ab-short {
    font-size: 10px;
    color: var(--text-dim);
    text-transform: uppercase;
  }

  .ab-mod {
    font-size: 13.5px;
    font-weight: 700;
    color: var(--text);
  }

  .ab.key .ab-mod {
    color: var(--gold-bright);
  }

  .none {
    font-size: 12px;
    color: var(--text-dim);
    font-style: italic;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .chip {
    font-size: 11.5px;
    padding: 2px 7px;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--bg-inset);
    color: var(--text);
  }

  .chip small {
    color: var(--text-dim);
  }

  .chip.cond {
    border-color: color-mix(in srgb, var(--bad) 65%, var(--line-strong));
    background: color-mix(in srgb, var(--bad) 15%, var(--bg-inset));
    color: #ffb2a8;
  }

  .chip.aff {
    border-color: #c278d4;
    background: rgba(194, 120, 212, 0.14);
    color: #e7beee;
  }

  .chip.eff {
    border-color: var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 12%, var(--bg-inset));
    color: var(--gold-bright);
  }

  .iwr {
    padding: 6px 8px;
    border-radius: 7px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    gap: 2px;
  }

  .iwr-line {
    font-size: 11.5px;
    line-height: 1.35;
    color: var(--text-soft);
  }

  .iwr-line b {
    color: var(--text-dim);
    font-weight: 600;
  }

  .skills {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 2px 8px;
  }

  .skill {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 2px 4px;
    border-radius: 4px;
    font-size: 12px;
    min-width: 0;
  }

  .skill:nth-child(odd) {
    background: rgba(255, 255, 255, 0.02);
  }

  .skill.untrained {
    color: var(--text-dim);
  }

  .skill-name {
    flex: 1 1 auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .skill-val {
    flex: 0 0 auto;
    font-weight: 600;
  }

  .rank {
    flex: 0 0 15px;
    width: 15px;
    height: 15px;
    border-radius: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
  }

  .rank.r0 {
    color: var(--text-dim);
    opacity: 0.45;
  }

  .rank.r1 {
    background: rgba(94, 158, 224, 0.22);
    color: #8cc4ff;
  }

  .rank.r2 {
    background: rgba(164, 108, 232, 0.24);
    color: #cda4ff;
  }

  .rank.r3 {
    background: rgba(217, 164, 65, 0.25);
    color: #f3c86e;
  }

  .rank.r4 {
    background: rgba(214, 78, 70, 0.28);
    color: #ff9c92;
  }

  .dim {
    color: var(--text-dim);
  }

  .tabular {
    font-variant-numeric: tabular-nums;
  }

  .perc-btn {
    padding: 4px 10px;
    font-size: 12.5px;
    border-radius: 7px;
    border: 1px solid var(--gold-dim);
    background: var(--bg-panel);
    color: var(--gold-bright);
    cursor: pointer;
    white-space: nowrap;
  }

  .perc-btn:hover {
    border-color: var(--gold);
  }

  .perc-msg {
    font-size: 12px;
    color: var(--good);
  }
</style>
