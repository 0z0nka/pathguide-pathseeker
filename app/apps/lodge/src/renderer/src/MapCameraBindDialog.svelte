<script lang="ts">
  import {
    DEFAULT_BINDING_PREFS,
    assignGroupToCluster,
    suggestCameraBindings,
    tokenGroupTitle,
    type BindingPrefs,
    type FrameAnalysisResult,
  } from '@lodge/core/vision';
  import type { ActorSummary, CampaignCameraConfig, EncounterView } from '../../shared/types';

  interface Props {
    analysis: FrameAnalysisResult | null;
    actors: readonly ActorSummary[];
    encounter: EncounterView | null;
    config: CampaignCameraConfig;
    onrefreshframe?: () => void;
    onapply: (payload: { bindings: Record<string, string>; saveHeroes: boolean; prefs: BindingPrefs }) => void;
    onclose: () => void;
  }

  let { analysis, actors, encounter, config, onrefreshframe, onapply, onclose }: Props = $props();

  const encounterActorIds = $derived((encounter?.combatants ?? []).map((c) => c.actorId));
  const heroes = $derived(
    actors
      .filter((a) => a.type === 'character' || a.alliance === 'party')
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  );
  const enemiesList = $derived(
    actors
      .filter((a) => a.type === 'npc' || a.alliance === 'opposition')
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'ru')),
  );

  let prefs = $state<BindingPrefs>({
    groupPriority: [...DEFAULT_BINDING_PREFS.groupPriority],
    crownToBoss: true,
  });
  let saveHeroes = $state(true);
  let groupAssignments = $state<Record<string, string>>({});
  let bindings = $state<Record<string, string>>({});
  let expandedGroups = $state<Record<string, boolean>>({});
  let initializedFor = '';

  const suggested = $derived(
    suggestCameraBindings({
      analysis,
      actors,
      encounterActorIds,
      savedHeroBindings: config.heroBindings,
      prefs,
    }),
  );

  $effect(() => {
    // Подтягиваем настройки из кампании и пересчитываем автоподстановку при новом кадре
    const sig = `${analysis?.elapsedMs ?? 0}:${analysis?.tokens.map((t) => t.id).join(',') ?? ''}:${analysis?.heroPads.map((p) => p.key).join(',') ?? ''}:${encounterActorIds.join(',')}`;
    if (sig === initializedFor) return;
    initializedFor = sig;
    prefs = {
      groupPriority: config.bindingPrefs?.groupPriority?.length
        ? [...config.bindingPrefs.groupPriority]
        : [...DEFAULT_BINDING_PREFS.groupPriority],
      crownToBoss: config.bindingPrefs?.crownToBoss ?? true,
    };
    const next = suggestCameraBindings({
      analysis,
      actors,
      encounterActorIds,
      savedHeroBindings: config.heroBindings,
      prefs,
    });
    groupAssignments = { ...next.groupAssignments };
    bindings = { ...next.bindings };
  });

  function recomputeSuggestions(): void {
    const next = suggestCameraBindings({
      analysis,
      actors,
      encounterActorIds,
      savedHeroBindings: config.heroBindings,
      prefs,
    });
    groupAssignments = { ...next.groupAssignments };
    bindings = { ...next.bindings };
  }

  function changeGroupCluster(groupKey: string, clusterKey: string): void {
    groupAssignments = { ...groupAssignments, [groupKey]: clusterKey };
    const grp = suggested.enemyGroups.find((g) => g.group === groupKey);
    if (!grp) return;
    const cluster = suggested.enemyClusters.find((c) => c.key === clusterKey);
    const assigned = assignGroupToCluster(grp.tokens, cluster);
    bindings = { ...bindings, ...assigned };
  }

  function movePriority(index: number, delta: -1 | 1): void {
    const target = index + delta;
    if (target < 0 || target >= prefs.groupPriority.length) return;
    const copy = [...prefs.groupPriority];
    [copy[index], copy[target]] = [copy[target]!, copy[index]!];
    prefs = { ...prefs, groupPriority: copy };
    recomputeSuggestions();
  }

  const boundTotal = $derived(Object.values(bindings).filter(Boolean).length);

  function submit(): void {
    onapply({
      bindings: { ...bindings },
      saveHeroes,
      prefs: { groupPriority: [...prefs.groupPriority], crownToBoss: prefs.crownToBoss },
    });
    onclose();
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === 'Escape') onclose(); }} />

