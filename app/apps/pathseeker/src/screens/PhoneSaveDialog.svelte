<script lang="ts">
  import { untrack } from 'svelte';
  import { defaultSpellVariant, type FlatCheckInputMap, type FlatCheckPrompt, type RollInput } from '@lodge/core';
  import type { PhoneRollPreview } from '@lodge/sync';
  import { backStack } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { game } from '../lib/game.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';

  const dlg = $derived(rollFlow.saveDialog);

  let selectedTargets = $state<string[]>([]);
  let spendSlot = $state(true);
  let chosenVariantId = $state<string | null>(null);
  let busy = $state(false);
  let error = $state('');

  let dmgPreview = $state<PhoneRollPreview | null>(null);
  let dmgLoading = $state(false);
  let dice = $state<string[]>([]);
  let toggled = $state<Record<number, boolean>>({});
  let extra = $state<{ label: string; value: number; type: string }[]>([]);
  let extraLabel = $state('');
  let extraValue = $state('');
  let modsOpen = $state(true);
  let loadSeq = 0;
  let flatPrompts = $state<FlatCheckPrompt[]>([]);
  let flatEnabled = $state<Record<string, boolean>>({});
  let flatDice = $state<Record<string, string>>({});
  let flatSeq = 0;

  const SAVE_LABELS: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Рефлекс', will: 'Воля' };

  $effect(() => {
    if (!dlg) return;
    const initialTargets = untrack(() => {
      if (dlg.preselectedTargets?.length) return [...dlg.preselectedTargets];
      if (game.targets.length) return [...game.targets];
      return dlg.itemActivation ? game.targetOptions.enemies.map((e) => e.id) : [];
    });
    selectedTargets = initialTargets;
    spendSlot = Boolean(
      !dlg.alreadySpent &&
        ((dlg.spell && !dlg.spell.cantrip) ||
          (dlg.itemSpell && !dlg.itemSpell.spell.cantrip && !dlg.itemCast?.alreadySpent && game.settings.autoSpendItemSpells)),
    );
    const allVars = dlg.itemSpell?.spell.variants ?? dlg.spell?.variants ?? [];
    const saveVars = allVars.filter((v) => v.hasSave !== false);
    chosenVariantId = defaultSpellVariant(saveVars.length ? saveVars : allVars, initialTargets.length)?.id ?? null;
    error = '';
    dmgPreview = null;
    dice = [];
    toggled = {};
    extra = [];
    extraLabel = '';
    extraValue = '';
    modsOpen = true;
    flatPrompts = [];
    flatEnabled = {};
    flatDice = {};
    return backStack.push(() => (rollFlow.saveDialog = null));
  });

  $effect(() => {
    const cur = dlg;
    const tids = activeVariant?.areaShape ? [] : selectedTargets;
    if (!cur || cur.offline || (!cur.spell && !cur.itemSpell && !cur.itemActivation)) {
      flatPrompts = [];
      return;
    }
    const seq = ++flatSeq;
    const req = cur.itemSpell && cur.itemCast
      ? connection.detectSpellFlatChecks(cur.actorId, cur.itemSpell.spell.uuid ?? '', tids, cur.itemCast)
      : cur.spell
        ? connection.detectSpellFlatChecks(cur.actorId, cur.spell.id, tids)
        : connection.detectItemFlatChecks(cur.actorId, cur.itemActivation!.itemId, cur.itemActivation!.activationId, tids);
    void req.then((prompts) => {
      if (seq !== flatSeq) return;
      flatPrompts = prompts;
      const nextEn: Record<string, boolean> = { ...flatEnabled };
      for (const fc of prompts) {
        if (nextEn[fc.id] === undefined) nextEn[fc.id] = true;
      }
      flatEnabled = nextEn;
    });
  });

  const activeVariant = $derived(
    (dlg?.itemSpell?.spell.variants ?? dlg?.spell?.variants)?.length
      ? ((dlg?.itemSpell?.spell.variants ?? dlg?.spell?.variants)!.find((v) => v.id === chosenVariantId) ?? (dlg?.itemSpell?.spell.variants ?? dlg?.spell?.variants)![0]!)
      : null,
  );
  const saveVariants = $derived(dlg?.itemSpell?.spell.variants ?? dlg?.spell?.variants ?? []);
  const dialogTitle = $derived(
    dlg?.itemSpell
      ? `${dlg.itemSpell.spell.name} (${dlg.itemSpell.item.name})`
      : dlg?.itemActivation
        ? dlg.itemActivation.name === dlg.itemActivation.itemName
          ? dlg.itemActivation.itemName
          : `${dlg.itemActivation.itemName}: ${dlg.itemActivation.name}`
        : (dlg?.spell?.name ?? 'Спасбросок'),
  );
  const effectiveSaveStat = $derived(
    activeVariant?.save?.statistic ?? dlg?.itemSpell?.spell.save?.statistic ?? dlg?.itemActivation?.save?.statistic ?? dlg?.spell?.save?.statistic ?? 'reflex',
  );
  const effectiveSaveDc = $derived(
    dlg?.itemSpell ? (dlg.itemSpell.spell.dc ?? dlg.itemSpell.spell.save?.dc ?? null) : (dlg?.itemActivation?.save?.dc ?? dlg?.spell?.save?.dc ?? null),
  );
  const effectiveSaveBasic = $derived(
    activeVariant?.save?.basic ?? dlg?.itemSpell?.spell.save?.basic ?? dlg?.itemActivation?.save?.basic ?? dlg?.spell?.save?.basic ?? true,
  );
  const noSave = $derived(Boolean(activeVariant && activeVariant.hasSave === false));
  const effectiveHasDamage = $derived(
    dlg?.itemSpell
      ? (activeVariant ? activeVariant.hasDamage : Boolean(dlg.itemSpell.spell.damage))
      : dlg?.itemActivation
        ? Boolean(dlg.itemActivation.roll && dlg.itemActivation.roll.kind === 'damage' && !dlg.itemActivation.roll.fullRestore)
        : activeVariant
          ? activeVariant.hasDamage
          : Boolean(dlg?.spell?.damage),
  );
  const noSaveNoDamage = $derived(Boolean(noSave && !effectiveHasDamage));
  const effectiveMaxTargets = $derived(activeVariant ? activeVariant.maxTargets : dlg?.itemSpell?.spell.maxTargets ?? dlg?.spell?.maxTargets ?? null);
  const tooManyTargets = $derived(Boolean(effectiveMaxTargets && selectedTargets.length > effectiveMaxTargets));
  const options = $derived(game.targetOptions);

  $effect(() => {
    const cur = dlg;
    if (!cur || (!cur.spell && !cur.itemSpell && !cur.itemActivation) || !effectiveHasDamage || game.settings.autoRoll || cur.offline) {
      dmgPreview = null;
      dmgLoading = false;
      return;
    }
    const overlayId = activeVariant?.overlayId ?? null;
    const actions = activeVariant?.actions ?? null;
    const mySeq = ++loadSeq;
    dmgLoading = true;
    const previewReq = cur.itemSpell && cur.itemCast
      ? connection.requestRollPreview(cur.actorId, {
          kind: 'spell-damage',
          spellId: cur.itemSpell.spell.uuid ?? '',
          rank: cur.rank ?? cur.itemSpell.spell.rank ?? 1,
          overlayId,
          actions,
          itemCast: cur.itemCast,
        })
      : cur.spell
        ? connection.requestRollPreview(cur.actorId, {
            kind: 'spell-damage',
            spellId: cur.spell.id,
            ...(cur.itemCast ? { itemCast: cur.itemCast } : {}),
            rank: cur.rank ?? 1,
            overlayId,
            actions,
          })
        : connection.requestRollPreview(cur.actorId, {
            kind: 'inline-damage',
            formula: cur.itemActivation!.roll!.formula,
            types: [cur.itemActivation!.roll!.damageType || 'untyped'],
            title: `${cur.itemActivation!.itemName}: урон`,
          });
    void previewReq
      .then((res) => {
        if (mySeq !== loadSeq) return;
        dmgLoading = false;
        if (res.ok && res.preview) {
          dmgPreview = res.preview;
          dice = [];
          toggled = {};
          extra = [];
        } else {
          dmgPreview = null;
        }
      })
      .catch(() => {
        if (mySeq === loadSeq) dmgLoading = false;
      });
  });

  const isOn = (index: number, enabled: boolean): boolean => toggled[index] ?? enabled;
  const isDiceGroupOn = (slug?: string | null, fallback = true): boolean => {
    if (!slug || !dmgPreview) return fallback;
    const index = dmgPreview.modifiers.findIndex((m) => m.type === 'dice' && m.slug === slug);
    return index >= 0 ? isOn(index, dmgPreview.modifiers[index]!.enabled) : fallback;
  };
  const slots = $derived.by(() => {
    if (!dmgPreview) return [];
    return dmgPreview.dice
      .filter((g) => isDiceGroupOn(g.slug, g.enabled !== false))
      .map((g) => ({
        faces: g.faces,
        count: g.number,
        label: `${g.number}d${g.faces}${g.label ? ` ${g.label}` : ''}`,
      }));
  });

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

  function toggle(id: string): void {
    selectedTargets = selectedTargets.includes(id)
      ? selectedTargets.filter((t) => t !== id)
      : [...selectedTargets, id];
  }

  async function launch(): Promise<void> {
    if (!dlg || busy) return;
    if (noSaveNoDamage) return;
    if (!selectedTargets.length) {
      error = 'Выбери хотя бы одну цель';
      return;
    }
    if (tooManyTargets) {
      error = `Выбрано ${selectedTargets.length} целей, а этот вариант рассчитан максимум на ${effectiveMaxTargets}`;
      return;
    }
    busy = true;
    error = '';
    let damageInput: RollInput | undefined;
    if (dmgPreview) {
      const parts = slots.map((s, i) => split(Math.trunc(Number(dice[i] ?? '')), s.count, s.faces));
      damageInput = {
        dice: parts.every((p) => p !== null) ? parts.flatMap((p) => p ?? []) : [],
        disabled: dmgPreview.modifiers.filter((m, i) => m.enabled && toggled[i] === false).map((m) => m.slug),
        enabled: dmgPreview.modifiers.filter((m, i) => !m.enabled && toggled[i] === true).map((m) => m.slug),
        extra: extra.map((e) => ({ ...e })),
      };
    }
    let flatChecks: FlatCheckInputMap | undefined;
    if (flatPrompts.length) {
      flatChecks = {};
      for (const fc of flatPrompts) {
        const enabled = flatEnabled[fc.id] !== false;
        const raw = (flatDice[fc.id] ?? '').trim();
        const parsed = raw !== '' ? Math.trunc(Number(raw)) : NaN;
        const die = Number.isFinite(parsed) && parsed >= 1 && parsed <= 20 ? parsed : null;
        flatChecks[fc.id] = { enabled, ...(die !== null ? { die } : {}) };
      }
    }
    if (dlg.itemActivation) {
      const act = dlg.itemActivation;
      const itemTitle = dialogTitle;
      const actorId = dlg.actorId;
      const res = await connection.activateItemSave(actorId, {
        itemId: act.itemId,
        activationId: act.activationId,
        targetIds: selectedTargets,
        ...(damageInput ? { damageInput } : {}),
        ...(flatChecks ? { flatChecks } : {}),
      });
      busy = false;
      if (!res.ok) {
        error = res.error ?? 'Испытание не состоялось';
        return;
      }
      rollFlow.saveDialog = null;
      if (res.result?.kind === 'check' && res.result.flatCheckFailed) {
        rollFlow.showFlatFailureFromSave(actorId, itemTitle, res);
        return;
      }
      rollFlow.notify(res.note ?? 'Спасбросок выполнен');
      return;
    }
    if (dlg.itemSpell && dlg.itemCast) {
      const sp = dlg.itemSpell.spell;
      const res = await connection.castSpellSave(dlg.actorId, {
        spellId: sp.uuid ?? '',
        rank: dlg.rank ?? sp.rank ?? 1,
        spendSlot,
        overlayId: activeVariant?.overlayId ?? null,
        actions: activeVariant?.actions ?? null,
        variantId: activeVariant?.id ?? null,
        targetIds: selectedTargets,
        saveStatistic: effectiveSaveStat,
        basic: effectiveSaveBasic,
        dc: effectiveSaveDc ?? 0,
        ...(noSave ? { noSave: true } : {}),
        ...(activeVariant?.degreeShift ? { degreeShift: activeVariant.degreeShift } : {}),
        ...(damageInput ? { damageInput } : {}),
        ...(flatChecks ? { flatChecks } : {}),
        itemCast: dlg.itemCast,
      });
      busy = false;
      if (!res.ok) {
        error = res.error ?? 'Испытание не состоялось';
        return;
      }
      const actorId = dlg.actorId;
      const title = dialogTitle;
      rollFlow.saveDialog = null;
      if (res.result?.kind === 'check' && res.result.flatCheckFailed) {
        rollFlow.showFlatFailureFromSave(actorId, title, res);
        return;
      }
      rollFlow.notify(res.note ?? (noSave ? 'Урон нанесён без спасброска' : 'Спасбросок выполнен'));
      return;
    }
    if (!dlg.spell) {
      busy = false;
      return;
    }
    const res = await connection.castSpellSave(dlg.actorId, {
      spellId: dlg.spell.id,
      ...(dlg.itemCast ? { itemCast: dlg.itemCast } : {}),
      entryId: dlg.entryId,
      rank: dlg.rank ?? 1,
      slot: dlg.slot,
      spendSlot,
      overlayId: activeVariant?.overlayId ?? null,
      actions: activeVariant?.actions ?? null,
      variantId: activeVariant?.id ?? null,
      targetIds: selectedTargets,
      saveStatistic: effectiveSaveStat,
      basic: effectiveSaveBasic,
      dc: dlg.spell.save?.dc ?? 0,
      ...(noSave ? { noSave: true } : {}),
      ...(activeVariant?.degreeShift ? { degreeShift: activeVariant.degreeShift } : {}),
      ...(damageInput ? { damageInput } : {}),
      ...(flatChecks ? { flatChecks } : {}),
    });
    busy = false;
    if (!res.ok) {
      error = res.error ?? 'Испытание не состоялось';
      return;
    }
    const spellName = dlg.spell.name;
    const actorId = dlg.actorId;
    rollFlow.saveDialog = null;
    if (res.result?.kind === 'check' && res.result.flatCheckFailed) {
      rollFlow.showFlatFailureFromSave(actorId, spellName, res);
      return;
    }
    rollFlow.notify(res.note ?? (noSave ? 'Урон нанесён без спасброска' : 'Спасбросок выполнен'));
  }
