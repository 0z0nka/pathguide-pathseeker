import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { ActionResult, ApplyDamageResponse, BasicActionView, CampaignState, CardResult, ChoiceRequest, CommandResult, CounteractRequest, EncounterActionResult, JournalEvent, PdfExportRequest, PdfExportResult, RollAsk, RollInput, RollPreview, RollResponse, RollResult, LibraryFacets, LibraryLabels, LibraryList, LibraryStatus, LodgeApi, LodgeState, SaveReportResult, SceneResult, SheetResult, StashView, SustainReminder, UpdateState, WaitingRollsState } from '../shared/types';
import type { AfflictionCatalogEntry } from '@lodge/data';

/** Подписка на сообщения главного процесса. Обработчик ничего не возвращает: объекты окна через границу не проходят. */
function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const handler = (_event: IpcRendererEvent, payload: T): void => {
    listener(payload);
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

// Окно Ложи не имеет доступа к Node.js: всё идёт через этот короткий список разрешённых вызовов.
const api: LodgeApi = {
  getState: () => ipcRenderer.invoke('lodge:get-state') as Promise<LodgeState>,
  newCode: () => ipcRenderer.invoke('lodge:new-code') as Promise<void>,
  phoneBind: (deviceId, actorId) => ipcRenderer.invoke('phone:bind', deviceId, actorId) as Promise<ActionResult>,
  phoneForget: (deviceId) => ipcRenderer.invoke('phone:forget', deviceId) as Promise<ActionResult>,
  phoneCharacterDecide: (key, decision) => ipcRenderer.invoke('phone:character-decide', key, decision) as Promise<ActionResult>,
  openStatblock: (actorId, name) => ipcRenderer.invoke('window:statblock', actorId, name) as Promise<void>,
  openPartyStatblock: () => ipcRenderer.invoke('window:party-statblock') as Promise<void>,
  openMapWindow: () => ipcRenderer.invoke('window:map') as Promise<void>,
  selectMapActor: (actorId) => ipcRenderer.send('map:select', actorId),
  onMapSelected: (listener) => subscribe<string | null>('map:selected', listener),
  openMapActorSheet: (actorId) => ipcRenderer.send('map:open-sheet', actorId),
  onOpenMapActorSheet: (listener) => subscribe<string>('map:open-sheet', listener),
  syncMapTrails: (payload) => ipcRenderer.send('map:trails-sync', payload),
  onMapTrails: (listener) => subscribe('map:trails-sync', listener),
  syncMapAuraPrompts: (prompts) => ipcRenderer.send('map:aura-prompts-sync', prompts),
  onMapAuraPrompts: (listener) => subscribe('map:aura-prompts-sync', listener),
  notifyPendingTemplateDone: () => ipcRenderer.send('map:pending-done'),
  onPendingTemplateDone: (listener) => subscribe<void>('map:pending-done', listener),
  cameraConfigGet: () => ipcRenderer.invoke('camera:config-get'),
  cameraConfigSave: (patch) => ipcRenderer.invoke('camera:config-save', patch) as Promise<ActionResult>,
  onCameraConfig: (listener) => subscribe('camera:config-changed', listener),
  customMarkersList: () => ipcRenderer.invoke('custom-markers:list'),
  customMarkersSave: (tokens) => ipcRenderer.invoke('custom-markers:save', tokens) as Promise<ActionResult>,
  onCustomMarkers: (listener) => subscribe('custom-markers:changed', listener),
  markersExportPdf: (config) => ipcRenderer.invoke('markers:export-pdf', config),
  cameraLivePublish: (snapshot) => ipcRenderer.send('camera:live-publish', snapshot),
  cameraLiveGet: () => ipcRenderer.invoke('camera:live-get'),
  onCameraLive: (listener) => subscribe('camera:live', listener),
  cameraLiveAction: (action) => ipcRenderer.send('camera:live-action', action),
  onCameraLiveAction: (listener) => subscribe('camera:live-action', listener),
  setTarget: (actorId, extraIds) => ipcRenderer.send('target:set', actorId, extraIds ?? []),
  getTarget: () => ipcRenderer.invoke('target:get') as Promise<string | null>,
  getTargets: () => ipcRenderer.invoke('targets:get') as Promise<{ primary: string | null; extras: string[] }>,
  onTargetsChanged: (listener) => subscribe<{ primary: string | null; extras: string[] }>('targets:changed', listener),
  placeTemplate: (template) => ipcRenderer.send('map:template', template),
  onPlaceTemplate: (listener) => subscribe('map:template', listener),
  networkCheck: () => ipcRenderer.invoke('lodge:network-check') as Promise<void>,
  saveReport: () => ipcRenderer.invoke('lodge:save-report') as Promise<SaveReportResult>,
  openReports: () => ipcRenderer.invoke('lodge:open-reports') as Promise<void>,
  toggleFullScreen: () => ipcRenderer.invoke('window:toggle-full-screen') as Promise<boolean>,
  onFullScreen: (listener) => subscribe<boolean>('window:full-screen', listener),
  libraryStatus: () => ipcRenderer.invoke('library:status') as Promise<LibraryStatus>,
  libraryList: (query) => ipcRenderer.invoke('library:list', query) as Promise<LibraryList>,
  libraryFacets: (tab) => ipcRenderer.invoke('library:facets', tab) as Promise<LibraryFacets>,
  libraryLabels: () => ipcRenderer.invoke('library:labels') as Promise<LibraryLabels>,
  libraryAfflictions: (filter) => ipcRenderer.invoke('library:afflictions', filter) as Promise<AfflictionCatalogEntry[]>,
  libraryCard: (reference, rank) => ipcRenderer.invoke('library:card', reference, rank ?? null) as Promise<CardResult | null>,
  customTreasuresList: () => ipcRenderer.invoke('custom:treasures:list'),
  customTreasureSave: (input) => ipcRenderer.invoke('custom:treasures:save', input),
  customTreasureDelete: (id) => ipcRenderer.invoke('custom:treasures:delete', id),
  rendererReady: () => ipcRenderer.send('lodge:renderer-ready'),
  campaignState: () => ipcRenderer.invoke('campaign:state') as Promise<CampaignState>,
  stashList: () => ipcRenderer.invoke('stash:list') as Promise<StashView[]>,
  stashEdit: (edit) => ipcRenderer.invoke('stash:edit', edit) as Promise<ActionResult>,
  stashCustomizeInfo: (stashId, itemId) => ipcRenderer.invoke('stash:customize-info', stashId, itemId),
  stashRuneOptions: (stashId, itemId, search) => ipcRenderer.invoke('stash:rune-options', stashId, itemId, search),
  stashAddImages: (stashId) => ipcRenderer.invoke('stash:add-images', stashId) as Promise<ActionResult>,
  stashPasteImage: (stashId, data) => ipcRenderer.invoke('stash:paste-image', stashId, data ?? null) as Promise<ActionResult>,
  onStashes: (listener) => subscribe<StashView[]>('stash:changed', listener),
  subsystemList: () => ipcRenderer.invoke('subsystem:list'),
  subsystemEdit: (edit) => ipcRenderer.invoke('subsystem:edit', edit) as Promise<ActionResult>,
  subsystemRoll: (request) => ipcRenderer.invoke('subsystem:roll', request) as Promise<ActionResult & { note?: string }>,
  onSubsystems: (listener) => subscribe('subsystem:changed', listener),
  campaignCreate: (name, start) => ipcRenderer.invoke('campaign:create', name, start ?? null) as Promise<ActionResult>,
  campaignOpen: (id) => ipcRenderer.invoke('campaign:open', id) as Promise<ActionResult>,
  campaignClose: () => ipcRenderer.invoke('campaign:close') as Promise<void>,
  campaignRename: (name) => ipcRenderer.invoke('campaign:rename', name) as Promise<ActionResult>,
  campaignDelete: (id) => ipcRenderer.invoke('campaign:delete', id) as Promise<ActionResult>,
  campaignSetting: (key, value) => ipcRenderer.invoke('campaign:setting', key, value) as Promise<ActionResult>,
  campaignFolder: () => ipcRenderer.invoke('campaign:folder') as Promise<void>,
  actorSheet: (id) => ipcRenderer.invoke('actor:sheet', id) as Promise<SheetResult | null>,
  actorCommand: (id, command) => ipcRenderer.invoke('actor:command', id, command) as Promise<CommandResult>,
  actorAdd: (uuid, count) => ipcRenderer.invoke('actor:add', uuid, count ?? 1) as Promise<ActionResult>,
  actorImport: () => ipcRenderer.invoke('actor:import') as Promise<ActionResult>,
  actorExport: (id) => ipcRenderer.invoke('actor:export', id) as Promise<ActionResult>,
  actorExportPdf: (id, options: PdfExportRequest) => ipcRenderer.invoke('actor:export-pdf', id, options) as Promise<PdfExportResult>,
  builderCreate: (name) => ipcRenderer.invoke('builder:create', name) as Promise<ActionResult>,
  builderView: (id) => ipcRenderer.invoke('builder:view', id),
  builderOptions: (id, request) => ipcRenderer.invoke('builder:options', id, request),
  builderCommand: (id, command) => ipcRenderer.invoke('builder:command', id, command) as Promise<CommandResult>,
  actorRemove: (id) => ipcRenderer.invoke('actor:remove', id) as Promise<ActionResult>,
  actorPortrait: (id, clear) => ipcRenderer.invoke('actor:portrait', id, clear === true) as Promise<ActionResult>,
  actorItem: (actorId, itemId, rank) => ipcRenderer.invoke('actor:item', actorId, itemId, rank ?? null) as Promise<CardResult | null>,
  actorDuplicate: (id) => ipcRenderer.invoke('actor:duplicate', id) as Promise<ActionResult>,
  restParty: () => ipcRenderer.invoke('time:rest') as Promise<ActionResult>,
  togglePartyScout: () => ipcRenderer.invoke('campaign:scout') as Promise<ActionResult>,
  answerChoice: (id, index) => ipcRenderer.send('engine:answer', id, index),
  actorRoll: (id, request, options) => ipcRenderer.invoke('actor:roll', id, request, options ?? {}) as Promise<RollResponse & { eventId?: number }>,
  previewRoll: (id, request, options) => ipcRenderer.invoke('actor:preview-roll', id, request, options ?? {}) as Promise<RollPreview | null>,
  rollInlineDamage: (actorId, request) => ipcRenderer.invoke('engine:roll-inline-damage', actorId, request) as Promise<RollResponse & { eventId?: number }>,
  repairShield: (actorId, itemId, dc) =>
    ipcRenderer.invoke('actor:repair-shield', actorId, itemId, dc) as Promise<
      RollResponse & { eventId?: number; repaired?: number; shieldDamage?: number; shieldHpAfter?: number; destroyed?: boolean }
    >,
  overchargeWand: (actorId, itemId) =>
    ipcRenderer.invoke('actor:overcharge-wand', actorId, itemId) as Promise<{
      ok: boolean;
      outcome?: 'success' | 'failure';
      die?: number;
      broken?: boolean;
      destroyed?: boolean;
      spellUuid?: string | null;
      rank?: number;
      result?: RollResult;
      overcharge?: {
        itemId: string;
        itemName: string;
        broken: boolean;
        destroyed: boolean;
        spellUuid: string | null;
        rank: number;
        spellView: import('@lodge/core').ItemSpellFullView | null;
        itemCast: import('@lodge/core').ItemCastContext | null;
      };
      note?: string;
      error?: string;
      canceled?: boolean;
    }>,
  repairWand: (actorId, itemId) =>
    ipcRenderer.invoke('actor:repair-wand', actorId, itemId) as Promise<{
      ok: boolean;
      repaired?: boolean;
      result?: RollResult;
      note?: string;
      error?: string;
      canceled?: boolean;
    }>,
  drugActivation: (actorId, itemId, activationId, targetId, opts) =>
    ipcRenderer.invoke('actor:drug-activation', actorId, itemId, activationId ?? null, targetId ?? null, opts ?? null) as Promise<{
      ok: boolean;
      result?: RollResult;
      note?: string;
      error?: string;
      canceled?: boolean;
    }>,
  afflictionSave: (actorId, afflictionId) =>
    ipcRenderer.invoke('actor:affliction-save', actorId, afflictionId) as Promise<RollResponse & { eventId?: number; outcomeNote?: string; cured?: boolean }>,
  afflictionDamage: (actorId, afflictionId, formula, title) =>
    ipcRenderer.invoke('actor:affliction-damage', actorId, afflictionId, formula, title ?? null) as Promise<RollResponse & { eventId?: number; note?: string }>,
  treatAffliction: (actorId, afflictionId) =>
    ipcRenderer.invoke('actor:treat-affliction', actorId, afflictionId) as Promise<RollResponse & { eventId?: number; bonus?: number }>,
  actorExploitVulnerability: (actorId, targetId, prefer) =>
    ipcRenderer.invoke('actor:exploit-vulnerability', actorId, targetId, prefer ?? 'auto') as Promise<
      CommandResult & { applied?: 'mortal' | 'antithesis' | 'crit-fail' | 'fail'; value?: number; eventId?: number }
    >,
  actorMagusSpellstrike: (actorId, request) =>
    ipcRenderer.invoke('actor:magus-spellstrike', actorId, request) as Promise<
      CommandResult & {
        strikeOutcome?: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' | null;
        spellDisrupted?: boolean;
        spellNeedsSave?: boolean;
        saveSpec?: {
          spellId: string;
          rank: number;
          title: string;
          statistic: 'fortitude' | 'reflex' | 'will';
          dc: number;
          basic: boolean;
          hasDamage: boolean;
          targetIds: string[];
          isArea: boolean;
          itemCast?: import('@lodge/core').ItemCastContext | null;
          spellUuid?: string | null;
        } | null;
        eventId?: number;
      }
    >,
  actorSummonCreature: (actorId, req) =>
    ipcRenderer.invoke('actor:summon-creature', actorId, req) as Promise<CommandResult & { summonId?: string }>,
  castSpellDirect: (actorId, params) =>
    ipcRenderer.invoke('actor:cast-spell-direct', actorId, params) as Promise<ActionResult & { eventId?: number }>,
  answerRoll: (id, input) => ipcRenderer.send('engine:answer-roll', id, input),
  damageApply: (request, parentEventId, combinedParentIds) =>
    ipcRenderer.invoke('damage:apply', request, parentEventId ?? null, combinedParentIds ?? undefined) as Promise<ApplyDamageResponse>,
  rollPartyPerception: () => ipcRenderer.invoke('journal:party-perception') as Promise<ActionResult & { eventId?: number }>,
  damageUndo: (undo) => ipcRenderer.invoke('damage:undo', undo) as Promise<CommandResult>,
  actorUse: (actorId, itemId, targetIds) => ipcRenderer.invoke('actor:use', actorId, itemId, targetIds) as Promise<ActionResult>,
  basicActions: (actorId) => ipcRenderer.invoke('actor:basic-actions', actorId) as Promise<BasicActionView[]>,
  basicAction: (actorId, request) => ipcRenderer.invoke('actor:basic-action', actorId, request) as Promise<ActionResult>,
  saveRoll: (request) => ipcRenderer.invoke('save:roll', request) as Promise<ActionResult>,
  spellEffect: (casterId, spellId, insideIds, rank, side) => ipcRenderer.invoke('spell:effect', casterId, spellId, insideIds, rank ?? null, side ?? 'auto') as Promise<ActionResult>,
  turnItem: (eventId, index, mode) => ipcRenderer.invoke('journal:turn-item', eventId, index, mode) as Promise<ActionResult>,
  counteractTargets: (actorId) => ipcRenderer.invoke('counteract:targets', actorId),
  counteractPreview: (casterId, req: CounteractRequest) => ipcRenderer.invoke('counteract:preview', casterId, req),
  counteractRun: (casterId, req: CounteractRequest, options?: { interactive?: boolean; input?: RollInput | null }) =>
    ipcRenderer.invoke('counteract:run', casterId, req, options),
  onSustainReminder: (listener) => subscribe<SustainReminder>('engine:sustain-reminder', listener),
  encounterCommand: (command) => ipcRenderer.invoke('encounter:command', command) as Promise<EncounterActionResult>,
  encounterAddFromLibrary: (uuid, count) => ipcRenderer.invoke('encounter:add-library', uuid, count) as Promise<ActionResult>,
  sceneCommand: (command) => ipcRenderer.invoke('scene:command', command) as Promise<SceneResult>,
  sceneBackground: (sceneId, clear) => ipcRenderer.invoke('scene:background', sceneId, clear === true) as Promise<ActionResult>,
  sceneApplyAlignedBackground: (sceneId, payload) => ipcRenderer.invoke('scene:apply-aligned-background', sceneId, payload) as Promise<ActionResult>,
  triggerDeathAbility: (actorId, abilityId, targetIds) => ipcRenderer.invoke('damage:death-ability', actorId, abilityId, targetIds) as Promise<ActionResult & { eventId?: number }>,
  runStrikeFollowUp: (actorId, spec, targetId) =>
    ipcRenderer.invoke('actor:strike-followup', actorId, spec, targetId ?? null) as Promise<CommandResult & { notes?: string[]; targetName?: string; eventId?: number }>,
  timeAdvance: (seconds) => ipcRenderer.invoke('time:advance', seconds) as Promise<ActionResult>,
  timeSet: (day, hours, minutes) => ipcRenderer.invoke('time:set', day, hours, minutes) as Promise<ActionResult>,
  timeSetDate: (year, month, day, hours, minutes) => ipcRenderer.invoke('time:set-date', year, month, day, hours, minutes) as Promise<ActionResult>,
  calendarStart: (iso) => ipcRenderer.invoke('calendar:start', iso) as Promise<ActionResult>,
  calendarEra: (era) => ipcRenderer.invoke('calendar:era', era) as Promise<ActionResult>,
  journalList: () => ipcRenderer.invoke('journal:list') as Promise<JournalEvent[]>,
  journalUndo: (id) => ipcRenderer.invoke('journal:undo', id) as Promise<ActionResult>,
  journalReroll: (id, options) => ipcRenderer.invoke('journal:reroll', id, options ?? {}) as Promise<ActionResult & { result?: import('../shared/types').RollResult; eventId?: number }>,
  rerollFlatCheck: (eventId, options) => ipcRenderer.invoke('journal:reroll-flat', eventId, options ?? {}) as Promise<ActionResult & { result?: import('../shared/types').RollResult; eventId?: number }>,
  detectSpellFlatChecks: (actorId, spellId, targetIds, isAreaOnly) =>
    ipcRenderer.invoke('spell:flat-checks', actorId, spellId, targetIds ?? [], isAreaOnly),
  journalClear: () => ipcRenderer.invoke('journal:clear') as Promise<void>,
  journalClearPlayers: (actorId) => ipcRenderer.invoke('journal:clear-players', actorId ?? null) as Promise<void>,
  onJournal: (listener) => subscribe<JournalEvent>('journal:event', listener),
  onJournalReset: (listener) => subscribe<JournalEvent[]>('journal:reset', listener),
  onRollAsk: (listener) => subscribe<RollAsk>('engine:ask-roll', listener),
  onWaitingRolls: (listener) => subscribe<WaitingRollsState | null>('engine:waiting-rolls', listener),
  overridePhoneRoll: (askId) => ipcRenderer.invoke('engine:override-phone-roll', askId) as Promise<void>,
  overrideAllPhoneRolls: () => ipcRenderer.invoke('engine:override-all-phone-rolls') as Promise<void>,
  cancelWaitingPhoneRolls: () => ipcRenderer.invoke('engine:cancel-waiting-phone-rolls') as Promise<void>,
  confirmWaitingSaveRolls: () => ipcRenderer.invoke('engine:confirm-waiting-save-rolls') as Promise<ActionResult>,
  rerollWaitingSaveTarget: (actorId, opts) => ipcRenderer.invoke('engine:reroll-waiting-save-target', actorId, opts ?? {}) as Promise<ActionResult>,
  resendPhoneRoll: (askId) => ipcRenderer.invoke('engine:resend-phone-roll', askId) as Promise<void>,
  skipPhoneRoll: (askId) => ipcRenderer.invoke('engine:skip-phone-roll', askId) as Promise<void>,
  onCampaign: (listener) => subscribe<CampaignState>('campaign:state', listener),
  onActorChanged: (listener) => subscribe<string>('actor:changed', listener),
  onChoice: (listener) => subscribe<ChoiceRequest>('engine:ask', listener),
  onPhoneChoiceWait: (listener) => subscribe<import('../shared/types').PhoneChoiceWait | null>('phone:choice-wait', listener),
  onProtocolMismatch: (listener) => subscribe<import('../shared/types').ProtocolMismatchNotice>('phone:protocol-mismatch', listener),
  cancelPhoneChoice: (id) => ipcRenderer.invoke('phone:choice-cancel', id) as Promise<void>,
  takeoverPhoneChoice: (id) => ipcRenderer.invoke('phone:choice-takeover', id) as Promise<void>,
  updatesGet: () => ipcRenderer.invoke('updates:get') as Promise<UpdateState>,
  updatesCheck: () => ipcRenderer.invoke('updates:check') as Promise<UpdateState>,
  updatesSetAuto: (enabled) => ipcRenderer.invoke('updates:set-auto', enabled) as Promise<UpdateState>,
  updatesDismiss: (version) => ipcRenderer.invoke('updates:dismiss', version) as Promise<UpdateState>,
  updatesOpenDownload: () => ipcRenderer.invoke('updates:open-download') as Promise<void>,
  openProjectUrl: (url) => ipcRenderer.invoke('lodge:open-url', url) as Promise<void>,
  onUpdates: (listener) => subscribe<UpdateState>('updates:changed', listener),
  onState: (listener) => {
    const handler = (_event: IpcRendererEvent, state: LodgeState): void => {
      listener(state);
    };
    ipcRenderer.on('lodge:state', handler);
    return () => ipcRenderer.removeListener('lodge:state', handler);
  },
  cameraDevices: () => ipcRenderer.invoke('camera:devices'),
  cameraControl: (request) => ipcRenderer.invoke('camera:control', request) as Promise<void>,
  cameraLoadFile: () => ipcRenderer.invoke('camera:load-file'),
  onCameraDevices: (listener) => subscribe('camera:devices', listener),
  onCameraFrame: (listener) => subscribe('camera:frame', listener),
};

contextBridge.exposeInMainWorld('lodge', api);
