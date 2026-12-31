<script lang="ts">
  import { Card, type RichContext } from '@lodge/ui';
  import { connection } from '../lib/connection.svelte';
  import { game } from '../lib/game.svelte';
  import { heroSync } from '../lib/hero-sync.svelte';
  import { localLabels } from '../lib/local-cards';
  import { natural } from '../lib/dice.svelte';
  import { rollFlow } from '../lib/roll-flow.svelte';
  import { signed, ui } from '../lib/ui.svelte';
  import { workshop } from '../lib/workshop.svelte';
  import PhoneBasicActions from './PhoneBasicActions.svelte';
  import PhoneChoiceDialog from './PhoneChoiceDialog.svelte';
  import PhoneCounteractDialog from './PhoneCounteractDialog.svelte';
  import PhoneRollDialog from './PhoneRollDialog.svelte';
  import PhoneSaveDialog from './PhoneSaveDialog.svelte';
  import PhoneSummonPicker from './PhoneSummonPicker.svelte';
  import TargetPicker from './TargetPicker.svelte';

  /** Поверх экрана: карточка (описание) и разбивка числа с броском и своим бонусом. */
  const top = $derived(ui.cards[ui.cards.length - 1] ?? null);
  $effect(() => {
    heroSync.onOpenSpellCard = (card) => {
      void ui.openCard('Заклинание', { uuid: card.uuid, ...(card.rank ? { rank: card.rank } : {}) });
    };
    workshop.onOpenSpellCard = (card) => {
      void ui.openCard('Заклинание', { uuid: card.uuid, ...(card.rank ? { rank: card.rank } : {}) });
    };
    return () => {
      heroSync.onOpenSpellCard = null;
      workshop.onOpenSpellCard = null;
    };
  });
  // Без Ложи (свои персонажи) — подписи из своей базы правил: «3d4 продолжительный огонь».
  const labels = $derived(game.labels ?? localLabels() ?? { checks: {}, damage: {}, shapes: {}, traits: {} });
  const activeSheet = $derived(ui.screen === 'chars' ? workshop.sheet : (heroSync.localSheet?.sheet ?? game.sheet));
  const isOffline = $derived(ui.screen === 'chars' || Boolean(heroSync.localSheet) || (connection.status !== 'online' && Boolean(heroSync.currentOwn)));
  function buildSpellManualActions(loaded: typeof top): { label: string; title?: string; onRun: () => void }[] | null {
    if (!loaded?.card || loaded.card.card.kind !== 'spell' || !activeSheet) return null;
    const aid = activeSheet.id;
    const bookSpell = loaded.itemId
      ? (activeSheet.spellcasting?.entries.flatMap((e) => e.groups.flatMap((g) => g.spells)).find((s) => s?.id === loaded.itemId) ?? null)
      : null;
    const actions: { label: string; title?: string; onRun: () => void }[] = [];
    if (bookSpell) {
      const rank = bookSpell.rank;
      if (bookSpell.attack) actions.push({ label: 'Атака', onRun: () => { ui.closeCard(); void rollFlow.startRoll(aid, { kind: 'spell-attack', spellId: bookSpell.id, rank }, { offline: isOffline, spendSlot: false }); } });
      if (bookSpell.save) actions.push({ label: 'Спасбросок', onRun: () => { ui.closeCard(); rollFlow.openSpellSave(aid, bookSpell, undefined, rank, null, isOffline); } });
      if (bookSpell.damage) actions.push({ label: bookSpell.damageKind === 'healing' ? 'Лечение' : bookSpell.damageKind === 'both' ? 'Леч./Урон' : 'Урон', onRun: () => { ui.closeCard(); void rollFlow.startRoll(aid, { kind: 'spell-damage', spellId: bookSpell.id, rank }, { offline: isOffline, spendSlot: false }); } });
      actions.push({ label: 'Эффект', title: 'Наложить эффект без траты ячейки', onRun: () => { ui.closeCard(); void rollFlow.runDirectSpell(aid, { spellId: bookSpell.id, spellName: bookSpell.name, rank, targetIds: [...game.targets], spendSlot: false }, isOffline); } });
      if (bookSpell.counteract && !isOffline) actions.push({ label: 'Противод.', onRun: () => { ui.closeCard(); rollFlow.openCounteract(aid, { title: bookSpell.name, spellId: bookSpell.id, rank, spendSlot: false }, false); } });
      if (bookSpell.summon && !isOffline) actions.push({ label: 'Призвать', onRun: () => { ui.closeCard(); rollFlow.openSummon(aid, bookSpell, '', rank, null, false, false); } });
      return actions.length ? actions : null;
    }
    if (loaded.card.card.uuid.startsWith('Compendium.')) {
      actions.push({ label: 'Эффект', title: 'Наложить эффект без траты ячейки', onRun: () => { ui.closeCard(); void rollFlow.runDirectSpell(aid, { spellUuid: loaded.card!.card.uuid, spellName: loaded.card!.card.name, targetIds: [...game.targets], spendSlot: false }, isOffline); } });
      return actions;
    }
    return null;
  }

  function openCheck(check: { check: string; dc: number | null; basic: boolean; defense?: string | null; label: string }): void {
    const slug = check.check;
    const aid = activeSheet?.id;
    if (aid && ['impulse', 'fortitude', 'reflex', 'will', 'acrobatics', 'arcana', 'athletics', 'crafting', 'deception', 'diplomacy', 'intimidation', 'medicine', 'nature', 'occultism', 'performance', 'religion', 'society', 'stealth', 'survival', 'thievery', 'perception'].includes(slug)) {
      ui.closeAll();
      void rollFlow.startRoll(
        aid,
        {
          kind: 'check',
          statistic: slug,
          dc: check.dc,
          ...(check.defense ? { against: check.defense, targetId: game.targets[0] ?? null } : {}),
          title: `${check.label}: ${top?.title ?? check.label}`,
        },
        { offline: isOffline },
      );
      return;
    }
    if (slug === 'flat') {
      ui.openStat({ label: 'Чистая проверка', value: 0, dc: check.dc ?? 11 });
      return;
    }
    const found =
      slug === 'perception'
        ? activeSheet?.perception
        : activeSheet?.saves.find((s) => s.slug === slug) ?? activeSheet?.skills.find((s) => s.slug === slug);
    if (found) {
      ui.openStat({ label: found.label, value: found.value, dc: check.dc, breakdown: found.breakdown, modifiers: found.modifiers, note: found.note ?? null });
    } else {
      ui.openStat({ label: check.label, value: 0, dc: check.dc });
    }
  }
  const context = $derived<RichContext>({
    links: top?.card?.links ?? {},
    labels,
    actions: {
      check: openCheck,
      damage: ({ formula, types, label }) => {
        const aid = activeSheet?.id;
        if (aid) {
          const title = top?.title ? `${top.title}: ${label}` : label;
          ui.closeAll();
          void rollFlow.startRoll(aid, { kind: 'inline-damage', formula, types, title }, { offline: isOffline });
          return;
        }
        const typed = types.length && !/\[|\]|[а-яё]/i.test(formula) ? `${formula}[${types.join(',')}]` : formula;
        ui.openStat({ label, value: 0, formula: label || formula, rollFormula: typed, autoRoll: true });
      },
      plainRoll: ({ formula, label }) => {
        const aid = activeSheet?.id;
        if (aid) {
          const title = top?.title ? `${top.title}: ${label}` : label;
          ui.closeAll();
          void rollFlow.startRoll(aid, { kind: 'inline-damage', formula, types: [], title, plain: true }, { offline: isOffline });
          return;
        }
        ui.openStat({ label, value: 0, formula: label || formula, rollFormula: formula, autoRoll: true });
      },
      basicAction: (act) => {
        const aid = activeSheet?.id;
        if (!aid) return;
        ui.closeAll();
        void rollFlow.startBasicAction(aid, `${act.action}|${act.variant ?? ''}|${act.statistic ?? ''}`, 0, isOffline, false, act.dc);
      },
      effect: (uuid, name, kind) => {
        const aid = activeSheet?.id;
        if (!aid) return;
        const isCompendium = uuid.startsWith('Compendium.');
        void rollFlow.applyCardEffect(
          aid,
          {
            kind: isCompendium ? 'effect' : kind,
            uuid,
            ...(!isCompendium ? { slug: uuid } : {}),
            ...(top?.rank ? { rank: top.rank } : {}),
            ...(top?.itemId ? { spellId: top.itemId } : {}),
          },
          isOffline,
        );
        void name;
      },
      actionEffect: (itemId, uuid) => {
        const aid = activeSheet?.id;
        if (!aid) return;
        if (itemId) {
          ui.closeCard();
          void rollFlow.useAction(aid, itemId, isOffline);
        } else if (uuid) {
          void rollFlow.applyCardEffect(aid, { kind: 'effect', uuid }, isOffline);
        }
      },
      persistent: (formula, damageType) => {
        const aid = activeSheet?.id;
        if (!aid) return;
        void rollFlow.applyCardEffect(aid, { kind: 'persistent', formula, damageType }, isOffline);
      },
      counteract: (req) => {
        const aid = activeSheet?.id;
        if (!aid) return;
        const title = top?.title ? top.title : req.label;
        ui.closeAll();
        rollFlow.openCounteract(
          aid,
          { title, statistic: req.statistic, fixedMod: req.fixedMod, rankSpec: req.rankSpec },
          isOffline,
        );
      },
    },
  });

  const MODIFIER_TYPES: Record<string, string> = { ability: 'атрибут', proficiency: 'владение', item: 'предмет', status: 'состояние', circumstance: 'обстоятельство', potency: 'мощь', untyped: 'без типа' };

  function openLink(uuid: string, rank?: number | null): void {
    const target = top?.card?.links[uuid];
    void ui.openCard(target?.name ?? 'Запись', { uuid: target?.uuid ?? uuid, ...(rank ? { rank } : {}) });
  }
