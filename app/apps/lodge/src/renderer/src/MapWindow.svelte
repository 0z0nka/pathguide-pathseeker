<script lang="ts">
  import { onMount } from 'svelte';
  import type {
    ActorSummary,
    CameraLiveAction,
    CameraLiveSnapshot,
    CampaignCameraConfig,
    CampaignState,
    MapAuraPrompt,
    MapTrailSyncPayload,
    PendingTemplate,
    RollAsk,
    RollInput,
    SaveRequest,
    SceneCommand,
    TemplateData,
  } from '../../shared/types';
  import { defaultEnabledEnemyIds, type FrameAnalysisResult } from '@lodge/core/vision';
  import MapCameraBindDialog from './MapCameraBindDialog.svelte';
  import MapView from './MapView.svelte';
  import RollDialog from './RollDialog.svelte';
  import { selectedSave } from './sheet-helpers';
  import SaveDialog from './SaveDialog.svelte';
  import { effectiveEnabledClassIcons, loadCalibratedPads } from './camera-runtime.svelte';
  import { VisionClient, VisionDisposedError } from './vision-client';

  /**
   * Отдельное окно карты :
   * полностью синхронно с главным окном Ложи — работают перетаскивание жетонов, цели, шаблоны заклинаний,
   * ауры, следы перемещения с «призраками» и управление камерой.
   */
  let info = $state<CampaignState | null>(null);
  let selectedId = $state<string | null>(null);
  let targetId = $state<string | null>(null);
  let extraTargetIds = $state<string[]>([]);
  let pendingTemplate = $state<PendingTemplate | null>(null);
  let auraPrompts = $state<MapAuraPrompt[]>([]);
  let externalTrails = $state<MapTrailSyncPayload | null>(null);
  let cameraSnapshot = $state<CameraLiveSnapshot | null>(null);
  let cameraConfig = $state<CampaignCameraConfig | null>(null);
  let bindOpen = $state(false);
  let bindAnalysis = $state<FrameAnalysisResult | null>(null);
  let latestFrameUrl: string | null = null;
  let bindVision: VisionClient | null = null;
  let rollAskQueue = $state<RollAsk[]>([]);
  const rollAsk = $derived(rollAskQueue[0] ?? null);
  let saveAsk = $state<
    null | (Pick<SaveRequest, 'statistic' | 'basic' | 'title'> & {
      dc: number | null;
      originId: string | null;
      targets: string[];
      spell?: SaveRequest['spell'];
      variants?: import('@lodge/core').SpellVariantView[];
      maxTargets?: number | null;
      npcAura?: SaveRequest['npcAura'];
    })
  >(null);
  let message = $state('');

  const actors = $derived(info?.actors ?? []);

  onMount(() => {
    bindVision = new VisionClient();
    void window.lodge.campaignState().then((st) => {
      info = st;
      document.title = st.scene ? `${st.scene.name} — Карта — Ложа` : 'Карта — Ложа Путеводителя';
    });
    void window.lodge.getTargets().then((t) => {
      targetId = t.primary;
      extraTargetIds = t.extras;
    });
    void window.lodge.cameraLiveGet().then((snap) => {
      if (snap) cameraSnapshot = snap;
    });
    void window.lodge.cameraConfigGet().then((cfg) => {
      cameraConfig = cfg;
    });

    const offCampaign = window.lodge.onCampaign((st) => {
      info = st;
      document.title = st.scene ? `${st.scene.name} — Карта — Ложа` : 'Карта — Ложа Путеводителя';
    });
    const offTargets = window.lodge.onTargetsChanged((t) => {
      targetId = t.primary;
      extraTargetIds = t.extras;
    });
    const offSelected = window.lodge.onMapSelected((id) => {
      selectedId = id;
    });
    const offTrails = window.lodge.onMapTrails((payload) => {
      externalTrails = payload;
    });
    const offAura = window.lodge.onMapAuraPrompts((prompts) => {
      auraPrompts = prompts;
    });
    const offTemplate = window.lodge.onPlaceTemplate((tmpl) => {
      pendingTemplate = tmpl;
    });
    const offPendingDone = window.lodge.onPendingTemplateDone(() => {
      pendingTemplate = null;
    });
    const offLive = window.lodge.onCameraLive((snap) => {
      cameraSnapshot = snap;
    });
    const offCfg = window.lodge.onCameraConfig((cfg) => {
      cameraConfig = cfg;
    });
    const offFrame = window.lodge.onCameraFrame((frame) => {
      latestFrameUrl = frame.dataUrl;
    });
    const offRoll = window.lodge.onRollAsk((req) => {
      rollAskQueue = [...rollAskQueue, req];
    });

    return () => {
      bindVision?.dispose();
      bindVision = null;
      offCampaign();
      offTargets();
      offSelected();
      offTrails();
      offAura();
      offTemplate();
      offPendingDone();
      offLive();
      offCfg();
      offFrame();
      offRoll();
    };
  });

  function selectActor(id: string): void {
    selectedId = id;
    window.lodge.selectMapActor(id);
  }

  function setPrimaryTarget(id: string | null): void {
    targetId = id;
    if (id && extraTargetIds.includes(id)) {
      extraTargetIds = extraTargetIds.filter((x) => x !== id);
    }
    window.lodge.setTarget(targetId, $state.snapshot(extraTargetIds) as string[]);
  }

  function toggleTarget(id: string): void {
    if (targetId === id) targetId = null;
    else if (extraTargetIds.includes(id)) extraTargetIds = extraTargetIds.filter((x) => x !== id);
    else if (targetId === null) targetId = id;
    else extraTargetIds = [...extraTargetIds, id];
    window.lodge.setTarget(targetId, $state.snapshot(extraTargetIds) as string[]);
  }

  function openSheet(id: string): void {
    const actor = actors.find((a) => a.id === id);
    if (actor && (actor.type === 'npc' || actor.type === 'hazard')) {
      void window.lodge.openStatblock(id, actor.name);
      return;
    }
    window.lodge.openMapActorSheet(id);
  }

  async function sceneCommand(next: SceneCommand) {
    if (next.type === 'activate') {
      auraPrompts = [];
      window.lodge.syncMapAuraPrompts([]);
    }
    const res = await window.lodge.sceneCommand($state.snapshot(next) as SceneCommand);
    if (res.ok && res.auraPrompts?.length) {
      const merged = new Map(auraPrompts.map((p) => [p.id, p]));
      for (const p of res.auraPrompts) merged.set(p.id, p);
      auraPrompts = [...merged.values()];
      window.lodge.syncMapAuraPrompts($state.snapshot(auraPrompts) as MapAuraPrompt[]);
    }
    return res;
  }

  async function templateSave(template: TemplateData, targets: string[]): Promise<void> {
    const origin = template.origin;
    if (origin?.itemSpell) {
      const { cast, variants, statistic, basic, dc, hasDamage } = origin.itemSpell;
      saveAsk = { title: template.label, originId: origin.actorId, targets, statistic, basic, dc, variants,
        spell: { actorId: origin.actorId, spellId: cast.spellUuid, rank: cast.rank, hasDamage, itemCast: cast, spendItemCast: !cast.alreadySpent } };
      return;
    }
    if (origin) {
      const loaded = await window.lodge.actorSheet(origin.actorId);
      const spell = loaded?.view.spellcasting.entries.flatMap((e) => e.groups.flatMap((g) => g.spells)).find((s) => s?.id === origin.spellId && (origin.rank === null || s.rank === origin.rank)) ?? null;
      if (spell?.save) {
        const statistic = (['fortitude', 'reflex', 'will'].includes(spell.save.statistic) ? spell.save.statistic : 'reflex') as SaveRequest['statistic'];
        saveAsk = {
          title: spell.name,
          statistic,
          dc: spell.save.dc,
          basic: spell.save.basic,
          originId: origin.actorId,
          targets,
          variants: spell.variants?.filter((v) => origin.variantId ? v.id === origin.variantId : v.areaShape?.type === template.type && v.areaShape.size === template.size),
          maxTargets: spell.maxTargets,
          spell: { actorId: origin.actorId, spellId: spell.id, rank: origin.rank ?? spell.rank, hasDamage: Boolean(spell.damage), ...origin.book },
        };
        return;
      }
    }
    saveAsk = { title: template.label || 'Область', statistic: 'reflex', dc: null, basic: true, originId: origin?.actorId ?? null, targets };
  }

  async function templateEffect(template: TemplateData, targets: string[], side: 'allies' | 'enemies' | 'all' | 'auto'): Promise<void> {
    if (!template.origin) return;
    const res = await window.lodge.spellEffect(template.origin.actorId, template.origin.spellId, [...targets], template.origin.rank, side);
    if (!res.ok && res.error) message = res.error;
  }

  async function runSave(req: SaveRequest): Promise<void> {
    saveAsk = null;
    const res = await window.lodge.saveRoll(req);
    if (!res.ok && res.error) message = res.error;
  }

  function answerRoll(input: RollInput | null): void {
    const current = rollAskQueue[0];
    if (!current) return;
    rollAskQueue = rollAskQueue.slice(1);
    window.lodge.answerRoll(current.id, input);
  }

  function sendCameraAction(action: CameraLiveAction): void {
    window.lodge.cameraLiveAction(action);
  }

  async function openBind(): Promise<void> {
    bindOpen = true;
    if (!latestFrameUrl) {
      bindAnalysis = null;
      return;
    }
    const customTokens = await window.lodge.customMarkersList();
    if (!bindVision) bindVision = new VisionClient();
    try {
      bindAnalysis = await bindVision.analyzeDataUrl(latestFrameUrl, {
        cols: cameraConfig?.autoGrid === false ? (cameraConfig.gridCols ?? info?.scene?.cols ?? 39) : null,
        rows: cameraConfig?.autoGrid === false ? (cameraConfig.gridRows ?? info?.scene?.rows ?? 27) : null,
        calibratedPads: loadCalibratedPads(),
        customTokens,
        detectPads: cameraConfig?.detectHeroPads === true,
        detectSizeMarkers: cameraConfig?.sizeMode === 'camera',
        enabledClassIcons: effectiveEnabledClassIcons(cameraConfig),
        enabledEnemyIds: cameraConfig?.enabledEnemyIds ?? defaultEnabledEnemyIds(),
        includeRectified: false,
      });
    } catch (err) {
      if (err instanceof VisionDisposedError) return;
      bindAnalysis = null;
    }
  }
