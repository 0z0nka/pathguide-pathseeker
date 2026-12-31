<script lang="ts">
  import { formatCopper, type AfflictionInput, type CraftPendingInfo, type EffectDuration, type EngineCommand, type ItemActivationView, type ItemCastContext, type ItemCastingView, type ItemRowView, type ItemSpellView, type RollRequest, type SpellEntryView, type SpellView } from '@lodge/core';
  import { cardTexts, parseAfflictionFromHtml, type ParsedAffliction, type SpellContainerSpec } from '@lodge/data';
  import { Card, CustomEffect, EffectDurationDialog, Sheet, type RichContext } from '@lodge/ui';
  import type { ActorSummary, BasicActionView, CardResult, CounteractRequest, EncounterView, LibraryLabels, RollAsk, SaveRequest, SheetResult } from '../../shared/types';
  import AfflictionDialog from './AfflictionDialog.svelte';
  import AfflictionPicker from './AfflictionPicker.svelte';
  import BasicActions from './BasicActions.svelte';
  import CounteractDialog from './CounteractDialog.svelte';
  import IdentifyDialog from './IdentifyDialog.svelte';
  import LibraryPicker from './LibraryPicker.svelte';
  import RollDialog from './RollDialog.svelte';
  import SaveDialog from './SaveDialog.svelte';
  import SummonPicker from './SummonPicker.svelte';
  import { blankAffliction, buildSpellSaveAsk, buildSpellTemplate, selectedSave, type SaveChoice, labelValue } from './sheet-helpers';

  /**
   * Отдельное окно листа существа, NPC или ловушки: стат-блок со всеми способностями,
   * раскрытыми сразу. Меняется и бросает так же, как лист в главном окне; броски по цели главного окна.
   */
  interface Props {
    actorId: string;
  }

  let { actorId }: Props = $props();

  let sheet = $state<SheetResult | null>(null);
  let gone = $state(false);
  let labels = $state<LibraryLabels | null>(null);
  let conditions = $state<{ slug: string; name: string; valued: boolean }[]>([]);
  let actors = $state<ActorSummary[]>([]);
  let encounter = $state<EncounterView | null>(null);
  let message = $state('');
  let card = $state<CardResult | null>(null);
  let afflictionDraft = $state<{ targetId: string; targetName: string; parsed: ParsedAffliction } | null>(null);
  const cardAffliction = $derived(
    card ? parseAfflictionFromHtml(card.card.name, card.card.kind, cardTexts(card.card), card.card.traits.map((t) => t.slug), card.card.uuid) : null,
  );
  let cardHistory = $state<string[]>([]);
  let cardSpell = $state<{ itemId: string; rank: number | null } | null>(null);
  let cardItemId = $state<string | null>(null);
  let currentTargetId = $state<string | null>(null);
  let extraTargetIds = $state<string[]>([]);
  let rollAskQueue = $state<RollAsk[]>([]);
  const rollAsk = $derived(rollAskQueue[0] ?? null);
  let customOpen = $state(false);
  let basic = $state<{ actions: BasicActionView[] } | null>(null);
  let identifying = $state<{ item: ItemRowView; ownerId: string } | null>(null);
  let afflictionPickerOpen = $state(false);
  let picker = $state<null | { kind: string; formulaMode?: 'learn' | 'buy' | 'craft' | 'gadget' | 'spell'; spellCraft?: { uuid: string; name: string; spec: SpellContainerSpec; quantity: number; spendCoins: boolean } }>(null);
  let craftPendingModal = $state<{ actorId: string; pending: CraftPendingInfo } | null>(null);
  let craftModalDays = $state(1);
  let summonAsk = $state<null | { spell: SpellView; entryId: string; castRank: number }>(null);
  let busy = $state(false);
  let saveAsk = $state<null | (Pick<SaveRequest, 'statistic' | 'basic' | 'title'> & { dc: number | null; originId: string | null; spell?: SaveRequest['spell']; itemActivation?: SaveRequest['itemActivation']; npcAction?: SaveRequest['npcAction']; variants?: SpellView['variants']; maxTargets?: number | null; onplacetemplate?: ((shape: SpellView['areaShape'], variantId: string | null) => void) | null })>(null);
  let pendingEffect = $state<{ uuid: string; name: string; targetIds: string[]; targetName: string; rank: number | null; spellId: string | null } | null>(null);
  let reloadTimer: ReturnType<typeof setTimeout> | null = null;
  const allTargetIds = $derived([...(currentTargetId ? [currentTargetId] : []), ...extraTargetIds]);

  const actorNameOf = (id: string): string => actors.find((actor) => actor.id === id)?.name ?? (id === actorId ? (sheet?.view.name ?? '') : '');
  const partyMembers = $derived.by(() => {
    const chars = actors.filter((a) => a.type === 'character').map((a) => ({ id: a.id, name: a.name }));
    return chars.length ? chars : [{ id: actorId, name: actorNameOf(actorId) || 'Существо' }];
  });

  const afflictionTargets = $derived.by(() =>
    [...actors]
      .sort((a, b) => (a.type === 'character' ? 0 : 1) - (b.type === 'character' ? 0 : 1) || a.name.localeCompare(b.name, 'ru'))
      .map((a) => ({ id: a.id, name: a.name, line: a.line })),
  );

  async function openAfflictionModal(parsed: ParsedAffliction): Promise<void> {
    const t = await window.lodge.getTarget();
    const hero = actors.find((a) => a.type === 'character' && a.id !== actorId);
    const chosen = (t && actors.some((a) => a.id === t) ? t : null) ?? hero?.id ?? actorId;
    const casterDc =
      sheet?.view.spellcasting.entries.find((e) => typeof e.dc === 'number')?.dc ??
      sheet?.view.classDCs.find((c) => typeof c.dc === 'number')?.dc ??
      null;
    const filled = parsed.dc === null && casterDc ? { ...parsed, dc: casterDc } : parsed;
    afflictionDraft = { targetId: chosen, targetName: actorNameOf(chosen), parsed: filled };
    card = null;
  }

  let counteractAsk = $state<{ casterId: string; request: CounteractRequest } | null>(null);

  function openCounteractFromSpell(spell: SpellView): void {
    let foundEntryId: string | null = null;
    let foundSlot: number | null = null;
    if (!spell.cantrip && sheet?.view.spellcasting?.entries) {
      for (const entry of sheet.view.spellcasting.entries) {
        for (const grp of entry.groups) {
          const idx = grp.spells.findIndex((s) => s?.id === spell.id && s?.rank === spell.rank);
          if (idx >= 0) {
            foundEntryId = entry.id;
            foundSlot = entry.category === 'prepared' ? idx : null;
            break;
          }
        }
        if (foundEntryId) break;
      }
    }
    counteractAsk = {
      casterId: actorId,
      request: {
        title: spell.name,
        spellId: spell.id,
        rank: spell.rank,
        entryId: foundEntryId,
        slot: foundSlot,
        spendSlot: Boolean(foundEntryId && !spell.cantrip),
      },
    };
  }

  function openCounteractFromToken(token: { statistic: string | null; fixedMod: number | null; rankSpec: string | null; label: string }): void {
    const titlePrefix = card?.card.name;
    card = null;
    counteractAsk = {
      casterId: actorId,
      request: {
        title: titlePrefix || token.label,
        statistic: token.statistic,
        fixedMod: token.fixedMod,
        rankSpec: token.rankSpec,
      },
    };
  }

  const context = $derived<RichContext>({
    links: { ...(sheet?.links ?? {}), ...(card?.links ?? {}) },
    labels: labels ?? { checks: {}, damage: {}, shapes: {}, traits: {} },
    actions: {
      check: (check) => inlineCheck(check),
      damage: (damage) => void inlineDamage(damage, false),
      plainRoll: (r) => void inlineDamage({ formula: r.formula, types: [], label: r.label }, true),
      template: (tmpl) => placeInlineTemplate(tmpl),
      basicAction: (act) => {
        card = null;
        void runBasic(`${act.action}|${act.variant ?? ''}|${act.statistic ?? ''}`, 0, act.dc);
      },
      effect: (uuid, name, kind) => void applyEffect(uuid, name, kind, Boolean(card)),
      persistent: (formula, damageType) => void applyPersistent(formula, damageType),
      affliction: (parsed) => void openAfflictionModal(parsed),
      counteract: (req) => openCounteractFromToken(req),
      ...(card?.card.customEffect && cardItemId ? { cloneCustomEffect: () => void cloneCustomEffectToTarget() } : {}),
    },
  });

  async function load(): Promise<void> {
    const loaded = await window.lodge.actorSheet(actorId);
    if (!loaded) {
      gone = true;
      return;
    }
    gone = false;
    sheet = loaded;
    document.title = `${loaded.view.name} — Ложа Путеводителя`;
  }

  $effect(() => {
    void load();
    void window.lodge.libraryLabels().then((value) => (labels = value));
    void window.lodge.getTargets().then((t) => {
      currentTargetId = t.primary;
      extraTargetIds = t.extras;
    });
    void window.lodge.campaignState().then((state) => {
      conditions = state.conditions ?? [];
      actors = state.actors ?? [];
      encounter = state.encounter ?? null;
    });
    const offActor = window.lodge.onActorChanged((id) => {
      if (id !== actorId) return;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => void load(), 60);
    });
    // Кампанию закрыли или актёра убрали — окно говорит об этом, а не показывает старый лист.
    const offCampaign = window.lodge.onCampaign((state) => {
      conditions = state.conditions ?? conditions;
      actors = state.actors ?? actors;
      encounter = state.encounter ?? null;
      if (!state.actors.some((actor) => actor.id === actorId)) gone = true;
    });
    const offRoll = window.lodge.onRollAsk((request) => {
      rollAskQueue = [...rollAskQueue, request];
    });
    const offTargets = window.lodge.onTargetsChanged((t) => {
      currentTargetId = t.primary;
      extraTargetIds = t.extras;
    });
    return () => {
      offActor();
      offCampaign();
      offRoll();
      offTargets();
      if (reloadTimer) clearTimeout(reloadTimer);
    };
  });

  function note(result: { ok: boolean; error?: string; cancelled?: boolean; note?: string | null }): boolean {
    message = result.cancelled ? '' : (result.error ?? (result.ok ? (result.note ?? '') : 'Не получилось'));
    return result.ok;
  }

  async function commandTo(targetId: string, next: EngineCommand): Promise<boolean> {
    try {
      const payload = $state.snapshot(next) as EngineCommand;
      const res = await window.lodge.actorCommand(targetId, payload);
      const ok = note(res);
      if (ok && res.craftPending) {
        craftPendingModal = { actorId: targetId, pending: res.craftPending };
        craftModalDays = Math.min(1, res.craftPending.maxExtraDays || 0) || 1;
      }
      if (ok && res.sustainSavePrompt) {
        const prompt = res.sustainSavePrompt;
        saveAsk = {
          title: prompt.title,
          statistic: prompt.statistic,
          dc: prompt.dc,
          basic: prompt.basic,
          originId: targetId,
          spell: { actorId: targetId, spellId: prompt.spellId },
        };
      }
      return ok;
    } catch (err) {
      return note({ ok: false, error: err instanceof Error ? err.message : 'Не получилось' });
    }
  }

  async function command(next: EngineCommand): Promise<void> {
    await commandTo(actorId, next);
  }

  /** Удар и урон — по целям, выбранным в главном окне. */
  async function roll(request: RollRequest): Promise<void> {
    const t = await window.lodge.getTargets();
    const chosenTargets = [t.primary, ...t.extras].filter((id): id is string => Boolean(id && id !== actorId));
    const singleTarget = chosenTargets[0] ?? null;
    const full: RollRequest = request.kind === 'check' ? request : { ...request, targetId: request.targetId ?? singleTarget };
    const useTargets =
      request.kind === 'check'
        ? (request.traits?.includes('attack') ? chosenTargets : [])
        : 'targetId' in full && full.targetId && chosenTargets.length <= 1
          ? [full.targetId]
          : chosenTargets;
    const response = await window.lodge.actorRoll(actorId, $state.snapshot(full) as RollRequest, {
      ...(useTargets.length ? { targetIds: useTargets } : {}),
      ...((request.kind === 'spell-attack' || request.kind === 'spell-damage') && request.entryId ? { entryId: request.entryId } : {}),
      ...((request.kind === 'spell-attack' || request.kind === 'spell-damage') && request.slot !== undefined ? { slot: request.slot } : {}),
    });
    if (response.ok && response.result) {
      const result = response.result;
      message = `${result.title}: ${result.total}${result.kind === 'check' && result.outcomeLabel ? ` — ${result.outcomeLabel}` : ''}`;
    } else if (!response.cancelled) {
      message = response.error ?? 'Бросок не получился';
    }
  }

  async function showItem(itemId: string, rank: number | null = null): Promise<void> {
    cardHistory = [];
    cardItemId = itemId;
    const t = await window.lodge.getTargets();
    currentTargetId = t.primary;
    extraTargetIds = t.extras;
    card = await window.lodge.actorItem(actorId, itemId, rank);
    cardSpell = card?.card.kind === 'spell' ? { itemId, rank } : null;
  }

  async function showLink(uuid: string, rank: number | null = null): Promise<void> {
    const loaded = await window.lodge.libraryCard(uuid, rank);
    if (!loaded) {
      message = 'Этой записи нет в библиотеке.';
      return;
    }
    if (card) cardHistory = [...cardHistory, card.card.uuid];
    card = loaded;
    cardSpell = null;
    cardItemId = null;
  }

  function cardBack(): void {
    const previous = cardHistory[cardHistory.length - 1];
    if (!previous) return;
    cardHistory = cardHistory.slice(0, -1);
    cardSpell = null;
    cardItemId = null;
    void window.lodge.libraryCard(previous).then((loaded) => (card = loaded));
  }

  async function cloneCustomEffectToTarget(): Promise<void> {
    if (!cardItemId) return;
    const t = await window.lodge.getTargets();
    currentTargetId = t.primary;
    extraTargetIds = t.extras;
    const allTargets = [...(t.primary ? [t.primary] : []), ...t.extras].filter((id) => actors.some((a) => a.id === id));
    if (!allTargets.length) {
      message = 'Сначала выбери цель (◎ в списке боя или на карте)';
      return;
    }
    const receivers = allTargets.filter((id) => id !== actorId);
    if (!receivers.length) {
      message = 'Этот эффект уже висит на выбранном существе — выбери другую цель (◎)';
      return;
    }
    const effectName = card?.card.name ?? 'Эффект';
    const names: string[] = [];
    for (const rid of receivers) {
      const ok = await commandTo(rid, { type: 'cloneEffect', fromActorId: actorId, itemId: cardItemId });
      if (ok) names.push(actorNameOf(rid) || 'цель');
    }
    if (names.length) message = `Эффект «${effectName}» повешен на: ${names.join(', ')}`;
  }

  async function inlineDamage(damage: { formula: string; types: string[]; label: string }, plain = false): Promise<void> {
    const prefix = card?.card.name ? `${card.card.name}: ` : '';
    card = null;
    const target = await window.lodge.getTarget();
    void roll({
      kind: 'inline-damage',
      formula: damage.formula,
      types: damage.types,
      title: `${prefix}${damage.label}`,
      targetId: target && target !== actorId ? target : null,
      ...(plain ? { plain: true } : {}),
    });
  }

  function placeInlineTemplate(tmpl: { shape: string; distance: number | null; width: number | null; label: string }): void {
    if (!tmpl.distance) return;
    if (tmpl.shape !== 'burst' && tmpl.shape !== 'cone' && tmpl.shape !== 'line' && tmpl.shape !== 'emanation') return;
    const prefix = card?.card.name ? `${card.card.name}: ` : '';
    card = null;
    window.lodge.placeTemplate({
      type: tmpl.shape,
      size: tmpl.distance,
      label: `${prefix}${tmpl.label}`.trim(),
      origin: null,
      save: false,
      effect: false,
      range: null,
    });
    message = 'Область передана на карту в главном окне';
  }

  async function resolveTargets(): Promise<string[]> {
    const t = await window.lodge.getTargets();
    currentTargetId = t.primary;
    extraTargetIds = t.extras;
    const picked = [...(t.primary ? [t.primary] : []), ...t.extras].filter((id) => actors.some((actor) => actor.id === id));
    return picked.length ? picked : [actorId];
  }

  async function applyEffect(uuid: string, name: string, kind: 'effect' | 'condition', fromCard: boolean): Promise<void> {
    const targets = await resolveTargets();
    if (kind === 'condition') {
      const names: string[] = [];
      for (const tid of targets) {
        const ok = await commandTo(tid, { type: 'applyEffect', uuid, originId: actorId, value: labelValue(name) });
        if (ok && tid !== actorId) names.push(actorNameOf(tid));
      }
      if (names.length) message = `Наложено на ${names.join(', ')}: ${name}`;
      return;
    }
    pendingEffect = {
      uuid,
      name,
      targetIds: targets,
      targetName: targets.map((id) => actorNameOf(id)).filter(Boolean).join(', '),
      rank: fromCard ? (cardSpell?.rank ?? null) : null,
      spellId: fromCard ? (cardSpell?.itemId ?? null) : null,
    };
  }

  async function submitPendingEffect(duration: EffectDuration | null): Promise<void> {
    const next = pendingEffect;
    pendingEffect = null;
    if (!next) return;
    const names: string[] = [];
    for (const tid of next.targetIds) {
      const ok = await commandTo(tid, {
        type: 'applyEffect',
        uuid: next.uuid,
        originId: actorId,
        rank: next.rank,
        spellId: next.spellId,
        ...(duration ? { duration } : {}),
      });
      if (ok && tid !== actorId) names.push(actorNameOf(tid));
    }
    if (names.length) message = `Наложено на ${names.join(', ')}: ${next.name}`;
  }

  async function applyPersistent(formula: string, damageType: string): Promise<void> {
    const targets = await resolveTargets();
    const names: string[] = [];
    for (const tid of targets) {
      const ok = await commandTo(tid, { type: 'persistent', formula, damageType });
      if (ok && tid !== actorId) names.push(actorNameOf(tid));
    }
    if (names.length) message = `Продолжительный урон ${formula} наложен на ${names.join(', ')}`;
  }

  function inlineCheck(check: { check: string; dc: number | null; basic: boolean; label: string; actionId?: string }): void {
    const title = card?.card.name ?? sheet?.view.name ?? check.label;
    if (['fortitude', 'reflex', 'will'].includes(check.check)) {
      const resolvedActionId = check.actionId ?? cardItemId;
      const npcAction = sheet?.view.type !== 'character' && resolvedActionId ? { actorId, actionId: resolvedActionId } : null;
      saveAsk = { title, statistic: check.check as SaveRequest['statistic'], dc: check.dc, basic: check.basic, originId: actorId, npcAction };
      card = null;
      return;
    }
    card = null;
    void roll({ kind: 'check', statistic: check.check, dc: check.dc, title: `${check.label}: ${title}` });
  }

  function spellSave(spell: SpellView, book?: { entryId: string; slot: number | null }): void {
    const ask = buildSpellSaveAsk(actorId, spell, book);
    if (ask) {
      saveAsk = {
        ...ask,
        ...(spell.areaShape || spell.variants?.some((v) => v.areaShape) ? {
          onplacetemplate: (shape, variantId) => {
            saveAsk = null;
            spellTemplate({ ...spell, areaShape: shape ?? spell.areaShape }, book, variantId);
          },
        } : {}),
      };
    }
  }

  /** Единая кнопка «Сотворить» в окне стат-блока существа (v0.5.4). */
  async function castSpell(spell: SpellView, entry: SpellEntryView, rank: number, slot: number | null): Promise<void> {
    const effectiveRank = rank || spell.rank;
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'summon' && spell.summon) {
      summonAsk = { spell, entryId: entry.id, castRank: effectiveRank };
      return;
    }
    if (channel === 'counteract') {
      openCounteractFromSpell(spell);
      return;
    }
    if (channel === 'attack') {
      await roll({ kind: 'spell-attack', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot });
      return;
    }
    if (channel === 'save') {
      spellSave({ ...spell, rank: effectiveRank }, { entryId: entry.id, slot });
      return;
    }
    if (channel === 'direct-damage') {
      await roll({ kind: 'spell-damage', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot });
      return;
    }
    const tids = await resolveTargets();
    if (spell.areaShape && !tids.length && !spell.effect) {
      spellTemplate(spell);
      return;
    }
    const res = await window.lodge.castSpellDirect(actorId, {
      spellId: spell.id,
      spellName: spell.name,
      entryId: entry.id,
      slot,
      rank: effectiveRank,
      targetIds: tids,
      spendSlot: !spell.cantrip,
    });
    if (res.ok && res.note) message = res.note;
    else if (!res.ok && !res.canceled && res.error) message = res.error;
  }

  async function castItemSpell(
    item: ItemCastingView,
    spell: ItemSpellView,
    ctx: { itemId: string; name: string; kind: ItemCastContext['kind']; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null },
    needOvercharge: boolean,
  ): Promise<void> {
    if (!spell.uuid) return;
    if (needOvercharge) {
      const res = await window.lodge.overchargeWand(actorId, item.itemId);
      if (res.note) message = res.note;
      if (!res.ok) return;
    }
    const itemCast: ItemCastContext = {
      kind: ctx.kind,
      itemId: ctx.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(ctx.staffPayMode ? { staffPayMode: ctx.staffPayMode } : {}),
      ...(ctx.spontaneousEntryId !== undefined ? { spontaneousEntryId: ctx.spontaneousEntryId } : {}),
      ...(needOvercharge ? { alreadySpent: true } : {}),
    };
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'attack') {
      await roll({ kind: 'spell-attack', spellId: spell.uuid, rank: spell.rank, itemCast });
      return;
    }
    if (channel === 'save' && spell.save) {
      const statistic = (['fortitude', 'reflex', 'will'].includes(spell.save.statistic) ? spell.save.statistic : 'reflex') as SaveRequest['statistic'];
      saveAsk = {
        title: `${spell.name} (${item.name})`,
        statistic,
        dc: spell.dc ?? spell.save.dc ?? null,
        basic: spell.save.basic,
        variants: spell.variants, maxTargets: spell.maxTargets,
        originId: actorId,
        spell: { actorId, spellId: spell.uuid, rank: spell.rank, hasDamage: Boolean(spell.damage), spendItemCast: !needOvercharge, itemCast },
      };
      return;
    }
    if (channel === 'direct-damage') {
      await roll({ kind: 'spell-damage', spellId: spell.uuid, rank: spell.rank, itemCast });
      return;
    }
    const tids = await resolveTargets();
    const res = await window.lodge.castSpellDirect(actorId, {
      spellUuid: spell.uuid,
      spellName: `${spell.name} (${item.name})`,
      rank: spell.rank,
      targetIds: tids,
      spendSlot: !needOvercharge,
      itemCast,
    });
    if (res.ok && res.note) message = res.note;
    else if (!res.ok && !res.canceled && res.error) message = res.error;
  }

  function buildCardSpellManualActions(loaded: CardResult): { label: string; title?: string; onRun: () => void }[] | null {
    if (loaded.card.kind !== 'spell' || !cardSpell) return null;
    const rank = cardSpell.rank ?? 1;
    const bookSpell = sheet?.view.spellcasting.entries.flatMap((e) => e.groups.flatMap((g) => g.spells)).find((s) => s?.id === cardSpell!.itemId) ?? null;
    if (!bookSpell) return null;
    const actions: { label: string; title?: string; onRun: () => void }[] = [];
    if (bookSpell.attack) actions.push({ label: 'Атака', onRun: () => { card = null; void roll({ kind: 'spell-attack', spellId: bookSpell.id, rank }); } });
    if (bookSpell.save) actions.push({ label: 'Спасбросок', onRun: () => { card = null; spellSave(bookSpell); } });
    if (bookSpell.damage) actions.push({ label: bookSpell.damageKind === 'healing' ? 'Лечение' : 'Урон', onRun: () => { card = null; void roll({ kind: 'spell-damage', spellId: bookSpell.id, rank }); } });
    actions.push({ label: 'Эффект', onRun: () => { card = null; void resolveTargets().then((tids) => window.lodge.castSpellDirect(actorId, { spellId: bookSpell.id, spellName: bookSpell.name, rank, targetIds: tids, spendSlot: false })).then((r) => { if (r.ok && r.note) message = r.note; }); } });
    if (bookSpell.areaShape) actions.push({ label: 'Шаблон', onRun: () => { card = null; spellTemplate(bookSpell); } });
    return actions.length ? actions : null;
  }

  function itemActivationSave(act: ItemActivationView): void {
    if (!act.save) return;
    const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
    saveAsk = {
      title,
      statistic: act.save.statistic,
      dc: act.save.dc,
      basic: act.save.basic,
      originId: actorId,
      itemActivation: { actorId, itemId: act.itemId, activationId: act.activationId },
    };
  }

  function spellTemplate(spell: SpellView, book?: { entryId: string; slot: number | null }, variantId?: string | null): void {
    const req = buildSpellTemplate(actorId, spell);
    if (!req) return;
    if (req.origin && variantId) req.origin.variantId = variantId;
    if (req.origin && book) req.origin.book = { ...book, spendSlot: !spell.cantrip };
    window.lodge.placeTemplate($state.snapshot(req));
    message = 'Шаблон заклинания передан на карту в главном окне';
  }

  async function openBasic(): Promise<void> {
    currentTargetId = await window.lodge.getTarget();
    basic = { actions: await window.lodge.basicActions(actorId) };
  }

  async function runBasic(key: string, map: 0 | 1 | 2, dc: number | null = null): Promise<void> {
    basic = null;
    const [actionSlug] = key.split('|');
    const allowSelf = actionSlug === 'treat-wounds' || actionSlug === 'battle-medicine' || actionSlug === 'repair';
    const t = await window.lodge.getTargets();
    const targetIds = [t.primary, ...t.extras].filter((id): id is string => Boolean(id && (allowSelf || id !== actorId)));
    const res = await window.lodge.basicAction(actorId, {
      key,
      map,
      targetId: targetIds[0] ?? null,
      ...(targetIds.length > 1 ? { targetIds } : {}),
      ...(dc ? { dc } : {}),
    });
    note(res);
  }

  const saveCandidates = $derived.by(() => {
    const ids = new Set(encounter?.combatants.map((combatant) => combatant.actorId) ?? []);
    return ids.size ? actors.filter((actor) => ids.has(actor.id)) : actors;
  });

  const savePreselected = $derived.by(() => {
    if (!saveAsk) return [];
    const candidateIds = new Set(saveCandidates.map((actor) => actor.id));
    const selected = allTargetIds.filter((id) => candidateIds.has(id));
    if (selected.length || saveAsk.variants?.some((v) => v.vitality)) return selected;
    const origin = actors.find((actor) => actor.id === saveAsk!.originId);
    const enemyOf = origin?.alliance === 'opposition' ? 'party' : 'opposition';
    return saveCandidates.filter((actor) => actor.alliance === enemyOf).map((actor) => actor.id);
  });

  async function submitSave(choice: SaveChoice): Promise<void> {
    const ask = saveAsk;
    saveAsk = null;
    if (!ask) return;
    const request: SaveRequest = { ...selectedSave(ask.spell, choice, ask.variants), title: ask.title, originId: ask.originId, damageEventId: null, itemActivation: ask.itemActivation ?? null, npcAction: ask.npcAction ?? null };
    note(await window.lodge.saveRoll($state.snapshot(request) as SaveRequest));
  }

  const pickerTabs = $derived(
    picker?.kind === 'equipment'
      ? [{ id: 'equipment', label: 'Снаряжение' }]
      : [
          { id: 'effect', label: 'Эффекты' },
          { id: 'feat', label: 'Черты' },
          { id: 'spell', label: 'Заклинания' },
          { id: 'action', label: 'Действия' },
          { id: 'equipment', label: 'Снаряжение' },
        ],
  );
  const pickerTitle = $derived(
    picker?.formulaMode === 'learn'
      ? 'Выучить формулу'
      : picker?.formulaMode === 'buy'
        ? 'Купить формулу'
        : picker?.formulaMode === 'craft'
          ? 'Изготовить без формулы'
          : picker?.formulaMode === 'spell'
            ? `Заклинание: ${picker.spellCraft?.name ?? ''}`
            : picker?.formulaMode === 'gadget'
            ? 'Подготовить дневной гаджет'
            : picker?.kind === 'equipment'
              ? 'Добавить предмет'
              : 'Добавить в лист',
  );

  async function pick(uuid: string, count = 1, duration: EffectDuration | null = null, spellUuid: string | null = null, spendCoins = true): Promise<void> {
    if (!picker || busy) return;
    busy = true;
    let ok = false;
    if (picker.formulaMode === 'learn') {
      ok = await commandTo(actorId, { type: 'addFormula', uuid, buy: false });
    } else if (picker.formulaMode === 'buy') {
      ok = await commandTo(actorId, { type: 'addFormula', uuid, buy: true });
    } else if (picker.formulaMode === 'craft') {
      picker = null;
      busy = false;
      await commandTo(actorId, {
        type: 'craftItem',
        uuid,
        quantity: count,
        spendCoins,
        hasFormula: false,
        ...(spellUuid ? { spellUuid } : {}),
        step: 'check',
      });
      return;
    } else if (picker.formulaMode === 'spell' && picker.spellCraft) {
      const qty = picker.spellCraft.quantity;
      const spend = picker.spellCraft.spendCoins;
      picker = null;
      busy = false;
      await commandTo(actorId, {
        type: 'craftItem',
        uuid,
        quantity: qty,
        spendCoins: spend,
        hasFormula: true,
        ...(spellUuid ? { spellUuid } : {}),
        step: 'check',
      });
      return;
    } else if (picker.formulaMode === 'gadget') {
      ok = await commandTo(actorId, { type: 'inventorPrepGadget', uuid });
    } else {
      ok = await commandTo(actorId, {
        type: 'addItem',
        uuid,
        ...(spellUuid ? { spellUuid } : {}),
        ...(duration ? { duration } : {}),
      });
    }
    if (ok) picker = null;
    busy = false;
  }

  async function runExploit(prefer: 'auto' | 'mortal' | 'antithesis'): Promise<void> {
    if (!currentTargetId || currentTargetId === actorId) {
      message = 'Сначала выберите цель (врага) на панели боя или карты';
      return;
    }
    const res = await window.lodge.actorExploitVulnerability(actorId, currentTargetId, prefer);
    if (!res.ok && !res.cancelled && res.error) message = res.error;
    else if (res.note) message = res.note;
  }

  function answerRoll(input: Parameters<typeof window.lodge.answerRoll>[1]): void {
    const current = rollAskQueue[0];
    if (!current) return;
    rollAskQueue = rollAskQueue.slice(1);
    window.lodge.answerRoll(current.id, input);
  }