</script>

{#if top}
  <div class="overlay" role="dialog" aria-modal="true">
    <header>
      <button class="back" onclick={() => ui.closeCard()} aria-label="Назад">←</button>
      <span class="title">{top.title}</span>
      {#if top.detail}
        {#each top.detail.actions as action, a (a)}
          <button class="action" class:primary={action.primary} disabled={action.disabled} onclick={() => ui.runAction(action.run)}>{action.label}</button>
        {/each}
      {:else if ui.cards.length > 1}<button class="close" onclick={() => ui.closeAll()} aria-label="Закрыть всё">✕</button>{/if}
    </header>
    <div class="body">
      {#if top.detail?.notes.length}
        <div class="notes">
          {#each top.detail.notes as item, n (n)}<div class="note {item.kind}">{item.text}</div>{/each}
        </div>
      {/if}
      {#if !top.loading}
        {#if top.card}
          {@const consumeAct = top.itemId && activeSheet ? (activeSheet.itemActivations.find((a) => a.itemId === top.itemId && a.needsConfirm && a.ready && !a.exhausted) ?? null) : null}
          <Card
            card={top.card.card}
            {context}
            page={top.card.page}
            onlink={openLink}
            onconsume={consumeAct && activeSheet ? () => { const aid = activeSheet.id; const act = consumeAct; ui.closeCard(); void rollFlow.activateItem(aid, act, isOffline); } : null}
            spellManualActions={buildSpellManualActions(top)}
            basicAction={top.basicAction ? {
              label: top.basicAction.label,
              map: top.basicAction.map,
              onRun: (map) => {
                const run = top.basicAction?.onRun;
                ui.closeCard();
                rollFlow.basicActionsState = null;
                run?.(map);
              },
            } : null}
          />
        {:else}
          <p class="dim">{connection.status === 'online' ? 'Описание для этой записи не найдено.' : 'Описание не открылось: нет связи с Ложей, а раньше эту карточку не открывали.'}</p>
        {/if}
      {/if}
    </div>
  </div>
{/if}

{#if ui.stat}
  {@const stat = ui.stat}
  <div class="backdrop" role="presentation" onclick={() => ui.closeStat()}></div>
  <div class="stat" role="dialog" aria-modal="true">
    <div class="stat-head">
      <span class="stat-label">{stat.label}</span>
      <span class="stat-value" class:formula={Boolean(stat.formula)} class:changed={!stat.formula && ui.statValue !== stat.value}>{stat.formula ?? (stat.noRoll && stat.dc === stat.value ? ui.statValue : signed(ui.statValue))}</span>
    </div>
    <!-- У КБ сложность — само число: строка не нужна. -->
    {#if stat.dc && !(stat.noRoll && stat.dc === stat.value)}<div class="dim">Сложность (КС): {stat.dc}</div>{/if}
    {#if stat.modifiers?.length}
      <!-- Все строки, даже те, что сейчас не действуют: отметь — итог и бросок пересчитаются. -->
      <ul class="mods">
        {#each stat.modifiers as modifier, i (i)}
          <li class:off={!ui.statOn(i)}>
            <label class="mod-line">
              <input type="checkbox" checked={ui.statOn(i)} disabled={modifier.type === 'ability' || modifier.type === 'proficiency'} onchange={(event) => (ui.statToggled = { ...ui.statToggled, [i]: event.currentTarget.checked })} />
              <span>{modifier.label}<span class="dim small"> · {MODIFIER_TYPES[modifier.type] ?? modifier.type}</span></span>
            </label>
            <b>{signed(modifier.value)}</b>
          </li>
        {/each}
      </ul>
      {#if stat.modifiers.some((modifier) => !modifier.enabled)}<p class="dim small">Без галочки — сейчас не действует: условие не выполнено («против страха», штраф доспеха) или бонусы одного вида не складываются. Отметь, если в этот раз действует.</p>{/if}
    {:else if stat.breakdown}
      <p class="dim">{stat.breakdown}</p>
    {/if}
    {#if stat.note}<p class="dim small">{stat.note}</p>{/if}
    {#if !stat.noRoll}
    <div class="bonus">
      <span class="dim small">Свой бонус</span>
      <button class="step" aria-label="Свой бонус меньше" onclick={() => (ui.statBonus -= 1)}>−</button>
      <b class:on={ui.statBonus !== 0}>{signed(ui.statBonus)}</b>
      <button class="step" aria-label="Свой бонус больше" onclick={() => (ui.statBonus += 1)}>+</button>
      {#if ui.statBonus !== 0}<button class="plain small" onclick={() => (ui.statBonus = 0)}>сбросить</button>{/if}
    </div>
    {/if}
    {#if ui.statRoll}
      {@const roll = ui.statRoll}
      {@const own = ui.statRollBonus}
      <div class="self-roll">
        <span class="self-total" class:nat20={natural(roll) === 'natural 20!'} class:nat1={natural(roll) === 'natural 1'}>{roll.total}</span>
        <span class="dim small roll-parts">
          {#if stat.formula}
            {#if roll.parts && roll.parts.length > 0}
              <span class="dmg-parts">
                {#each roll.parts as part, pi (pi)}
                  <span class="dmg-chip" class:precision={part.type === 'precision'}>
                    {#if part.persistent}
                      <b>{part.formula ?? part.total}</b> {part.label} (продолж.)
                    {:else}
                      <b>{part.total}</b> {part.label}{#if part.detail} ({part.detail}){:else if part.results.length} ({part.results.join('+')}){/if}
                    {/if}
                  </span>
                {/each}
              </span>
            {:else}
              {#if roll.detail}{roll.detail}{:else}{roll.results.length ? roll.results.join(' + ') : '—'}{roll.modifier - own ? ` ${signed(roll.modifier - own)}` : ''}{/if}
            {/if}{#if roll.raised}<br />урон не меньше 1{/if}
          {:else}
            d20: {roll.results[0]} {signed(roll.modifier - own)}{natural(roll) ? ` · ${natural(roll)}` : ''}
          {/if}
          {#if own}<br />свой бонус {signed(own)}{/if}
          <br />есть во вкладке «Кубики»
        </span>
      </div>
    {/if}
    <div class="row">
      {#if !stat.noRoll}<button class="primary" onclick={() => ui.rollStat()}>{ui.statRoll ? 'Ещё раз' : stat.formula ? `Бросить урон ${stat.formula}` : `Бросить d20 ${signed(ui.statValue)}`}{ui.statBonus ? ` ${signed(ui.statBonus)}` : ''}</button>{/if}
      <button onclick={() => ui.closeStat()}>Закрыть</button>
    </div>
  </div>
{/if}

<TargetPicker />
<PhoneBasicActions />
<PhoneSaveDialog />
<PhoneSummonPicker />
<PhoneRollDialog />
<PhoneCounteractDialog />

{#if connection.pendingChoice}
  <PhoneChoiceDialog
    question={connection.pendingChoice.question}
    onanswer={(choice) => connection.answerChoice(choice)}
    onpreview={(uuid) => void ui.openCard('Описание', { uuid })}
  />
{:else if workshop.question}
  <PhoneChoiceDialog
    question={workshop.question}
    onanswer={(choice) => workshop.answerQuestion(choice)}
    onpreview={(uuid) => void ui.openCard('Описание', { uuid })}
  />
{/if}

{#if game.sustainReminders.length > 0 || game.reactionReminders.length > 0}
  <div class="reaction-stack" role="region" aria-label="Напоминания хода и реакций">
    {#each game.sustainReminders as rem (rem.actorId)}
      <div class="reaction-card" role="status">
        <div class="reaction-head">
          <span class="reaction-badge">⏳ Начало хода</span>
          <b class="reaction-title">Поддержание ({rem.actorName})</b>
        </div>
        {#each rem.spells as sp (sp.spellId)}
          <div class="reaction-trigger">
            «{sp.name}» ({sp.rank} ур.{sp.auraRadius ? ` · ${sp.auraRadius} фт` : ''})
          </div>
          <div class="reaction-actions">
            <button
              type="button"
              class="primary small"
              onclick={() => {
                game.removeSpellFromSustainReminder(rem.actorId, sp.spellId);
                void heroSync.command({ type: 'sustainSpell', spellId: sp.spellId, name: sp.name, rank: sp.rank, active: true, action: 'sustain' }, rem.actorId);
              }}
            >
              Поддержать (1 д.)
            </button>
            <button
              type="button"
              class="small"
              onclick={() => {
                game.removeSpellFromSustainReminder(rem.actorId, sp.spellId);
                void heroSync.command({ type: 'sustainSpell', spellId: sp.spellId, name: sp.name, rank: sp.rank, active: false, action: 'stop' }, rem.actorId);
              }}
            >
              Снять
            </button>
          </div>
        {/each}
        <div class="reaction-actions">
          <button type="button" class="small" onclick={() => game.dismissSustainReminder(rem.actorId)}>Закрыть</button>
        </div>
      </div>
    {/each}
    {#each game.reactionReminders as rem (rem.id)}
      <div class="reaction-card" role="status">
        <div class="reaction-head">
          <span class="reaction-badge">{rem.freeAction ? '◇ Свободное' : '↺ Реакция'}</span>
          <b class="reaction-title">{rem.title}</b>
        </div>
        <div class="reaction-trigger">{rem.triggerText}</div>
        <div class="reaction-effect dim small">{rem.effectText}</div>
        <div class="reaction-actions">
          {#if !rem.freeAction}
            <button
              type="button"
              class="primary small"
              onclick={() => {
                connection.markReactionUsed(rem.actorId);
                game.clearReactionRemindersForActor(rem.actorId);
              }}
            >
              Потратил реакцию
            </button>
          {/if}
          <button type="button" class="small" onclick={() => game.dismissReactionReminder(rem.id)}>Закрыть</button>
        </div>
      </div>
    {/each}
  </div>
{/if}

{#if rollFlow.toast}
  <div class="roll-toast" role="status">{rollFlow.toast}</div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 95;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    padding-top: var(--safe-top);
    padding-bottom: var(--safe-bottom);
  }

  header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--gold);
    background: var(--bg-raised);
  }

  .back,
  .close {
    padding: 6px 12px;
    font-size: 18px;
  }

  .action {
    flex: none;
    padding: 7px 12px;
    font-size: 14px;
  }

  .notes {
    display: flex;
    flex-direction: column;
    gap: 3px;
    margin-bottom: 10px;
    padding: 8px 10px;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--bg-panel);
    font-size: 13px;
  }

  .note.met {
    color: var(--good);
  }

  .note.unmet {
    color: var(--bad);
  }

  .note.unknown {
    color: var(--warn);
  }

  .title {
    flex: 1;
    font-family: var(--font-head);
    color: var(--gold-bright);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .body {
    flex: 1;
    overflow: auto;
    padding: 12px;
  }

  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    background: rgba(0, 0, 0, 0.55);
  }

  .stat {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 61;
    max-height: 80vh;
    overflow: auto;
    padding: 14px 14px calc(14px + var(--safe-bottom));
    background: var(--bg-raised);
    border-top: 2px solid var(--gold);
    border-radius: 12px 12px 0 0;
  }

  .stat-head {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: baseline;
    gap: 4px 10px;
  }

  .stat-label {
    font-family: var(--font-head);
    font-size: 20px;
    color: var(--gold-bright);
    min-width: 0;
  }

  .stat-value {
    font-family: var(--font-head);
    font-size: 30px;
    color: var(--gold-bright);
    min-width: 0;
  }

  .stat-value.formula {
    font-size: 18px;
    text-align: right;
    overflow-wrap: anywhere;
  }

  .bonus {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
  }

  .bonus .step {
    width: 40px;
    height: 36px;
    padding: 0;
    font-size: 20px;
  }

  .bonus b {
    min-width: 34px;
    text-align: center;
    font-size: 17px;
  }

  .bonus b.on {
    color: var(--gold-bright);
  }

  .roll-parts {
    line-height: 1.5;
  }

  .plain {
    background: transparent;
    border-color: transparent;
    color: var(--text-dim);
  }

  .mods {
    list-style: none;
    margin: 10px 0;
    padding: 0;
  }

  .mods li {
    display: flex;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 0;
    border-bottom: 1px solid var(--line);
  }

  .mods li.off {
    opacity: 0.55;
  }

  .mod-line {
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .mod-line input {
    width: 18px;
    height: 18px;
  }

  .stat-value.changed {
    color: var(--good);
  }

  .row {
    display: flex;
    gap: 8px;
    margin-top: 12px;
  }

  .self-roll {
    display: flex;
    align-items: baseline;
    gap: 10px;
    margin-top: 10px;
    padding: 8px 10px;
    border: 1px solid var(--gold);
    border-radius: 8px;
  }

  .self-total {
    font-family: var(--font-head);
    font-size: 36px;
    color: var(--gold-bright);
  }

  .self-total.nat20 {
    color: var(--good);
  }

  .self-total.nat1 {
    color: var(--bad);
  }

  .row .primary {
    flex: 1;
    padding: 12px;
  }

  .dim {
    color: var(--text-dim);
  }

  .small {
    font-size: 12px;
  }

  .dmg-parts {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 4px;
    color: var(--text);
  }

  .dmg-chip {
    padding: 1px 6px;
    border: 1px solid var(--gold);
    border-radius: 8px;
    font-size: 12px;
    background: var(--bg-panel);
  }

  .dmg-chip.precision {
    border-style: dashed;
  }

  .reaction-stack {
    position: fixed;
    top: calc(10px + var(--safe-top));
    left: 10px;
    right: 10px;
    z-index: 105;
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: center;
    pointer-events: none;
  }

  .reaction-card {
    width: min(100%, 440px);
    padding: 10px 12px;
    border-radius: 10px;
    background: var(--bg-raised);
    border: 1.5px solid var(--gold);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
    display: flex;
    flex-direction: column;
    gap: 4px;
    pointer-events: auto;
  }

  .reaction-head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .reaction-badge {
    padding: 2px 7px;
    border-radius: 999px;
    background: rgba(224, 189, 106, 0.16);
    border: 1px solid var(--gold);
    color: var(--gold-bright);
    font-size: 11px;
    font-weight: 700;
  }

  .reaction-title {
    color: var(--gold-bright);
    font-size: 15px;
  }

  .reaction-trigger {
    font-size: 13px;
    color: var(--text);
  }

  .reaction-effect {
    line-height: 1.3;
  }

  .reaction-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
  }

  .reaction-actions button {
    padding: 6px 11px;
  }

  .roll-toast {
    position: fixed;
    left: 50%;
    top: calc(12px + var(--safe-top));
    transform: translateX(-50%);
    z-index: 120;
    max-width: min(90vw, 420px);
    padding: 8px 14px;
    border-radius: 999px;
    background: var(--bg-raised);
    border: 1px solid var(--gold);
    color: var(--gold-bright);
    font-size: 13px;
    font-weight: 600;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
    pointer-events: none;
  }
</style>