</script>

{#if dlg}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(e) => e.target === e.currentTarget && !busy && (rollFlow.saveDialog = null)}>
    <div class="modal" role="dialog" aria-modal="true" aria-label={dialogTitle}>
      <header>
        <h3>{dialogTitle} · спасбросок</h3>
        <button type="button" class="close" disabled={busy} onclick={() => (rollFlow.saveDialog = null)}>✕</button>
      </header>

      <div class="dim small">
        {#if noSave}
          {noSaveNoDamage
            ? 'Этот вариант не требует спасброска и не наносит урон'
            : 'Без спасброска — урон/лечение применяется напрямую'}
        {:else}
          {SAVE_LABELS[effectiveSaveStat] ?? effectiveSaveStat} · КС {effectiveSaveDc ?? '?'}{effectiveSaveBasic ? ' (простой)' : ''}
          {#if effectiveHasDamage && !activeVariant?.vitality} · {game.settings.autoRoll ? 'урон бросится автоматически' : 'впишите урон или оставьте пусто для автоброска'}{/if}
        {/if}
      </div>

      {#if saveVariants.length}
        <div class="pills">
          {#each saveVariants as v (v.id)}
            {@const extraLabel = v.actions ? v.label.replace(/^[123]\s*действ\.?\s*/i, '').replace(/^\((.+)\)$/, '$1').trim() : v.label}
            <button type="button" class="pill" class:on={activeVariant?.id === v.id} onclick={() => (chosenVariantId = v.id)}>
              {#if v.actions}<span class="glyph">{v.actions}</span>{/if}{#if extraLabel}<span>{extraLabel}</span>{/if}{v.formula ? ` · ${v.formula}` : ''}{v.hasSave === false ? ' · без спасбр.' : ''}{v.maxTargets ? ` · до ${v.maxTargets} ц.` : ''}
            </button>
          {/each}
        </div>
      {/if}

      {#if activeVariant?.vitality}
      <div class="notice small">
        Лечение без спасброска — {activeVariant.vitality.heals}. Простой спасбросок Стойкости от урона — {activeVariant.vitality.harms}.
        {#if activeVariant.actions === 3}Отметь всех в пределах 30 фт, включая союзников и врагов.{:else}Для лечения нужна согласная цель.{/if}
      </div>
    {/if}
    {#if activeVariant?.degreeShift}
        <div class="notice small">Вариант за 1 действие: цель получает +1 к степени успеха спасброска.</div>
      {/if}
      {#if tooManyTargets}
        <div class="err">Выбрано {selectedTargets.length} целей, а этот вариант рассчитан максимум на {effectiveMaxTargets}</div>
      {/if}

      <div class="targets">
        <div class="dim small">Цели ({selectedTargets.length}):</div>
        {#each [...options.enemies, ...options.allies] as target (target.id)}
          <label class="trow">
            <input type="checkbox" checked={selectedTargets.includes(target.id)} onchange={() => toggle(target.id)} />
            <span>{target.name}</span>
          </label>
        {/each}
      </div>

      {#if effectiveHasDamage && !game.settings.autoRoll}
        {#if dmgLoading}
          <div class="dim small">Загрузка формулы урона…</div>
        {:else if dmgPreview}
          <div class="dmg-box">
            <div class="dim small">{activeVariant?.vitality ? 'Кубики лечения или урона' : 'Урон'} (пусто — бросит программа)</div>
            <div class="die-inputs">
              {#each slots as slot, i (i)}
                <input
                  class="die"
                  class:big={slots.length === 1}
                  type="text"
                  inputmode="numeric"
                  placeholder={slot.label}
                  bind:value={dice[i]}
                />
              {/each}
            </div>
            <button type="button" class="mods-toggle" onclick={() => (modsOpen = !modsOpen)}>
              {modsOpen ? '▾' : '▸'} Модификаторы и свои поправки
              {#if extra.length || Object.keys(toggled).length}<span class="mods-dot">· изм.</span>{/if}
            </button>
            {#if modsOpen}
              <div class="mods">
                {#each dmgPreview.modifiers as mod, i (i)}
                  <label class="mod" class:off={!isOn(i, mod.enabled)}>
                    <input
                      type="checkbox"
                      checked={isOn(i, mod.enabled)}
                      disabled={mod.type === 'base'}
                      onchange={(e) => (toggled[i] = e.currentTarget.checked)}
                    />
                    <span class="mod-label">{mod.label}</span>
                    <span class="mod-val">{mod.dice ? (mod.type === 'base' ? mod.dice : `+${mod.dice}`) : mod.value > 0 ? `+${mod.value}` : mod.value < 0 ? String(mod.value) : ''}</span>
                  </label>
                {/each}
                {#each extra as item, i (i)}
                  <div class="mod">
                    <button type="button" class="mini-x" onclick={() => (extra = extra.filter((_, idx) => idx !== i))}>×</button>
                    <span class="mod-label">{item.label}</span>
                    <span class="mod-val">{item.value >= 0 ? `+${item.value}` : String(item.value)}</span>
                  </div>
                {/each}
                <div class="extra">
                  <input type="text" placeholder="Поправка" bind:value={extraLabel} />
                  <input class="short" type="text" inputmode="numeric" placeholder="+2" bind:value={extraValue} />
                  <button type="button" class="add-extra-btn" onclick={addExtra}>+</button>
                </div>
              </div>
            {/if}
          </div>
        {/if}
      {/if}

      {#if flatPrompts.length}
        <div class="flat-checks">
          <div class="flat-checks-title">Чистые проверки заклинания (d20)</div>
          {#each flatPrompts as fc (fc.id)}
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

      {#if !dlg.alreadySpent && ((dlg.spell && !dlg.spell.cantrip) || (dlg.itemSpell && !dlg.itemSpell.spell.cantrip && !dlg.itemCast?.alreadySpent))}
        <label class="spend">
          <input type="checkbox" bind:checked={spendSlot} />
          <span>{dlg.itemSpell ? 'Потратить заряд / свиток' : 'Потратить ячейку / очко фокусировки'}</span>
        </label>
      {/if}

      {#if error}<div class="err">{error}</div>{/if}

      <div class="actions">
        <button type="button" disabled={busy} onclick={() => (rollFlow.saveDialog = null)}>Отмена</button>
        <button type="button" class="primary" disabled={busy || tooManyTargets || noSaveNoDamage} onclick={() => void launch()}>
          {busy ? 'Выполняю…' : activeVariant?.vitality ? 'Сотворить' : noSave ? 'Нанести без спасброска' : 'Запустить спасбросок'}
        </button>
      </div>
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

  .modal {
    width: min(560px, 100%);
    max-height: 88vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 14px 16px calc(16px + var(--safe-bottom));
    border-radius: 16px 16px 0 0;
    background: var(--bg-raised);
    border-top: 1px solid var(--gold);
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  .close {
    width: 34px;
    height: 34px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
    color: var(--text);
  }

  h3 {
    margin: 0;
    font-size: 17px;
  }

  .pills {
    max-height: 24vh;
    overflow-y: auto;
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }

  .pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 5px 10px;
    border-radius: 8px;
    border: 1px solid var(--line-strong);
    background: var(--bg);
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
    color: var(--gold-bright);
    font-weight: 600;
  }

  .targets {
    display: flex;
    flex-direction: column;
    gap: 4px;
    max-height: 220px;
    overflow-y: auto;
    padding: 8px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .trow,
  .spend {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 14px;
    padding: 3px 0;
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  .actions button {
    flex: 1;
    min-height: 42px;
    border-radius: 10px;
    font-weight: 600;
  }

  .primary {
    background: var(--gold);
    color: #16120c;
    border: none;
  }

  .err {
    color: #ff6b6b;
    font-size: 13px;
  }

  .notice {
    padding: 6px 9px;
    border-radius: 8px;
    background: color-mix(in srgb, var(--gold) 14%, var(--bg));
    border: 1px solid var(--line-strong);
    color: var(--gold-bright);
  }

  .dmg-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--line);
  }

  .die-inputs {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .die {
    width: 82px;
    min-height: 42px;
    text-align: center;
    font-size: 17px;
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

  .mods-toggle {
    background: transparent;
    border: none;
    color: var(--text-dim);
    text-align: left;
    padding: 4px 0;
    font-size: 13px;
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .mods-dot {
    color: var(--gold-bright);
    font-weight: 600;
    font-size: 12px;
  }

  .mods {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--bg-raised);
    border: 1px solid var(--line);
  }

  .mod {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
  }

  .mod.off {
    opacity: 0.45;
  }

  .mod-label {
    flex: 1;
  }

  .mod-val {
    font-weight: 600;
  }

  .extra {
    display: flex;
    gap: 6px;
    margin-top: 4px;
  }

  .extra input {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
    font-size: 13px;
  }

  .extra input.short {
    flex: 0 0 56px;
  }

  .add-extra-btn,
  .mini-x {
    padding: 4px 10px;
    border-radius: 6px;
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
</style>
