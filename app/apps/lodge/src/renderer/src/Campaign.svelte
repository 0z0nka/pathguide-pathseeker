<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { Builder, Card, CustomEffect, EffectDurationDialog, ItemIcon, PdfExportDialog, Sheet, sheetTabToBuilderSection, type BuilderApi, type BuilderSection, type PdfDialogOptions, type RichContext } from '@lodge/ui';
  import { formatCopper, type AfflictionInput, type AfflictionView, type CraftPendingInfo, type EffectDuration, type FormulaEntryView, type ItemActivationView, type ItemCastContext, type ItemCastingView, type ItemRowView, type ItemSpellView, type SpellEntryView, type SpellSummonView, type SpellView } from '@lodge/core';
  import { epochDayOf, golarionDate, localIsoDate } from '@lodge/core/map';
  import { cardTexts, parseAfflictionFromHtml, type ParsedAffliction, type SpellContainerSpec } from '@lodge/data';
  import AfflictionDialog from './AfflictionDialog.svelte';
  import AfflictionPicker from './AfflictionPicker.svelte';
  import AfflictionTurnDialog from './AfflictionTurnDialog.svelte';
  import type {
    ActorSummary,
    ApplyDamageRequest,
    BasicActionView,
    CampaignSettings,
    CampaignState,
    CardResult,
    ChoiceRequest,
    CommandResult,
    CounteractRequest,
    EncounterCommand,
    EngineCommand,
    JournalEvent,
    LibraryLabels,
    MapAuraPrompt,
    RollRequest,
    SaveRequest,
    PendingTemplate,
    PhoneCharacterDecision,
    PhoneCharacterNotice,
    PhoneDeviceView,
    SceneCommand,
    SheetResult,
    StrikeFollowUpSpec,
    SustainReminder,
    TemplateData,
    TurnAfflictionPrompt,
  } from '../../shared/types';
  import BasicActions from './BasicActions.svelte';
  import Calendar from './Calendar.svelte';
  import CounteractDialog from './CounteractDialog.svelte';
  import Clock from './Clock.svelte';
  import PhoneConflicts from './PhoneConflicts.svelte';
  import IdentifyDialog from './IdentifyDialog.svelte';
  import Journal from './Journal.svelte';
  import LibraryPicker from './LibraryPicker.svelte';
  import MapCameraBindDialog from './MapCameraBindDialog.svelte';
  import MapView from './MapView.svelte';
  import { CameraRuntime } from './camera-runtime.svelte';
  import SaveDialog from './SaveDialog.svelte';
  import SummonPicker from './SummonPicker.svelte';
  import { blankAffliction, buildSpellSaveAsk, buildSpellTemplate, selectedSave, type SaveChoice, labelValue } from './sheet-helpers';
  import Tracker from './Tracker.svelte';

  interface Props {
    activeScreen?: 'actors' | 'map';
    showRoster?: boolean;
    showSide?: boolean;
    conflictsOpen?: boolean;
    phones?: PhoneDeviceView[];
    phoneCharacters?: PhoneCharacterNotice[];
    onopenMap?: () => void;
    onopenActors?: () => void;
    onmeta?: (meta: {
      campaign: { id: string; name: string } | null;
      backups: number;
      settings: CampaignSettings;
      party: { id: string; name: string }[];
    }) => void;
  }

  let {
    activeScreen = 'actors',
    showRoster = $bindable(true),
    showSide = $bindable(true),
    conflictsOpen = $bindable(false),
    phones = [],
    phoneCharacters = [],
    onopenMap,
    onopenActors,
    onmeta,
  }: Props = $props();

  /** Экран кампании: выбор кампании, список участников, лист выбранного, справа — часы, бой и журнал. */
  let info = $state<CampaignState | null>(null);
  let labels = $state<LibraryLabels | null>(null);
  let selected = $state<string | null>(null);
  let sheet = $state<SheetResult | null>(null);
  let message = $state('');
  let busy = $state(false);
  let rosterSearch = $state('');
  let addMenuOpen = $state(false);
  let rightMode = $state<'split' | 'combat' | 'journal'>('split');

  let newName = $state('');
  /** «День 1» новой кампании — земная дата; по умолчанию сегодня . */
  let newStart = $state(localIsoDate(Date.now()));
  const newStartDate = $derived(epochDayOf(newStart) === null ? null : golarionDate(epochDayOf(newStart)!));
  /** Что добавляем из библиотеки: актёра в кампанию, существ во встречу, запись в лист или формулу ремесла. */
  let picker = $state<
    | null
    | { mode: 'actor' }
    | { mode: 'encounter' }
    | { mode: 'item'; kind: string }
    | { mode: 'formula-learn' }
    | { mode: 'formula-buy' }
    | { mode: 'formula-craft' }
    | { mode: 'formula-spell'; uuid: string; name: string; spec: SpellContainerSpec; quantity: number; spendCoins: boolean }
    | { mode: 'gadget' }
  >(null);
  let summonAsk = $state<null | { actorId: string; spell: Pick<SpellView, 'id' | 'name' | 'cantrip'> & { summon?: SpellSummonView | null }; entryId: string; castRank: number; itemCast?: ItemCastContext | null; hasSlot?: boolean }>(null);
  let pickerStatus = $state('');
  $effect(() => {
    if (!picker) pickerStatus = '';
  });
  let card = $state<CardResult | null>(null);
  let cardBasicAction = $state<{ label: string; map?: boolean; key: string; actorId: string } | null>(null);
  let phoneChoiceWait = $state<import('../../shared/types').PhoneChoiceWait | null>(null);
  let protocolMismatch = $state<import('../../shared/types').ProtocolMismatchNotice | null>(null);
  let afflictionPickerFor = $state<string | null>(null);
  let afflictionDraft = $state<{ targetId: string; targetName: string; parsed: ParsedAffliction } | null>(null);
  let afflictionTurn = $state<{ eventId: number | null; prompts: TurnAfflictionPrompt[] } | null>(null);
  const afflictionTargetList = $derived.by(() =>
    [...(info?.actors ?? [])]
      .sort((a, b) => (a.type === 'character' ? 0 : 1) - (b.type === 'character' ? 0 : 1) || a.name.localeCompare(b.name, 'ru'))
      .map((a) => ({ id: a.id, name: a.name, line: a.line })),
  );
  function defaultAfflictionTarget(originId: string | null): string | null {
    const actors = info?.actors ?? [];
    if (targetId && actors.some((a) => a.id === targetId)) return targetId;
    if (originId) {
      const origin = actors.find((a) => a.id === originId);
      if (origin && origin.type !== 'npc' && origin.type !== 'hazard') return origin.id;
    }
    const hero = actors.find((a) => a.type === 'character');
    if (hero) return hero.id;
    return selected ?? actors[0]?.id ?? null;
  }
  function openAfflictionDraft(parsed: ParsedAffliction, preferTargetId: string | null = null): void {
    const t =
      preferTargetId && info?.actors.some((a) => a.id === preferTargetId)
        ? preferTargetId
        : defaultAfflictionTarget(cardActor ?? selected);
    if (!t) return;
    const casterDc =
      sheet?.view.spellcasting.entries.find((e) => typeof e.dc === 'number')?.dc ??
      sheet?.view.classDCs.find((c) => typeof c.dc === 'number')?.dc ??
      null;
    const filled = parsed.dc === null && casterDc ? { ...parsed, dc: casterDc } : parsed;
    afflictionDraft = { targetId: t, targetName: info?.actors.find((a) => a.id === t)?.name ?? '', parsed: filled };
  }
  const cardAffliction = $derived(
    card ? parseAfflictionFromHtml(card.card.name, card.card.kind, cardTexts(card.card), card.card.traits.map((t) => t.slug), card.card.uuid) : null,
  );
  /** Карточка открыта из листа этого актёра: проверки в ней бросаются за него. */
  let cardActor = $state<string | null>(null);
  let cardHistory = $state<string[]>([]);
  let choice = $state<ChoiceRequest | null>(null);
  /** Поиск в вопросе правил: «Выбери божество» — это больше четырёхсот вариантов. */
  let choiceSearch = $state('');
  const choiceList = $derived.by(() => {
    if (!choice) return [];
    const needle = choiceSearch.trim().toLowerCase().replace(/ё/g, 'е');
    return choice.question.choices.map((option, index) => ({ option, index })).filter(({ option }) => !needle || option.label.toLowerCase().replace(/ё/g, 'е').includes(needle));
  });
  let confirmRemove = $state<ActorSummary | null>(null);
  /** Журнал событий открытой кампании. */
  let journal = $state<JournalEvent[]>([]);
  /** Основная цель ударов, урона и эффектов (красная ◎) и дополнительные цели только для эффектов (жёлтые ◎). */
  let targetId = $state<string | null>(null);
  let extraTargetIds = $state<string[]>([]);
  const allTargetIds = $derived([...(targetId ? [targetId] : []), ...extraTargetIds]);

  function toggleTarget(id: string): void {
    if (targetId === id) {
      targetId = null;
      return;
    }
    if (extraTargetIds.includes(id)) {
      extraTargetIds = extraTargetIds.filter((item) => item !== id);
      return;
    }
    if (targetId === null) targetId = id;
    else extraTargetIds = [...extraTargetIds, id];
  }

  function setPrimaryTarget(id: string | null): void {
    targetId = id;
    if (id && extraTargetIds.includes(id)) {
      extraTargetIds = extraTargetIds.filter((item) => item !== id);
    }
  }

  function clearTargets(): void {
    targetId = null;
    extraTargetIds = [];
  }
  let confirmDelete = $state<{ id: string; name: string } | null>(null);
  let basic = $state<{ actorId: string; actions: BasicActionView[] } | null>(null);
  let saveAsk = $state<null | (Pick<SaveRequest, 'statistic' | 'basic' | 'title'> & { dc: number | null; originId: string | null; damageEventId?: number | null; spell?: SaveRequest['spell']; itemActivation?: SaveRequest['itemActivation']; npcAction?: SaveRequest['npcAction']; npcAura?: SaveRequest['npcAura']; turnItemRef?: SaveRequest['turnItemRef']; targets?: string[]; variants?: SpellView['variants']; maxTargets?: number | null; onplacetemplate?: ((shape: SpellView['areaShape'], variantId: string | null) => void) | null })>(null);
  let mapAuraPrompts = $state<MapAuraPrompt[]>([]);
  let bindOpen = $state(false);
  let externalTrails = $state<import('../../shared/types').MapTrailSyncPayload | null>(null);
  const camera = new CameraRuntime({
    getScene: () => info?.scene ?? null,
    getActors: () => info?.actors ?? [],
    getCampaignId: () => info?.campaign?.id ?? null,
    runSceneCommand: (cmd) => sceneCommand(cmd),
  });
  let customFor = $state<string | null>(null);
  /** Что в центре: лист выбранного, конструктор или календарь (открывается с часов). */
  let center = $state<'sheet' | 'calendar' | 'builder'>('sheet');
  let builderInitialSection = $state<BuilderSection>('basics');
  /** Конструктор перечитывает персонажа, когда тот изменился (отмена в журнале, правка в листе). */
  let builderStamp = $state(0);
  /** «Опознать…» у неопознанной вещи . */
  let identifying = $state<{ item: ItemRowView; ownerId: string } | null>(null);
  /** Отчёт импорта из Pathbuilder: что не перенеслось . */
  let importReport = $state<{ name: string; notes: { kind: string; name: string; note: string }[] } | null>(null);

  $effect(() => {
    if (!info) return;
    onmeta?.({
      campaign: info.campaign ? { id: info.campaign.id, name: info.campaign.name } : null,
      backups: info.backups,
      settings: info.settings,
      party: info.actors.filter((a) => a.type === 'character').map((a) => ({ id: a.id, name: a.name })),
    });
  });

  async function decidePhone(key: string, decision: PhoneCharacterDecision): Promise<void> {
    if (busy) return;
    busy = true;
    note(await window.lodge.phoneCharacterDecide(key, decision));
    info = await window.lodge.campaignState();
    busy = false;
  }

  /** Копия персонажа: чтобы правильную версию нельзя было случайно удалить или перезаписать. */
  async function duplicate(id: string): Promise<void> {
    if (busy) return;
    busy = true;
    menu = null;
    const result = await window.lodge.actorDuplicate(id);
    if (note(result) && result.id) {
      info = await window.lodge.campaignState();
      select(result.id);
    }
    busy = false;
  }
  const phonesOf = (actorId: string): PhoneDeviceView[] => phones.filter((phone) => phone.actorId === actorId);
  /** Шаблон заклинания, который ждёт, пока его поставят на карту. */
  let pendingTemplate = $state<PendingTemplate | null>(null);

  const empty: LibraryLabels = { checks: {}, damage: {}, shapes: {}, traits: {} };
  let cardItemId = $state<string | null>(null);
  let pendingEffect = $state<{ uuid: string; name: string; targetIds: string[]; targetName: string; originId: string | null; rank: number | null; spellId: string | null } | null>(null);
  let counteractAsk = $state<{ casterId: string; request: CounteractRequest } | null>(null);
  let sustainReminders = $state<SustainReminder[]>([]);

  const SIDE_WIDTH_DEFAULT = 348;
  const TRACKER_RATIO_DEFAULT = 0.56;
  const SIDE_WIDTH_KEY = 'lodge.sideWidth';
  const TRACKER_RATIO_KEY = 'lodge.trackerRatio';

  function clampSideWidth(w: number): number {
    const winW = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const rosterW = showRoster ? 248 : 0;
    const maxW = Math.max(260, Math.min(Math.floor(winW * 0.75), winW - rosterW - 160));
    return Math.round(Math.max(260, Math.min(maxW, Number.isFinite(w) ? w : SIDE_WIDTH_DEFAULT)));
  }

  function loadSideWidth(): number {
    try {
      const raw = Number(localStorage.getItem(SIDE_WIDTH_KEY));
      return Number.isFinite(raw) && raw > 0 ? clampSideWidth(raw) : SIDE_WIDTH_DEFAULT;
    } catch {
      return SIDE_WIDTH_DEFAULT;
    }
  }

  function loadTrackerRatio(): number {
    try {
      const raw = Number(localStorage.getItem(TRACKER_RATIO_KEY));
      return Number.isFinite(raw) && raw >= 0.12 && raw <= 0.9 ? raw : TRACKER_RATIO_DEFAULT;
    } catch {
      return TRACKER_RATIO_DEFAULT;
    }
  }

  let sideWidth = $state(loadSideWidth());
  let trackerRatio = $state(loadTrackerRatio());
  let draggingSplitter = $state<'v' | 'h' | null>(null);
  let sideBodyEl = $state<HTMLElement | null>(null);

  function clampTrackerRatio(ratio: number): number {
    const bodyH = sideBodyEl?.clientHeight ?? 0;
    if (bodyH > 220) {
      const minR = 90 / bodyH;
      const maxR = Math.max(minR, (bodyH - 100) / bodyH);
      return Math.max(minR, Math.min(maxR, ratio));
    }
    return Math.max(0.15, Math.min(0.85, ratio));
  }

  let dragStartX = 0;
  let dragStartW = SIDE_WIDTH_DEFAULT;

  function startVSplitter(e: PointerEvent): void {
    e.preventDefault();
    draggingSplitter = 'v';
    dragStartX = e.clientX;
    dragStartW = sideWidth;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function moveVSplitter(e: PointerEvent): void {
    if (draggingSplitter !== 'v') return;
    sideWidth = clampSideWidth(dragStartW + (dragStartX - e.clientX));
  }

  function endVSplitter(e: PointerEvent): void {
    if (draggingSplitter !== 'v') return;
    draggingSplitter = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    try {
      localStorage.setItem(SIDE_WIDTH_KEY, String(sideWidth));
    } catch {}
  }

  function resetVSplitter(): void {
    sideWidth = clampSideWidth(SIDE_WIDTH_DEFAULT);
    try {
      localStorage.setItem(SIDE_WIDTH_KEY, String(sideWidth));
    } catch {}
  }

  function startHSplitter(e: PointerEvent): void {
    e.preventDefault();
    draggingSplitter = 'h';
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function moveHSplitter(e: PointerEvent): void {
    if (draggingSplitter !== 'h' || !sideBodyEl) return;
    const rect = sideBodyEl.getBoundingClientRect();
    if (rect.height <= 0) return;
    trackerRatio = clampTrackerRatio((e.clientY - rect.top) / rect.height);
  }

  function endHSplitter(e: PointerEvent): void {
    if (draggingSplitter !== 'h') return;
    draggingSplitter = null;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
    try {
      localStorage.setItem(TRACKER_RATIO_KEY, String(trackerRatio));
    } catch {}
  }

  function resetHSplitter(): void {
    trackerRatio = clampTrackerRatio(TRACKER_RATIO_DEFAULT);
    try {
      localStorage.setItem(TRACKER_RATIO_KEY, String(trackerRatio));
    } catch {}
  }

  function openSustainSave(casterId: string, prompt: NonNullable<CommandResult['sustainSavePrompt']>): void {
    openSave({
      title: prompt.title,
      statistic: prompt.statistic,
      dc: prompt.dc,
      basic: prompt.basic,
      originId: casterId,
      targets: prompt.targetIds,
      spell: { actorId: casterId, spellId: prompt.spellId, rank: prompt.rank, hasDamage: prompt.hasDamage, itemCast: prompt.itemCast, spendSlot: false },
    });
  }

  function openCounteractFromSpell(actorId: string, spell: SpellView): void {
    let foundEntryId: string | null = null;
    let foundSlot: number | null = null;
    if (!spell.cantrip && sheet?.view.id === actorId && sheet.view.spellcasting?.entries) {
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

  function openCounteractFromToken(actorId: string, token: { statistic: string | null; fixedMod: number | null; rankSpec: string | null; label: string }, titlePrefix?: string): void {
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
    links: sheet?.links ?? {},
    labels: labels ?? empty,
    actions: {
      ...(selected ? { check: (check) => inlineCheck(check) } : {}),
      damage: (damage) => inlineDamage(damage, false, false),
      plainRoll: (r) => inlineDamage({ formula: r.formula, types: [], label: r.label }, false, true),
      template: (tmpl) => placeInlineTemplate(tmpl, false),
      ...(selected
        ? {
            basicAction: (act) => void runBasic(`${act.action}|${act.variant ?? ''}|${act.statistic ?? ''}`, 0, selected, act.dc),
            effect: (uuid, name, kind) => void applyEffect(uuid, name, kind, false),
            persistent: (formula, damageType) => void applyPersistent(formula, damageType, false),
            affliction: (parsed) => openAfflictionDraft(parsed),
            counteract: (req) => openCounteractFromToken(selected!, req),
          }
        : {}),
    },
  });
  const cardContext = $derived<RichContext>({
    links: card?.links ?? {},
    labels: labels ?? empty,
    actions: {
      ...(cardActor ? { check: (check) => inlineCheck(check) } : {}),
      damage: (damage) => inlineDamage(damage, true, false),
      plainRoll: (r) => inlineDamage({ formula: r.formula, types: [], label: r.label }, true, true),
      template: (tmpl) => placeInlineTemplate(tmpl, true),
      ...(cardActor
        ? {
            basicAction: (act) => {
              const aid = cardActor!;
              closeCard();
              void runBasic(`${act.action}|${act.variant ?? ''}|${act.statistic ?? ''}`, 0, aid, act.dc);
            },
            counteract: (req) => {
              const aid = cardActor!;
              const titlePrefix = card?.card.name ?? req.label;
              closeCard();
              openCounteractFromToken(aid, req, titlePrefix);
            },
          }
        : {}),
      ...(cardActor || allTargetIds.length > 0
        ? {
            effect: (uuid, name, kind) => void applyEffect(uuid, name, kind, true),
            actionEffect: (itemId, uuid, name) => {
              if (itemId && (cardActor ?? selected)) {
                const aid = cardActor ?? selected!;
                closeCard();
                void window.lodge.actorUse(aid, itemId, allTargetIds.filter((id) => id !== aid)).then((res) => {
                  if (note(res)) showSide = true;
                });
              } else if (uuid) {
                void applyEffect(uuid, name, 'effect', true);
              }
            },
            persistent: (formula, damageType) => void applyPersistent(formula, damageType, true),
          }
        : {}),
      ...(card?.card.customEffect && cardActor && cardItemId
        ? {
            cloneCustomEffect: () => void cloneCustomEffectToTarget(),
          }
        : {}),
      ...((info?.actors.length ?? 0) > 0
        ? {
            affliction: (parsed) => {
              openAfflictionDraft(parsed);
              closeCard();
            },
          }
        : {}),
    },
  });

  const groups = $derived.by(() => {
    const actors = (info?.actors ?? []).filter((actor) => !actor.masterId);
    const byName = (a: ActorSummary, b: ActorSummary): number => a.name.localeCompare(b.name, 'ru');
    return [
      { label: 'Персонажи', actors: actors.filter((actor) => actor.type === 'character').sort(byName) },
      { label: 'Существа', actors: actors.filter((actor) => actor.type === 'npc').sort(byName) },
      { label: 'Ловушки', actors: actors.filter((actor) => actor.type === 'hazard').sort(byName) },
      { label: 'Прочее', actors: actors.filter((actor) => !['character', 'npc', 'hazard'].includes(actor.type)).sort(byName) },
    ].filter((group) => group.actors.length > 0);
  });
  const companionsByMaster = $derived.by(() => {
    const map = new Map<string, ActorSummary[]>();
    for (const actor of info?.actors ?? []) {
      if (!actor.masterId) continue;
      const list = map.get(actor.masterId) ?? [];
      list.push(actor);
      map.set(actor.masterId, list);
    }
    return map;
  });
  const filteredGroups = $derived.by(() => {
    const needle = rosterSearch.trim().toLowerCase().replace(/ё/g, 'е');
    if (!needle) return groups;
    const matchActor = (actor: ActorSummary): boolean =>
      actor.name.toLowerCase().replace(/ё/g, 'е').includes(needle) || actor.line.toLowerCase().replace(/ё/g, 'е').includes(needle);
    return groups
      .map((group) => ({
        ...group,
        actors: group.actors.filter((actor) => matchActor(actor) || (companionsByMaster.get(actor.id) ?? []).some(matchActor)),
      }))
      .filter((group) => group.actors.length > 0);
  });
  const sortedActors = $derived([...(info?.actors ?? [])].sort((a, b) => a.name.localeCompare(b.name, 'ru')));
  const targetName = $derived(info?.actors.find((actor) => actor.id === targetId)?.name ?? null);
  const effectTargetNames = $derived(allTargetIds.map((id) => info?.actors.find((actor) => actor.id === id)?.name).filter((name): name is string => Boolean(name)));
  const targetShieldRaised = $derived(Boolean(info?.actors.find((actor) => actor.id === targetId)?.shieldRaised));
  const lastTurn = $derived([...journal].reverse().find((event) => event.kind === 'turn' && !event.undone) ?? null);
  const selectedName = $derived(info?.actors.find((actor) => actor.id === selected)?.name ?? '');

  onMount(() => {
    void window.lodge.campaignState().then((value) => (info = value));
    void window.lodge.libraryLabels().then((value) => (labels = value));
    void window.lodge.journalList().then((value) => (journal = value));
    const offState = window.lodge.onCampaign((value) => {
      info = value;
      if (!value.campaign) {
        selected = null;
        sheet = null;
        targetId = null;
        extraTargetIds = [];
        center = 'sheet';
      }
    });
    const offActor = window.lodge.onActorChanged((id) => {
      if (id !== selected) return;
      void loadSheet(id);
      builderStamp++;
    });
    const offChoice = window.lodge.onChoice((request) => {
      choice = request;
      choiceSearch = '';
    });
    const offPhoneChoiceWait = window.lodge.onPhoneChoiceWait((wait) => {
      phoneChoiceWait = wait;
    });
    const offProtocolMismatch = window.lodge.onProtocolMismatch((notice) => {
      protocolMismatch = notice;
    });
    const offJournal = window.lodge.onJournal((event) => {
      const index = journal.findIndex((entry) => entry.id === event.id);
      journal = index >= 0 ? journal.map((entry) => (entry.id === event.id ? event : entry)) : [...journal, event].slice(-400);
    });
    const offReset = window.lodge.onJournalReset((events) => {
      journal = events;
    });
    const offTemplate = window.lodge.onPlaceTemplate((template) => {
      pendingTemplate = template;
      if (center === 'calendar') center = 'sheet';
      onopenMap?.();
    });
    const offTargets = window.lodge.onTargetsChanged((t) => {
      targetId = t.primary;
      extraTargetIds = t.extras;
    });
    const offMapSelected = window.lodge.onMapSelected((id) => {
      if (id && id !== selected) select(id);
    });
    const offOpenMapSheet = window.lodge.onOpenMapActorSheet((id) => {
      openSheet(id);
    });
    const offMapTrails = window.lodge.onMapTrails((payload) => {
      externalTrails = payload;
    });
    const offMapAura = window.lodge.onMapAuraPrompts((prompts) => {
      mapAuraPrompts = prompts;
    });
    const offPendingDone = window.lodge.onPendingTemplateDone(() => {
      pendingTemplate = null;
    });
    camera.start();
    const offSustain = window.lodge.onSustainReminder((rem) => {
      sustainReminders = [...sustainReminders.filter((r) => r.actorId !== rem.actorId), rem];
    });
    const onResize = (): void => {
      sideWidth = clampSideWidth(sideWidth);
      trackerRatio = clampTrackerRatio(trackerRatio);
    };
    window.addEventListener('resize', onResize);
    return () => {
      offState();
      offActor();
      offChoice();
      offPhoneChoiceWait();
      offProtocolMismatch();
      offJournal();
      offReset();
      offTemplate();
      offTargets();
      offMapSelected();
      offOpenMapSheet();
      offMapTrails();
      offMapAura();
      offPendingDone();
      camera.stop();
      offSustain();
      window.removeEventListener('resize', onResize);
    };
  });

  // Обновляем контроллер камеры при смене кампании
  $effect(() => {
    const cid = info?.campaign?.id ?? null;
    void cid;
    untrack(() => {
      void camera.syncCampaign();
    });
  });

  // Выбранного актёра больше нет (удалён, сменилась кампания) — лист закрывается.
  $effect(() => {
    if (selected && info && !info.actors.some((actor) => actor.id === selected)) {
      selected = null;
      sheet = null;
    }
    if (targetId && info && !info.actors.some((actor) => actor.id === targetId)) targetId = null;
    if (extraTargetIds.length && info) {
      const alive = new Set(info.actors.map((actor) => actor.id));
      const filtered = extraTargetIds.filter((id) => alive.has(id) && id !== targetId);
      if (filtered.length !== extraTargetIds.length) extraTargetIds = filtered;
    }
  });

  async function loadSheet(id: string): Promise<void> {
    const loaded = await window.lodge.actorSheet(id);
    if (selected === id) sheet = loaded;
  }

  function select(id: string): void {
    if (selected === id) return;
    selected = id;
    sheet = null;
    void loadSheet(id);
  }

  /**
   * Открыть лист: выбрать и показать его в центре вместо карты. Существо, NPC и ловушка открываются
   * в своём окне со стат-блоком; центр при этом не меняется.
   */
  function openSheet(id: string): void {
    const actor = info?.actors.find((item) => item.id === id);
    if (actor && (actor.type === 'npc' || actor.type === 'hazard')) {
      void window.lodge.openStatblock(id, actor.name);
      return;
    }
    select(id);
    center = 'sheet';
    onopenActors?.();
  }

  // Цели главного окна нужны и окнам стат-блоков: их удары бьют в основную, а эффекты — во все выбранные.
  $effect(() => {
    window.lodge.setTarget(targetId, $state.snapshot(extraTargetIds));
  });

  function note(result: { ok: boolean; error?: string; canceled?: boolean }): boolean {
    message = result.canceled ? '' : (result.error ?? (result.ok ? '' : 'Не получилось'));
    return result.ok;
  }

  export const notify = note;
  export function openActorsView(): void {
    if (center === 'calendar') center = 'sheet';
  }

  async function createCampaign(): Promise<void> {
    if (!newName.trim() || busy) return;
    busy = true;
    if (note(await window.lodge.campaignCreate(newName, newStart))) {
      newName = '';
      newStart = localIsoDate(Date.now());
    }
    busy = false;
  }

  async function openCampaign(id: string): Promise<void> {
    if (busy) return;
    busy = true;
    note(await window.lodge.campaignOpen(id));
    busy = false;
  }

  export async function closeCampaign(): Promise<void> {
    selected = null;
    sheet = null;
    targetId = null;
    extraTargetIds = [];
    center = 'sheet';
    await window.lodge.campaignClose();
  }

  async function pick(uuid: string, count: number, duration: EffectDuration | null = null, spellUuid: string | null = null, spendCoins = true): Promise<void> {
    if (!picker || busy) return;
    busy = true;
    if (picker.mode === 'actor') {
      const result = await window.lodge.actorAdd(uuid, count);
      if (note(result) && result.id) {
        // Сначала обновляем список участников: иначе нового в нём ещё нет и выбор тут же сбросится.
        info = await window.lodge.campaignState();
        select(result.id);
        const addedName = info.actors.find((actor) => actor.id === result.id)?.name ?? 'Существо';
        pickerStatus = `Добавлено в кампанию: ${addedName}${count > 1 ? ` × ${count}` : ''}`;
      }
    } else if (picker.mode === 'encounter') {
      if (note(await window.lodge.encounterAddFromLibrary(uuid, count))) {
        info = await window.lodge.campaignState();
        pickerStatus = `Добавлено во встречу${count > 1 ? ` × ${count}` : ''}`;
      }
    } else if (selected && picker.mode === 'formula-learn') {
      const result = await window.lodge.actorCommand(selected, { type: 'addFormula', uuid, buy: false });
      if (note(result)) {
        if (result.note) message = result.note;
        picker = null;
      }
    } else if (selected && picker.mode === 'formula-buy') {
      const result = await window.lodge.actorCommand(selected, { type: 'addFormula', uuid, buy: true });
      if (note(result)) {
        if (result.note) message = result.note;
        picker = null;
      }
    } else if (selected && picker.mode === 'formula-craft') {
      picker = null;
      busy = false;
      const result = await window.lodge.actorCommand(selected, {
        type: 'craftItem',
        uuid,
        quantity: count,
        spendCoins,
        hasFormula: false,
        ...(spellUuid ? { spellUuid } : {}),
        step: 'check',
      });
      if (note(result)) {
        if (result.note) message = result.note;
        if (result.craftPending) {
          craftPendingModal = { actorId: selected, pending: result.craftPending };
          craftModalDays = Math.min(1, result.craftPending.maxExtraDays || 0) || 1;
        }
      }
      return;
    } else if (selected && picker.mode === 'formula-spell') {
      const qty = picker.quantity;
      const spend = picker.spendCoins;
      picker = null;
      busy = false;
      const result = await window.lodge.actorCommand(selected, {
        type: 'craftItem',
        uuid,
        quantity: qty,
        spendCoins: spend,
        hasFormula: true,
        ...(spellUuid ? { spellUuid } : {}),
        step: 'check',
      });
      if (note(result)) {
        if (result.note) message = result.note;
        if (result.craftPending) {
          craftPendingModal = { actorId: selected, pending: result.craftPending };
          craftModalDays = Math.min(1, result.craftPending.maxExtraDays || 0) || 1;
        }
      }
      return;
    } else if (selected && picker.mode === 'gadget') {
      const result = await window.lodge.actorCommand(selected, { type: 'inventorPrepGadget', uuid });
      if (note(result)) {
        if (result.note) message = result.note;
        picker = null;
      }
    } else if (selected) {
      const result = await window.lodge.actorCommand(selected, {
        type: 'addItem',
        uuid,
        ...(spellUuid ? { spellUuid } : {}),
        ...(duration ? { duration } : {}),
      });
      if (note(result)) picker = null;
    }
    busy = false;
  }

  async function runExploit(prefer: 'auto' | 'mortal' | 'antithesis'): Promise<void> {
    if (!selected) return;
    if (!targetId || targetId === selected) {
      message = 'Сначала выберите цель (врага) на панели справа или на карте';
      return;
    }
    const res = await window.lodge.actorExploitVulnerability(selected, targetId, prefer);
    if (note(res) && res.note) message = res.note;
  }

  async function importFile(): Promise<void> {
    if (busy) return;
    busy = true;
    const result = await window.lodge.actorImport();
    if (note(result) && result.id) {
      info = await window.lodge.campaignState();
      select(result.id);
      if (result.report) importReport = { name: info?.actors.find((actor) => actor.id === result.id)?.name ?? '', notes: result.report };
    }
    busy = false;
  }

  /** Новый персонаж: создаётся пустым и сразу открывается в конструкторе. */
  async function createCharacter(): Promise<void> {
    if (busy) return;
    busy = true;
    const result = await window.lodge.builderCreate('Новый персонаж');
    if (note(result) && result.id) {
      info = await window.lodge.campaignState();
      select(result.id);
      center = 'builder';
    }
    busy = false;
  }

  async function exportFile(): Promise<void> {
    if (selected) note(await window.lodge.actorExport(selected));
  }

  let pdfTarget = $state<{ id: string; name: string } | null>(null);
  let pdfBusy = $state(false);
  let pdfError = $state('');

  function openPdfExport(id: string, name: string): void {
    pdfError = '';
    pdfTarget = { id, name };
  }

  async function runPdfExport(options: PdfDialogOptions): Promise<void> {
    if (!pdfTarget || pdfBusy) return;
    pdfBusy = true;
    pdfError = '';
    try {
      const res = await window.lodge.actorExportPdf(pdfTarget.id, options);
      if (res.ok) {
        pdfTarget = null;
        note({ ok: true });
      } else if (res.canceled) {
        // Пользователь отменил выбор файла — оставляем окно открытым
      } else {
        pdfError = res.error ?? 'Не удалось сохранить PDF';
      }
    } catch (err) {
      pdfError = (err as Error).message;
    } finally {
      pdfBusy = false;
    }
  }

  const selectedActor = $derived(info?.actors.find((actor) => actor.id === selected) ?? null);
  const selectedIsCharacter = $derived(selectedActor?.type === 'character');
  const selectedIsPlayerCharacter = $derived(selectedActor?.type === 'character' && !selectedActor.masterId);
  /** Конструктор говорит с движком через главный процесс. */
  const builderApi = $derived.by<BuilderApi | null>(() => {
    const id = selected;
    if (!id) return null;
    return {
      view: async () => {
        const view = await window.lodge.builderView(id);
        if (!view) throw new Error('Конструктор работает только с персонажами');
        return view;
      },
      options: (request) => window.lodge.builderOptions(id, $state.snapshot(request) as typeof request),
      command: (next) => window.lodge.builderCommand(id, $state.snapshot(next) as typeof next),
    };
  });
  // Конструктор — только у персонажа: выбрали существо — показываем его лист.
  $effect(() => {
    if (center === 'builder' && selected && info && !selectedIsCharacter) center = 'sheet';
  });

  let craftPendingModal = $state<{ actorId: string; pending: CraftPendingInfo } | null>(null);
  let craftModalDays = $state(1);

  async function command(next: EngineCommand, actorId: string | null = selected): Promise<void> {
    if (!actorId) return;
    let payload: EngineCommand = next;
    if (next.type === 'activateItem' && !next.targetId && sheet?.view.id === actorId) {
      const act = sheet.view.itemActivations.find((a) => a.itemId === next.itemId && (!next.activationId || a.activationId === next.activationId));
      if (act?.allowAllyTarget) {
        const picked = targetId ? info?.actors.find((a) => a.id === targetId) : null;
        const isAlly = picked && (picked.id === actorId || (picked.alliance !== 'opposition' && (picked.alliance === 'party' || picked.type === 'character' || picked.masterId === actorId)));
        payload = { ...next, targetId: isAlly ? picked.id : actorId };
      }
    }
    const res = await window.lodge.actorCommand(actorId, $state.snapshot(payload) as EngineCommand);
    if (note(res)) {
      if (res.note) message = res.note;
      if (res.openSpellCard) {
        void showLink(res.openSpellCard.uuid, true, res.openSpellCard.rank ?? null);
      }
      if (res.craftPending) {
        craftPendingModal = { actorId, pending: res.craftPending };
        craftModalDays = Math.min(1, res.craftPending.maxExtraDays || 0) || 1;
      }
      if (res.sustainSavePrompt) {
        openSustainSave(actorId, res.sustainSavePrompt);
      }
    }
  }

  async function overchargeWand(
    actorId: string,
    itemId: string,
    after?: { kind: 'attack' | 'save' | 'damage' | 'counteract' | 'summon' | 'cast'; spell: ItemSpellView },
  ): Promise<void> {
    const res = await window.lodge.overchargeWand(actorId, itemId);
    if (!note(res)) return;
    if (res.note) message = res.note;
    const oc = res.overcharge;
    if (oc?.spellView && oc.itemCast) {
      const sv = oc.spellView;
      const ic = oc.itemCast;
      const itemCtx = { itemId, name: oc.itemName, kind: 'wand' as const, alreadySpent: true };
      const actionKind =
        after?.kind && after.kind !== 'cast'
          ? after.kind
          : sv.castChannel === 'summon'
            ? 'summon'
            : sv.castChannel === 'counteract'
              ? 'counteract'
              : sv.castChannel === 'attack'
                ? 'attack'
                : sv.castChannel === 'save'
                  ? 'save'
                  : sv.castChannel === 'direct-damage'
                    ? 'damage'
                    : sv.attack
                      ? 'attack'
                      : sv.save
                        ? 'save'
                        : sv.damage
                          ? 'damage'
                          : sv.counteract
                            ? 'counteract'
                            : sv.summon
                              ? 'summon'
                              : 'direct';
      if (actionKind === 'attack' && sv.uuid) {
        void roll(actorId, { kind: 'spell-attack', spellId: sv.uuid, rank: sv.rank, itemCast: ic });
      } else if (actionKind === 'damage' && sv.uuid) {
        void roll(actorId, { kind: 'spell-damage', spellId: sv.uuid, rank: sv.rank, itemCast: ic });
      } else if (actionKind === 'save') {
        itemSpellSave(itemCtx, sv);
      } else if (actionKind === 'counteract') {
        itemSpellCounteract(itemCtx, sv);
      } else if (actionKind === 'summon') {
        itemSpellSummon(itemCtx, sv);
      } else if (sv.uuid) {
        const chosenTargets = allTargetIds.filter((id) => Boolean(info?.actors.some((a) => a.id === id)));
        void window.lodge.castSpellDirect(actorId, {
          spellUuid: sv.uuid,
          spellName: `${sv.name} (${oc.itemName})`,
          rank: sv.rank,
          targetIds: chosenTargets,
          spendSlot: false,
          itemCast: { ...ic, alreadySpent: true },
        }).then((r) => {
          if (r.ok && r.note) message = r.note;
          else if (!r.ok && !r.canceled && r.error) message = r.error;
          if (r.ok) showSide = true;
        });
      }
      return;
    }
    if (res.spellUuid) {
      void showLink(res.spellUuid, true, res.rank ?? null);
    }
  }

  async function repairWand(actorId: string, itemId: string): Promise<void> {
    const res = await window.lodge.repairWand(actorId, itemId);
    if (note(res) && res.note) message = res.note;
  }

  async function drugActivation(actorId: string, act: ItemActivationView, opts?: { voluntaryFail?: boolean }): Promise<void> {
    const res = await window.lodge.drugActivation(actorId, act.itemId, act.activationId, actorId, opts);
    if (note(res) && res.note) message = res.note;
  }

  function itemSpellSave(
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    sp: ItemSpellView,
  ): void {
    if (!selected || !sp.save || !sp.uuid) return;
    const statistic = (['fortitude', 'reflex', 'will'].includes(sp.save.statistic) ? sp.save.statistic : 'reflex') as SaveRequest['statistic'];
    openSave({
      title: `${sp.name} (${item.name})`,
      statistic,
      dc: sp.dc ?? sp.save.dc ?? null,
      basic: sp.save.basic,
      originId: selected,
      variants: sp.variants, maxTargets: sp.maxTargets,
      onplacetemplate: sp.areaShape || sp.variants?.some((v) => v.areaShape) ? (shape, variantId) => {
        const cast = saveAsk?.spell?.itemCast;
        saveAsk = null;
        if (cast) itemSpellTemplate({ ...sp, areaShape: shape ?? sp.areaShape, variants: variantId ? sp.variants?.filter((v) => v.id === variantId) : sp.variants }, cast);
      } : null,
      spell: {
        actorId: selected,
        spellId: sp.uuid,
        rank: sp.rank,
        hasDamage: Boolean(sp.damage),
        spendItemCast: !item.alreadySpent,
        itemCast: {
          kind: item.kind,
          itemId: item.itemId,
          spellUuid: sp.uuid,
          rank: sp.rank,
          activationId: item.activationId ?? null,
          dcOverride: sp.dc ?? sp.save.dc ?? null,
          attackOverride: sp.attackMod ?? null,
          ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
          ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
          ...(item.alreadySpent ? { alreadySpent: true } : {}),
        },
      },
    });
  }

  function itemSpellCounteract(
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    sp: ItemSpellView,
  ): void {
    if (!selected || !sp.uuid) return;
    counteractAsk = {
      casterId: selected,
      request: {
        title: `${sp.name} (${item.name})`,
        spellId: sp.uuid,
        rank: sp.rank,
        spendSlot: !item.alreadySpent,
        itemCast: {
          kind: item.kind,
          itemId: item.itemId,
          spellUuid: sp.uuid,
          rank: sp.rank,
          activationId: item.activationId ?? null,
          dcOverride: sp.dc ?? null,
          attackOverride: sp.attackMod ?? null,
          ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
          ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
          ...(item.alreadySpent ? { alreadySpent: true } : {}),
        },
      },
    };
  }

  function itemSpellSummon(
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    sp: ItemSpellView,
  ): void {
    if (!selected || !sp.uuid || !sp.summon) return;
    summonAsk = {
      actorId: selected,
      spell: { id: sp.uuid, name: sp.name, cantrip: Boolean(sp.cantrip), summon: sp.summon },
      entryId: '',
      castRank: sp.rank,
      hasSlot: !sp.cantrip && !item.alreadySpent,
      itemCast: {
        kind: item.kind,
        itemId: item.itemId,
        spellUuid: sp.uuid,
        rank: sp.rank,
        activationId: item.activationId ?? null,
        dcOverride: sp.dc ?? null,
        attackOverride: sp.attackMod ?? null,
        ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
        ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
        ...(item.alreadySpent ? { alreadySpent: true } : {}),
      },
    };
  }

  function itemSpellTemplate(sp: ItemSpellView, cast?: ItemCastContext): void {
    if (!sp.areaShape) return;
    pendingTemplate = {
      type: sp.areaShape.type,
      size: sp.areaShape.size,
      label: sp.name,
      origin: selected && cast && sp.save ? {
        actorId: selected, spellId: cast.spellUuid, rank: cast.rank, save: true,
        itemSpell: { cast, statistic: sp.save.statistic as SaveRequest['statistic'], basic: sp.save.basic, dc: sp.dc ?? sp.save.dc ?? null,
          variants: sp.variants?.filter((v) => v.areaShape?.type === sp.areaShape?.type && v.areaShape?.size === sp.areaShape?.size), hasDamage: Boolean(sp.damage) },
      } : null,
      save: Boolean(sp.save),
      effect: Boolean(sp.areaEffect),
      range: sp.range ?? null,
    };
    onopenMap?.();
  }

  async function repairShield(actorId: string, itemId: string): Promise<void> {
    const response = await window.lodge.repairShield(actorId, itemId);
    if (response.ok) {
      showSide = true;
      message = '';
    } else if (!response.cancelled) {
      message = response.error ?? 'Починка щита не получилась';
    }
  }

  async function runAfflictionSave(actorId: string, afflictionId: string): Promise<void> {
    const response = await window.lodge.afflictionSave(actorId, afflictionId);
    if (response.ok) {
      showSide = true;
      message = '';
    } else if (!response.cancelled) {
      message = response.error ?? 'Испытание от недуга не получилось';
    }
  }

  async function runTreatAffliction(actorId: string, afflictionId: string): Promise<void> {
    const response = await window.lodge.treatAffliction(actorId, afflictionId);
    if (response.ok) {
      showSide = true;
      message = '';
    } else if (!response.cancelled) {
      message = response.error ?? 'Лечение болезни не получилось';
    }
  }

  /** Бросок из листа: удару и урону подставляется выбранная цель (или все выбранные цели). */
  async function roll(actorId: string, request: RollRequest, explicitTargets?: string[], opts: { spendSlot?: boolean } = {}): Promise<void> {
    const known = (id: string) => Boolean(info?.actors.some((actor) => actor.id === id));
    const chosenTargets = explicitTargets
      ? explicitTargets.filter(known)
      : allTargetIds.filter((id) => id !== actorId && known(id));
    const singleTarget = chosenTargets[0] ?? (targetId && targetId !== actorId && known(targetId) ? targetId : null);
    const full: RollRequest = request.kind === 'check' ? request : { ...request, targetId: request.targetId ?? singleTarget };
    const useTargets =
      explicitTargets
        ? chosenTargets
        : request.kind === 'check'
          ? (request.traits?.includes('attack') ? chosenTargets : [])
          : 'targetId' in full && full.targetId && chosenTargets.length <= 1
            ? [full.targetId]
            : chosenTargets;
    const response = await window.lodge.actorRoll(actorId, $state.snapshot(full) as RollRequest, {
      ...(useTargets.length ? { targetIds: $state.snapshot(useTargets) } : {}),
      ...((request.kind === 'spell-attack' || request.kind === 'spell-damage') && request.entryId ? { entryId: request.entryId } : {}),
      ...((request.kind === 'spell-attack' || request.kind === 'spell-damage') && request.slot !== undefined ? { slot: request.slot } : {}),
      ...(opts.spendSlot !== undefined ? { spendSlot: opts.spendSlot } : {}),
    });
    if (response.ok) {
      showSide = true;
      message = '';
      // Вторичный спасбросок после попадания / крита атаки заклинанием (например, «Распад», «Пронзить небо») (v0.5.4).
      const res = response.result;
      const sec = res?.kind === 'check' ? res.spell?.secondarySave : null;
      if (sec && res?.kind === 'check' && res.spell && res.target && (res.outcome === 'success' || res.outcome === 'criticalSuccess')) {
        const dcVal =
          sheet?.view.id === actorId
            ? (sheet.view.spellcasting.entries.find((e) => e.dc !== null)?.dc ?? null)
            : null;
        openSave({
          title: sec.label ? `${res.spell.name}: ${sec.label}` : res.spell.name,
          statistic: sec.statistic,
          dc: dcVal,
          basic: sec.basic,
          originId: actorId,
          targets: [res.target.id],
          spell: {
            actorId,
            spellId: res.spell.id,
            rank: res.spell.rank,
            hasDamage: Boolean(res.spell.hasDamage),
            ...(res.spell.itemCast ? { itemCast: { ...res.spell.itemCast, alreadySpent: true } } : {}),
          },
        });
      }
    } else if (!response.cancelled) {
      message = response.error ?? 'Бросок не получился';
    }
  }

  async function applyDamage(event: JournalEvent, request: ApplyDamageRequest, combinedParentIds?: number[]): Promise<void> {
    const res = await window.lodge.damageApply($state.snapshot(request) as ApplyDamageRequest, event.id, combinedParentIds);
    note(res);
    if (res.ok && res.triggeredStrikeEffects?.length) {
      void runTriggeredStrikeEffectsById(res.eventId ?? null, res.triggeredStrikeEffects.filter(e=>!e.gear?.optional));
    }
  }

  async function runTriggeredStrikeEffectsById(
    eventId: number | null,
    effects: import('@lodge/core').TriggeredStrikeEffect[],
  ): Promise<void> {
    for (let i = 0; i < effects.length; i++) {
      const eff = effects[i]!;
      const effKey = eff.gear?.key ?? eff.actionId ?? `${eff.name}:${i}`;
      const affected=eff.gear?.arc ? allTargetIds.filter(id=>id!==eff.targetId) : [eff.targetId];
      if(!affected.length || (eff.gear?.arc && affected.length>2)){ note({ok:false,error:'Отметьте одну или две соседние цели на карте'});continue; }
      const saveRes = await window.lodge.saveRoll({
        title: eff.name,
        statistic: eff.statistic,
        dc: eff.dc,
        basic: eff.basic,
        originId: eff.sourceActorId,
        targets: affected,
        npcAction: eff.actionId ? { actorId: eff.sourceActorId, actionId: eff.actionId } : null,
        affliction: !eff.actionId && eff.affliction ? $state.snapshot(eff.affliction) : null,
        ...(eventId !== null ? { triggeredStrikeRef: { eventId, key: effKey } } : {}),
      });
      if (!saveRes.ok && saveRes.canceled) continue;
    }
  }

  async function runTriggeredStrikeEffects(event: JournalEvent, effects: import('@lodge/core').TriggeredStrikeEffect[]): Promise<void> {
    await runTriggeredStrikeEffectsById(event.id, effects);
  }

  async function showAfflictionCard(aff: AfflictionView): Promise<void> {
    if (aff.sourceUuid) {
      const loaded = await window.lodge.libraryCard(aff.sourceUuid, null);
      if (loaded) {
        if (card && card.card.uuid.startsWith('Compendium.')) cardHistory = [...cardHistory, card.card.uuid];
        card = loaded;
        if (!cardActor && selected) cardActor = selected;
        cardSpell = null;
        cardItemId = null;
        return;
      }
    }
    const facts: { label: string; value: string }[] = [
      { label: 'Вид', value: aff.kindLabel },
      { label: 'Спасбросок', value: `${aff.saveLabel} КС ${aff.dc}` },
    ];
    if (aff.onsetText) facts.push({ label: 'Возникновение', value: aff.onsetText });
    if (aff.maxDurationText) facts.push({ label: 'Максимальная продолжительность', value: aff.maxDurationText });
    if (aff.virulent) facts.push({ label: 'Заразность', value: 'Да (два успеха подряд для снижения стадии)' });
    const stages = aff.stages?.length
      ? aff.stages.map((s) => ({
          name: `Стадия ${s.stage}`,
          glyph: null,
          line: `${s.text || '—'}${s.durationText ? ` (${s.durationText})` : ''}`,
          traits: [],
          html: '',
        }))
      : [{ name: `Стадия ${aff.stage}`, glyph: null, line: aff.stageText, traits: [], html: '' }];
    card = {
      card: {
        uuid: aff.sourceUuid ?? `affliction:${aff.id}`,
        kind: 'other',
        type: 'affliction',
        name: aff.name,
        nameEn: aff.name,
        subtitle: `${aff.kindLabel} · КС ${aff.dc}`,
        img: null,
        rarity: null,
        traits: [],
        source: 'Из активного недуга',
        remaster: true,
        translated: 2,
        blocks: [
          { type: 'facts', title: null, facts },
          { type: 'entries', title: 'Стадии', entries: stages },
        ],
      },
      links: {},
      page: null,
    };
    cardSpell = null;
    cardItemId = null;
  }

  function rollDamage(event: JournalEvent, critical: boolean, subResult?: import('../../shared/types').CheckResult, halve = false): void {
    const result = subResult ?? event.roll;
    if (result?.kind !== 'check') return;
    if (result.strike) {
      const target = result.target?.id ?? null;
      void roll(
        result.actorId,
        {
          kind: 'damage',
          strike: result.strike.slug,
          itemId: result.strike.itemId,
          critical,
          targetId: target,
          ...(result.strike.finisher ? { finisher: true, finisherSuboption: result.strike.finisherSuboption ?? null } : {}),
          ...(result.strike.consumedToggleOptions?.length ? { consumedToggleOptions: result.strike.consumedToggleOptions } : {}),
          ...(result.strike.targetedOffGuard ? { targetedOffGuard: true } : {}),
          ...(result.strike.fallbackDamage ? { fallbackDamage: result.strike.fallbackDamage } : {}),
          ...(result.strike.deletedWeaponSnapshot ? { deletedWeaponSnapshot: result.strike.deletedWeaponSnapshot } : {}),
        },
        target ? [target] : [],
      );
      return;
    }
    if (result.spell?.hasDamage) {
      const target = result.target?.id ?? null;
      void roll(
        result.actorId,
        {
          kind: 'spell-damage',
          spellId: result.spell.id,
          rank: result.spell.rank,
          overlayId: result.spell.overlayId ?? null,
          actions: result.spell.actions ?? null,
          variantId: result.spell.variantId ?? null,
          critical,
          targetId: target,
          ...(halve ? { halve: true } : {}),
          ...(result.spell.consumedToggleOptions?.length ? { consumedToggleOptions: result.spell.consumedToggleOptions } : {}),
          ...(result.spell.itemCast ? { itemCast: result.spell.itemCast } : {}),
        },
        target ? [target] : [],
        { spendSlot: false },
      );
    }
  }

  function rollSpellstrikeDamage(event: JournalEvent, critical: boolean): void {
    const chk = event.roll;
    if (chk?.kind !== 'check' || !chk.spellstrike) return;
    const ss = chk.spellstrike;
    const target = chk.target?.id ?? null;
    void roll(
      chk.actorId,
      {
        kind: 'spell-damage',
        spellId: ss.spellId,
        rank: ss.rank,
        critical,
        targetId: target,
        ...(ss.itemCast ? { itemCast: ss.itemCast } : {}),
      },
      target ? [target] : [],
      { spendSlot: false },
    );
  }

  function openSpellstrikeSave(event: JournalEvent): void {
    const chk = event.roll;
    if (chk?.kind !== 'check' || !chk.spellstrike?.save) return;
    const ss = chk.spellstrike;
    const save = ss.save!;
    const targetIds = chk.target?.id ? [chk.target.id] : undefined;
    openSave({
      title: `${ss.spellName} (Зачарованный удар)`,
      statistic: save.statistic,
      dc: save.dc,
      basic: save.basic,
      originId: chk.actorId,
      targets: save.isArea ? undefined : targetIds,
      spell: {
        actorId: chk.actorId,
        spellId: ss.spellId,
        rank: ss.rank,
        hasDamage: ss.hasDamage,
        spendItemCast: false,
        ...(ss.itemCast ? { itemCast: { ...ss.itemCast, alreadySpent: true } } : {}),
      },
    });
  }

  function rollFinisherFailure(result: import('../../shared/types').CheckResult): void {
    const failDmg = result.finisherFailureDamage;
    if (!failDmg) return;
    void roll(
      result.actorId,
      {
        kind: 'inline-damage',
        formula: failDmg.formula,
        types: failDmg.types,
        title: failDmg.title,
        targetId: failDmg.targetId,
        halve: failDmg.halve,
      },
      failDmg.targetId ? [failDmg.targetId] : [],
    );
  }

  async function applyJournalPersistent(event: JournalEvent, instances: { formula: string; type: string; label: string }[]): Promise<void> {
    const dest = event.roll?.target?.id ?? targetId;
    if (!dest) return;
    for (const item of instances) {
      await command({ type: 'persistent', formula: item.formula, damageType: item.type }, dest);
    }
  }

  async function undo(event: JournalEvent): Promise<void> {
    note(await window.lodge.journalUndo(event.id));
  }

  async function rerollJournal(event: JournalEvent, options: { spendHeroPoint?: boolean; dice?: number[] }): Promise<void> {
    note(await window.lodge.journalReroll(event.id, options));
  }

  async function rerollFlatCheck(event: JournalEvent, options: { spendHeroPoint?: boolean; dice?: number[] }): Promise<void> {
    note(await window.lodge.rerollFlatCheck(event.id, options));
  }

  async function rollPartyPerception(): Promise<void> {
    const res = await window.lodge.rollPartyPerception();
    if (note(res)) showSide = true;
  }

  async function turnItem(event: JournalEvent, index: number, mode?: 'sustain' | 'stop'): Promise<void> {
    const item = event.report?.items[index];
    if (item?.action?.type === 'aura-save') {
      const a = item.action;
      openSave({
        title: a.name,
        statistic: a.statistic,
        dc: a.dc,
        basic: a.basic,
        originId: a.sourceActorId,
        targets: [a.targetId],
        npcAura: { sourceActorId: a.sourceActorId, actionId: a.actionId },
        turnItemRef: { eventId: event.id, index },
      });
      return;
    }
    const res = await window.lodge.turnItem(event.id, index, mode);
    note(res);
    if (res.ok && res.sustainSavePrompt) {
      const targetActorId = event.report?.items[index]?.actorId ?? event.actorId;
      if (targetActorId) openSustainSave(targetActorId, res.sustainSavePrompt);
    }
  }

  async function encounter(next: EncounterCommand): Promise<void> {
    if (next.type === 'cancel' || next.type === 'end' || next.type === 'start' || next.type === 'next') {
      mapAuraPrompts = [];
      window.lodge.syncMapAuraPrompts([]);
    }
    const res = await window.lodge.encounterCommand($state.snapshot(next) as EncounterCommand);
    note(res);
    if (res.ok && next.type === 'next' && res.afflictionPrompts?.length) {
      afflictionTurn = { eventId: res.eventId ?? null, prompts: res.afflictionPrompts };
    }
  }

  /** Заклинание, чья карточка открыта из листа или с палочки/свитка, и его ранг: эффект из описания вешается на этом ранге. */
  let cardSpell = $state<{ itemId: string | null; rank: number | null } | null>(null);

  async function showItem(itemId: string, rank: number | null = null): Promise<void> {
    if (!selected) return;
    cardHistory = [];
    cardActor = selected;
    cardItemId = itemId;
    card = await window.lodge.actorItem(selected, itemId, rank);
    cardSpell = card?.card.kind === 'spell' ? { itemId, rank } : null;
  }

  async function showLink(uuid: string, remember = true, rank: number | null = null): Promise<void> {
    const loaded = await window.lodge.libraryCard(uuid, rank);
    if (!loaded) {
      message = 'Этой записи нет в библиотеке.';
      return;
    }
    if (remember && card && card.card.uuid.startsWith('Compendium.')) cardHistory = [...cardHistory, card.card.uuid];
    // Карточка из библиотеки или с палочки: проверки и эффекты привязываются к открытому персонажу, ранг палочки сохраняется.
    card = loaded;
    if (!cardActor && selected) cardActor = selected;
    cardSpell = loaded.card.kind === 'spell' ? { itemId: null, rank } : null;
    cardItemId = null;
  }

  function cardBack(): void {
    const previous = cardHistory[cardHistory.length - 1];
    if (!previous) return;
    cardHistory = cardHistory.slice(0, -1);
    void showLink(previous, false);
  }

  function closeCard(): void {
    card = null;
    cardActor = null;
    cardItemId = null;
    cardBasicAction = null;
  }

  async function cloneCustomEffectToTarget(): Promise<void> {
    if (!cardActor || !cardItemId) return;
    if (!allTargetIds.length) {
      message = 'Сначала выбери цель (◎ в списке боя или на карте)';
      return;
    }
    const receivers = allTargetIds.filter((id) => id !== cardActor);
    if (!receivers.length) {
      message = 'Этот эффект уже висит на выбранном существе — выбери другую цель (◎)';
      return;
    }
    const effectName = card?.card.name ?? 'Эффект';
    const names: string[] = [];
    for (const rid of receivers) {
      await command({ type: 'cloneEffect', fromActorId: cardActor, itemId: cardItemId }, rid);
      const rName = info?.actors.find((actor) => actor.id === rid)?.name;
      if (rName) names.push(rName);
    }
    message = `Эффект «${effectName}» повешен на: ${names.join(', ') || 'цель'}`;
  }

  /** Проверка из текста: навык/импульс — бросает владелец карточки; спасбросок — цели (испытание). */
  function inlineCheck(check: { check: string; dc: number | null; basic: boolean; defense?: string | null; label: string; actionId?: string }): void {
    const actorId = cardActor ?? selected;
    if (!actorId) return;
    const title = card?.card.name ?? check.label;
    if (['fortitude', 'reflex', 'will'].includes(check.check)) {
      const actorSummary = info?.actors.find((a) => a.id === actorId);
      const resolvedActionId = check.actionId ?? cardItemId;
      const npcAction = actorSummary && actorSummary.type !== 'character' && resolvedActionId ? { actorId, actionId: resolvedActionId } : null;
      openSave({ title, statistic: check.check as SaveRequest['statistic'], dc: check.dc, basic: check.basic, originId: actorId, npcAction });
      closeCard();
      return;
    }
    closeCard();
    void roll(actorId, {
      kind: 'check',
      statistic: check.check,
      dc: check.dc,
      ...(check.defense ? { against: check.defense, targetId: targetId ?? null } : {}),
      title: `${check.label}: ${title}`,
    });
  }

  function inlineDamage(damage: { formula: string; types: string[]; label: string }, fromCard: boolean, plain = false): void {
    const actorId = (fromCard ? cardActor : null) ?? selected ?? null;
    const prefix = fromCard && card?.card.name ? `${card.card.name}: ` : '';
    if (fromCard) closeCard();
    if (actorId) {
      void roll(actorId, {
        kind: 'inline-damage',
        formula: damage.formula,
        types: damage.types,
        title: `${prefix}${damage.label}`,
        targetId: targetId ?? null,
        ...(plain ? { plain: true } : {}),
      });
      return;
    }
    void window.lodge.rollInlineDamage(null, {
      formula: damage.formula,
      types: damage.types,
      title: `${prefix}${damage.label}`,
      targetId: targetId ?? null,
      ...(plain ? { plain: true } : {}),
    }).then((res) => {
      if (res.ok) {
        showSide = true;
        message = '';
      } else if (!res.cancelled) {
        message = res.error ?? 'Бросок не получился';
      }
    });
  }

  function placeInlineTemplate(
    tmpl: { shape: string; distance: number | null; width: number | null; label: string },
    fromCard: boolean,
  ): void {
    if (!tmpl.distance) return;
    if (tmpl.shape !== 'burst' && tmpl.shape !== 'cone' && tmpl.shape !== 'line' && tmpl.shape !== 'emanation') return;
    const prefix = fromCard && card?.card.name ? `${card.card.name}: ` : '';
    if (fromCard) closeCard();
    pendingTemplate = {
      type: tmpl.shape,
      size: tmpl.distance,
      label: `${prefix}${tmpl.label}`.trim(),
      origin: null,
      save: false,
      effect: false,
      range: null,
    };
    if (center === 'calendar') center = 'sheet';
    onopenMap?.();
  }

  /** Эффект из текста или карточки заклинания — на все выбранные цели (или на того, чей лист открыт, если цели не выбраны). */
  async function applyEffect(uuid: string, name: string, kind: 'effect' | 'condition', fromCard: boolean, explicitRank: number | null = null): Promise<void> {
    const origin = fromCard ? (cardActor ?? selected) : selected;
    const targets = allTargetIds.length ? [...allTargetIds] : origin ? [origin] : [];
    if (!targets.length) return;
    if (kind === 'condition') {
      const value = labelValue(name);
      for (const tid of targets) {
        await command({ type: 'applyEffect', uuid, originId: origin, value }, tid);
      }
      return;
    }
    pendingEffect = {
      uuid,
      name,
      targetIds: targets,
      targetName: targets
        .map((id) => info?.actors.find((actor) => actor.id === id)?.name ?? '')
        .filter(Boolean)
        .join(', '),
      originId: origin,
      rank: explicitRank ?? (fromCard ? (cardSpell?.rank ?? null) : null),
      spellId: fromCard ? (cardSpell?.itemId ?? null) : null,
    };
  }

  /** Продолжительный урон из описания — отдельным состоянием на все выбранные цели (или на себя, если цель не выбрана). */
  async function applyPersistent(formula: string, damageType: string, fromCard: boolean): Promise<void> {
    const origin = fromCard ? (cardActor ?? selected) : selected;
    const targets = allTargetIds.length ? [...allTargetIds] : origin ? [origin] : [];
    if (!targets.length) return;
    for (const tid of targets) {
      await command({ type: 'persistent', formula, damageType }, tid);
    }
  }

  function openSave(request: NonNullable<typeof saveAsk>): void {
    saveAsk = request;
  }

  const saveCandidates = $derived.by(() => {
    const ids = new Set([...(info?.encounter?.combatants.map((combatant) => combatant.actorId) ?? []), ...(saveAsk?.targets ?? [])]);
    const all = info?.actors ?? [];
    return ids.size ? all.filter((actor) => ids.has(actor.id)) : all;
  });

  const savePreselected = $derived.by(() => {
    if (!saveAsk) return [];
    // По шаблону на карте — те, кто в области.
    if (saveAsk.targets) return saveAsk.targets;
    if (saveAsk.variants?.some((v) => v.vitality)) return [...allTargetIds];
    if (allTargetIds.length > 0) {
      const picked = allTargetIds.filter((id) => id !== saveAsk!.originId);
      if (picked.length) return picked;
    }
    const origin = info?.actors.find((actor) => actor.id === saveAsk!.originId);
    const enemyOf = origin?.alliance === 'opposition' ? 'party' : 'opposition';
    return saveCandidates.filter((actor) => actor.alliance === enemyOf).map((actor) => actor.id);
  });

  async function submitSave(choice: SaveChoice): Promise<void> {
    const ask = saveAsk;
    saveAsk = null;
    if (!ask) return;
    const request: SaveRequest = {
      ...selectedSave(ask.spell, choice, ask.variants),
      title: ask.title,
      originId: ask.originId,
      damageEventId: ask.damageEventId ?? null,
      itemActivation: ask.itemActivation ?? null,
      npcAction: ask.npcAction ?? null,
      npcAura: ask.npcAura ?? null,
      turnItemRef: ask.turnItemRef ?? null,
    };
    const res = await window.lodge.saveRoll($state.snapshot(request) as SaveRequest);
    note(res);
    if (res.ok && !res.canceled && ask.npcAura) {
      const nextPrompts = mapAuraPrompts.filter(
        (p) =>
          !(
            p.sourceActorId === ask.npcAura!.sourceActorId &&
            p.actionId === ask.npcAura!.actionId &&
            choice.targets.includes(p.targetId)
          ),
      );
      if (nextPrompts.length !== mapAuraPrompts.length) {
        mapAuraPrompts = nextPrompts;
        window.lodge.syncMapAuraPrompts($state.snapshot(mapAuraPrompts) as MapAuraPrompt[]);
      }
    }
  }

  async function runStrikeFollowUp(_event: JournalEvent, spec: StrikeFollowUpSpec, fallbackTargetId: string | null): Promise<void> {
    const dest = spec.targetId ?? fallbackTargetId;
    if (!dest) {
      message = 'Сначала выбери цель';
      return;
    }
    const res = await window.lodge.runStrikeFollowUp(spec.sourceActorId, $state.snapshot(spec) as StrikeFollowUpSpec, dest);
    if (note(res)) showSide = true;
  }

  async function triggerDeathAbility(event: JournalEvent, ability: import('@lodge/core').DeathAbilitySpec): Promise<void> {
    const actorId = event.actorId;
    if (!actorId) return;
    if (ability.shape && ability.distance) {
      pendingTemplate = {
        type: ability.shape,
        size: ability.distance,
        label: ability.name,
        origin: { actorId, spellId: ability.id, rank: null, save: Boolean(ability.save), effect: false },
        save: Boolean(ability.save),
        effect: false,
        range: null,
      };
      onopenMap?.();
    }
    const targets = allTargetIds.length ? [...allTargetIds] : [];
    const res = await window.lodge.triggerDeathAbility(actorId, ability.id, targets);
    note(res);
  }

  function spellSave(spell: SpellView, book?: { entryId: string; slot: number | null }): void {
    if (!selected) return;
    const ask = buildSpellSaveAsk(selected, spell, book);
    if (ask) {
      openSave({
        ...ask,
        ...(spell.areaShape || spell.variants?.some((v) => v.areaShape) ? {
          onplacetemplate: (shape, variantId) => {
            saveAsk = null;
            spellTemplate({ ...spell, areaShape: shape ?? spell.areaShape }, book, variantId);
          },
        } : {}),
      });
    }
  }

  /** Единая кнопка «Сотворить» для заклинаний книги героя и существ (v0.5.4). */
  async function castSpell(spell: SpellView, entry: SpellEntryView, rank: number, slot: number | null): Promise<void> {
    if (!selected) return;
    const actorId = selected;
    const effectiveRank = rank || spell.rank;
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'summon' && spell.summon) {
      summonAsk = { actorId, spell, entryId: entry.id, castRank: effectiveRank };
      return;
    }
    if (channel === 'counteract') {
      openCounteractFromSpell(actorId, spell);
      return;
    }
    if (channel === 'attack') {
      await roll(actorId, { kind: 'spell-attack', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot });
      return;
    }
    if (channel === 'save') {
      spellSave({ ...spell, rank: effectiveRank }, { entryId: entry.id, slot });
      return;
    }
    if (channel === 'direct-damage') {
      await roll(actorId, { kind: 'spell-damage', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot });
      return;
    }
    // Прямой канал: effect / incarnate / narrative.
    const chosenTargets = allTargetIds.filter((id) => Boolean(info?.actors.some((a) => a.id === id)));
    if (spell.areaShape && chosenTargets.length === 0 && !spell.effect) {
      spellTemplate(spell);
      return;
    }
    const res = await window.lodge.castSpellDirect(actorId, {
      spellId: spell.id,
      spellName: spell.name,
      entryId: entry.id,
      slot,
      rank: effectiveRank,
      targetIds: chosenTargets,
      spendSlot: !spell.cantrip,
    });
    if (res.ok && res.note) message = res.note;
    else if (!res.ok && !res.canceled && res.error) message = res.error;
    if (res.ok) showSide = true;
  }

  /** Единая кнопка «Сотворить» для заклинаний с предметов: свитки, палочки (вкл. перегрузку), посохи, сердца (v0.5.4). */
  async function castItemSpell(
    item: ItemCastingView,
    spell: ItemSpellView,
    ctx: { itemId: string; name: string; kind: ItemCastContext['kind']; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null },
    needOvercharge: boolean,
  ): Promise<void> {
    if (!selected || !spell.uuid) return;
    if (needOvercharge) {
      await overchargeWand(selected, item.itemId, { kind: 'cast', spell });
      return;
    }
    const actorId = selected;
    const itemCast: ItemCastContext = {
      kind: ctx.kind,
      itemId: ctx.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(ctx.staffPayMode ? { staffPayMode: ctx.staffPayMode } : {}),
      ...(ctx.spontaneousEntryId !== undefined ? { spontaneousEntryId: ctx.spontaneousEntryId } : {}),
    };
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'summon' && spell.summon) {
      itemSpellSummon(ctx, spell);
      return;
    }
    if (channel === 'counteract') {
      itemSpellCounteract(ctx, spell);
      return;
    }
    if (channel === 'attack') {
      await roll(actorId, { kind: 'spell-attack', spellId: spell.uuid, rank: spell.rank, itemCast });
      return;
    }
    if (channel === 'save') {
      itemSpellSave(ctx, spell);
      return;
    }
    if (channel === 'direct-damage') {
      await roll(actorId, { kind: 'spell-damage', spellId: spell.uuid, rank: spell.rank, itemCast });
      return;
    }
    const chosenTargets = allTargetIds.filter((id) => Boolean(info?.actors.some((a) => a.id === id)));
    const res = await window.lodge.castSpellDirect(actorId, {
      spellUuid: spell.uuid,
      spellName: `${spell.name} (${item.name})`,
      rank: spell.rank,
      targetIds: chosenTargets,
      spendSlot: true,
      itemCast,
    });
    if (res.ok && res.note) message = res.note;
    else if (!res.ok && !res.canceled && res.error) message = res.error;
    if (res.ok) showSide = true;
  }

  /** Ручные кнопки внутри открытой карточки заклинания (строго без траты ячейки/предмета). */
  function buildCardSpellManualActions(actorId: string, loaded: CardResult): { label: string; title?: string; onRun: () => void }[] | null {
    if (loaded.card.kind !== 'spell' || !cardSpell) return null;
    const rank = cardSpell.rank ?? 1;
    const bookSpell =
      sheet?.view.id === actorId && cardSpell.itemId
        ? (sheet.view.spellcasting.entries.flatMap((e) => e.groups.flatMap((g) => g.spells)).find((s) => s?.id === cardSpell!.itemId) ?? null)
        : null;
    const actions: { label: string; title?: string; onRun: () => void }[] = [];
    if (bookSpell) {
      if (bookSpell.attack) {
        actions.push({ label: 'Атака', onRun: () => { closeCard(); void roll(actorId, { kind: 'spell-attack', spellId: bookSpell.id, rank }, undefined, { spendSlot: false }); } });
      }
      if (bookSpell.save) {
        actions.push({ label: 'Спасбросок', onRun: () => { closeCard(); const ask = buildSpellSaveAsk(actorId, bookSpell); if (ask) openSave({ ...ask, spell: ask.spell ? { ...ask.spell, spendItemCast: false } : null }); } });
      }
      if (bookSpell.damage) {
        actions.push({ label: bookSpell.damageKind === 'healing' ? 'Лечение' : bookSpell.damageKind === 'both' ? 'Леч./Урон' : 'Урон', onRun: () => { closeCard(); void roll(actorId, { kind: 'spell-damage', spellId: bookSpell.id, rank }, undefined, { spendSlot: false }); } });
      }
      actions.push({ label: 'Эффект', title: 'Применить эффект напрямую без траты ячейки', onRun: () => { closeCard(); void window.lodge.castSpellDirect(actorId, { spellId: bookSpell.id, spellName: bookSpell.name, rank, targetIds: allTargetIds.filter((id) => Boolean(info?.actors.some((a) => a.id === id))), spendSlot: false }).then((r) => { if (r.ok && r.note) message = r.note; if (r.ok) showSide = true; }); } });
      if (bookSpell.areaShape) {
        actions.push({ label: 'Шаблон', onRun: () => { closeCard(); spellTemplate(bookSpell); } });
      }
      if (bookSpell.counteract) {
        actions.push({ label: 'Противод.', onRun: () => { closeCard(); openCounteractFromSpell(actorId, bookSpell); } });
      }
      if (bookSpell.summon) {
        actions.push({ label: 'Призвать', onRun: () => { closeCard(); summonAsk = { actorId, spell: bookSpell, entryId: '', castRank: rank }; } });
      }
      return actions.length ? actions : null;
    }
    if (loaded.card.uuid.startsWith('Compendium.')) {
      actions.push({ label: 'Эффект', title: 'Применить эффект без траты ячейки', onRun: () => { closeCard(); void window.lodge.castSpellDirect(actorId, { spellUuid: loaded.card.uuid, spellName: loaded.card.name, rank, targetIds: allTargetIds.filter((id) => Boolean(info?.actors.some((a) => a.id === id))), spendSlot: false }).then((r) => { if (r.ok && r.note) message = r.note; if (r.ok) showSide = true; }); } });
      return actions;
    }
    return null;
  }

  function itemActivationSave(act: ItemActivationView): void {
    if (!selected || !act.save) return;
    if(act.save.cloud && onopenMap){
      const {statistic,dc,basic}=act.save;
      pendingTemplate={type:act.save.shape??'burst',size:act.save.cloud,label:act.itemName,save:true,effect:false,range:null,
        origin:{actorId:selected,spellId:act.itemId,rank:null,save:true,effect:false,itemActivation:{statistic,dc,basic,activationId:act.activationId}}};
      onopenMap();
      return;
    }
    const title = act.name === act.itemName ? act.itemName : `${act.itemName}: ${act.name}`;
    openSave({
      title,
      statistic: act.save.statistic,
      dc: act.save.dc,
      basic: act.save.basic,
      originId: selected,
      itemActivation: { actorId: selected, itemId: act.itemId, activationId: act.activationId },
    });
  }

  function damageSave(event: JournalEvent): void {
    const cleanTitle = event.inlineDamage
      ? event.title.replace(/\s*:?\s*\b\d*d\d+.*$/i, '').trim() || 'Испытание'
      : event.title;
    openSave({ title: cleanTitle, statistic: 'reflex', dc: null, basic: true, originId: event.actorId, damageEventId: event.id });
  }

  // --- Карта ---

  /** Команда карты; ошибку карта показывает у себя в подсказке. */
  async function sceneCommand(next: SceneCommand) {
    if (next.type === 'activate') {
      mapAuraPrompts = [];
      window.lodge.syncMapAuraPrompts([]);
    }
    const res = await window.lodge.sceneCommand($state.snapshot(next) as SceneCommand);
    if (res.ok && res.auraPrompts?.length) {
      const merged = new Map(mapAuraPrompts.map((p) => [p.id, p]));
      for (const p of res.auraPrompts) merged.set(p.id, p);
      mapAuraPrompts = [...merged.values()];
      window.lodge.syncMapAuraPrompts($state.snapshot(mapAuraPrompts) as MapAuraPrompt[]);
    }
    return res;
  }

  /** Заклинание по области из листа: на карту ставится его шаблон, затем — испытание тех, кто внутри. */
  function spellTemplate(spell: SpellView, book?: { entryId: string; slot: number | null }, variantId?: string | null): void {
    if (!selected) return;
    const built = buildSpellTemplate(selected, spell);
    if (!built) return;
    if (built.origin && variantId) built.origin.variantId = variantId;
    if (built.origin && book) built.origin.book = { ...book, spendSlot: !spell.cantrip };
    pendingTemplate = built;
    onopenMap?.();
  }

  /** Испытание по шаблону: если шаблон от заклинания — его спасбросок и урон, иначе — Реакция, КС вписать. */
  async function templateSave(template: TemplateData, targets: string[]): Promise<void> {
    const origin = template.origin;
    if(origin?.itemActivation){
      const {activationId,statistic,dc,basic}=origin.itemActivation;
      openSave({title:template.label,originId:origin.actorId,targets,statistic,dc,basic,
        itemActivation:{actorId:origin.actorId,itemId:origin.spellId,activationId}});
      return;
    }
    if (origin?.itemSpell) {
      const { cast, variants, statistic, basic, dc, hasDamage } = origin.itemSpell;
      saveAsk = { title: template.label, originId: origin.actorId, targets, statistic, basic, dc, variants,
        spell: { actorId: origin.actorId, spellId: cast.spellUuid, rank: cast.rank, hasDamage, itemCast: cast, spendItemCast: !cast.alreadySpent } };
      return;
    }
    let spell: SpellView | null = null;
    if (origin) {
      const loaded = origin.actorId === selected && sheet ? sheet : await window.lodge.actorSheet(origin.actorId);
      spell = loaded?.view.spellcasting.entries.flatMap((entry) => entry.groups.flatMap((group) => group.spells)).find((entry) => entry?.id === origin.spellId && (origin.rank === null || entry.rank === origin.rank)) ?? null;
    }
    if (spell?.save && origin) {
      const statistic = (['fortitude', 'reflex', 'will'].includes(spell.save.statistic) ? spell.save.statistic : 'reflex') as SaveRequest['statistic'];
      openSave({
        title: spell.name,
        statistic,
        dc: spell.save.dc,
        basic: spell.save.basic,
        originId: origin.actorId,
        variants: spell.variants?.filter((v) => origin.variantId ? v.id === origin.variantId : v.areaShape?.type === template.type && v.areaShape.size === template.size),
        maxTargets: spell.maxTargets,
        spell: { actorId: origin.actorId, spellId: spell.id, rank: origin.rank ?? spell.rank, hasDamage: Boolean(spell.damage), ...origin.book },
        targets,
      });
    } else {
      openSave({ title: template.label || 'Область', statistic: 'reflex', dc: null, basic: true, originId: origin?.actorId ?? null, targets });
    }
  }

  /** Эффект заклинания по шаблону: союзникам заклинателя в области (или врагам — по кнопке). */
  async function templateEffect(template: TemplateData, targets: string[], side: 'allies' | 'enemies' | 'all' | 'auto'): Promise<void> {
    const origin = template.origin;
    if (!origin) return;
    note(await window.lodge.spellEffect(origin.actorId, origin.spellId, [...targets], origin.rank, side));
  }

  async function sceneBackground(sceneId: string, clear: boolean): Promise<void> {
    note(await window.lodge.sceneBackground(sceneId, clear));
  }

  async function timeAdvance(seconds: number): Promise<void> {
    note(await window.lodge.timeAdvance(seconds));
  }

  async function timeSetDate(year: number, month: number, day: number, hours: number, minutes: number): Promise<void> {
    note(await window.lodge.timeSetDate(year, month, day, hours, minutes));
  }

  async function calendarStart(iso: string): Promise<void> {
    note(await window.lodge.calendarStart(iso));
  }

  function openCalendar(): void {
    onopenActors?.();
    center = 'calendar';
  }

  function closeCalendar(): void {
    if (center === 'calendar') center = 'sheet';
  }

  async function openBasic(): Promise<void> {
    if (!selected) return;
    basic = { actorId: selected, actions: await window.lodge.basicActions(selected) };
  }

  async function runBasic(key: string, map: 0 | 1 | 2, actorId: string | null = basic?.actorId ?? selected, dc: number | null = null): Promise<void> {
    if (!actorId) return;
    basic = null;
    const [actionSlug] = key.split('|');
    const allowSelf = actionSlug === 'treat-wounds' || actionSlug === 'battle-medicine' || actionSlug === 'repair';
    const targetIds = allTargetIds.filter((id) => (allowSelf || id !== actorId) && info?.actors.some((actor) => actor.id === id));
    const result = await window.lodge.basicAction(actorId, {
      key,
      map,
      targetId: targetIds[0] ?? null,
      ...(targetIds.length > 1 ? { targetIds } : {}),
      ...(dc ? { dc } : {}),
    });
    if (note(result)) showSide = true;
  }

  async function useAction(itemId: string): Promise<void> {
    if (!selected) return;
    if (note(await window.lodge.actorUse(selected, itemId, allTargetIds.filter((id) => id !== selected)))) showSide = true;
  }

  function answer(index: number | null): void {
    if (!choice) return;
    window.lodge.answerChoice(choice.id, index);
    choice = null;
  }

  async function deleteCampaign(): Promise<void> {
    if (!confirmDelete) return;
    const id = confirmDelete.id;
    confirmDelete = null;
    busy = true;
    note(await window.lodge.campaignDelete(id));
    busy = false;
  }

  async function portrait(clear: boolean): Promise<void> {
    if (!selected) return;
    note(await window.lodge.actorPortrait(selected, clear));
  }

  async function removeActor(): Promise<void> {
    if (!confirmRemove) return;
    const id = confirmRemove.id;
    confirmRemove = null;
    note(await window.lodge.actorRemove(id));
  }

  // --- Выделение нескольких в списке и меню по правой кнопке ---

  /** Выделенные в списке: Ctrl — добавить или убрать одного, Shift — все от прошлого нажатого до этого. */
  let marked = $state<string[]>([]);
  let anchor: string | null = null;
  let menu = $state<{ x: number; y: number } | null>(null);
  let confirmRemoveMany = $state<ActorSummary[] | null>(null);
  const markedSet = $derived(new Set(marked));
  const markedActors = $derived((info?.actors ?? []).filter((actor) => markedSet.has(actor.id)));
  const inEncounter = $derived(new Set(info?.encounter?.combatants.map((combatant) => combatant.actorId) ?? []));

  function clickActor(event: MouseEvent, id: string): void {
    if (event.ctrlKey || event.metaKey) {
      marked = markedSet.has(id) ? marked.filter((entry) => entry !== id) : [...marked, id];
      anchor = id;
      return;
    }
    if (event.shiftKey && anchor) {
      const ids = groups.flatMap((group) => group.actors.map((actor) => actor.id));
      const from = ids.indexOf(anchor);
      const to = ids.indexOf(id);
      if (from >= 0 && to >= 0) {
        marked = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
        return;
      }
    }
    marked = [id];
    anchor = id;
    openSheet(id);
  }

  function contextActor(event: MouseEvent, id: string): void {
    event.preventDefault();
    if (!markedSet.has(id)) {
      marked = [id];
      anchor = id;
    }
    menu = { x: Math.min(event.clientX, window.innerWidth - 240), y: Math.min(event.clientY, window.innerHeight - 260) };
  }

  async function healMarked(): Promise<void> {
    menu = null;
    for (const actor of markedActors) if (actor.hp && actor.hp.value < actor.hp.max) note(await window.lodge.actorCommand(actor.id, { type: 'hp', value: actor.hp.max }));
  }

  async function encounterMarked(add: boolean): Promise<void> {
    menu = null;
    if (add) {
      const ids = markedActors.map((actor) => actor.id).filter((id) => !inEncounter.has(id));
      if (!ids.length) return;
      if (!info?.encounter && !note(await window.lodge.encounterCommand({ type: 'create' }))) return;
      note(await window.lodge.encounterCommand({ type: 'add', actorIds: ids }));
      return;
    }
    for (const combatant of info?.encounter?.combatants ?? []) if (markedSet.has(combatant.actorId)) note(await window.lodge.encounterCommand({ type: 'remove', combatantId: combatant.id }));
  }

  async function removeMarked(): Promise<void> {
    const list = confirmRemoveMany ?? [];
    confirmRemoveMany = null;
    for (const actor of list) note(await window.lodge.actorRemove(actor.id));
    marked = [];
  }

  const pickerTabs = $derived(
    picker?.mode === 'actor'
      ? [
          { id: 'creature', label: 'Существа' },
          { id: 'other', label: 'Готовые персонажи', kinds: ['character'] },
          { id: 'hazard', label: 'Ловушки' },
        ]
      : picker?.mode === 'encounter'
        ? [
            { id: 'creature', label: 'Существа' },
            { id: 'hazard', label: 'Ловушки' },
          ]
        : picker?.mode === 'formula-learn' || picker?.mode === 'formula-buy' || picker?.mode === 'formula-craft' || picker?.mode === 'formula-spell' || picker?.mode === 'gadget' || picker?.kind === 'equipment'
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
    picker?.mode === 'actor'
      ? 'Добавить в кампанию'
      : picker?.mode === 'encounter'
        ? 'Во встречу из бестиария'
        : picker?.mode === 'formula-learn'
          ? 'Выучить формулу'
          : picker?.mode === 'formula-buy'
            ? 'Купить формулу'
            : picker?.mode === 'formula-craft'
              ? 'Изготовить без формулы'
              : picker?.mode === 'formula-spell'
                ? `Заклинание: ${picker.name}`
                : picker?.mode === 'gadget'
                ? 'Подготовить дневной гаджет'
                : picker?.mode === 'item' && picker.kind === 'equipment'
                  ? 'Добавить предмет'
                  : 'Добавить в лист',
  );
  const date = (ms: number): string => (ms ? new Date(ms).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
</script>

{#if protocolMismatch}
  <div class="protocol-mismatch-banner" role="alert">
    <span>⚠ Телефон с устаревшей версией Путеискателя ({protocolMismatch.clientVersion}) не смог подключиться. Установите свежий APK версии {protocolMismatch.serverVersion}.</span>
    <button class="plain" onclick={() => (protocolMismatch = null)}>×</button>
  </div>
{/if}

{#if phoneChoiceWait}
  <div class="phone-choice-wait-banner" role="status">
    <span>Игрок ({phoneChoiceWait.actorName}) выбирает вариант для «{phoneChoiceWait.item || phoneChoiceWait.title}»…</span>
    <span class="choice-wait-actions">
      <button class="small-button" onclick={() => phoneChoiceWait && void window.lodge.takeoverPhoneChoice(phoneChoiceWait.id)}>Выбрать за игрока</button>
      <button class="plain" onclick={() => phoneChoiceWait && void window.lodge.cancelPhoneChoice(phoneChoiceWait.id)}>Отменить</button>
    </span>
  </div>
{/if}

{#if !info}
  <div class="center"><p class="dim">Загрузка…</p></div>
{:else if info.engine.error}
  <div class="center">
    <h2>Движок правил не запустился</h2>
    <p>{info.engine.error}</p>
    <p class="dim">На экране «Связь» нажми «Сохранить отчёт» — в нём будет подробная причина.</p>
  </div>
{:else if !info.campaign}
  <div class="chooser">
    <h2>Кампании</h2>
    {#if !info.engine.ready}<p class="dim">Движок правил запускается…</p>{/if}
    <div class="create">
      <input type="text" placeholder="Название новой кампании" maxlength="80" bind:value={newName} onkeydown={(event) => event.key === 'Enter' && void createCampaign()} />
      <button class="primary" disabled={!newName.trim() || busy} onclick={() => void createCampaign()}>Создать</button>
    </div>
    <label class="create-start dim small" title="С какого дня Голариона начинается кампания. Потом можно поменять внизу вкладки «Календарь»">
      День 1 кампании:
      <input type="date" bind:value={newStart} />
      {#if newStartDate}<span>{newStartDate.text}</span>{/if}
    </label>
    {#if message}<p class="warn">{message}</p>{/if}
    <div class="campaigns">
      {#each info.campaigns as item (item.id)}
        <div class="campaign-row">
          <button class="campaign" disabled={busy || item.error !== null} onclick={() => void openCampaign(item.id)}>
            <span class="campaign-name">{item.name}</span>
            <span class="dim small">
              {#if item.error}{item.error}{:else}участников: {item.actors} · изменена {date(item.updatedAt)}{/if}
            </span>
          </button>
          <button class="plain danger" disabled={busy} title="Убрать кампанию из списка. Её папка не стирается, а переезжает в «_udalennye»" onclick={() => (confirmDelete = { id: item.id, name: item.name })}>Удалить</button>
        </div>
      {:else}
        <p class="dim">Кампаний пока нет. Введи название и нажми «Создать».</p>
      {/each}
    </div>
    <p class="dim small">
      Кампании лежат в папке {info.rootDir}.
      <button class="plain" onclick={() => void window.lodge.campaignFolder()}>Открыть папку</button>
    </p>
  </div>
{:else}
  <div class="campaign-screen" class:with-side={showSide} class:no-roster={!showRoster} class:resizing={draggingSplitter !== null} style:--side-width="{sideWidth}px">
    {#if showRoster}
    <aside class="roster">
      <div class="roster-bar">
        <input class="roster-search" type="search" placeholder="Поиск участников…" bind:value={rosterSearch} aria-label="Поиск участников" />
        <div class="add-wrap">
          <button type="button" class="add-btn" class:open={addMenuOpen} title="Добавить участника" aria-label="Добавить участника" aria-expanded={addMenuOpen} onclick={() => (addMenuOpen = !addMenuOpen)}>+</button>
          {#if addMenuOpen}
            <div class="pop-shade" role="presentation" onclick={() => (addMenuOpen = false)}></div>
            <div class="add-menu" role="menu">
              <button role="menuitem" onclick={() => ((addMenuOpen = false), (picker = { mode: 'actor' }))}>Из библиотеки (существа, прегены)…</button>
              <button role="menuitem" disabled={busy} onclick={() => ((addMenuOpen = false), void createCharacter())}>Создать персонажа в конструкторе</button>
              <button role="menuitem" disabled={busy} onclick={() => ((addMenuOpen = false), void importFile())}>Импорт из файла…</button>
            </div>
          {/if}
        </div>
      </div>

      <div class="roster-list">
        {#each filteredGroups as group (group.label)}
          <div class="group-title">{group.label} · {group.actors.length}</div>
          {#each group.actors as actor (actor.id)}
            <div class="actor" class:selected={selected === actor.id} class:marked={marked.length > 1 && markedSet.has(actor.id)}>
              <button class="actor-main" onclick={(event) => clickActor(event, actor.id)} oncontextmenu={(event) => contextActor(event, actor.id)} title="Ctrl — выделить ещё, Shift — выделить подряд, правая кнопка — действия">
                <ItemIcon img={actor.img} kind={actor.type === 'character' ? 'character' : actor.type === 'hazard' ? 'hazard' : 'creature'} size={32} />
                <span class="actor-names">
                  <span class="actor-name">
                    {actor.name}
                    {#each phonesOf(actor.id) as phone (phone.id)}
                      <span class="phone-dot" class:off={!phone.online} title="Телефон «{phone.name}» показывает этот лист{phone.online ? ' (на связи)' : ' (сейчас не на связи)'}"></span>
                    {/each}
                  </span>
                  <span class="dim small">
                    {actor.line}
                    {#if actor.conditions.length} · {actor.conditions.join(', ')}{/if}
                  </span>
                </span>
                <span class="actor-numbers">
                  {#if actor.hp}<span class:hurt={actor.hp.value < actor.hp.max} title="Очки здоровья">{actor.hp.value}/{actor.hp.max}</span>{/if}
                  {#if actor.ac !== null}<span class="dim small" title="Класс брони">КБ {actor.ac}</span>{/if}
                </span>
              </button>
              <button class="row-more" title="Действия" aria-label="Действия: {actor.name}" onclick={(event) => { event.stopPropagation(); contextActor(event, actor.id); }}>⋯</button>
            </div>
            {#each companionsByMaster.get(actor.id) ?? [] as comp (comp.id)}
              <div class="actor companion" class:selected={selected === comp.id} class:marked={marked.length > 1 && markedSet.has(comp.id)}>
                <button class="actor-main" onclick={(event) => clickActor(event, comp.id)} oncontextmenu={(event) => contextActor(event, comp.id)}>
                  <ItemIcon img={comp.img} kind={comp.type === 'character' ? 'character' : 'creature'} size={26} />
                  <span class="actor-names">
                    <span class="actor-name">
                      {comp.name}
                      {#if comp.companionKind === 'eidolon'}
                        <span class="dim small">{comp.manifested !== false ? '· воплощён' : '· отозван'}</span>
                      {/if}
                    </span>
                    <span class="dim small">{comp.line}{#if comp.conditions.length} · {comp.conditions.join(', ')}{/if}</span>
                  </span>
                  <span class="actor-numbers">
                    {#if comp.hp}<span class:hurt={comp.hp.value < comp.hp.max}>{comp.hp.value}/{comp.hp.max}</span>{/if}
                    {#if comp.ac !== null}<span class="dim small">КБ {comp.ac}</span>{/if}
                  </span>
                </button>
                {#if comp.companionKind === 'eidolon'}
                  <button
                    class="row-manifest"
                    title={comp.manifested !== false ? 'Отозвать эйдолона' : 'Воплотить эйдолона'}
                    onclick={() => void command({ type: 'toggleManifest', value: comp.manifested === false }, comp.id)}
                  >
                    {comp.manifested !== false ? '◎' : '○'}
                  </button>
                {/if}
                <button class="row-more" title="Действия" aria-label="Действия: {comp.name}" onclick={(event) => { event.stopPropagation(); contextActor(event, comp.id); }}>⋯</button>
              </div>
            {/each}
          {/each}
        {:else}
          <p class="dim hint">{rosterSearch.trim() ? 'Никто не найден.' : 'В кампании пока никого. Нажми «+», чтобы добавить существо, прегена, нового персонажа или загрузить файл.'}</p>
        {/each}
      </div>

      {#if marked.length > 1}
        <div class="batch-bar">
          <span class="dim small">{marked.length} выбр.</span>
          <button class="small" onclick={() => void healMarked()} disabled={!markedActors.some((actor) => actor.hp && actor.hp.value < actor.hp.max)}>Вылечить</button>
          <button class="small" onclick={() => void encounterMarked(true)}>{info?.encounter ? 'В бой' : 'Новый бой'}</button>
          <button class="small danger" onclick={() => (confirmRemoveMany = markedActors)}>Убрать…</button>
          <button class="small plain" aria-label="Снять выделение" onclick={() => (marked = [])}>✕</button>
        </div>
      {/if}

      <div class="roster-foot dim small">
        <span>Сохраняется само · копий: {info.backups}</span>
      </div>
    </aside>
    {/if}

    <section class="sheet-host">
      {#if message}<div class="message warn">{message} <button class="plain" onclick={() => (message = '')}>скрыть</button></div>{/if}
      <!-- Разошедшиеся копии с телефонов: строка-напоминание, само окно — по нажатию. -->
      {#if phoneCharacters.length}
        <div class="phone-notice" role="status">
          <div class="phone-notice-head">
            <b>🔔 Персонажи в Ложе и на телефонах разошлись: {phoneCharacters.length}</b>
            <span class="dim small">{phoneCharacters.map((notice) => notice.actorName).join(', ')}</span>
          </div>
          <div class="phone-notice-actions"><button class="primary" onclick={() => (conflictsOpen = true)}>Выбрать версии…</button></div>
        </div>
      {/if}
      {#if importReport}
        <div class="phone-notice" role="status">
          <div class="phone-notice-head">
            <b>Импорт из Pathbuilder: «{importReport.name}»</b>
            <button class="plain" onclick={() => (importReport = null)}>скрыть</button>
          </div>
          {#if importReport.notes.length}
            <p class="dim small">Что перенеслось не так, как в файле, или не нашлось в библиотеке. Тот же список — в конструкторе, вкладка «Основа».</p>
            <ul class="phone-notice-changes">
              {#each importReport.notes as item, index (index)}<li><b>{item.name}</b>: {item.note}</li>{/each}
            </ul>
          {:else}
            <p class="small">Всё перенеслось: числа совпадают с Pathbuilder.</p>
          {/if}
        </div>
      {/if}
      {#if activeScreen === 'map'}
        <MapView
          scene={info.scene}
          scenes={info.scenes}
          actors={info.actors}
          encounter={info.encounter}
          selectedId={selected}
          {targetId}
          {extraTargetIds}
          pending={pendingTemplate}
          cameraSnapshot={camera.snapshot}
          cameraConfig={camera.config}
          cameraLiveAnalysis={camera.latestAnalysis}
          cameraLiveFrameUrl={camera.latestFrameDataUrl}
          cameraLiveSeq={camera.latestFrameSeq}
          oncameraanalysis={({ analysis, dataUrl }) => camera.syncFromDialog(analysis, dataUrl)}
          {externalTrails}
          oncommand={sceneCommand}
          onselect={(id) => { select(id); window.lodge.selectMapActor(id); }}
          ontarget={setPrimaryTarget}
          ontoggleTarget={toggleTarget}
          onsheet={openSheet}
          onbackground={(sceneId, clear) => void sceneBackground(sceneId, clear)}
          onalignedbackground={async (sceneId, payload) => {
            note(await window.lodge.sceneApplyAlignedBackground(sceneId, payload));
          }}
          onsave={(template, targets) => void templateSave(template, targets)}
          oneffect={(template, targets, side) => void templateEffect(template, targets, side)}
          onpendingdone={() => {
            pendingTemplate = null;
            window.lodge.notifyPendingTemplateDone();
          }}
          auraPrompts={info.encounter?.started ? mapAuraPrompts : []}
          onaurasave={(prompt) => {
            mapAuraPrompts = mapAuraPrompts.filter((p) => p.id !== prompt.id);
            window.lodge.syncMapAuraPrompts($state.snapshot(mapAuraPrompts) as MapAuraPrompt[]);
            openSave({
              title: prompt.name,
              statistic: prompt.statistic,
              dc: prompt.dc,
              basic: prompt.basic,
              originId: prompt.sourceActorId,
              targets: [prompt.targetId],
              npcAura: { sourceActorId: prompt.sourceActorId, actionId: prompt.actionId },
            });
          }}
          ondismissaura={(id) => {
            mapAuraPrompts = mapAuraPrompts.filter((p) => p.id !== id);
            window.lodge.syncMapAuraPrompts($state.snapshot(mapAuraPrompts) as MapAuraPrompt[]);
          }}
          oncameracontrol={(action) => void camera.handleAction(action)}
          oncameraupdateconfig={(patch) => void window.lodge.cameraConfigSave(patch)}
          onmanualmove={(actorId) => void camera.handleAction({ type: 'notify-manual-move', actorId })}
          onopenbind={() => {
            bindOpen = true;
            if (camera.latestFrameDataUrl) void camera.analyzeLatestFrame();
            else if (!camera.latestAnalysis?.ok) void camera.handleAction({ type: 'request-shot' });
          }}
          ontrailschange={(payload) => window.lodge.syncMapTrails(payload)}
        />
      {:else if center === 'calendar' && info.clock}
        <div class="sub-bar">
          <button class="small" onclick={closeCalendar}>← Вернуться к листу</button>
          <span class="dim small">Календарь Голариона</span>
        </div>
        <Calendar clock={info.clock} onset={(year, month, day, hours, minutes) => void timeSetDate(year, month, day, hours, minutes)} onstart={(iso) => void calendarStart(iso)} onera={(era) => void window.lodge.calendarEra(era).then(note)} />
      {:else if center === 'builder' && builderApi && selectedIsCharacter}
        {#key selected}
          <Builder
            api={builderApi}
            stamp={builderStamp}
            initialSection={builderInitialSection}
            onstrict={(value) => void window.lodge.campaignSetting('strictBuild', value).then(note).then(() => builderStamp++)}
            oncard={(uuid) => void showLink(uuid)}
            onitem={(itemId) => void showItem(itemId)}
            onclose={() => (center = 'sheet')}
          />
        {/key}
      {:else if sheet}
        <Sheet
          view={sheet.view}
          {context}
          conditions={info.conditions}
          oncommand={(next) => void command(next)}
          onitem={(id) => void showItem(id)}
          onspell={(id, rank) => void showItem(id, rank)}
          onlink={(uuid, rank) => void showLink(uuid, true, rank ?? null)}
          onadd={(kind) => (picker = { mode: 'item', kind })}
          onportrait={(clear) => void portrait(clear)}
          onroll={(request) => selected && void roll(selected, request)}
          onuse={(itemId) => void useAction(itemId)}
          onaction={(key) => void runBasic(key, 0, selected)}
          onbasic={() => void openBasic()}
          onsave={spellSave}
          oncounteract={(spell) => selected && openCounteractFromSpell(selected, spell)}
          onactivatesave={itemActivationSave}
          ontemplate={spellTemplate}
          oncustom={() => (customFor = selected)}
          onidentify={(item) => selected && (identifying = { item, ownerId: selected })}
          onrepair={(itemId) => selected && void repairShield(selected, itemId)}
          onafflictionsave={(id) => selected && void runAfflictionSave(selected, id)}
          ontreataffliction={(id) => selected && void runTreatAffliction(selected, id)}
          onafflictioncard={(aff) => void showAfflictionCard(aff)}
          onselectactor={(id) => select(id)}
          onrolldamage={(dmg) => inlineDamage(dmg, false)}
          onapplyaffliction={(parsed) => openAfflictionDraft(parsed)}
          onapplyspelleffect={(uuid, name, rank) => void applyEffect(uuid, name, 'effect', false, rank)}
          onpickaffliction={() => (afflictionPickerFor = selected)}
          onopenbuilder={selectedIsCharacter ? (tab) => { builderInitialSection = sheetTabToBuilderSection(tab); center = 'builder'; } : undefined}
          onduplicate={selected ? () => void duplicate(selected!) : undefined}
          onexport={selected ? () => void exportFile() : undefined}
          onexportpdf={selected && selectedIsPlayerCharacter ? () => openPdfExport(selected!, selectedActor?.name ?? '') : undefined}
          onpickFormula={(mode) => {
            picker = mode === 'learn'
              ? { mode: 'formula-learn' }
              : mode === 'buy'
                ? { mode: 'formula-buy' }
                : mode === 'craft'
                  ? { mode: 'formula-craft' }
                  : { mode: 'gadget' };
          }}
          onpickCraftSpell={(formula, quantity, spendCoins) => {
            if (!formula.spellSlot) return;
            picker = { mode: 'formula-spell', uuid: formula.uuid, name: formula.name, spec: formula.spellSlot, quantity, spendCoins };
          }}
          onsummon={(spell, entryId, rank) => selected && (summonAsk = { actorId: selected, spell, entryId, castRank: rank })}
          onexploit={(prefer) => void runExploit(prefer)}
          onmagusspellstrike={async (req) => {
            if (!selected) return;
            const res = await window.lodge.actorMagusSpellstrike(selected, { ...req, targetId: targetId ?? null });
            if (note(res)) showSide = true;
          }}
          onoverchargewand={(itemId, after) => selected && void overchargeWand(selected, itemId, after)}
          onrepairwand={(itemId) => selected && void repairWand(selected, itemId)}
          ondrugactivation={(act, opts) => selected && void drugActivation(selected, act, opts)}
          onitemspellsave={itemSpellSave}
          onitemspellcounteract={itemSpellCounteract}
          onitemspellsummon={itemSpellSummon}
          onitemspelltemplate={itemSpellTemplate}
          onactionrecharge={(itemId) => selected && void command({ type: 'startRecharge', itemId }, selected)}
          oncastspell={(spell, entry, rank, slot) => void castSpell(spell, entry, rank, slot)}
          oncastitemspell={(item, spell, ctx, needOvercharge) => void castItemSpell(item, spell, ctx, needOvercharge)}
        />
      {:else if selected}
        <div class="center"><p class="dim">Лист собирается…</p></div>
      {:else}
        <div class="center">
          <p>Выбери участника слева или в бою справа — здесь откроется его лист.</p>
          <p class="dim">Движок правил: PF2e {info.engine.version}{info.engine.startMs !== null ? `, запущен за ${info.engine.startMs} мс` : ''}.</p>
        </div>
      {/if}
    </section>

    {#if showSide}
      <aside class="side">
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div
          class="v-splitter"
          class:active={draggingSplitter === 'v'}
          title="Потяни, чтобы изменить ширину панели (двойной щелчок — сброс)"
          onpointerdown={startVSplitter}
          onpointermove={moveVSplitter}
          onpointerup={endVSplitter}
          onpointercancel={endVSplitter}
          ondblclick={resetVSplitter}
        ></div>
        <Clock clock={info.clock} onadvance={(seconds) => void timeAdvance(seconds)} oncalendar={openCalendar} onrest={() => void window.lodge.restParty().then(note)} />
        <div class="dock-bar">
          <div class="dock-switch" role="tablist" aria-label="Режим правой панели">
            <button role="tab" aria-selected={rightMode === 'split'} class:on={rightMode === 'split'} onclick={() => (rightMode = 'split')}>Сплит</button>
            <button role="tab" aria-selected={rightMode === 'combat'} class:on={rightMode === 'combat'} onclick={() => (rightMode = 'combat')}>Бой</button>
            <button role="tab" aria-selected={rightMode === 'journal'} class:on={rightMode === 'journal'} onclick={() => (rightMode = 'journal')}>Журнал</button>
          </div>
          <select class="dock-target" value={targetId ?? ''} onchange={(event) => setPrimaryTarget(event.currentTarget.value || null)} aria-label="Основная цель">
            <option value="">◎ Цель…</option>
            {#each sortedActors as actor (actor.id)}<option value={actor.id}>{actor.name}{actor.ac !== null ? ` · КБ ${actor.ac}` : ''}</option>{/each}
          </select>
          {#if targetId || extraTargetIds.length > 0}
            <button class="dock-clear" title="Сбросить основную и дополнительные цели" onclick={clearTargets}>
              ✕ {(targetId ? 1 : 0) + extraTargetIds.length}
            </button>
          {/if}
        </div>
        {#if rightMode !== 'journal'}
          <div class="side-body" bind:this={sideBodyEl}>
          <div
            class="side-tracker"
            class:full={rightMode === 'combat'}
            style={rightMode === 'split' ? `flex: 0 0 calc(${(trackerRatio * 100).toFixed(2)}% - 3px);` : ''}
          >
            <Tracker
              encounter={info.encounter}
              encounters={info.encounters}
              actors={info.actors}
              selectedId={selected}
              {targetId}
              {extraTargetIds}
              {lastTurn}
              oncommand={(next) => void encounter(next)}
              onselect={openSheet}
              ontarget={setPrimaryTarget}
              ontoggleTarget={toggleTarget}
              onclearTargets={clearTargets}
              onlibrary={() => (picker = { mode: 'encounter' })}
              onturnitem={(event, index, mode) => void turnItem(event, index, mode)}
              scout={info.scout ?? { active: false, bonus: 1 }}
              onscout={() => void window.lodge.togglePartyScout().then(note)}
              onpartyperception={() => void rollPartyPerception()}
            />
          </div>
          {#if rightMode === 'split'}
            <!-- svelte-ignore a11y_no_static_element_interactions -->
            <div
              class="h-splitter"
              class:active={draggingSplitter === 'h'}
              title="Потяни вверх/вниз, чтобы изменить высоту журнала (двойной щелчок — сброс)"
              onpointerdown={startHSplitter}
              onpointermove={moveHSplitter}
              onpointerup={endHSplitter}
              onpointercancel={endHSplitter}
              ondblclick={resetHSplitter}
            ></div>
          {/if}
          {#if rightMode !== 'combat'}
            <Journal
              events={journal}
              party={info.actors.filter((actor) => actor.type === 'character').map((actor) => ({ id: actor.id, name: actor.name }))}
              {targetId}
              {targetName}
              {targetShieldRaised}
              onapply={(event, request, combinedParentIds) => applyDamage(event, request, combinedParentIds)}
              ondamage={rollDamage}
              onspellstrikedamage={rollSpellstrikeDamage}
              onspellstrikesave={openSpellstrikeSave}
              onfinisherfail={rollFinisherFailure}
              onpersistent={(event, instances) => void applyJournalPersistent(event, instances)}
              onundo={(event) => void undo(event)}
              onreroll={(event, options) => void rerollJournal(event, options)}
              onflatreroll={(event, options) => void rerollFlatCheck(event, options)}
              onsave={damageSave}
              ondeathability={(event, ability) => void triggerDeathAbility(event, ability)}
              ontriggeredstrike={(event, effects) => void runTriggeredStrikeEffects(event, effects)}
              onstrikefollowup={(event, spec, fallbackTargetId) => void runStrikeFollowUp(event, spec, fallbackTargetId)}
              onturnitem={(event, index, mode) => void turnItem(event, index, mode)}
              onclear={() => void window.lodge.journalClear()}
              onclearplayers={(actorId) => void window.lodge.journalClearPlayers(actorId)}
              onlink={(uuid) => void showLink(uuid, true, null)}
            />
          {/if}
          </div>
        {:else}
          <div class="side-body" bind:this={sideBodyEl}>
            <Journal
              events={journal}
              party={info.actors.filter((actor) => actor.type === 'character').map((actor) => ({ id: actor.id, name: actor.name }))}
              {targetId}
              {targetName}
              {targetShieldRaised}
              onapply={(event, request, combinedParentIds) => applyDamage(event, request, combinedParentIds)}
              ondamage={rollDamage}
              onspellstrikedamage={rollSpellstrikeDamage}
              onspellstrikesave={openSpellstrikeSave}
              onfinisherfail={rollFinisherFailure}
              onpersistent={(event, instances) => void applyJournalPersistent(event, instances)}
              onundo={(event) => void undo(event)}
              onreroll={(event, options) => void rerollJournal(event, options)}
              onflatreroll={(event, options) => void rerollFlatCheck(event, options)}
              onsave={damageSave}
              ondeathability={(event, ability) => void triggerDeathAbility(event, ability)}
              ontriggeredstrike={(event, effects) => void runTriggeredStrikeEffects(event, effects)}
              onstrikefollowup={(event, spec, fallbackTargetId) => void runStrikeFollowUp(event, spec, fallbackTargetId)}
              onturnitem={(event, index, mode) => void turnItem(event, index, mode)}
              onclear={() => void window.lodge.journalClear()}
              onclearplayers={(actorId) => void window.lodge.journalClearPlayers(actorId)}
              onlink={(uuid) => void showLink(uuid, true, null)}
            />
          </div>
        {/if}
      </aside>
    {/if}
  </div>
{/if}

{#if picker}
  {@const actorTraditions = sheet?.view.id === selected ? sheet.view.spellcasting.entries.map((e) => e.tradition).filter((t): t is string => Boolean(t)) : []}
  <LibraryPicker
    title={pickerTitle}
    tabs={pickerTabs}
    {busy}
    status={pickerStatus}
    withCount={picker.mode === 'encounter' || picker.mode === 'actor'}
    maxCount={picker.mode === 'actor' ? 10 : 20}
    actorLevel={picker.mode !== 'actor' && picker.mode !== 'encounter' && sheet?.view.id === selected ? sheet.view.level : null}
    craftMode={picker.mode === 'formula-craft'}
    preferTraditions={actorTraditions}
    spellOnly={picker.mode === 'formula-spell' ? { uuid: picker.uuid, name: picker.name, spec: picker.spec, count: picker.quantity, spendCoins: picker.spendCoins } : null}
    onpick={(uuid, count, duration, spellUuid, spendCoins) => void pick(uuid, count, duration, spellUuid, spendCoins)}
    onclose={() => (picker = null)}
  />
{/if}

{#if summonAsk}
  <SummonPicker
    actorId={summonAsk.actorId}
    spell={summonAsk.spell}
    entryId={summonAsk.entryId}
    castRank={summonAsk.castRank}
    hasSlot={summonAsk.hasSlot ?? true}
    itemCast={summonAsk.itemCast ?? null}
    onclose={() => (summonAsk = null)}
    onsummoned={(msg) => {
      message = msg;
      void window.lodge.campaignState().then((s) => (info = s));
    }}
  />
{/if}

{#if basic}
  <BasicActions
    actorName={info?.actors.find((actor) => actor.id === basic!.actorId)?.name ?? ''}
    actions={basic.actions}
    {targetName}
    onrun={(key, map) => void runBasic(key, map)}
    onopencard={(action) => {
      if (!action.uuid || !basic) return;
      cardBasicAction = { label: action.name, map: Boolean(action.attack), key: action.key, actorId: basic.actorId };
      void showLink(action.uuid, false, null);
    }}
    onclose={() => (basic = null)}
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
            void command({ type: 'craftItem', uuid: p.uuid, quantity: p.quantity, extraDays: 0, spendCoins: p.spendCoins, hasFormula: p.hasFormula, ...(p.spellUuid ? { spellUuid: p.spellUuid } : {}), step: 'finish', outcome: p.outcome }, aid);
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
                void command({ type: 'craftItem', uuid: p.uuid, quantity: p.quantity, extraDays: clamped, spendCoins: p.spendCoins, hasFormula: p.hasFormula, ...(p.spellUuid ? { spellUuid: p.spellUuid } : {}), step: 'finish', outcome: p.outcome }, aid);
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

{#if customFor}
  <CustomEffect
    actorName={info?.actors.find((actor) => actor.id === customFor)?.name ?? selectedName}
    skills={sheet?.view.id === customFor ? sheet.view.skills.map((skill) => ({ slug: skill.slug, label: skill.label, lore: Boolean(skill.lore) })) : []}
    onsubmit={(next) => {
      const actorId = customFor;
      customFor = null;
      void command(next, actorId);
    }}
    oncancel={() => (customFor = null)}
  />
{/if}

{#if card}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="shade card-layer" onclick={(event) => event.target === event.currentTarget && closeCard()}>
    <div class="card-dialog">
      <div class="card-bar">
        {#if cardHistory.length > 0}<button class="plain" onclick={cardBack}>← Назад</button>{/if}
        {#if cardActor}<span class="dim small">проверки в тексте бросаются за: {info?.actors.find((actor) => actor.id === cardActor)?.name ?? ''}{effectTargetNames.length ? ` · эффекты вешаются на: ${effectTargetNames.join(', ')}` : ''}</span>{:else if effectTargetNames.length}<span class="dim small">эффекты вешаются на: {effectTargetNames.join(', ')}</span>{/if}
        <span class="spacer"></span>
        {#if cardAffliction && (info?.actors.length ?? 0) > 0}
          <button
            class="plain"
            onclick={() => {
              if (!cardAffliction) return;
              openAfflictionDraft(cardAffliction);
              closeCard();
            }}
          >
            Наложить недуг…
          </button>
        {/if}
        <button class="plain" onclick={closeCard}>Закрыть</button>
      </div>
      <div class="card-host">
        {#if card}
          {@const cardConsumeAct = cardActor && cardItemId && sheet?.view.id === cardActor ? (sheet.view.itemActivations.find((a) => a.itemId === cardItemId && a.needsConfirm && a.ready && !a.exhausted) ?? null) : null}
          <Card
            card={card.card}
            context={cardContext}
            page={card.page}
            onlink={(uuid, rank) => void showLink(uuid, true, rank ?? null)}
            onconsume={cardConsumeAct && cardActor ? () => { const aid = cardActor!; const act = cardConsumeAct; closeCard(); void command({ type: 'activateItem', itemId: act.itemId, activationId: act.activationId }, aid); } : null}
            spellManualActions={cardActor ? buildCardSpellManualActions(cardActor, card) : null}
            basicAction={cardBasicAction ? {
              label: cardBasicAction.label,
              map: cardBasicAction.map,
              onRun: (map) => {
                const ba = cardBasicAction;
                cardBasicAction = null;
                closeCard();
                basic = null;
                if (ba) void runBasic(ba.key, map);
              },
            } : null}
          />
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if afflictionPickerFor}
  <AfflictionPicker
    actorName={info?.actors.find((a) => a.id === afflictionPickerFor)?.name ?? ''}
    onpick={(parsed) => {
      const targetFor = afflictionPickerFor;
      afflictionPickerFor = null;
      openAfflictionDraft(parsed, targetFor);
    }}
    oncustom={() => {
      const targetFor = afflictionPickerFor;
      afflictionPickerFor = null;
      openAfflictionDraft(blankAffliction(), targetFor);
    }}
    oncard={(uuid) => {
      afflictionPickerFor = null;
      void showLink(uuid);
    }}
    onclose={() => (afflictionPickerFor = null)}
  />
{/if}

{#if afflictionDraft}
  <AfflictionDialog
    actorName={afflictionDraft.targetName}
    parsed={afflictionDraft.parsed}
    targets={afflictionTargetList}
    initialTargetId={afflictionDraft.targetId}
    onsubmit={(affliction: AfflictionInput, chosenTargetId?: string) => {
      const target = chosenTargetId || afflictionDraft!.targetId;
      afflictionDraft = null;
      void command({ type: 'applyAffliction', affliction }, target);
    }}
    oncancel={() => (afflictionDraft = null)}
  />
{/if}

{#if choice}
  <div class="shade">
    <div class="choice-dialog" role="dialog" aria-label={choice.question.title}>
      <h3>{choice.question.title || 'Выбор'}</h3>
      <p>{choice.question.prompt}</p>
      {#if choice.question.choices.length > 10}
        <!-- svelte-ignore a11y_autofocus -->
        <input class="choice-search" type="search" placeholder="Поиск" bind:value={choiceSearch} autofocus />
      {/if}
      <div class="choice-list">
        {#each choiceList as { option, index } (index)}
          <div class="choice-line">
            <button class="choice" onclick={() => answer(index)}>
              {#if option.img}<ItemIcon img={option.img} kind="feat" size={26} />{/if}
              <span>{option.label}</span>
            </button>
            <!-- Описание варианта: карточка открывается поверх вопроса, закрыл — вопрос на месте. -->
            {#if option.uuid}<button class="plain choice-info" title="Описание" aria-label="Описание: {option.label}" onclick={() => void showLink(option.uuid!)}>i</button>{/if}
          </div>
        {/each}
      </div>
      <div class="dialog-actions"><button class="plain" onclick={() => answer(null)}>Отмена</button></div>
    </div>
  </div>
{/if}

{#if confirmDelete}
  <div class="shade">
    <div class="choice-dialog" role="dialog" aria-label="Удалить кампанию">
      <h3>Удалить кампанию?</h3>
      <p>«{confirmDelete.name}» исчезнет из списка вместе с участниками и резервными копиями.</p>
      <p class="dim small">Папка кампании не стирается: она переедет в «_udalennye» внутри папки кампаний. Передумаешь — её можно вернуть на место руками.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmDelete = null)}>Оставить</button>
        <button class="danger" onclick={() => void deleteCampaign()}>Удалить</button>
      </div>
    </div>
  </div>
{/if}

{#if menu}
  <div class="menu-shade" role="presentation" onclick={() => (menu = null)} oncontextmenu={(event) => (event.preventDefault(), (menu = null))}></div>
  <div class="actor-menu" role="menu" style="left: {menu.x}px; top: {menu.y}px">
    <div class="menu-title dim small">{markedActors.length === 1 ? markedActors[0]!.name : `Выделено: ${markedActors.length}`}</div>
    <button role="menuitem" onclick={() => void healMarked()} disabled={!markedActors.some((actor) => actor.hp && actor.hp.value < actor.hp.max)}>Вылечить полностью</button>
    {#if markedActors.length === 1}
      <button role="menuitem" disabled={busy} title="Копия персонажа в кампании: «… (копия)»" onclick={() => void duplicate(markedActors[0]!.id)}>Копия</button>
      <button role="menuitem" disabled={busy} title="Сохранить в файл" onclick={() => ((menu = null), void window.lodge.actorExport(markedActors[0]!.id).then(note))}>В файл…</button>
      {#if markedActors[0]!.type === 'character' && !markedActors[0]!.masterId}
        <button role="menuitem" disabled={busy} title="Сохранить интерактивный лист персонажа в PDF" onclick={() => { const a = markedActors[0]!; menu = null; openPdfExport(a.id, a.name); }}>Лист в PDF…</button>
      {/if}
    {/if}
    {#if info?.encounter}
      <button role="menuitem" onclick={() => void encounterMarked(true)} disabled={!markedActors.some((actor) => !inEncounter.has(actor.id))}>Во встречу «{info.encounter.name}»</button>
      <button role="menuitem" onclick={() => void encounterMarked(false)} disabled={!markedActors.some((actor) => inEncounter.has(actor.id))}>Убрать из встречи</button>
    {:else}
      <!-- Встречи ещё нет — выделенные сразу в новую. -->
      <button role="menuitem" onclick={() => void encounterMarked(true)}>В новую встречу</button>
    {/if}
    {#if markedActors.length === 1}
      <button role="menuitem" onclick={() => (setPrimaryTarget(markedActors[0]!.id), (menu = null))}>Сделать целью</button>
    {/if}
    <button role="menuitem" class="danger-text" onclick={() => ((confirmRemoveMany = markedActors), (menu = null))}>Убрать из кампании…</button>
    {#if marked.length > 1}<button role="menuitem" class="plain" onclick={() => ((marked = []), (menu = null))}>Снять выделение</button>{/if}
  </div>
{/if}

{#if bindOpen && info}
  <MapCameraBindDialog
    analysis={camera.latestAnalysis}
    actors={info.actors}
    encounter={info.encounter}
    config={camera.config}
    onrefreshframe={() => void camera.handleAction({ type: 'request-shot' })}
    onapply={(payload) => void camera.handleAction({ type: 'apply-bindings', ...payload })}
    onclose={() => (bindOpen = false)}
  />
{/if}

{#if identifying}
  <IdentifyDialog
    item={identifying.item}
    ownerId={identifying.ownerId}
    party={(info?.actors ?? []).filter((actor) => actor.type === 'character').map((actor) => ({ id: actor.id, name: actor.name }))}
    onclose={() => (identifying = null)}
  />
{/if}

{#if pdfTarget}
  <PdfExportDialog
    actorName={pdfTarget.name}
    mode="desktop"
    busy={pdfBusy}
    error={pdfError}
    onsubmit={(opts) => void runPdfExport(opts)}
    oncancel={() => (pdfTarget = null)}
  />
{/if}

{#if conflictsOpen && phoneCharacters.length}
  <PhoneConflicts
    notices={phoneCharacters}
    {busy}
    ondecide={(key, decision) => void decidePhone(key, decision)}
    onopen={(actorId) => ((conflictsOpen = false), openSheet(actorId))}
    onclose={() => (conflictsOpen = false)}
  />
{/if}

{#if confirmRemoveMany}
  <div class="shade">
    <div class="choice-dialog" role="dialog" aria-label="Убрать из кампании">
      <h3>Убрать из кампании: {confirmRemoveMany.length}?</h3>
      <p>{confirmRemoveMany.map((actor) => `«${actor.name}»`).join(', ')} — исчезнут из кампании вместе с листами. Вернуть можно будет только из резервной копии.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmRemoveMany = null)}>Оставить</button>
        <button class="danger" onclick={() => void removeMarked()}>Убрать</button>
      </div>
    </div>
  </div>
{/if}

{#if confirmRemove}
  <div class="shade">
    <div class="choice-dialog" role="dialog" aria-label="Убрать из кампании">
      <h3>Убрать из кампании?</h3>
      <p>«{confirmRemove.name}» исчезнет из кампании вместе со своим листом. Вернуть можно будет только из резервной копии.</p>
      <div class="dialog-actions">
        <button class="plain" onclick={() => (confirmRemove = null)}>Оставить</button>
        <button class="danger" onclick={() => void removeActor()}>Убрать</button>
      </div>
    </div>
  </div>
{/if}

{#if pendingEffect}
  <EffectDurationDialog
    effectName={pendingEffect.name}
    targetName={pendingEffect.targetName}
    onsubmit={(duration) => {
      const next = pendingEffect!;
      pendingEffect = null;
      void (async () => {
        for (const tid of next.targetIds) {
          await command({ type: 'applyEffect', uuid: next.uuid, originId: next.originId, rank: next.rank, spellId: next.spellId, ...(duration ? { duration } : {}) }, tid);
        }
      })();
    }}
    oncancel={() => (pendingEffect = null)}
  />
{/if}

{#if afflictionTurn}
  <AfflictionTurnDialog
    eventId={afflictionTurn.eventId}
    prompts={afflictionTurn.prompts}
    onclose={() => (afflictionTurn = null)}
  />
{/if}

{#if counteractAsk && info}
  <CounteractDialog
    casterId={counteractAsk.casterId}
    casterName={info.actors.find((a) => a.id === counteractAsk!.casterId)?.name ?? ''}
    actors={info.actors}
    initialTargetId={targetId ?? null}
    request={counteractAsk.request}
    onclose={() => (counteractAsk = null)}
    ondone={(msg) => {
      showSide = true;
      if (msg) message = msg;
    }}
  />
{/if}

{#if sustainReminders.length > 0}
  <div class="sustain-pop-stack" role="status" aria-live="polite">
    {#each sustainReminders as rem (rem.actorId)}
      <div class="sustain-pop-card">
        <div class="sustain-pop-head">
          <b>⏳ Поддержание ({rem.actorName})</b>
          <button class="plain" onclick={() => (sustainReminders = sustainReminders.filter((r) => r.actorId !== rem.actorId))}>Закрыть</button>
        </div>
        <div class="sustain-pop-list">
          {#each rem.spells as sp (sp.spellId)}
            <div class="sustain-pop-row">
              <span>«{sp.name}» ({sp.rank} ур.{sp.auraRadius ? ` · ${sp.auraRadius} фт` : ''})</span>
              <div class="sustain-pop-btns">
                <button
                  class="small-button"
                  onclick={() => {
                    sustainReminders = sustainReminders
                      .map((r) => (r.actorId === rem.actorId ? { ...r, spells: r.spells.filter((x) => x.spellId !== sp.spellId) } : r))
                      .filter((r) => r.spells.length > 0);
                    void command({ type: 'sustainSpell', spellId: sp.spellId, name: sp.name, rank: sp.rank, active: true, action: 'sustain' }, rem.actorId);
                  }}
                >
                  Поддержать (1 д.)
                </button>
                <button
                  class="small-button danger"
                  onclick={() => {
                    sustainReminders = sustainReminders
                      .map((r) => (r.actorId === rem.actorId ? { ...r, spells: r.spells.filter((x) => x.spellId !== sp.spellId) } : r))
                      .filter((r) => r.spells.length > 0);
                    void command({ type: 'sustainSpell', spellId: sp.spellId, name: sp.name, rank: sp.rank, active: false, action: 'stop' }, rem.actorId);
                  }}
                >
                  Снять
                </button>
              </div>
            </div>
          {/each}
        </div>
      </div>
    {/each}
  </div>
{/if}

<svelte:window onkeydown={(event) => (event.key === 'Escape' && counteractAsk ? (counteractAsk = null) : event.key === 'Escape' && pendingEffect ? (pendingEffect = null) : event.key === 'Escape' && menu ? (menu = null) : event.key === 'Escape' && card && !picker && closeCard())} />

<style>
  .center,
  .chooser {
    padding: 28px 24px;
    max-width: 680px;
    margin: 0 auto;
  }

  h2 {
    margin-bottom: 12px;
    font-size: 20px;
  }

  .create {
    display: flex;
    gap: 8px;
    margin: 12px 0;
  }

  .create input {
    flex: 1;
    font-size: 15px;
  }

  .campaigns {
    display: flex;
    flex-direction: column;
    border-top: 1px solid var(--line);
    margin: 14px 0;
  }

  .campaign-row {
    display: flex;
    align-items: center;
    gap: 8px;
    border-bottom: 1px solid var(--line);
    padding: 4px 0;
  }

  .campaign-row .campaign {
    flex: 1;
    min-width: 0;
    border: none;
    background: transparent;
    border-radius: 6px;
  }

  .campaign-row .campaign:hover:not(:disabled) {
    background: var(--bg-raised);
  }

  .campaign {
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    padding: 9px 10px;
  }

  .campaign-name {
    font-size: 16px;
    font-weight: 600;
    color: var(--gold-bright);
  }

  .campaign-screen {
    display: grid;
    grid-template-columns: 248px 1fr;
    height: 100%;
    min-height: 0;
  }

  .campaign-screen.resizing {
    user-select: none;
  }

  .campaign-screen.with-side {
    grid-template-columns: 248px 1fr var(--side-width, 348px);
  }

  .campaign-screen.no-roster {
    grid-template-columns: 1fr;
  }

  .campaign-screen.no-roster.with-side {
    grid-template-columns: 1fr var(--side-width, 348px);
  }

  .roster {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-raised);
    border-right: 1px solid var(--line-strong);
  }

  .roster-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--line);
  }

  .roster-search {
    flex: 1;
    min-width: 0;
    padding: 5px 8px;
    font-size: 13px;
  }

  .add-wrap {
    position: relative;
    flex: none;
  }

  .add-btn {
    width: 30px;
    height: 30px;
    padding: 0;
    font-size: 18px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-color: var(--gold-dim);
    color: var(--gold-bright);
    background: var(--green-deep);
  }

  .pop-shade {
    position: fixed;
    inset: 0;
    z-index: 35;
  }

  .add-menu {
    position: absolute;
    left: 0;
    top: calc(100% + 4px);
    z-index: 40;
    display: flex;
    flex-direction: column;
    min-width: 240px;
    padding: 4px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.7);
  }

  .add-menu button {
    text-align: left;
    border: none;
    background: transparent;
    padding: 7px 10px;
    font-size: 13px;
  }

  .add-menu button:hover:not(:disabled) {
    background: var(--bg-panel);
  }

  .roster-list {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    background: var(--bg);
  }

  .group-title {
    padding: 8px 10px 4px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--text-dim);
    background: var(--bg-raised);
    border-bottom: 1px solid var(--line);
  }

  .actor {
    position: relative;
    display: flex;
    align-items: stretch;
    border-bottom: 1px solid var(--line);
  }

  .actor.selected {
    background: var(--bg-panel);
    box-shadow: inset 2px 0 0 var(--gold);
  }

  .actor.marked {
    background: color-mix(in srgb, var(--gold) 14%, var(--bg-panel));
  }

  .actor.companion {
    padding-left: 16px;
    background: color-mix(in srgb, var(--bg-raised) 45%, var(--bg));
  }

  .actor.companion.selected {
    background: var(--bg-panel);
  }

  .actor-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 4px 6px 10px;
    text-align: left;
    background: transparent;
    border: none;
    border-radius: 0;
  }

  .actor-main:hover:not(:disabled) {
    background: var(--bg-raised);
  }

  .actor-names {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.25;
  }

  .actor-name {
    display: flex;
    align-items: center;
    gap: 5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 14px;
  }

  .actor-names .small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .phone-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--hp-good);
    flex: none;
  }

  .phone-dot.off {
    background: var(--dot-off);
  }

  .actor-numbers {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    font-variant-numeric: tabular-nums;
    font-size: 12px;
    line-height: 1.25;
    padding-right: 2px;
  }

  .hurt {
    color: var(--warn);
  }

  .row-more,
  .row-manifest {
    width: 24px;
    padding: 0;
    background: transparent;
    border: none;
    border-radius: 0;
    color: var(--text-faint);
    font-size: 14px;
    flex: none;
  }

  .row-more {
    opacity: 0.25;
  }

  .actor:hover .row-more,
  .row-more:focus-visible {
    opacity: 1;
    color: var(--text);
  }

  .row-manifest:hover:not(:disabled) {
    color: var(--gold-bright);
  }

  .batch-bar {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 8px;
    border-top: 1px solid var(--gold-dim);
    background: var(--bg-panel);
  }

  .batch-bar .small {
    padding: 3px 7px;
    font-size: 12px;
  }

  .menu-shade {
    position: fixed;
    inset: 0;
    z-index: 40;
  }

  .actor-menu {
    position: fixed;
    z-index: 41;
    display: flex;
    flex-direction: column;
    min-width: 220px;
    padding: 4px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.65);
  }

  .actor-menu button {
    text-align: left;
    border: none;
    background: transparent;
    padding: 6px 10px;
    font-size: 13px;
  }

  .actor-menu button:hover:not(:disabled) {
    background: var(--bg-panel);
  }

  .menu-title {
    padding: 4px 10px 6px;
    border-bottom: 1px solid var(--line);
    margin-bottom: 2px;
  }

  .danger-text {
    color: var(--bad);
  }

  .hint {
    padding: 14px 12px;
    font-size: 13px;
  }

  .roster-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-top: 1px solid var(--line);
  }

  .create-start {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: -4px 0 12px;
  }

  .side {
    position: relative;
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg-raised);
    border-left: 1px solid var(--line-strong);
  }

  .v-splitter {
    position: absolute;
    left: -3px;
    top: 0;
    bottom: 0;
    width: 6px;
    cursor: col-resize;
    z-index: 20;
    background: transparent;
  }

  .v-splitter:hover,
  .v-splitter.active {
    background: rgba(212, 175, 95, 0.35);
  }

  .side-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .h-splitter {
    flex: 0 0 6px;
    height: 6px;
    cursor: row-resize;
    background: var(--bg-inset);
    border-top: 1px solid var(--line-strong);
    border-bottom: 1px solid var(--line-strong);
  }

  .h-splitter:hover,
  .h-splitter.active {
    background: rgba(212, 175, 95, 0.35);
  }

  .sustain-pop-stack {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 80;
    display: flex;
    flex-direction: column;
    gap: 8px;
    max-width: min(380px, 92vw);
  }

  .sustain-pop-card {
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: 8px;
    padding: 10px 12px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: 13px;
  }

  .sustain-pop-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    color: var(--gold-bright);
  }

  .sustain-pop-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .sustain-pop-row {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 6px 8px;
    border-radius: 6px;
    background: var(--bg-inset);
  }

  .sustain-pop-btns {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }

  .dock-bar {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
  }

  .dock-switch {
    display: inline-flex;
    border: 1px solid var(--line-strong);
    border-radius: 6px;
    overflow: hidden;
    flex: none;
  }

  .dock-switch button {
    padding: 3px 8px;
    font-size: 12px;
    border: none;
    border-radius: 0;
    background: transparent;
    color: var(--text-dim);
  }

  .dock-switch button.on {
    background: var(--bg-panel);
    color: var(--gold-bright);
    font-weight: 600;
  }

  .dock-target {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    font-size: 12px;
  }

  .dock-clear {
    flex: none;
    padding: 3px 7px;
    font-size: 12px;
    border-color: var(--bad);
    color: var(--bad);
    background: transparent;
  }

  .side-tracker {
    display: flex;
    flex-direction: column;
    min-height: 0;
    flex: 0 1 56%;
    border-bottom: 1px solid var(--line-strong);
  }

  .side-tracker.full {
    flex: 1;
    border-bottom: none;
  }

  .sheet-host {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--bg);
  }

  .sheet-host > :global(.sheet) {
    flex: 1;
  }

  .sub-bar {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 14px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .message {
    padding: 6px 14px;
    border-bottom: 1px solid var(--line);
    font-size: 13px;
  }

  .phone-notice {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 8px 12px 0;
    padding: 10px 14px;
    border: 1px solid var(--gold-dim);
    border-radius: var(--radius);
    background: var(--bg-raised);
    max-height: 40vh;
    overflow-y: auto;
  }

  .phone-notice-head {
    display: flex;
    align-items: baseline;
    gap: 10px;
    flex-wrap: wrap;
  }

  .phone-notice-changes {
    margin: 0;
    padding-left: 18px;
    font-size: 13px;
  }

  .phone-notice-actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
  }

  .small {
    padding: 4px 9px;
    font-size: 12px;
  }

  .plain {
    background: transparent;
    border-color: transparent;
    padding: 3px 9px;
    font-size: 12px;
    color: var(--text-dim);
  }

  .danger {
    border-color: var(--bad);
    color: var(--bad);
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
    width: min(720px, 94vw);
    height: min(720px, 90vh);
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.75);
    overflow: hidden;
  }

  .card-bar {
    display: flex;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--line);
    background: var(--bg-raised);
  }

  .card-host {
    flex: 1;
    min-height: 0;
  }

  .spacer {
    flex: 1;
  }

  .choice-dialog {
    width: min(480px, 92vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px 18px;
    background: var(--bg-raised);
    border: 1px solid var(--gold-dim);
    border-radius: 10px;
    box-shadow: 0 16px 48px rgba(0, 0, 0, 0.75);
  }

  .choice-search {
    width: 100%;
  }

  .choice-list {
    display: flex;
    flex-direction: column;
    gap: 4px;
    overflow-y: auto;
    min-height: 0;
  }

  .choice {
    display: flex;
    align-items: center;
    gap: 10px;
    text-align: left;
    padding: 6px 12px;
  }

  .choice-line {
    display: flex;
    gap: 4px;
  }

  .choice-line .choice {
    flex: 1;
  }

  .choice-info {
    flex: none;
    width: 34px;
    font-style: italic;
    font-weight: 700;
    color: var(--gold-bright);
  }

  /* Карточка поверх вопроса правил: её открывают кнопкой «i» у варианта. */
  .shade.card-layer {
    z-index: 72;
  }

  .dialog-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }

  .dim {
    color: var(--text-dim);
  }

  .warn {
    color: var(--warn);
  }

  .protocol-mismatch-banner,
  .phone-choice-wait-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 8px 14px;
    font-size: 13px;
    border-bottom: 1px solid var(--gold-dim);
  }

  .protocol-mismatch-banner {
    background: rgba(168, 50, 50, 0.25);
    color: #ffd5d5;
  }

  .phone-choice-wait-banner {
    background: rgba(180, 140, 60, 0.18);
    color: var(--gold-bright);
  }

  .choice-wait-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-shrink: 0;
  }
</style>
