<script lang="ts">
  import type { RollInput, RollPreview } from '../../shared/types';

  /**
   * Окно броска: из чего складывается бросок, поле для числа с настоящего кубика, свои поправки.
   * Пустое поле кубика — бросает программа. У урона — одно поле на сумму кубиков каждого вида:
   * ввёл «11» для 2d6 — программа сама разложит на кубики 6 и 5.
   */
  interface Props {
    preview: RollPreview;
    onswitchvariant?: (variantId: string) => Promise<RollPreview | null>;
    onroll: (input: RollInput) => void;
    oncancel: () => void;
  }

  let { preview: propPreview, onswitchvariant, onroll, oncancel }: Props = $props();

  let activePreview = $state<RollPreview | null>(null);
  const preview = $derived(activePreview ?? propPreview);
  let switchingVariant = $state(false);
  let switchSeq = 0;

  /** Строки, которые Ведущий переключил: индекс строки → включена ли теперь. */
  let toggled = $state<Record<number, boolean>>({});
  let dice = $state<string[]>([]);
  let twice = $state<'keep-higher' | 'keep-lower' | false>(false);
  let dc = $state('');
  let extra = $state<{ label: string; value: number; type: string }[]>([]);
  let extraLabel = $state('');
  let extraValue = $state('');
  let extraType = $state('circumstance');
  let first = $state<HTMLInputElement | null>(null);
  /** Учитывать ли малое укрытие цели : сняли галочку — КС на 1 меньше. */
  let useCover = $state(true);
  let chosenMap = $state<0 | 1 | 2>(0);
  let chosenVariantId = $state<string | null>(null);
  let chosenPerformVariant = $state<string | null>(null);
  let chosenRayCount = $state<number>(1);
  let shardAlloc = $state<Record<string, number>>({});
  let spendSlot = $state(false);
  let useMedicBypass = $state(false);
  let ignoreImmunity = $state(false);
  let perTargetDice = $state<Record<string, string[]>>({});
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

  // Новое окно — чистые поля.
  $effect(() => {
    const next = propPreview;
    activePreview = null;
    switchingVariant = false;
    toggled = {};
    dice = [];
    perTargetDice = {};
    twice = next.rollTwice;
    dc = next.dc === null ? '' : String(next.dc);
    extra = [];
    useCover = true;
    chosenMap = next.map ?? 0;
    const initVar =
      (next.selectedVariantId ? next.variants?.find((v) => v.id === next.selectedVariantId) : null) ??
      next.variants?.[0] ??
      null;
    chosenVariantId = initVar?.id ?? null;
    chosenPerformVariant = next.selectedPerformVariant ?? null;
    chosenRayCount = initVar?.actions ?? initVar?.maxTargets ?? next.maxTargets ?? 1;
    spendSlot = next.spendSlot ?? false;
    useMedicBypass = Boolean(next.medicineImmunity?.medicBypassAvailable);
    ignoreImmunity = false;
    ignoreActionImmunity = false;
    flatEnabled = Object.fromEntries((next.flatChecks ?? []).map((fc) => [fc.id, true]));
    flatDice = {};
    rkMode = next.recallKnowledgeOptions?.mode ?? 'auto';
    rkSkill = next.recallKnowledgeOptions?.skills[0]?.slug ?? '';
    rkSearch = '';
    aidStat = next.selectedAidStatistic ?? next.aidStatistics?.[0]?.slug ?? '';
    aidSearch = '';
    repairItemId = next.selectedRepairItemId ?? next.repairTargets?.[0]?.itemId ?? '';
    recipientId = next.selectedRecipientId ?? next.recipientOptions?.[0]?.id ?? '';
    queueMicrotask(() => first?.focus());
  });

  const isCheck = $derived(preview.kind === 'check');
  const flatChecks = $derived(preview.flatChecks ?? []);
  const rkOptions = $derived(preview.recallKnowledgeOptions ?? null);
  const rkFilteredSkills = $derived.by(() => {
    if (!rkOptions) return [];
    const q = rkSearch.trim().toLowerCase();
    return q ? rkOptions.skills.filter((s) => s.label.toLowerCase().includes(q)) : rkOptions.skills;
  });
  const aidStats = $derived(preview.aidStatistics ?? null);
  const aidFilteredStats = $derived.by(() => {
    if (!aidStats) return [];
    const q = aidSearch.trim().toLowerCase();
    return q ? aidStats.filter((s) => s.label.toLowerCase().includes(q)) : aidStats;
  });
  const aidDelta = $derived.by(() => {
    if (!aidStats || !aidStat) return 0;
    const initSlug = preview.selectedAidStatistic ?? aidStats[0]?.slug;
    const initMod = aidStats.find((s) => s.slug === initSlug)?.mod;
    const pickedMod = aidStats.find((s) => s.slug === aidStat)?.mod;
    return initMod !== undefined && pickedMod !== undefined ? pickedMod - initMod : 0;
  });
  const repairTargets = $derived(preview.repairTargets ?? null);
  const flatOnly = $derived(preview.dice.length === 0 && flatChecks.length > 0 && preview.modifiers.length === 0 && preview.total === null);
  const multiTargets = $derived((preview.targets?.length ?? 0) > 1 ? preview.targets! : []);
  const activeVariant = $derived(
    preview.variants?.length
      ? (preview.variants.find((v) => v.id === chosenVariantId) ?? preview.variants[0]!)
      : null,
  );
  const shardDist = $derived(preview.shardDistribution ?? null);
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

  const effectiveMaxTargets = $derived(activeVariant?.maxTargets ?? preview.maxTargets ?? null);
  const canPickRays = $derived(
    Boolean(
      isCheck &&
        effectiveMaxTargets &&
        effectiveMaxTargets > 1 &&
        (preview.targets?.length ?? 0) === 0 &&
        !preview.target,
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
      (preview.medicineImmunity && !useMedicBypass && !ignoreImmunity) ||
      (preview.actionImmunity && !ignoreActionImmunity),
    ),
  );

  async function selectVariant(variantId: string): Promise<void> {
    chosenVariantId = variantId;
    const picked = preview.variants?.find((v) => v.id === variantId);
    if (picked) {
      chosenRayCount = Math.max(1, Math.min(picked.maxTargets ?? 3, picked.actions ?? picked.maxTargets ?? 1));
    }
    if (!onswitchvariant) return;
    const seq = ++switchSeq;
    switchingVariant = true;
    try {
      const updated = await onswitchvariant(variantId);
      if (seq !== switchSeq || !updated) return;
      const oldSig = preview.dice.map((d) => `${d.number}d${d.faces}`).join(',');
      const newSig = updated.dice.map((d) => `${d.number}d${d.faces}`).join(',');
      activePreview = { ...updated, selectedVariantId: variantId };
      if (oldSig !== newSig) {
        dice = [];
        perTargetDice = {};
      }
    } finally {
      if (seq === switchSeq) switchingVariant = false;
    }
  }
  const mapDelta = $derived(preview.showMapPicker ? (chosenMap - (preview.map ?? 0)) * -5 : 0);

  const situation = $derived(preview.situation ?? null);

  function toggleCover(on: boolean): void {
    useCover = on;
    const value = Number(dc);
    if (dc.trim() !== '' && Number.isFinite(value)) dc = String(value + (on ? 1 : -1));
  }

  const isOn = (index: number, enabled: boolean): boolean => toggled[index] ?? enabled;
  const isDiceGroupOn = (slug?: string | null, fallback = true): boolean => {
    if (!slug) return fallback;
    const index = preview.modifiers.findIndex((modifier) => modifier.type === 'dice' && modifier.slug === slug);
    return index >= 0 ? isOn(index, preview.modifiers[index]!.enabled) : fallback;
  };
  /** Поля для кубиков: у проверки — один или два d20, у урона — по полю на сумму каждой активной группы кубиков формулы. */
  const slots = $derived(
    isCheck
      ? Array.from({ length: twice ? 2 : 1 }, () => ({ faces: 20, count: 1, label: 'd20' }))
      : preview.dice
          .filter((group) => isDiceGroupOn(group.slug, group.enabled !== false))
          .map((group) => ({ faces: group.faces, count: group.number, label: `${group.number}d${group.faces}${group.label ? ` ${group.label}` : ''}` })),
  );
  const total = $derived(
    preview.total === null
      ? null
      : preview.total +
          mapDelta +
          aidDelta +
          preview.modifiers.reduce((sum, modifier, index) => {
            const now = isOn(index, modifier.enabled);
            return sum + (now === modifier.enabled ? 0 : now ? modifier.value : -modifier.value);
          }, 0) +
          extra.reduce((sum, item) => sum + item.value, 0),
  );
  const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);
  const TYPES: Record<string, string> = { circumstance: 'обстоятельства', status: 'состояния', item: 'предмета', untyped: 'без типа' };

  function setTargetDie(targetId: string, index: number, value: string): void {
    const arr = [...(perTargetDice[targetId] ?? [])];
    arr[index] = value;
    perTargetDice = { ...perTargetDice, [targetId]: arr };
  }

  function addExtra(): void {
    const value = Math.trunc(Number(extraValue.replace(',', '.').replace('−', '-')));
    if (!value) return;
    extra = [...extra, { label: extraLabel.trim() || 'Своя поправка', value, type: extraType }];
    extraLabel = '';
    extraValue = '';
  }

  /** Сумма группы кубиков → отдельные кубики: 11 на 2d6 → 6 и 5. null — сумма не подходит к этим кубикам. */
  function split(sum: number, count: number, faces: number): number[] | null {
    if (!Number.isFinite(sum) || sum < count || sum > count * faces) return null;
    const base = Math.floor(sum / count);
    let rest = sum - base * count;
    return Array.from({ length: count }, () => (rest-- > 0 ? base + 1 : base));
  }

  function slotsForTarget(targetId: string): { faces: number; count: number; label: string }[] {
    if (shardMode && shardDist) {
      const cnt = shardAlloc[targetId] ?? 0;
      return cnt > 0 ? [{ faces: shardDist.diceFaces, count: cnt, label: `${cnt}d${shardDist.diceFaces}` }] : [];
    }
    return slots;
  }

  function roll(): void {
    const input: RollInput = {
      dice: [],
      disabled: preview.modifiers.filter((modifier, index) => modifier.enabled && toggled[index] === false).map((modifier) => modifier.slug),
      enabled: preview.modifiers.filter((modifier, index) => !modifier.enabled && toggled[index] === true).map((modifier) => modifier.slug),
      // Простая копия: объекты состояния экрана через границу окна не проходят.
      extra: extra.map((item) => ({ label: item.label, value: item.value, type: item.type })),
    };
    if (shardMode) {
      input.shardAllocation = { ...shardAlloc };
    }
    if (effectiveMultiTargets.length) {
      const mapDice: Record<string, number[]> = {};
      for (const target of effectiveMultiTargets) {
        const raw = perTargetDice[target.id] ?? [];
        const tSlots = slotsForTarget(target.id);
        const parts = tSlots.map((slot, index) => split(Math.trunc(Number(raw[index] ?? '')), slot.count, slot.faces));
        if (parts.length && parts.every((part) => part !== null)) {
          mapDice[target.id] = parts.flatMap((part) => part ?? []);
        }
      }
      input.perTargetDice = mapDice;
      const firstDice = mapDice[effectiveMultiTargets[0]!.id];
      if (firstDice) input.dice = firstDice;
    } else {
      const parts = slots.map((slot, index) => split(Math.trunc(Number(dice[index] ?? '')), slot.count, slot.faces));
      const complete = parts.every((part) => part !== null);
      input.dice = complete ? parts.flatMap((part) => part ?? []) : [];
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
    if (preview.medicineImmunity) {
      if (useMedicBypass) input.useMedicBypass = true;
      if (ignoreImmunity) input.ignoreImmunity = true;
    }
    if (preview.actionImmunity && ignoreActionImmunity) {
      input.ignoreImmunity = true;
    }
    if (aidStats?.length && aidStat) {
      input.aidStatistic = aidStat;
    }
    if (repairTargets?.length && repairItemId) {
      input.repairItemId = repairItemId;
    }
    if (preview.recipientOptions?.length && recipientId) {
      input.recipientId = recipientId;
    }
    if (isCheck) {
      input.rollTwice = twice;
      const value = Number(dc);
      if (dc.trim() !== '' && Number.isFinite(value)) input.dc = Math.trunc(value);
    }
    if (flatChecks.length) {
      const map: NonNullable<RollInput['flatChecks']> = {};
      for (const fc of flatChecks) {
        const enabled = flatEnabled[fc.id] !== false;
        const raw = (flatDice[fc.id] ?? '').trim();
        const parsed = raw !== '' ? Math.trunc(Number(raw)) : NaN;
        const die = Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? parsed : null;
        map[fc.id] = { enabled, ...(die !== null ? { die } : {}) };
      }
      input.flatChecks = map;
    }
    if (rkOptions) {
      input.recallMode = rkOptions.hasTarget ? rkMode : 'manual';
      if (input.recallMode === 'manual' && rkSkill) input.recallStatistic = rkSkill;
    }
    onroll(input);
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && oncancel()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label={preview.title}>
    <header>
      <h3>{preview.title || (isCheck ? 'Проверка' : 'Урон')}{#if preview.secret} <span class="tag-secret" title="Скрытая проверка">🔒 втайне</span>{/if}</h3>
      {#if multiTargets.length}
        <span class="dim">цели: {multiTargets.map((t) => t.name).join(', ')}</span>
      {:else if preview.target}
        <span class="dim">цель: {preview.target.name}</span>
      {/if}
    </header>

    {#if preview.ammoWarning}
      <div class="variant-box">
        <div class="warn small">⚠ {preview.ammoWarning}</div>
      </div>
    {/if}

    {#if preview.recipientOptions && preview.recipientOptions.length > 1}
      <div class="variant-box">
        <span class="dim small">Кому применить:</span>
        <div class="variant-pills">
          {#each preview.recipientOptions as opt (opt.id)}
            <button type="button" class="pill" class:on={recipientId === opt.id} onclick={() => (recipientId = opt.id)}>
              {opt.name}
            </button>
          {/each}
        </div>
      </div>
    {/if}

    {#if preview.critSpec}
      <div class="crit-spec-box">
        <div class="crit-spec-title">Критическая специализация ({preview.critSpec.groupLabel})</div>
        <div class="crit-spec-body">{preview.critSpec.description}</div>
      </div>
    {/if}

    {#if preview.variants?.length && !preview.hideVariants}
      <div class="variant-box">
        <span class="dim small">Вариант заклинания:</span>
        <div class="variant-pills">
          {#each preview.variants as v (v.id)}
            {@const extraLabel = v.actions ? v.label.replace(/^[123]\s*действ\.?\s*/i, '').replace(/^\((.+)\)$/, '$1').trim() : v.label}
            <button
              type="button"
              class="pill"
              class:on={activeVariant?.id === v.id}
              disabled={switchingVariant}
              onclick={() => void selectVariant(v.id)}
            >
              {#if v.actions}<span class="glyph">{v.actions}</span>{/if}{#if extraLabel}<span>{extraLabel}</span>{/if}{v.formula ? ` · ${v.formula}` : ''}{v.maxTargets ? ` · до ${v.maxTargets} ц.` : ''}
            </button>
          {/each}
        </div>
        {#if tooManyTargets}
          <div class="warn small">Выбрано {multiTargets.length} целей, а этот вариант рассчитан максимум на {effectiveMaxTargets}</div>
        {/if}
        {#if canPickRays}
          <div class="variant-pills" style="margin-top:4px; align-items:center">
            <span class="dim small">Лучей / целей:</span>
            {#each Array.from({ length: effectiveMaxTargets ?? 1 }, (_, i) => i + 1) as cnt (cnt)}
              <button
                type="button"
                class="pill"
                class:on={chosenRayCount === cnt}
                onclick={() => (chosenRayCount = cnt)}
              >
                {cnt}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {:else if tooManyTargets || canPickRays}
      <div class="variant-box">
        {#if tooManyTargets}
          <div class="warn small">Выбрано {multiTargets.length} целей, а это заклинание рассчитано максимум на {effectiveMaxTargets}</div>
        {/if}
        {#if canPickRays}
          <div class="variant-pills" style="align-items:center">
            <span class="dim small">Лучей / целей:</span>
            {#each Array.from({ length: effectiveMaxTargets ?? 1 }, (_, i) => i + 1) as cnt (cnt)}
              <button
                type="button"
                class="pill"
                class:on={chosenRayCount === cnt}
                onclick={() => (chosenRayCount = cnt)}
              >
                {cnt}
              </button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}

    {#if shardMode && shardDist}
      <div class="variant-box shard-box">
        <div class="shard-head">
          <span class="dim small">Распределение стрел: <b>{shardAssigned} из {shardTotal}</b></span>
          {#if shardTotal - shardAssigned > 0}
            <span class="warn small">осталось {shardTotal - shardAssigned}</span>
          {/if}
        </div>
        {#each multiTargets as target (target.id)}
          {@const cnt = shardAlloc[target.id] ?? 0}
          <div class="shard-row">
            <span class="target-name">{target.name}</span>
            <div class="shard-ctrl">
              <button type="button" class="mini" disabled={cnt <= 0} onclick={() => adjustShard(target.id, -1)}>−</button>
              <span class="shard-cnt">{cnt}</span>
              <button type="button" class="mini" disabled={shardAssigned >= shardTotal} onclick={() => adjustShard(target.id, 1)}>+</button>
            </div>
            <span class="shard-formula dim small">{cnt > 0 ? `${cnt}d${shardDist.diceFaces}+${cnt * shardDist.flatPerShard}` : '—'}</span>
          </div>
        {/each}
      </div>
    {/if}

    {#if preview.performVariants?.length}
      <div class="variant-box">
        <span class="dim small">Вид выступления:</span>
        <div class="variant-pills">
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
      <div class="variant-box">
        <span class="dim small">Сложность лечения:</span>
        <div class="variant-pills">
          {#each preview.treatWoundsTiers as tier (tier.dc)}
            <button
              type="button"
              class="pill"
              class:on={Number(dc) === tier.dc}
              disabled={!tier.allowed}
              title={tier.reason ?? tier.label}
              onclick={() => (dc = String(tier.dc))}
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
            <span>Всё равно применить (например, если время не перематывали)</span>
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
      <div class="variant-box rk-box">
        <span class="dim small">Щит для починки:</span>
        <select
          class="rk-select"
          bind:value={repairItemId}
          onchange={() => {
            const picked = repairTargets.find((s) => s.itemId === repairItemId);
            if (picked) dc = String(picked.dc);
          }}
        >
          {#each repairTargets as sh (sh.itemId)}
            <option value={sh.itemId}>{sh.name} (ПЗ {sh.hp}/{sh.maxHp} · КС {sh.dc})</option>
          {/each}
        </select>
      </div>
    {/if}

    {#if aidStats?.length}
      <div class="variant-box rk-box">
        <span class="dim small">Навык или характеристика для «Помощи»:</span>
        {#if aidStats.length > 8}
          <input type="search" class="rk-search" placeholder="Поиск навыка или Знаний…" bind:value={aidSearch} />
        {/if}
        <select class="rk-select" bind:value={aidStat}>
          {#each aidFilteredStats as sk (sk.slug)}
            <option value={sk.slug}>{sk.slug.endsWith('-lore') ? '★ ' : ''}{sk.label} ({signed(sk.mod)})</option>
          {/each}
        </select>
      </div>
    {/if}

    {#if preview.showMapPicker}
      <div class="variant-box">
        <span class="dim small">Штраф за множественную атаку (без автосдвига по целям):</span>
        <div class="variant-pills">
          <button type="button" class="pill" class:on={chosenMap === 0} onclick={() => (chosenMap = 0)}>Без ШМА</button>
          <button type="button" class="pill" class:on={chosenMap === 1} onclick={() => (chosenMap = 1)}>2-я (−5)</button>
          <button type="button" class="pill" class:on={chosenMap === 2} onclick={() => (chosenMap = 2)}>3-я (−10)</button>
        </div>
      </div>
    {/if}

    {#if situation && situation.lines.length}
      <div class="situation" title="Позиция на карте: считается по жетонам">
        {#each situation.lines.filter((line) => !line.startsWith('Малое укрытие')) as line (line)}
          <div class:warn={line.startsWith('Цель дальше')}>{line}</div>
        {/each}
        {#if situation.cover}
          <label class="cover">
            <input type="checkbox" checked={useCover} onchange={(event) => toggleCover(event.currentTarget.checked)} />
            Малое укрытие у цели: +1 к КБ (на пути: {situation.cover.blockers.join(', ')})
          </label>
        {/if}
      </div>
    {/if}

    {#if rkOptions}
      <div class="variant-box rk-box">
        <span class="dim small">Навык для «Вспомнить знания»:</span>
        {#if rkOptions.hasTarget}
          <div class="variant-pills">
            <button type="button" class="pill" class:on={rkMode === 'auto'} onclick={() => (rkMode = 'auto')}>
              Авто (лучший подходящий){rkOptions.autoSkillLabel ? ` · ${rkOptions.autoSkillLabel}` : ''}
            </button>
            <button type="button" class="pill" class:on={rkMode === 'manual'} onclick={() => (rkMode = 'manual')}>
              Выбрать навык / Знания
            </button>
          </div>
        {/if}
        {#if !rkOptions.hasTarget || rkMode === 'manual'}
          <input type="search" class="rk-search" placeholder="Поиск навыка или Знаний…" bind:value={rkSearch} />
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
        <div class="flat-checks-title">Чистые проверки перед действием (d20 без модификаторов)</div>
        {#each flatChecks as fc (fc.id)}
          {@const on = flatEnabled[fc.id] !== false}
          <div class="flat-row" class:off={!on}>
            <label class="flat-label">
              <input
                type="checkbox"
                checked={on}
                onchange={(e) => (flatEnabled = { ...flatEnabled, [fc.id]: e.currentTarget.checked })}
              />
              <span>
                <b>КС {fc.dc}</b> · {fc.reason}{#if fc.targetName && (multiTargets.length > 0 || fc.kind === 'targeting')} <span class="dim">({fc.targetName})</span>{/if}
              </span>
            </label>
            <input
              class="flat-die"
              type="text"
              inputmode="numeric"
              placeholder="d20"
              disabled={!on}
              value={flatDice[fc.id] ?? ''}
              oninput={(e) => (flatDice = { ...flatDice, [fc.id]: e.currentTarget.value })}
              onkeydown={(event) => event.key === 'Enter' && !tooManyTargets && !shardMismatch && !switchingVariant && !immunityBlocked && roll()}
            />
          </div>
        {/each}
      </div>
    {/if}

    {#if !flatOnly}
    <div class="mods">
      {#each preview.modifiers as modifier, index (index)}
        <label class="mod" class:off={!isOn(index, modifier.enabled)}>
          <input type="checkbox" checked={isOn(index, modifier.enabled)} disabled={modifier.type === 'base'} onchange={(event) => (toggled[index] = event.currentTarget.checked)} />
          <span class="mod-label">{modifier.label}</span>
          <span class="mod-value">{modifier.dice ? `${modifier.type === 'base' ? '' : '+'}${modifier.dice}` : modifier.value ? signed(modifier.value) : ''}</span>
        </label>
      {/each}
      {#each extra as item, index (index)}
        <div class="mod">
          <button class="mini" aria-label="Убрать поправку" onclick={() => (extra = extra.filter((_, position) => position !== index))}>×</button>
          <span class="mod-label">{item.label} <span class="dim">· {TYPES[item.type] ?? item.type}</span></span>
          <span class="mod-value">{signed(item.value)}</span>
        </div>
      {/each}
    </div>

    <div class="extra">
      <input type="text" placeholder="Своя поправка: название" bind:value={extraLabel} />
      <input class="short" type="text" inputmode="numeric" placeholder="+2" bind:value={extraValue} onkeydown={(event) => event.key === 'Enter' && addExtra()} />
      <select bind:value={extraType}>
        {#each Object.entries(TYPES) as [value, label] (value)}<option {value}>{label}</option>{/each}
      </select>
      <button onclick={addExtra}>Добавить</button>
    </div>

    <div class="line">
      {#if total !== null}<span class="total">Модификатор {signed(total)}</span>{/if}
      {#if isCheck}
        <label>КС <input class="short" type="text" inputmode="numeric" placeholder="нет" bind:value={dc} /></label>
        <select bind:value={twice} title="Удача: два кубика, берётся больший. Неудача: берётся меньший">
          <option value={false}>один кубик</option>
          <option value="keep-higher">удача: больший из двух</option>
          <option value="keep-lower">неудача: меньший из двух</option>
        </select>
      {/if}
    </div>

    {#if preview.canSpendSlot}
      <label class="spend-slot">
        <input type="checkbox" bind:checked={spendSlot} />
        <span>Потратить ячейку / очко фокусировки</span>
      </label>
    {/if}

    <div class="dice">
      <span class="dim">{isCheck ? 'Выпало на кубике' : 'Сумма на кубиках'} (пусто — бросит программа):</span>
      {#if effectiveMultiTargets.length}
        <div class="multi-dice">
          {#each effectiveMultiTargets as target, tIdx (target.id)}
            {@const tSlots = slotsForTarget(target.id)}
            <div class="multi-row">
              <span class="target-name">{target.name}{#if shardMode} ({shardAlloc[target.id] ?? 0} сн.){/if}</span>
              <div class="dice-fields">
                {#each tSlots as slot, index (index)}
                  {#if tIdx === 0 && index === 0}
                    <input class="die" type="text" inputmode="numeric" placeholder={slot.label} title={`${target.name}: ${slot.label}`} value={perTargetDice[target.id]?.[index] ?? ''} oninput={(e) => setTargetDie(target.id, index, e.currentTarget.value)} bind:this={first} onkeydown={(event) => event.key === 'Enter' && !tooManyTargets && !shardMismatch && !switchingVariant && !immunityBlocked && roll()} />
                  {:else}
                    <input class="die" type="text" inputmode="numeric" placeholder={slot.label} title={`${target.name}: ${slot.label}`} value={perTargetDice[target.id]?.[index] ?? ''} oninput={(e) => setTargetDie(target.id, index, e.currentTarget.value)} onkeydown={(event) => event.key === 'Enter' && !tooManyTargets && !shardMismatch && !switchingVariant && !immunityBlocked && roll()} />
                  {/if}
                {/each}
              </div>
            </div>
          {/each}
        </div>
      {:else}
        <div class="dice-fields">
          {#each slots as slot, index (index)}
            {#if index === 0}
              <input class="die" type="text" inputmode="numeric" placeholder={slot.label} title={slot.label} bind:value={dice[index]} bind:this={first} onkeydown={(event) => event.key === 'Enter' && !tooManyTargets && !shardMismatch && !switchingVariant && !immunityBlocked && roll()} />
            {:else}
              <input class="die" type="text" inputmode="numeric" placeholder={slot.label} title={slot.label} bind:value={dice[index]} onkeydown={(event) => event.key === 'Enter' && !tooManyTargets && !shardMismatch && !switchingVariant && !immunityBlocked && roll()} />
            {/if}
          {/each}
        </div>
      {/if}
    </div>
    {/if}

    <div class="actions">
      <button onclick={oncancel}>Отмена</button>
      <button class="primary" disabled={tooManyTargets || shardMismatch || switchingVariant || immunityBlocked} onclick={roll}>{switchingVariant ? 'Считаю…' : 'Бросить'}</button>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 85; /* Поверх ожидания ответов с телефонов (82). */
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(520px, 94vw);
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  header {
    display: flex;
    align-items: baseline;
    gap: 12px;
  }

  h3 {
    font-size: 18px;
    flex: 1;
  }

  .situation {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 5px 8px;
    font-size: 13px;
    color: var(--text-dim);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .situation .warn,
  .warn {
    color: var(--warn);
  }

  .crit-spec-box {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 7px 10px;
    border-left: 3px solid var(--gold);
    border-radius: 0 7px 7px 0;
    background: color-mix(in srgb, var(--gold) 11%, var(--bg));
  }

  .crit-spec-title {
    font-size: 12.5px;
    font-weight: 700;
    color: var(--gold-bright);
  }

  .crit-spec-body {
    font-size: 12.5px;
    line-height: 1.35;
    color: var(--text);
  }

  .immunity-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    font-size: 13px;
    background: rgba(196, 138, 44, 0.14);
    border: 1px solid var(--warn);
    border-radius: var(--radius);
  }

  .immunity-head {
    color: var(--warn);
    font-weight: 500;
  }

  .immunity-check {
    display: flex;
    align-items: center;
    gap: 7px;
    cursor: pointer;
  }

  .tag-secret {
    font-size: 12px;
    font-weight: 500;
    color: var(--gold);
  }

  .variant-box {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .variant-pills {
    display: flex;
    flex-wrap: wrap;
    gap: 5px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 4px 8px;
    font-size: 12px;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    background: var(--bg);
    color: var(--text-soft);
  }

  .pill .glyph {
    font-family: 'Pathfinder2eActions', var(--font-head);
    font-size: 14px;
    line-height: 1;
  }

  .pill.on {
    border-color: var(--gold);
    background: var(--bg-panel);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .spend-slot {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 13px;
    cursor: pointer;
  }

  .spend-slot input {
    accent-color: var(--gold);
  }

  .multi-dice {
    display: flex;
    flex-direction: column;
    gap: 6px;
    max-height: 180px;
    overflow-y: auto;
  }

  .multi-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .target-name {
    font-size: 13px;
    color: var(--text);
    flex: 1;
    min-width: 0;
  }

  .situation .cover {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text);
    cursor: pointer;
  }

  .situation .cover input {
    accent-color: var(--green-bright);
  }

  .mods {
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    min-height: 0;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg);
  }

  .mod {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 10px;
    border-bottom: 1px solid var(--line);
    font-size: 14px;
  }

  .mod.off .mod-label,
  .mod.off .mod-value {
    color: var(--text-faint);
    text-decoration: line-through;
  }

  .mod-label {
    flex: 1;
    min-width: 0;
  }

  .mod-value {
    font-family: var(--font-head);
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .mod input {
    accent-color: var(--green-bright);
  }

  .extra,
  .line,
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }

  .extra input:first-child {
    flex: 1;
    min-width: 120px;
  }

  input,
  select,
  button {
    font-size: 14px;
    padding: 5px 9px;
  }

  input.die::placeholder {
    font-size: 11px;
    font-weight: 400;
  }

  select {
    font: inherit;
    font-size: 14px;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }

  .short {
    width: 64px;
  }

  .total {
    font-family: var(--font-head);
    font-size: 17px;
    color: var(--gold-bright);
    margin-right: auto;
  }

  .dice {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 13px;
  }

  .dice-fields {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .die {
    width: 132px;
    font-size: 18px;
    text-align: center;
    border-color: var(--gold);
  }

  .actions {
    justify-content: flex-end;
  }

  .mini {
    width: 22px;
    height: 22px;
    padding: 0;
    line-height: 1;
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

  .shard-ctrl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .shard-cnt {
    min-width: 18px;
    text-align: center;
    font-weight: 700;
    color: var(--gold-bright);
    font-variant-numeric: tabular-nums;
  }

  .shard-formula {
    min-width: 58px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .dim {
    color: var(--text-dim);
  }

  .flat-checks {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: var(--radius);
    border: 1px solid var(--gold-dim);
    background: color-mix(in srgb, var(--gold) 10%, var(--bg-inset));
  }

  .flat-checks-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--gold-bright);
  }

  .flat-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 13px;
  }

  .flat-row.off {
    opacity: 0.55;
  }

  .flat-label {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 1;
    min-width: 0;
    cursor: pointer;
  }

  .flat-label input {
    accent-color: var(--gold);
  }

  .flat-die {
    width: 62px;
    padding: 3px 6px;
    font-size: 13px;
    text-align: center;
  }
</style>
