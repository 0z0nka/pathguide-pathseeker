<script lang="ts">
  import { formatCopper, type RollInput } from '@lodge/core';
  import { backStack } from '@lodge/ui';
  import { game } from '../lib/game.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';
  import { ui } from '../lib/ui.svelte';

  const session = $derived(rollFlow.active);
  const preview = $derived(session?.preview ?? null);

  let toggled = $state<Record<number, boolean>>({});
  let dice = $state<string[]>([]);
  let perTargetDice = $state<Record<string, string[]>>({});
  let twice = $state<'keep-higher' | 'keep-lower' | false>(false);
  let dcInput = $state('');
  let extra = $state<{ label: string; value: number; type: string }[]>([]);
  let extraLabel = $state('');
  let extraValue = $state('');
  let chosenMap = $state<0 | 1 | 2>(0);
  let chosenPerformVariant = $state<string | null>(null);
  let chosenRayCount = $state(1);
  let shardAlloc = $state<Record<string, number>>({});
  let spendSlot = $state(false);
  let useMedicBypass = $state(false);
  let ignoreImmunity = $state(false);
  let modsOpen = $state(true);
  let craftExtraDays = $state(1);
  let rerollPrompt = $state<string | null>(null);
  let rerollDie = $state('');
  let flatEnabled = $state<Record<string, boolean>>({});
  let flatDice = $state<Record<string, string>>({});
  let rkMode = $state<'auto' | 'manual'>('auto');
  let rkSkill = $state<string>('');
  let rkSearch = $state<string>('');
  let aidStat = $state<string>('');
  let aidSearch = $state<string>('');
  let repairItemId = $state<string>('');
  let ignoreActionImmunity = $state(false);
  let recipientId = $state<string>('');

  let lastPreviewKey = '';
  let lastSlotsSig = '';
  $effect(() => {
    if (!session || !preview) {
      lastPreviewKey = '';
      lastSlotsSig = '';
      return;
    }
    const key = `${session.actorId}:${preview.title}:${preview.kind}:${(preview.targets ?? []).length}:${session.parentKey ?? ''}:${preview.medicineImmunity?.targetName ?? ''}:${preview.medicineImmunity?.remaining ?? ''}`;
    const slotsSig = preview.kind === 'check' ? 'check' : preview.dice.map((d) => `${d.number}d${d.faces}`).join(',');
    if (key !== lastPreviewKey) {
      lastPreviewKey = key;
      lastSlotsSig = slotsSig;
      toggled = {};
      dice = [];
      perTargetDice = {};
      twice = preview.rollTwice;
      dcInput = preview.dc === null || preview.dcHidden ? '' : String(preview.dc);
      extra = [];
      chosenMap = preview.map ?? 0;
      chosenPerformVariant = preview.selectedPerformVariant ?? null;
      const initVar =
        (preview.selectedVariantId ? preview.variants?.find((v) => v.id === preview.selectedVariantId) : null) ??
        preview.variants?.[0] ??
        null;
      chosenRayCount = initVar?.actions ?? initVar?.maxTargets ?? preview.maxTargets ?? 1;
      spendSlot = preview.spendSlot ?? false;
      useMedicBypass = Boolean(preview.medicineImmunity?.medicBypassAvailable);
      ignoreImmunity = false;
      ignoreActionImmunity = false;
      modsOpen = true;
      rerollPrompt = null;
      rerollDie = '';
      flatEnabled = Object.fromEntries((preview.flatChecks ?? []).map((fc) => [fc.id, true]));
      flatDice = {};
      rkMode = preview.recallKnowledgeOptions?.mode ?? 'auto';
      rkSkill = preview.recallKnowledgeOptions?.skills[0]?.slug ?? '';
      rkSearch = '';
      aidStat = preview.selectedAidStatistic ?? preview.aidStatistics?.[0]?.slug ?? '';
      aidSearch = '';
      repairItemId = preview.selectedRepairItemId ?? preview.repairTargets?.[0]?.itemId ?? '';
      recipientId = preview.selectedRecipientId ?? session.actorId;
    } else if (slotsSig !== lastSlotsSig) {
      lastSlotsSig = slotsSig;
      dice = [];
      perTargetDice = {};
    }
  });

  $effect(() => {
    if (!session) return;
    return backStack.push(() => rollFlow.cancel());
  });

  const isCheck = $derived(preview?.kind === 'check');
  const flatChecks = $derived(preview?.flatChecks ?? []);
  const flatOnly = $derived(
    Boolean(preview && preview.dice.length === 0 && flatChecks.length > 0 && preview.modifiers.length === 0 && preview.total === null),
  );
  const recipientOnly = $derived(
    Boolean(
      session?.specialKind === 'activate-item' &&
        preview &&
        (preview.recipientOptions?.length ?? 0) > 1 &&
        preview.dice.length === 0 &&
        flatChecks.length === 0 &&
        preview.total === null,
    ),
  );
  const hideMods = $derived(flatOnly || recipientOnly || session?.specialKind === 'use-unstable-action');
  const rkOptions = $derived(preview?.recallKnowledgeOptions ?? null);
  const rkFilteredSkills = $derived.by(() => {
    if (!rkOptions) return [];
    const q = rkSearch.trim().toLowerCase();
    return q ? rkOptions.skills.filter((s) => s.label.toLowerCase().includes(q)) : rkOptions.skills;
  });
  const aidStats = $derived(preview?.aidStatistics ?? null);
  const aidFilteredStats = $derived.by(() => {
    if (!aidStats) return [];
    const q = aidSearch.trim().toLowerCase();
    return q ? aidStats.filter((s) => s.label.toLowerCase().includes(q)) : aidStats;
  });
  const aidDelta = $derived.by(() => {
    if (!aidStats || !aidStat || !preview) return 0;
    const initSlug = preview.selectedAidStatistic ?? aidStats[0]?.slug;
    const initMod = aidStats.find((s) => s.slug === initSlug)?.mod;
    const pickedMod = aidStats.find((s) => s.slug === aidStat)?.mod;
    return initMod !== undefined && pickedMod !== undefined ? pickedMod - initMod : 0;
  });
  const repairTargets = $derived(preview?.repairTargets ?? null);
  const multiTargets = $derived((preview?.targets?.length ?? 0) > 1 ? preview!.targets! : []);
  const activeVariant = $derived(
    preview?.variants?.length
      ? (preview.variants.find((v) => v.id === preview.selectedVariantId) ?? preview.variants[0]!)
      : null,
  );
  const shardDist = $derived(preview?.shardDistribution ?? null);
  const shardMode = $derived(Boolean(shardDist && multiTargets.length >= 2));
  const shardTotal = $derived(shardDist?.total ?? 0);
  const shardAssigned = $derived(
    shardMode ? multiTargets.reduce((sum, t) => sum + (shardAlloc[t.id] ?? 0), 0) : 0,
  );
  const shardMismatch = $derived(shardMode && shardAssigned !== shardTotal);

  let lastShardInitKey = '';
  $effect(() => {
    if (!shardMode || !shardDist) {
      lastShardInitKey = '';
      return;
    }
    const sig = `${multiTargets.map((t) => t.id).join(',')}:${shardDist.total}`;
    if (sig !== lastShardInitKey) {
      lastShardInitKey = sig;
      const nextAlloc: Record<string, number> = {};
      const base = Math.floor(shardDist.total / multiTargets.length);
      const rem = shardDist.total % multiTargets.length;
      multiTargets.forEach((t, i) => {
        nextAlloc[t.id] = base + (i < rem ? 1 : 0);
      });
      shardAlloc = nextAlloc;
      perTargetDice = {};
    }
  });

  function adjustShard(targetId: string, delta: number): void {
    if (!shardDist) return;
    const cur = shardAlloc[targetId] ?? 0;
    const next = cur + delta;
    if (next < 0) return;
    if (delta > 0 && shardAssigned >= shardDist.total) return;
    shardAlloc = { ...shardAlloc, [targetId]: next };
    const nextDice = { ...perTargetDice };
    delete nextDice[targetId];
    perTargetDice = nextDice;
  }

  const effectiveMaxTargets = $derived(activeVariant?.maxTargets ?? preview?.maxTargets ?? null);
  const canPickRays = $derived(
    Boolean(
      isCheck &&
        effectiveMaxTargets &&
        effectiveMaxTargets > 1 &&
        (preview?.targets?.length ?? 0) === 0 &&
        !preview?.target,
    ),
  );
  const rayTargets = $derived(
    canPickRays && chosenRayCount > 1
      ? Array.from({ length: chosenRayCount }, (_, i) => ({ id: `ray:${i}`, name: `Луч ${i + 1}` }))
      : [],
  );
  const effectiveMultiTargets = $derived(
    (preview?.performVariants?.length ?? 0) > 0
      ? []
      : shardMode
        ? multiTargets.filter((t) => (shardAlloc[t.id] ?? 0) > 0)
        : multiTargets.length
          ? multiTargets
          : rayTargets,
  );
  const tooManyTargets = $derived(
    !shardMode && Boolean(effectiveMaxTargets && multiTargets.length > effectiveMaxTargets),
  );
  const immunityBlocked = $derived(
    Boolean(
      (preview?.medicineImmunity && !useMedicBypass && !ignoreImmunity) ||
      (preview?.actionImmunity && !ignoreActionImmunity),
    ),
  );
  const isOn = (index: number, enabled: boolean): boolean => toggled[index] ?? enabled;
  const isDiceGroupOn = (slug?: string | null, fallback = true): boolean => {
    if (!slug || !preview) return fallback;
    const index = preview.modifiers.findIndex((m) => m.type === 'dice' && m.slug === slug);
    return index >= 0 ? isOn(index, preview.modifiers[index]!.enabled) : fallback;
  };
  const slots = $derived.by(() => {
    if (!preview) return [];
    if (isCheck) {
      return Array.from({ length: twice ? 2 : 1 }, () => ({ faces: 20, count: 1, label: 'd20' }));
    }
    return preview.dice
      .filter((g) => isDiceGroupOn(g.slug, g.enabled !== false))
      .map((g) => ({
        faces: g.faces,
        count: g.number,
        label: `${g.number}d${g.faces}${g.label ? ` ${g.label}` : ''}`,
      }));
  });

  const mapDelta = $derived(preview?.showMapPicker ? (chosenMap - (preview.map ?? 0)) * -5 : 0);
  const totalMod = $derived(
    !preview || preview.total === null
      ? null
      : preview.total +
          mapDelta +
          aidDelta +
          preview.modifiers.reduce((sum, mod, i) => {
            const now = isOn(i, mod.enabled);
            return sum + (now === mod.enabled ? 0 : now ? mod.value : -mod.value);
          }, 0) +
          extra.reduce((sum, item) => sum + item.value, 0),
  );

  const signed = (v: number): string => (v < 0 ? `−${Math.abs(v)}` : `+${v}`);

  function setTargetDie(tid: string, idx: number, val: string): void {
    const arr = [...(perTargetDice[tid] ?? [])];
    arr[idx] = val;
    perTargetDice = { ...perTargetDice, [tid]: arr };
  }

  function addExtra(): void {
    const val = Math.trunc(Number(extraValue.replace(',', '.').replace('−', '-')));
    if (!val) return;
    extra = [...extra, { label: extraLabel.trim() || 'Своя поправка', value: val, type: 'circumstance' }];
    extraLabel = '';
    extraValue = '';
  }

  function split(sum: number, count: number, faces: number): number[] | null {
    if (!Number.isFinite(sum) || sum < count || sum > count * faces) return null;
    const base = Math.floor(sum / count);
    let rest = sum - base * count;
    return Array.from({ length: count }, () => (rest-- > 0 ? base + 1 : base));
  }

  function triggerHeroReroll(targetId: string | null): void {
    const autoForThis =
      session?.gmKind === 'recovery'
        ? game.settings.autoPersistentRecovery
        : session?.gmKind === 'dying'
          ? game.settings.autoDyingRecovery
          : game.settings.autoRoll;
    if (autoForThis) {
      void rollFlow.heroReroll(targetId);
      return;
    }
    const key = targetId ?? '__single__';
    if (rerollPrompt === key) {
      const parsed = Math.trunc(Number(rerollDie.trim()));
      const diceArr = rerollDie.trim() !== '' && Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? [parsed] : undefined;
      rerollPrompt = null;
      rerollDie = '';
      void rollFlow.heroReroll(targetId, diceArr);
    } else {
      rerollDie = '';
      rerollPrompt = key;
    }
  }

  function slotsForTarget(targetId: string): { faces: number; count: number; label: string }[] {
    if (shardMode && shardDist) {
      const cnt = shardAlloc[targetId] ?? 0;
      return cnt > 0 ? [{ faces: shardDist.diceFaces, count: cnt, label: `${cnt}d${shardDist.diceFaces}` }] : [];
    }
    return slots;
  }

  function submit(): void {
    if (!preview || !session) return;
    const flatChecksInput: RollInput['flatChecks'] = flatChecks.length
      ? Object.fromEntries(
          flatChecks.map((fc) => {
            const enabled = flatEnabled[fc.id] !== false;
            const raw = (flatDice[fc.id] ?? '').trim();
            const parsed = raw !== '' ? Math.trunc(Number(raw)) : NaN;
            const die = Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? parsed : null;
            return [fc.id, { enabled, ...(die !== null ? { die } : {}) }];
          }),
        )
      : undefined;
    const rkPayload: Pick<RollInput, 'recallMode' | 'recallStatistic'> = rkOptions
      ? {
          recallMode: rkOptions.hasTarget ? rkMode : 'manual',
          ...((!rkOptions.hasTarget || rkMode === 'manual') && rkSkill ? { recallStatistic: rkSkill } : {}),
        }
      : {};
    const extraSelection: Partial<RollInput> = {
      ...(aidStats?.length && aidStat ? { aidStatistic: aidStat } : {}),
      ...(repairTargets?.length && repairItemId ? { repairItemId } : {}),
      ...(preview.actionImmunity && ignoreActionImmunity ? { ignoreImmunity: true } : {}),
    };
    if (preview.secret) {
      void rollFlow.submit({
        dice: [],
        disabled: preview.modifiers.filter((m, i) => m.enabled && toggled[i] === false).map((m) => m.slug),
        enabled: preview.modifiers.filter((m, i) => !m.enabled && toggled[i] === true).map((m) => m.slug),
        extra: extra.map((e) => ({ ...e })),
        ...(preview.showMapPicker ? { map: chosenMap } : {}),
        ...(flatChecksInput ? { flatChecks: flatChecksInput } : {}),
        ...rkPayload,
        ...extraSelection,
      });
      return;
    }

    const input: RollInput = {
      dice: [],
      disabled: preview.modifiers.filter((m, i) => m.enabled && toggled[i] === false).map((m) => m.slug),
      enabled: preview.modifiers.filter((m, i) => !m.enabled && toggled[i] === true).map((m) => m.slug),
      extra: extra.map((e) => ({ ...e })),
      ...(flatChecksInput ? { flatChecks: flatChecksInput } : {}),
      ...rkPayload,
      ...extraSelection,
    };

    if (shardMode) {
      input.shardAllocation = { ...shardAlloc };
    }

    if (effectiveMultiTargets.length) {
      const mapDice: Record<string, number[]> = {};
      for (const target of effectiveMultiTargets) {
        const raw = perTargetDice[target.id] ?? [];
        const tSlots = slotsForTarget(target.id);
        const parts = tSlots.map((s, i) => split(Math.trunc(Number(raw[i] ?? '')), s.count, s.faces));
        if (parts.length && parts.every((p) => p !== null)) mapDice[target.id] = parts.flatMap((p) => p ?? []);
      }
      input.perTargetDice = mapDice;
      if (mapDice[effectiveMultiTargets[0]!.id]) input.dice = mapDice[effectiveMultiTargets[0]!.id];
    } else if (!flatOnly) {
      const parts = slots.map((s, i) => split(Math.trunc(Number(dice[i] ?? '')), s.count, s.faces));
      if (parts.every((p) => p !== null)) input.dice = parts.flatMap((p) => p ?? []);
    }

    if (preview.showMapPicker) input.map = chosenMap;
    if (activeVariant) {
      input.variantId = activeVariant.id;
      input.overlayId = activeVariant.overlayId;
      input.actions = activeVariant.actions;
    }
    if (canPickRays) input.rayCount = chosenRayCount;
    if (chosenPerformVariant) input.performVariant = chosenPerformVariant;
    if (preview.canSpendSlot) input.spendSlot = spendSlot;
    if (preview.recipientOptions?.length && recipientId) input.recipientId = recipientId;
    if (preview.medicineImmunity) {
      if (useMedicBypass) input.useMedicBypass = true;
      if (ignoreImmunity) input.ignoreImmunity = true;
    }
    if (isCheck && !flatOnly) {
      input.rollTwice = twice;
      if ((preview.treatWoundsTiers?.length || !preview.dcHidden) && dcInput.trim() !== '') {
        const numDc = Number(dcInput);
        if (Number.isFinite(numDc)) input.dc = Math.trunc(numDc);
      }
    }
    void rollFlow.submit(input);
  }

  const OUTCOME_CLASS: Record<string, string> = {
    criticalSuccess: 'crit',
    success: 'good',
    failure: 'bad',
    criticalFailure: 'fumble',
  };
