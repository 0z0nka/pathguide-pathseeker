import type { ActionView, BasicActionRequest, BasicActionView, CheckResult, CounteractRequest, ItemActivationView, ItemCastContext, ItemSpellView, RollInput, RollRequest, SpellEntryView, SpellSummonView, SpellView } from '@lodge/core';
import type { PhoneGmRollAsk, PhoneRollActionResponse, PhoneRollOutcomeItem, PhoneRollPreview } from '@lodge/sync';
import { connection } from './connection.svelte';
import { game } from './game.svelte';
import { heroSync } from './hero-sync.svelte';
import { workshop } from './workshop.svelte';

export interface ActiveRollSession {
  source: 'online' | 'offline' | 'gm-ask';
  actorId: string;
  askId?: string;
  gmKind?: PhoneGmRollAsk['kind'];
  gmBanner?: string | null;
  gmContext?: {
    kind: PhoneGmRollAsk['kind'];
    request?: RollRequest;
    afflictionId?: string;
    conditionId?: string;
  };
  preview: PhoneRollPreview;
  request?: RollRequest;
  basicRequest?: BasicActionRequest;
  specialKind?:
    | 'repair-shield'
    | 'affliction-save'
    | 'treat-affliction'
    | 'exploit-vulnerability'
    | 'craft-item'
    | 'inventor-overdrive'
    | 'inventor-explode'
    | 'identify'
    | 'activate-item'
    | 'use-unstable-action'
    | 'overcharge-wand'
    | 'repair-wand'
    | 'drug-activation'
    | 'magus-spellstrike';
  specialPayload?: Record<string, unknown>;
  /** Для перегрузки палочки: какое действие заклинания запустить сразу после проверки КС 10. */
  afterOverchargeKind?: 'attack' | 'save' | 'damage' | 'counteract' | 'summon' | 'cast';
  targetIds?: string[];
  entryId?: string | null;
  slot?: number | null;
  busy: boolean;
  switchingVariant?: boolean;
  error: string;
  result: PhoneRollActionResponse | null;
  rerollUsed?: boolean;
  parentSession?: ActiveRollSession | null;
  parentKey?: string | null;
  damageDone?: Record<string, { total: number; critical: boolean }>;
}

