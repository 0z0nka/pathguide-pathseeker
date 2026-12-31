<script lang="ts">
  import { defaultSpellVariant, type FlatCheckInputMap, type FlatCheckPrompt, type SpellVariantView } from '@lodge/core';
  import type { ActorSummary, SaveRequest } from '../../shared/types';

  /**
   * Испытание для нескольких целей: какой спасбросок, сложность, простой ли, кто бросает.
   * Персонажи бросают через окно броска (число с кубика), существа — программа (по настройке кампании).
   */
  interface Props {
    title: string;
    statistic: SaveRequest['statistic'];
    dc: number | null;
    basic: boolean;
    /** Кого можно выбрать: участники встречи или вся кампания. */
    candidates: ActorSummary[];
    /** Кто отмечен сразу. */
    preselected: string[];
    /** Чьё это заклинание или эффект: его в цели не предлагаем. */
    originId: string | null;
    /** Если это заклинание — его id, чтобы определить чистые проверки (Ошеломлён / Схвачен / сокрытие целей). */
    spellId?: string | null;
    /** Варианты заклинания (1/2/3 действия, оверлеи). */
    variants?: SpellVariantView[];
    /** Фиксированный лимит целей заклинания, если нет вариантов. */
    maxTargets?: number | null;
    /** Если это площадное заклинание — кнопка выкладки шаблона прямо на карту. */
    onplacetemplate?: ((shape: SpellVariantView['areaShape'], variantId: string | null) => void) | null;
    onsubmit: (
      request: Pick<SaveRequest, 'targets' | 'statistic' | 'dc' | 'basic' | 'noSave' | 'degreeShift' | 'flatChecks'> & {
        overlayId?: string | null;
        actions?: 1 | 2 | 3 | null;
        variantId?: string | null;
      },
    ) => void;
    oncancel: () => void;
  }

  let { title, statistic, dc, basic, candidates, preselected, originId, spellId = null, variants = [], maxTargets = null, onplacetemplate = null, onsubmit, oncancel }: Props = $props();

  let save = $state<SaveRequest['statistic']>('reflex');
  let dcText = $state('');
  let isBasic = $state(true);
  let chosen = $state<Record<string, boolean>>({});
  let chosenVariantId = $state<string | null>(null);
  let flatPrompts = $state<FlatCheckPrompt[]>([]);
  let flatEnabled = $state<Record<string, boolean>>({});
  let flatDice = $state<Record<string, string>>({});
  let flatSeq = 0;

  $effect(() => {
    save = statistic;
    dcText = dc === null ? '' : String(dc);
    isBasic = basic;
    chosen = Object.fromEntries(preselected.map((id) => [id, true]));
    const saveVariants = variants.filter((v) => v.hasSave !== false);
    const init = defaultSpellVariant(saveVariants.length ? saveVariants : variants, preselected.length);
    chosenVariantId = init?.id ?? null;
    if (init?.save) {
      if (['fortitude', 'reflex', 'will'].includes(init.save.statistic)) {
        save = init.save.statistic as SaveRequest['statistic'];
      }
      isBasic = init.save.basic;
    }
  });

  const activeVariant = $derived(
    variants.length ? (variants.find((v) => v.id === chosenVariantId) ?? variants[0]!) : null,
  );
  const noSave = $derived(Boolean(activeVariant && activeVariant.hasSave === false));
  const noSaveNoDamage = $derived(Boolean(noSave && !activeVariant?.hasDamage));
  const effectiveMaxTargets = $derived(activeVariant ? activeVariant.maxTargets : maxTargets ?? null);

  function pickVariant(v: SpellVariantView): void {
    chosenVariantId = v.id;
    if (v.save) {
      if (['fortitude', 'reflex', 'will'].includes(v.save.statistic)) {
        save = v.save.statistic as SaveRequest['statistic'];
      }
      isBasic = v.save.basic;
    }
  }

  const list = $derived(candidates.filter((actor) => activeVariant?.vitality || actor.id !== originId));
  const selectedIds = $derived(list.filter((actor) => chosen[actor.id]).map((actor) => actor.id));
  const count = $derived(selectedIds.length);
  const tooManyTargets = $derived(Boolean(effectiveMaxTargets && count > effectiveMaxTargets));

  $effect(() => {
    const oid = originId;
    const sid = spellId;
    const tids = activeVariant?.areaShape ? [] : selectedIds;
    if (!oid || !sid) {
      flatPrompts = [];
      return;
    }
    const seq = ++flatSeq;
    void window.lodge.detectSpellFlatChecks(oid, sid, tids).then((prompts) => {
      if (seq !== flatSeq) return;
      flatPrompts = prompts;
      const nextEn: Record<string, boolean> = { ...flatEnabled };
      for (const fc of prompts) {
        if (nextEn[fc.id] === undefined) nextEn[fc.id] = true;
      }
      flatEnabled = nextEn;
    });
  });

  function submit(): void {
    if (tooManyTargets || noSaveNoDamage || !count) return;
    const value = Math.trunc(Number(dcText));
    if (!noSave && !activeVariant?.vitality && (!Number.isFinite(value) || value <= 0)) return;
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
    onsubmit({
      targets: selectedIds,
      statistic: save,
      dc: Number.isFinite(value) && value > 0 ? value : 0,
      basic: isBasic,
      ...(noSave ? { noSave: true } : {}),
      ...(activeVariant?.degreeShift ? { degreeShift: activeVariant.degreeShift } : {}),
      ...(flatChecks ? { flatChecks } : {}),
      ...(activeVariant
        ? { overlayId: activeVariant.overlayId, actions: activeVariant.actions, variantId: activeVariant.id }
        : {}),
    });
  }

  function pickGroup(alliance: string): void {
    const next: Record<string, boolean> = {};
    for (const actor of list) next[actor.id] = actor.alliance === alliance;
    chosen = next;
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && oncancel()} />