<div class="bd-shade" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="bd-modal" role="dialog" aria-label="Быстрая привязка жетонов к участникам">
    <header class="bd-head">
      <div>
        <h3>Привязать жетоны по кадру камеры</h3>
        <span class="dim small">
          {#if analysis?.ok}
            Найдено жетонов: {analysis.tokens.length} · подложек минек: {analysis.heroPads.length} · углы {analysis.cornersFound}/4
          {:else}
            Сначала получите кадр с камеры (нажмите «Обновить кадр» или начните захват).
          {/if}
        </span>
      </div>
      <div class="head-actions">
        {#if onrefreshframe}
          <button class="small" onclick={onrefreshframe}>↻ Обновить кадр</button>
        {/if}
        <button class="small" onclick={recomputeSuggestions}>Автоподстановка</button>
        <button class="plain close-btn" onclick={onclose} title="Закрыть (Esc)">✕</button>
      </div>
    </header>

    <div class="bd-body">
      {#if !analysis?.ok}
        <div class="empty">
          <p>Пока нет чистого кадра со всеми 4 уголками карты.</p>
          <p class="dim small">Откройте «Камера» → убедитесь, что видны 4 / 4 уголка → нажмите «Снять кадр» или «Начать захват».</p>
        </div>
      {:else if suggested.enemyGroups.length === 0 && suggested.classTokens.length === 0 && suggested.heroPads.length === 0}
        <div class="empty">
          <p>Поле найдено, но на нём пока нет ни одного распознанного жетона или цветной подложки.</p>
        </div>
      {:else}
        {#if suggested.enemyGroups.length > 0}
          <section class="sec">
            <h4>Группы врагов и нейтралов на столе</h4>
            {#each suggested.enemyGroups as grp (grp.group)}
              {@const nums = grp.tokens.map((t) => t.token.number ?? t.id).join(', ')}
              <div class="group-card">
                <div class="group-top">
                  <div class="group-title">
                    <strong>{grp.label}</strong>
                    <span class="dim small">найдено {grp.tokens.length} шт. ({nums})</span>
                  </div>
                  <select
                    class="cluster-select"
                    value={groupAssignments[grp.group] ?? ''}
                    onchange={(e) => changeGroupCluster(grp.group, e.currentTarget.value)}
                  >
                    <option value="">— не привязывать —</option>
                    {#each suggested.enemyClusters as cluster (cluster.key)}
                      <option value={cluster.key}>
                        {cluster.baseName} ({cluster.count} шт., ур. {cluster.maxLevel})
                      </option>
                    {/each}
                  </select>
                  <button
                    class="plain small"
                    onclick={() => (expandedGroups = { ...expandedGroups, [grp.group]: !expandedGroups[grp.group] })}
                  >
                    {expandedGroups[grp.group] ? 'Скрыть' : 'Вручную'}
                  </button>
                </div>

                {#if expandedGroups[grp.group]}
                  <div class="sub-list">
                    {#each grp.tokens as tok (tok.id)}
                      <label class="tok-row">
                        <span>{tok.token.label} · клетка ({tok.gridCol + 1},{tok.gridRow + 1}){tok.detectedRingSize ? ` · ${tok.detectedRingSize}×${tok.detectedRingSize}` : ''}</span>
                        <select bind:value={bindings[`token:${tok.id}`]}>
                          <option value="">— не привязано —</option>
                          {#each enemiesList as en (en.id)}
                            <option value={en.id}>{en.name} (ур. {en.level})</option>
                          {/each}
                        </select>
                      </label>
                    {/each}
                  </div>
                {/if}
              </div>
            {/each}
          </section>
        {/if}

        {#if suggested.classTokens.length > 0 || suggested.heroPads.length > 0}
          <section class="sec">
            <div class="sec-head">
              <h4>Герои (жетоны классов и подложки миниатюр)</h4>
              <label class="check small">
                <input type="checkbox" bind:checked={saveHeroes} />
                <span>Запомнить для этой кампании</span>
              </label>
            </div>
            <div class="sub-list">
              {#each suggested.classTokens as tok (tok.id)}
                <label class="tok-row">
                  <span>Жетон класса: <strong>{tok.token.label}</strong> ({tok.gridCol + 1},{tok.gridRow + 1})</span>
                  <select bind:value={bindings[`token:${tok.id}`]}>
                    <option value="">— не привязано —</option>
                    {#each heroes as h (h.id)}
                      <option value={h.id}>{h.name}</option>
                    {/each}
                  </select>
                </label>
              {/each}
              {#each suggested.heroPads as pad (pad.key)}
                <label class="tok-row">
                  <span class="pad-lbl"><span class="dot" style="background:{pad.hex}"></span> Подложка <strong>{pad.label}</strong> ({pad.gridCol + 1},{pad.gridRow + 1})</span>
                  <select bind:value={bindings[`pad:${pad.key}`]}>
                    <option value="">— не привязано —</option>
                    {#each heroes as h (h.id)}
                      <option value={h.id}>{h.name}</option>
                    {/each}
                  </select>
                </label>
              {/each}
            </div>
          </section>
        {/if}

        <details class="prefs">
          <summary>Настройки автопривязки (приоритет групп и корона босса)</summary>
          <div class="prefs-body">
            <label class="check small">
              <input type="checkbox" bind:checked={prefs.crownToBoss} onchange={recomputeSuggestions} />
              <span>Корону босса автоматически отдавать одиночному врагу наивысшего уровня</span>
            </label>
            <div class="prio-list">
              {#each prefs.groupPriority as g, idx (g)}
                <div class="prio-row">
                  <span>{idx + 1}. {tokenGroupTitle(g)}</span>
                  <div class="prio-btns">
                    <button class="small plain" disabled={idx === 0} onclick={() => movePriority(idx, -1)}>↑</button>
                    <button class="small plain" disabled={idx === prefs.groupPriority.length - 1} onclick={() => movePriority(idx, 1)}>↓</button>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        </details>
      {/if}
    </div>

    <footer class="bd-foot">
      <span class="dim small">Привязано меток: <b>{boundTotal}</b></span>
      <div class="foot-actions">
        <button class="plain" onclick={onclose}>Отмена</button>
        <button class="primary" disabled={boundTotal === 0} onclick={submit}>
          Применить и расставить на карте
        </button>
      </div>
    </footer>
  </div>
</div>

<style>
  .bd-shade {
    position: fixed;
    inset: 0;
    z-index: 66;
    background: rgba(0, 0, 0, 0.72);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }

  .bd-modal {
    width: min(760px, 96vw);
    max-height: min(820px, 92vh);
    background: var(--bg);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.75);
  }

  .bd-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line-strong);
  }

  .bd-head h3 {
    margin: 0;
    font-size: 16px;
    color: var(--gold-bright);
  }

  .head-actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }

  .close-btn {
    font-size: 18px;
    padding: 2px 8px;
  }

  .bd-body {
    flex: 1;
    overflow-y: auto;
    padding: 12px 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .empty {
    padding: 24px 12px;
    text-align: center;
    color: var(--text-soft);
  }

  .sec {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .sec h4 {
    margin: 0;
    font-size: 13px;
    color: var(--gold-bright);
  }

  .sec-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .group-card {
    background: var(--bg-panel);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 8px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .group-top {
    display: grid;
    grid-template-columns: 1fr minmax(200px, 260px) auto;
    gap: 8px;
    align-items: center;
  }

  .group-title {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .cluster-select,
  .tok-row select {
    padding: 5px 7px;
    font-size: 13px;
    background: var(--bg-inset);
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    color: var(--text);
  }

  .sub-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .tok-row {
    display: grid;
    grid-template-columns: 1fr 240px;
    gap: 8px;
    align-items: center;
    font-size: 13px;
    padding: 4px 8px;
    background: var(--bg-raised);
    border-radius: 6px;
  }

  .pad-lbl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .dot {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    border: 1px solid rgba(255, 255, 255, 0.4);
  }

  .prefs {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-raised);
  }

  .prefs summary {
    padding: 8px 10px;
    cursor: pointer;
    font-size: 12.5px;
    color: var(--text-dim);
  }

  .prefs-body {
    padding: 0 10px 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .prio-list {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
  }

  .prio-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 3px 6px;
    border-radius: 6px;
    background: var(--bg-inset);
    font-size: 12px;
  }

  .check {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }

  .bd-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    background: var(--bg-raised);
    border-top: 1px solid var(--line-strong);
  }

  .foot-actions {
    display: flex;
    gap: 8px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }
</style>
