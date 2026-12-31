<script lang="ts">
  import { subsystems } from '../lib/subsystems.svelte';

  $effect(() => {
    subsystems.markRead();
  });

  const TIME_UNITS: Record<string, string> = {
    rounds: 'раунд',
    minutes: 'мин.',
    hours: 'ч.',
    days: 'дн.',
    weeks: 'нед.',
    free: '',
  };
</script>

<div class="page">
  {#each subsystems.list as scene (scene.id)}
    <article class="scene-card" class:done={scene.completed}>
      <header class="scene-head">
        <div>
          <div class="kind">{scene.kindLabel}{#if scene.completed} · завершено{/if}</div>
          <h3>{scene.name}</h3>
        </div>
      </header>

      {#if scene.kind === 'victory' && scene.victory}
        {@const v = scene.victory}
        {#if v.premise}<p class="desc">{v.premise}</p>{/if}
        <div class="meta-line">
          <span>Раунд {v.round}{#if v.maxRounds} из {v.maxRounds}{/if}</span>
        </div>
        {#each v.counters as cnt (cnt.id)}
          {@const pct = cnt.target && cnt.target > 0 ? Math.min(100, Math.round((cnt.points / cnt.target) * 100)) : 0}
          <div class="box">
            <div class="row">
              <b>{cnt.name}</b>
              <span class="num">{cnt.points}{#if cnt.target} / {cnt.target}{/if}</span>
            </div>
            {#if cnt.target}<div class="bar"><div class="fill" style="width:{pct}%"></div></div>{/if}
          </div>
        {/each}
        {#if v.revealedThresholds.length}
          <div class="sec">
            <div class="sec-title">Открытые пороги</div>
            {#each v.revealedThresholds as th (th.id)}
              <div class="item" class:reached={th.reached}>
                <b>{th.reached ? '✓ ' : ''}{th.label} ({th.points})</b>
                {#if th.effect}<div class="dim small">{th.effect}</div>{/if}
              </div>
            {/each}
          </div>
        {/if}

      {:else if scene.kind === 'chase' && scene.chase}
        {@const c = scene.chase}
        <div class="meta-line">
          <span>Раунд {c.round}{#if c.maxRounds} из {c.maxRounds}{/if}</span>
          <span>· Препятствий: {c.totalObstacles}</span>
        </div>
        {#if c.participants.length}
          <div class="chips">
            {#each c.participants as p (p.id)}
              <span class="chip" class:enemy={p.side === 'pursuer'}>
                {p.name} · #{p.obstacleIndex + 1}{#if p.actedThisRound} ✓{/if}
              </span>
            {/each}
          </div>
        {/if}
        {#each c.obstacles as obs (obs.id)}
          {@const pct = Math.min(100, Math.round((obs.currentPoints / Math.max(1, obs.requiredPoints)) * 100))}
          <div class="box" class:reached={obs.overcome}>
            <div class="row">
              <b>#{obs.index + 1} {obs.name}{#if obs.overcome} ✓{/if}</b>
              <span class="num">{obs.currentPoints} / {obs.requiredPoints}</span>
            </div>
            <div class="bar"><div class="fill" style="width:{pct}%"></div></div>
            {#if obs.description}<div class="dim small">{obs.description}</div>{/if}
            {#if obs.knownSkills.length}
              <div class="dim small">Подходы: {obs.knownSkills.join(', ')}</div>
            {/if}
          </div>
        {/each}

      {:else if scene.kind === 'influence' && scene.influence}
        {@const inf = scene.influence}
        <div class="meta-line">
          <span>Раунд {inf.round}{#if inf.maxRounds} из {inf.maxRounds}{/if}{#if inf.roundDuration} · {inf.roundDuration}{/if}</span>
        </div>
        {#each inf.npcs as npc (npc.id)}
          <div class="box">
            <div class="row">
              <div>
                <b>{npc.name}</b>
                {#if npc.role}<span class="dim small"> · {npc.role}</span>{/if}
              </div>
              <span class="num">{npc.points} ОВ</span>
            </div>
            {#if npc.knownSkills.length}
              <div class="small"><span class="dim">Навыки влияния:</span> {npc.knownSkills.join(', ')}</div>
            {/if}
            {#if npc.weaknesses.length}
              <div class="small good"><span class="dim">Слабости:</span> {npc.weaknesses.join('; ')}</div>
            {/if}
            {#if npc.resistances.length}
              <div class="small bad"><span class="dim">Сопротивления:</span> {npc.resistances.join('; ')}</div>
            {/if}
            {#if npc.penalties.length}
              <div class="small warn"><span class="dim">Табу / штрафы:</span> {npc.penalties.join('; ')}</div>
            {/if}
            {#if npc.thresholds.length}
              <div class="sec">
                {#each npc.thresholds as th (th.id)}
                  <div class="item" class:reached={th.reached}>
                    <b>{th.reached ? '✓ ' : ''}{th.label} ({th.points})</b>
                    {#if th.reward}<div class="dim small">{th.reward}</div>{/if}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/each}

      {:else if scene.kind === 'research' && scene.research}
        {@const r = scene.research}
        <div class="meta-line">
          <span>Очки исследования: <b>{r.points}</b></span>
          <span>· Прошло: {r.elapsed}{#if r.limit} / {r.limit}{/if} {TIME_UNITS[r.timeUnit] ?? ''}</span>
        </div>
        {#each r.sources as src (src.id)}
          {@const pct = Math.min(100, Math.round((src.earnedPoints / Math.max(1, src.maxPoints)) * 100))}
          <div class="box" class:reached={src.exhausted}>
            <div class="row">
              <b>{src.name}{#if src.exhausted} · исчерпан{/if}</b>
              <span class="num">{src.earnedPoints} / {src.maxPoints}</span>
            </div>
            <div class="bar"><div class="fill" style="width:{pct}%"></div></div>
            {#if src.description}<div class="dim small">{src.description}</div>{/if}
            {#if src.knownSkills.length}
              <div class="dim small">Навыки: {src.knownSkills.join(', ')}</div>
            {/if}
          </div>
        {/each}
        {#if r.thresholds.length}
          <div class="sec">
            <div class="sec-title">Открытия</div>
            {#each r.thresholds as th (th.id)}
              <div class="item" class:reached={th.reached}>
                <b>{th.reached ? '✓ ' : ''}{th.label} ({th.points})</b>
                {#if th.discovery}<div class="dim small">{th.discovery}</div>{/if}
              </div>
            {/each}
          </div>
        {/if}

      {:else if scene.kind === 'infiltration' && scene.infiltration}
        {@const inf = scene.infiltration}
        <div class="meta-line">
          <span>Проникновение: <b>{inf.infiltrationPoints}</b></span>
          {#if inf.awarenessPoints !== null}
            <span class="warn">· Насторожённость: <b>{inf.awarenessPoints}</b></span>
          {/if}
          <span class="good">· Преимущество: <b>{inf.edgePoints}</b></span>
        </div>
        {#each inf.objectives as obj (obj.id)}
          {@const pct = Math.min(100, Math.round((obj.currentPoints / Math.max(1, obj.requiredPoints)) * 100))}
          <div class="box" class:reached={obj.completed}>
            <div class="row">
              <b>{obj.name}{#if obj.completed} ✓{/if}</b>
              <span class="num">{obj.currentPoints} / {obj.requiredPoints}</span>
            </div>
            <div class="bar"><div class="fill" style="width:{pct}%"></div></div>
            {#if obj.description}<div class="dim small">{obj.description}</div>{/if}
            {#if obj.knownSkills.length}<div class="dim small">Подходы: {obj.knownSkills.join(', ')}</div>{/if}
          </div>
        {/each}
        {#if inf.awarenessThresholds.length}
          <div class="sec">
            <div class="sec-title">Насторожённость</div>
            {#each inf.awarenessThresholds as th (th.id)}
              <div class="item" class:alert={th.reached}>
                <b>{th.label}</b>
                {#if th.effect}<div class="dim small">{th.effect}</div>{/if}
              </div>
            {/each}
          </div>
        {/if}

      {:else if scene.kind === 'reputation' && scene.reputation}
        {@const rep = scene.reputation}
        {#each rep.factions as fac (fac.id)}
          <div class="box">
            <div class="row">
              <b>{fac.name}</b>
              <span class="tier tier-{fac.tierId}">{fac.tier}{#if fac.points !== null} ({fac.points > 0 ? `+${fac.points}` : fac.points}){/if}</span>
            </div>
            {#if fac.description}<div class="dim small">{fac.description}</div>{/if}
            {#if fac.perks}<div class="small"><span class="dim">Привилегии:</span> {fac.perks}</div>{/if}
            {#if fac.recent.length}
              <div class="sec">
                {#each [...fac.recent].reverse() as entry, i (i)}
                  <div class="small dim">
                    <b class:good={entry.delta > 0} class:bad={entry.delta < 0}>{entry.delta > 0 ? `+${entry.delta}` : entry.delta}</b> · {entry.reason}
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </article>
  {:else}
    <p class="dim empty">Ведущий сейчас не показывает сцен подсистем.</p>
  {/each}
</div>

<style>
  .page {
    padding: 12px 12px 24px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }

  .scene-card {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 14px;
    border-radius: 12px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
  }

  .scene-card.done {
    opacity: 0.7;
  }

  .scene-head h3 {
    margin: 2px 0 0;
    font-size: 17px;
  }

  .kind {
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--gold-bright);
  }

  .desc {
    margin: 0;
    font-size: 13.5px;
    color: var(--text);
  }

  .meta-line {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 13px;
    color: var(--text-dim);
  }

  .box {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 9px 10px;
    border-radius: 9px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .box.reached,
  .item.reached {
    border-color: #6cd97e;
    background: color-mix(in srgb, #6cd97e 10%, var(--bg));
  }

  .item.alert {
    border-color: #ff5959;
    background: color-mix(in srgb, #ff5959 12%, var(--bg));
  }

  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .num {
    font-weight: 700;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .bar {
    height: 7px;
    border-radius: 99px;
    background: var(--bg-inset);
    overflow: hidden;
    border: 1px solid var(--line);
  }

  .fill {
    height: 100%;
    background: var(--gold);
  }

  .sec {
    display: flex;
    flex-direction: column;
    gap: 5px;
  }

  .sec-title {
    font-size: 11.5px;
    text-transform: uppercase;
    color: var(--text-dim);
  }

  .item {
    padding: 6px 8px;
    border-radius: 7px;
    border: 1px solid var(--line);
    background: var(--bg);
    font-size: 13px;
  }

  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .chip {
    padding: 3px 8px;
    border-radius: 99px;
    font-size: 12px;
    background: var(--bg);
    border: 1px solid var(--line-strong);
  }

  .chip.enemy {
    border-color: #f08866;
    color: #f08866;
  }

  .tier {
    padding: 2px 8px;
    border-radius: 99px;
    font-size: 12px;
    font-weight: 700;
    border: 1px solid var(--line-strong);
  }

  .tier-hated,
  .tier-hostile {
    color: #ff5959;
    border-color: #ff5959;
  }
  .tier-unfriendly {
    color: #f08866;
    border-color: #f08866;
  }
  .tier-liked,
  .tier-admired,
  .tier-revered {
    color: #6cd97e;
    border-color: #6cd97e;
  }

  .good { color: #6cd97e; }
  .warn { color: #f08866; }
  .bad { color: #ff5959; }
  .dim { color: var(--text-dim); }
  .small { font-size: 12.5px; }
  .empty { text-align: center; padding: 24px; }
</style>