<div class="shade">
  <div class="dialog" role="dialog" aria-label="Испытание: {title}">
    <h3>Испытание: {title}</h3>
    {#if variants.length > 1}
      <div class="pills">
        {#each variants as v (v.id)}
          {@const extraLabel = v.actions ? v.label.replace(/^[123]\s*действ\.?\s*/i, '').replace(/^\((.+)\)$/, '$1').trim() : v.label}
          <button type="button" class="pill" class:on={activeVariant?.id === v.id} onclick={() => pickVariant(v)}>
            {#if v.actions}<span class="glyph">{v.actions}</span>{/if}{#if extraLabel}<span>{extraLabel}</span>{/if}{v.formula ? ` · ${v.formula}` : ''}{v.hasSave === false ? ' · без спасбр.' : ''}{v.maxTargets ? ` · до ${v.maxTargets} ц.` : ''}
          </button>
        {/each}
      </div>
    {/if}
    {#if noSave}
      <div class="notice">
        {noSaveNoDamage
          ? 'Этот вариант не требует спасброска и не наносит урон.'
          : 'Этот вариант не требует спасброска — урон/лечение применяется напрямую.'}
      </div>
    {:else}
      <div class="line">
        <select disabled={!!activeVariant?.vitality} bind:value={save} aria-label="Спасбросок">
          <option value="fortitude">Стойкость</option>
          <option value="reflex">Рефлекс</option>
          <option value="will">Воля</option>
        </select>
        <label>КС <input class="short" type="text" inputmode="numeric" bind:value={dcText} /></label>
        <label title="Простой спасбросок: крит. успех — без урона, успех — половина, провал — весь, крит. провал — двойной"><input type="checkbox" disabled={!!activeVariant?.vitality} bind:checked={isBasic} /> простой</label>
      </div>
    {/if}
    {#if activeVariant?.vitality}
      <div class="notice small">
        Лечение без спасброска — {activeVariant.vitality.heals}. Простой спасбросок Стойкости от урона — {activeVariant.vitality.harms}.
        {#if activeVariant.actions === 3}Отметь всех в пределах 30 фт, включая союзников и врагов.{:else}Для лечения нужна согласная цель.{/if}
      </div>
    {/if}
    {#if activeVariant?.degreeShift}
      <div class="notice">Вариант за 1 действие: цель получает +1 к степени успеха спасброска.</div>
    {/if}
    {#if tooManyTargets}
      <div class="warn small">Выбрано {count} целей, а этот вариант рассчитан максимум на {effectiveMaxTargets}</div>
    {/if}
    <div class="line small">
      <span class="dim">Выбрать:</span>
      <button class="plain" onclick={() => pickGroup('opposition')}>врагов</button>
      <button class="plain" onclick={() => pickGroup('party')}>группу</button>
      <button class="plain" onclick={() => (chosen = {})}>никого</button>
    </div>
    <div class="targets">
      {#each list as actor (actor.id)}
        <label class="target">
          <input type="checkbox" checked={chosen[actor.id] ?? false} onchange={(event) => (chosen[actor.id] = event.currentTarget.checked)} />
          <span class="name" class:enemy={actor.alliance === 'opposition'}>{actor.name}</span>
          <span class="dim small">{actor.line}</span>
        </label>
      {:else}
        <p class="dim">Некого выбрать.</p>
      {/each}
    </div>
    {#if flatPrompts.length}
      <div class="flat-checks">
        <div class="flat-checks-title">Чистые проверки заклинания (d20 без модификаторов)</div>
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
              type="text"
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
    <div class="actions">
      {#if onplacetemplate && (!activeVariant || activeVariant.areaShape)}
        <button type="button" class="plain" title="Выложить шаблон области на карту и выбрать цели внутри" onclick={() => onplacetemplate?.(activeVariant?.areaShape ?? null, activeVariant?.id ?? null)}>⌖ Положить шаблон на карту</button>
      {/if}
      <button class="plain" onclick={oncancel}>Отмена</button>
      <button class="primary" disabled={!count || tooManyTargets || noSaveNoDamage || (!noSave && !activeVariant?.vitality && !dcText.trim())} onclick={submit}>
        {activeVariant?.vitality ? 'Сотворить' : noSave ? `Нанести без спасброска (${count})` : `Бросить (${count})`}
      </button>
    </div>
  </div>
</div>

<style>
  .shade {
    position: fixed;
    inset: 0;
    z-index: 75;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
  }

  .dialog {
    width: min(500px, 92vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    border-radius: var(--radius);
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.7);
  }

  .pills {
    max-height: 24vh;
    overflow-y: auto;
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

  .notice {
    padding: 6px 9px;
    border-radius: var(--radius);
    background: color-mix(in srgb, var(--gold) 12%, var(--bg));
    border: 1px solid var(--line-strong);
    color: var(--gold-bright);
    font-size: 12.5px;
  }

  .warn {
    color: var(--warn);
  }

  .line {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
  }

  select {
    font: inherit;
    color: var(--text);
    background: var(--bg-inset);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 3px 6px;
  }

  .short {
    width: 60px;
    text-align: center;
  }

  .targets {
    display: flex;
    flex-direction: column;
    gap: 2px;
    overflow-y: auto;
    min-height: 0;
    border-top: 1px solid var(--line);
    padding-top: 6px;
  }

  .target {
    display: flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
  }

  .name.enemy {
    color: #e0a48a;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .plain {
    background: transparent;
    border-color: var(--line);
    padding: 2px 8px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .flat-checks {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 7px 9px;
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
    font-size: 12.5px;
  }

  .flat-row.off {
    opacity: 0.55;
  }

  .flat-label {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1;
    min-width: 0;
    cursor: pointer;
  }

  .flat-die {
    width: 58px;
    padding: 2px 6px;
    font-size: 12.5px;
    text-align: center;
  }
</style>