class RollFlow {
  active = $state<ActiveRollSession | null>(null);
  gmQueue = $state<PhoneGmRollAsk[]>([]);
  private gmResultQueue: Parameters<RollFlow['openGmResult']>[0][] = [];
  private autoBusy = false;
  private inFlight = false;
  targetPickerOpen = $state(false);
  basicActionsState = $state<{
    actorId: string;
    offline: boolean;
    actions: BasicActionView[];
    loading: boolean;
  } | null>(null);
  saveDialog = $state<{
    actorId: string;
    spell?: SpellView;
    entryId?: string;
    rank?: number;
    slot?: number | null;
    itemActivation?: ItemActivationView;
    itemCast?: ItemCastContext | null;
    itemSpell?: {
      item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean };
      spell: ItemSpellView;
    } | null;
    alreadySpent?: boolean;
    preselectedTargets?: string[];
    offline: boolean;
  } | null>(null);
  summonDialog = $state<{
    actorId: string;
    spell: Pick<SpellView, 'id' | 'name' | 'cantrip'> & { summon?: SpellSummonView | null };
    entryId: string;
    castRank: number;
    slot?: number | null;
    hasSlot: boolean;
    itemCast?: ItemCastContext | null;
  } | null>(null);
  counteractDialog = $state<{
    actorId: string;
    request: CounteractRequest;
  } | null>(null);
  toast = $state<string | null>(null);
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private variantSeq = 0;

  constructor() {
    connection.onGmRollAsk = (ask) => this.enqueueGmAsk(ask);
    connection.onGmRollResult = (msg) => this.openGmResult(msg);
    connection.onGmRollCancel = (askId, reason) => this.cancelGmAsk(askId, reason);
    heroSync.onSustainSavePrompt = (actorId, prompt) => this.openSustainSave(actorId, prompt);
  }

  private openGmResult(msg: {
    askId: string;
    actorId: string;
    result: CheckResult;
    canHeroReroll?: boolean;
    note?: string | null;
    gmContext?: ActiveRollSession['gmContext'];
  }): void {
    const chk = msg.result;
    if (this.active) {
      if (this.active.source === 'gm-ask') {
        this.gmResultQueue.push(msg);
        return;
      }
      const mod = chk.totalModifier >= 0 ? `+${chk.totalModifier}` : `−${Math.abs(chk.totalModifier)}`;
      const label = msg.gmContext?.kind === 'initiative' ? `Инициатива (${chk.actorName})` : (chk.title || 'Результат проверки');
      const outcome = chk.outcomeLabel ? ` · ${chk.outcomeLabel}` : '';
      this.notify(`${label}: ${chk.total} (кубик ${chk.die ?? '?'} ${mod})${outcome}`);
      return;
    }
    const isInit = msg.gmContext?.kind === 'initiative';
    const banner = isInit ? `Инициатива: ${chk.actorName}` : (chk.title || 'Результат проверки');
    this.active = {
      source: 'gm-ask',
      actorId: msg.actorId,
      askId: msg.askId,
      gmKind: msg.gmContext?.kind,
      gmContext: msg.gmContext,
      gmBanner: banner,
      preview: {
        kind: 'check',
        actorId: msg.actorId,
        title: isInit ? `Инициатива (${chk.title || 'Восприятие'})` : (chk.title || 'Проверка'),
        modifiers: [],
        total: chk.totalModifier,
        formula: chk.formula,
        dc: chk.dc?.value ?? null,
        dcLabel: chk.dc?.label ?? null,
        target: null,
        rollTwice: false,
        dice: [{ number: 1, faces: 20, label: null }],
        dcHidden: !chk.dc,
      },
      busy: false,
      error: '',
      result: {
        ok: true,
        result: chk,
        canHeroReroll: Boolean(msg.canHeroReroll),
        ...(msg.note ? { note: msg.note } : {}),
      },
    };
  }

  notify(text: string): void {
    this.toast = text;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.toastTimer = null;
      this.toast = null;
    }, 3500);
  }

  private shouldAutoReplyGmAsk(kind: PhoneGmRollAsk['kind']): boolean {
    if (kind === 'recovery') return game.settings.autoPersistentRecovery;
    if (kind === 'dying') return game.settings.autoDyingRecovery;
    return game.settings.autoRoll;
  }

  private enqueueGmAsk(ask: PhoneGmRollAsk): void {
    if (this.shouldAutoReplyGmAsk(ask.kind)) {
      connection.replyGmRoll(ask.askId, { dice: [] });
      return;
    }
    this.gmQueue = [...this.gmQueue, ask];
    if (!this.active) this.openNextGmAsk();
  }

  private cancelGmAsk(askId: string, reason: 'overridden' | 'completed' | 'cancelled'): void {
    this.gmQueue = this.gmQueue.filter((item) => item.askId !== askId);
    if (this.active?.source === 'gm-ask' && this.active.askId === askId) {
      this.active = null;
      if (reason === 'overridden') this.notify('Ведущий выполнил этот бросок за тебя');
      else if (reason === 'cancelled') this.notify('Запрос отменён Ведущим');
      this.openNextGmAsk();
    }
  }

  private openNextGmAsk(): void {
    if (this.active) return;
    if (this.gmResultQueue.length) {
      const nextResult = this.gmResultQueue.shift();
      if (nextResult) {
        this.openGmResult(nextResult);
        return;
      }
    }
    if (!this.gmQueue.length) return;
    const [next, ...rest] = this.gmQueue;
    this.gmQueue = rest;
    if (!next) return;
    if (this.shouldAutoReplyGmAsk(next.kind)) {
      connection.replyGmRoll(next.askId, { dice: [] });
      this.openNextGmAsk();
      return;
    }
    const labels: Record<PhoneGmRollAsk['kind'], string> = {
      save: 'Ведущий просит спасбросок',
      initiative: 'Ведущий просит бросить инициативу',
      dying: 'Ведущий просит проверку «При смерти»',
      recovery: 'Ведущий просит проверку восстановления',
      affliction: 'Ведущий просит спасбросок от недуга',
      subsystem: 'Ведущий просит проверку сцены',
      damage: 'Ведущий просит бросить кубики',
    };
    this.active = {
      source: 'gm-ask',
      actorId: next.actorId,
      askId: next.askId,
      gmKind: next.kind,
      gmBanner: `${labels[next.kind]} (${next.actorName})${next.sourceTitle ? ` — ${next.sourceTitle}` : ''}`,
      preview: next.preview,
      busy: false,
      error: '',
      result: null,
    };
  }

  private fallbackPreview(actorId: string, title: string, kind: 'check' | 'damage' = 'check'): PhoneRollPreview {
    return {
      kind,
      actorId,
      title,
      modifiers: [],
      total: kind === 'check' ? 0 : null,
      formula: null,
      dc: null,
      dcLabel: null,
      target: null,
      rollTwice: false,
      dice: [{ number: 1, faces: kind === 'check' ? 20 : 6, label: null }],
      dcHidden: false,
      secret: false,
    };
  }

  private async ensureOfflineReady(actorId: string, offline: boolean): Promise<boolean> {
    if (!offline) return true;
    if (typeof workshop.ready !== 'boolean') return true;
    if (workshop.ready && (workshop.openId === actorId || workshop.sheet?.id === actorId)) return true;
    const ownId = heroSync.currentOwn ?? ((workshop.list ?? []).some((h) => h.id === actorId) ? actorId : null);
    if (ownId) {
      const ok = await workshop.ensureOpen(ownId);
      if (ok && workshop.ready) return true;
    }
    return workshop.ready;
  }

  async startRoll(
    actorId: string,
    request: RollRequest,
    opts: {
      offline?: boolean;
      targetIds?: string[];
      entryId?: string;
      slot?: number | null;
      forceDialog?: boolean;
      hideVariants?: boolean;
      spendSlot?: boolean;
      parentSession?: ActiveRollSession | null;
      parentKey?: string | null;
    } = {},
  ): Promise<void> {
    const offline = Boolean(opts.offline);
    if (this.inFlight) return;
    this.inFlight = true;
    try {
    const chosenTargets =
      opts.targetIds !== undefined
        ? opts.targetIds
        : 'targetId' in request && request.targetId
          ? [request.targetId]
          : request.kind === 'check' && !(request.traits ?? []).includes('attack')
            ? []
            : [...game.targets];

    if (offline) {
      const ready = await this.ensureOfflineReady(actorId, true);
      if (!ready) {
        this.notify('Не удалось открыть локальную копию героя для броска');
        return;
      }
      let preview = await workshop.previewRoll(actorId, request, {
        entryId: opts.entryId,
        slot: opts.slot,
        targetIds: chosenTargets,
        hideVariants: opts.hideVariants,
      });
      if (!preview) {
        this.notify('Не удалось подготовить бросок');
        return;
      }
      if (opts.hideVariants) preview = { ...preview, hideVariants: true, canSpendSlot: false, spendSlot: false };
      if (opts.spendSlot === false) preview = { ...preview, canSpendSlot: false, spendSlot: false };
      const needsChoice = this.previewNeedsChoice(preview);
      const draft: ActiveRollSession = {
        source: 'offline',
        actorId,
        preview,
        request,
        targetIds: chosenTargets,
        entryId: opts.entryId ?? null,
        slot: opts.slot ?? null,
        busy: false,
        error: '',
        result: null,
        parentSession: opts.parentSession ?? null,
        parentKey: opts.parentKey ?? null,
      };
      if (game.settings.autoRoll && !opts.forceDialog && !needsChoice) {
        await this.executeDraft(draft, {
          dice: [],
          ...(preview.canSpendSlot ? { spendSlot: preview.spendSlot ?? true } : {}),
          ...(preview.showMapPicker ? { map: preview.map ?? 0 } : {}),
        });
      } else {
        this.active = draft;
      }
      return;
    }

    const res = await connection.requestRollPreview(actorId, request, {
      targetIds: chosenTargets,
      entryId: opts.entryId,
      slot: opts.slot,
    });
    if (!res.ok || !res.preview) {
      this.notify(res.error ?? 'Не удалось подготовить бросок');
      return;
    }
    let preview = res.preview;
    if (opts.hideVariants) preview = { ...preview, hideVariants: true, canSpendSlot: false, spendSlot: false };
    if (opts.spendSlot === false) preview = { ...preview, canSpendSlot: false, spendSlot: false };
    const needsChoice = this.previewNeedsChoice(preview);
    const draft: ActiveRollSession = {
      source: 'online',
      actorId,
      preview,
      request,
      targetIds: chosenTargets,
      entryId: opts.entryId ?? null,
      slot: opts.slot ?? null,
      busy: false,
      error: '',
      result: null,
      parentSession: opts.parentSession ?? null,
      parentKey: opts.parentKey ?? null,
    };
    if (game.settings.autoRoll && !opts.forceDialog && !needsChoice) {
      await this.executeDraft(draft, {
        dice: [],
        ...(preview.canSpendSlot ? { spendSlot: preview.spendSlot ?? true } : {}),
        ...(preview.showMapPicker ? { map: preview.map ?? 0 } : {}),
      });
    } else {
      this.active = draft;
    }
    } finally {
      this.inFlight = false;
    }
  }

  private previewNeedsChoice(preview: PhoneRollPreview): boolean {
    return (
      (!preview.hideVariants && (preview.variants?.length ?? 0) > 1) ||
      Boolean(preview.recallKnowledgeOptions && !preview.recallKnowledgeOptions.hasTarget) ||
      (preview.treatWoundsTiers?.length ?? 0) > 0 ||
      (preview.performVariants?.length ?? 0) > 0 ||
      Boolean(preview.medicineImmunity) ||
      Boolean(preview.actionImmunity) ||
      Boolean(preview.aidStatistics?.length) ||
      (preview.repairTargets?.length ?? 0) > 1 ||
      Boolean(preview.shardDistribution && (preview.targets?.length ?? 0) >= 2) ||
      Boolean(preview.maxTargets && (preview.targets?.length ?? 0) > preview.maxTargets) ||
      Boolean(
        preview.kind === 'check' &&
          (preview.maxTargets ?? 0) > 1 &&
          (preview.targets?.length ?? 0) === 0 &&
          !preview.target,
      )
    );
  }

  async switchVariant(variantId: string): Promise<void> {
    const cur = this.active;
    if (!cur || !cur.request || (cur.request.kind !== 'spell-attack' && cur.request.kind !== 'spell-damage')) return;
    const variant = cur.preview.variants?.find((v) => v.id === variantId);
    if (!variant) return;
    const seq = ++this.variantSeq;
    const updatedReq: RollRequest = {
      ...cur.request,
      variantId: variant.id,
      overlayId: variant.overlayId,
      actions: variant.actions,
    };
    this.active = { ...cur, switchingVariant: true, request: updatedReq, preview: { ...cur.preview, selectedVariantId: variant.id } };
    const res =
      cur.source === 'offline'
        ? await workshop.previewRoll(cur.actorId, updatedReq, {
            entryId: cur.entryId ?? undefined,
            slot: cur.slot,
            targetIds: cur.targetIds,
          })
        : await connection
            .requestRollPreview(cur.actorId, updatedReq, {
              targetIds: cur.targetIds,
              entryId: cur.entryId ?? undefined,
              slot: cur.slot,
            })
            .then((r) => (r.ok ? r.preview ?? null : null));
    if (seq !== this.variantSeq || !this.active || this.active.actorId !== cur.actorId) return;
    const latest = this.active;
    if (res) {
      this.active = {
        ...latest,
        switchingVariant: false,
        request: updatedReq,
        preview: { ...res, selectedVariantId: variant.id },
      };
    } else {
      this.active = {
        ...latest,
        switchingVariant: false,
        request: updatedReq,
        preview: { ...latest.preview, selectedVariantId: variant.id },
      };
    }
  }

  private async performSession(cur: ActiveRollSession, input: RollInput): Promise<PhoneRollActionResponse> {
    if (cur.specialKind) {
      if (cur.specialKind === 'use-unstable-action') {
        const itemId = String(cur.specialPayload?.['itemId'] ?? '');
        const targetIds = Array.isArray(cur.specialPayload?.['targetIds']) ? cur.specialPayload['targetIds'].map(String) : [];
        const typed = input.dice?.[0];
        const unstableDie = typeof typed === 'number' && typed >= 1 && typed <= 20 ? Math.trunc(typed) : undefined;
        return cur.source === 'offline'
          ? workshop.useAction(cur.actorId, itemId, targetIds, unstableDie)
          : connection.useAction(cur.actorId, itemId, targetIds, unstableDie);
      }
      if (cur.source === 'offline') {
        const aid = cur.actorId;
        if (cur.specialKind === 'repair-shield') {
          return workshop.repairShieldCheck(aid, String(cur.specialPayload?.['itemId'] ?? ''), typeof cur.specialPayload?.['dc'] === 'number' ? cur.specialPayload['dc'] : undefined, input);
        } else if (cur.specialKind === 'affliction-save') {
          return workshop.afflictionSave(aid, String(cur.specialPayload?.['afflictionId'] ?? ''), input);
        } else if (cur.specialKind === 'treat-affliction') {
          return workshop.treatAffliction(aid, String(cur.specialPayload?.['afflictionId'] ?? ''), input);
        } else if (cur.specialKind === 'craft-item') {
          return workshop.craftItem(aid, cur.specialPayload ?? {}, input);
        } else if (cur.specialKind === 'inventor-overdrive') {
          return workshop.inventorOverdrive(aid, input);
        } else if (cur.specialKind === 'inventor-explode') {
          return workshop.inventorExplode(aid, cur.specialPayload ?? {}, input);
        } else if (cur.specialKind === 'activate-item') {
          const itemId = String(cur.specialPayload?.['itemId'] ?? '');
          const activationId = String(cur.specialPayload?.['activationId'] ?? 'desc-0');
          const targetId = input.recipientId ?? (typeof cur.specialPayload?.['targetId'] === 'string' ? cur.specialPayload['targetId'] : null);
          return workshop.activateItem(aid, itemId, activationId, input, targetId);
        } else if (cur.specialKind === 'overcharge-wand') {
          return workshop.overchargeWand(aid, String(cur.specialPayload?.['itemId'] ?? ''), input);
        } else if (cur.specialKind === 'repair-wand') {
          return workshop.repairWand(aid, String(cur.specialPayload?.['itemId'] ?? ''), input);
        } else if (cur.specialKind === 'drug-activation') {
          const actId = typeof cur.specialPayload?.['activationId'] === 'string' ? cur.specialPayload['activationId'] : null;
          const voluntaryFail = input.voluntaryFail === true || cur.specialPayload?.['voluntaryFail'] === true;
          return workshop.drugActivation(aid, String(cur.specialPayload?.['itemId'] ?? ''), actId, input, false, voluntaryFail);
        } else if (cur.specialKind === 'magus-spellstrike') {
          return workshop.magusSpellstrike(aid, cur.specialPayload ?? {}, input, false);
        }
        return { ok: false, error: 'Это действие доступно при связи с Ложей' };
      }
      if (cur.specialKind === 'drug-activation' && input.voluntaryFail) {
        return connection.executeSpecialRoll(cur.actorId, cur.specialKind, { ...(cur.specialPayload ?? {}), voluntaryFail: true }, input);
      }
      return connection.executeSpecialRoll(cur.actorId, cur.specialKind, cur.specialPayload ?? {}, input);
    }
    if (cur.basicRequest) {
      return cur.source === 'offline'
        ? workshop.basicAction(cur.actorId, cur.basicRequest, input)
        : connection.executeBasicAction(cur.actorId, cur.basicRequest, cur.targetIds, input);
    }
    if (cur.request) {
      return cur.source === 'offline'
        ? workshop.roll(cur.actorId, cur.request, input, cur.targetIds)
        : connection.executeRoll(cur.actorId, cur.request, {
            targetIds: cur.targetIds,
            input,
            entryId: cur.entryId ?? undefined,
            slot: cur.slot,
            spendSlot: input.spendSlot,
          });
    }
    return { ok: false, error: 'Неизвестный бросок' };
  }

  /** Автобросок без показа окна ввода: сразу выполняет бросок и открывает только готовый результат. */
  private async executeDraft(draft: ActiveRollSession, input: RollInput): Promise<void> {
    if (this.autoBusy) return;
    this.autoBusy = true;
    try {
      const res = await this.performSession(draft, input);
      if (!res.ok) {
        this.notify(res.error ?? 'Бросок не состоялся');
        return;
      }
      if (res.secret) {
        this.notify('🔒 Скрытая проверка отправлена Ведущему');
        this.openNextGmAsk();
        return;
      }
      if (draft.parentSession && draft.parentKey && res.result?.kind === 'damage') {
        draft.parentSession.damageDone = {
          ...(draft.parentSession.damageDone ?? {}),
          [draft.parentKey]: { total: res.result.total, critical: Boolean(res.result.critical) },
        };
      }
      this.active = { ...draft, busy: false, error: '', result: res };
    } finally {
      this.autoBusy = false;
    }
  }

  async submit(input: RollInput): Promise<void> {
    const cur = this.active;
    if (!cur || cur.busy) return;
    this.active = { ...cur, busy: true, error: '' };

    if (cur.source === 'gm-ask' && cur.askId) {
      connection.replyGmRoll(cur.askId, input);
      this.active = null;
      this.notify('Бросок отправлен Ведущему');
      this.openNextGmAsk();
      return;
    }

    const res = await this.performSession(cur, input);
    if (!this.active) return;
    if (!res.ok) {
      this.active = { ...cur, busy: false, error: res.error ?? 'Бросок не состоялся' };
      return;
    }
    if (res.secret) {
      this.active = null;
      this.notify('🔒 Скрытая проверка отправлена Ведущему');
      this.openNextGmAsk();
      return;
    }
    if (cur.parentSession && cur.parentKey && res.result?.kind === 'damage') {
      cur.parentSession.damageDone = {
        ...(cur.parentSession.damageDone ?? {}),
        [cur.parentKey]: { total: res.result.total, critical: Boolean(res.result.critical) },
      };
    }
    this.active = { ...cur, busy: false, result: res };
  }

  backToParent(): void {
    const cur = this.active;
    if (!cur?.parentSession) {
      this.active = null;
      this.openNextGmAsk();
      return;
    }
    this.active = { ...cur.parentSession, busy: false, error: '' };
  }

  cancel(): void {
    const cur = this.active;
    if (!cur) return;
    if (cur.source === 'gm-ask' && cur.askId) {
      connection.replyGmRoll(cur.askId, null);
    }
    if (cur.parentSession) {
      this.active = { ...cur.parentSession, busy: false, error: '' };
      return;
    }
    this.active = null;
    this.openNextGmAsk();
  }

  async rollDamage(targetItem: PhoneRollOutcomeItem | null, critical: boolean, itemKey?: string, halve = false): Promise<void> {
    const cur = this.active;
    const baseResult = targetItem?.result ?? cur?.result?.result;
    if (!cur || !baseResult || baseResult.kind !== 'check') return;
    const offline = cur.source === 'offline';
    const targetId = targetItem?.targetId ?? baseResult.target?.id ?? null;
    const isMulti = (cur.result?.multiResults?.length ?? 0) > 1;
    const isSpellstrike = Boolean(baseResult.spellstrike);
    const parentOpts = isMulti
      ? { parentSession: cur, parentKey: itemKey ?? `${targetId ?? 'none'}:0` }
      : isSpellstrike
        ? { parentSession: cur, parentKey: 'weapon' }
        : {};

    if (baseResult.strike) {
      await this.startRoll(
        cur.actorId,
        {
          kind: 'damage',
          strike: baseResult.strike.slug,
          itemId: baseResult.strike.itemId,
          critical,
          targetId,
          ...(baseResult.strike.finisher ? { finisher: true, finisherSuboption: baseResult.strike.finisherSuboption ?? null } : {}),
          ...(baseResult.strike.consumedToggleOptions?.length ? { consumedToggleOptions: baseResult.strike.consumedToggleOptions } : {}),
          ...(baseResult.strike.targetedOffGuard ? { targetedOffGuard: true } : {}),
          ...(baseResult.strike.fallbackDamage ? { fallbackDamage: baseResult.strike.fallbackDamage } : {}),
          ...(baseResult.strike.deletedWeaponSnapshot ? { deletedWeaponSnapshot: baseResult.strike.deletedWeaponSnapshot } : {}),
        },
        { offline, targetIds: targetId ? [targetId] : [], ...parentOpts },
      );
      return;
    }
    if (baseResult.spell?.hasDamage) {
      await this.startRoll(
        cur.actorId,
        {
          kind: 'spell-damage',
          spellId: baseResult.spell.id,
          rank: baseResult.spell.rank,
          overlayId: baseResult.spell.overlayId ?? null,
          actions: baseResult.spell.actions ?? null,
          variantId: baseResult.spell.variantId ?? null,
          critical,
          targetId,
          ...(halve ? { halve: true } : {}),
          ...(baseResult.spell.consumedToggleOptions?.length ? { consumedToggleOptions: baseResult.spell.consumedToggleOptions } : {}),
          ...(baseResult.spell.itemCast ? { itemCast: baseResult.spell.itemCast } : {}),
        },
        { offline, targetIds: targetId ? [targetId] : [], spendSlot: false, hideVariants: true, ...parentOpts },
      );
    }
  }

  async rollSpellstrikeSpellDamage(critical: boolean): Promise<void> {
    const cur = this.active;
    const baseResult = cur?.result?.result;
    if (!cur || !baseResult || baseResult.kind !== 'check' || !baseResult.spellstrike) return;
    const ss = baseResult.spellstrike;
    const targetId = baseResult.target?.id ?? null;
    await this.startRoll(
      cur.actorId,
      {
        kind: 'spell-damage',
        spellId: ss.spellId,
        rank: ss.rank,
        critical,
        targetId,
        ...(ss.itemCast ? { itemCast: ss.itemCast } : {}),
      },
      {
        offline: cur.source === 'offline',
        targetIds: targetId ? [targetId] : [],
        spendSlot: false,
        hideVariants: true,
        parentSession: cur,
        parentKey: 'spell',
      },
    );
  }

  openSpellstrikeSave(): void {
    const cur = this.active;
    const baseResult = cur?.result?.result;
    if (!cur || !baseResult || baseResult.kind !== 'check' || !baseResult.spellstrike?.save) return;
    if (cur.source === 'offline') {
      this.notify('Спасбросок целей доступен при подключении к Ложе');
      return;
    }
    const ss = baseResult.spellstrike;
    const save = ss.save!;
    const targetIds = baseResult.target?.id ? [baseResult.target.id] : [];
    const spellStub: SpellView = {
      id: ss.spellId,
      name: ss.spellName,
      img: null,
      rank: ss.rank,
      baseRank: ss.rank,
      glyph: null,
      expended: false,
      signature: false,
      uses: null,
      attack: false,
      damage: ss.hasDamage,
      save: { statistic: save.statistic, basic: save.basic, dc: save.dc },
      area: null,
      areaShape: null,
      range: null,
      effect: false,
      areaEffect: null,
      cantrip: false,
      sustained: false,
      counteract: false,
      summon: null,
    };
    this.saveDialog = {
      actorId: cur.actorId,
      spell: ss.itemCast ? undefined : spellStub,
      rank: ss.rank,
      alreadySpent: true,
      ...(ss.itemCast
        ? {
            itemCast: { ...ss.itemCast, alreadySpent: true },
            itemSpell: {
              item: { itemId: ss.itemCast.itemId, name: ss.spellName, kind: ss.itemCast.kind, alreadySpent: true },
              spell: {
                uuid: ss.itemCast.spellUuid,
                name: ss.spellName,
                rank: ss.rank,
                cost: 0,
                save: { statistic: save.statistic, basic: save.basic, dc: save.dc },
                damage: ss.hasDamage,
                dc: save.dc,
              } as ItemSpellView,
            },
          }
        : {}),
      preselectedTargets: save.isArea ? [] : targetIds,
      offline: false,
    };
  }

  async startMagusSpellstrike(
    actorId: string,
    req: {
      strikeIndex: number;
      entryId?: string | null;
      spellId: string;
      rank: number;
      slotIndex?: number | null;
      map: 0 | 1 | 2;
      itemCast?: ItemCastContext | null;
    },
    offline: boolean,
  ): Promise<void> {
    const targetId = game.targets[0] ?? null;
    await this.startSpecialRoll(
      actorId,
      'magus-spellstrike',
      {
        strikeIndex: req.strikeIndex,
        entryId: req.entryId ?? null,
        spellId: req.spellId,
        rank: req.rank,
        slotIndex: req.slotIndex ?? null,
        targetId,
        map: req.map,
        ...(req.itemCast ? { itemCast: req.itemCast } : {}),
      },
      offline,
    );
  }

  async rollFinisherFailureDamage(chk: CheckResult, itemKey?: string): Promise<void> {
    const cur = this.active;
    const failDmg = chk.finisherFailureDamage;
    if (!cur || !failDmg) return;
    const isMulti = (cur.result?.multiResults?.length ?? 0) > 1;
    const parentOpts = isMulti
      ? { parentSession: cur, parentKey: itemKey ?? `${failDmg.targetId ?? 'none'}:0` }
      : {};
    await this.startRoll(
      cur.actorId,
      {
        kind: 'inline-damage',
        formula: failDmg.formula,
        types: failDmg.types,
        title: failDmg.title,
        targetId: failDmg.targetId,
        halve: failDmg.halve,
      },
      { offline: cur.source === 'offline', targetIds: failDmg.targetId ? [failDmg.targetId] : [], ...parentOpts },
    );
  }

  async heroReroll(targetId: string | null = null, manualDice?: number[]): Promise<void> {
    const cur = this.active;
    if (!cur || cur.busy || cur.rerollUsed) return;
    const baseDc = cur.preview.dc ?? undefined;
    const input: RollInput = {
      ...(baseDc !== undefined ? { dc: baseDc } : {}),
      ...(manualDice?.length ? { dice: manualDice } : {}),
    };

    const targetItem =
      cur.result?.multiResults && targetId
        ? cur.result.multiResults.find((item) => item.targetId === targetId) ?? null
        : null;
    const flatRerollCtx = targetItem?.flatReroll ?? cur.result?.flatReroll ?? null;
    if (flatRerollCtx) {
      this.active = { ...cur, busy: true, error: '' };
      const res =
        cur.source === 'offline'
          ? await workshop.heroReroll(cur.actorId, {
              checkKind: 'flat-check',
              flatReroll: flatRerollCtx,
              input,
            })
          : await connection.heroReroll(cur.actorId, {
              checkKind: 'flat-check',
              flatReroll: flatRerollCtx,
              targetId,
              input,
            });
      if (!this.active) return;
      if (!res.ok) {
        this.active = { ...cur, busy: false, error: res.error ?? 'Переброс не состоялся' };
        return;
      }
      if (cur.result?.multiResults && cur.result.multiResults.length > 1 && targetId && res.result) {
        const nextMulti = cur.result.multiResults.map((item) =>
          item.targetId === targetId
            ? { ...item, result: res.result!, canHeroReroll: false, flatReroll: null }
            : { ...item, canHeroReroll: false, flatReroll: null },
        );
        this.active = {
          ...cur,
          busy: false,
          result: { ...cur.result, multiResults: nextMulti, canHeroReroll: false, flatReroll: null },
          rerollUsed: true,
        };
        return;
      }
      this.active = { ...cur, busy: false, result: res, rerollUsed: !res.flatReroll };
      return;
    }

    if (cur.source === 'gm-ask' && cur.gmContext) {
      this.active = { ...cur, busy: true, error: '' };
      const res = await connection.heroReroll(cur.actorId, {
        checkKind: 'gm-ask',
        gmContext: cur.gmContext,
        targetId,
        input,
      });
      if (!this.active) return;
      if (!res.ok) {
        this.active = { ...cur, busy: false, error: res.error ?? 'Переброс не состоялся' };
        return;
      }
      this.active = { ...cur, busy: false, result: res, rerollUsed: true };
      return;
    }

    if (
      cur.specialKind &&
      cur.specialKind !== 'inventor-explode' &&
      cur.specialKind !== 'identify' &&
      cur.specialKind !== 'activate-item' &&
      cur.specialKind !== 'use-unstable-action'
    ) {
      this.active = { ...cur, busy: true, error: '' };
      const res =
        cur.source === 'offline'
          ? await workshop.heroReroll(cur.actorId, {
              checkKind: 'special',
              specialKind: cur.specialKind,
              specialPayload: cur.specialPayload,
              input,
            })
          : await connection.heroReroll(cur.actorId, {
              checkKind: 'special',
              specialKind: cur.specialKind,
              specialPayload: cur.specialPayload,
              targetId,
              input,
            });
      if (!this.active) return;
      if (!res.ok) {
        this.active = { ...cur, busy: false, error: res.error ?? 'Переброс не состоялся' };
        return;
      }
      this.active = { ...cur, busy: false, result: res, rerollUsed: true };
      return;
    }

    const checkKind: 'roll' | 'basic-action' = cur.basicRequest ? 'basic-action' : 'roll';
    const rawReq = cur.basicRequest ?? cur.request;
    if (!rawReq) return;
    const prevCheck =
      cur.result?.multiResults && targetId
        ? cur.result.multiResults.find((item) => item.targetId === targetId)?.result
        : cur.result?.result;
    const prevStrike = prevCheck?.kind === 'check' ? prevCheck.strike : null;
    const req =
      checkKind === 'roll' && 'kind' in rawReq && rawReq.kind === 'strike' && prevStrike
        ? {
            ...rawReq,
            ...(prevStrike.finisher ? { finisher: true, finisherSuboption: prevStrike.finisherSuboption ?? null } : {}),
            ...(prevStrike.huntersAim ? { huntersAim: true } : {}),
            ...(prevStrike.consumedToggleOptions?.length ? { consumedToggleOptions: prevStrike.consumedToggleOptions } : {}),
          }
        : rawReq;
    this.active = { ...cur, busy: true, error: '' };
    const effectiveTargetId = targetId ?? (cur.result?.result?.kind === 'check' ? (cur.result.result.target?.id ?? null) : null);
    const res =
      cur.source === 'offline'
        ? await workshop.heroReroll(cur.actorId, { checkKind, request: req, input })
        : await connection.heroReroll(cur.actorId, {
            checkKind,
            request: req,
            targetId: effectiveTargetId,
            input,
          });
    if (!this.active) return;
    if (!res.ok) {
      this.active = { ...cur, busy: false, error: res.error ?? 'Переброс не состоялся' };
      return;
    }
    if (cur.result?.multiResults && cur.result.multiResults.length > 1 && effectiveTargetId && res.result) {
      const nextMulti = cur.result.multiResults.map((item) =>
        item.targetId === effectiveTargetId
          ? { ...item, result: res.result!, canHeroReroll: false }
          : { ...item, canHeroReroll: false },
      );
      this.active = {
        ...cur,
        busy: false,
        result: { ...cur.result, multiResults: nextMulti, canHeroReroll: false },
        rerollUsed: true,
      };
      return;
    }
    this.active = { ...cur, busy: false, result: res, rerollUsed: true };
  }

  async finishCraft(extraDays: number): Promise<void> {
    const cur = this.active;
    const pending = cur?.result?.craftPending;
    if (!cur || !pending || cur.busy) return;
    this.active = { ...cur, busy: true, error: '' };
    const finishPayload: Record<string, unknown> = {
      uuid: pending.uuid,
      name: pending.name,
      quantity: pending.quantity,
      extraDays,
      spendCoins: pending.spendCoins,
      hasFormula: pending.hasFormula,
      ...(pending.spellUuid ? { spellUuid: pending.spellUuid } : {}),
      step: 'finish',
      outcome: pending.outcome,
    };
    const res =
      cur.source === 'offline'
        ? await workshop.craftItem(cur.actorId, finishPayload)
        : await connection.executeSpecialRoll(cur.actorId, 'craft-item', finishPayload);
    if (!this.active) return;
    if (!res.ok) {
      this.active = { ...cur, busy: false, error: res.error ?? 'Не удалось завершить изготовление' };
      return;
    }
    this.active = {
      ...cur,
      busy: false,
      result: {
        ...cur.result,
        ok: true,
        craftPending: null,
        note: res.note ?? cur.result?.note ?? null,
      },
    };
  }

  async openBasicActions(actorId: string, offline: boolean): Promise<void> {
    this.basicActionsState = { actorId, offline, actions: [], loading: true };
    if (offline) {
      const ready = await this.ensureOfflineReady(actorId, true);
      if (!ready) {
        this.basicActionsState = null;
        this.notify('Не удалось открыть локальную копию героя');
        return;
      }
      const actions = workshop.basicActions(actorId);
      this.basicActionsState = { actorId, offline, actions, loading: false };
      return;
    }
    const res = await connection.requestBasicActions(actorId);
    if (!this.basicActionsState) return;
    if (!res.ok) {
      this.basicActionsState = null;
      this.notify(res.error ?? 'Не удалось загрузить действия');
      return;
    }
    this.basicActionsState = { actorId, offline, actions: res.actions, loading: false };
  }

  async runBasicAction(key: string, map: 0 | 1 | 2, forceDialog = false): Promise<void> {
    const st = this.basicActionsState;
    if (!st) return;
    const { actorId, offline } = st;
    this.basicActionsState = null;
    await this.startBasicAction(actorId, key, map, offline, forceDialog);
  }

  async startBasicAction(actorId: string, key: string, map: 0 | 1 | 2, offline: boolean, forceDialog = false, dc: number | null = null): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      if (offline) {
        const ready = await this.ensureOfflineReady(actorId, true);
        if (!ready) {
          this.notify('Не удалось открыть локальную копию героя');
          return;
        }
      }
      const [actionSlug] = key.split('|');
      const allowSelfTarget = actionSlug === 'treat-wounds' || actionSlug === 'battle-medicine' || actionSlug === 'repair';
      const targetIds = allowSelfTarget ? [...game.targets] : game.targets.filter((id) => id !== actorId);
      const req: BasicActionRequest = {
        key,
        map,
        targetId: targetIds[0] ?? null,
        ...(targetIds.length > 1 ? { targetIds } : {}),
        ...(dc ? { dc } : {}),
      };

      const previewRes = offline
        ? await workshop.previewBasicAction(actorId, req)
        : await connection.requestBasicActionPreview(actorId, req, targetIds).then((r) => (r.ok ? r.preview ?? null : null));

      if (previewRes) {
        const needsChoice = key.startsWith('aid|') || this.previewNeedsChoice(previewRes);
        const draft: ActiveRollSession = {
          source: offline ? 'offline' : 'online',
          actorId,
          preview: previewRes,
          basicRequest: req,
          targetIds,
          busy: false,
          error: '',
          result: null,
        };
        if (game.settings.autoRoll && !forceDialog && !needsChoice) {
          await this.executeDraft(draft, { dice: [], ...(previewRes.showMapPicker ? { map } : {}) });
        } else {
          this.active = draft;
        }
        return;
      }

      const res = offline
        ? await workshop.basicAction(actorId, req)
        : await connection.executeBasicAction(actorId, req, targetIds);
      if (!res.ok) {
        this.notify(res.error ?? 'Действие не выполнено');
      } else {
        this.notify(res.note ?? res.notes?.[0] ?? 'Действие выполнено');
      }
    } finally {
      this.inFlight = false;
    }
  }

  async useAction(actorId: string, itemId: string, offline: boolean, action?: ActionView): Promise<void> {
    if (action?.specialAction === 'battle-medicine') {
      await this.startBasicAction(actorId, 'battle-medicine||medicine', 0, offline);
      return;
    }
    if (action?.specialAction === 'bon-mot') {
      await this.startBasicAction(actorId, 'bon-mot||diplomacy', 0, offline);
      return;
    }
    if (action?.specialAction === 'dirty-trick') {
      await this.startBasicAction(actorId, 'dirty-trick||thievery', 0, offline);
      return;
    }
    if (action?.specialAction === 'inventor-overdrive') {
      await this.startSpecialRoll(actorId, 'inventor-overdrive', {}, offline);
      return;
    }
    if (action?.specialAction === 'inventor-explode') {
      await this.startSpecialRoll(actorId, 'inventor-explode', { targetIds: [...game.targets] }, offline);
      return;
    }
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      if (offline) {
        const ready = await this.ensureOfflineReady(actorId, true);
        if (!ready) {
          this.notify('Не удалось открыть локальную копию героя');
          return;
        }
      }
      const targetIds = offline ? [] : game.targets.filter((id) => id && id !== actorId);
      const unstableFailed = Boolean((offline ? workshop.sheet : game.sheet)?.crafting?.inventor?.unstableFailed);
      if (action?.unstable && unstableFailed) {
        this.notify('Нестабильные действия недоступны до перенастройки за 10 минут (уже был провал)');
        return;
      }
      if (action?.unstable && !game.settings.autoRoll) {
        this.active = {
          source: offline ? 'offline' : 'online',
          actorId,
          specialKind: 'use-unstable-action',
          specialPayload: { itemId, targetIds },
          targetIds,
          preview: {
            kind: 'check',
            actorId,
            title: `Нестабильность (КС 15): ${action.name}`,
            modifiers: [],
            total: null,
            formula: null,
            dc: 15,
            dcLabel: 'чистая проверка',
            target: null,
            rollTwice: false,
            dice: [{ number: 1, faces: 20, label: null }],
            dcHidden: true,
            secret: false,
          },
          busy: false,
          error: '',
          result: null,
        };
        return;
      }
      const res = offline ? await workshop.useAction(actorId, itemId, targetIds) : await connection.useAction(actorId, itemId, targetIds);
      if (!res.ok && res.error === '') return;
      this.notify(res.ok ? (res.note ?? 'Использовано') : (res.error ?? 'Не получилось'));
    } finally {
      this.inFlight = false;
    }
  }

  async activateItem(
    actorId: string,
    act: ItemActivationView,
    offline: boolean,
    opts: { forceDialog?: boolean } = {},
  ): Promise<void> {
    if (act.drugAffliction) {
      await this.startSpecialRoll(
        actorId,
        'drug-activation',
        { itemId: act.itemId, activationId: act.activationId, targetId: actorId },
        offline,
      );
      return;
    }
    if (act.spell) {
      const itemRef = {
        itemId: act.itemId,
        name: act.itemName,
        kind: 'activation' as const,
        activationId: act.activationId,
      };
      const sp = act.spell;
      if (sp.save) {
        this.openItemSpellSave(actorId, itemRef, sp, offline);
        return;
      }
      if (sp.uuid && (sp.attack || sp.damage)) {
        const itemCast: ItemCastContext = {
          kind: 'activation',
          itemId: act.itemId,
          spellUuid: sp.uuid,
          rank: sp.rank,
          activationId: act.activationId,
          dcOverride: sp.dc ?? null,
          attackOverride: sp.attackMod ?? null,
        };
        await this.startRoll(
          actorId,
          sp.attack
            ? { kind: 'spell-attack', spellId: sp.uuid, rank: sp.rank, attackNumber: 1, itemCast }
            : { kind: 'spell-damage', spellId: sp.uuid, rank: sp.rank, itemCast },
          { offline, targetIds: [...game.targets], forceDialog: Boolean(opts.forceDialog), spendSlot: game.settings.autoSpendItemSpells },
        );
        return;
      }
      if (sp.counteract) {
        this.openItemSpellCounteract(actorId, itemRef, sp, offline);
        return;
      }
      if (sp.summon) {
        this.openItemSpellSummon(actorId, itemRef, sp, offline);
        return;
      }
    }
    if (act.save) {
      this.openItemActivationSave(actorId, act, offline);
      return;
    }
    if (this.inFlight) return;
    this.inFlight = true;
    try {
      if (offline) {
        const ready = await this.ensureOfflineReady(actorId, true);
        if (!ready) {
          this.notify('Не удалось открыть локальную копию героя');
          return;
        }
      }
      let smartTargetId: string | null = null;
      if (act.allowAllyTarget && game.targets.length) {
        const firstTid = game.targets[0]!;
        const comb = game.combat?.combatants.find((c) => c.actorId === firstTid);
        const isAlly =
          firstTid === actorId ||
          comb?.alliance === 'party' ||
          game.sheet?.companions?.some((c) => c.id === firstTid);
        smartTargetId = isAlly ? firstTid : actorId;
      } else if (act.allowAllyTarget) {
        smartTargetId = actorId;
      }
      const payload: Record<string, unknown> = {
        itemId: act.itemId,
        activationId: act.activationId,
        ...(smartTargetId ? { targetId: smartTargetId } : {}),
        ...(opts.forceDialog ? { forceDialog: true } : {}),
      };
      const previewRes = offline
        ? await workshop.previewItemActivation(actorId, act.itemId, act.activationId, smartTargetId, Boolean(opts.forceDialog))
        : await connection.specialRollPreview(actorId, 'activate-item', payload);
      if (!previewRes.ok) {
        this.notify(previewRes.error ?? 'Не удалось активировать предмет');
        return;
      }
      if (!previewRes.preview) {
        const execRes = offline
          ? await workshop.activateItem(actorId, act.itemId, act.activationId, undefined, smartTargetId)
          : await connection.executeSpecialRoll(actorId, 'activate-item', payload);
        if (!execRes.ok) {
          this.notify(execRes.error ?? 'Не удалось активировать предмет');
          return;
        }
        this.notify(execRes.note ?? `${act.itemName}: активировано`);
        return;
      }
      const draft: ActiveRollSession = {
        source: offline ? 'offline' : 'online',
        actorId,
        preview: previewRes.preview,
        specialKind: 'activate-item',
        specialPayload: payload,
        busy: false,
        error: '',
        result: null,
      };
      if (game.settings.autoRoll && !opts.forceDialog) {
        await this.executeDraft(draft, { dice: [] });
        if (this.active?.result && !this.active.result.result) {
          const msg = this.active.result.note ?? `${act.itemName}: активировано`;
          this.active = null;
          this.notify(msg);
        }
      } else {
        this.active = draft;
      }
    } finally {
      this.inFlight = false;
    }
  }

  async applyCardEffect(
    actorId: string,
    payload: {
      kind: 'effect' | 'condition' | 'persistent';
      uuid?: string;
      slug?: string;
      value?: number | null;
      formula?: string;
      damageType?: string;
      dc?: number;
      targetIds?: string[];
      spellId?: string | null;
      rank?: number | null;
    },
    offline: boolean,
  ): Promise<void> {
    if (offline) {
      const ready = await this.ensureOfflineReady(actorId, true);
      if (!ready) {
        this.notify('Не удалось открыть локальную копию героя');
        return;
      }
    }
    const targetIds = payload.targetIds ?? (game.targets.length ? [...game.targets] : [actorId]);
    const res = offline
      ? await workshop.applyCardEffect(actorId, payload)
      : await connection.applyCardEffect(actorId, { ...payload, targetIds });
    this.notify(res.ok ? (res.note ?? 'Наложено') : (res.error ?? 'Не получилось'));
  }

  async startSpecialRoll(
    actorId: string,
    kind: Exclude<NonNullable<ActiveRollSession['specialKind']>, 'use-unstable-action'>,
    payload: Record<string, unknown>,
    offline: boolean,
    afterOverchargeKind?: ActiveRollSession['afterOverchargeKind'],
  ): Promise<void> {
    if (this.inFlight) return;
    this.inFlight = true;
    try {
    if (offline) {
      const ready = await this.ensureOfflineReady(actorId, true);
      if (!ready) {
        this.notify('Не удалось открыть локальную копию героя');
        return;
      }
      let preview: PhoneRollPreview | null = null;
      if (kind === 'overcharge-wand') {
        const res = await workshop.overchargeWandPreview(actorId, String(payload['itemId'] ?? ''));
        if (!res.ok || !res.preview) {
          this.notify(res.error ?? 'Не удалось подготовить перегрузку');
          return;
        }
        preview = res.preview;
      } else if (kind === 'repair-wand') {
        const res = await workshop.repairWandPreview(actorId, String(payload['itemId'] ?? ''));
        if (!res.ok || !res.preview) {
          this.notify(res.error ?? 'Не удалось подготовить починку');
          return;
        }
        preview = res.preview;
      } else if (kind === 'drug-activation') {
        const res = await workshop.drugActivationPreview(
          actorId,
          String(payload['itemId'] ?? ''),
          typeof payload['activationId'] === 'string' ? payload['activationId'] : 'desc-0',
        );
        if (!res.ok || !res.preview) {
          this.notify(res.error ?? 'Не удалось подготовить испытание препарата');
          return;
        }
        preview = res.preview;
      } else if (kind === 'magus-spellstrike') {
        const res = await workshop.magusSpellstrikePreview(actorId, payload);
        if (!res.ok || !res.preview) {
          this.notify(res.error ?? 'Не удалось подготовить «Зачарованный удар»');
          return;
        }
        preview = res.preview;
      }
      if (!preview) {
        let title = 'Проверка';
        let statSlug = 'crafting';
        let reqKind: 'check' | 'inline-damage' = 'check';
        let dmgFormula = '2d6';
        const dc: number | null = typeof payload['dc'] === 'number' ? payload['dc'] : null;
        if (kind === 'repair-shield') title = 'Починить щит';
        else if (kind === 'affliction-save') {
          title = 'Спасбросок от недуга';
          const affId = String(payload['afflictionId'] ?? '');
          const aff = workshop.sheet?.afflictions?.find((a) => a.id === affId);
          statSlug = aff?.save ?? (typeof payload['statSlug'] === 'string' ? payload['statSlug'] : 'fortitude');
          if (aff?.revealed) title = `Недуг «${aff.name}»`;
        } else if (kind === 'treat-affliction') {
          title = 'Лечить болезнь';
          statSlug = 'medicine';
        } else if (kind === 'inventor-overdrive') {
          title = 'Перегрузка (Изобретатель)';
        } else if (kind === 'inventor-explode') {
          reqKind = 'inline-damage';
          dmgFormula = workshop.sheet?.crafting?.inventor?.explodeDamage ?? '2d6';
          title = `Взрыв (${dmgFormula} огня)`;
        }
        const req: RollRequest =
          reqKind === 'inline-damage'
            ? { kind: 'inline-damage', formula: dmgFormula, types: ['fire'], title }
            : { kind: 'check', statistic: statSlug, ...(dc !== null ? { dc } : {}), title };
        preview = await workshop.previewRoll(actorId, req);
        if (!preview) {
          this.notify('Не удалось подготовить проверку');
          return;
        }
      }
      const draft: ActiveRollSession = {
        source: 'offline',
        actorId,
        preview,
        specialKind: kind,
        specialPayload: payload,
        ...(afterOverchargeKind ? { afterOverchargeKind } : {}),
        busy: false,
        error: '',
        result: null,
      };
      if (game.settings.autoRoll && kind !== 'drug-activation') {
        await this.executeDraft(draft, { dice: [] });
      } else {
        this.active = draft;
      }
      return;
    }

    const res = await connection.specialRollPreview(actorId, kind, payload);
    if (!res.ok || !res.preview) {
      this.notify(res.error ?? 'Не удалось подготовить проверку');
      return;
    }
    const draft: ActiveRollSession = {
      source: 'online',
      actorId,
      preview: res.preview,
      specialKind: kind,
      specialPayload: payload,
      ...(afterOverchargeKind ? { afterOverchargeKind } : {}),
      busy: false,
      error: '',
      result: null,
    };
    if (game.settings.autoRoll && kind !== 'drug-activation') {
      await this.executeDraft(draft, { dice: [] });
    } else {
      this.active = draft;
    }
    } finally {
      this.inFlight = false;
    }
  }

  openSpellSave(actorId: string, spell: SpellView, entryId: string | undefined, rank: number, slot: number | null | undefined, offline: boolean): void {
    if (offline) {
      this.notify('Спасбросок целей доступен при подключении к Ложе');
      return;
    }
    this.saveDialog = { actorId, spell, entryId, rank, slot, offline };
  }

  openItemActivationSave(actorId: string, act: ItemActivationView, offline: boolean): void {
    if (offline) {
      this.notify('Спасбросок целей доступен при подключении к Ложе');
      return;
    }
    this.saveDialog = { actorId, itemActivation: act, offline };
  }

  showFlatFailureFromSave(actorId: string, title: string, res: PhoneRollActionResponse): void {
    this.active = {
      source: 'online',
      actorId,
      preview: this.fallbackPreview(actorId, title, 'check'),
      busy: false,
      error: '',
      result: res,
    };
  }

  openSummon(actorId: string, spell: SpellView, entryId: string, castRank: number, slot: number | null | undefined, hasSlot: boolean, offline: boolean): void {
    if (offline) {
      this.notify('Призыв существ доступен при подключении к Ложе');
      return;
    }
    this.summonDialog = { actorId, spell, entryId, castRank, slot, hasSlot };
  }

  async startOverchargeWand(
    actorId: string,
    itemId: string,
    offline: boolean,
    afterKind?: ActiveRollSession['afterOverchargeKind'],
  ): Promise<void> {
    await this.startSpecialRoll(actorId, 'overcharge-wand', { itemId }, offline, afterKind);
  }

  async launchAfterOvercharge(session: ActiveRollSession): Promise<void> {
    const oc = session.result?.overcharge;
    if (!oc?.spellView || !oc.itemCast) return;
    const sv = oc.spellView;
    const ic = oc.itemCast;
    const offline = session.source === 'offline';
    const itemRef = { itemId: oc.itemId, name: oc.itemName, kind: 'wand' as const, alreadySpent: true };
    const kind =
      session.afterOverchargeKind && session.afterOverchargeKind !== 'cast'
        ? session.afterOverchargeKind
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
    this.active = null;
    if (kind === 'attack' && sv.uuid) {
      await this.startRoll(session.actorId, { kind: 'spell-attack', spellId: sv.uuid, rank: sv.rank, itemCast: ic }, { offline, spendSlot: false });
    } else if (kind === 'damage' && sv.uuid) {
      await this.startRoll(session.actorId, { kind: 'spell-damage', spellId: sv.uuid, rank: sv.rank, itemCast: ic }, { offline, spendSlot: false });
    } else if (kind === 'save') {
      this.openItemSpellSave(session.actorId, itemRef, sv, offline);
    } else if (kind === 'counteract') {
      this.openItemSpellCounteract(session.actorId, itemRef, sv, offline);
    } else if (kind === 'summon') {
      this.openItemSpellSummon(session.actorId, itemRef, sv, offline);
    } else if (sv.uuid) {
      await this.runDirectSpell(session.actorId, {
        spellUuid: sv.uuid,
        spellName: `${sv.name} (${oc.itemName})`,
        rank: sv.rank,
        targetIds: [...game.targets],
        spendSlot: false,
        itemCast: { ...ic, alreadySpent: true },
      }, offline);
    }
  }

  async runDirectSpell(
    actorId: string,
    params: {
      spellId?: string | null;
      spellUuid?: string | null;
      spellName?: string | null;
      entryId?: string | null;
      slot?: number | null;
      rank?: number | null;
      targetIds?: string[];
      spendSlot?: boolean;
      itemCast?: ItemCastContext | null;
    },
    offline: boolean,
  ): Promise<void> {
    if (offline) {
      const ready = await this.ensureOfflineReady(actorId, true);
      if (!ready) {
        this.notify('Не удалось открыть локальную копию героя');
        return;
      }
      const res = await workshop.castSpellDirect(actorId, params);
      if (res.ok && res.note) this.notify(res.note);
      else if (!res.ok && res.error) this.notify(res.error);
      return;
    }
    const res = await connection.castSpellDirect(actorId, params);
    if (res.ok && res.note) this.notify(res.note);
    else if (!res.ok && res.error) this.notify(res.error);
  }

  /** Единая кнопка «Сотворить» в Путеискателе для заклинаний книги героя (v0.5.4). */
  async castSpell(
    actorId: string,
    spell: SpellView,
    entry: SpellEntryView,
    rank: number,
    slot: number | null,
    offline: boolean,
    opts: { forceDialog?: boolean; spendSlot?: boolean } = {},
  ): Promise<void> {
    const effectiveRank = rank || spell.rank;
    const spendSlot = opts.spendSlot !== false && !spell.cantrip;
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'summon' && spell.summon) {
      this.openSummon(actorId, spell, entry.id, effectiveRank, slot, spendSlot, offline);
      return;
    }
    if (channel === 'counteract') {
      this.openCounteract(actorId, { title: spell.name, spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot, spendSlot }, offline);
      return;
    }
    if (channel === 'attack') {
      await this.startRoll(actorId, { kind: 'spell-attack', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot }, { offline, entryId: entry.id, slot, forceDialog: opts.forceDialog, spendSlot });
      return;
    }
    if (channel === 'save' && offline && spell.variants?.some((v) => v.vitality)) {
      await this.startRoll(actorId, { kind: 'spell-damage', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot }, { offline, entryId: entry.id, slot, forceDialog: true, spendSlot });
      return;
    }
    if (channel === 'save') {
      this.openSpellSave(actorId, spell, entry.id, effectiveRank, slot, offline);
      return;
    }
    if (channel === 'direct-damage') {
      await this.startRoll(actorId, { kind: 'spell-damage', spellId: spell.id, rank: effectiveRank, entryId: entry.id, slot }, { offline, entryId: entry.id, slot, forceDialog: opts.forceDialog, spendSlot });
      return;
    }
    await this.runDirectSpell(actorId, {
      spellId: spell.id,
      spellName: spell.name,
      entryId: entry.id,
      slot,
      rank: effectiveRank,
      targetIds: [...game.targets],
      spendSlot,
    }, offline);
  }

  /** Единая кнопка «Сотворить» в Путеискателе для заклинаний с предметов (v0.5.4). */
  async castItemSpell(
    actorId: string,
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null },
    spell: ItemSpellView,
    offline: boolean,
    opts: { needOvercharge?: boolean; forceDialog?: boolean } = {},
  ): Promise<void> {
    if (!spell.uuid) return;
    if (opts.needOvercharge) {
      await this.startOverchargeWand(actorId, item.itemId, offline, 'cast');
      return;
    }
    const itemCast: ItemCastContext = {
      kind: item.kind,
      itemId: item.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
      ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
    };
    const channel = spell.castChannel ?? (spell.summon ? 'summon' : spell.counteract ? 'counteract' : spell.attack ? 'attack' : spell.save ? 'save' : spell.damage ? 'direct-damage' : 'effect');
    if (channel === 'summon' && spell.summon) {
      this.openItemSpellSummon(actorId, item, spell, offline);
      return;
    }
    if (channel === 'counteract') {
      this.openItemSpellCounteract(actorId, item, spell, offline);
      return;
    }
    if (channel === 'attack') {
      await this.startRoll(actorId, { kind: 'spell-attack', spellId: spell.uuid, rank: spell.rank, itemCast }, { offline, targetIds: [...game.targets], spendSlot: true, forceDialog: opts.forceDialog });
      return;
    }
    if (channel === 'save' && offline && spell.variants?.some((v) => v.vitality)) {
      await this.startRoll(actorId, { kind: 'spell-damage', spellId: spell.uuid, rank: spell.rank, itemCast }, { offline, forceDialog: true, spendSlot: game.settings.autoSpendItemSpells });
      return;
    }
    if (channel === 'save') {
      this.openItemSpellSave(actorId, item, spell, offline);
      return;
    }
    if (channel === 'direct-damage') {
      await this.startRoll(actorId, { kind: 'spell-damage', spellId: spell.uuid, rank: spell.rank, itemCast }, { offline, targetIds: [...game.targets], spendSlot: true, forceDialog: opts.forceDialog });
      return;
    }
    await this.runDirectSpell(actorId, {
      spellUuid: spell.uuid,
      spellName: `${spell.name} (${item.name})`,
      rank: spell.rank,
      targetIds: [...game.targets],
      spendSlot: true,
      itemCast,
    }, offline);
  }

  async startRepairWand(actorId: string, itemId: string, offline: boolean): Promise<void> {
    await this.startSpecialRoll(actorId, 'repair-wand', { itemId }, offline);
  }

  openItemSpellSave(
    actorId: string,
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    spell: ItemSpellView,
    offline: boolean,
  ): void {
    if (offline) {
      this.notify('Спасбросок целей доступен при подключении к Ложе');
      return;
    }
    if (!spell.uuid || !spell.save) return;
    const itemCast: ItemCastContext = {
      kind: item.kind,
      itemId: item.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      activationId: item.activationId ?? null,
      dcOverride: spell.dc ?? spell.save.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
      ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
      ...(item.alreadySpent ? { alreadySpent: true } : {}),
    };
    this.saveDialog = { actorId, itemCast, itemSpell: { item, spell }, rank: spell.rank, offline };
  }

  openItemSpellSummon(
    actorId: string,
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    spell: ItemSpellView,
    offline: boolean,
  ): void {
    if (offline) {
      this.notify('Призыв существ доступен при подключении к Ложе');
      return;
    }
    if (!spell.uuid || !spell.summon) return;
    const itemCast: ItemCastContext = {
      kind: item.kind,
      itemId: item.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      activationId: item.activationId ?? null,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
      ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
      ...(item.alreadySpent ? { alreadySpent: true } : {}),
    };
    this.summonDialog = {
      actorId,
      spell: { id: spell.uuid, name: spell.name, cantrip: Boolean(spell.cantrip), summon: spell.summon },
      entryId: '',
      castRank: spell.rank,
      hasSlot: !spell.cantrip && !item.alreadySpent,
      itemCast,
    };
  }

  openItemSpellCounteract(
    actorId: string,
    item: { itemId: string; name: string; kind: ItemCastContext['kind']; activationId?: string | null; staffPayMode?: 'charges' | 'slot-plus-charge'; spontaneousEntryId?: string | null; alreadySpent?: boolean },
    spell: ItemSpellView,
    offline: boolean,
  ): void {
    if (!spell.uuid) return;
    const itemCast: ItemCastContext = {
      kind: item.kind,
      itemId: item.itemId,
      spellUuid: spell.uuid,
      rank: spell.rank,
      activationId: item.activationId ?? null,
      dcOverride: spell.dc ?? null,
      attackOverride: spell.attackMod ?? null,
      ...(item.staffPayMode ? { staffPayMode: item.staffPayMode } : {}),
      ...(item.spontaneousEntryId !== undefined ? { spontaneousEntryId: item.spontaneousEntryId } : {}),
      ...(item.alreadySpent ? { alreadySpent: true } : {}),
    };
    this.openCounteract(
      actorId,
      { title: `${spell.name} (${item.name})`, spellId: spell.uuid, rank: spell.rank, spendSlot: !item.alreadySpent, itemCast },
      offline,
    );
  }

  openCounteract(actorId: string, request: CounteractRequest, offline: boolean): void {
    if (offline || connection.status !== 'online') {
      this.notify('Противодействие доступно при подключении к Ложе');
      return;
    }
    this.counteractDialog = { actorId, request };
  }

  openSustainSave(
    actorId: string,
    prompt: { spellId: string; rank?: number; itemCast?: ItemCastContext; hasDamage?: boolean; title: string; statistic: 'fortitude' | 'reflex' | 'will'; dc: number; basic: boolean; targetIds: string[] },
  ): void {
    if (connection.status !== 'online') return;
    let foundSpell: SpellView | undefined;
    let foundEntryId: string | undefined;
    let foundSlot: number | null | undefined;
    const sh = game.sheet?.id === actorId ? game.sheet : game.mainSheet;
    for (const entry of sh?.spellcasting?.entries ?? []) {
      for (const grp of entry.groups) {
        const idx = grp.spells.findIndex((s) => s?.id === prompt.spellId);
        if (idx >= 0 && grp.spells[idx]) {
          foundSpell = grp.spells[idx]!;
          foundEntryId = entry.id;
          foundSlot = entry.category === 'prepared' ? idx : null;
          break;
        }
      }
      if (foundSpell) break;
    }
    const syntheticSpell: SpellView = foundSpell ?? {
      id: prompt.spellId,
      name: prompt.title,
      img: null,
      rank: 1,
      glyph: null,
      expended: false,
      signature: false,
      uses: null,
      attack: false,
      damage: false,
      save: { statistic: prompt.statistic, basic: prompt.basic, dc: prompt.dc },
      area: null,
      areaShape: null,
      range: null,
      effect: false,
      areaEffect: null,
      cantrip: true,
      sustained: false,
      baseRank: 1,
    };
    this.saveDialog = {
      actorId,
      spell: { ...syntheticSpell, rank: prompt.rank ?? syntheticSpell.rank, damage: prompt.hasDamage ?? syntheticSpell.damage, save: { statistic: prompt.statistic, basic: prompt.basic, dc: prompt.dc } },
      itemCast: prompt.itemCast,
      entryId: foundEntryId,
      rank: prompt.rank ?? syntheticSpell.rank,
      alreadySpent: true,
      slot: foundSlot ?? null,
      preselectedTargets: prompt.targetIds,
      offline: false,
    };
  }
}

export const rollFlow = new RollFlow();
