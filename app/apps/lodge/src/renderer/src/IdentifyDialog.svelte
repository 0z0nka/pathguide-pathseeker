<script lang="ts">
  import type { ItemRowView } from '@lodge/core';

  /**
   * «Опознать…»  — по правилам: «Опознать магию» (10 минут, обучен навыку) Арканой, Природой,
   * Оккультизмом или Религией — по обычаю вещи; алхимию — «Опознать алхимию» Ремеслом. КС — по уровню вещи
   * и редкости. Успех — вещь опознана; провал — снова не раньше чем через день; крит. провал — ошибочное
   * опознание (Ведущий называет неверное свойство).
   */
  interface Props {
    item: ItemRowView;
    ownerId: string;
    party: { id: string; name: string }[];
    onclose: () => void;
  }
  let { item, ownerId, party, onclose }: Props = $props();

  const SKILL: Record<string, string> = { arcana: 'Аркана', nature: 'Природа', occultism: 'Оккультизм', religion: 'Религия', crafting: 'Ремесло' };
  const check = $derived(item.identify ?? { skills: ['arcana', 'nature', 'occultism', 'religion'], dc: 15, alchemical: false });
  let who = $state('');
  let skill = $state('');
  let result = $state('');
  let busy = $state(false);
  $effect(() => {
    if (!who) who = ownerId;
    if (!skill || !check.skills.includes(skill)) skill = check.skills[0] ?? 'arcana';
  });

  async function identify(): Promise<void> {
    busy = true;
    const done = await window.lodge.actorCommand(ownerId, { type: 'identify', itemId: item.id, value: true });
    busy = false;
    if (done.ok) onclose();
    else result = done.error ?? 'Не получилось';
  }

  async function roll(): Promise<void> {
    busy = true;
    result = '';
    const title = `${check.alchemical ? 'Опознать алхимию' : 'Опознать магию'}: ${item.name}`;
    const response = await window.lodge.actorRoll(who, { kind: 'check', statistic: skill, dc: check.dc, title });
    busy = false;
    if (!response.ok) {
      result = response.cancelled ? '' : (response.error ?? 'Бросок не получился');
      return;
    }
    const outcome = (response.result as { outcome?: string | null } | undefined)?.outcome ?? null;
    if (outcome === 'success' || outcome === 'criticalSuccess') await identify();
    else if (outcome === 'criticalFailure') result = 'Критический провал: ошибочное опознание — назови игроку неверное свойство. Вещь остаётся неопознанной.';
    else if (outcome === 'failure') result = 'Провал: опознать эту вещь снова можно не раньше чем через день.';
    else result = 'Бросок без исхода: реши сам — кнопка «Опознана» ниже.';
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && onclose()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Опознать">
    <h3>Опознать: {item.realName ?? item.name}</h3>
    <p class="dim small">Игрок видит: «{item.name}». {check.alchemical ? '«Опознать алхимию» — Ремеслом с алхимическими инструментами' : '«Опознать магию» — 10 минут, нужно быть обученным навыку'}. КС {check.dc} — по уровню вещи ({item.level}) и редкости.</p>
    <div class="line">
      <span class="dim">Кто:</span>
      <select bind:value={who} aria-label="Кто опознаёт">
        {#each party as member (member.id)}<option value={member.id}>{member.name}</option>{/each}
      </select>
      <span class="dim">Навык:</span>
      <select bind:value={skill} aria-label="Навык">
        {#each check.skills as option (option)}<option value={option}>{SKILL[option] ?? option}</option>{/each}
      </select>
    </div>
    {#if result}<p class="warn">{result}</p>{/if}
    <div class="actions">
      <button class="plain" onclick={onclose}>Отмена</button>
      <button disabled={busy} title="Опознана без броска: например, вещь узнали иначе" onclick={() => void identify()}>Опознана</button>
      <button class="primary" disabled={busy || !who} onclick={() => void roll()}>Бросить, КС {check.dc}</button>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 55;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.5);
  }

  .dialog {
    width: min(520px, 92vw);
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
  }

  h3,
  p {
    margin: 0;
  }

  .line,
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .actions {
    justify-content: flex-end;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .warn {
    color: var(--warn, #e0a040);
  }
</style>