</script>

<div class="map-window">
  {#if message}
    <div class="msg-bar">
      <span>{message}</span>
      <button class="plain small" onclick={() => (message = '')}>скрыть</button>
    </div>
  {/if}
  {#if info}
    <MapView
      isPopout={true}
      scene={info.scene}
      scenes={info.scenes}
      actors={info.actors}
      encounter={info.encounter}
      {selectedId}
      {targetId}
      {extraTargetIds}
      pending={pendingTemplate}
      {cameraSnapshot}
      {cameraConfig}
      {externalTrails}
      oncommand={sceneCommand}
      onselect={selectActor}
      ontarget={setPrimaryTarget}
      ontoggleTarget={toggleTarget}
      onsheet={openSheet}
      onbackground={(sceneId, clear) => void window.lodge.sceneBackground(sceneId, clear)}
      onalignedbackground={async (sceneId, payload) => {
        const res = await window.lodge.sceneApplyAlignedBackground(sceneId, payload);
        if (!res.ok && res.error) message = res.error;
      }}
      onsave={(template, targets) => void templateSave(template, targets)}
      oneffect={(template, targets, side) => void templateEffect(template, targets, side)}
      onpendingdone={() => {
        pendingTemplate = null;
        window.lodge.notifyPendingTemplateDone();
      }}
      auraPrompts={info.encounter?.started ? auraPrompts : []}
      onaurasave={(prompt) => {
        auraPrompts = auraPrompts.filter((p) => p.id !== prompt.id);
        window.lodge.syncMapAuraPrompts($state.snapshot(auraPrompts) as MapAuraPrompt[]);
        saveAsk = {
          title: prompt.name,
          statistic: prompt.statistic,
          dc: prompt.dc,
          basic: prompt.basic,
          originId: prompt.sourceActorId,
          targets: [prompt.targetId],
          npcAura: { sourceActorId: prompt.sourceActorId, actionId: prompt.actionId },
        };
      }}
      ondismissaura={(id) => {
        auraPrompts = auraPrompts.filter((p) => p.id !== id);
        window.lodge.syncMapAuraPrompts($state.snapshot(auraPrompts) as MapAuraPrompt[]);
      }}
      oncameracontrol={sendCameraAction}
      oncameraupdateconfig={(patch) => void window.lodge.cameraConfigSave(patch)}
      onmanualmove={(actorId) => sendCameraAction({ type: 'notify-manual-move', actorId })}
      onopenbind={() => void openBind()}
      ontrailschange={(payload) => window.lodge.syncMapTrails(payload)}
    />
  {:else}
    <div class="loading">Загрузка карты…</div>
  {/if}
</div>

{#if bindOpen && cameraConfig && info}
  <MapCameraBindDialog
    analysis={bindAnalysis}
    actors={info.actors as ActorSummary[]}
    encounter={info.encounter}
    config={cameraConfig}
    onrefreshframe={() => {
      sendCameraAction({ type: 'request-shot' });
      setTimeout(() => void openBind(), 700);
    }}
    onapply={(payload) => sendCameraAction({ type: 'apply-bindings', ...payload })}
    onclose={() => (bindOpen = false)}
  />
{/if}

{#if saveAsk}
  <SaveDialog
    title={saveAsk.title}
    statistic={saveAsk.statistic}
    dc={saveAsk.dc}
    basic={saveAsk.basic}
    candidates={actors}
    preselected={saveAsk.targets}
    originId={saveAsk.originId}
    spellId={saveAsk.spell?.spellId ?? null}
    variants={saveAsk.variants}
    maxTargets={saveAsk.maxTargets}
    onsubmit={(req) => void runSave({ ...selectedSave(saveAsk!.spell, req, saveAsk!.variants), title: saveAsk!.title, originId: saveAsk!.originId, ...(saveAsk?.npcAura ? { npcAura: saveAsk.npcAura } : {}) })}
    oncancel={() => (saveAsk = null)}
  />
{/if}

{#if rollAsk}
  <RollDialog
    preview={rollAsk.preview}
    onroll={(input) => answerRoll(input)}
    oncancel={() => answerRoll(null)}
  />
{/if}

<style>
  .map-window {
    display: flex;
    flex-direction: column;
    height: 100vh;
    width: 100vw;
    background: var(--bg);
    overflow: hidden;
  }

  .msg-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 12px;
    background: rgba(196, 130, 30, 0.22);
    border-bottom: 1px solid var(--gold-dim);
    color: var(--gold-bright);
    font-size: 12.5px;
  }

  .loading {
    padding: 40px;
    text-align: center;
    color: var(--text-dim);
  }
</style>