</script>

<svelte:window onkeydown={(event) => event.key === 'Escape' && (identifying ? (identifying = null) : basic ? (basic = null) : pendingEffect ? (pendingEffect = null) : saveAsk ? (saveAsk = null) : picker ? (picker = null) : card ? (card = null) : null)} />

<div class="statblock">
  {#if gone}
    <p class="dim center">Этого существа в открытой кампании больше нет. Окно можно закрыть.</p>
  {:else if sheet}
    {#if message}<p class="message">{message} <button class="plain" onclick={() => (message = '')}>×</button></p>{/if}
    <Sheet
      view={sheet.view}
      {context}
      {conditions}
      oncommand={(next) => void command(next)}
      onitem={(id) => void showItem(id)}
      onspell={(id, rank) => void showItem(id, rank)}
      onlink={(uuid, rank) => void showLink(uuid, rank ?? null)}
      onadd={(kind) => (picker = { kind })}
      onportrait={(clear) => void window.lodge.actorPortrait(actorId, clear).then(note)}
      onroll={(request) => void roll(request)}
      onuse={(itemId) => void resolveTargets().then((tids) => window.lodge.actorUse(actorId, itemId, tids.filter((id) => id !== actorId))).then(note)}
      onaction={(key) => void runBasic(key, 0)}
      onbasic={() => void openBasic()}
      onsave={spellSave}
      oncounteract={(spell) => openCounteractFromSpell(spell)}
      onactivatesave={itemActivationSave}
      ontemplate={spellTemplate}
      oncustom={() => (customOpen = true)}
      onidentify={(item) => (identifying = { item, ownerId: actorId })}
      onrepair={(itemId) => void window.lodge.repairShield(actorId, itemId).then((r) => { if (!r.ok && !r.cancelled && r.error) message = r.error; })}
      onafflictionsave={(id) => void window.lodge.afflictionSave(actorId, id).then((r) => { if (!r.ok && !r.cancelled && r.error) message = r.error; })}
      ontreataffliction={(id) => void window.lodge.treatAffliction(actorId, id).then((r) => { if (!r.ok && !r.cancelled && r.error) message = r.error; })}
      onselectactor={(id) => {
        const target = actors.find((a) => a.id === id);
        if (target) void window.lodge.openStatblock(id, target.name);
      }}
      onrolldamage={(dmg) => void inlineDamage(dmg)}
      onapplyaffliction={(parsed) => void openAfflictionModal(parsed)}
      onpickaffliction={() => (afflictionPickerOpen = true)}
      onpickFormula={(mode) => (picker = { kind: 'equipment', formulaMode: mode })}
      onpickCraftSpell={(formula, quantity, spendCoins) => {
        if (!formula.spellSlot) return;
        picker = { kind: 'equipment', formulaMode: 'spell', spellCraft: { uuid: formula.uuid, name: formula.name, spec: formula.spellSlot, quantity, spendCoins } };
      }}
      onsummon={(spell, entryId, rank) => (summonAsk = { spell, entryId, castRank: rank })}
      onexploit={(prefer) => void runExploit(prefer)}
      onactionrecharge={(itemId) => void command({ type: 'startRecharge', itemId })}
      oncastspell={(spell, entry, rank, slot) => void castSpell(spell, entry, rank, slot)}
      oncastitemspell={(item, spell, ctx, needOvercharge) => void castItemSpell(item, spell, ctx, needOvercharge)}
    />
  {:else}
    <p class="dim center">Лист собирается…</p>
  {/if}
</div>

{#if card}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade" onclick={(event) => event.target === event.currentTarget && (card = null)}>
    <div class="card-dialog">
      <div class="card-bar">
        {#if cardHistory.length > 0}<button class="plain" onclick={cardBack}>← Назад</button>{/if}
        {#if allTargetIds.length}<span class="dim small">эффекты: {allTargetIds.map((id) => actorNameOf(id)).filter(Boolean).join(', ')}</span>{/if}
        <span class="spacer"></span>
        {#if cardAffliction}
          <button
            class="plain"
            onclick={() => cardAffliction && void openAfflictionModal(cardAffliction)}
          >
            Наложить недуг…
          </button>
        {/if}
        <button class="plain" onclick={() => (card = null)}>Закрыть</button>
      </div>
      <div class="card-host"><Card card={card.card} {context} page={card.page} spellManualActions={buildCardSpellManualActions(card)} onlink={(uuid, rank) => void showLink(uuid, rank ?? null)} /></div>
    </div>
  </div>
{/if}

{#if afflictionPickerOpen}
  <AfflictionPicker
    actorName={sheet?.view.name ?? ''}
    onpick={(parsed) => {
      afflictionPickerOpen = false;
      void openAfflictionModal(parsed);
    }}
    oncustom={() => {
      afflictionPickerOpen = false;
      void openAfflictionModal(blankAffliction());
    }}
    oncard={(uuid) => {
      afflictionPickerOpen = false;
      void showLink(uuid);
    }}
    onclose={() => (afflictionPickerOpen = false)}
  />
{/if}

{#if afflictionDraft}
  <AfflictionDialog
    actorName={afflictionDraft.targetName}
    parsed={afflictionDraft.parsed}
    targets={afflictionTargets}
    initialTargetId={afflictionDraft.targetId}
    onsubmit={(affliction: AfflictionInput, chosenTargetId?: string) => {
      const t = chosenTargetId || afflictionDraft!.targetId;
      afflictionDraft = null;
      void commandTo(t, { type: 'applyAffliction', affliction }).then((ok) => {
        if (ok && !message) message = `Недуг «${affliction.name}» наложен на ${actorNameOf(t)}.`;
      });
    }}
    oncancel={() => (afflictionDraft = null)}
  />
{/if}

{#if customOpen && sheet}
  <CustomEffect
    actorName={sheet.view.name}
    skills={sheet.view.skills.map((skill) => ({ slug: skill.slug, label: skill.label, lore: Boolean(skill.lore) }))}
    onsubmit={(next) => {
      customOpen = false;
      void command(next);
    }}
    oncancel={() => (customOpen = false)}
  />
{/if}

{#if rollAsk}
  <RollDialog
    preview={rollAsk.preview}
    onswitchvariant={rollAsk.context
      ? (variantId) => {
          const ctx = rollAsk!.context!;
          const v = rollAsk!.preview.variants?.find((item) => item.id === variantId);
          if (!v) return Promise.resolve(null);
          const nextReq = { ...$state.snapshot(ctx.request), variantId: v.id, overlayId: v.overlayId, actions: v.actions } as RollRequest;
          return window.lodge.previewRoll(ctx.actorId, nextReq, {
            ...(ctx.targetIds?.length ? { targetIds: $state.snapshot(ctx.targetIds) } : {}),
            ...(ctx.entryId ? { entryId: ctx.entryId } : {}),
            ...(ctx.slot !== undefined ? { slot: ctx.slot } : {}),
            ...(ctx.spendSlot !== undefined ? { spendSlot: ctx.spendSlot } : {}),
          });
        }
      : undefined}
    onroll={(input) => answerRoll(input)}
    oncancel={() => answerRoll(null)}
  />
{/if}

{#if craftPendingModal}
  {@const p = craftPendingModal.pending}
  {@const aid = craftPendingModal.actorId}
  {@const clamped = Math.max(1, Math.min(p.maxExtraDays || 1, craftModalDays))}
  {@const reduced = Math.max(p.halfPriceCp, p.batchPriceCp - p.perDayCp * clamped)}
  <div class="shade" role="dialog" aria-label="Завершение изготовления">
    <div class="dialog" style="width: min(440px, 92vw); padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; background: var(--bg-raised); border: 1px solid var(--gold); border-radius: var(--radius);">
      <h3 style="margin:0">{p.name}{p.quantity > 1 ? ` ×${p.quantity}` : ''} — проверка пройдена</h3>
      <div class="small">Подготовка: <b>{p.setupDays} дн.</b> · сырьё (50%): <b>{formatCopper(p.halfPriceCp)}</b></div>
      {#if p.remainderCp > 0}
        <div class="dim small">Остаток стоимости: {formatCopper(p.remainderCp)} · скидка: {formatCopper(p.perDayCp)}/день</div>
      {/if}
      <div style="display:flex; flex-direction:column; gap:8px; margin-top:4px;">
        <button
          class="primary"
          onclick={() => {
            craftPendingModal = null;
            void commandTo(aid, { type: 'craftItem', uuid: p.uuid, quantity: p.quantity, extraDays: 0, spendCoins: p.spendCoins, hasFormula: p.hasFormula, ...(p.spellUuid ? { spellUuid: p.spellUuid } : {}), step: 'finish', outcome: p.outcome });
          }}
        >
          Доплатить остаток сразу{p.spendCoins ? ` (${formatCopper(p.batchPriceCp)})` : ''} · {p.setupDays} дн.
        </button>
        {#if p.maxExtraDays > 0}
          <div style="display:flex; align-items:center; gap:8px;">
            <label class="small">Доп. дни: <input type="number" min="1" max={p.maxExtraDays} bind:value={craftModalDays} style="width:60px" /></label>
            <button
              style="flex:1"
              onclick={() => {
                craftPendingModal = null;
                void commandTo(aid, { type: 'craftItem', uuid: p.uuid, quantity: p.quantity, extraDays: clamped, spendCoins: p.spendCoins, hasFormula: p.hasFormula, ...(p.spellUuid ? { spellUuid: p.spellUuid } : {}), step: 'finish', outcome: p.outcome });
              }}
            >
              Доработать ({p.setupDays + clamped} дн.{p.spendCoins ? ` · ${formatCopper(reduced)}` : ''})
            </button>
          </div>
        {/if}
        <button class="plain" onclick={() => (craftPendingModal = null)}>Отмена</button>
      </div>
    </div>
  </div>
{/if}

{#if picker}
  {@const actorTraditions = sheet?.view.spellcasting.entries.map((e) => e.tradition).filter((t): t is string => Boolean(t)) ?? []}
  <LibraryPicker
    title={pickerTitle}
    tabs={pickerTabs}
    {busy}
    actorLevel={sheet?.view.level ?? null}
    craftMode={picker.formulaMode === 'craft'}
    preferTraditions={actorTraditions}
    spellOnly={picker.formulaMode === 'spell' && picker.spellCraft ? { uuid: picker.spellCraft.uuid, name: picker.spellCraft.name, spec: picker.spellCraft.spec, count: picker.spellCraft.quantity, spendCoins: picker.spellCraft.spendCoins } : null}
    onpick={(uuid, count, duration, spellUuid, spendCoins) => void pick(uuid, count, duration, spellUuid, spendCoins)}
    onclose={() => (picker = null)}
  />
{/if}

{#if summonAsk}
  <SummonPicker
    {actorId}
    spell={summonAsk.spell}
    entryId={summonAsk.entryId}
    castRank={summonAsk.castRank}
    onclose={() => (summonAsk = null)}
    onsummoned={(msg) => (message = msg)}
  />
{/if}

{#if saveAsk}
  <SaveDialog
    title={saveAsk.title}
    statistic={saveAsk.statistic}
    dc={saveAsk.dc}
    basic={saveAsk.basic}
    candidates={saveCandidates}
    preselected={savePreselected}
    originId={saveAsk.originId}
    spellId={saveAsk.spell?.spellId ?? null}
    variants={saveAsk.variants}
    maxTargets={saveAsk.maxTargets}
    onplacetemplate={saveAsk.onplacetemplate ?? null}
    onsubmit={(choice) => void submitSave(choice)}
    oncancel={() => (saveAsk = null)}
  />
{/if}

{#if pendingEffect}
  <EffectDurationDialog
    effectName={pendingEffect.name}
    targetName={pendingEffect.targetName}
    onsubmit={(duration) => void submitPendingEffect(duration)}
    oncancel={() => (pendingEffect = null)}
  />
{/if}

{#if basic}
  {@const tgtName = currentTargetId && currentTargetId !== actorId ? actorNameOf(currentTargetId) || null : null}
  <BasicActions
    actorName={sheet?.view.name ?? ''}
    actions={basic.actions}
    targetName={tgtName}
    onrun={(key, map) => void runBasic(key, map)}
    onclose={() => (basic = null)}
  />
{/if}

{#if identifying}
  <IdentifyDialog
    item={identifying.item}
    ownerId={identifying.ownerId}
    party={partyMembers}
    onclose={() => (identifying = null)}
  />
{/if}

{#if counteractAsk}
  <CounteractDialog
    casterId={counteractAsk.casterId}
    casterName={sheet?.view.name ?? ''}
    {actors}
    initialTargetId={currentTargetId ?? null}
    request={counteractAsk.request}
    onclose={() => (counteractAsk = null)}
    ondone={(msg) => {
      if (msg) message = msg;
    }}
  />
{/if}

<style>
  .statblock {
    height: 100vh;
    overflow-y: auto;
    padding: 0;
    background: var(--bg);
    box-sizing: border-box;
  }

  .center {
    text-align: center;
    margin-top: 40vh;
  }

  .dim {
    color: var(--text-dim);
  }

  .message {
    position: sticky;
    top: 8px;
    z-index: 5;
    margin: 8px 12px 0;
    padding: 6px 10px;
    background: var(--bg-panel);
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    font-size: 13.5px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .plain {
    background: transparent;
    border-color: var(--line-strong);
    padding: 2px 8px;
    font-size: 12.5px;
    color: var(--text-dim);
  }

  .shade {
    position: fixed;
    inset: 0;
    z-index: 70;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.65);
  }

  .card-dialog {
    width: min(520px, 94vw);
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--bg-raised);
    border: 1px solid var(--edge);
    border-radius: var(--radius);
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.65);
  }

  .card-bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-panel);
  }

  .spacer {
    flex: 1;
  }

  .card-host {
    overflow-y: auto;
    padding: 12px 14px;
  }
</style>
