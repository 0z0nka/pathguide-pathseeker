<script lang="ts">
  import type { TurnAfflictionPrompt } from '../../shared/types';

  interface Props {
    eventId: number | null;
    prompts: TurnAfflictionPrompt[];
    onclose: () => void;
  }

  let { eventId, prompts, onclose }: Props = $props();

  let damageDone = $state<Record<string, string>>({});
  let saveDone = $state<Record<string, string>>({});
  let busyKey = $state<string | null>(null);
  let errorText = $state('');

  const actorName = $derived(prompts[0]?.actorName ?? 'Персонаж');

  async function rollDamage(prompt: TurnAfflictionPrompt): Promise<void> {
    if (!prompt.damageFormula || busyKey) return;
    const key = `dmg:${prompt.afflictionId}`;
    busyKey = key;
    errorText = '';
    try {
      const res =
        eventId !== null && prompt.damageItemIndex !== null
          ? await window.lodge.turnItem(eventId, prompt.damageItemIndex)
          : await window.lodge.afflictionDamage(prompt.actorId, prompt.afflictionId, prompt.damageFormula, `${prompt.name} (стадия ${prompt.stage})`);
      const wasCanceled = ('canceled' in res && res.canceled) || ('cancelled' in res && res.cancelled);
      if (wasCanceled) return;
      if (!res.ok) {
        errorText = res.error ?? 'Не получилось бросить урон';
        return;
      }
      damageDone = { ...damageDone, [prompt.afflictionId]: res.note ?? 'Урон применён' };
    } catch (err) {
      errorText = err instanceof Error ? err.message : 'Не получилось бросить урон';
    } finally {
      busyKey = null;
    }
  }

  async function rollSave(prompt: TurnAfflictionPrompt): Promise<void> {
    if (busyKey) return;
    const key = `save:${prompt.afflictionId}`;
    busyKey = key;
    errorText = '';
    try {
      if (eventId !== null) {
        const res = await window.lodge.turnItem(eventId, prompt.saveItemIndex);
        const wasCanceled = ('canceled' in res && res.canceled) || ('cancelled' in res && res.cancelled);
      if (wasCanceled) return;
        if (!res.ok) {
          errorText = res.error ?? 'Не получилось выполнить испытание';
          return;
        }
        saveDone = { ...saveDone, [prompt.afflictionId]: res.note ?? 'Испытание пройдено' };
      } else {
        const res = await window.lodge.afflictionSave(prompt.actorId, prompt.afflictionId);
        if (res.cancelled) return;
        if (!res.ok) {
          errorText = res.error ?? 'Не получилось выполнить испытание';
          return;
        }
        const total = res.result ? `${res.result.total}` : '';
        const outcome = res.result?.kind === 'check' && res.result.outcomeLabel ? ` (${res.result.outcomeLabel})` : '';
        const suffix = res.outcomeNote ? ` — ${res.outcomeNote}` : '';
        saveDone = { ...saveDone, [prompt.afflictionId]: `${total}${outcome}${suffix}`.trim() || 'Испытание пройдено' };
      }
    } catch (err) {
      errorText = err instanceof Error ? err.message : 'Не получилось выполнить испытание';
    } finally {
      busyKey = null;
    }
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && !busyKey && onclose()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Конец хода: недуги">
    <div class="head">
      <h3>Конец хода: {actorName}</h3>
      <span class="dim small">Сработали яды / недуги — брось урон и спасбросок</span>
    </div>

    {#if errorText}
      <p class="err">{errorText}</p>
    {/if}

    <div class="cards">
      {#each prompts as prompt (prompt.afflictionId)}
        <div class="card">
          <div class="card-head">
            <span class="title">{prompt.name}</span>
            <span class="badge">{prompt.kindLabel} · стадия {prompt.stage}{prompt.stageCount ? ` из ${prompt.stageCount}` : ''}</span>
          </div>
          {#if prompt.stageText}
            <p class="stage-text">{prompt.stageText}</p>
          {/if}
          <div class="actions">
            {#if prompt.damageFormula}
              {#if damageDone[prompt.afflictionId]}
                <span class="done-tag">✓ {damageDone[prompt.afflictionId]}</span>
              {:else}
                <button
                  class="primary"
                  disabled={Boolean(busyKey)}
                  onclick={() => void rollDamage(prompt)}
                >
                  {busyKey === `dmg:${prompt.afflictionId}` ? 'Бросок…' : `Урон: ${prompt.damageLabel ?? prompt.damageFormula}`}
                </button>
              {/if}
            {/if}

            {#if saveDone[prompt.afflictionId]}
              <span class="done-tag">✓ {saveDone[prompt.afflictionId]}</span>
            {:else}
              <button
                class={prompt.damageFormula && !damageDone[prompt.afflictionId] ? 'plain' : 'primary'}
                disabled={Boolean(busyKey)}
                onclick={() => void rollSave(prompt)}
              >
                {busyKey === `save:${prompt.afflictionId}` ? 'Бросок…' : `Испытание: ${prompt.saveLabel} КС ${prompt.dc}`}
              </button>
            {/if}
          </div>
        </div>
      {/each}
    </div>

    <div class="end">
      <button class="plain" disabled={Boolean(busyKey)} onclick={onclose}>Готово</button>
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
    background: rgba(0, 0, 0, 0.58);
  }

  .dialog {
    width: min(560px, 94vw);
    max-height: 88vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
  }

  .head {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  h3 {
    margin: 0;
    color: var(--gold-bright);
  }

  .cards {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }

  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px 12px;
    background: var(--bg);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
  }

  .card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }

  .title {
    font-weight: 700;
    color: var(--gold-bright);
  }

  .badge {
    font-size: 12px;
    color: var(--text-dim);
  }

  .stage-text {
    margin: 0;
    font-size: 13px;
    color: var(--text);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .done-tag {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    font-size: 13px;
    color: var(--good);
    background: rgba(95, 196, 120, 0.12);
    border: 1px solid rgba(95, 196, 120, 0.35);
    border-radius: var(--radius);
  }

  .err {
    margin: 0;
    color: var(--bad);
    font-size: 13px;
  }

  .end {
    display: flex;
    justify-content: flex-end;
    margin-top: 4px;
  }
</style>