</script>

{#if session && preview}
  <div class="shade" role="dialog" aria-modal="true" aria-label={preview.title}>
    <div class="dialog">
      {#if session.gmBanner}
        <div class="gm-banner">{session.gmBanner}</div>
      {/if}

      <header>
        <h3>{preview.title || (isCheck ? 'Проверка' : 'Урон')}</h3>
        {#if multiTargets.length}
          <div class="dim small">Цели ({multiTargets.length}): {multiTargets.map((t) => t.name).join(', ')}</div>
        {:else if preview.target}
          <div class="dim small">Цель: {preview.target.name}</div>
        {/if}
      </header>

      {#if session.result}
        {@const res = session.result}
        <div class="result-card">
          {#if res.multiResults && res.multiResults.length > 1}
            <div class="multi-res">
              {#each res.multiResults as item, idx (`${item.targetId ?? 'none'}:${idx}`)}
                {@const itemKey = `${item.targetId ?? 'none'}:${idx}`}
                {@const doneDmg = session.damageDone?.[itemKey]}
                <div class="res-row">
                  <div class="res-who">
                    <b>{item.targetName ?? 'Цель'}</b>
                    {#if item.result.kind === 'check'}
                      {#if item.result.flatChecks?.length}
                        <div class="flat-chips">
                          {#each item.result.flatChecks as fc, fIdx (`${fc.id}:${fIdx}`)}
                            <span class="flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
                              {fc.passed ? '✓' : '✕'} {fc.reason}: {fc.die}/{fc.dc}
                            </span>
                          {/each}
                        </div>
                      {/if}
                      {#if item.result.flatCheckFailed}
                        <span class="outcome fumble">{item.result.outcomeLabel ?? 'Провал чистой проверки'}</span>
                      {:else}
                        <span class="dim small">Бросок {item.result.total}</span>
                        {#if item.result.outcomeLabel}
                          <span class="outcome {OUTCOME_CLASS[item.result.outcome ?? ''] ?? ''}">{item.result.outcomeLabel}</span>
                        {/if}
                      {/if}
                      {#if doneDmg}
                        <span class="outcome good">✓ Урон: {doneDmg.total}</span>
                      {/if}
                    {:else}
                      <span class="outcome good">{item.result.total}</span>
                    {/if}
                  </div>
                  {#if item.result.kind === 'check' && item.result.critSpec}
                    {@const cs = item.result.critSpec}
                    <div class="crit-spec-card">
                      <div class="crit-spec-title">Критспека · {cs.groupLabel}</div>
                      <div class="crit-spec-text">{cs.description}</div>
                      {#if cs.execution}
                        <div class="crit-spec-exec" class:applied={cs.execution.applied}>
                          {cs.execution.applied ? '✓ ' : ''}{cs.execution.summary}
                        </div>
                      {/if}
                    </div>
                  {/if}
                  {#if item.result.kind === 'check' && !item.result.flatCheckFailed && (item.result.strike || item.result.spell?.hasDamage)}
                    {@const isHit = item.result.outcome === 'success' || item.result.outcome === 'criticalSuccess' || item.result.outcome === null}
                    {#if isHit}
                      <div class="res-dmg-btns">
                        <button type="button" class="mini" class:primary={item.result.outcome === 'success'} onclick={() => void rollFlow.rollDamage(item, false, itemKey)}>Урон</button>
                        <button type="button" class="mini crit-btn" class:primary={item.result.outcome === 'criticalSuccess'} onclick={() => void rollFlow.rollDamage(item, true, itemKey)}>Крит</button>
                      </div>
                    {:else if item.result.finisherFailureDamage}
                      <div class="res-dmg-btns">
                        <button type="button" class="mini" onclick={() => void rollFlow.rollFinisherFailureDamage(item.result as import('@lodge/core').CheckResult, itemKey)}>
                          {item.result.finisherFailureDamage.halve ? 'Половина точного урона' : 'Точный урон'}
                        </button>
                      </div>
                    {:else if item.result.outcome === 'failure' && item.result.spell?.halfOnFailure}
                      <div class="res-dmg-btns">
                        <button type="button" class="mini" onclick={() => void rollFlow.rollDamage(item, false, itemKey, true)}>
                          Половина урона (провал)
                        </button>
                      </div>
                    {/if}
                  {/if}
                  {#if item.canHeroReroll && !session.rerollUsed && item.result.kind === 'check' && (item.result.outcome === 'failure' || item.result.outcome === 'criticalFailure')}
                    <div class="res-reroll-inline">
                      {#if rerollPrompt === (item.targetId ?? '__single__')}
                        <input class="reroll-die" type="text" inputmode="numeric" placeholder="d20" bind:value={rerollDie} />
                        <button type="button" class="hero-btn small" disabled={session.busy} onclick={() => triggerHeroReroll(item.targetId)}>Перебросить</button>
                        <button type="button" class="mini" onclick={() => (rerollPrompt = null)}>✕</button>
                      {:else}
                        <button type="button" class="hero-btn small" disabled={session.busy} onclick={() => triggerHeroReroll(item.targetId)}>
                          ★ Перебросить очком героизма
                        </button>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/each}
            </div>
          {:else if res.result?.kind === 'check'}
            {@const chk = res.result}
            {#if chk.flatChecks?.length}
              <div class="flat-chips center">
                {#each chk.flatChecks as fc, fIdx (`${fc.id}:${fIdx}`)}
                  <span class="flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
                    {fc.passed ? '✓' : '✕'} Чистая ({fc.reason}{fc.targetName ? `, ${fc.targetName}` : ''}): <b>{fc.die}</b> / КС {fc.dc}
                  </span>
                {/each}
              </div>
            {/if}
            {#if chk.flatCheckFailed}
              <div class="big-total fumble">{chk.flatCheckFailed.die}</div>
              <div class="dim small">чистая проверка против КС {chk.flatCheckFailed.dc}</div>
              <div class="big-outcome fumble">{chk.outcomeLabel ?? 'Действие не удалось'}</div>
            {:else}
              <div class="big-total {OUTCOME_CLASS[chk.outcome ?? ''] ?? ''}">{chk.total}</div>
              <div class="dim small">
                кубик: {chk.die ?? '?'} {signed(chk.totalModifier)}
                {#if chk.dc && !preview.dcHidden} · против КС {chk.dc.value}{/if}
              </div>
              {#if chk.outcomeLabel}
                <div class="big-outcome {OUTCOME_CLASS[chk.outcome ?? ''] ?? ''}">{chk.outcomeLabel}</div>
              {/if}
            {/if}
            {#if chk.critSpec}
              {@const cs = chk.critSpec}
              <div class="crit-spec-card">
                <div class="crit-spec-title">Критическая специализация · {cs.groupLabel}</div>
                <div class="crit-spec-text">{cs.description}</div>
                {#if cs.execution}
                  <div class="crit-spec-exec" class:applied={cs.execution.applied}>
                    {cs.execution.applied ? '✓ ' : ''}{cs.execution.summary}
                  </div>
                {/if}
              </div>
            {/if}
            {#if !chk.flatCheckFailed && (chk.strike || chk.spell?.hasDamage || chk.spellstrike)}
              {@const isHit = chk.outcome === 'success' || chk.outcome === 'criticalSuccess' || chk.outcome === null}
              {#if chk.spellstrike}
                {@const ss = chk.spellstrike}
                {@const wDone = session.damageDone?.['weapon']}
                {@const sDone = session.damageDone?.['spell']}
                {#if wDone}
                  <div class="outcome good small">✓ Урон оружия: {wDone.total}{wDone.critical ? ' (крит.)' : ''}</div>
                {/if}
                {#if sDone}
                  <div class="outcome good small">✓ {ss.spellName}: {sDone.total}{sDone.critical ? ' (крит.)' : ''}</div>
                {/if}
                {#if isHit && chk.strike}
                  <div class="follow-btns">
                    <button type="button" class:primary={chk.outcome === 'success'} onclick={() => void rollFlow.rollDamage(null, false)}>Урон оружия</button>
                    <button type="button" class="crit-btn" class:primary={chk.outcome === 'criticalSuccess'} onclick={() => void rollFlow.rollDamage(null, true)}>Крит. оружия</button>
                  </div>
                {/if}
                {#if ss.kind === 'attack' && isHit && ss.hasDamage}
                  <div class="follow-btns">
                    <button type="button" class:primary={chk.outcome === 'success'} onclick={() => void rollFlow.rollSpellstrikeSpellDamage(false)}>Урон: {ss.spellName}</button>
                    <button type="button" class="crit-btn" class:primary={chk.outcome === 'criticalSuccess'} onclick={() => void rollFlow.rollSpellstrikeSpellDamage(true)}>Крит: {ss.spellName}</button>
                  </div>
                {:else if ss.kind === 'attack' && isHit && !ss.hasDamage && ss.spellUuid}
                  <div class="follow-btns">
                    <button type="button" onclick={() => void ui.openCard(ss.spellName, { uuid: ss.spellUuid! })}>Открыть: {ss.spellName}</button>
                  </div>
                {:else if ss.kind === 'save' && !ss.disrupted && ss.save}
                  <div class="follow-btns">
                    <button type="button" class="primary" onclick={() => rollFlow.openSpellstrikeSave()}>
                      Спасбросок: {ss.spellName} (КС {ss.save.dc}){ss.save.isArea ? ' · область' : ''}
                    </button>
                  </div>
                {/if}
              {:else if isHit}
                <div class="follow-btns">
                  <button type="button" class="primary" onclick={() => void rollFlow.rollDamage(null, false)}>Бросить урон</button>
                  <button type="button" class="crit-btn" onclick={() => void rollFlow.rollDamage(null, true)}>Критический урон</button>
                </div>
              {:else if chk.finisherFailureDamage}
                <div class="follow-btns">
                  <button type="button" class="primary" onclick={() => void rollFlow.rollFinisherFailureDamage(chk)}>
                    {chk.finisherFailureDamage.halve ? 'Половина точного урона' : 'Полный точный урон (провал)'}
                  </button>
                </div>
              {:else if chk.outcome === 'failure' && chk.spell?.halfOnFailure}
                <div class="follow-btns">
                  <button type="button" class="primary" onclick={() => void rollFlow.rollDamage(null, false, undefined, true)}>
                    Половина урона (провал)
                  </button>
                </div>
              {/if}
            {/if}
            {#if res.notes?.length}
              <div class="res-notes">
                {#each res.notes as line, idx (idx)}
                  <div class="dim small">{line}</div>
                {/each}
              </div>
            {:else if res.note}
              <div class="dim small">{res.note}</div>
            {/if}
            {#if chk.notes?.length}
              <div class="res-notes">
                {#each chk.notes as n, idx (idx)}
                  {#if n.uuid}
                    <button type="button" class="note-link-btn" onclick={() => n.uuid && void ui.openCard(n.title ?? 'Запись', { uuid: n.uuid })}>
                      {n.title ? `${n.title}: ` : ''}{n.text}
                    </button>
                  {:else}
                    <div class="dim small">{n.title ? `${n.title}: ` : ''}{n.text}</div>
                  {/if}
                {/each}
              </div>
            {/if}
            {#if res.overcharge?.spellView}
              <button
                type="button"
                class="primary overcharge-cast-btn"
                disabled={session.busy}
                onclick={() => void rollFlow.launchAfterOvercharge(session)}
              >
                {res.overcharge.destroyed ? 'Сотворить заклинание (палочка уничтожена)' : 'Сотворить заклинание'}
              </button>
            {/if}
            {#if res.craftPending}
              {@const pending = res.craftPending}
              {@const clampedDays = Math.max(1, Math.min(pending.maxExtraDays || 1, craftExtraDays))}
              {@const reducedCost = Math.max(pending.halfPriceCp, pending.batchPriceCp - pending.perDayCp * clampedDays)}
              <div class="craft-step2">
                <div class="small"><b>Подготовка:</b> {pending.setupDays} дн. · сырьё (50%): {formatCopper(pending.halfPriceCp)}</div>
                {#if pending.remainderCp > 0}
                  <div class="dim small">Остаток: {formatCopper(pending.remainderCp)} · скидка: {formatCopper(pending.perDayCp)}/день</div>
                {/if}
                <button
                  type="button"
                  class="primary"
                  disabled={session.busy}
                  onclick={() => void rollFlow.finishCraft(0)}
                >
                  Доплатить остаток сразу{pending.spendCoins ? ` (${formatCopper(pending.batchPriceCp)})` : ''} · {pending.setupDays} дн.
                </button>
                {#if pending.maxExtraDays > 0}
                  <div class="craft-days-row">
                    <label class="small">Доп. дни: <input type="number" min="1" max={pending.maxExtraDays} bind:value={craftExtraDays} /></label>
                    <button
                      type="button"
                      class="mini"
                      disabled={session.busy}
                      onclick={() => void rollFlow.finishCraft(clampedDays)}
                    >
                      Доработать ({pending.setupDays + clampedDays} дн.{pending.spendCoins ? ` · ${formatCopper(reducedCost)}` : ''})
                    </button>
                  </div>
                {/if}
              </div>
            {/if}
            {#if res.canHeroReroll && !session.rerollUsed && (chk.outcome === 'failure' || chk.outcome === 'criticalFailure')}
              {#if rerollPrompt === '__single__'}
                <div class="reroll-box">
                  <input class="reroll-die" type="text" inputmode="numeric" placeholder="d20 (пусто — авто)" bind:value={rerollDie} />
                  <button type="button" class="hero-btn" disabled={session.busy} onclick={() => triggerHeroReroll(null)}>Перебросить</button>
                  <button type="button" class="mini" onclick={() => (rerollPrompt = null)}>Отмена</button>
                </div>
              {:else}
                <button type="button" class="hero-btn" disabled={session.busy} onclick={() => triggerHeroReroll(null)}>
                  ★ Перебросить очком героизма
                </button>
              {/if}
            {/if}
          {:else if res.result?.kind === 'damage'}
            {@const dmg = res.result}
            {#if dmg.flatChecks?.length}
              <div class="flat-chips center">
                {#each dmg.flatChecks as fc, fIdx (`${fc.id}:${fIdx}`)}
                  <span class="flat-chip" class:flat-ok={fc.passed} class:flat-fail={!fc.passed}>
                    {fc.passed ? '✓' : '✕'} Чистая ({fc.reason}): <b>{fc.die}</b> / КС {fc.dc}
                  </span>
                {/each}
              </div>
            {/if}
            <div class="big-total good">{dmg.total}</div>
            <div class="dim">{dmg.formula}</div>
            <div class="dim small">
              {dmg.instances.map((i) => (i.persistent ? `${i.formula} ${i.label} (прод.)` : `${i.total} ${i.label}`)).join(' + ')}
            </div>
            {#if dmg.critSpec}
              {@const cs = dmg.critSpec}
              <div class="crit-spec-card">
                <div class="crit-spec-title">Критическая специализация · {cs.groupLabel}</div>
                <div class="crit-spec-text">{cs.description}</div>
              </div>
            {/if}
            {#if res.note}
              <div class="dim small">{res.note}</div>
            {/if}
          {:else if res.note}
            <div class="big-outcome good">{res.note}</div>
          {/if}
        </div>

        {#if res.multiResults && res.multiResults.length > 1 && res.notes?.length}
          <div class="res-notes">
            {#each res.notes as line, idx (idx)}
              <div class="dim small">{line}</div>
            {/each}
          </div>
        {/if}

        {#if session.error}<div class="err">{session.error}</div>{/if}

        <div class="actions">
          {#if session.parentSession}
            <button type="button" class="primary" onclick={() => rollFlow.backToParent()}>← К остальным целям</button>
          {:else}
            <button type="button" class="primary" onclick={() => rollFlow.cancel()}>Закрыть</button>
          {/if}
        </div>
      {:else}
        {#if preview.critSpec}
          <div class="crit-spec-card">
            <div class="crit-spec-title">Критическая специализация · {preview.critSpec.groupLabel}</div>
            <div class="crit-spec-text">{preview.critSpec.description}</div>
          </div>
        {/if}

        {#if preview.variants?.length && !preview.hideVariants}
          <div class="block">
            <span class="dim small">Вариант заклинания:</span>
            <div class="pills">
              {#each preview.variants as v (v.id)}
                {@const extraLabel = v.actions ? v.label.replace(/^[123]\s*действ\.?\s*/i, '').replace(/^\((.+)\)$/, '$1').trim() : v.label}
                <button
                  type="button"
                  class="pill"
                  class:on={activeVariant?.id === v.id}
                  disabled={session.busy || session.switchingVariant}
                  onclick={() => {
                    chosenRayCount = Math.max(1, Math.min(v.maxTargets ?? 3, v.actions ?? v.maxTargets ?? 1));
                    void rollFlow.switchVariant(v.id);
                  }}
                >
                  {#if v.actions}<span class="glyph">{v.actions}</span>{/if}{#if extraLabel}<span>{extraLabel}</span>{/if}{v.formula ? ` · ${v.formula}` : ''}{v.maxTargets ? ` · до ${v.maxTargets} ц.` : ''}
                </button>
              {/each}
            </div>
            {#if tooManyTargets}
              <div class="warn small">Выбрано {multiTargets.length} целей, а этот вариант рассчитан максимум на {effectiveMaxTargets}</div>
            {/if}
            {#if canPickRays}
              <div class="pills" style="margin-top:4px; align-items:center">
                <span class="dim small">Лучей / целей:</span>
                {#each Array.from({ length: effectiveMaxTargets ?? 1 }, (_, i) => i + 1) as cnt (cnt)}
                  <button type="button" class="pill" class:on={chosenRayCount === cnt} onclick={() => (chosenRayCount = cnt)}>{cnt}</button>
                {/each}
              </div>
            {/if}
          </div>
        {:else if tooManyTargets || canPickRays}
          <div class="block">
            {#if tooManyTargets}
              <div class="warn small">Выбрано {multiTargets.length} целей, а это заклинание рассчитано максимум на {effectiveMaxTargets}</div>
            {/if}
            {#if canPickRays}
              <div class="pills" style="align-items:center">
                <span class="dim small">Лучей / целей:</span>
                {#each Array.from({ length: effectiveMaxTargets ?? 1 }, (_, i) => i + 1) as cnt (cnt)}
                  <button type="button" class="pill" class:on={chosenRayCount === cnt} onclick={() => (chosenRayCount = cnt)}>{cnt}</button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if shardMode && shardDist}
          <div class="block shard-box">
            <div class="shard-head">
              <span class="dim small">Распределение стрел: <b>{shardAssigned} из {shardTotal}</b></span>
              {#if shardTotal - shardAssigned > 0}
                <span class="warn small">осталось {shardTotal - shardAssigned}</span>
              {/if}
            </div>
            {#each multiTargets as target (target.id)}
              {@const cnt = shardAlloc[target.id] ?? 0}
              <div class="shard-row">
                <span class="tname">{target.name}</span>
                <div class="shard-ctrl">
                  <button type="button" class="shard-btn" disabled={cnt <= 0} onclick={() => adjustShard(target.id, -1)}>−</button>
                  <span class="shard-cnt">{cnt}</span>
                  <button type="button" class="shard-btn" disabled={shardAssigned >= shardTotal} onclick={() => adjustShard(target.id, 1)}>+</button>
                </div>
                <span class="shard-formula dim small">{cnt > 0 ? `${cnt}d${shardDist.diceFaces}+${cnt * shardDist.flatPerShard}` : '—'}</span>
              </div>
            {/each}
          </div>
        {/if}

        {#if preview.performVariants?.length}
          <div class="block">
            <span class="dim small">Вид выступления:</span>
            <div class="pills">
              {#each preview.performVariants as pv (pv.slug)}
                <button
                  type="button"
                  class="pill"
                  class:on={chosenPerformVariant === pv.slug}
                  onclick={() => (chosenPerformVariant = pv.slug)}
                >
                  {pv.label}{#if pv.virtuosic} ★{/if}
                </button>
              {/each}
            </div>
          </div>
        {/if}

        {#if preview.treatWoundsTiers?.length}
          <div class="block">
            <span class="dim small">Сложность лечения:</span>
            <div class="pills">
              {#each preview.treatWoundsTiers as tier (tier.dc)}
                <button
                  type="button"
                  class="pill"
                  class:on={Number(dcInput) === tier.dc}
                  disabled={!tier.allowed}
                  title={tier.reason ?? tier.label}
                  onclick={() => (dcInput = String(tier.dc))}
                >
                  {tier.label}
                </button>
              {/each}
            </div>
          </div>
        {/if}

        {#if preview.medicineImmunity}
          <div class="immunity-box">
            <div class="immunity-head">
              ⚠ Иммунитет к {preview.medicineImmunity.kind === 'battle-medicine' ? 'боевой медицине' : 'лечению ран'}: {preview.medicineImmunity.targetName} (осталось {preview.medicineImmunity.remaining})
            </div>
            {#if preview.medicineImmunity.medicBypassAvailable}
              <label class="immunity-check">
                <input type="checkbox" bind:checked={useMedicBypass} />
                <span>Обойти иммунитет (Посвящение врача)</span>
              </label>
            {:else if preview.medicineImmunity.medicBypassUsed}
              <div class="dim small">
                Обход «Посвящения врача» уже использован{preview.medicineImmunity.medicBypassCooldown ? ` (восстановится через ${preview.medicineImmunity.medicBypassCooldown})` : ''}.
              </div>
            {/if}
            {#if !useMedicBypass}
              <label class="immunity-check">
                <input type="checkbox" bind:checked={ignoreImmunity} />
                <span>Всё равно применить (если время не перематывали)</span>
              </label>
            {/if}
          </div>
        {/if}

        {#if preview.actionImmunity}
          <div class="immunity-box">
            <div class="immunity-head">
              ⚠ Иммунитет к действию «{preview.actionImmunity.kind === 'demoralize' ? 'Деморализация' : preview.actionImmunity.kind}»: {preview.actionImmunity.targetName} (осталось {preview.actionImmunity.remaining})
            </div>
            <label class="immunity-check">
              <input type="checkbox" bind:checked={ignoreActionImmunity} />
              <span>Всё равно применить (игнорировать иммунитет)</span>
            </label>
          </div>
        {/if}

        {#if preview.diversionAlertness}
          <div class="immunity-box">
            <div class="immunity-head">
              ⚠ Цель насторожена (+4 к КС Внимательности): {preview.diversionAlertness.targetName} (осталось {preview.diversionAlertness.remaining})
            </div>
          </div>
        {/if}

        {#if repairTargets?.length}
          <div class="block">
            <span class="dim small">Щит для починки:</span>
            <select
              class="rk-select"
              bind:value={repairItemId}
              onchange={() => {
                const picked = repairTargets.find((s) => s.itemId === repairItemId);
                if (picked && !preview.dcHidden) dcInput = String(picked.dc);
              }}
            >
              {#each repairTargets as sh (sh.itemId)}
                <option value={sh.itemId}>{sh.name} (ПЗ {sh.hp}/{sh.maxHp} · КС {sh.dc})</option>
              {/each}
            </select>
          </div>
        {/if}

        {#if aidStats?.length}
          <div class="block">
            <span class="dim small">Навык или характеристика для «Помощи»:</span>
            {#if aidStats.length > 8}
              <input class="rk-search" type="search" placeholder="Поиск навыка или Знаний…" bind:value={aidSearch} />
            {/if}
            <select class="rk-select" bind:value={aidStat}>
              {#each aidFilteredStats as sk (sk.slug)}
                <option value={sk.slug}>{sk.slug.endsWith('-lore') ? '★ ' : ''}{sk.label} ({signed(sk.mod)})</option>
              {/each}
            </select>
          </div>
        {/if}

        {#if preview.showMapPicker}
          <div class="block">
            <span class="dim small">Штраф за множественную атаку (без автосдвига):</span>
            <div class="pills">
              <button type="button" class="pill" class:on={chosenMap === 0} onclick={() => (chosenMap = 0)}>Без ШМА</button>
              <button type="button" class="pill" class:on={chosenMap === 1} onclick={() => (chosenMap = 1)}>2-я (−5)</button>
              <button type="button" class="pill" class:on={chosenMap === 2} onclick={() => (chosenMap = 2)}>3-я (−10)</button>
            </div>
          </div>
        {/if}

        {#if rkOptions}
          <div class="block">
            <span class="dim small">Навык для «Вспомнить знания»:</span>
            {#if rkOptions.hasTarget}
              <div class="pills">
                <button type="button" class="pill" class:on={rkMode === 'auto'} onclick={() => (rkMode = 'auto')}>
                  Авто (лучший подходящий навык)
                </button>
                <button type="button" class="pill" class:on={rkMode === 'manual'} onclick={() => (rkMode = 'manual')}>
                  Выбрать навык / Знания
                </button>
              </div>
            {/if}
            {#if !rkOptions.hasTarget || rkMode === 'manual'}
              <input class="rk-search" type="search" placeholder="Поиск навыка или Знаний…" bind:value={rkSearch} />
              <select class="rk-select" bind:value={rkSkill}>
                {#each rkFilteredSkills as sk (sk.slug)}
                  <option value={sk.slug}>{sk.slug.endsWith('-lore') ? '★ ' : ''}{sk.label} ({signed(sk.mod)})</option>
                {/each}
              </select>
            {/if}
          </div>
        {/if}

        {#if flatChecks.length}
          <div class="flat-checks">
            <div class="flat-checks-title">Чистые проверки перед действием (d20)</div>
            {#each flatChecks as fc (fc.id)}
              {@const on = flatEnabled[fc.id] !== false}
              <div class="flat-row" class:off={!on}>
                <label class="flat-label">
                  <input
                    type="checkbox"
                    checked={on}
                    onchange={(e) => (flatEnabled = { ...flatEnabled, [fc.id]: e.currentTarget.checked })}
                  />
                  <span><b>КС {fc.dc}</b> · {fc.reason}{#if fc.targetName} <span class="dim">({fc.targetName})</span>{/if}</span>
                </label>
                <input
                  class="flat-die"
                  type="number"
                  inputmode="numeric"
                  placeholder="d20"
                  disabled={!on}
                  value={flatDice[fc.id] ?? ''}
                  oninput={(e) => (flatDice = { ...flatDice, [fc.id]: e.currentTarget.value })}
                />
              </div>
            {/each}
          </div>
        {/if}

        {#if preview.secret}
          <div class="secret-box">
            🔒 Скрытая проверка: результат будет виден только Ведущему.
          </div>
        {:else if !flatOnly && !recipientOnly}
          <div class="dice-box">
            <div class="dice-head">
              {#if totalMod !== null}<span class="mod-total">Модификатор {signed(totalMod)}</span>{:else if preview.formula}<span class="mod-total">{preview.formula}</span>{/if}
              {#if isCheck && !preview.dcHidden}
                <label class="dc-field">КС <input type="text" inputmode="numeric" placeholder="нет" bind:value={dcInput} /></label>
              {/if}
            </div>

            <div class="dim small">Выпало на кубике (пусто — бросит программа):</div>
            {#if effectiveMultiTargets.length}
              <div class="multi-dice">
                {#each effectiveMultiTargets as target (target.id)}
                  {@const tSlots = slotsForTarget(target.id)}
                  <div class="multi-row">
                    <span class="tname">{target.name}{#if shardMode} ({shardAlloc[target.id] ?? 0} сн.){/if}</span>
                    <div class="die-inputs">
                      {#each tSlots as slot, idx (idx)}
                        <input
                          class="die"
                          type="number"
                          inputmode="numeric"
                          placeholder={slot.label}
                          value={perTargetDice[target.id]?.[idx] ?? ''}
                          oninput={(e) => setTargetDie(target.id, idx, e.currentTarget.value)}
                        />
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>
            {:else}
              <div class="die-inputs">
                {#each slots as slot, idx (idx)}
                  <input
                    class="die big"
                    type="number"
                    inputmode="numeric"
                    placeholder={slot.label}
                    bind:value={dice[idx]}
                  />
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        {#if preview.ammoWarning}
          <div class="ammo-warn-banner">⚠ {preview.ammoWarning}</div>
        {/if}

        {#if preview.recipientOptions && preview.recipientOptions.length > 1}
          <div class="recipient-picker">
            <div class="dim small">Кому применить:</div>
            <div class="recipient-chips">
              {#each preview.recipientOptions as opt (opt.id)}
                <button
                  type="button"
                  class="rec-chip"
                  class:on={recipientId === opt.id}
                  onclick={() => (recipientId = opt.id)}
                >{opt.name}</button>
              {/each}
            </div>
          </div>
        {/if}

        {#if preview.canSpendSlot}
          <label class="spend">
            <input type="checkbox" bind:checked={spendSlot} />
            <span>Потратить ячейку / очко фокусировки</span>
          </label>
        {/if}

        {#if !hideMods}
          <button type="button" class="mods-toggle" onclick={() => (modsOpen = !modsOpen)}>
            {modsOpen ? '▾ Скрыть модификаторы' : '▸ Модификаторы и свои поправки'}
            {#if twice !== false || extra.length || Object.keys(toggled).length}<span class="mods-dot">· изм.</span>{/if}
          </button>
          {#if modsOpen}
            <div class="mods">
              {#if isCheck && !preview.secret}
                <div class="twice-row">
                  <select bind:value={twice}>
                    <option value={false}>Один кубик d20</option>
                    <option value="keep-higher">Удача (больший из 2)</option>
                    <option value="keep-lower">Неудача (меньший из 2)</option>
                  </select>
                </div>
              {/if}
              {#each preview.modifiers as mod, i (i)}
                <label class="mod" class:off={!isOn(i, mod.enabled)}>
                  <input type="checkbox" checked={isOn(i, mod.enabled)} disabled={mod.type === 'base'} onchange={(e) => (toggled = { ...toggled, [i]: e.currentTarget.checked })} />
                  <span class="mlabel">{mod.label}</span>
                  <span class="mval">{mod.dice ?? (mod.value ? signed(mod.value) : '')}</span>
                </label>
              {/each}
              {#each extra as ex, i (i)}
                <div class="mod">
                  <button type="button" class="mini" onclick={() => (extra = extra.filter((_, j) => j !== i))}>×</button>
                  <span class="mlabel">{ex.label}</span>
                  <span class="mval">{signed(ex.value)}</span>
                </div>
              {/each}
              <div class="add-extra">
                <input type="text" placeholder="Поправка" bind:value={extraLabel} />
                <input class="num" type="text" inputmode="numeric" placeholder="+2" bind:value={extraValue} />
                <button type="button" onclick={addExtra}>+</button>
              </div>
            </div>
          {/if}
        {/if}

        {#if session.error}<div class="err">{session.error}</div>{/if}

        {#if session.specialKind === 'drug-activation'}
          <button
            type="button"
            class="voluntary-fail-btn"
            disabled={session.busy}
            onclick={() => void rollFlow.submit({ dice: [], voluntaryFail: true })}
          >
            Провалить добровольно (Стадия 1)
          </button>
        {/if}

        <div class="actions">
          <button type="button" disabled={session.busy} onclick={() => rollFlow.cancel()}>{session.parentSession ? '← Назад' : 'Отмена'}</button>
          <button type="button" class="primary" disabled={session.busy || session.switchingVariant || tooManyTargets || shardMismatch || immunityBlocked} onclick={submit}>
            {session.busy || session.switchingVariant ? 'Считаю…' : recipientOnly ? 'Применить' : preview.secret ? '🔒 Бросить втайне' : flatOnly ? '🎲 Проверить' : '🎲 Бросить'}
          </button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 95;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding: 0;
    background: rgba(0, 0, 0, 0.7);
  }

  .dialog {
    width: min(560px, 100%);
    max-height: 90vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    border-radius: 16px 16px 0 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.75);
  }

  .gm-banner {
    padding: 8px 10px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--gold) 18%, var(--bg));
    border: 1px solid var(--gold);
    color: var(--gold-bright);
    font-size: 13px;
    font-weight: 600;
  }

  .crit-spec-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    border-radius: 8px;
    border-left: 3px solid var(--gold);
    background: color-mix(in srgb, var(--gold) 11%, var(--bg));
    text-align: left;
  }

  .crit-spec-title {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--gold-bright);
  }

  .crit-spec-text {
    font-size: 12.5px;
    line-height: 1.38;
    color: var(--text);
  }

  .crit-spec-exec {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--text-dim);
    padding-top: 2px;
  }

  .crit-spec-exec.applied {
    color: var(--hp-good);
  }

  h3 {
    margin: 0;
    font-size: 18px;
  }

  .block,
  .dice-box,
  .result-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 10px;
    border-radius: 10px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .pills {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    min-height: 34px;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text-soft);
    font-size: 13px;
  }

  .pill .glyph {
    font-family: 'Pathfinder2eActions', var(--font-body);
    font-size: 14px;
    line-height: 1;
  }

  .pill.on {
    border-color: var(--gold);
    background: color-mix(in srgb, var(--gold) 18%, var(--bg));
    color: var(--gold-bright);
    font-weight: 600;
  }

  .dice-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .mod-total {
    font-size: 16px;
    font-weight: 700;
    color: var(--gold-bright);
  }

  .dc-field {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
  }

  .dc-field input {
    width: 64px;
    padding: 5px 8px;
    font-size: 15px;
  }

  .twice-row select {
    width: 100%;
    padding: 6px 8px;
    font-size: 14px;
  }

  .die-inputs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .die {
    width: 82px;
    min-height: 44px;
    text-align: center;
    font-size: 18px;
    font-weight: 600;
    border-radius: 8px;
  }

  .die.big {
    flex: 1;
    min-width: 110px;
  }

  .die::placeholder {
    font-size: 11px;
    font-weight: 400;
  }

  .mods-dot {
    color: var(--gold-bright);
    font-weight: 600;
    font-size: 12px;
    margin-left: 4px;
  }

  .reroll-box,
  .res-reroll-inline {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-top: 4px;
    flex-wrap: wrap;
  }

  .reroll-die {
    width: 90px;
    padding: 6px 8px;
    text-align: center;
    border-radius: 8px;
    font-size: 14px;
  }

  .multi-dice {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .multi-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .tname {
    font-size: 14px;
    flex: 1;
    min-width: 0;
  }

  .spend {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
  }

  .ammo-warn-banner {
    padding: 7px 10px;
    border-radius: 8px;
    border: 1px solid rgba(220, 160, 60, 0.55);
    background: rgba(220, 160, 60, 0.14);
    color: #f3c86b;
    font-size: 12.5px;
  }

  .recipient-picker {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .recipient-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .rec-chip {
    min-height: 34px;
    padding: 5px 10px;
    border-radius: 999px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
    font-size: 12.5px;
  }

  .voluntary-fail-btn {
    width: 100%;
    min-height: 40px;
    padding: 8px 12px;
    border-radius: 10px;
    border: 1px solid var(--warn);
    background: rgba(196, 138, 44, 0.14);
    color: var(--warn);
    font-size: 13.5px;
    font-weight: 600;
  }

  .overcharge-cast-btn {
    width: 100%;
    min-height: 42px;
    padding: 8px 12px;
    border-radius: 10px;
    font-size: 14px;
    font-weight: 700;
  }

  .note-link-btn {
    padding: 2px 4px;
    border: none;
    background: transparent;
    color: var(--gold-bright);
    text-decoration: underline;
    font-size: 12.5px;
    text-align: left;
  }

  .rec-chip.on {
    border-color: var(--gold);
    background: rgba(209, 176, 102, 0.2);
  }

  .secret-box {
    padding: 12px;
    border-radius: 10px;
    background: color-mix(in srgb, var(--gold) 10%, var(--bg));
    border: 1px dashed var(--gold-dim);
    text-align: center;
    font-size: 14px;
  }

  .mods-toggle {
    background: transparent;
    border: none;
    color: var(--text-dim);
    text-align: left;
    padding: 2px 0;
    font-size: 13px;
  }

  .mods {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px;
    border-radius: 8px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    max-height: 180px;
    overflow-y: auto;
  }

  .mod {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .mod.off {
    opacity: 0.5;
    text-decoration: line-through;
  }

  .mlabel {
    flex: 1;
  }

  .mval {
    color: var(--gold-bright);
    font-weight: 600;
  }

  .add-extra {
    display: flex;
    gap: 6px;
    margin-top: 4px;
  }

  .add-extra input {
    flex: 1;
    min-width: 0;
    padding: 4px 8px;
  }

  .add-extra .num {
    flex: none;
    width: 60px;
  }

  .result-card {
    align-items: center;
    text-align: center;
  }

  .big-total {
    font-size: 36px;
    font-weight: 800;
    line-height: 1.1;
  }

  .big-outcome {
    font-size: 16px;
    font-weight: 700;
  }

  .crit { color: #ffd470; }
  .good { color: #6cd97e; }
  .bad { color: #f08866; }
  .fumble { color: #ff5959; }

  .follow-btns {
    display: flex;
    gap: 8px;
    width: 100%;
    margin-top: 4px;
  }

  .follow-btns button {
    flex: 1;
    min-height: 40px;
  }

  .hero-btn {
    width: 100%;
    min-height: 40px;
    border-radius: 8px;
    border: 1px solid var(--gold);
    background: color-mix(in srgb, var(--gold) 20%, var(--bg));
    color: var(--gold-bright);
    font-weight: 700;
  }

  .multi-res {
    width: 100%;
    display: flex;
    flex-direction: column;
    gap: 6px;
    text-align: left;
  }

  .res-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--bg-raised);
    border: 1px solid var(--line);
  }

  .res-who {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .res-dmg-btns {
    display: flex;
    gap: 4px;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .actions button {
    flex: 1;
    min-height: 44px;
    border-radius: 10px;
    font-size: 15px;
    font-weight: 600;
  }

  .primary {
    background: var(--gold);
    color: #16120c;
    border: none;
  }

  .crit-btn {
    border-color: var(--gold-dim);
    color: var(--gold-bright);
  }

  .warn {
    color: var(--warn);
  }

  .immunity-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    font-size: 13px;
    background: rgba(196, 138, 44, 0.14);
    border: 1px solid var(--warn);
    border-radius: 10px;
  }

  .immunity-head {
    color: var(--warn);
    font-weight: 500;
  }

  .immunity-check {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .err {
    color: #ff6b6b;
    font-size: 13px;
  }

  .res-notes {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: 4px;
  }

  .craft-step2 {
    margin-top: 8px;
    padding: 10px;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    background: var(--bg);
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;
  }

  .craft-days-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .craft-days-row input {
    width: 58px;
    padding: 4px 6px;
  }

  .shard-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .shard-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 2px 0;
  }

  .shard-row .tname {
    flex: 1;
    min-width: 0;
  }

  .shard-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .shard-btn {
    width: 30px;
    height: 30px;
    padding: 0;
    border-radius: 7px;
    border: 1px solid var(--line-strong);
    background: var(--bg-raised);
    color: var(--text);
    font-size: 16px;
    font-weight: 700;
    line-height: 1;
  }

  .shard-cnt {
    min-width: 20px;
    text-align: center;
    font-weight: 700;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .shard-formula {
    min-width: 54px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .flat-checks {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 10px;
    border: 1px solid var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg));
  }

  .flat-checks-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--gold-bright);
  }

  .flat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13.5px;
  }

  .flat-row.off {
    opacity: 0.55;
  }

  .flat-label {
    display: flex;
    align-items: center;
    gap: 8px;
    flex: 1;
    min-width: 0;
  }

  .flat-die {
    width: 64px;
    min-height: 34px;
    padding: 4px 6px;
    text-align: center;
    font-size: 14px;
    border-radius: 7px;
  }

  .flat-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    width: 100%;
  }

  .flat-chips.center {
    justify-content: center;
  }

  .flat-chip {
    padding: 2px 7px;
    border-radius: 6px;
    border: 1px solid var(--line-strong);
    font-size: 12px;
    background: var(--bg-raised);
  }

  .flat-chip.flat-ok {
    border-color: #6cd97e;
    color: #6cd97e;
  }

  .flat-chip.flat-fail {
    border-color: #ff5959;
    color: #ff5959;
  }
</style>
