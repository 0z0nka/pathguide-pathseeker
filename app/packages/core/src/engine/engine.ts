/**
 * Движок правил для Ложи и Путеискателя.
 *
 * Внутри работает код системы PF2e (см. папку foundry). Снаружи — простые вызовы: загрузить актёров кампании,
 * получить вид листа, выполнить команду («снять 5 здоровья», «повесить Испуган 2», «надеть доспех»), бросить,
 * провести бой. Об изменении актёра или встречи движок сообщает хозяину — тот сохраняет кампанию и обновляет экран.
 *
 * Все изменения идут по одному и записываются для отмены: перед изменением движок запоминает прежний вид
 * затронутых документов, после — отдаёт разницу (UndoRecord). Её хозяин кладёт в журнал событий.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { addArmorRunes } from './runes.ts';
import { gearHitEffects, resolveGearTrigger, spendGearTriggerDose } from './gear-hit.ts';
import { parseAfflictionStageDamage } from './afflictions.ts';
import { gearCommand, armorProperty, moonweaveHealing, gearRecoveryDC, onStrike, finishShot, expireGear, type GearCommand } from './gear.ts';
import { combatCard } from './combat-cards.ts';
import type { FormulaContext, ParsedAffliction } from '@lodge/data';
import { bootFoundry, canvasState, fromUuidSync, Hooks, setCanvasScene, type FoundryHost, type World } from '../foundry/runtime.ts';
import { physicalDice } from '../foundry/dice.ts';
import { GRID } from '../map/geometry.ts';
import { buildOptions, buildView, embedSpellIntoItem, reconcileBuild, runBuildCommand, setWallet, type BuildCommand, type BuildOption, type BuildOptionsRequest, type BuildView, type BuilderCatalog } from './builder.ts';
import { customizeLooseItemSource, isCustomizableItem, looseItemCustomizeInfo, looseItemRuneOptions, type ItemCustomizeInfo, type ItemCustomizeInput } from './runes.ts';
import { installFastChoiceQuery, installRuleFixes } from './choice-query.ts';
import {
  detectCriticalSpecialization,
  executeCriticalSpecialization,
  type CritSpecExecution,
  type CritSpecInfo,
  type CritSpecSaveResult,
} from './crit-spec.ts';
import {
  detectFlatChecks,
  evaluateFlatChecks,
  makeFlatCheckFailedResult,
  type FlatCheckOutcome,
  type FlatCheckPrompt,
} from './flat-checks.ts';
import {
  aidStatisticCandidates,
  athleticsDcOf,
  basicActionList,
  basicActionTraits,
  BATTLE_MEDICINE_IMMUNITY_UUID,
  creatureRecallKnowledge,
  defaultPerformVariant,
  demoralizeImmunityPreview,
  demoralizeLanguageCheck,
  diversionAlertnessPreview,
  effectIds,
  fascinatingPerformanceConfig,
  findGrapplerOf,
  hasActorFeat,
  medicineImmunityDuration,
  medicineImmunityPreview,
  perceptionDcOfActor,
  PERFORM_VARIANTS,
  performVariantModifier,
  pf2eDegreeOfSuccess,
  pickBestRecallSkill,
  recallKnowledgeCandidates,
  replaceRepeatedEffects,
  runBasicAction,
  TREAT_WOUNDS_IMMUNITY_UUID,
  treatWoundsConfig,
  useItemAction,
  virtuosicPerformanceType,
  type ActionUse,
  type BasicActionRequest,
  type BasicActionView,
} from './actions.ts';
import {
  applyConjuredShieldSpell,
  clearOtherStances,
  isStanceEffect,
  reconcileConjuredEquipment,
  resolveActionEffect,
} from './conjured-effects.ts';
import {
  applyBasicActionOutcome,
  applyBravadoPanache,
  applyTimedConditionEffect,
  EFFECT_PANACHE_TEMP,
  isBravadoActionForActor,
  removeConditionAndGrantingEffects,
  removePanacheEffects,
  resolveFascinatingPerformance,
  type CheckOutcome,
} from './action-effects.ts';
import { encounterBrief, encounterView, type EncounterBrief, type EncounterCommand, type EncounterView, type SustainReminder, type TurnAfflictionPrompt, type TurnItem, type TurnReport } from './encounter.ts';
import { describeChange, diffDocument, documentHash, revertDocument, type DocumentChange, type UndoRecord } from './journal.ts';
import {
  applyInexorableIronTempHp,
  clearMagusTurnState,
  clearOtherBardCompositions,
  enterArcaneCascade,
  exitArcaneCascade,
  isCompositionSpell,
  isMagusActor,
  lingeringCompositionDc,
  resetMagusAloofToggle,
  resetMagusCombatEnd,
  resetMagusTurnEnd,
  setMagusCharged,
  spellHasRealDamage,
} from './bard-magus.ts';
import {
  applyNpcSaveOutcome,
  cleanupOrphanPersistentEffects,
  detectAutoCriticalStrikeEffects,
  detectDeathAbilities,
  detectStrikeTriggeredEffects,
  parseNpcActionSaveOutcome,
  previewNpcSaveOutcomeNotes,
  type DeathAbilitySpec,
  type NpcSaveOutcomeSpec,
  type TriggeredStrikeEffect,
} from './npc-save-outcomes.ts';
import {
  detectMonsterSaveAuras,
  detectRegenerationInfo,
  detectStrikeFollowUps,
  hasAuraImmunity,
  hasRolledAuraThisRound,
  isRegenerationActive,
  isTokenWithinAura,
  parseAbilityRechargeFormula,
  readAbilityRecharges,
  readAuraImmunities,
  readAuraRoundMarks,
  readRegenerationDeactivation,
  shouldGrantAuraImmunity,
  type MapAuraPrompt,
  type MonsterAuraSpec,
  type StrikeFollowUpSpec,
} from './npc-creature-auto.ts';
import {
  activateActorItem,
  actorActivations,
  actorActivationsAsync,
  applyActivationConditions,
  applyActivationSaveTier,
  findRawActivation,
  isActivationReady,
  rechargeItemActivations,
  type ActivationSaveSpec,
  type ActivationUseResult,
  type ItemActivationView,
  type SaveOutcomeKey,
} from './activations.ts';
import {
  activeAfflictionConditionFloors,
  advanceAfflictions,
  advanceSustainedSpells,
  applyAffliction,
  applyTreatAfflictionOutcome,
  dismissAfflictionDue,
  ensureSustainedSpell,
  linkSustainedEffect,
  markSustainedThisTurn,
  readAfflictions,
  readSustained,
  removeAffliction,
  resetSustainedTurnFlags,
  resolveAfflictionSaveOutcome,
  revealAffliction,
  setAfflictionStageManual,
  stopSustainedSpell,
  sustainedSpellViews,
  tickAfflictionsOnTurnEnd,
  unmaintainedMandatorySpells,
  type AfflictionInput,
} from './afflictions.ts';
import {
  counteractTargetsOf,
  evaluateCounteract,
  type CounteractRequest,
  type CounteractResult,
  type CounteractTargetEntry,
} from './counteract.ts';
import { applySpellSaveTier, isNonlivingConstruct, isVoidHealingOrUndead, parseSpellSaveDamageMultipliers, resolvedSaveOutcomes, previewSpellSaveOutcomeNotes, spellTableRuling } from './spell-save-outcomes.ts';
import { resolveSpellMechanics } from './spell-catalog.ts';
import { evalRankExpr, resolveRankDiceFormula, type SpellEffectDurationSpec, type SyntheticSpellEffectSpec } from './spell-mechanics.ts';
import { activePrecisionRoundKey, applyCheckInput, applyDamage, applyDamageInput, checkPreview, checkResult, damagePreview, damageResult, findHuntPreyEffect, handleFallingUnconscious, isHuntedPreyTarget, performInlineDamage, performRoll, rollItem, updateDying, withTarget, type AppliedDamage, type ApplyDamageRequest, type CheckResult, type RollInput, type RollPreview, type RollRequest, type RollResponse, type RollResult } from './rolls.ts';
import { freeSquares, gridStyleOf, newSceneSource, sceneView, takenSquares, templatesOf, tokenSizeOf, wallsOf, type SceneBrief, type SceneCommand, type SceneView, type TemplateData } from './scene.ts';
import { addFlanking, adjacentCreatures, rollSituation, type RollSituation } from './situation.ts';
import {
  breakStealth,
  clearSecretStealth,
  defaultStealthObservers,
  findTargetedOffGuardEffect,
  hasAnySecretStealth,
  pruneStealthObserver,
  resolvePointOut,
  resolveSecretStealthCheck,
  resolveSeekAgainstHidden,
  shouldBreakStealthOnBasicAction,
  shouldBreakStealthOnRoll,
  stealthStateAgainst,
  type SecretStealthState,
} from './stealth.ts';
import { classifyOneShotToggle } from './one-shot-toggles.ts';
import { translateToggleLabel } from './toggle-labels.ts';
import {
  detectElvenPersistence,
  detectOpportuneRiposte,
  detectRedThreadKnot,
  detectRootBoots,
  detectShieldBlock,
  setReactionUsed,
  snapshotShieldBlockState,
  type ReactionReminder,
  type ShieldBlockPreState,
} from './reactions.ts';
import {
  buildSheetView,
  buildSummary,
  EFFECT_LINK,
  handsBusy,
  HANDS,
  isFreeHandItem,
  levelDc,
  spellFixedMaxTargets,
  spellHasHalfOnFailure,
  spellVariantsOf,
  delayedSpellDamage,
  vitalityOverlay,
  type ActorSummary,
  type SheetView,
} from './view.ts';
import { buildPdfActorSnapshot, buildPdfActorSnapshotFromSource, type PdfActorSnapshot } from './pdf-snapshot.ts';
import {
  activePreparedStaffId,
  castFromItem,
  castSpell,
  chargeStaffSlot,
  fixSpellcastingAbilitiesInSource,
  heightenedSource,
  prepareStaffForDay,
  rechargeStaves,
  restoreSpell,
  specialtyWandSpellRef,
} from './spellcasting.ts';
import {
  isAlchemicalBomb,
  isRepeatingWeapon,
  selectedAmmoItem,
  spendOneAmmo,
  swapRepeatingMagazine,
  weaponCapacity,
  weaponLoadedChambers,
  weaponReloadValue,
  weaponUsesAmmo,
  type AmmoReloadMode,
} from './ammo.ts';
import {
  affixedTargetId,
  applySpellheartCastEffects,
  isSpellheart,
  reconcileSpellheartArmorEffects,
  spellheartAffixedToHost,
} from './spellhearts.ts';
import {
  buildItemSpellView,
  createEphemeralItemSpell,
  itemSpellFallbackDamageSpec,
  resolveItemSpellStats,
  type ItemCastContext,
  type ItemSpellFullView,
} from './item-spells.ts';
import { resolveSpellForRequest } from './rolls.ts';
import { detectExpandingAuraSpell, spellAreaKind, type AreaSide } from './spell-areas.ts';
import {
  addActorFormula,
  alchemistPrepItem,
  alchemistVialsUpdate,
  applyUnstableCheckOutcome,
  buildCraftingView,
  checkCraftRequirements,
  craftDcFor,
  craftEarnings,
  craftItemApply,
  inventorApplyOverdrive,
  inventorClearUnstable,
  inventorEndOverdrive,
  inventorMarkUnstableFailed,
  inventorPrepGadget,
  isInventorUnstableFailed,
  rechargeCraftingOnTime,
  removeActorFormula,
  restCraftingDaily,
  type CraftPendingInfo,
} from './crafting.ts';
import {
  applyExploitOutcome,
  attuneApparitions,
  clearExploitEffects,
  exploitDcForTarget,
  findEsotericSkill,
  setPrimaryApparition,
  switchExploitKind,
  thaumaturgeImplementAction,
  type ThaumaturgeWeaknessInfo,
} from './special-classes.ts';
import { isSummonActor, spellSummonInfo, summonSpellKey } from './summons.ts';
import {
  companionLinkOf,
  createCompanionActor,
  ensureGrantedCompanions,
  listMasterCompanions,
  packOwnedCompanions,
  setCompanionStage,
  setCompanionSubtype,
  syncCompanionsLevel,
  syncEidolonHp,
  toggleCompanionAbility,
  toggleEidolonManifest,
  unpackOwnedCompanions,
  type CompanionKind,
  type CompanionStage,
  type CompanionView,
} from './companions.ts';
import { importPathbuilder, type ImportChoice, type ImportNote } from './pathbuilder.ts';

type Any = any;
type Json = Record<string, unknown>;

/** Вопрос игроку от правил: «Выбери тип энергии», «Выбери навык». */
export interface ChoiceQuestion {
  title: string;
  prompt: string;
  /** Предмет, который задаёт вопрос. */
  item: string | null;
  /** uuid — запись библиотеки за вариантом (школа волшебника, учение, божество): по ней открывается описание. */
  choices: { label: string; img: string | null; uuid?: string | null }[];
  allowNone: boolean;
}

export interface EngineHost extends FoundryHost {
  /** Показывает вопрос и возвращает номер выбранного варианта; null — отказ. */
  ask?: (question: ChoiceQuestion) => Promise<number | null>;
  /**
   * Окно броска: показывает, из чего складывается бросок, и возвращает ответ Ведущего
   * (число с кубика, отключённые строки, свои поправки); null — бросок отменён.
   */
  askRoll?: (preview: RollPreview) => Promise<RollInput | null>;
  /** Актёр изменился: пора сохранить и перерисовать. */
  onActorChanged?: (actorId: string) => void;
  onActorRemoved?: (actorId: string) => void;
  /** Встреча изменилась или исчезла. */
  onCombatChanged?: (combatId: string) => void;
  onCombatRemoved?: (combatId: string) => void;
  /** Сдвинулось мировое время (раунды боя): его тоже надо сохранить — по нему истекают эффекты. */
  onWorldTimeChanged?: (worldTime: number) => void;
  /** Карта изменилась (жетоны, стены, шаблоны, картинка) или исчезла. */
  onSceneChanged?: (sceneId: string) => void;
  onSceneRemoved?: (sceneId: string) => void;
  /** Каталог конструктора: из чего выбирать родословную, класс, черты (пакет data, createBuilderCatalog). */
  catalog?: BuilderCatalog;
}

export interface SceneResult {
  ok: boolean;
  error?: string;
  sceneId?: string;
  tokenId?: string;
  templateId?: string;
  auraPrompts?: MapAuraPrompt[];
}

export interface EffectDuration {
  value: number;
  unit: 'rounds' | 'minutes' | 'hours' | 'days' | 'encounter' | 'unlimited';
  expiry?: 'turn-start' | 'turn-end' | null;
  /** Действует до следующей ежедневной подготовки (снимается при ночном отдыхе). */
  untilDailyPrep?: boolean;
}

export type EngineCommand =
  | { type: 'hp'; value?: number; delta?: number; temp?: number }
  | { type: 'counter'; name: 'heroPoints' | 'focus' | 'xp'; value: number; permanent?: number }
  | { type: 'condition'; slug: string; action: 'increase' | 'decrease' | 'remove' | 'toggle' | 'set'; value?: number; duration?: EffectDuration | null }
  | { type: 'carry'; itemId: string; carry: 'worn' | 'held' | 'stowed' | 'dropped'; hands?: number; inSlot?: boolean; containerId?: string | null }
  | { type: 'invest'; itemId: string }
  /** Опознать вещь (или сделать неопознанной) — по правилам системы: название и описание меняются сами. */
  | { type: 'identify'; itemId: string; value: boolean }
  | { type: 'quantity'; itemId: string; value: number }
  /** Отделить от стопки count предметов (по умолчанию один) — отдельной строкой: два кинжала в две руки. */
  | { type: 'split'; itemId: string; count?: number }
  | { type: 'addItem'; uuid: string; spellUuid?: string | null; duration?: EffectDuration | null }
  | { type: 'removeItem'; itemId: string; count?: number }
  | { type: 'toggle'; domain: string; option: string; itemId?: string | null; value: boolean; suboption?: string | null; targetIds?: string[] }
  | { type: 'effectValue'; itemId: string; delta: number }
  | { type: 'itemHp'; itemId: string; value: number }
  | { type: 'rename'; name: string }
  /** Картинка актёра; пустая строка возвращает значок по умолчанию. */
  | { type: 'image'; img: string }
  | { type: 'level'; value: number }
  /** Существо: «элитное», «слабое» или обычное (null). */
  | { type: 'adjustment'; value: 'elite' | 'weak' | null }
  /**
   * Эффект «на лету»: название и поправки. selector — к чему: «all» (все проверки), «ac», «saving-throw»,
   * «attack-roll», «damage», «skill-check», «perception» или имя навыка. Длительность: число раундов или минут,
   * «encounter» — до конца боя, «unlimited» — пока не снимут.
   */
  | { type: 'customEffect'; name: string; modifiers: { selector: string; value: number; type?: 'status' | 'circumstance' | 'item' | 'untyped' }[]; duration?: EffectDuration }
  /** Продолжительный урон: формула и тип («1d6», «fire»), КС проверки восстановления (обычно 15). */
  | { type: 'persistent'; formula: string; damageType: string; dc?: number }
  /** Повесить эффект или состояние из библиотеки (по ссылке из текста) — на этого актёра. */
  /**
   * Эффект на актёра. rank и spellId — заклинание, из описания которого эффект вешают, и ранг, на котором оно
   * открыто: эффект получает этот ранг. Без них ранг берётся у заклинания заклинателя со ссылкой на эффект.
   */
  | { type: 'applyEffect'; uuid: string; originId?: string | null; rank?: number | null; spellId?: string | null; value?: number | null; duration?: EffectDuration | null }
  | { type: 'alliance'; value: 'party' | 'opposition' | null }
  | { type: 'coins'; coins: { pp?: number; gp?: number; sp?: number; cp?: number }; remove?: boolean; set?: boolean }
  | { type: 'text'; field: string; html: string }
  /** Сотворить: потратить ячейку (подготовленную — именно slot), ячейку ранга, очко фокуса, использование врождённого. */
  | { type: 'castSpell'; entryId: string; spellId: string; rank: number; slot?: number | null }
  /** Вернуть потраченное: ячейку, очко фокуса, использование врождённого. */
  | { type: 'restoreSpell'; entryId: string; rank: number; slot?: number | null; spellId?: string | null }
  /** Сотворить из палочки, свитка, посоха или сердца заклинаний (rank — ранг, для посоха это заряды); restore — вернуть. */
  | {
      type: 'itemSpell';
      itemId: string;
      rank?: number | null;
      restore?: boolean;
      spellUuid?: string | null;
      staffPayMode?: 'charges' | 'slot-plus-charge';
      spontaneousEntryId?: string | null;
    }
  /** Выбрать боеприпасы для дальнобойного оружия (Блок 3.4). */
  | GearCommand
  | { type: 'selectAmmo'; weaponId: string; ammoId: string | null }
  /** Перезарядить оружие (Блок 3.4: Reload 1 и 2 в один клик). */
  | { type: 'reloadWeapon'; weaponId: string }
  /** Подготовить конкретный посох на день (Блок 3.5: лимит 1 посох в день). */
  | { type: 'prepareStaff'; itemId: string }
  /** Вложить одну подготовленную ячейку в посох (+ранг зарядов, 1/день, Блок 3.5). */
  | { type: 'chargeStaffSlot'; itemId: string; entryId: string; rank: number; slot: number }
  /** Починить сломанную перегрузкой палочку (instant — вручную без броска в Ложе, Блок 3.5). */
  | { type: 'repairWand'; itemId: string; instant?: boolean }
  /** Прикрепить сердце заклинаний к доспеху или оружию (null — открепить, Блок 3.5). */
  | { type: 'affixItem'; itemId: string; hostId: string | null }
  /** Активировать предмет (часть 7.1): тратит использование/расходник, вешает эффект. */
  | { type: 'activateItem'; itemId: string; activationId?: string | null; targetId?: string | null }
  /** Починить щит вручную (полностью или на delta ОЗ; уничтоженный щит с 0 ОЗ починить нельзя). */
  | { type: 'repairShield'; itemId: string; mode: 'full' | 'delta'; delta?: number }
  /** Наложить яд, болезнь или проклятие . */
  | { type: 'applyAffliction'; affliction: AfflictionInput }
  /** Вручную изменить стадию недуга (0 или <=0 снимает недуг). */
  | { type: 'afflictionStage'; afflictionId: string; stage: number }
  /** Раскрыть или скрыть подробности недуга для телефона игрока. */
  | { type: 'revealAffliction'; afflictionId: string; value: boolean }
  /** Снять недуг. */
  | { type: 'removeAffliction'; afflictionId: string }
  /** Снять текущее напоминание «пора» у недуга до следующего срока (не меняя стадию). */
  | { type: 'dismissAfflictionDue'; afflictionId: string }
  /** Переключить отслеживание или поддержать/остановить поддерживаемое заклинание (Sustain). */
  | { type: 'sustainSpell'; spellId: string; name: string; rank?: number; durationRounds?: number | null; active: boolean; action?: 'sustain' | 'start' | 'stop' }
  /** Свойство наложенного эффекта: скопировать этот эффект на текущего актёра с сохранением оставшейся длительности. */
  | { type: 'cloneEffect'; fromActorId: string; itemId: string }
  /** Воплотить или отозвать эйдолона . */
  | { type: 'toggleManifest'; value: boolean }
  /** Ремесло и книга формул . */
  | { type: 'addFormula'; uuid: string; buy?: boolean }
  | { type: 'removeFormula'; uuid: string }
  | {
      type: 'craftItem';
      uuid: string;
      quantity?: number;
      extraDays?: number;
      spendCoins?: boolean;
      hasFormula?: boolean;
      spellUuid?: string;
      step?: 'check' | 'finish';
      outcome?: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure';
    }
  /** Алхимик Remaster . */
  | { type: 'alchemistPrep'; uuid: string; kind: 'advanced' | 'quick'; quantity?: number }
  | { type: 'alchemistVials'; action: 'spend' | 'restore' | 'refill10m' | 'full' }
  /** Изобретатель . */
  | { type: 'inventorOverdrive' }
  | { type: 'inventorEndOverdrive' }
  | { type: 'inventorExplode'; targetIds?: string[] }
  | { type: 'inventorClearUnstable' }
  | { type: 'inventorPrepGadget'; uuid: string }
  /** Спецклассы: Тауматург и Анимист (, только Ложа). */
  | { type: 'switchExploitKind'; kind: 'mortal' | 'antithesis' }
  | { type: 'clearExploit' }
  | { type: 'thaumaturgeImplement'; slug: string; mode: 'toggle' | 'intensify' }
  | { type: 'animistAttune'; slugs: string[]; primary?: string | null }
  | { type: 'animistPrimary'; slug: string }
  | { type: 'magusRecharge' }
  | { type: 'magusCascade'; action: 'enter' | 'exit'; damageType?: string | null }
  | { type: 'bardLingering'; spellId: string; targetIds?: string[]; dc?: number | null }
  | { type: 'startRecharge'; itemId: string; rounds?: number | null }
  | { type: 'setRecharge'; itemId: string; rounds: number };

export interface CommandResult {
  ok: boolean;
  /** Понятное человеку объяснение, если команду выполнить не удалось. */
  error?: string;
  /** Как отменить сделанное; null — ничего не изменилось. */
  undo?: UndoRecord | null;
  /** Отменено пользователем (например, закрыл окно броска). */
  cancelled?: boolean;
  canceled?: boolean;
  /** Краткий итог действия (например, сколько ОЗ восстановлено). */
  note?: string | null;
  /** Бросок, выполненный внутри команды (лечение или урон от активации). */
  rollResult?: RollResult | null;
  /** Для небоевых встроенных заклинаний: открыть карточку на нужном ранге (Блок 3.1). */
  openSpellCard?: { uuid: string; rank: number | null } | null;
  /** Промежуточный итог 1-го шага изготовления (выбор доплаты или доп. дней). */
  craftPending?: CraftPendingInfo | null;
  /** Запрос спасброска после расширения ауры («Проклятие» / «Злословие» / «Фонарь жнеца»). */
  sustainSavePrompt?: {
    rank?: number;
    hasDamage?: boolean;
    itemCast?: ItemCastContext;
    spellId: string;
    title: string;
    statistic: 'fortitude' | 'reflex' | 'will';
    dc: number;
    basic: boolean;
    targetIds: string[];
  } | null;
}

export interface EngineOptions {
  /** Начало и конец хода: «auto» — продолжительный урон, быстрое лечение и испуг сами; «prompt» — только подсказки. */
  turnAutomation: 'auto' | 'prompt';
  /** Существа бросают без окна броска. */
  creaturesWithoutDialog: boolean;
  /** Строгий конструктор: недоступное взять нельзя . */
  strictBuild: boolean;
  /** Отдавать чистые проверки (восстановление и продолжительный урон) в отдельные записи журнала сервиса. */
  deferAutoFlatChecks?: boolean;
  /** Ронять ли предметы из рук при потере сознания для данного актёра (из настроек телефона игрока). */
  shouldDropHeldOnUnconscious?: (actorId: string) => boolean;
  /** Режим учёта боеприпасов и перезарядки для актёра (выключен по умолчанию, Блок 3.4). */
  ammoReloadModeForActor?: (actorId: string) => AmmoReloadMode;
  /** Оставлять ли потраченные бомбы в списке с 0 шт. (выключено по умолчанию, Блок 3.4). */
  shouldKeepSpentBombs?: (actorId: string) => boolean;
}

export interface EncounterResult extends CommandResult {
  encounterId?: string;
  /** Что случилось на стыке ходов. */
  report?: TurnReport;
  /** Броски инициативы. */
  rolls?: CheckResult[];
  /** Напоминание о поддержании обязательных заклинаний в начале хода. */
  sustainReminder?: SustainReminder | null;
}

/** Монеты по достоинствам. */
export interface CoinSet {
  pp?: number;
  gp?: number;
  sp?: number;
  cp?: number;
}

/**
 * Обмен с добычей или торговцем: что персонаж получает и отдаёт одной записью журнала.
 * pay — заплатить (с разменом, как у системы); remove — отдать столько-то штук своей вещи.
 */
export interface ExchangeDeal {
  add?: Json[];
  addCoins?: CoinSet | null;
  pay?: CoinSet | null;
  remove?: { itemId: string; quantity: number } | null;
}

/** Вещь без хозяина — в добыче или у торговца: как её видно (неопознанная — только «странное» название). */
export interface LooseItemView {
  name: string;
  /** Настоящее название — Ведущему. */
  realName: string;
  img: string | null;
  type: string;
  level: number;
  rarity: string;
  identified: boolean;
  /** Цена по книге за пачку (per штук), в медных. */
  priceCp: number;
  per: number;
  /** Сокровище (монеты, камни, предметы искусства): по правилам продаётся за полную цену. */
  treasure: boolean;
  /** Ремесло, а не магия: опознают Ремеслом (алхимия). */
  alchemical: boolean;
  magical: boolean;
  traditions: string[];
  /** Можно ли настраивать рунами и драгоценным материалом. */
  customizable: boolean;
}

export interface ActionUseResult extends CommandResult {
  use?: ActionUse;
}

const G = globalThis as Any;
const KINDS = new Set(['Actor', 'Combat']);

interface Transaction {
  captured: Map<string, { documentName: 'Actor' | 'Combat'; id: string; before: Json | null }>;
  worldTime: number;
}

function applyDuration(source: Any, duration: EffectDuration): void {
  const timed = duration.unit !== 'unlimited' && duration.unit !== 'encounter';
  // В PF2e ноль раундов с окончанием в конце хода означает именно текущий ход.
  const currentTurn = duration.unit === 'rounds' && duration.expiry === 'turn-end' && duration.value === 0;
  const prev = source.system?.duration ?? {};
  source.system = {
    ...(source.system ?? {}),
    duration: {
      ...prev,
      value: timed ? Math.max(currentTurn ? 0 : 1, Math.trunc(duration.value)) : -1,
      unit: duration.unit,
      expiry: timed ? (duration.expiry ?? prev.expiry ?? 'turn-start') : null,
      ...(timed ? {} : { sustained: false }),
    },
  };
  if (duration.untilDailyPrep) {
    source.flags = {
      ...(source.flags ?? {}),
      lodge: { ...(source.flags?.lodge ?? {}), untilDailyPrep: true },
    };
  }
}

/** Разбирает длительность заклинания PF2e для создания отслеживаемого эффекта (если у заклинания нет готового эффекта в библиотеке). */
function parseSpellEffectDuration(durationObj: Any): { duration: EffectDuration; sustained: boolean } | null {
  const raw = String(durationObj?.value ?? '').trim();
  const sustained = Boolean(durationObj?.sustained);
  if (!raw && !sustained) return null;
  const lower = raw.toLowerCase();
  if (/^(?:instant|мгновенн)/i.test(lower) && !sustained) return null;
  if (/daily preparations|ежедневн[а-яё]*\s+(?:подготовк|приготовлен)/i.test(lower)) {
    return { duration: { value: 1, unit: 'days', untilDailyPrep: true }, sustained };
  }
  if (/unlimited|неогранич/i.test(lower)) {
    return { duration: { value: -1, unit: 'unlimited' }, sustained };
  }
  if (/encounter|до конца боя|пока не прекратите стойку/i.test(lower)) {
    return { duration: { value: -1, unit: 'encounter' }, sustained };
  }
  if (/end of (?:your|the target'?s) next turn|start of your next turn|до (?:конца|начала) (?:вашего|твоего|следующего|текущего) хода/i.test(lower)) {
    return { duration: { value: 1, unit: 'rounds' }, sustained };
  }
  const m = /(\d+)\s*(rounds?|раунд(?:а|ов)?|minutes?|минут[аыу]?|мин\.?|hours?|час(?:а|ов)?|ч\.?|days?|дн\.?|д(?:ень|ня|ней)|сут(?:ки|ок)?|weeks?|недел[яиью]?|months?|месяц(?:а|ев)?|years?|год(?:а)?|лет)/i.exec(lower);
  if (m) {
    const val = Math.max(1, Number(m[1]));
    const u = m[2]!.toLowerCase();
    if (/^(?:round|раунд)/.test(u)) return { duration: { value: val, unit: 'rounds' }, sustained };
    if (/^(?:min|мин)/.test(u)) return { duration: { value: val, unit: 'minutes' }, sustained };
    if (/^(?:h|ч)/.test(u)) return { duration: { value: val, unit: 'hours' }, sustained };
    if (/^(?:week|недел)/.test(u)) return { duration: { value: val * 7, unit: 'days' }, sustained };
    if (/^(?:month|месяц)/.test(u)) return { duration: { value: val * 30, unit: 'days' }, sustained };
    if (/^(?:year|год|лет)/.test(u)) return { duration: { value: val * 365, unit: 'days' }, sustained };
    return { duration: { value: val, unit: 'days' }, sustained };
  }
  if (sustained) return { duration: { value: 1, unit: 'minutes' }, sustained: true };
  return { duration: { value: -1, unit: 'unlimited' }, sustained };
}

/** Состояние с длительностью вешается через эффект с GrantItem: истечёт или снимется вместе с ним. */
async function applyTimedCondition(actor: Any, slug: string, value: number | null, duration: EffectDuration): Promise<void> {
  const base = G.game.pf2e.ConditionManager.getCondition(slug);
  if (!base) throw new Error('Неизвестное состояние');
  const conditionUuid = base._stats?.compendiumSource ?? base.sourceId ?? `Compendium.pf2e.conditionitems.Item.${base._id ?? base.id}`;
  const valued = Boolean(base.system?.value?.isValued);
  const val = valued ? Math.max(1, Math.trunc(value ?? 1)) : null;
  const rule: Any = { key: 'GrantItem', uuid: conditionUuid, onDeleteActions: { grantee: 'restrict' } };
  if (valued && val !== null) rule.alterations = [{ mode: 'override', property: 'badge-value', value: val }];
  const source: Any = {
    type: 'effect',
    name: valued && val !== null ? `${base.name} ${val}` : String(base.name),
    img: base.img || 'systems/pf2e/icons/default-icons/effect.svg',
    system: {
      description: { value: String(base.system?.description?.value ?? '') },
      rules: [rule],
      level: { value: 0 },
      duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
      tokenIcon: { show: true },
    },
  };
  applyDuration(source, duration);
  await actor.createEmbeddedDocuments('Item', [source]);
}

function normalizePersistentFormula(raw: string): string {
  const trimmed = raw.trim();
  const mult = /^\(?\s*(\d+)\s*\*\s*(\d+)\s*\)?$/.exec(trimmed);
  return mult ? String(Number(mult[1]) * Number(mult[2])) : trimmed;
}

interface RollingState {
  actor: Any;
  expectedKind?: 'check' | 'damage';
  input: RollInput | null;
  interactive: boolean;
  previewOnly?: boolean;
  cancelled: boolean;
  preview: RollPreview | null;
  title?: string | null;
  situation?: RollSituation | null;
  forceBarrageShards?: number | null;
  treatWoundsTiers?: RollPreview['treatWoundsTiers'];
  medicineImmunity?: RollPreview['medicineImmunity'];
  actionImmunity?: RollPreview['actionImmunity'];
  diversionAlertness?: RollPreview['diversionAlertness'];
  aidStatistics?: RollPreview['aidStatistics'];
  selectedAidStatistic?: string | null;
  repairTargets?: RollPreview['repairTargets'];
  selectedRepairItemId?: string | null;
  extraCheckModifiers?: { slug: string; label: string; value: number; type: 'circumstance' | 'status' | 'item' | 'untyped'; enabled: boolean }[];
  performVariants?: RollPreview['performVariants'];
  selectedPerformVariant?: string | null;
  critSpec?: CritSpecInfo | null;
  flatChecks?: FlatCheckPrompt[];
  flatCheckOutcomes?: FlatCheckOutcome[];
  flatCheckFailed?: FlatCheckOutcome | null;
  flatCheckRemaining?: FlatCheckPrompt[];
}

export class Engine {
  readonly world: World;
  readonly #host: EngineHost;
  readonly #dirty = new Set<string>();
  #flushing = false;
  /** Бросок, который сейчас идёт: чем отвечать на окно модификаторов системы. Броски идут строго по одному. */
  #rolling: RollingState | null = null;
  /** Какие ауры были у актёров на карте: изменились — пора пересчитать, кого они накрывают. */
  readonly #auraSignatures = new Map<string, string>();
  /** Все изменения идут по одному: так журнал точно знает, что изменило каждое действие. */
  #queue: Promise<unknown> = Promise.resolve();
  #tx: Transaction | null = null;
  /** Счётчик изменений: по нему видно, что система ещё доделывает что-то после действия. */
  #changes = 0;
  /** Было ли отменено обязательное окно выбора ChoiceSet при создании эффекта (напр. Проводящее оружие). */
  #choiceCancelled = false;
  options: EngineOptions = { turnAutomation: 'auto', creaturesWithoutDialog: true, strictBuild: true };

  private constructor(world: World, host: EngineHost) {
    this.world = world;
    this.#host = host;
    Hooks.on('lodge.changed', (document: Any, info: Any) => this.#onChanged(document, info));
    Hooks.on('lodge.beforeChange', (parent: Any, info: Any) => this.#capture(parent, info));
    Hooks.on('lodge.appRender', (app: Any) => void this.#onWindow(app));
  }

  static async start(host: EngineHost): Promise<Engine> {
    const world = await bootFoundry(host);
    installFastChoiceQuery(host.compendium);
    installRuleFixes();
    addArmorRunes();
    // Перегруз по правилам: вес больше 5 + Сила — состояние «Перегружен». В системе PF2e
    // это настройка автоматики, по умолчанию выключенная; у нас правила всегда как в книге.
    await world.game.settings.set('pf2e', 'automation.encumbrance', true);
    if (world.game.pf2e?.settings) world.game.pf2e.settings.encumbrance = true;
    return new Engine(world, host);
  }

  get version(): string {
    return String(this.world.game.system.version);
  }

  /** Сбрасывает кэш пака компендиума в движке (когда изменились свои записи). */
  invalidatePack(packId: string): void {
    this.world.game.packs.get(packId)?.invalidate?.();
  }

  /** Замечания движка, накопленные с прошлого вызова: ошибки правил, не сорвавшие работу. */
  takeProblems(): { where: string; message: string }[] {
    return Hooks.problems.splice(0).map((problem) => ({ where: problem.where, message: problem.message }));
  }

  // --- Актёры ---

  #actors(): Any {
    return this.world.game.actors;
  }

  #combats(): Any {
    return this.world.game.combats;
  }

  #actor(id: string): Any {
    const actor = this.#actors().get(id);
    if (!actor) throw new Error(`Актёр ${id} не найден`);
    return actor;
  }

  /** Убирает из движка всех актёров и встречи: перед открытием другой кампании. */
  clear(): void {
    const tracker = G.game.pf2e?.effectTracker;
    if (tracker) {
      tracker.effects = [];
      tracker.auraEffects?.clear?.();
    }
    this.#combats().clear();
    setCanvasScene(null);
    this.world.game.scenes.clear();
    this.#auraSignatures.clear();
    this.#actors().clear();
    this.#dirty.clear();
    this.world.game.time.worldTime = 0;
  }

  /** Загружает актёров кампании. Данные уже в нужном виде, поэтому перенос старых версий не выполняется. */
  load(sources: Json[]): { loaded: number; failed: { name: string; error: string }[] } {
    const Actor = this.world.CONFIG.Actor.documentClass;
    const failed: { name: string; error: string }[] = [];
    let loaded = 0;
    for (const source of sources) {
      try {
        const prepared = repairNpcPlaceholdersInSource(fixSpellcastingAbilitiesInSource(structuredClone(source)));
        if (prepared['type'] === 'familiar') {
          const link = companionLinkOf(prepared);
          const sys = (prepared['system'] ?? {}) as Json;
          const master = (sys['master'] ?? {}) as Json;
          if (link?.masterId && master['id'] !== link.masterId) {
            prepared['system'] = { ...sys, master: { ...master, id: link.masterId } };
          }
        }
        const actor = new Actor(prepared, { strict: false });
        this.#actors().set(actor.id, actor);
        loaded++;
      } catch (error) {
        failed.push({ name: String(source['name'] ?? '?'), error: (error as Error).message });
      }
    }
    // Эффект, наложенный другим («Гимн отваги» барда на союзнике), берёт данные заклинателя, а фамильяр —
    // данные хозяина. Если тот загрузился позже, первый пересчёт его не нашёл — пересчитываем ещё раз.
    for (const actor of this.#actors().contents) {
      const isFamiliar = actor.type === 'familiar';
      const fromOthers = (actor.itemTypes?.effect ?? []).some((effect: Any) => {
        const origin = effect.system?.context?.origin?.actor;
        return typeof origin === 'string' && origin !== actor.uuid;
      });
      if (!isFamiliar && !fromOthers) continue;
      try {
        actor.reset();
      } catch (error) {
        Hooks.onError('Engine.load', error);
      }
    }
    return { loaded, failed };
  }

  /** Загружает встречи кампании (после актёров: участники ссылаются на них). */
  loadCombats(sources: Json[]): { loaded: number; failed: { name: string; error: string }[] } {
    const Combat = this.world.CONFIG.Combat.documentClass;
    const failed: { name: string; error: string }[] = [];
    let loaded = 0;
    for (const source of sources) {
      try {
        const combat = new Combat(source, { strict: false });
        combat.setupTurns?.();
        this.#combats().set(combat.id, combat);
        loaded++;
      } catch (error) {
        failed.push({ name: String(source['name'] ?? 'встреча'), error: (error as Error).message });
      }
    }
    // Эффекты считают оставшееся время по идущему бою: пересчитываем участников.
    G.game.combat?.resetActors?.();
    return { loaded, failed };
  }

  get worldTime(): number {
    return Number(this.world.game.time.worldTime) || 0;
  }

  /** Мировое время из файла кампании: ставится без событий, до загрузки актёров. */
  setWorldTime(value: number): void {
    this.world.game.time.worldTime = Math.max(0, Number(value) || 0);
  }

  /**
   * Часы кампании: двигает мировое время вперёд . Всё, у чего вышла длительность в минутах, часах
   * или днях, снимает сама система. Записывается для журнала: отмена вернёт и время, и снятые эффекты.
   */
  advanceTime(seconds: number): Promise<CommandResult & { expired?: string[]; gmLines?: string[] }> {
    return this.#serial(async () => {
      try {
        const delta = Math.trunc(Number(seconds));
        if (!Number.isFinite(delta) || delta <= 0) throw new Error('Время можно двигать только вперёд');
        if (delta > 366 * 24 * 3600) throw new Error('Больше чем на год за раз время не двигается');
        const from = this.worldTime;
        let recharged: { lines: string[]; gmLines: string[] } = { lines: [], gmLines: [] };
        const { undo } = await this.#tracked(async () => {
          await this.world.game.time.advance(delta);
          // Вне боя истёкшее снимает сама система (её обработчик «updateWorldTime»). В бою она считает по ходам,
          // поэтому, если часы мотают посреди боя, проверяем сами.
          if (this.world.game.combat?.started) await G.game.pf2e?.effectTracker?.refresh?.({ resetItemData: true });
          // Ждём, пока асинхронное удаление истёкших эффектов системой завершится, прежде чем чистить призванные доспехи.
          await this.#settle();
          // Иммунитеты медицины с остатком 0 с (точное попадание при промотке +10 мин / +1 ч / +1 дн) снимаем сразу.
          for (const actor of this.#actors().contents) {
            if (!['character', 'npc'].includes(actor.type)) continue;
            const expiredImmunities = (actor.itemTypes?.effect ?? [])
              .filter((eff: Any) => {
                const slug = eff.slug ?? eff.system?.slug;
                if (slug !== 'effect-treat-wounds-immunity' && slug !== 'effect-battle-medicine-immunity') return false;
                const rem = eff.remainingDuration?.remaining;
                return eff.isExpired || eff.remainingDuration?.expired === true || (typeof rem === 'number' && rem <= 0);
              })
              .map((eff: Any) => String(eff.id));
            if (expiredImmunities.length) await actor.deleteEmbeddedDocuments('Item', expiredImmunities);
            await reconcileConjuredEquipment(actor);
          }
          recharged = await this.#rechargeByTime(from, this.worldTime);
        });
        const expired = undo ? this.#expired(undo).map((item) => `${item.actorName}: ${item.text.replace(/^Закончился эффект: /, '')}`) : [];
        return { ok: true, undo, expired: [...expired, ...recharged.lines], gmLines: recharged.gmLines };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Восстановление по времени : у способностей «раз в час», «раз в 10 минут» использования
   * возвращаются, когда с траты прошло столько времени по часам кампании. «Раз в день» — ночным отдыхом.
   * Когда способность потратили, движок помечает время (flags.lodge.frequencySpentAt); без пометки отсчёт идёт
   * от прежнего показания часов.
   */
  async #rechargeByTime(from: number, to: number, opts: { skipAfflictionsFor?: Set<string> } = {}): Promise<{ lines: string[]; gmLines: string[] }> {
    const lines: string[] = [];
    const gmLines: string[] = [];
    for (const actor of this.#actors().contents) {
      if (!['character', 'npc'].includes(actor.type)) continue;
      const updates: Json[] = [];
      for (const item of [...(actor.itemTypes?.action ?? []), ...(actor.itemTypes?.feat ?? [])]) {
        const frequency = item.frequency;
        if (!frequency || Number(frequency.value) >= Number(frequency.max)) continue;
        const seconds = isoSeconds(String(frequency.per ?? ''));
        if (!seconds) continue;
        const marked = item.flags?.lodge?.frequencySpentAt;
        const since = typeof marked === 'number' ? marked : from;
        if (to - since >= seconds) {
          updates.push({ _id: item.id, 'system.frequency.value': frequency.max, 'flags.lodge.-=frequencySpentAt': null });
          lines.push(`${actor.name}: снова можно — ${item.name}`);
        } else if (typeof marked !== 'number') updates.push({ _id: item.id, 'flags.lodge.frequencySpentAt': from });
      }
      if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
      lines.push(...(await expireGear(actor,to)), ...(await rechargeItemActivations(actor, from, to, false)));
      if (!opts.skipAfflictionsFor?.has(actor.id)) {
        const aff = await advanceAfflictions(actor, to);
        for (const d of aff.due) {
          const text = `${actor.name}: испытание от «${d.name}» (КС ${d.dc})${d.dueCount > 1 ? ` ×${d.dueCount}` : ''}`;
          if (d.revealed) lines.push(text);
          else gmLines.push(text);
        }
        for (const onset of aff.onsetStarted) {
          const text = `${actor.name}: инкубационный период «${onset.name}» завершён — началась стадия ${onset.stage} (${onset.stageText})`;
          if (onset.revealed) lines.push(text);
          else gmLines.push(text);
        }
        for (const exp of aff.expired) {
          const text = `${actor.name}: закончился недуг «${exp.name}»`;
          if (exp.revealed) lines.push(text);
          else gmLines.push(text);
        }
      }
      const summonKeysBefore = new Set(
        sustainedSpellViews(actor, from)
          .filter((s) => s.spellId.startsWith('summon:'))
          .map((s) => s.spellId),
      );
      const susExp = await advanceSustainedSpells(actor, to);
      if (susExp.linkedEffectIds.length) {
        const toDel = susExp.linkedEffectIds.filter((id) => actor.items.has(id));
        if (toDel.length) {
          await actor.deleteEmbeddedDocuments('Item', toDel);
          await this.#settleAuras();
        }
      }
      if (susExp.linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(susExp.linkedTargetEffects);
      for (const exp of susExp.names) lines.push(`${actor.name}: закончилось поддержание «${exp}»`);
      if (summonKeysBefore.size > 0) {
        const summonKeysAfter = new Set(sustainedSpellViews(actor, to).map((s) => s.spellId));
        for (const key of summonKeysBefore) {
          if (!summonKeysAfter.has(key)) {
            const summonId = key.slice('summon:'.length);
            const summonActor = this.#actors().get(summonId);
            if (summonActor && isSummonActor(summonActor)) {
              await this.#dismissSummon(summonActor);
              lines.push(`${actor.name}: призванное существо «${summonActor.name}» исчезло`);
            }
          }
        }
      }
      lines.push(...(await rechargeCraftingOnTime(actor, from, to)));
    }
    return { lines, gmLines };
  }

  /**
   * Ночной отдых: «+8 ч» на часах и отдых персонажей — одной записью журнала.
   * Восстановление делает сама система PF2e («Отдохнуть ночь»): здоровье, ячейки, фокус, дневные способности,
   * палочки, «Утомлён», «Обречён», «Истощён». Посохи получают заряды по наибольшему рангу ячеек.
   */
  restForTheNight(actorIds: string[], seconds = 8 * 3600): Promise<CommandResult & { lines?: string[]; gmLines?: string[]; expired?: string[] }> {
    return this.#serial(async () => {
      try {
        const actors = actorIds.map((id) => this.#actors().get(id)).filter((actor: Any) => actor?.type === 'character') as Any[];
        if (!actors.length) throw new Error('Отдыхать некому: в группе нет персонажей');
        const lines: string[] = [];
        const gmLines: string[] = [];
        const from = this.worldTime;
        const { undo } = await this.#tracked(async () => {
          if (seconds > 0) {
            await this.world.game.time.advance(Math.trunc(seconds));
            await this.#settle();
            const recharged = await this.#rechargeByTime(from, this.worldTime, {
              skipAfflictionsFor: new Set(actors.map((a) => a.id)),
            });
            lines.push(...recharged.lines);
            gmLines.push(...recharged.gmLines);
          }
          for (const actor of actors) {
            const floors = activeAfflictionConditionFloors(actor);
            const blockedRest = new Set<string>();
            const origDecrease = actor.decreaseCondition;
            let messages: Any[] = [];
            if (floors.size > 0 && typeof origDecrease === 'function') {
              actor.decreaseCondition = async function (slug: string, opts?: Any) {
                const floor = floors.get(slug) ?? 0;
                if (floor > 0) {
                  const cond = this.getCondition?.(slug);
                  if (!cond) return;
                  if (typeof cond.value !== 'number') {
                    blockedRest.add(slug);
                    return;
                  }
                  const curVal = Number(cond.value) || 0;
                  if (curVal <= floor) {
                    blockedRest.add(slug);
                    return;
                  }
                  const nextVal = Math.max(floor, curVal - 1);
                  if (G.game?.pf2e?.ConditionManager?.updateConditionValue) {
                    await G.game.pf2e.ConditionManager.updateConditionValue(cond.id, this, nextVal);
                  }
                  if (opts?.forceRemove) blockedRest.add(slug);
                  return;
                }
                return origDecrease.call(this, slug, opts);
              };
            }
            try {
              messages = (await G.game.pf2e.actions.restForTheNight({ actors: [actor], skipDialog: true })) ?? [];
            } finally {
              if (actor.decreaseCondition !== origDecrease) {
                actor.decreaseCondition = origDecrease;
              }
            }
            const suppressedMsgs = new Set<string>();
            for (const slug of blockedRest) {
              const condName = String(G.game.pf2e?.ConditionManager?.getCondition?.(slug)?.name ?? slug);
              const reduced = plainText(G.game.i18n?.format?.('PF2E.Action.RestForTheNight.Message.ConditionReduced', { condition: condName }) ?? '');
              const removed = plainText(G.game.i18n?.format?.('PF2E.Action.RestForTheNight.Message.ConditionRemoved', { condition: condName }) ?? '');
              if (reduced) suppressedMsgs.add(reduced);
              if (removed) suppressedMsgs.add(removed);
            }
            const staves = await rechargeStaves(actor);
            await expireGear(actor,this.worldTime,true);
            const actLines = await rechargeItemActivations(actor, from, this.worldTime, true);
            const dailyPrepIds = (actor.itemTypes?.effect ?? [])
              .filter((eff: Any) => eff.flags?.lodge?.untilDailyPrep === true)
              .map((eff: Any) => String(eff.id));
            if (dailyPrepIds.length) await actor.deleteEmbeddedDocuments('Item', dailyPrepIds);
            if (actor.flags?.lodge?.medicBypassUsedAt !== undefined) {
              await actor.update({ 'flags.lodge.-=medicBypassUsedAt': null });
            }
            const affRest = await advanceAfflictions(actor, this.worldTime, { restDays: 1, alreadyAdvancedSeconds: seconds });
            const susRest = await advanceSustainedSpells(actor, this.worldTime);
            if (susRest.linkedEffectIds.length) {
              const toDel = susRest.linkedEffectIds.filter((id) => actor.items.has(id));
              if (toDel.length) await actor.deleteEmbeddedDocuments('Item', toDel);
            }
            if (susRest.linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(susRest.linkedTargetEffects);
            await restCraftingDaily(actor);
            await reconcileConjuredEquipment(actor);
            await reconcileSpellheartArmorEffects(actor);
            await this.#resetUnloadedWeapons(actor);
            await resetMagusCombatEnd(actor);
            const said = messages
              .flatMap((message: Any) => [...String(message?.content ?? '').matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => plainText(match[1] ?? '')))
              .filter((line) => line && !suppressedMsgs.has(line));
            if (!companionLinkOf(actor) && actor.system?.resources?.heroPoints) {
              const maxHp = Math.max(1, Number(actor.system.resources.heroPoints.max ?? 3) || 3);
              const curVal = Math.max(0, Math.min(maxHp, Math.trunc(Number(actor.system.resources.heroPoints.value ?? 0) || 0)));
              const curPerm = Math.max(0, Math.min(curVal, Math.trunc(Number(actor.flags?.lodge?.heroPointsPermanent ?? 0) || 0)));
              const nextBurning = Math.min(maxHp - curPerm, 1);
              const nextVal = curPerm + nextBurning;
              if (nextVal !== curVal) {
                await actor.update({ 'system.resources.heroPoints.value': nextVal });
                said.push(`очки героизма: ${curVal} → ${nextVal}${curPerm > 0 ? ` (несгораемых: ${curPerm})` : ''}`);
              }
            }
            if (staves) said.push('посохи заряжены');
            if (actLines.length) said.push('активации предметов восстановлены');
            const publicDue = affRest.due.filter((d) => d.revealed);
            const hiddenDue = affRest.due.filter((d) => !d.revealed);
            const publicExp = affRest.expired.filter((e) => e.revealed).map((e) => e.name);
            const hiddenExp = affRest.expired.filter((e) => !e.revealed).map((e) => e.name);
            const publicOnset = affRest.onsetStarted.filter((o) => o.revealed);
            const hiddenOnset = affRest.onsetStarted.filter((o) => !o.revealed);
            if (publicOnset.length) said.push(`завершилась инкубация: ${publicOnset.map((o) => `${o.name} (стадия ${o.stage})`).join(', ')}`);
            if (publicDue.length) said.push(`испытание недуга: ${publicDue.map((d) => `${d.name} КС ${d.dc}${d.dueCount > 1 ? ` ×${d.dueCount}` : ''}`).join(', ')}`);
            if (publicExp.length) said.push(`прошёл недуг: ${publicExp.join(', ')}`);
            if (hiddenOnset.length) gmLines.push(`${actor.name}: завершилась инкубация: ${hiddenOnset.map((o) => `${o.name} (стадия ${o.stage}: ${o.stageText})`).join(', ')}`);
            if (hiddenDue.length) gmLines.push(`${actor.name}: испытание недуга: ${hiddenDue.map((d) => `${d.name} КС ${d.dc}${d.dueCount > 1 ? ` ×${d.dueCount}` : ''}`).join(', ')}`);
            if (hiddenExp.length) gmLines.push(`${actor.name}: прошёл недуг: ${hiddenExp.join(', ')}`);
            lines.push(`${actor.name}: ${said.length ? said.join('; ') : 'отдохнул'}`);
          }
        });
        const expired = undo ? this.#expired(undo).map((item) => `${item.actorName}: ${item.text.replace(/^Закончился эффект: /, '')}`) : [];
        return { ok: true, undo, lines, gmLines, expired };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Состояние «Разведки» (+1 или +2 от «Невероятного разведчика») для группы и её спутников. */
  scoutStatus(): { active: boolean; bonus: 1 | 2 } {
    const targets = this.#partyScoutTargets();
    const bonus: 1 | 2 = targets.some((actor) =>
      (actor.itemTypes?.feat ?? []).some((feat: Any) => feat.slug === 'incredible-scout'),
    )
      ? 2
      : 1;
    const active = targets.some((actor) => this.#scoutEffectsOf(actor).length > 0);
    return { active, bonus };
  }

  /**
   * Включает или снимает эффект «Разведывать» (+1 обстоятельств к следующей инициативе, или +2 при черте
   * «Невероятный разведчик») сразу со всей группы героев и их спутников.
   */
  togglePartyScout(): Promise<CommandResult & { active?: boolean; bonus?: 1 | 2; names?: string[] }> {
    return this.#serial(async () => {
      try {
        const targets = this.#partyScoutTargets();
        if (!targets.length) return { ok: false, error: 'В кампании нет героев группы' };
        const { active, bonus } = this.scoutStatus();
        const SCOUT_UUID = 'Compendium.pf2e.other-effects.Item.EMqGwUi3VMhCjTlF';
        const INCREDIBLE_SCOUT_UUID = 'Compendium.pf2e.feat-effects.Item.la8rWwUtReElgTS6';
        const uuid = bonus === 2 ? INCREDIBLE_SCOUT_UUID : SCOUT_UUID;
        const names: string[] = [];
        const { undo } = await this.#tracked(async () => {
          if (active) {
            for (const actor of targets) {
              const ids = this.#scoutEffectsOf(actor).map((effect: Any) => String(effect.id));
              if (ids.length) {
                await actor.deleteEmbeddedDocuments('Item', ids);
                names.push(actor.name);
              }
            }
          } else {
            const doc = fromUuidSync(uuid);
            if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке не найден эффект «Разведывать»');
            for (const actor of targets) {
              const existing = this.#scoutEffectsOf(actor).map((effect: Any) => String(effect.id));
              if (existing.length) await actor.deleteEmbeddedDocuments('Item', existing);
              const source = doc.toObject();
              delete source._id;
              source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
              await actor.createEmbeddedDocuments('Item', [source]);
              names.push(actor.name);
            }
          }
        });
        return { ok: true, undo, active: !active, bonus, names };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  #scoutEffectsOf(actor: Any): Any[] {
    const SCOUT_UUID = 'Compendium.pf2e.other-effects.Item.EMqGwUi3VMhCjTlF';
    const INCREDIBLE_SCOUT_UUID = 'Compendium.pf2e.feat-effects.Item.la8rWwUtReElgTS6';
    return (actor?.itemTypes?.effect ?? []).filter(
      (effect: Any) =>
        effect.slug === 'effect-scout' ||
        effect.slug === 'effect-scout-incredible-scout' ||
        effect.sourceId === SCOUT_UUID ||
        effect.sourceId === INCREDIBLE_SCOUT_UUID ||
        effect._stats?.compendiumSource === SCOUT_UUID ||
        effect._stats?.compendiumSource === INCREDIBLE_SCOUT_UUID,
    );
  }

  #partyScoutTargets(): Any[] {
    const all = this.#actors().contents;
    return all.filter((actor: Any) => {
      if (!actor || ['hazard', 'loot', 'party', 'vehicle'].includes(actor.type)) return false;
      if (actor.type === 'character' && actor.alliance !== 'opposition') return true;
      const link = companionLinkOf(actor);
      const master = link ? this.#actors().get(link.masterId) : null;
      if (master && (master.alliance === 'party' || (master.type === 'character' && master.alliance !== 'opposition'))) return true;
      return actor.alliance === 'party' && actor.type === 'familiar';
    });
  }

  /**
   * Носитель ауры эманации на заклинателе: правило Aura системы раздаёт эффект заклинания тем, кто в зоне
   * (союзникам — и самому заклинателю), и снимает с вышедших. Прежняя аура того же заклинания заменяется.
   */
  async #spellAura(caster: Any, spell: Any, document: Any, castRank: number, side: Exclude<AreaSide, 'self'>, duration: EffectDuration | null = null): Promise<void> {
    const radius = Number(spell.system?.area?.value) || 0;
    const key = String(spell.sourceId ?? spell.slug ?? spell.uuid);
    const previous = (caster.itemTypes?.effect ?? []).filter((effect: Any) => effect.flags?.lodge?.spellAura?.spell === key).map((effect: Any) => effect.id);
    if (previous.length) await caster.deleteEmbeddedDocuments('Item', previous);
    const whom = side === 'allies' ? 'заклинатель и его союзники' : side === 'enemies' ? 'враги заклинателя' : 'все существа';
    const source: Any = {
      type: 'effect',
      name: `Аура: ${spell.name}`,
      img: document.img,
      system: {
        description: { value: `<p>Аура «${spell.name}» вокруг заклинателя, ${radius} футов: «${document.name}» получают ${whom} в зоне; кто вышел из зоны, теряет эффект.</p>` },
        level: { value: castRank },
        duration: structuredClone(document.system?.duration ?? { value: 1, unit: 'rounds', expiry: 'turn-start', sustained: false }),
        tokenIcon: { show: false },
        rules: [{ key: 'Aura', slug: `lodge-${String(spell.slug ?? 'spell')}`, radius, effects: [{ uuid: document.uuid, affects: side, includesSelf: side !== 'enemies' }] }],
        context: { origin: { actor: caster.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] }, target: null, roll: null },
      },
      flags: { lodge: { spellAura: { spell: key, effect: document.uuid } } },
    };
    if (duration) applyDuration(source, duration);
    await caster.createEmbeddedDocuments('Item', [source]);
    await this.#settleAuras();
  }

  /** Заклинание актёра, в описании которого есть ссылка на этот эффект (эманации — первыми). */
  #spellLinking(actor: Any, effectUuid: string): Any {
    let found: Any = null;
    for (const spell of actor.itemTypes?.spell ?? []) {
      const html = String(spell.system?.description?.value ?? '');
      if (!html.includes('@UUID[')) continue;
      for (const match of html.matchAll(new RegExp(EFFECT_LINK.source, 'g'))) {
        if (fromUuidSync(match[1]!)?.uuid !== effectUuid) continue;
        if (spell.system?.area?.type === 'emanation') return spell;
        found ??= spell;
      }
    }
    return found;
  }

  /** Заклинание-эманация актёра, в описании которого есть этот эффект: «повесить» его на себя — значит ауру. */
  #emanationSpellOf(actor: Any, effectUuid: string): Any {
    for (const spell of actor.itemTypes?.spell ?? []) {
      if (spell.system?.area?.type !== 'emanation' || !(Number(spell.system?.area?.value) > 0)) continue;
      const html = String(spell.system?.description?.value ?? '');
      for (const match of html.matchAll(new RegExp(EFFECT_LINK.source, 'g'))) {
        if (fromUuidSync(match[1]!)?.uuid === effectUuid) return spell;
      }
    }
    return null;
  }

  /**
   * Заклинание актёра на ранге rank: данные с наложенным усилением и урон на этом ранге — для карточки.
   * Без ранга — на своём ранге у персонажа: чары и фокус — половина уровня, репертуар — ранг, на котором выучено.
   */
  spellAtRank(actorId: string, itemId: string, rank: number | null): ReturnType<typeof heightenedSource> | null {
    const item = this.#actor(actorId).items.get(itemId);
    if (!item || item.type !== 'spell') return null;
    return heightenedSource(item, rank ?? (Number(item.rank ?? item.baseRank ?? 1) || 1));
  }

  /** Сбрасывает и пересчитывает всех фамильяров указанного хозяина (когда хозяин создан, заменён или изменён). */
  #resetFamiliarsOf(masterId: string): void {
    for (const actor of this.#actors().contents) {
      if (actor.type !== 'familiar') continue;
      const link = companionLinkOf(actor);
      const linkedMaster = link?.masterId ?? actor.system?.master?.id ?? null;
      if (linkedMaster !== masterId) continue;
      if (actor._source?.system && actor._source.system.master?.id !== masterId) {
        actor._source.system.master = { ...(actor._source.system.master ?? {}), id: masterId };
      }
      try {
        actor.reset();
        this.#host.onActorChanged?.(actor.id);
      } catch (error) {
        Hooks.onError('Engine.resetFamiliarsOf', error);
      }
    }
  }

  /** Переключает воплощение эйдолона и синхронизирует его жетон и ауры на активной карте. */
  async #toggleManifestAndScene(actor: Any, manifested: boolean): Promise<void> {
    await toggleEidolonManifest(actor, manifested);
    const link = companionLinkOf(actor);
    if (!manifested) {
      let removedAny = false;
      for (const scene of this.world.game.scenes.contents) {
        const tokenIds = scene.tokens.contents.filter((t: Any) => t.actorId === actor.id).map((t: Any) => t.id);
        if (tokenIds.length) {
          await scene.deleteEmbeddedDocuments('Token', tokenIds);
          removedAny = true;
        }
      }
      if (removedAny) await this.#settleAuras();
    } else if (link?.masterId) {
      const scene = canvasState.scene ?? this.world.game.scenes.contents[0] ?? null;
      if (scene && !scene.tokens.contents.some((t: Any) => t.actorId === actor.id)) {
        const masterToken = scene.tokens.contents.find((t: Any) => t.actorId === link.masterId);
        if (masterToken) {
          const taken = takenSquares(scene);
          const cols = Math.max(1, Math.floor((Number(scene.width) || GRID) / GRID));
          const rows = Math.max(1, Math.floor((Number(scene.height) || GRID) / GRID));
          const spots = freeSquares(scene, cols * rows, false, taken);
          let best = spots[0] ?? null;
          let bestDist = Infinity;
          for (const spot of spots) {
            const dist = Math.hypot(spot.x - masterToken.x, spot.y - masterToken.y);
            if (dist < bestDist) {
              bestDist = dist;
              best = spot;
            }
          }
          if (best) {
            const size = tokenSizeOf(actor);
            await scene.createEmbeddedDocuments('Token', [
              {
                name: actor.name,
                actorId: actor.id,
                actorLink: true,
                x: best.x,
                y: best.y,
                width: size,
                height: size,
                flags: { pf2e: { linkToActorSize: true, autoscale: false } },
              },
            ]);
            await this.#settleAuras();
          }
        }
      }
    }
  }

  /**
   * Убирает поверженного врага (не героя и не спутника партии) из всех встреч, если ОЗ упали до 0.
   * Жетон на карте и запись актёра в кампании сохраняются; действие внутри #tracked откатывается отменой.
   */
  async #removeDeadEnemyFromCombats(actor: Any): Promise<boolean> {
    if (!actor) return false;
    const link = companionLinkOf(actor);
    if (link?.kind === 'summon') {
      const hp = actor.system?.attributes?.hp;
      if (hp && (Number(hp.max) || 0) > 0 && (Number(hp.value) || 0) <= 0) {
        await this.#dismissSummon(actor);
        return true;
      }
      return false;
    }
    const master = link ? this.#actors().get(link.masterId) : null;
    const isParty =
      actor.alliance === 'party' ||
      actor.type === 'familiar' ||
      (actor.type === 'character' && actor.alliance !== 'opposition') ||
      Boolean(master && (master.alliance === 'party' || (master.type === 'character' && master.alliance !== 'opposition')));
    if (isParty) return false;
    const hp = actor.system?.attributes?.hp;
    if (!hp || (Number(hp.max) || 0) <= 0 || (Number(hp.value) || 0) > 0) return false;
    // Блок 6.2: существо с активной регенерацией не погибает на 0 ОЗ и остаётся в бою.
    if (actor.type === 'npc' && isRegenerationActive(actor)) {
      for (const combat of this.#combats().contents) {
        for (const combatant of combat.combatants.contents) {
          if (combatant.actorId === actor.id && combatant.defeated) {
            await combatant.update({ defeated: false });
          }
        }
      }
      return false;
    }
    let removed = false;
    for (const combat of this.#combats().contents) {
      const ids = combat.combatants.filter((combatant: Any) => combatant.actorId === actor.id).map((combatant: Any) => combatant.id);
      if (!ids.length) continue;
      await combat.deleteEmbeddedDocuments('Combatant', ids);
      removed = true;
    }
    await this.#clearDeadHuntedPrey(actor.id);
    await pruneStealthObserver(this.#actors().contents, actor.id);
    return removed;
  }

  /** Снимает метку «Добычи», если отмеченная цель выбыла, удалена или убрана из боя. */
  async #clearDeadHuntedPrey(targetId: string): Promise<void> {
    if (!targetId) return;
    for (const candidate of this.#actors().contents) {
      const preyEffect = findHuntPreyEffect(candidate);
      if (!preyEffect) continue;
      const ids: unknown = preyEffect.flags?.lodge?.huntedPreyTargetIds;
      if (!Array.isArray(ids) || !ids.includes(targetId)) continue;
      const rest = ids.filter((id) => typeof id === 'string' && id !== targetId);
      if (rest.length) {
        await preyEffect.update({ 'flags.lodge.huntedPreyTargetIds': rest });
      } else if (candidate.items?.has?.(preyEffect.id)) {
        await candidate.deleteEmbeddedDocuments('Item', [preyEffect.id]);
      }
    }
  }

  /** Создаёт актёра из данных в виде Foundry: файл персонажа или запись библиотеки. Старые данные переносятся. */
  async create(source: Json, options: { keepId?: boolean } = {}): Promise<string> {
    const Actor = this.world.CONFIG.Actor.documentClass;
    const data = repairNpcPlaceholdersInSource(fixSpellcastingAbilitiesInSource(structuredClone(source)));
    const keepId = Boolean(options.keepId && typeof data['_id'] === 'string' && !this.#actors().has(data['_id'] as string));
    const actor = await Actor.create(data, { keepId });
    if (!actor) throw new Error('Актёр не создан: данные не прошли проверку');
    if (actor.type === 'character' && !companionLinkOf(actor)) this.#resetFamiliarsOf(actor.id);
    return actor.id;
  }

  /** Добавляет в кампанию существо, ловушку или готового персонажа из библиотеки — отдельной копией. */
  async createFromLibrary(uuid: string, name?: string): Promise<string> {
    const document = fromUuidSync(uuid);
    if (!document || document.documentName !== 'Actor') throw new Error('В библиотеке нет такого существа или персонажа');
    const source = document.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    if (name) {
      source.name = name;
      source.prototypeToken = { ...(source.prototypeToken ?? {}), name };
    }
    return this.create(source);
  }

  /**
   * Несколько одинаковых существ: каждое — отдельный актёр со своим здоровьем. Имена нумеруются:
   * «Гоблин-воин 1», «Гоблин-воин 2»; если такие уже есть в кампании — нумерация продолжается.
   */
  async createCopies(uuid: string, count: number): Promise<string[]> {
    const document = fromUuidSync(uuid);
    if (!document || document.documentName !== 'Actor') throw new Error('В библиотеке нет такого существа или персонажа');
    const total = Math.max(1, Math.min(20, Math.trunc(count)));
    const base = String(document.name);
    if (total === 1 && !this.#actors().some((actor: Any) => actor.name === base)) return [await this.createFromLibrary(uuid)];
    const pattern = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
    let next = 1;
    for (const actor of this.#actors().contents) {
      const match = pattern.exec(actor.name);
      if (match) next = Math.max(next, Number(match[1]) + 1);
      else if (actor.name === base) next = Math.max(next, 2);
    }
    const ids: string[] = [];
    for (let index = 0; index < total; index++) ids.push(await this.createFromLibrary(uuid, `${base} ${next + index}`));
    return ids;
  }

  async remove(id: string): Promise<void> {
    await this.#serial(async () => {
      const target = this.#actor(id);
      const link = companionLinkOf(target);
      // Участник уходит из встреч и с карт вместе с актёром.
      for (const combat of this.#combats().contents) {
        const ids = combat.combatants.filter((combatant: Any) => combatant.actorId === id).map((combatant: Any) => combatant.id);
        if (ids.length) await combat.deleteEmbeddedDocuments('Combatant', ids);
      }
      for (const scene of this.world.game.scenes.contents) {
        const ids = scene.tokens.contents.filter((token: Any) => token.actorId === id).map((token: Any) => token.id);
        if (ids.length) await scene.deleteEmbeddedDocuments('Token', ids);
      }
      await this.#clearDeadHuntedPrey(id);
      await target.delete();
      if (link?.masterId && this.#actors().has(link.masterId)) {
        const master = this.#actor(link.masterId);
        const updates: Record<string, unknown> = { 'flags.lodge.-=ownedCompanions': null };
        if (link.kind === 'familiar' && !listMasterCompanions(this.#actors().contents, link.masterId).some((c) => c.kind === 'familiar')) {
          updates['flags.lodge.noAutoFamiliar'] = true;
        }
        await master.update(updates);
      }
    });
    this.#dirty.delete(`Actor:${id}`);
    this.#host.onActorRemoved?.(id);
  }

  has(id: string): boolean {
    return this.#actors().has(id);
  }

  /** Служебная пометка Ложи у актёра (flags.lodge.<key>): откуда копия, отчёт импорта. */
  lodgeFlag(id: string, key: string): unknown {
    return this.#actors().get(id)?.flags?.lodge?.[key];
  }

  /** Поставить служебную пометку Ложи (без журнала): например, с каким героем телефона связана копия. */
  setLodgeFlag(id: string, key: string, value: unknown): Promise<void> {
    return this.#serial(async () => {
      await this.#actor(id).update({ [`flags.lodge.${key}`]: value });
    });
  }

  /**
   * Заменяет актёра другими данными целиком (тот же идентификатор): игрок прислал изменённого персонажа,
   * Ведущий принял (часть 6.3). Одна запись для журнала — отмена вернёт прежнюю копию. Участие в бою
   * и жетоны на картах остаются: они ссылаются на идентификатор.
   */
  replaceActor(id: string, source: Json): Promise<CommandResult> {
    return this.#serial(async () => {
      try {
        const { undo } = await this.#tracked(async () => {
          const actor = this.#actor(id);
          const data = fixSpellcastingAbilitiesInSource(structuredClone(source));
          data['_id'] = id;
          this.#forgetEffects(actor);
          await actor.delete();
          const Actor = this.world.CONFIG.Actor.documentClass;
          const created = await Actor.create(data, { keepId: true });
          if (!created) throw new Error('Персонаж не создан: данные не прошли проверку');
          // Здоровье не выше нового максимума (уровень могли и понизить).
          const hp = created.system?.attributes?.hp;
          if (hp && Number(hp.value) > Number(hp.max)) await created.update({ 'system.attributes.hp.value': hp.max });
          if (created.type === 'character' && !companionLinkOf(created)) this.#resetFamiliarsOf(id);
        });
        return { ok: true, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Данные актёра для сохранения в кампании (включая вложенные данные спутников для телефона и синхронизации). */
  source(id: string): Json {
    const data = this.#actor(id).toObject() as Json;
    if (data['type'] === 'character' && !companionLinkOf(data)) {
      const companions = packOwnedCompanions(this.#actors().contents, id);
      const flags = (data['flags'] ?? {}) as Json;
      const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
      if (companions.length) lodge['ownedCompanions'] = companions;
      else delete lodge['ownedCompanions'];
      data['flags'] = { ...flags, lodge };
    }
    return data;
  }

  combatSource(id: string): Json | null {
    return this.#combats().get(id)?.toObject() ?? null;
  }

  list(): ActorSummary[] {
    return this.#actors().contents.map((actor: Any) => buildSummary(actor));
  }

  summary(id: string): ActorSummary {
    return buildSummary(this.#actor(id));
  }

  async sheet(id: string): Promise<SheetView> {
    const ammoMode = this.options.ammoReloadModeForActor?.(id) ?? { enabled: false, strict: false };
    return buildSheetView(this.#actor(id), { ammoMode });
  }

  /** Чистый снимок персонажа игрока (без временных боевых эффектов и состояний) для экспорта в PDF. */
  async pdfSnapshot(id: string): Promise<PdfActorSnapshot | null> {
    return buildPdfActorSnapshot(this.world, this.#actor(id));
  }

  /** Чистый снимок из сохранённого документа персонажа (не затрагивает открытых актёров движка). */
  async pdfSnapshotFromSource(source: Json): Promise<PdfActorSnapshot | null> {
    return buildPdfActorSnapshotFromSource(this.world, source);
  }

  /** Данные одного предмета актёра — для карточки с описанием. */
  /**
   * Предмет персонажа для карточки. Вещь — такой, какая она в листе: название с рунами,
   * кости урона «разящей», признаки, уровень и цена с рунами и материалом; руны и материал — подписями.
   */
  /** Вещь без хозяина (добыча, торговец): название, цена и опознана ли — по правилам системы. */
  looseItem(source: Json): LooseItemView {
    const ItemClass = this.world.CONFIG.Item.documentClass;
    const item: Any = new ItemClass(structuredClone(source));
    const price = item.price ?? item.system?.price ?? {};
    const value = price.value;
    const copper = typeof value?.copperValue === 'number' ? value.copperValue : coinCopper(value ?? {});
    const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
    const identified = item.isIdentified !== false;
    let realName = String(item.name ?? source['name'] ?? '');
    if (!identified) {
      try {
        const clone = structuredClone(source) as Any;
        clone.system = clone.system && typeof clone.system === 'object' ? clone.system : {};
        clone.system.identification =
          clone.system.identification && typeof clone.system.identification === 'object'
            ? { ...clone.system.identification, status: 'identified' }
            : { status: 'identified' };
        delete clone.system.identification.identified;
        const identifiedItem: Any = new ItemClass(clone);
        realName = String(identifiedItem.name ?? item._source?.name ?? source['name'] ?? '');
      } catch {
        realName = String(item._source?.name ?? source['name'] ?? '');
      }
    }
    return {
      name: String(item.name ?? source['name'] ?? ''),
      realName,
      img: typeof item.img === 'string' ? item.img : null,
      type: String(item.type ?? source['type'] ?? ''),
      level: Number(item.level ?? item.system?.level?.value ?? 0) || 0,
      rarity: String(item.rarity ?? item.system?.traits?.rarity ?? 'common'),
      identified,
      priceCp: Math.max(0, Math.round(copper)),
      per: Math.max(1, Number(price.per ?? 1) || 1),
      treasure: item.type === 'treasure',
      alchemical: traits.includes('alchemical'),
      magical: traits.includes('magical') || ['arcane', 'divine', 'occult', 'primal'].some((trait) => traits.includes(trait)),
      traditions: ['arcane', 'divine', 'occult', 'primal'].filter((trait) => traits.includes(trait)),
      customizable: isCustomizableItem(item),
    };
  }

  /** Нужно ли при добавлении предмета в «Добычу» сразу спросить игрока/Ведущего о варианте (боеприпас без типа, ChoiceSet). */
  itemNeedsLootChoice(source: Json): boolean {
    if (!source || typeof source !== 'object') return false;
    const sys = (source['system'] ?? {}) as Json;
    if (source['type'] === 'ammo' && !sys['baseItem']) return true;
    const rules = Array.isArray(sys['rules']) ? (sys['rules'] as Json[]) : [];
    return rules.some((r) => r?.['key'] === 'ChoiceSet' && (r['selection'] === undefined || r['selection'] === null || r['selection'] === ''));
  }

  /** Создаёт свободную вещь и (для «Добычи») сразу раскрывает выборы ChoiceSet / тип боеприпаса через окно Ведущего. */
  async createLooseItemWithChoices(
    uuid: string,
    spellUuid?: string | null,
    opts: { resolveChoices?: boolean } = {},
  ): Promise<{ source: Json | null; cancelled?: boolean }> {
    const source = this.createLooseItem(uuid, spellUuid);
    if (!source) return { source: null };
    if (!opts.resolveChoices || !this.itemNeedsLootChoice(source)) return { source };
    return this.#serial(async () => {
      const ActorClass = this.world.CONFIG.Actor.documentClass;
      const scratch: Any = new ActorClass({ name: 'LootChoiceTemp', type: 'character', items: [] });
      const prevCancel = this.#choiceCancelled;
      this.#choiceCancelled = false;
      try {
        const [created] = await scratch.createEmbeddedDocuments('Item', [structuredClone(source)]);
        if (this.#choiceCancelled || !created) {
          this.#choiceCancelled = prevCancel;
          return { source: null, cancelled: true };
        }
        this.#choiceCancelled = prevCancel;
        const out = created.toObject();
        delete out._id;
        out._stats = { ...(out._stats ?? {}), compendiumSource: uuid };
        return { source: out };
      } catch (error) {
        this.#choiceCancelled = prevCancel;
        if (/отмен/i.test((error as Error).message)) return { source: null, cancelled: true };
        throw error;
      }
    });
  }

  /** Свободная вещь из библиотеки (добыча, торговец) с опциональным встраиванием заклинания в свиток/жезл/колоду. */
  createLooseItem(uuid: string, spellUuid?: string | null): Json | null {
    const document: Any = fromUuidSync(uuid);
    if (!document || document.documentName !== 'Item' || !document.isOfType?.('physical')) return null;
    if (spellUuid) {
      const spell: Any = fromUuidSync(spellUuid);
      if (!spell || spell.type !== 'spell') throw new Error('В библиотеке нет такого заклинания');
      const embedded = embedSpellIntoItem(document, spell, spellUuid);
      delete embedded._id;
      embedded._stats = { ...(embedded._stats ?? {}), compendiumSource: uuid };
      const ItemClass = this.world.CONFIG.Item.documentClass;
      const item: Any = new ItemClass(structuredClone(embedded));
      const out = item.toObject();
      delete out._id;
      out._stats = { ...(out._stats ?? {}), compendiumSource: uuid };
      return out;
    }
    const source = document.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    return source;
  }

  looseItemCustomizeInfo(source: Json): ItemCustomizeInfo | null {
    const ItemClass = this.world.CONFIG.Item.documentClass;
    return looseItemCustomizeInfo(ItemClass, source, this.#host.catalog ?? null);
  }

  looseItemRuneOptions(source: Json, search?: string): BuildOption[] {
    if (!this.#host.catalog) throw new Error('Каталог библиотеки не открыт');
    const ItemClass = this.world.CONFIG.Item.documentClass;
    return looseItemRuneOptions(ItemClass, source, this.#host.catalog, search);
  }

  customizeLooseItem(source: Json, input: ItemCustomizeInput, strict = this.options.strictBuild): { source: Json; name: string } {
    const ItemClass = this.world.CONFIG.Item.documentClass;
    return customizeLooseItemSource(ItemClass, source, input, this.#host.catalog ?? null, strict);
  }

  /**
   * Обмен с добычей или торговцем — одна запись журнала, отмена вернёт как было.
   * Сначала всё проверяется (денег хватает, вещь есть), потом меняется: не вышло — персонаж прежний.
   */
  exchange(actorId: string, deal: ExchangeDeal): Promise<CommandResult & { removed?: Json | null }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        if (!actor.inventory) throw new Error('У этого актёра нет снаряжения');
        const pay = coinCopper(deal.pay ?? {});
        if (pay > 0 && pay > coinCopper(actor.inventory.coins ?? {})) throw new Error('Не хватает денег');
        const giving = deal.remove ? actor.items.get(deal.remove.itemId) : null;
        if (deal.remove && !giving?.isOfType?.('physical')) throw new Error('Этой вещи у персонажа уже нет');
        let removed: Json | null = null;
        const { undo } = await this.#tracked(async () => {
          if (pay > 0 && !(await actor.inventory.removeCoins(deal.pay, { byValue: true }))) throw new Error('Не хватает денег');
          if (giving && deal.remove) {
            const count = Math.min(Math.max(1, Math.trunc(deal.remove.quantity)), Number(giving.quantity) || 1);
            removed = looseCopy(giving.toObject(), count);
            if (count >= (Number(giving.quantity) || 1)) await giving.delete();
            else await giving.update({ 'system.quantity': giving.quantity - count });
          }
          for (const source of deal.add ?? []) await actor.inventory.add(looseCopy(source, Number((source['system'] as Json | undefined)?.['quantity'] ?? 1) || 1), { stack: true });
          if (deal.addCoins && coinCopper(deal.addCoins) > 0) await actor.inventory.addCoins(deal.addCoins);
        });
        return { ok: true, undo, removed };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Запись библиотеки (вещь) для добычи и торговца: данные без номера. null — нет такой вещи. */
  librarySource(uuid: string): Json | null {
    const document: Any = fromUuidSync(uuid);
    if (!document || document.documentName !== 'Item' || !document.isOfType?.('physical')) return null;
    const source = document.toObject();
    delete source._id;
    source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    return source;
  }

  /** Готовый эффект для кнопки ◎ в заголовке карточки черты или действия. */
  actionEffectForItem(actorId: string, itemId: string): { itemId: string; uuid: string | null; name: string } | null {
    const actor = this.#actor(actorId);
    const item = actor.items.get(itemId);
    if (!item || !['action', 'feat'].includes(String(item.type))) return null;
    const res = resolveActionEffect(actor, item);
    if (!res) return null;
    return {
      itemId,
      uuid: res.kind === 'compendium' && res.compendiumEffects?.length === 1 ? res.compendiumEffects[0]!.uuid : null,
      name: res.label,
    };
  }

  /** Контекст актёра и предмета для раскрытия формул (@actor.level, атрибуты, КС класса, флаги) в карточке. */
  formulaContext(actorId: string, itemId?: string | null): FormulaContext {
    const actor = this.#actor(actorId);
    const item: Any = itemId ? (actor.items.get(itemId) ?? null) : null;
    const level = Math.max(1, Math.trunc(Number(actor.level ?? actor.system?.details?.level?.value ?? 1) || 1));

    const abilities: Record<string, number> = {};
    for (const ab of ['str', 'dex', 'con', 'int', 'wis', 'cha']) {
      const mod = actor.abilities?.[ab]?.mod ?? actor.system?.abilities?.[ab]?.mod;
      if (typeof mod === 'number' && Number.isFinite(mod)) abilities[ab] = mod;
    }

    const skillRanks: Record<string, number> = {};
    for (const [slug, stat] of Object.entries((actor.skills ?? actor.system?.skills ?? {}) as Record<string, Any>)) {
      const rank = stat?.rank;
      if (typeof rank === 'number' && Number.isFinite(rank)) skillRanks[slug] = rank;
    }

    const dcs: Record<string, number> = {};
    const setDc = (key: string, val: unknown): void => {
      if (typeof val === 'number' && Number.isFinite(val) && val > 0 && !(key in dcs)) dcs[key] = Math.trunc(val);
    };
    const classDcObj = actor.classDC ?? actor.system?.attributes?.classDC;
    if (classDcObj) {
      setDc('class', classDcObj.dc?.value ?? classDcObj.value);
      if (typeof classDcObj.slug === 'string' && classDcObj.slug) setDc(classDcObj.slug, classDcObj.dc?.value ?? classDcObj.value);
    }
    if (actor.class?.slug) {
      const clsStat = actor.getStatistic?.(actor.class.slug);
      setDc(String(actor.class.slug), clsStat?.dc?.value ?? classDcObj?.dc?.value ?? classDcObj?.value);
    }
    for (const [slug, stat] of Object.entries((actor.classDCs ?? {}) as Record<string, Any>)) {
      setDc(slug, stat?.dc?.value ?? stat?.value);
    }
    const spellDcVal = actor.system?.attributes?.spellDC?.value ?? actor.spellcasting?.contents?.[0]?.statistic?.dc?.value;
    setDc('spell', spellDcVal);
    const classOrSpellVal = actor.system?.attributes?.classOrSpellDC?.value ?? Math.max(dcs['class'] ?? 0, dcs['spell'] ?? 0);
    if (classOrSpellVal > 0) setDc('class-spell', classOrSpellVal);
    for (const save of ['fortitude', 'reflex', 'will']) {
      setDc(save, actor.saves?.[save]?.dc?.value ?? actor.getStatistic?.(save)?.dc?.value);
    }
    setDc('perception', actor.perception?.dc?.value ?? actor.getStatistic?.('perception')?.dc?.value);
    setDc('ac', actor.armorClass?.value ?? actor.system?.attributes?.ac?.value);
    for (const [slug, stat] of Object.entries((actor.skills ?? {}) as Record<string, Any>)) {
      setDc(slug, stat?.dc?.value);
    }

    const flags: Record<string, string | number> = {};
    const sysFlags = actor.flags?.system ?? actor.flags?.pf2e ?? {};
    const thermal = sysFlags?.kineticist?.thermalNimbus;
    if (typeof thermal === 'string' && thermal) flags['thermalNimbus'] = thermal;
    const explode = sysFlags?.inventor?.explode ?? actor.flags?.pf2e?.inventor?.explode;
    if (typeof explode === 'string' && explode) flags['inventor.explode'] = explode;
    const realm = sysFlags?.realmDamage;
    if (typeof realm === 'string' && realm) flags['realmDamage'] = realm;
    const elemHeart = sysFlags?.elementalHeartDwarf?.damageType;
    if (typeof elemHeart === 'string' && elemHeart) flags['elementalHeartDwarf.damageType'] = elemHeart;
    const dragonDmg = sysFlags?.barbarian?.instinct?.dragon?.damageType ?? sysFlags?.dragonDisciple?.energyType;
    if (typeof dragonDmg === 'string' && dragonDmg) flags['damageType'] = dragonDmg;
    const elemInstinct = sysFlags?.elementalInstinctDamage;
    if (typeof elemInstinct === 'string' && elemInstinct) flags['elementalInstinctDamage'] = elemInstinct;
    const itemSelections = item?.flags?.system?.rulesSelections ?? item?.flags?.pf2e?.rulesSelections;
    if (itemSelections && typeof itemSelections === 'object') {
      for (const [k, v] of Object.entries(itemSelections)) {
        if (typeof v === 'string' || typeof v === 'number') flags[k] = v;
      }
    }

    const masterLink = companionLinkOf(actor);
    const master = (masterLink?.masterId ? this.#actors().get(masterLink.masterId) : null) ?? actor.master ?? null;
    const masterLevel = master ? Math.max(1, Math.trunc(Number(master.level ?? 1) || 1)) : null;
    const masterClassOrSpellDc = master
      ? (Number(master.system?.attributes?.classOrSpellDC?.value ?? master.classDC?.dc?.value ?? master.system?.attributes?.spellDC?.value) || null)
      : null;

    const rawItemLvl = item?.level ?? item?.system?.level?.value;
    const itemLevel = typeof rawItemLvl === 'number' && Number.isFinite(rawItemLvl) ? rawItemLvl : null;
    const badgeVal = typeof item?.badge?.value === 'number' ? item.badge.value : typeof item?.system?.badge?.value === 'number' ? item.system.badge.value : null;
    const focusMax = typeof actor.system?.resources?.focus?.max === 'number' ? actor.system.resources.focus.max : null;
    const itemDamageDice = typeof item?.system?.damage?.dice === 'number' ? item.system.damage.dice : null;
    const itemDamageType = typeof item?.system?.damage?.damageType === 'string' ? item.system.damage.damageType : null;
    const originActorUuid = item?.system?.context?.origin?.actor;
    const originActor = typeof originActorUuid === 'string' ? fromUuidSync(originActorUuid) : null;
    const originLevel = originActor && typeof originActor.level === 'number' ? originActor.level : level;

    return {
      level,
      fromActor: true,
      itemLevel,
      abilities,
      skillRanks,
      dcs,
      flags,
      badgeValue: badgeVal,
      focusMax,
      masterLevel,
      masterClassOrSpellDc,
      itemDamageDice,
      itemDamageType,
      originLevel,
    };
  }

  item(actorId: string, itemId: string): Json | null {
    const actor = this.#actor(actorId);
    let item: Any = actor.items.get(itemId);
    if (!item) {
      item =
        actor.conditions?.get?.(itemId) ??
        actor.conditions?.active?.find?.((c: Any) => c.id === itemId || c.slug === itemId) ??
        null;
      if (!item) {
        try {
          item = G.game.pf2e?.ConditionManager?.getCondition?.(itemId) ?? null;
        } catch {
          item = null;
        }
      }
    }
    if (!item) return null;
    if (!item.isOfType?.('physical')) return item.toObject();
    const data = item.toObject(false);
    data.flags = { ...(data.flags ?? {}), lodge: { ...(data.flags?.lodge ?? {}), card: physicalCardFacts(item) } };
    return data;
  }

  // --- Очередь и журнал ---

  /** Выполняет действие строго после предыдущих. */
  #serial<T>(action: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(action);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  /** Запоминает прежний вид документа перед его изменением (если идёт запись для журнала). */
  #capture(parent: Any, info: Any): void {
    this.#changes++;
    const tx = this.#tx;
    if (!tx) return;
    const roots: Any[] = parent ? [parent] : (info?.documents ?? []);
    for (let root of roots) {
      while (root?.parent) root = root.parent;
      if (!root || !KINDS.has(root.documentName) || !root.id) continue;
      const key = `${root.documentName}:${root.id}`;
      if (tx.captured.has(key)) continue;
      const collection = root.documentName === 'Actor' ? this.#actors() : this.#combats();
      // Документ, которого ещё нет в наборе, только создаётся: его «прежний вид» — пусто.
      tx.captured.set(key, { documentName: root.documentName, id: root.id, before: info?.created || collection.get(root.id) !== root ? null : root.toObject() });
    }
  }

  /** Система доделывает часть работы уже после ответа (снимает истёкшие эффекты и т. п.): ждём тишины. */
  async #settle(): Promise<void> {
    for (let index = 0; index < 30; index++) {
      const before = this.#changes;
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (this.#changes === before) return;
    }
  }

  /** Выполняет действие с записью для журнала: возвращает результат и как его отменить. */
  async #tracked<T>(action: () => Promise<T>): Promise<{ value: T; undo: UndoRecord | null }> {
    if (this.#tx) return { value: await action(), undo: null };
    const tx: Transaction = { captured: new Map(), worldTime: this.worldTime };
    this.#tx = tx;
    try {
      const value = await action();
      await this.#settle();
      return { value, undo: this.#finish(tx) };
    } catch (error) {
      await this.#settle();
      const undo = this.#finish(tx);
      throw Object.assign(error instanceof Error ? error : new Error(String(error)), { undo });
    } finally {
      this.#tx = null;
    }
  }

  #finish(tx: Transaction): UndoRecord | null {
    const docs: DocumentChange[] = [];
    for (const entry of tx.captured.values()) {
      const collection = entry.documentName === 'Actor' ? this.#actors() : this.#combats();
      const after = collection.get(entry.id)?.toObject() ?? null;
      const change = diffDocument(entry.documentName, entry.before, after);
      if (change) docs.push(change);
    }
    const worldTime = this.worldTime !== tx.worldTime ? { before: tx.worldTime, after: this.worldTime } : null;
    if (worldTime) this.#host.onWorldTimeChanged?.(this.worldTime);
    return docs.length || worldTime ? { docs, worldTime } : null;
  }

  /** Короткое описание того, что изменило событие: для строки журнала. */
  describe(undo: UndoRecord | null | undefined): { name: string; changes: string[] }[] {
    if (!undo) return [];
    return undo.docs.map((change) => ({ name: change.name, changes: describeChange(change) })).filter((entry) => entry.changes.length > 0);
  }

  /**
   * Отменяет событие. Полям, которые с тех пор поменяли другие события, оставляет их нынешние значения
   * (conflicts — сколько таких было).
   */
  undo(record: UndoRecord): Promise<{ ok: boolean; error?: string; conflicts: number }> {
    return this.#serial(() => this.#restore(record));
  }

  async #restore(record: UndoRecord): Promise<{ ok: boolean; error?: string; conflicts: number }> {
      try {
        let conflicts = 0;
        for (const change of [...record.docs].reverse()) {
          const collection = change.documentName === 'Actor' ? this.#actors() : this.#combats();
          const current = collection.get(change.id);
          if (change.created) {
            if (!current) continue;
            // Созданное событием потом меняли (во встречу добавили участников) — не удаляем, это пропуск.
            if (change.createdHash && documentHash(current.toObject()) !== change.createdHash) {
              conflicts++;
              continue;
            }
            await this.#drop(change.documentName, change.id);
            continue;
          }
          if (change.removed) {
            if (!current) this.#put(change.documentName, change.removed);
            else conflicts++;
            continue;
          }
          if (!current) {
            conflicts++;
            continue;
          }
          const reverted = revertDocument(current.toObject(), change);
          conflicts += reverted.conflicts;
          this.#put(change.documentName, reverted.source);
        }
        if (record.worldTime && this.worldTime === record.worldTime.after) {
          this.world.game.time.worldTime = record.worldTime.before;
          this.#host.onWorldTimeChanged?.(record.worldTime.before);
          for (const actor of this.#actors().contents) actor.reset();
        }
        // Отменили ауру (или вернули её): система пересчитывает, кого она накрывает, — эффекты от исчезнувшей
        // ауры снимаются и с тех, кто получил их уже после события (вышел из зоны и вернулся).
        const scene = canvasState.scene;
        if (scene && record.docs.some((change) => change.documentName === 'Actor')) {
          scene.reset();
          await this.#settleAuras();
        }
        return { ok: true, conflicts };
      } catch (error) {
        Hooks.onError('Engine.undo', error);
        return { ok: false, error: (error as Error).message, conflicts: 0 };
      }
  }

  /** Ставит документ на место целиком (отмена): без событий системы, будто его так и загрузили. */
  #put(documentName: 'Actor' | 'Combat', source: Json): void {
    const id = String(source['_id']);
    if (documentName === 'Actor') {
      this.#forgetEffects(this.#actors().get(id));
      const Actor = this.world.CONFIG.Actor.documentClass;
      this.#actors().set(id, new Actor(structuredClone(source), { strict: false }));
      this.#host.onActorChanged?.(id);
    } else {
      const Combat = this.world.CONFIG.Combat.documentClass;
      const combat = new Combat(structuredClone(source), { strict: false });
      combat.setupTurns?.();
      this.#combats().set(id, combat);
      combat.resetActors?.();
      this.#host.onCombatChanged?.(id);
    }
  }

  async #drop(documentName: 'Actor' | 'Combat', id: string): Promise<void> {
    if (documentName === 'Actor') {
      this.#forgetEffects(this.#actors().get(id));
      for (const scene of this.world.game?.scenes?.contents ?? []) {
        const tokenIds = scene.tokens?.contents?.filter((t: Any) => t.actorId === id).map((t: Any) => t.id) ?? [];
        if (tokenIds.length) await scene.deleteEmbeddedDocuments?.('Token', tokenIds);
      }
      this.#actors().delete(id);
      this.#host.onActorRemoved?.(id);
    } else {
      this.#combats().delete(id);
      this.#host.onCombatRemoved?.(id);
    }
  }

  #forgetEffects(actor: Any): void {
    const tracker = G.game.pf2e?.effectTracker;
    if (!actor || !tracker) return;
    for (const effect of actor.itemTypes?.effect ?? []) tracker.unregister(effect);
  }

  async #revertUndoInline(record: UndoRecord): Promise<void> {
    for (const change of [...record.docs].reverse()) {
      const collection = change.documentName === 'Actor' ? this.#actors() : this.#combats();
      const current = collection.get(change.id);
      if (change.created) {
        if (current) await this.#drop(change.documentName, change.id);
        continue;
      }
      if (change.removed) {
        if (!current) this.#put(change.documentName, change.removed);
        continue;
      }
      if (!current) continue;
      const reverted = revertDocument(current.toObject(), change);
      this.#put(change.documentName, reverted.source);
    }
  }

  // --- Команды ---

  command(actorId: string, command: EngineCommand, options: { interactive?: boolean; input?: RollInput | null; unstableDie?: number } = {}): Promise<CommandResult> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const beforeChoiceUndo = this.#choiceCancelled;
        this.#choiceCancelled = false;
        const { value: meta, undo } = await this.#tracked(() => this.#run(actor, command, options));
        if (this.#choiceCancelled) {
          this.#choiceCancelled = beforeChoiceUndo;
          if (undo) {
            await this.#revertUndoInline(undo);
          }
          return { ok: false, cancelled: true, canceled: true, undo: null };
        }
        this.#choiceCancelled = beforeChoiceUndo;
        if (meta?.cancelled) {
          return { ok: false, cancelled: true, canceled: true, undo: null };
        }
        if (actor.type === 'character' && !companionLinkOf(actor)) this.#resetFamiliarsOf(actor.id);
        return {
          ok: true,
          undo,
          ...(meta?.note ? { note: meta.note } : {}),
          ...(meta?.rollResult ? { rollResult: meta.rollResult } : {}),
          ...(meta?.craftPending ? { craftPending: meta.craftPending } : {}),
          ...(meta?.sustainSavePrompt ? { sustainSavePrompt: meta.sustainSavePrompt } : {}),
        };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  async #run(actor: Any, command: EngineCommand, options: { interactive?: boolean; input?: RollInput | null; unstableDie?: number } = {}): Promise<void | { cancelled?: boolean; note?: string | null; rollResult?: RollResult | null; craftPending?: CraftPendingInfo; sustainSavePrompt?: CommandResult['sustainSavePrompt'] }> {
    const item = (id: string): Any => {
      const found = actor.items.get(id);
      if (!found) throw new Error('Этого предмета у актёра уже нет');
      return found;
    };
    switch (command.type) {
      case 'hp': {
        const hp = actor.system.attributes.hp;
        if (!hp) throw new Error('У этого актёра нет очков здоровья');
        const changes: Json = {};
        if (typeof command.temp === 'number') changes['system.attributes.hp.temp'] = Math.max(0, Math.trunc(command.temp));
        // Урон вручную («−5») по правилам снимает сначала временные ОЗ, потом обычные.
        let delta = command.delta ?? 0;
        const temp = Number(hp.temp) || 0;
        if (delta < 0 && typeof command.temp !== 'number' && typeof command.value !== 'number' && temp > 0) {
          const absorbed = Math.min(temp, -Math.trunc(delta));
          changes['system.attributes.hp.temp'] = temp - absorbed;
          delta += absorbed;
        }
        if (typeof command.value === 'number' || typeof command.delta === 'number') {
          const next = typeof command.value === 'number' ? command.value : hp.value + delta;
          changes['system.attributes.hp.value'] = Math.max(0, Math.min(hp.max, Math.trunc(next)));
        }
        const before = { value: Number(hp.value) || 0, temp: Number(hp.temp) || 0 };
        await actor.update(changes);
        // Здоровье персонажа вручную до 0 — «При смерти», с 0 выше — снято , как от урона и лечения.
        const after = actor.system.attributes.hp;
        const lost = before.value + before.temp - ((Number(after?.value) || 0) + (Number(after?.temp) || 0));
        await updateDying(actor, before.value, Number(after?.value) || 0, Math.abs(lost), {
          critical: false,
          nonlethal: false,
          heal: lost < 0,
          dropHeld: Boolean(this.options.shouldDropHeldOnUnconscious?.(actor.id)),
        });
        if (actor.type !== 'character' && before.value > 0 && (Number(after?.value) || 0) <= 0 && lost > 0) {
          await handleFallingUnconscious(actor, false);
        }
        await syncEidolonHp(this.#actors().contents, actor);
        await this.#removeDeadEnemyFromCombats(actor);
        return;
      }
      case 'counter': {
        if (command.name === 'heroPoints') {
          const max = Math.max(1, Number(actor.system?.resources?.heroPoints?.max ?? 3) || 3);
          const nextVal = Math.max(0, Math.min(max, Math.trunc(command.value)));
          const curPerm = Math.max(0, Math.trunc(Number(actor.flags?.lodge?.heroPointsPermanent ?? 0) || 0));
          const nextPerm = command.permanent !== undefined ? Math.max(0, Math.min(nextVal, Math.trunc(command.permanent))) : Math.min(curPerm, nextVal);
          await actor.update({
            'system.resources.heroPoints.value': nextVal,
            'flags.lodge.heroPointsPermanent': nextPerm,
          });
          return;
        }
        const paths = { focus: 'system.resources.focus.value', xp: 'system.details.xp.value' } as const;
        await actor.update({ [paths[command.name]]: Math.max(0, Math.trunc(command.value)) });
        return;
      }
      case 'condition': {
        const wasUnconscious = Boolean(actor.hasCondition?.('unconscious') || (actor.getCondition?.('dying')?.value ?? 0) > 0);
        if ((command.action === 'increase' || command.action === 'set') && command.duration && command.duration.unit !== 'unlimited') {
          await applyTimedCondition(actor, command.slug, command.value ?? null, command.duration);
          if ((command.slug === 'unconscious' || command.slug === 'dying') && !wasUnconscious) {
            const nowUnconscious = Boolean(actor.hasCondition?.('unconscious') || (actor.getCondition?.('dying')?.value ?? 0) > 0);
            if (nowUnconscious) await handleFallingUnconscious(actor, Boolean(this.options.shouldDropHeldOnUnconscious?.(actor.id)));
          }
          return;
        }
        if (command.action === 'increase') await actor.increaseCondition(command.slug, typeof command.value === 'number' ? { value: command.value } : {});
        else if (command.action === 'decrease') await actor.decreaseCondition(command.slug);
        else if (command.action === 'remove') await actor.decreaseCondition(command.slug, { forceRemove: true });
        else if (command.action === 'toggle') await actor.toggleCondition(command.slug);
        else {
          const value = Math.max(0, Math.trunc(command.value ?? 0));
          if (value === 0) await actor.decreaseCondition(command.slug, { forceRemove: true });
          else {
            const existing = actor.getCondition(command.slug);
            if (existing) await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, value);
            else await actor.increaseCondition(command.slug, { value });
          }
        }
        // «При смерти» по правилам значит 0 здоровья (случайное нажатие откатывается журналом).
        if (command.slug === 'dying' && (actor.getCondition('dying')?.value ?? 0) > 0 && (actor.system.attributes.hp?.value ?? 0) > 0) {
          await actor.update({ 'system.attributes.hp.value': 0 });
        }
        if ((command.slug === 'unconscious' || command.slug === 'dying') && !wasUnconscious) {
          const nowUnconscious = Boolean(actor.hasCondition?.('unconscious') || (actor.getCondition?.('dying')?.value ?? 0) > 0);
          if (nowUnconscious) {
            await handleFallingUnconscious(actor, Boolean(this.options.shouldDropHeldOnUnconscious?.(actor.id)));
          }
        }
        if (command.slug === 'persistent-damage') {
          await cleanupOrphanPersistentEffects(actor);
        }
        return;
      }
      case 'carry': {
        const target = item(command.itemId);
        if(target.flags?.lodge?.gearHost)throw new Error('Сначала открепите предмет');
        if (command.carry === 'stowed') {
          const container = command.containerId ? actor.items.get(command.containerId) : actor.itemTypes.backpack?.[0];
          if (!container) throw new Error('Убрать некуда: у актёра нет сумки или рюкзака');
          if (isSpellheart(target) && affixedTargetId(target)) {
            await target.update({ 'flags.lodge.-=affixedTo': null });
          }
          const stowedId = String(target.id);
          const staleLights = (actor.itemTypes?.effect ?? []).filter((e: Any) => e.flags?.lodge?.lightItemId === stowedId);
          for (const e of staleLights) {
            const opt = e.flags?.lodge?.lightToggleOption;
            const dom = e.flags?.lodge?.lightToggleDomain ?? 'all';
            if (typeof opt === 'string' && opt) await actor.toggleRollOption?.(String(dom), opt, stowedId, false);
          }
          if (staleLights.length) await actor.deleteEmbeddedDocuments('Item', staleLights.map((e: Any) => String(e.id)));
          await actor.stowOrUnstow(target, container);
          await reconcileConjuredEquipment(actor);
          await reconcileSpellheartArmorEffects(actor);
          return;
        }
        if (command.carry === 'held') {
          // Рук две: занять больше нельзя . Предметы со «свободной рукой» не занимают обычные руки (до 1 на руку).
          const freeHand = isFreeHandItem(target);
          const hands = freeHand ? 1 : Math.max(1, Math.min(HANDS, Math.trunc(command.hands ?? 1)));
          const busy = handsBusy(actor.inventory?.contents ?? [], target);
          if (freeHand) {
            if (busy.freeHandUsed + hands > HANDS) {
              throw new Error(`Обе руки уже заняты предметами со «свободной рукой»: ${busy.freeHandItems.join(', ')}.`);
            }
          } else if (busy.used + hands > HANDS) {
            throw new Error(`Руки заняты: ${busy.items.join(', ')}. Сначала освободи руку.`);
          }
        }
        if (target.isInContainer) await actor.stowOrUnstow(target);
        if (isSpellheart(target) && affixedTargetId(target)) {
          await target.update({ 'flags.lodge.-=affixedTo': null });
        }
        if (command.carry === 'dropped') {
          const droppedId = String(target.id);
          const staleLights = (actor.itemTypes?.effect ?? []).filter((e: Any) => e.flags?.lodge?.lightItemId === droppedId);
          for (const e of staleLights) {
            const opt = e.flags?.lodge?.lightToggleOption;
            const dom = e.flags?.lodge?.lightToggleDomain ?? 'all';
            if (typeof opt === 'string' && opt) await actor.toggleRollOption?.(String(dom), opt, droppedId, false);
          }
          if (staleLights.length) await actor.deleteEmbeddedDocuments('Item', staleLights.map((e: Any) => String(e.id)));
        }
        const previous=actor.items.get(command.itemId);
        await actor.changeCarryType(previous, { carryType: command.carry, handsHeld: command.hands ?? (command.carry === 'held' ? 1 : 0), inSlot: command.inSlot ?? false });
        if(command.carry!=='held'){
          const forms=actor.itemTypes.effect.filter((e:Any)=>e.slug==='lodge-fanged'&&e.system.context?.origin?.item===previous?.uuid);
          if(forms.length)await actor.deleteEmbeddedDocuments('Item',forms.map((e:Any)=>e.id));
        }
        await reconcileConjuredEquipment(actor);
        await reconcileSpellheartArmorEffects(actor);
        await cleanupOrphanPersistentEffects(actor);
        return;
      }
      case 'invest':
        await actor.toggleInvested(command.itemId);
        return;
      case 'identify': {
        const target = item(command.itemId);
        if (!target.setIdentificationStatus) throw new Error('Эту вещь нельзя опознать');
        await target.setIdentificationStatus(command.value ? 'identified' : 'unidentified');
        await reconcileSpellheartArmorEffects(actor);
        return;
      }
      case 'quantity': {
        const target = item(command.itemId);
        await target.update({ 'system.quantity': Math.max(0, Math.trunc(command.value)) });
        return;
      }
      case 'split': {
        // Стопку можно разделить : отделённые лежат отдельной строкой «при себе»
        // (или в той же сумке), их можно взять в руку отдельно от остальных.
        const target = item(command.itemId);
        const quantity = Math.trunc(Number(target.system?.quantity ?? 1));
        if (quantity < 2) throw new Error('Делить нечего: предмет один');
        const count = Math.max(1, Math.min(quantity - 1, Math.trunc(command.count ?? 1)));
        const source = target.toObject();
        delete source._id;
        const stowed = Boolean(target.system?.containerId);
        source.system = { ...(source.system ?? {}), quantity: count, equipped: { ...(source.system?.equipped ?? {}), carryType: stowed ? 'stowed' : 'worn', handsHeld: 0, inSlot: false } };
        await target.update({ 'system.quantity': quantity - count });
        await actor.createEmbeddedDocuments('Item', [source]);
        return;
      }
      case 'addItem': {
        const document = fromUuidSync(command.uuid);
        if (!document || document.documentName !== 'Item') throw new Error('В библиотеке нет такой записи');
        if (command.spellUuid) {
          const spell = fromUuidSync(command.spellUuid);
          if (!spell || spell.type !== 'spell') throw new Error('В библиотеке нет такого заклинания');
          const embedded = embedSpellIntoItem(document, spell, command.spellUuid);
          await actor.createEmbeddedDocuments('Item', [embedded]);
          return;
        }
        const source = document.toObject();
        delete source._id;
        if (source.type === 'effect' && command.duration) applyDuration(source, command.duration);
        if (document.isOfType?.('physical') && actor.inventory?.add) await actor.inventory.add(document, { stack: true });
        else await actor.createEmbeddedDocuments('Item', [source]);
        return;
      }
      case 'applyEffect': {
        let document = fromUuidSync(command.uuid);
        if (!document) {
          const actorItemMatch = /^Actor\.([^.]+)\.Item\.([^.]+)$/.exec(command.uuid);
          if (actorItemMatch) {
            document = this.#actors().get(actorItemMatch[1]!)?.items?.get?.(actorItemMatch[2]!) ?? null;
          }
        }
        if (!document || document.documentName !== 'Item' || !['effect', 'condition', 'spell'].includes(document.type)) {
          throw new Error('Это не эффект, не состояние и не заклинание');
        }
        if (document.type === 'condition') {
          const slug = document.slug ?? document.system?.slug;
          if (command.duration && command.duration.unit !== 'unlimited') {
            await applyTimedCondition(actor, slug, command.value ?? null, command.duration);
            return;
          }
          if (typeof command.value === 'number' && command.value > 0) {
            const val = Math.trunc(command.value);
            const existing = actor.getCondition(slug);
            if (existing && typeof existing.value === 'number') {
              const next = Math.max(existing.value, val);
              if (next !== existing.value) await G.game.pf2e.ConditionManager.updateConditionValue(existing.id, actor, next);
            } else if (!existing) {
              await actor.increaseCondition(slug, { value: val });
            }
          } else {
            await actor.increaseCondition(slug);
          }
          return;
        }
        // Если передано само заклинание (например, с палочки, свитка или из карточки заклинания):
        // используем единый каркас механик (мульти-выбор обликов/эффектов, выборы стихий/режимов,
        // призванные щиты, синтетические правила, временные ОЗ и Incarnate).
        if (document.type === 'spell') {
          const spellDoc = document;
          const descHtml = String(spellDoc.system?.description?.value ?? '');
          const origin = command.originId ? this.#actors().get(command.originId) : actor;
          const baseRank = Math.max(1, Number(spellDoc.system?.level?.value ?? spellDoc.rank ?? 1) || 1);
          const effectiveRank = typeof command.rank === 'number' && command.rank > 0 ? Math.min(10, Math.max(baseRank, Math.trunc(command.rank))) : baseRank;
          const mech = resolveSpellMechanics(spellDoc, effectiveRank);
          const parsed = parseSpellEffectDuration(spellDoc.system?.duration);
          const effectiveDuration: EffectDuration = command.duration ?? parsed?.duration ?? { value: -1, unit: 'unlimited' };

          // 1. Призванные заклинанием щиты (bone-shield, shielded-arm и аналоги)
          if (mech.directEffects.conjuredShield) {
            await applyConjuredShieldSpell(actor, spellDoc, effectiveRank);
            return;
          }

          // 2. Явные выборы стихии/защиты перед применением (напр. environmental-endurance на 2-м ранге)
          let chosenOptionSynth: SyntheticSpellEffectSpec | null = null;
          let chosenOptionEffectUuid: string | null = null;
          if (mech.choices.length && this.#host.ask) {
            for (const choice of mech.choices) {
              const idx = await this.#host.ask({
                title: String(spellDoc.name ?? choice.prompt),
                prompt: choice.prompt,
                item: String(spellDoc.name ?? ''),
                choices: choice.options.map((opt) => ({ label: opt.label, img: typeof spellDoc.img === 'string' ? spellDoc.img : null })),
                allowNone: false,
              });
              if (idx === null || idx === undefined) throw new Error('Наложение эффекта отменено');
              const picked = choice.options[idx] ?? choice.options[0]!;
              if (picked.effectUuid) chosenOptionEffectUuid = picked.effectUuid;
              if (picked.syntheticEffect) chosenOptionSynth = picked.syntheticEffect;
            }
          } else if (mech.choices.length) {
            const picked = mech.choices[0]!.options[0];
            if (picked?.effectUuid) chosenOptionEffectUuid = picked.effectUuid;
            if (picked?.syntheticEffect) chosenOptionSynth = picked.syntheticEffect;
          }

          // 3. Собираем все готовые эффекты из каркаса / описания заклинания
          const candidateUuids: string[] = [];
          if (chosenOptionEffectUuid) {
            candidateUuids.push(chosenOptionEffectUuid);
          } else {
            for (const u of mech.directEffects.effectUuids) {
              const candidate = fromUuidSync(u);
              if (candidate && candidate.documentName === 'Item' && candidate.type === 'effect') {
                if (!candidateUuids.includes(u)) candidateUuids.push(u);
              }
            }
            if (!candidateUuids.length) {
              for (const match of descHtml.matchAll(/@UUID\[([^\]]+)\]/g)) {
                const candidate = fromUuidSync(match[1]!);
                if (candidate && candidate.documentName === 'Item' && candidate.type === 'effect') {
                  if (!candidateUuids.includes(match[1]!)) candidateUuids.push(match[1]!);
                }
              }
            }
          }

          if (candidateUuids.length > 1) {
            const nonImmunity = candidateUuids.filter((u) => {
              const d = fromUuidSync(u);
              const slugAndName = `${String(d?.slug ?? d?.system?.slug ?? '')} ${String(d?.name ?? '')}`;
              return !/(?:^|-)immunity$|\bimmunity\b|иммунитет/i.test(slugAndName);
            });
            if (nonImmunity.length > 0) candidateUuids.splice(0, candidateUuids.length, ...nonImmunity);
          }

          let linkedEffect: Any = null;
          if (candidateUuids.length === 1) {
            linkedEffect = fromUuidSync(candidateUuids[0]!);
          } else if (candidateUuids.length > 1) {
            let pickedIdx = 0;
            if (this.#host.ask) {
              const asked = await this.#host.ask({
                title: String(spellDoc.name ?? 'Выберите вариант эффекта'),
                prompt: 'Выберите вариант / форму заклинания:',
                item: String(spellDoc.name ?? ''),
                choices: candidateUuids.map((u) => {
                  const doc = fromUuidSync(u);
                  return {
                    label: String(doc?.name ?? u).replace(/^(?:Эффект заклинания|Spell Effect):\s*/i, ''),
                    img: typeof doc?.img === 'string' ? doc.img : (typeof spellDoc.img === 'string' ? spellDoc.img : null),
                    uuid: u,
                  };
                }),
                allowNone: false,
              });
              if (asked === null || asked === undefined) throw new Error('Наложение эффекта отменено');
              pickedIdx = asked;
            }
            linkedEffect = fromUuidSync(candidateUuids[pickedIdx] ?? candidateUuids[0]!);
          }

          if (linkedEffect) {
            document = linkedEffect;
          } else {
            const baseSynth = chosenOptionSynth ?? mech.directEffects.syntheticEffect ?? null;
            const rankAdj = baseSynth?.rankAdjust ? baseSynth.rankAdjust(effectiveRank, baseRank) : {};
            const synthName = rankAdj.name ?? baseSynth?.name ?? String(spellDoc.name ?? 'Эффект заклинания');
            const synthExtraHtml = rankAdj.extraHtml ?? baseSynth?.extraHtml ?? '';
            const synthRules = structuredClone(rankAdj.rules ?? baseSynth?.rules ?? []);
            const synthConds = rankAdj.conditions ?? baseSynth?.conditions ?? [];
            const synthDur: EffectDuration = command.duration ?? (baseSynth?.duration as EffectDuration | undefined) ?? effectiveDuration;

            // Условия принадлежат эффекту и снимаются вместе с ним.
            for (const cond of synthConds) {
              const ref = G.game?.pf2e?.ConditionManager?.getCondition?.(cond.slug);
              if (ref?.uuid) synthRules.push({ key: 'GrantItem', uuid: ref.uuid, onDeleteActions: { granter: 'cascade' } });
            }
            const temp = mech.directEffects.tempHp;
            if (temp && (temp.target === 'targets' || origin === actor)) {
              synthRules.push({ key: 'TempHP', value: evalRankExpr(temp.formula, effectiveRank, baseRank) });
            }
            const syntheticSource: Any = {
              type: 'effect',
              name: synthName,
              img: typeof spellDoc.img === 'string' ? spellDoc.img : 'icons/magic/defensive/shield-barrier-glowing-blue.webp',
              system: {
                slug: `lodge-spell-${mech.slug || spellDoc.id}`,
                level: { value: effectiveRank },
                description: { value: `${synthExtraHtml}${descHtml}` },
                duration: {
                  value: -1,
                  unit: 'unlimited',
                  expiry: null,
                  sustained: Boolean(parsed?.sustained || synthDur.untilDailyPrep === false && parsed?.sustained),
                },
                rules: synthRules,
                tokenIcon: { show: true },
                ...(origin
                  ? {
                      context: {
                        origin: { actor: origin.uuid, token: null, item: spellDoc.uuid, spellcasting: null, rollOptions: [] },
                        target: { actor: actor.uuid, token: null },
                        roll: null,
                      },
                    }
                  : {}),
              },
              flags: {
                lodge: {
                  fromSpellUuid: spellDoc.uuid,
                  ...(synthDur.untilDailyPrep ? { untilDailyPrep: true } : {}),
                  ...(baseSynth?.isStance ? { isStance: true } : {}),
                },
              },
            };
            applyDuration(syntheticSource, command.duration ?? temp?.duration ?? synthDur);
            if (parsed?.sustained && syntheticSource.system?.duration) {
              syntheticSource.system.duration.sustained = true;
            }
            const before = effectIds(actor);
            const created = await actor.createEmbeddedDocuments('Item', [syntheticSource]);
            await replaceRepeatedEffects(actor, before);
            if (origin === actor && created?.[0]?.id && (mech.sustained || mech.expandingAura || mech.incarnate || mech.recurring.length)) {
              await this.#registerSpellSustained(actor, spellDoc, effectiveRank, String(created[0].id));
            }
            return;
          }
        }
        // Без заклинателя эффект — «от себя»: так аура эффекта («Благословение») раздаёт его союзникам.
        const origin = command.originId ? this.#actors().get(command.originId) : actor;
        // Заклинание, из которого эффект: названное или заклинание заклинателя со ссылкой на этот эффект.
        const named = command.spellId ? origin?.items?.get(command.spellId) : null;
        const spell = named?.type === 'spell' ? named : origin ? this.#spellLinking(origin, document.uuid) : null;
        // Ранг эффекта: ранг, на котором заклинание открыто; иначе — его ранг у заклинателя
        // (чары и фокус — усиленные до половины уровня). От ранга зависят правила эффекта: твёрдость «Стеклянного щита».
        const rank = typeof command.rank === 'number' && command.rank > 0 ? Math.min(10, Math.trunc(command.rank)) : spell ? Math.max(1, Number(spell.rank ?? spell.baseRank ?? 1) || 1) : null;
        // Аура заклинания по правилам (признак «аура») на себя на карте: союзники в зоне получают эффект тоже.
        const auraSpell = origin === actor && !(document.system?.rules ?? []).some((rule: Any) => rule?.key === 'Aura') && canvasState.scene?.tokens?.some?.((token: Any) => token.actorId === actor.id) ? this.#emanationSpellOf(actor, document.uuid) : null;
        const auraKind = auraSpell ? spellAreaKind(auraSpell, document) : null;
        if (auraSpell && auraKind?.kind === 'aura' && auraKind.side !== 'self') {
          await this.#spellAura(actor, auraSpell, document, rank ?? Math.max(1, Number(auraSpell.rank ?? 1) || 1), auraKind.side, command.duration ?? null);
          if (auraSpell.id) {
            const auraEff = (actor.itemTypes?.effect ?? []).find((e: Any) => e.flags?.lodge?.spellAura?.spell === String(auraSpell.sourceId ?? auraSpell.slug ?? auraSpell.uuid));
            await this.#registerSpellSustained(actor, auraSpell, rank ?? Number(auraSpell.rank ?? 1), auraEff?.id ?? null);
          }
          return;
        }
        const source = document.toObject();
        delete source._id;
        source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
        if (rank !== null) source.system = { ...(source.system ?? {}), level: { value: rank } };
        if (origin) source.system = { ...(source.system ?? {}), context: { origin: { actor: origin.uuid, token: null, item: spell?.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null } };
        if (command.duration) applyDuration(source, command.duration);
        const before = effectIds(actor);
        this.#choiceCancelled = false;
        const created = await actor.createEmbeddedDocuments('Item', [source]);
        if (this.#choiceCancelled) {
          this.#choiceCancelled = false;
          const addedIds = [...effectIds(actor)].filter((id) => !before.has(id));
          if (addedIds.length) await actor.deleteEmbeddedDocuments('Item', addedIds);
          throw new Error('Наложение эффекта отменено');
        }
        await replaceRepeatedEffects(actor, before);
        if (isStanceEffect(document)) {
          const keep = new Set<string>((created ?? []).map((c: Any) => String(c.id)));
          await clearOtherStances(actor, keep);
        }
        if (spell && origin && isCompositionSpell(spell)) {
          await clearOtherBardCompositions(origin, this.#actors().contents, spell.uuid ?? spell.slug);
          await origin.update({ 'flags.lodge.activeComposition': String(spell.name) });
          if (created?.[0]?.id) {
            await created[0].update({ 'flags.lodge.isComposition': true, 'flags.lodge.compositionOrigin': origin.id });
          }
        }
        if (spell && origin === actor && created?.[0]?.id) {
          await this.#registerSpellSustained(actor, spell, rank ?? Number(spell.rank ?? 1), String(created[0].id));
        }
        return;
      }
      case 'persistent': {
        const formula = normalizePersistentFormula(command.formula);
        if (!/^[0-9d+\-*() ]+$/i.test(formula)) throw new Error('Формула урона — например, 1d6 или 2d4+1');
        if (!(command.damageType in (G.CONFIG.PF2E.damageTypes ?? {}))) throw new Error('Неизвестный тип урона');
        const base = G.game.pf2e.ConditionManager.getCondition('persistent-damage').toObject();
        const source = G.foundry.utils.mergeObject(base, { system: { persistent: { formula, damageType: command.damageType, dc: Math.max(1, Math.trunc(command.dc ?? 15)) } } });
        await actor.createEmbeddedDocuments('Item', [source]);
        return;
      }
      case 'removeItem': {
        if (command.itemId.startsWith('secret-stealth:')) {
          const statePart = command.itemId.slice('secret-stealth:'.length);
          const filterState = statePart === 'hidden' || statePart === 'undetected' ? (statePart as SecretStealthState) : undefined;
          await clearSecretStealth(actor, filterState ? { state: filterState } : undefined);
          return;
        }
        const target = item(command.itemId);
        const curQty = Math.max(1, Math.trunc(Number(target.system?.quantity ?? target.quantity ?? 1) || 1));
        const removeCount =
          typeof command.count === 'number' && Number.isFinite(command.count)
            ? Math.max(1, Math.trunc(command.count))
            : curQty;
        if (removeCount < curQty && target.system && 'quantity' in target.system) {
          await target.update({ 'system.quantity': curQty - removeCount });
        } else {
          const lightOpt = target.flags?.lodge?.lightToggleOption;
          const lightItemId = target.flags?.lodge?.lightItemId;
          const lightDom = target.flags?.lodge?.lightToggleDomain ?? 'all';
          const deletedId = String(target.id);
          await target.delete();
          if (typeof lightOpt === 'string' && lightOpt && typeof lightItemId === 'string' && lightItemId) {
            await actor.toggleRollOption?.(String(lightDom), lightOpt, lightItemId, false);
          }
          // Если удалили сам светящийся предмет — удаляем парный эффект «Свет: ...».
          const orphanedLightEffects = (actor.itemTypes?.effect ?? [])
            .filter((e: Any) => e.flags?.lodge?.lightItemId === deletedId)
            .map((e: Any) => String(e.id));
          if (orphanedLightEffects.length) {
            await actor.deleteEmbeddedDocuments('Item', orphanedLightEffects);
          }
          // Если удалили доспех/оружие — открепляем привязанное к нему сердце заклинаний.
          for (const other of actor.inventory?.contents ?? []) {
            if(other.flags?.lodge?.gearHost===deletedId)await other.update({'flags.lodge.-=gearHost':null});
            if (isSpellheart(other) && affixedTargetId(other) === deletedId) {
              await other.update({ 'flags.lodge.-=affixedTo': null });
            }
          }
        }
        await reconcileConjuredEquipment(actor);
        await reconcileSpellheartArmorEffects(actor);
        await cleanupOrphanPersistentEffects(actor);
        return;
      }
      case 'toggle': {
        const HUNT_PREY_UUID = 'Compendium.pf2e.feat-effects.Item.MeXyXqWY9qN42bSQ';
        const PANACHE_UUID = 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj';
        const hasEffect = (slug: string, uuid: string): Any[] =>
          (actor.itemTypes?.effect ?? []).filter(
            (e: Any) => e.slug === slug || e.sourceId === uuid || e._stats?.compendiumSource === uuid,
          );
        const ensureEffect = async (slug: string, uuid: string, extraRules: Json[] = []): Promise<void> => {
          if (hasEffect(slug, uuid).length > 0) return;
          const doc = fromUuidSync(uuid);
          if (!doc || doc.documentName !== 'Item') throw new Error(`В библиотеке нет эффекта ${slug}`);
          const src = doc.toObject();
          delete src._id;
          src._stats = { ...(src._stats ?? {}), compendiumSource: uuid };
          if (extraRules.length) {
            src.system = src.system ?? {};
            src.system.rules = [...(Array.isArray(src.system.rules) ? src.system.rules : []), ...extraRules];
          }
          await actor.createEmbeddedDocuments('Item', [src]);
        };
        const removeEffect = async (slug: string, uuid: string): Promise<void> => {
          const ids = hasEffect(slug, uuid).map((e: Any) => String(e.id));
          if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
        };
        const findToggle = (option: string): Any | null => {
          for (const dom of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
            for (const t of Object.values(dom) as Any[]) {
              if (t?.option === option) return t;
            }
          }
          return null;
        };

        if (command.domain === 'lodge' && command.option === 'panache') {
          if (command.value) {
            if (hasEffect('effect-panache-temporary', EFFECT_PANACHE_TEMP).length > 0) {
              await removePanacheEffects(actor);
            }
            await ensureEffect('effect-panache', PANACHE_UUID);
          } else {
            await removePanacheEffects(actor);
            const fin = findToggle('finisher');
            if (fin) await actor.toggleRollOption(String(fin.domain), 'finisher', fin.itemId ?? null, false);
          }
          return;
        }
        if (command.option === 'precision-hunters-edge') {
          if (command.value) {
            await actor.update({ 'flags.lodge.manualPrecision': 'on' });
          } else {
            await actor.update({ 'flags.lodge.-=manualPrecision': null });
          }
          // Нативный переключатель PF2e держим выключенным, чтобы ручной режим и автомат управлялись строго через precisionOptionsForStrike.
          await actor.toggleRollOption(command.domain, command.option, command.itemId ?? null, false, command.suboption ?? null);
          return;
        }
        if (command.option === 'finisher' && command.value) {
          if (hasEffect('effect-panache', PANACHE_UUID).length === 0) {
            await ensureEffect('effect-panache', PANACHE_UUID);
          }
        }
        await actor.toggleRollOption(command.domain, command.option, command.itemId ?? null, command.value, command.suboption ?? null);
        return;
      }
      case 'effectValue': {
        const target = item(command.itemId);
        if (command.delta > 0) await target.increase?.();
        else await target.decrease?.();
        return;
      }
      case 'itemHp': {
        const target = item(command.itemId);
        const max = target.system?.hp?.max ?? 0;
        await target.update({ 'system.hp.value': Math.max(0, Math.min(max, Math.trunc(command.value))) });
        return;
      }
      case 'repairShield': {
        const target = item(command.itemId);
        if (target.type !== 'shield') throw new Error('Чинить можно только щиты');
        const max = Number(target.system?.hp?.max ?? 0) || 0;
        const current = Number(target.system?.hp?.value ?? 0) || 0;
        if (current <= 0) throw new Error('Щит уничтожен (0 ОЗ): починить нельзя');
        const next = command.mode === 'full' ? max : Math.max(0, Math.min(max, current + Math.trunc(command.delta ?? 0)));
        await target.update({ 'system.hp.value': next });
        return;
      }
      case 'activateItem': {
        if(command.activationId==='prime')return {note:await gearCommand(actor,{type:'gear',op:'prime',itemId:command.itemId},this.worldTime)};
        const actView = this.getItemActivation(actor.id, command.itemId, command.activationId ?? 'desc-0');
        const allowAlly = Boolean(actView?.allowAllyTarget);
        const allies = allowAlly
          ? this.#actors().contents
              .filter(
                (a: Any) =>
                  a.id === actor.id ||
                  (a.alliance !== 'opposition' &&
                    (a.alliance === 'party' || a.type === 'character' || companionLinkOf(a)?.masterId === actor.id)),
              )
              .sort((a: Any, b: Any) => (a.id === actor.id ? -1 : b.id === actor.id ? 1 : String(a.name).localeCompare(String(b.name), 'ru')))
          : [];
        const rawReceiver = command.targetId ? (this.#actors().get(command.targetId) ?? actor) : actor;
        const receiver = allowAlly
          ? (allies.some((a: Any) => a.id === rawReceiver.id) ? rawReceiver : actor)
          : rawReceiver;
        const recipientOptions = allies.length > 1
          ? allies.map((a: Any) => ({ id: String(a.id), name: a.id === actor.id ? `${a.name} (себя)` : String(a.name) }))
          : null;
        const used = await activateActorItem(
          actor,
          command.itemId,
          command.activationId ?? null,
          this.worldTime,
          async (toActor, uuid, rank, originActor, durationOverride, originItem) => {
            const doc = fromUuidSync(uuid);
            if (!doc || doc.documentName !== 'Item' || !['effect', 'condition'].includes(doc.type)) return null;
            if (doc.type === 'condition') {
              await toActor.increaseCondition(doc.slug ?? doc.system?.slug);
              return String(doc.name);
            }
            const source = doc.toObject();
            delete source._id;
            source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
            if (rank !== null) source.system = { ...(source.system ?? {}), level: { value: rank } };
            if (durationOverride) applyDuration(source, durationOverride as EffectDuration);
            const originRollOptions = originItem && typeof originItem.getRollOptions === 'function' ? originItem.getRollOptions('origin:item') : [];
            source.system = {
              ...(source.system ?? {}),
              context: {
                origin: {
                  actor: originActor.uuid,
                  token: null,
                  item: originItem?.uuid ?? null,
                  spellcasting: null,
                  rollOptions: originRollOptions,
                },
                target: { actor: toActor.uuid, token: null },
                roll: null,
              },
            };
            const hostId=originItem?.flags?.lodge?.gearHost;
            if(hostId && toActor.items.get(hostId)){
              for(const rule of source.system.rules??[]){
                if(rule.key==='ChoiceSet' && rule.choices?.ownedItems && rule.choices.types?.includes(toActor.items.get(hostId).type))rule.selection=hostId;
              }
            }
            const before = effectIds(toActor);
            await toActor.createEmbeddedDocuments('Item', [source]);
            await replaceRepeatedEffects(toActor, before);
            return String(doc.name);
          },
          receiver,
          async (toActor, spec, originActor, originItem) => {
            const before = effectIds(toActor);
            const originRollOptions = originItem && typeof originItem.getRollOptions === 'function' ? originItem.getRollOptions('origin:item') : [];
            const source: Any = {
              type: 'effect',
              name: spec.name,
              img: spec.img ?? 'systems/pf2e/icons/default-icons/effect.svg',
              system: {
                slug: spec.slug,
                description: { value: spec.description },
                rules: structuredClone(spec.rules),
                level: { value: spec.level },
                duration: { value: -1, unit: 'unlimited', expiry: null, sustained: false },
                tokenIcon: { show: true },
                context: {
                  origin: {
                    actor: originActor.uuid,
                    token: null,
                    item: originItem?.uuid ?? null,
                    spellcasting: null,
                    rollOptions: originRollOptions,
                  },
                  target: { actor: toActor.uuid, token: null },
                  roll: null,
                },
              },
            };
            applyDuration(source, spec.duration as EffectDuration);
            // Срабатывание в чужой ход: система по умолчанию берёт инициативу владельца.
            const combat = this.world.game.combat;
            const currentTurn = spec.duration.unit === 'rounds' && spec.duration.value === 0 && spec.duration.expiry === 'turn-end';
            if (currentTurn && combat?.started) source.flags = { lodge: { untilTurnEnd: combat.id } };
            const [created] = await toActor.createEmbeddedDocuments('Item', [source]);
            if (created && currentTurn && combat?.combatant) {
              await created.update({ 'system.start.initiative': combat.combatant.initiative });
            }
            await replaceRepeatedEffects(toActor, before);
            return spec.name;
          },
          async (roll, usedItem, toActor) => {
            const itemName = String(usedItem?.name ?? 'Предмет');
            if(roll.skillCheck){
              const {title,hint}=roll.skillCheck;
              const request=this.activationRollRequest(actor.id,usedItem.id,itemName,roll);
              const checked=await this.#roll(actor.id,request,options);
              if(checked.cancelled)return {cancelled:true};
              if(!checked.ok || checked.result?.kind!=='check')throw Error(checked.error??'Не удалось выполнить проверку');
              const result=checked.result;
              result.notes.push({title:itemName,text:hint});
              return {cancelled:false,result,receiver:actor,note:title+' · '+result.total+' · '+hint};
            }
            if (roll.fullRestore) {
              const hp = toActor?.system?.attributes?.hp;
              if (!hp) return { cancelled: false, note: `${itemName}: нет шкалы ОЗ` };
              const before = Number(hp.value ?? 0) || 0;
              const max = Number(hp.max ?? before) || before;
              const gained = Math.max(0, max - before);
              if (gained > 0) {
                await toActor.update({ 'system.attributes.hp.value': max });
                await updateDying(toActor, before, max, gained, { critical: false, nonlethal: false, heal: true });
                await syncEidolonHp(this.#actors().contents, toActor);
              }
              if(usedItem.slug==='elixir-of-rejuvenation'){
                for(const aff of readAfflictions(toActor)){
                  const doc:Any=aff.sourceUuid?fromUuidSync(aff.sourceUuid):null;
                  const level=doc?.level??doc?.system?.level?.value;
                  if(level!=null && Number(level)<=20)await removeAffliction(toActor,aff.id);
                }
              }
              return { cancelled: false, note: `${itemName}: полное восстановление ОЗ (${before} → ${max})` };
            }

            let chosenToActor = toActor;
            const ask = options.input
              ? async () => {
                  if (options.input?.recipientId) {
                    const picked = this.#actors().get(options.input.recipientId);
                    if (picked && (!allowAlly || allies.some((a: Any) => a.id === picked.id))) chosenToActor = picked;
                  }
                  return options.input!;
                }
              : options.interactive !== false && this.#host.askRoll
                ? async (preview: RollPreview) => {
                    const enriched: RollPreview = recipientOptions
                      ? { ...preview, recipientOptions, selectedRecipientId: String(chosenToActor?.id ?? actor.id) }
                      : preview;
                    const ans = await this.#host.askRoll!(enriched);
                    if (ans?.recipientId) {
                      const picked = this.#actors().get(ans.recipientId);
                      if (picked && (!allowAlly || allies.some((a: Any) => a.id === picked.id))) chosenToActor = picked;
                    }
                    return ans;
                  }
                : null;
            const types = roll.kind === 'healing' ? ['healing'] : [roll.damageType || 'untyped'];
            const done = await performInlineDamage(
              actor,
              {
                kind: 'inline-damage',
                formula: roll.formula,
                types,plain:!!roll.checkHint,
                title: itemName+' · '+(roll.checkHint?roll.plainLabel??'противодействие':roll.kind==='healing'?'лечение':'урон'),
                targetId: chosenToActor?.id ?? null,
              },
              chosenToActor ?? null,
              ask,
            );
            physicalDice.length = 0;
            if (done.cancelled) return { cancelled: true };

            const rollRes = damageResult(done.message, done.roll, actor, done.title, chosenToActor ?? done.target);
            if (!rollRes.title) rollRes.title = done.title;
            if(roll.checkHint){
              rollRes.plain=true;rollRes.healing=false;rollRes.instances=[];
              rollRes.notes.push({title:itemName,text:roll.checkHint});
              return {cancelled:false,result:rollRes,receiver:chosenToActor,note:itemName+' · '+roll.formula+' = '+rollRes.total+' · '+roll.checkHint};
            }

            if (roll.kind === 'healing') {
              const hp = chosenToActor?.system?.attributes?.hp;
              const baseHealing = Math.max(0, Math.trunc(Number(rollRes.total) || 0));
              const extraHealing=baseHealing && usedItem?.isMagical?moonweaveHealing(chosenToActor):0;
              const total=baseHealing+extraHealing;
              if(extraHealing)rollRes.notes.push({title:'Лунное плетение',text:'Ещё '+extraHealing+' ОЗ за магическое лечение'});
              if (hp && total > 0) {
                const before = Number(hp.value ?? 0) || 0;
                const max = Number(hp.max ?? before) || before;
                const after = Math.min(max, before + total);
                const gained = Math.max(0, after - before);
                if (gained > 0) {
                  const eidLink = companionLinkOf(chosenToActor);
                  const masterBefore = eidLink?.kind === 'eidolon' ? Number(this.#actors().get(eidLink.masterId)?.system?.attributes?.hp?.value ?? 0) : null;
                  await chosenToActor.update({ 'system.attributes.hp.value': after });
                  await updateDying(chosenToActor, before, after, gained, { critical: false, nonlethal: false, heal: true });
                  await syncEidolonHp(this.#actors().contents, chosenToActor);
                  if (eidLink?.kind === 'eidolon' && masterBefore === 0 && after > 0) {
                    const master = this.#actors().get(eidLink.masterId);
                    if (master) await updateDying(master, 0, after, gained, { critical: false, nonlethal: false, heal: true });
                  }
                }
                return {
                  cancelled: false,
                  result: rollRes,
                  receiver: chosenToActor,
                  note: `${itemName}: бросок ${rollRes.total} (${roll.formula})${extraHealing?' + '+extraHealing+' за лунное плетение':''}, ${chosenToActor.name}: ОЗ ${before} → ${after}`,
                };
              }
              return {
                cancelled: false,
                result: rollRes,
                receiver: chosenToActor,
                note: `${itemName}: бросок лечения ${rollRes.total} (${roll.formula})`,
              };
            }

            return {
              cancelled: false,
              result: rollRes,
              receiver: chosenToActor,
              note: `${itemName}: бросок урона ${rollRes.total} (${roll.formula})`,
            };
          },
        );
        if (used.cancelled) return { cancelled: true };
        return {
          note: used.note ?? null,
          rollResult: (used.rollResult as RollResult | undefined) ?? null,
          ...(used.openSpellCard ? { openSpellCard: used.openSpellCard } : {}),
        };
      }
      case 'applyAffliction':
        await applyAffliction(actor, command.affliction, this.worldTime);
        return;
      case 'afflictionStage':
        await setAfflictionStageManual(actor, command.afflictionId, command.stage, this.worldTime);
        return;
      case 'revealAffliction':
        await revealAffliction(actor, command.afflictionId, command.value);
        return;
      case 'removeAffliction':
        await removeAffliction(actor, command.afflictionId);
        return;
      case 'dismissAfflictionDue':
        await dismissAfflictionDue(actor, command.afflictionId);
        return;
      case 'sustainSpell': {
        const modeAction = command.action ?? (command.active ? 'start' : 'stop');
        if (modeAction === 'stop') {
          const { removed, linkedEffectIds, linkedTargetEffects } = await stopSustainedSpell(actor, command.spellId);
          const toDelete = linkedEffectIds.filter((id) => actor.items.has(id));
          if (toDelete.length) {
            await actor.deleteEmbeddedDocuments('Item', toDelete);
            await this.#settleAuras();
          }
          if (linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(linkedTargetEffects);
          if (command.spellId.startsWith('summon:')) {
            const summonId = command.spellId.slice('summon:'.length);
            const summonActor = this.#actors().get(summonId);
            if (summonActor && isSummonActor(summonActor)) {
              await this.#dismissSummon(summonActor);
            }
          }
          return { note: removed ? `Заклинание «${removed.name}» завершено` : `Заклинание «${command.name}» завершено` };
        }
        if (modeAction === 'sustain') {
          return await this.#sustainActiveSpell(actor, command);
        }
        const spellObj = actor.items?.get?.(command.spellId) ?? null;
        if (spellObj) {
          await this.#registerSpellSustained(actor, spellObj, command.rank ?? Number(spellObj.rank ?? 1));
        } else {
          await ensureSustainedSpell(
            actor,
            { spellId: command.spellId, name: command.name, rank: command.rank, durationRounds: command.durationRounds, mode: 'mandatory' },
            this.worldTime,
          );
        }
        return { note: `Поддержание «${command.name}» включено` };
      }
      case 'toggleManifest':
        await this.#toggleManifestAndScene(actor, command.value);
        return;
      case 'addFormula': {
        const res = await addActorFormula(actor, command.uuid, Boolean(command.buy));
        return { note: command.buy && res.costText ? `Куплена формула «${res.name}» (${res.costText})` : `Изучена формула «${res.name}»` };
      }
      case 'removeFormula':
        await removeActorFormula(actor, command.uuid);
        return;
      case 'craftItem': {
        const doc = fromUuidSync(command.uuid);
        if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке нет такого предмета');
        if (command.step === 'finish') {
          const outcome = command.outcome === 'criticalSuccess' ? 'criticalSuccess' : 'success';
          const res = await craftItemApply(actor, doc, {
            quantity: command.quantity,
            extraDays: command.extraDays ?? 0,
            spendCoins: command.spendCoins,
            hasFormula: command.hasFormula,
            spellUuid: command.spellUuid,
            outcome,
          });
          return { note: res.note };
        }
        const req = checkCraftRequirements(actor, doc, {
          hasFormula: command.hasFormula,
          quantity: command.quantity,
          spendCoins: command.spendCoins,
          spellUuid: command.spellUuid,
        });
        const itemTitle = req.spellName ? `${doc.name}: ${req.spellName}` : String(doc.name);
        const rolled = await this.#roll(
          actor.id,
          { kind: 'check', statistic: 'crafting', dc: req.craftDc, title: `Ремесло: ${itemTitle}` },
          options,
        );
        if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return { cancelled: rolled.cancelled };
        const outcome = rolled.result.outcome ?? 'failure';
        if (command.step === 'check' && (outcome === 'success' || outcome === 'criticalSuccess')) {
          const earn = craftEarnings(actor, outcome, req.batchPriceCp);
          const craftPending: CraftPendingInfo = {
            uuid: doc.uuid ?? command.uuid,
            name: itemTitle,
            quantity: req.qty,
            hasFormula: req.hasFormula,
            setupDays: req.setupDays,
            outcome,
            batchPriceCp: req.batchPriceCp,
            ...earn,
            spendCoins: command.spendCoins !== false,
            spellUuid: command.spellUuid ?? null,
            spellName: req.spellName,
          };
          return {
            rollResult: rolled.result,
            note: `${itemTitle}: проверка пройдена (${outcome === 'criticalSuccess' ? 'крит. успех' : 'успех'}). Выберите доплату или доп. дни.`,
            craftPending,
          };
        }
        const res = await craftItemApply(actor, doc, {
          quantity: req.qty,
          extraDays: command.extraDays,
          spendCoins: command.spendCoins,
          hasFormula: req.hasFormula,
          spellUuid: command.spellUuid,
          outcome,
        });
        return { rollResult: rolled.result, note: res.note };
      }
      case 'alchemistPrep': {
        const res = await alchemistPrepItem(actor, command.uuid, command.kind, command.quantity ?? 1);
        return { note: `${command.kind === 'quick' ? 'Быстрая алхимия' : 'Продвинутая алхимия'}: ${res.name}${res.quantity > 1 ? ` ×${res.quantity}` : ''}` };
      }
      case 'alchemistVials': {
        const res = await alchemistVialsUpdate(actor, command.action);
        return { note: `Универсальные склянки: ${res.value}/${res.max}` };
      }
      case 'inventorOverdrive': {
        const heroLevel = Math.max(1, Math.trunc(Number(actor.level ?? actor.system?.details?.level?.value ?? 1) || 1));
        const dc = craftDcFor(heroLevel, 'common');
        const rolled = await this.#roll(actor.id, { kind: 'check', statistic: 'crafting', dc, title: 'Перегрузка (Изобретатель)' }, options);
        if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return { cancelled: rolled.cancelled };
        const note = await inventorApplyOverdrive(actor, rolled.result.outcome ?? 'failure');
        return { rollResult: rolled.result, note };
      }
      case 'inventorEndOverdrive':
        await inventorEndOverdrive(actor);
        return { note: 'Перегрузка завершена' };
      case 'inventorExplode': {
        const cView = await buildCraftingView(actor);
        const inv = cView.inventor;
        if (!inv) throw new Error('Взрыв доступен только изобретателю');
        if (inv.unstableFailed) throw new Error('Нестабильность провалена: требуется 10-минутный ремонт');
        const dmg = await this.#roll(
          actor.id,
          { kind: 'inline-damage', formula: inv.explodeDamage, types: ['fire'], title: `Взрыв (${inv.explodeDamage} огня)` },
          options,
        );
        if (!dmg.ok || dmg.cancelled || !dmg.result) return { cancelled: dmg.cancelled };
        const dc = 15;
        let die: number;
        if (typeof options.unstableDie === 'number') {
          die = Math.max(1, Math.min(20, Math.trunc(options.unstableDie)));
        } else if (options.interactive !== false && this.#host.askRoll) {
          const preview: RollPreview = {
            kind: 'check',
            actorId: actor.id,
            title: 'Нестабильность (Взрыв)',
            modifiers: [],
            total: 0,
            formula: null,
            dc,
            dcLabel: 'чистая проверка',
            target: null,
            rollTwice: false,
            dice: [{ number: 1, faces: 20, label: null }],
          };
          const flatInput = await this.#host.askRoll(preview);
          if (flatInput === null) return { cancelled: true };
          const typed = flatInput.dice?.[0];
          die = typeof typed === 'number' && typed >= 1 && typed <= 20 ? Math.trunc(typed) : Math.floor(Math.random() * 20) + 1;
        } else {
          die = Math.floor(Math.random() * 20) + 1;
        }
        const outcome = await applyUnstableCheckOutcome(actor, die, dc);
        return {
          rollResult: dmg.result,
          note: `Взрыв: ${dmg.result.total} огня · ${outcome.summary}`,
        };
      }
      case 'inventorClearUnstable':
        await inventorClearUnstable(actor);
        return { note: 'Нестабильное устройство приведено в порядок' };
      case 'inventorPrepGadget': {
        const res = await inventorPrepGadget(actor, command.uuid);
        return { note: `Подготовлен гаджет: ${res.name}` };
      }
      case 'switchExploitKind': {
        const res = await switchExploitKind(actor, command.kind, this.#actors().contents);
        return { note: res.line };
      }
      case 'clearExploit':
        await clearExploitEffects(actor, this.#actors().contents);
        return { note: 'Эксплуатация уязвимости снята' };
      case 'thaumaturgeImplement': {
        const res = await thaumaturgeImplementAction(actor, command.slug, command.mode);
        return { note: res.line };
      }
      case 'animistAttune': {
        const res = await attuneApparitions(actor, command.slugs, command.primary ?? null);
        return { note: res.line };
      }
      case 'animistPrimary': {
        const res = await setPrimaryApparition(actor, command.slug);
        return { note: res.line };
      }
      case 'magusRecharge': {
        await setMagusCharged(actor, true);
        return { note: `${actor.name}: «Зачарованный удар» перезаряжен (◆)` };
      }
      case 'magusCascade': {
        if (command.action === 'exit') {
          const exited = await exitArcaneCascade(actor);
          return { note: exited ? `${actor.name}: выход из стойки «Арканный каскад»` : `${actor.name}: «Арканный каскад» уже не активен` };
        }
        const res = await enterArcaneCascade(actor, command.damageType ?? null);
        return { note: `${actor.name}: «Арканный каскад» (${res.free ? '◇ бесплатно' : '◆'}, урон: ${res.damageType})` };
      }
      case 'setRecharge': {
        const targetItem = actor.items.get(command.itemId);
        if (!targetItem) throw new Error('Эта способность не найдена у существа');
        const map = { ...readAbilityRecharges(actor) };
        const rounds = Math.max(0, Math.trunc(Number(command.rounds) || 0));
        if (rounds <= 0) {
          delete map[targetItem.id];
          await actor.update({ 'flags.lodge.abilityRecharges': Object.keys(map).length ? map : null });
          return { note: `«${targetItem.name}»: снова готова` };
        }
        const formula = parseAbilityRechargeFormula(targetItem) ?? map[targetItem.id]?.formula ?? '1d4';
        map[targetItem.id] = { name: String(targetItem.name), formula, remaining: rounds };
        await actor.update({ 'flags.lodge.abilityRecharges': map });
        return { note: `«${targetItem.name}»: перезарядка ${rounds} раунд.` };
      }
      case 'startRecharge': {
        const targetItem = actor.items.get(command.itemId);
        if (!targetItem) throw new Error('Эта способность не найдена у существа');
        const map = { ...readAbilityRecharges(actor) };
        const formula = parseAbilityRechargeFormula(targetItem) ?? map[targetItem.id]?.formula ?? '1d4';
        if (typeof command.rounds === 'number' && Number.isFinite(command.rounds)) {
          const r = Math.max(1, Math.trunc(command.rounds));
          map[targetItem.id] = { name: String(targetItem.name), formula, remaining: r };
          await actor.update({ 'flags.lodge.abilityRecharges': map });
          return { note: `«${targetItem.name}»: перезарядка ${r} раунд.` };
        }
        // Автозапуск: если способность уже на перезарядке — не перебрасываем.
        if (map[targetItem.id] && map[targetItem.id]!.remaining > 0) {
          return { note: `«${targetItem.name}»: перезарядка уже идёт (${map[targetItem.id]!.remaining} раунд.)` };
        }
        let rounds: number;
        if (/^\d+$/.test(formula)) {
          rounds = Math.max(1, Math.trunc(Number(formula)));
        } else {
          const ask = options.interactive !== false && this.#host.askRoll
            ? (preview: RollPreview) => this.#host.askRoll!(preview)
            : null;
          const rolled = await performInlineDamage(
            actor,
            { kind: 'inline-damage', formula, types: [], title: `Перезарядка: ${targetItem.name}`, plain: true },
            null,
            ask,
          );
          physicalDice.length = 0;
          if (rolled.cancelled) return { cancelled: true };
          rounds = Math.max(1, Math.trunc(Number(rolled.roll?.total) || 1));
        }
        map[targetItem.id] = { name: String(targetItem.name), formula, remaining: rounds };
        await actor.update({ 'flags.lodge.abilityRecharges': map });
        return { note: `«${targetItem.name}»: перезарядка ${rounds} раунд.` };
      }
      case 'bardLingering': {
        const spell = actor.items.get(command.spellId);
        if (!spell || spell.type !== 'spell') throw new Error('Композиция не найдена у Барда');
        const focusPoints = Number(actor.system?.resources?.focus?.value ?? 0) || 0;
        if (focusPoints <= 0) throw new Error('Не хватает очков фокуса для «Затяжной композиции»');
        const targetActors = (command.targetIds ?? [])
          .map((tid) => this.#actors().get(tid))
          .filter((a): a is Any => Boolean(a));
        const defaultDc = lingeringCompositionDc(actor, targetActors);
        const dc = typeof command.dc === 'number' && Number.isFinite(command.dc) && command.dc > 0 ? Math.trunc(command.dc) : defaultDc;
        const rolled = await this.#roll(
          actor.id,
          { kind: 'check', statistic: 'performance', dc, title: `Затяжная композиция: ${spell.name}` },
          options,
        );
        if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return { cancelled: rolled.cancelled };
        const outcome = rolled.result.outcome ?? 'failure';
        let rounds = 1;
        let spentFp = false;
        if (outcome === 'criticalSuccess') {
          rounds = 4;
          spentFp = true;
          await actor.update({ 'system.resources.focus.value': Math.max(0, focusPoints - 1) });
        } else if (outcome === 'success') {
          rounds = 3;
          spentFp = true;
          await actor.update({ 'system.resources.focus.value': Math.max(0, focusPoints - 1) });
        } else {
          // Провал и крит. провал: очко фокуса НЕ тратится, композиция действует обычный 1 раунд.
          rounds = 1;
          spentFp = false;
        }
        await clearOtherBardCompositions(actor, this.#actors().contents, spell.uuid ?? spell.slug);
        await actor.update({ 'flags.lodge.activeComposition': String(spell.name) });
        // Накладываем эффект композиции (если у заклинания есть ссылка на эффект), например на Барда и выбранные цели.
        const effMatch = /@UUID\[(Compendium\.pf2e\.spell-effects\.Item\.[^\]]+)\]/i.exec(String(spell.system?.description?.value ?? ''));
        const recipients = targetActors.length ? [actor, ...targetActors.filter((t) => t.id !== actor.id)] : [actor];
        if (effMatch?.[1]) {
          const effDoc = fromUuidSync(effMatch[1]);
          if (effDoc && effDoc.type === 'effect') {
            for (const rec of recipients) {
              const src = effDoc.toObject();
              delete src._id;
              src._stats = { ...(src._stats ?? {}), compendiumSource: effDoc.uuid };
              src.system = {
                ...(src.system ?? {}),
                duration: { ...(src.system?.duration ?? {}), value: rounds, unit: 'rounds', expiry: 'turn-start', sustained: false },
                context: { ...(src.system?.context ?? {}), origin: { actor: actor.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] } },
              };
              src.flags = { ...(src.flags ?? {}), lodge: { ...(src.flags?.lodge ?? {}), isComposition: true, compositionOrigin: actor.id } };
              const before = effectIds(rec);
              await rec.createEmbeddedDocuments('Item', [src]);
              await replaceRepeatedEffects(rec, before);
            }
          }
        }
        const label =
          outcome === 'criticalSuccess'
            ? `крит. успех — 4 раунда (−1 ОФ)`
            : outcome === 'success'
              ? `успех — 3 раунда (−1 ОФ)`
              : `провал — 1 раунд (ОФ не потрачено)`;
        return { rollResult: rolled.result, note: `Затяжная композиция «${spell.name}»: ${label}` };
      }
      case 'rename': {
        const name = command.name.trim();
        if (!name) throw new Error('Имя не может быть пустым');
        await actor.update({ name, 'prototypeToken.name': name });
        return;
      }
      case 'image': {
        const fallback = `systems/pf2e/icons/default-icons/${actor.type === 'character' ? 'character' : actor.type === 'hazard' ? 'hazard' : 'npc'}.svg`;
        const img = command.img.trim() || fallback;
        await actor.update({ img, 'prototypeToken.texture.src': img });
        return;
      }
      case 'adjustment':
        if (typeof actor.applyAdjustment !== 'function') throw new Error('«Элитным» и «слабым» бывает только существо');
        await actor.applyAdjustment(command.value);
        return;
      case 'customEffect': {
        const name = command.name.trim() || 'Эффект';
        const rules = command.modifiers
          .filter((modifier) => Number.isFinite(modifier.value) && Math.trunc(modifier.value) !== 0)
          .map((modifier) => ({ key: 'FlatModifier', selector: modifier.selector || 'all', value: Math.trunc(modifier.value), type: modifier.type ?? 'untyped', label: name }));
        const duration = command.duration ?? { value: -1, unit: 'unlimited' as const };
        const timed = duration.unit !== 'unlimited' && duration.unit !== 'encounter';
        await actor.createEmbeddedDocuments('Item', [
          {
            type: 'effect',
            name,
            img: 'systems/pf2e/icons/default-icons/effect.svg',
            flags: { lodge: { customEffect: true } },
            system: {
              description: { value: '' },
              rules,
              level: { value: 0 },
              duration: { value: timed ? Math.max(1, Math.trunc(duration.value)) : -1, unit: duration.unit, expiry: timed ? 'turn-start' : null, sustained: false },
              tokenIcon: { show: true },
            },
          },
        ]);
        return;
      }
      case 'cloneEffect': {
        const sourceActor = this.#actor(command.fromActorId);
        const sourceEffect = sourceActor.items.get(command.itemId);
        if (!sourceEffect || sourceEffect.type !== 'effect') throw new Error('Эффект на источнике уже снят');
        const data = sourceEffect.toObject();
        delete data._id;
        data.flags = { ...(data.flags ?? {}), lodge: { ...(data.flags?.lodge ?? {}), customEffect: true } };
        const dur = data.system?.duration;
        if (dur && dur.unit !== 'unlimited' && dur.unit !== 'encounter') {
          const rem = sourceEffect.remainingDuration?.remaining;
          if (typeof rem === 'number' && Number.isFinite(rem) && rem > 0) {
            if (rem >= 86400 && rem % 86400 === 0) {
              dur.unit = 'days';
              dur.value = Math.max(1, Math.round(rem / 86400));
            } else if (rem >= 3600 && rem % 3600 === 0) {
              dur.unit = 'hours';
              dur.value = Math.max(1, Math.round(rem / 3600));
            } else if (rem >= 60 && rem % 60 === 0) {
              dur.unit = 'minutes';
              dur.value = Math.max(1, Math.round(rem / 60));
            } else {
              dur.unit = 'rounds';
              dur.value = Math.max(1, Math.ceil(rem / 6));
            }
          }
          delete dur.start;
        }
        await actor.createEmbeddedDocuments('Item', [data]);
        return;
      }
      case 'level':
        await actor.update({ 'system.details.level.value': Math.max(-1, Math.min(30, Math.trunc(command.value))) });
        await syncCompanionsLevel(this.#actors().contents, actor);
        return;
      case 'alliance':
        await actor.update({ 'system.details.alliance': command.value });
        return;
      case 'coins':
        // set — ровно столько монет каждого достоинства (четыре поля в листе).
        if (command.set) await setWallet(actor, command.coins);
        else if (command.remove) await actor.inventory.removeCoins(command.coins);
        else await actor.inventory.addCoins(command.coins);
        return;
      case 'castSpell': {
        await castSpell(actor, command.entryId, command.spellId, command.rank, command.slot ?? null);
        const castSpellDoc = actor.items?.get?.(command.spellId);
        const spellTraits: string[] = Array.isArray(castSpellDoc?.system?.traits?.value) ? castSpellDoc.system.traits.value : [];
        if (!spellTraits.includes('subtle') && (hasAnySecretStealth(actor) || actor.getCondition?.('hidden') || actor.getCondition?.('undetected'))) {
          await breakStealth(actor);
        }
        if (castSpellDoc) {
          await this.#registerSpellSustained(actor, castSpellDoc, command.rank, null, { createAuraIfMissing: true });
        }
        await this.#captureAndResetOneShotToggles(actor, 'spell');
        return;
      }
      case 'restoreSpell':
        await restoreSpell(actor, command.entryId, command.rank, command.slot ?? null, command.spellId ?? null);
        return;
      case 'itemSpell': {
        const it = actor.items.get(command.itemId);
        await castFromItem(actor, command.itemId, command.rank ?? null, command.restore === true, {
          spellUuid: command.spellUuid ?? null,
          staffPayMode: command.staffPayMode,
          spontaneousEntryId: command.spontaneousEntryId ?? null,
        });
        if (!command.restore && it && isSpellheart(it) && command.spellUuid) {
          const spellDoc = fromUuidSync(command.spellUuid);
          const bonusLabel = await applySpellheartCastEffects(actor, it, spellDoc);
          if (bonusLabel) return { note: `${it.name}: ${bonusLabel}` };
        }
        if (!command.restore && command.spellUuid) {
          const spellDoc = fromUuidSync(command.spellUuid);
          if (spellDoc) {
            const traits: string[] = Array.isArray(spellDoc.system?.traits?.value) ? spellDoc.system.traits.value : [];
            if (!traits.includes('subtle') && (hasAnySecretStealth(actor) || actor.getCondition?.('hidden') || actor.getCondition?.('undetected'))) {
              await breakStealth(actor);
            }
            if (spellDoc.system?.duration?.sustained || detectExpandingAuraSpell(spellDoc)) {
              await this.#registerSpellSustained(actor, spellDoc, command.rank ?? Number(spellDoc.baseRank ?? 1), null, { createAuraIfMissing: true });
            }
          }
        }
        if (!command.restore) {
          await this.#captureAndResetOneShotToggles(actor, 'spell');
        }
        return;
      }
      case 'gear': return {note:await gearCommand(actor,command,this.worldTime)};
      case 'selectAmmo': {
        const weapon = item(command.weaponId);
        if (weapon.type !== 'weapon') throw new Error('Боеприпасы выбираются только для оружия');
        if (command.ammoId) {
          const ammo = actor.items.get(command.ammoId);
          if (!ammo || ammo.type !== 'ammo') throw new Error('Выбранный боеприпас не найден');
          await weapon.update({ 'flags.lodge.selectedAmmoId': command.ammoId });
          return { note: `${weapon.name}: выбраны боеприпасы «${ammo.name}»` };
        }
        await weapon.update({ 'flags.lodge.-=selectedAmmoId': null });
        return;
      }
      case 'reloadWeapon': {
        const weapon = item(command.weaponId);
        if (weapon.type !== 'weapon') throw new Error('Перезарядить можно только оружие');
        const reloadVal = weaponReloadValue(weapon);
        const cap = weaponCapacity(weapon);
        if (isRepeatingWeapon(weapon)) {
          const selectedId = typeof weapon.flags?.lodge?.selectedAmmoId === 'string' ? weapon.flags.lodge.selectedAmmoId : null;
          const curMag = selectedId ? actor.items.get(selectedId) : null;
          const curRemaining =
            curMag && curMag.type === 'ammo'
              ? curMag.flags?.lodge?.emptyMagazine === true
                ? 0
                : Math.max(0, Number(curMag.system?.uses?.value ?? 0) || 0)
              : 0;
          if (curMag && curRemaining > 0 && weapon.flags?.lodge?.unloaded) {
            await weapon.update({ 'flags.lodge.unloaded': false });
            return { note: `${actor.name} взвёл «${weapon.name}» (${curRemaining} болт. в магазине${reloadVal >= 1 ? `, ${reloadVal} действ.` : ''})` };
          }
          const swapped = await swapRepeatingMagazine(actor, weapon);
          if (swapped.swapped) {
            await weapon.update({ 'flags.lodge.unloaded': false });
            return { note: swapped.note };
          }
          await weapon.update({ 'flags.lodge.unloaded': true });
          throw new Error(swapped.note);
        }
        if (cap > 1) {
          await weapon.update({ 'flags.lodge.unloaded': false, 'flags.lodge.loadedChambers': cap });
          return { note: `${actor.name} перезарядил «${weapon.name}» (${cap}/${cap}${reloadVal >= 1 ? `, ${reloadVal} действ.` : ''})` };
        }
        await weapon.update({ 'flags.lodge.unloaded': false });
        return { note: `${actor.name} перезарядил «${weapon.name}»${reloadVal >= 1 ? ` (${reloadVal} действ.)` : ''}` };
      }
      case 'prepareStaff': {
        const note = await prepareStaffForDay(actor, command.itemId);
        return { note };
      }
      case 'chargeStaffSlot': {
        const note = await chargeStaffSlot(actor, command.itemId, command.entryId, command.rank, command.slot);
        return { note };
      }
      case 'repairWand': {
        const wand = item(command.itemId);
        if (wand.isIdentified === false) throw new Error('Сначала опознай палочку');
        if (!wand.flags?.lodge?.wandBroken) return { note: `Палочка «${wand.name}» не сломана` };
        await wand.update({ 'flags.lodge.-=wandBroken': null });
        return { note: `Палочка «${wand.name}» починена` };
      }
      case 'affixItem': {
        const sh = item(command.itemId);
        if (!isSpellheart(sh)) throw new Error('Прикрепить можно только сердце заклинаний');
        if (sh.isIdentified === false) throw new Error('Сначала опознай предмет');
        if (!command.hostId) {
          await sh.update({ 'flags.lodge.-=affixedTo': null });
          await reconcileSpellheartArmorEffects(actor);
          return { note: `«${sh.name}» откреплено` };
        }
        const host = item(command.hostId);
        if (host.type !== 'armor' && host.type !== 'weapon') {
          throw new Error('Сердце заклинаний крепится только к доспеху или оружию');
        }
        const existing = spellheartAffixedToHost(actor, String(host.id), String(sh.id));
        if (existing) {
          throw new Error(`На «${host.name}» уже прикреплено сердце «${existing.name}» (максимум 1 на вещь)`);
        }
        if (sh.isInContainer) await actor.stowOrUnstow(sh);
        await actor.changeCarryType(sh, { carryType: 'worn', handsHeld: 0, inSlot: false });
        await actor.items.get(command.itemId)?.update({ 'flags.lodge.affixedTo': String(host.id) });
        await reconcileSpellheartArmorEffects(actor);
        return { note: `«${sh.name}» прикреплено к «${host.name}»` };
      }
      case 'text': {
        const allowed: Record<string, string> = {
          appearance: 'system.details.biography.appearance',
          backstory: 'system.details.biography.backstory',
          campaignNotes: 'system.details.biography.campaignNotes',
          description: actor.type === 'hazard' ? 'system.details.description' : 'system.details.publicNotes',
          private: 'system.details.privateNotes',
        };
        const path = allowed[command.field];
        if (!path) throw new Error('Это поле нельзя менять');
        await actor.update({ [path]: command.html });
        return;
      }
    }
  }

  /**
   * Заклинание по области без спасброска («Гимн отваги»): его готовый эффект ложится по правилам:
   *  - у эффекта своя аура («Благословение») — только на заклинателя, остальных накроет аура;
   *  - заклинание с признаком «аура» — носитель ауры на заклинателе: вышел из зоны — эффект снят, вошёл — получил;
   *  - разовая эманация или область — те, кто в области сейчас; отойдя, эффект не теряют.
   * side — кому: «auto» — по данным заклинания (союзникам, врагам или всем), или явно. Всё — одна запись журнала.
   */
  spellAreaEffect(casterId: string, spellId: string, insideIds: string[], rank: number | null = null, side: AreaSide | 'auto' = 'auto'): Promise<CommandResult & { spell?: string; effect?: string; targets?: string[]; aura?: boolean; side?: AreaSide }> {
    return this.#serial(async () => {
      try {
        const caster = this.#actor(casterId);
        const spell = caster.items.get(spellId);
        if (!spell || spell.type !== 'spell') throw new Error('Этого заклинания у заклинателя уже нет');
        const html = String(spell.system?.description?.value ?? '');
        const documents: Any[] = [];
        for (const match of html.matchAll(new RegExp(EFFECT_LINK.source, 'g'))) {
          const document = fromUuidSync(match[1]!);
          if (document?.documentName === 'Item' && document.type === 'effect' && !documents.some((item) => item.uuid === document.uuid)) documents.push(document);
        }
        const document = documents[0];
        if (!document) throw new Error(`У заклинания «${spell.name}» нет готового эффекта — повесь его вручную`);
        const kind = spellAreaKind(spell, document);
        const whom: AreaSide = side === 'auto' ? kind.side : side;
        const aura = kind.kind === 'own-aura';
        const inside = [...new Set(insideIds)].map((id) => this.#actors().get(id)).filter(Boolean) as Any[];
        const ally = (actor: Any): boolean => actor.id === caster.id || (Boolean(caster.alliance) && actor.alliance === caster.alliance);
        const castRank = Math.max(1, Math.trunc(Number(rank ?? spell.rank ?? spell.system?.level?.value ?? 1)) || 1);
        // Аура по правилам (признак «аура») вокруг заклинателя на карте: считает сама система PF2e, как ауры
        // «Благословения» — на заклинателя ложится носитель ауры с правилом Aura.
        const area = spell.system?.area;
        const radius = Number(area?.value) || 0;
        const onMap = Boolean(canvasState.scene?.tokens?.some?.((token: Any) => token.actorId === caster.id));
          if (kind.kind === 'aura' && whom !== 'self' && area?.type === 'emanation' && radius > 0 && onMap) {
          const { undo } = await this.#tracked(async () => {
            await this.#spellAura(caster, spell, document, castRank, whom);
            const auraEff = (caster.itemTypes?.effect ?? []).find((e: Any) => e.flags?.lodge?.spellAura?.spell === String(spell.sourceId ?? spell.slug ?? spell.uuid));
            await this.#registerSpellSustained(caster, spell, castRank, auraEff?.id ?? null);
            await this.#captureAndResetOneShotToggles(caster, 'spell');
          });
          const covered = this.#actors().contents.filter((actor: Any) => (actor.itemTypes?.effect ?? []).some((effect: Any) => (effect.sourceId ?? effect._stats?.compendiumSource) === document.uuid));
          return { ok: true, undo, spell: spell.name, effect: document.name, targets: covered.map((actor: Any) => String(actor.name)), aura: true, side: whom };
        }
        const targets = aura || whom === 'self' ? [caster] : inside.filter((actor) => (whom === 'all' ? true : whom === 'allies' ? ally(actor) : !ally(actor) && Boolean(actor.alliance)));
        if (!targets.length) return { ok: true, undo: null, spell: spell.name, effect: document.name, targets: [], aura, side: whom };
        const { undo } = await this.#tracked(async () => {
          let casterEffectId: string | null = null;
          for (const target of targets) {
            const source = document.toObject();
            delete source._id;
            source._stats = { ...(source._stats ?? {}), compendiumSource: document.uuid };
            source.system = {
              ...(source.system ?? {}),
              level: { value: castRank },
              context: { origin: { actor: caster.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] }, target: { actor: target.uuid, token: null }, roll: null },
            };
            const before = effectIds(target);
            const created = await target.createEmbeddedDocuments('Item', [source]);
            await replaceRepeatedEffects(target, before);
            if (target.id === caster.id && created?.[0]?.id) casterEffectId = String(created[0].id);
          }
          await this.#registerSpellSustained(caster, spell, castRank, casterEffectId);
          // Аура эффекта («Благословение») раздаёт его сама — ждём, чтобы и это попало в ту же запись журнала.
          if (aura) await this.#settleAuras();
          await this.#captureAndResetOneShotToggles(caster, 'spell');
        });
        return { ok: true, undo, spell: spell.name, effect: document.name, targets: targets.map((actor) => String(actor.name)), aura, side: whom };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  // --- Конструктор персонажа ---

  /** Новый пустой персонаж 1 уровня: с него начинается конструктор. */
  async createCharacter(name: string): Promise<string> {
    const id = await this.create({ name: name.trim() || 'Новый персонаж', type: 'character', system: { details: { level: { value: 1 } } } });
    // Стартовые деньги 1 уровня — 15 зм (Player Core); их тратят на шаге «Снаряжение».
    await this.#serial(async () => {
      try {
        await this.#actor(id).inventory?.addCoins?.({ gp: 15 });
      } catch (error) {
        Hooks.onError('Engine.createCharacter', error);
      }
    });
    return id;
  }

  /** Кто отвечает на вопросы правил вместо хозяина (импорт из Pathbuilder отвечает по файлу). */
  #answer: ((prompt: string, item: string | null, choices: ImportChoice[], itemSlug?: string | null) => number) | null = null;

  /** Возвращает список спутников актёра. */
  companionsOf(masterId: string): CompanionView[] {
    return listMasterCompanions(this.#actors().contents, masterId);
  }

  /** Партнёр по общему пулу ОЗ (Призыватель ↔ Эйдолон); null — если нет. */
  eidolonPartner(actorId: string): string | null {
    const actor = this.#actors().get(actorId);
    if (!actor) return null;
    const link = companionLinkOf(actor);
    if (link?.kind === 'eidolon') return this.#actors().has(link.masterId) ? link.masterId : null;
    const eidolon = listMasterCompanions(this.#actors().contents, actorId).find((c) => c.kind === 'eidolon');
    return eidolon ? eidolon.id : null;
  }

  /** Распаковывает спутников из flags.lodge.ownedCompanions и выдаёт фамильяров по чертам, если их ещё нет. */
  async ensureCompanions(masterId?: string | null): Promise<string[]> {
    return this.#serial(async () => {
      const created: string[] = [];
      const targets = masterId ? [this.#actors().get(masterId)].filter(Boolean) : this.#actors().contents.filter((a: Any) => a.type === 'character' && !companionLinkOf(a));
      for (const master of targets) {
        if (!master || companionLinkOf(master)) continue;
        created.push(...(await unpackOwnedCompanions(this.world, this.#actors().contents, master)));
        created.push(...(await ensureGrantedCompanions(this.world, this.#actors().contents, master)));
      }
      return created;
    });
  }

  /**
   * Синхронизирует спутников хозяина по массиву flags.lodge.ownedCompanions (после правки или принятия с телефона):
   * создаёт новых, обновляет изменившихся, удаляет убранных (включая их жетоны и участие в боях).
   */
  async syncCompanionsFromOwner(masterId: string): Promise<{ created: string[]; updated: string[]; removed: string[] }> {
    return this.#serial(async () => {
      const created: string[] = [];
      const updated: string[] = [];
      const removed: string[] = [];
      const master = this.#actors().get(masterId);
      if (!master || companionLinkOf(master)) return { created, updated, removed };
      const rawList = Array.isArray(master.flags?.lodge?.ownedCompanions) ? (master.flags.lodge.ownedCompanions as Json[]) : [];
      const existing = this.#actors().contents.filter((a: Any) => companionLinkOf(a)?.masterId === masterId);
      const matchedIds = new Set<string>();
      const Actor = this.world.CONFIG.Actor.documentClass;

      for (const entry of rawList) {
        if (!entry || typeof entry !== 'object') continue;
        const data = structuredClone(entry) as Json;
        const flags = (data['flags'] ?? {}) as Json;
        const lodge = { ...((flags['lodge'] as Json | undefined) ?? {}) };
        const comp = { ...((lodge['companion'] as Json | undefined) ?? {}) };
        const kind = String(comp['kind'] ?? 'familiar');
        const name = String(data['name'] ?? '');
        const id = typeof data['_id'] === 'string' ? data['_id'] : '';
        comp['masterId'] = masterId;
        lodge['companion'] = comp;
        delete lodge['ownedCompanions'];
        data['flags'] = { ...flags, lodge };
        if (data['type'] === 'familiar' && data['system'] && typeof data['system'] === 'object') {
          const sys = data['system'] as Json;
          sys['master'] = { ...((sys['master'] as Json | undefined) ?? {}), id: masterId };
        }

        const target =
          (id ? existing.find((a: Any) => !matchedIds.has(a.id) && a.id === id) : undefined) ??
          existing.find((a: Any) => !matchedIds.has(a.id) && companionLinkOf(a)?.kind === kind && String(a.name) === name);

        if (target) {
          matchedIds.add(target.id);
          data['_id'] = target.id;
          if (documentHash(target.toObject()) !== documentHash(data)) {
            this.#forgetEffects(target);
            await target.delete();
            const recreated = await Actor.create(data, { keepId: true });
            if (recreated) updated.push(String(recreated.id));
          }
          continue;
        }

        const keepId = Boolean(id && !this.#actors().has(id));
        if (!keepId) delete data['_id'];
        const createdDoc = await Actor.create(data, { keepId });
        if (createdDoc) created.push(String(createdDoc.id));
      }

      for (const old of existing) {
        if (matchedIds.has(old.id)) continue;
        const oldId = String(old.id);
        for (const combat of this.#combats().contents) {
          const cids = combat.combatants.filter((combatant: Any) => combatant.actorId === oldId).map((combatant: Any) => combatant.id);
          if (cids.length) await combat.deleteEmbeddedDocuments('Combatant', cids);
        }
        for (const scene of this.world.game.scenes.contents) {
          const tids = scene.tokens.contents.filter((token: Any) => token.actorId === oldId).map((token: Any) => token.id);
          if (tids.length) await scene.deleteEmbeddedDocuments('Token', tids);
        }
        this.#forgetEffects(old);
        await old.delete();
        this.#dirty.delete(`Actor:${oldId}`);
        this.#host.onActorRemoved?.(oldId);
        removed.push(oldId);
      }

      if (master.flags?.lodge?.ownedCompanions !== undefined) {
        await master.update({ 'flags.lodge.-=ownedCompanions': null });
      }
      return { created, updated, removed };
    });
  }

  /** Создаёт спутника, привязанного к хозяину . */
  async addCompanion(
    masterId: string,
    options: { kind: CompanionKind; name?: string; subtypeUuid?: string | null; specificUuid?: string | null; stage?: CompanionStage; abilityUuids?: string[] },
  ): Promise<{ ok: boolean; id?: string; error?: string }> {
    return this.#serial(async () => {
      try {
        const master = this.#actor(masterId);
        if (options.kind === 'familiar' && master.flags?.lodge?.noAutoFamiliar) {
          await master.update({ 'flags.lodge.-=noAutoFamiliar': null });
        }
        const created = await createCompanionActor(this.world, master, options);
        return { ok: true, id: String(created.id) };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  /**
   * Персонаж из файла Pathbuilder (часть 6.3): собирается конструктором по файлу. Вопросы правил отвечает сам
   * файл; что не перенеслось — в отчёте (он же лежит в персонаже, его видно в конструкторе).
   */
  async importPathbuilder(
    file: unknown,
    options: { freeArchetype?: (value: boolean) => Promise<boolean> } = {},
  ): Promise<{ actorId: string; companionIds: string[]; report: ImportNote[] }> {
    const catalog = this.#host.catalog;
    if (!catalog) throw new Error('Каталог конструктора не подключён');
    const strict = this.options.strictBuild;
    this.options = { ...this.options, strictBuild: false };
    try {
      return await importPathbuilder(
        {
          createCharacter: (name) => this.createCharacter(name),
          actor: (id) => this.#actor(id),
          build: (id, command) => this.buildCommand(id, command),
          addCompanion: async (masterId, compOpts) => {
            const master = this.#actor(masterId);
            const created = await createCompanionActor(this.world, master, compOpts);
            return String(created.id);
          },
          catalog,
          setAnswerer: (answer) => {
            this.#answer = answer;
          },
          serial: (action) => this.#serial(action),
          freeArchetype: options.freeArchetype,
        },
        file,
      );
    } finally {
      this.options = { ...this.options, strictBuild: strict };
    }
  }

  /** Что выбрано, что осталось выбрать и что даёт каждый уровень. */
  build(actorId: string): BuildView {
    return buildView(this.#actor(actorId), this.#host.catalog ?? null, { strict: this.options.strictBuild });
  }

  /** Из чего можно выбрать: родословные, классы, черты для ячейки — с пометкой, что недоступно и почему. */
  buildOptions(actorId: string, request: BuildOptionsRequest): BuildOption[] {
    return buildOptions(this.#actor(actorId), this.#host.catalog ?? null, request);
  }

  /** Выбор в конструкторе. Записывается для журнала, как любая команда. */
  buildCommand(actorId: string, command: BuildCommand): Promise<CommandResult> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        if (command.type === 'addCompanion') {
          if (command.kind === 'familiar' && actor.flags?.lodge?.noAutoFamiliar) {
            await actor.update({ 'flags.lodge.-=noAutoFamiliar': null });
          }
          await createCompanionActor(this.world, actor, command);
          return { ok: true, undo: null };
        }
        if (command.type === 'removeCompanion') {
          const target = this.#actor(command.companionId);
          const link = companionLinkOf(target);
          if (link?.masterId !== actorId) throw new Error('Этот спутник не принадлежит этому персонажу');
          await this.#clearDeadHuntedPrey(target.id);
          await target.delete();
          const updates: Record<string, unknown> = { 'flags.lodge.-=ownedCompanions': null };
          if (link.kind === 'familiar' && !listMasterCompanions(this.#actors().contents, actorId).some((c) => c.kind === 'familiar')) {
            updates['flags.lodge.noAutoFamiliar'] = true;
          }
          await actor.update(updates);
          return { ok: true, undo: null };
        }
        if (command.type === 'companionStage') {
          const target = this.#actor(command.companionId);
          await setCompanionStage(target, command.stage);
          return { ok: true, undo: null };
        }
        if (command.type === 'companionSubtype') {
          const target = this.#actor(command.companionId);
          await setCompanionSubtype(target, command.uuid);
          return { ok: true, undo: null };
        }
        if (command.type === 'companionAbility') {
          const target = this.#actor(command.companionId);
          await toggleCompanionAbility(target, command.uuid, command.enabled);
          return { ok: true, undo: null };
        }
        if (command.type === 'toggleManifest') {
          const target = this.#actor(command.companionId);
          const { undo } = await this.#tracked(() => this.#toggleManifestAndScene(target, command.value));
          return { ok: true, undo };
        }
        const prevChoiceCancel = this.#choiceCancelled;
        this.#choiceCancelled = false;
        const { undo } = await this.#tracked(async () => {
          await runBuildCommand(actor, command, this.#host.catalog ?? null, { strict: this.options.strictBuild });
          if (command.type === 'level') await syncCompanionsLevel(this.#actors().contents, actor);
          if (listMasterCompanions(this.#actors().contents, actor.id).some((c) => c.kind === 'eidolon')) {
            await syncEidolonHp(this.#actors().contents, actor);
          }
          if (actor.type === 'character' && !companionLinkOf(actor)) {
            await ensureGrantedCompanions(this.world, this.#actors().contents, actor);
            this.#resetFamiliarsOf(actor.id);
          }
        });
        if (this.#choiceCancelled) {
          this.#choiceCancelled = prevChoiceCancel;
          if (undo) await this.#revertUndoInline(undo);
          return { ok: false, cancelled: true, canceled: true, undo: null };
        }
        this.#choiceCancelled = prevChoiceCancel;
        return { ok: true, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Сверяет учёт навыков конструктора с персонажем: после импорта или правок мимо конструктора. */
  reconcileBuild(actorId: string): Promise<CommandResult> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const { undo } = await this.#tracked(() => reconcileBuild(actor));
        return { ok: true, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  // --- Броски ---

  /** Сообщения системы, появившиеся с прошлого вызова: бросок, отчёт о полученном уроне. Журнал системы не копим. */
  #takeMessages(): Any[] {
    const messages = this.world.game.messages;
    const fresh: Any[] = messages.contents.filter((message: Any) => !this.#seenMessages.has(message.id));
    for (const message of fresh) this.#seenMessages.add(message.id);
    // Держим последние сообщения: по ним применяется урон («урон / половина / двойной»).
    const extra = messages.size - 300;
    if (extra > 0) {
      for (const old of messages.contents.slice(0, extra)) {
        messages.delete(old.id);
        this.#seenMessages.delete(old.id);
      }
    }
    return fresh;
  }

  readonly #seenMessages = new Set<string>();

  /** Бросать ли этому актёру с окном: за существ по настройке бросает программа . */
  interactiveFor(actorId: string): boolean {
    const actor = this.#actors().get(actorId);
    if (!actor) return true;
    return actor.hasPlayerOwner || !this.options.creaturesWithoutDialog;
  }

  /** Является ли актёр героем игрока (персонаж или спутник под управлением игрока). */
  isPlayerActor(actorId: string): boolean {
    const actor = this.#actors().get(actorId);
    if (!actor) return false;
    return Boolean(actor.hasPlayerOwner || actor.type === 'character');
  }

  /**
   * Универсальный бросок формулы урона/кубиков из текста (работает и с актёром, и без него — например, в библиотеке).
   */
  rollInlineDamage(
    actorId: string | null,
    request: { formula: string; types?: string[]; title?: string | null; targetId?: string | null; halve?: boolean; plain?: boolean },
    options: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null }> {
    return this.#serial(async () => {
      try {
        const actor = actorId ? (this.#actors().get(actorId) ?? null) : null;
        const target = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
        const ask =
          options.interactive !== false && !options.input && this.#host.askRoll
            ? (preview: RollPreview) => this.#host.askRoll!(preview)
            : options.input
              ? () => Promise.resolve(options.input!)
              : null;
        const done = await performInlineDamage(actor, { kind: 'inline-damage', ...request }, target, ask);
        physicalDice.length = 0;
        if (done.cancelled) return { ok: false, cancelled: true, undo: null };
        const result = damageResult(done.message, done.roll, actor, done.title, done.target);
        if (!result.title) result.title = done.title;
        if (request.plain && result.kind === 'damage') {
          result.plain = true;
          result.healing = false;
          result.instances = [];
        } else if (request.halve && result.kind === 'damage') {
          this.#halveDamageResult(result);
        }
        return { ok: true, result, undo: null };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: null };
      }
    });
  }

  #halveDamageResult(result: Extract<RollResult, { kind: 'damage' }>): void {
    const rawTotal = result.total;
    const halfTotal = rawTotal > 0 ? Math.max(1, Math.floor(rawTotal / 2)) : 0;
    result.total = halfTotal;
    if (result.instances.length === 1) {
      result.instances[0]!.total = halfTotal;
    } else if (result.instances.length > 1 && rawTotal > 0) {
      let remaining = halfTotal;
      for (let i = 0; i < result.instances.length; i++) {
        const inst = result.instances[i]!;
        if (i === result.instances.length - 1) inst.total = Math.max(0, remaining);
        else {
          const part = Math.floor((inst.total * halfTotal) / rawTotal);
          inst.total = part;
          remaining -= part;
        }
      }
    }
    result.title = `${result.title} (половина от ${rawTotal})`;
  }

  /**
   * Только превью броска (без списаний, без сообщений в чат и без блокировки диалога).
   */
  /** Определяет чистые проверки сокрытия/помех для броска (часть 10.1). */
  detectRollFlatChecks(
    actorId: string,
    request: RollRequest,
    targetIds?: string[],
    opts: { isFollowUpDamage?: boolean } = {},
  ): FlatCheckPrompt[] {
    if (!this.has(actorId)) return [];
    const actor = this.#actor(actorId);
    if (request.kind === 'damage' || request.kind === 'inline-damage') return [];
    const ids = (targetIds?.length ? targetIds : 'targetId' in request && request.targetId ? [request.targetId] : []).filter(Boolean);
    const targets = ids.map((tid) => this.#actors().get(tid)).filter(Boolean);
    if (request.kind === 'strike') {
      const weapon = rollItem(actor, request);
      return detectFlatChecks(actor, { kind: 'strike', item: weapon, targets });
    }
    if (request.kind === 'spell-attack') {
      const spell = request.itemCast ? resolveSpellForRequest(actor, request) : (actor.items.get(request.spellId) ?? null);
      return detectFlatChecks(actor, { kind: 'spell-attack', spell, targets });
    }
    if (request.kind === 'spell-damage') {
      const spell = request.itemCast ? resolveSpellForRequest(actor, request) : (actor.items.get(request.spellId) ?? null);
      const spellTraits: string[] = Array.isArray(spell?.system?.traits?.value) ? spell.system.traits.value : [];
      const isAttackSpell = spellTraits.includes('attack') || spell?.system?.defense?.passive?.statistic === 'ac';
      if (opts.isFollowUpDamage || isAttackSpell) return [];
      const isAreaOnly = Boolean(spell?.system?.area?.type);
      return detectFlatChecks(actor, { kind: 'spell-damage', spell, targets, isAreaOnly });
    }
    if (request.kind === 'check') {
      return detectFlatChecks(actor, { kind: 'check', traits: request.traits ?? [], targets });
    }
    return [];
  }

  /** Определяет чистые проверки для базового действия (срыв манипуляции и сокрытие цели). */
  detectBasicActionFlatChecks(actorId: string, request: BasicActionRequest, targetIds?: string[]): FlatCheckPrompt[] {
    if (!this.has(actorId)) return [];
    const actor = this.#actor(actorId);
    const [slug, variantSlug] = request.key.split('|');
    if (!slug) return [];
    const ids = (targetIds?.length ? targetIds : request.targetIds?.length ? request.targetIds : request.targetId ? [request.targetId] : []).filter(Boolean);
    const targets = ids.map((tid) => this.#actors().get(tid)).filter(Boolean);
    return detectFlatChecks(actor, {
      kind: 'basic-action',
      basicActionSlug: slug,
      traits: basicActionTraits(slug, variantSlug || null),
      targets,
    });
  }

  /** Определяет чистые проверки для сотворения заклинания (спасбросок, область, призыв). */
  detectSpellCastFlatChecks(actorId: string, spellId: string, targetIds: string[] = [], isAreaOnly?: boolean): FlatCheckPrompt[] {
    if (!this.has(actorId)) return [];
    const actor = this.#actor(actorId);
    const spell = actor.items.get(spellId) ?? null;
    if (!spell) return [];
    const targets = targetIds.map((tid) => this.#actors().get(tid)).filter(Boolean);
    const areaOnly = isAreaOnly ?? Boolean(spell.system?.area?.type);
    return detectFlatChecks(actor, { kind: 'spell-cast', spell, targets, isAreaOnly: areaOnly });
  }

  /** Определяет чистые проверки для сотворения заклинания из свитка/палочки/посоха или активации предмета. */
  detectItemCastFlatChecks(
    actorId: string,
    itemId: string,
    isSpellCast = true,
    targetIds: string[] = [],
    activationId: string | null = null,
    spellUuid: string | null = null,
    areaOnly?: boolean,
  ): FlatCheckPrompt[] {
    if (!this.has(actorId)) return [];
    const actor = this.#actor(actorId);
    const item = actor.items.get(itemId) ?? null;
    if (!item) return [];
    const rawAct = !isSpellCast ? findRawActivation(item, activationId) : null;
    const resolvedUuid = spellUuid ?? rawAct?.spellUuid ?? null;
    const embeddedSpell = item.system?.spell ?? (resolvedUuid ? fromUuidSync(resolvedUuid) : null) ?? null;
    const spellDoc = embeddedSpell && embeddedSpell.type === 'spell' ? embeddedSpell : null;
    const itemTraits: string[] = [
      ...(Array.isArray(item.system?.traits?.value) ? item.system.traits.value : []),
      ...(Array.isArray(spellDoc?.system?.traits?.value) ? spellDoc.system.traits.value : []),
      ...(Array.isArray(rawAct?.traits) ? rawAct.traits : []),
      ...(isSpellCast ? ['manipulate'] : []),
    ];
    if (
      !isSpellCast &&
      item.type === 'consumable' &&
      ['potion', 'elixir', 'mutagen', 'oil', 'talisman', 'gadget', 'fulu', 'snare', 'other'].includes(String(item.system?.category ?? '')) &&
      !itemTraits.includes('manipulate')
    ) {
      itemTraits.push('manipulate');
    }
    const effectiveSpellCast =
      isSpellCast ||
      Boolean(
        rawAct?.spellUuid &&
          !rawAct?.lightToggle &&
          item.type !== 'consumable' &&
          /(?:cast\s+a\s+spell|cast\s+@UUID|сотворит\w*\s+заклинан|творит\w*\s+заклинан)/i.test(rawAct.description),
      );
    const uniqueTraits = [...new Set(itemTraits.map((t) => String(t).toLowerCase()).filter(Boolean))];
    const targets = targetIds.map((tid) => this.#actors().get(tid)).filter(Boolean);
    return detectFlatChecks(actor, {
      kind: effectiveSpellCast ? 'spell-cast' : 'activate-item',
      item,
      spell: spellDoc,
      traits: uniqueTraits,
      targets,
      isSpellCast: effectiveSpellCast,
      isAreaOnly: areaOnly ?? Boolean(spellDoc?.system?.area?.type),
    });
  }

  previewRoll(
    actorId: string,
    request: RollRequest,
    options: { ignoreMap?: boolean; isFollowUpDamage?: boolean } = {},
  ): Promise<RollPreview | null> {
    return this.#serial(async () => {
      try {
        const res = await this.#roll(actorId, request, { previewOnly: true, ignoreMap: options.ignoreMap, isFollowUpDamage: options.isFollowUpDamage });
        return (res as Any).preview ?? null;
      } catch {
        return null;
      }
    });
  }

  /**
   * Снимает включённые одноразовые переключатели («Злобный замах», «Формовка заклинаний» и т. п.)
   * после совершения удара или сотворения заклинания, возвращая их rollOptions и названия для журнала.
   */
  async #captureAndResetOneShotToggles(
    actor: Any,
    kind: 'strike' | 'spell',
    opts: { isRangedStrike?: boolean; skipOptions?: Set<string> } = {},
  ): Promise<{ resetLabels: string[]; rollOptions: string[] }> {
    const resetLabels: string[] = [];
    const rollOptions: string[] = [];
    const toDisable: { domain: string; option: string; itemId: string | null }[] = [];
    for (const dom of Object.values(actor?.synthetics?.toggles ?? {}) as Any[]) {
      for (const t of Object.values(dom) as Any[]) {
        if (!t || !t.checked) continue;
        const option = String(t.option ?? '');
        if (!option || opts.skipOptions?.has(option)) continue;
        if (option === 'hunters-aim' && opts.isRangedStrike === false) continue;
        if (classifyOneShotToggle(actor, t) !== kind) continue;
        rollOptions.push(option);
        const sel = (t.suboptions ?? []).find((s: Any) => s.selected);
        if (sel?.value) rollOptions.push(`${option}:${String(sel.value)}`);
        const rawLabel = typeof t.label === 'string' ? String((globalThis as Any).game?.i18n?.localize?.(t.label) ?? t.label) : option;
        resetLabels.push(translateToggleLabel(rawLabel));
        toDisable.push({ domain: String(t.domain), option, itemId: t.itemId ?? null });
      }
    }
    for (const entry of toDisable) {
      await actor.toggleRollOption(entry.domain, entry.option, entry.itemId, false);
    }
    return { resetLabels, rollOptions: [...new Set(rollOptions)] };
  }

  /**
   * Бросок: проверка, удар, урон. Если input не задан и interactive не выключен, движок спрашивает окно броска
   * (host.askRoll); с input бросок идёт сразу — так делают проверки и повторные броски.
   */
  roll(
    actorId: string,
    request: RollRequest,
    options: { input?: RollInput | null; interactive?: boolean; ignoreMap?: boolean; skipFlatChecks?: boolean; isFollowUpDamage?: boolean } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null; flatCheckFailed?: FlatCheckOutcome | null; flatCheckRemaining?: FlatCheckPrompt[] }> {
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(() => this.#roll(actorId, request, options));
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  async #roll(
    actorId: string,
    request: RollRequest,
    options: { input?: RollInput | null; interactive?: boolean; previewOnly?: boolean; ignoreMap?: boolean; skipFlatChecks?: boolean; isFollowUpDamage?: boolean },
  ): Promise<RollResponse & { preview?: RollPreview | null; flatCheckFailed?: FlatCheckOutcome | null; flatCheckRemaining?: FlatCheckPrompt[] }> {
    let actor: Any;
    try {
      actor = this.#actor(actorId);
    } catch (error) {
      return { ok: false, error: (error as Error).message };
    }
    // Эти боеприпасы заменяют весь урон выстрела, включая кости оружия и рун.
    if(request.kind==='damage' && !request.deletedWeaponSnapshot){
      const weapon=rollItem(actor,request);
      const shot=weapon?.flags?.lodge?.shot;
      const ammo=shot?.ammo as string|undefined;
      if(ammo && /^(life-shot-|blindpepper-bolt$|extinguishing-ball$|juxtaposition-ammunition$|reducer-round$|slumber-arrow$)/.test(ammo)){
        const card=combatCard(ammo)!;
        const heal=card.damages?.find(d=>d.type==='healing');
        const target=request.targetId?this.#actors().get(request.targetId):null;
        const spec={kind:'inline-damage' as const,formula:heal?.formula??'0',types:heal?['healing']:['untyped'],
          title:card.name+(heal?' · лечение':' · попадание без урона')};
        if(options.previewOnly)return this.#roll(actorId,{...spec,targetId:request.targetId},options);
        const ask=heal && options.interactive!==false && !options.input && this.#host.askRoll?
          (p:RollPreview)=>this.#host.askRoll!(p):options.input?()=>Promise.resolve(options.input!):null;
        let done=await performInlineDamage(actor,spec,target,ask);
        if(done.cancelled)return {ok:false,cancelled:true};
        const totals=[done.roll.total];
        if(heal && request.critical){
          const second=await performInlineDamage(actor,{...spec,title:spec.title+' · второй бросок'},target,ask);
          if(second.cancelled)return {ok:false,cancelled:true};
          totals.push(second.roll.total);
          if(second.roll.total>done.roll.total)done=second;
        }
        const result=damageResult(done.message,done.roll,actor,spec.title,target);
        result.healing=!!heal;
        if(!heal){result.instances=[];result.total=0;}
        if(totals.length>1)result.notes.push({title:card.name,text:'Лечение · лучшее из двух значений '+totals.join(' и ')});
        await done.message.update({'flags.lodge.gearHit':{actorId:actor.id,weaponId:weapon.id,shot,critical:!!request.critical,
          instances:[],noDamage:true,lifeShot:!!heal}});
        await finishShot(actor,weapon);
        return {ok:true,result};
      }
    }
    if (request.kind === 'inline-damage') {
      const target = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
      if (options.previewOnly) {
        let preview: RollPreview | null = null;
        await performInlineDamage(actor, request, target, async (p) => {
          preview = p;
          return null;
        });
        return { ok: true, preview };
      }
      const ask = options.interactive !== false && !options.input && this.#host.askRoll ? (preview: RollPreview) => this.#host.askRoll!(preview) : options.input ? () => Promise.resolve(options.input!) : null;
      const done = await performInlineDamage(actor, request, target, ask);
      physicalDice.length = 0;
      if (done.cancelled) return { ok: false, cancelled: true };
      const result = damageResult(done.message, done.roll, actor, done.title, done.target);
      if (!result.title) result.title = done.title;
      if (request.plain && result.kind === 'damage') {
        result.plain = true;
        result.healing = false;
        result.instances = [];
      } else if (request.halve && result.kind === 'damage') {
        this.#halveDamageResult(result);
      }
      return { ok: true, result };
    }
    if (request.kind === 'spell-damage' && request.itemCast) {
      const sp = resolveSpellForRequest(actor, request);
      if (sp) {
        let nativeDmg: Any = null;
        let resolved = sp;
        try {
          const castRank = typeof request.rank === 'number' && request.rank > sp.rank ? request.rank : sp.rank;
          const variant = request.overlayId || castRank > sp.rank ? (sp.loadVariant?.({ castRank, ...(request.overlayId ? { overlayIds: [request.overlayId] } : {}) }) ?? sp) : sp;
          resolved = variant;
          nativeDmg = await variant.getDamage?.({ target: null, skipDialog: true });
        } catch {
          nativeDmg = null;
        }
        if (!nativeDmg) {
          const spec = itemSpellFallbackDamageSpec(resolved, request.rank ?? request.itemCast.rank ?? null);
          if (spec) {
            const fbFormula = request.critical ? (spec.criticalFormula ?? `2 * (${spec.formula})`) : spec.formula;
            const fbReq: Extract<RollRequest, { kind: 'inline-damage' }> = {
              kind: 'inline-damage',
              formula: fbFormula,
              ...(spec.types.length ? { types: spec.types } : {}),
              title: `${request.critical ? 'Критический урон: ' : ''}${spec.label}`,
              targetId: request.targetId ?? null,
              ...(request.halve ? { halve: true } : {}),
            };
            const fbTarget = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
            if (options.previewOnly) {
              let preview: RollPreview | null = null;
              await performInlineDamage(actor, fbReq, fbTarget, async (p) => {
                const variants = await spellVariantsOf(sp, request.rank ?? request.itemCast!.rank ?? 1);
                if (variants.length) {
                  p.variants = variants;
                  p.selectedVariantId = variants.find((v) => v.overlayId === request.overlayId)?.id ?? variants[0]!.id;
                }
                preview = p;
                return null;
              });
              return { ok: true, preview };
            }
            const ask = options.interactive !== false && !options.input && this.#host.askRoll
              ? (preview: RollPreview) => this.#host.askRoll!(preview)
              : options.input
                ? () => Promise.resolve(options.input!)
                : null;
            const done = await performInlineDamage(actor, fbReq, fbTarget, ask);
            physicalDice.length = 0;
            if (done.cancelled) return { ok: false, cancelled: true };
            const result = damageResult(done.message, done.roll, actor, done.title, done.target);
            if (!result.title) result.title = done.title;
            if (request.halve) this.#halveDamageResult(result);
            if (spec.persistentParts?.length) {
              const pNote = spec.persistentParts.map((p) => `${p.formula} (${p.types.filter((t) => t !== 'persistent').join(', ') || 'продолж.'})`).join(', ');
              result.notes = [...result.notes, { title: 'Продолжительный урон', text: pNote }];
            }
            if (!options.isFollowUpDamage) {
              const shItem = actor.items.get(request.itemCast.itemId);
              if (shItem && isSpellheart(shItem)) {
                const sDoc = fromUuidSync(request.itemCast.spellUuid);
                const shLabel = await applySpellheartCastEffects(actor, shItem, sDoc);
                if (shLabel) result.notes = [...result.notes, { title: 'Сердце заклинаний', text: shLabel }];
              }
            }
            if (!options.isFollowUpDamage) {
              await this.#captureAndResetOneShotToggles(actor, 'spell');
            }
            return { ok: true, result };
          }
        }
      }
    }
    // Если последняя бомба была удалена при броске атаки, но у нас есть её снимок — восстанавливаем во временной копии актёра,
    // чтобы посчитать нативный урон со всеми модификаторами, «Меткостью» следопыта, скрытой атакой, брызгами и заметками бомбы!
    let rollingActor: Any = actor;
    if (request.kind === 'damage' && !rollItem(actor, request) && request.deletedWeaponSnapshot) {
      try {
        const cloneSrc = structuredClone(actor.toObject()) as Any;
        const snap = structuredClone(request.deletedWeaponSnapshot) as Any;
        snap.system = { ...(snap.system ?? {}), quantity: 1 };
        if (snap._id && Array.isArray(cloneSrc.items) && !cloneSrc.items.some((it: Any) => it?._id === snap._id)) {
          cloneSrc.items.push(snap);
        } else if (Array.isArray(cloneSrc.items)) {
          cloneSrc.items.push(snap);
        }
        const ActorClass = this.world.CONFIG.Actor.documentClass;
        const tempActor: Any = new ActorClass(cloneSrc, { strict: false });
        if (rollItem(tempActor, request)) rollingActor = tempActor;
      } catch {
        rollingActor = actor;
      }
    }
    if (request.kind === 'damage' && request.fallbackDamage && !rollItem(rollingActor, request)) {
      const fbFormula = request.critical ? (request.fallbackDamage.criticalFormula || request.fallbackDamage.formula) : request.fallbackDamage.formula;
      const fbReq: Extract<RollRequest, { kind: 'inline-damage' }> = {
        kind: 'inline-damage',
        formula: fbFormula,
        ...(request.fallbackDamage.types?.length ? { types: request.fallbackDamage.types } : {}),
        title: `${request.critical ? 'Критический урон' : 'Урон'}: ${request.fallbackDamage.label}`,
        targetId: request.targetId ?? null,
      };
      const fbTarget = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
      if (options.previewOnly) {
        let preview: RollPreview | null = null;
        await performInlineDamage(actor, fbReq, fbTarget, async (p) => {
          preview = p;
          return null;
        });
        return { ok: true, preview };
      }
      const ask = options.interactive !== false && !options.input && this.#host.askRoll
        ? (preview: RollPreview) => this.#host.askRoll!(preview)
        : options.input
          ? () => Promise.resolve(options.input!)
          : null;
      const done = await performInlineDamage(actor, fbReq, fbTarget, ask);
      physicalDice.length = 0;
      if (done.cancelled) return { ok: false, cancelled: true };
      const result = damageResult(done.message, done.roll, actor, done.title, done.target);
      if (!result.title) result.title = done.title;
      return { ok: true, result };
    }
    // Подпись окна, если система даст общую («Бросок урона»): название заклинания или своя подпись запроса.
    const spellId = request.kind === 'spell-damage' || request.kind === 'spell-attack' ? request.spellId : null;
    if (request.kind === 'spell-attack' || request.kind === 'spell-damage') {
      if (request.itemCast?.kind === 'activation' && !options.previewOnly) {
        const actItem = actor.items.get(request.itemCast.itemId);
        const ready = isActivationReady(actItem);
        if (!ready.ready) {
          return { ok: false, error: `${actItem?.name ?? 'Предмет'}: ${ready.hint ?? 'нельзя активировать сейчас'}` };
        }
      }
    }
    const itemCast = (request.kind === 'spell-damage' || request.kind === 'spell-attack') ? (request.itemCast ?? null) : null;
    const spellObj =
      request.kind === 'spell-damage' || request.kind === 'spell-attack'
        ? (itemCast ? resolveSpellForRequest(actor, request) : (spellId ? (actor.items.get(spellId) ?? null) : null))
        : null;
    let title = (request.kind === 'check' ? request.title : null) ?? (spellObj ? (spellObj.name ?? null) : null);
    let forceBarrageShards: number | null = null;
    let forceBarrageInfo: RollPreview['shardDistribution'] = null;
    if (request.kind === 'spell-damage' && spellObj && (spellObj.slug ?? spellObj.system?.slug) === 'force-barrage') {
      const castRank = Math.max(1, Number(request.rank ?? spellObj.rank ?? 1) || 1);
      const actions = request.actions === 1 || request.actions === 2 || request.actions === 3 ? request.actions : 1;
      const perAction = 1 + Math.floor((castRank - 1) / 2);
      const explicitShards =
        typeof request.shards === 'number' && Number.isFinite(request.shards) && request.shards >= 1
          ? Math.trunc(request.shards)
          : null;
      forceBarrageShards = explicitShards ?? actions * perAction;
      forceBarrageInfo = { total: actions * perAction, perAction, diceFaces: 4, flatPerShard: 1 };
      title =
        explicitShards !== null
          ? `${spellObj.name} (${forceBarrageShards} сн.)`
          : `${spellObj.name} (${actions} действ. · ${forceBarrageShards} сн.)`;
    }
    // Позиция на карте : расстояние, досягаемость, дистанция; у атаки — малое укрытие от существ на пути.
    const attack = request.kind === 'strike' || request.kind === 'spell-attack';
    const target = 'targetId' in request && request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
    let situation: RollSituation | null = null;
    if (!options.ignoreMap && target && (attack || request.kind === 'check')) {
      try {
        situation = rollSituation(actor, target, rollItem(actor, request), { attack });
      } catch (error) {
        Hooks.onError('Engine.rollSituation', error);
      }
    }
    if ((request.kind === 'strike' || request.kind === 'damage') && actor.flags?.lodge?.manualPrecision !== 'on') {
      // Если со старых сохранений остался включён нативный переключатель precision-hunters-edge — сбрасываем, чтобы автомат не давал 1d8 на 2-й и 3-й удары.
      for (const dom of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
        for (const t of Object.values(dom) as Any[]) {
          if (t?.option === 'precision-hunters-edge' && t.checked) {
            await actor.toggleRollOption(String(t.domain), 'precision-hunters-edge', t.itemId ?? null, false);
          }
        }
      }
    }
    let wasFinisherStrike = false;
    let activeFinisherSuboption: string | null = null;
    let finisherToggleDomain: string | null = null;
    let finisherToggleItemId: string | null = null;
    let isRangedStrikeForToggle = false;
    if (request.kind === 'strike' && !options.previewOnly) {
      if (request.finisher) {
        wasFinisherStrike = true;
        activeFinisherSuboption = request.finisherSuboption ?? null;
      }
      const strikeWeapon = rollItem(actor, request);
      isRangedStrikeForToggle = strikeWeapon ? strikeWeapon.isMelee === false : false;
      for (const dom of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
        for (const t of Object.values(dom) as Any[]) {
          if (t?.option === 'finisher' && t.checked) {
            wasFinisherStrike = true;
            finisherToggleDomain = String(t.domain);
            finisherToggleItemId = t.itemId ?? null;
            const sel = (t.suboptions ?? []).find((s: Any) => s.selected);
            activeFinisherSuboption = sel?.value ? String(sel.value) : activeFinisherSuboption;
          }
        }
      }
    }
    const critSpecPreview =
      request.kind === 'damage' && request.critical
        ? detectCriticalSpecialization(actor, rollItem(rollingActor, request), target)
        : null;
    const flatChecks =
      options.skipFlatChecks || options.input?.skipFlatChecks
        ? []
        : this.detectRollFlatChecks(actorId, request, target ? [target.id] : [], { isFollowUpDamage: options.isFollowUpDamage });
    const ammoMode = this.options.ammoReloadModeForActor?.(actorId) ?? { enabled: false, strict: false };
    let ammoWarning: string | null = null;
    let strikeWeaponForAmmo: Any = null;
    let bombFallbackBeforeRoll: { formula: string; criticalFormula?: string | null; types?: string[]; label: string } | null = null;
    let bombItemForRoll: Any = null;
    if (request.kind === 'strike') {
      const w = rollItem(actor, request);
      if (actor.items.get(w?.id)?.flags?.lodge?.fallen) return {ok:false,error:'Сначала подберите оружие в снаряжении'};
      if (w && isAlchemicalBomb(w)) {
        const qty = Math.max(0, Math.trunc(Number(w.quantity ?? w.system?.quantity ?? 1) || 0));
        if (qty <= 0) {
          return { ok: false, error: `Бомбы «${w.name}» закончились (0 шт.)` };
        }
        bombItemForRoll = w;
        if (!options.previewOnly) {
          const dice = Number(w.system?.damage?.dice) || 0;
          const die = String(w.system?.damage?.die ?? '').trim();
          const dt = String(w.system?.damage?.damageType ?? 'fire').trim() || 'fire';
          const splash = Number(w.system?.splashDamage?.value) || 0;
          // Берём реальный расчёт урона с учётом черт вроде Calculated Splash / Burn It! и плоских бонусов.
          let splashTotal = splash;
          let bonusFlat = 0;
          // Calculated Splash (алхимик): брызги = модификатор Интеллекта (если выше базового).
          const hasCalcSplash = (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'calculated-splash');
          if (hasCalcSplash) {
            const intMod = Math.max(0, Number(actor.abilities?.int?.mod ?? 0) || 0);
            splashTotal = Math.max(splashTotal, intMod);
          }
          const hasBurnIt = dt === 'fire' && (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'burn-it');
          if (hasBurnIt) {
            bonusFlat += Math.max(1, Math.floor((Number(w.level ?? 1) || 1) / 2));
          }
          const persistentObj = w.system?.damage?.persistent;
          const persistentParts: string[] = [];
          if (persistentObj && Number(persistentObj.number ?? 0) > 0) {
            const pFaces = Number(persistentObj.faces ?? 0) || 0;
            const pType = String(persistentObj.type ?? dt).trim() || dt;
            const pNum = Number(persistentObj.number);
            persistentParts.push(pFaces > 0 ? `${pNum}d${pFaces}[persistent,${pType}]` : `${pNum}[persistent,${pType}]`);
          }
          if (dice > 0 && /^d\d+$/i.test(die)) {
            const baseFormula = `${dice}${die}${bonusFlat > 0 ? ` + ${bonusFlat}` : ''}`;
            const splashPart = splashTotal > 0 ? ` + ${splashTotal}[splash,${dt}]` : '';
            const persistPart = persistentParts.length ? ` + ${persistentParts.join(' + ')}` : '';
            bombFallbackBeforeRoll = {
              formula: `(${baseFormula})[${dt}]${splashPart}${persistPart}`,
              criticalFormula: `(2 * (${baseFormula}))[${dt}]${splashPart}${persistPart}`,
              types: [dt],
              label: String(w.name ?? 'Бомба'),
            };
          }
        }
      } else if (w && weaponUsesAmmo(w) && (ammoMode.enabled || selectedAmmoItem(actor,w)?.flags?.lodge?.primed)) {
        strikeWeaponForAmmo = w;
        const repeating = isRepeatingWeapon(w);
        const cap = weaponCapacity(w);
        const loaded = weaponLoadedChambers(w);
        const unloaded = repeating
          ? Boolean(w.flags?.lodge?.unloaded)
          : cap > 1
            ? loaded <= 0
            : weaponReloadValue(w) >= 1
              ? Boolean(w.flags?.lodge?.unloaded)
              : false;
        const ammoItem = selectedAmmoItem(actor, w);
        const warns: string[] = [];
        if (unloaded) warns.push(repeating ? 'магазин пуст — перезаряди' : 'оружие разряжено');
        if (!ammoItem) warns.push('нет подходящих боеприпасов');
        if (warns.length) {
          if (ammoMode.strict && !options.previewOnly) {
            return { ok: false, error: `${w.name}: ${warns.join(', ')}` };
          }
          ammoWarning = warns.join('; ');
        }
      }
    }
    const state: RollingState = {
      actor,
      expectedKind: request.kind === 'damage' || request.kind === 'spell-damage' ? 'damage' : 'check',
      input: options.input ?? null,
      interactive: options.interactive ?? !options.input,
      previewOnly: Boolean(options.previewOnly),
      cancelled: false,
      preview: null as RollPreview | null,
      title,
      situation,
      forceBarrageShards,
      critSpec: critSpecPreview,
      ...(flatChecks.length ? { flatChecks } : {}),
    };
    this.#rolling = state;
    this.#takeMessages();
    const strikeWeaponForTargeted =
      request.kind === 'strike' || request.kind === 'damage' ? rollItem(rollingActor, request) : null;
    const isMeleeForTargeted = strikeWeaponForTargeted ? strikeWeaponForTargeted.isMelee !== false : true;
    const targetedOffGuardEff =
      target && request.kind === 'strike'
        ? findTargetedOffGuardEffect(actor, target, isMeleeForTargeted)
        : null;
    const targetedOffGuardLabel = targetedOffGuardEff
      ? String(targetedOffGuardEff.flags?.lodge?.targetedOffGuard?.label ?? 'прицельный эффект')
      : request.kind === 'damage' && request.targetedOffGuard
        ? 'Финт / прицельная атака'
        : null;
    const attackFromStealth =
      !options.previewOnly &&
      (request.kind === 'strike' || request.kind === 'spell-attack') &&
      Boolean(target && stealthStateAgainst(actor, target));
    try {
      const performed = await performRoll(rollingActor, request, {
        cover: options.ignoreMap ? null : (situation?.cover ?? null),
        stealthOffGuard: attackFromStealth,
        targetedOffGuardLabel,
      });
      const messages = this.#takeMessages();
      if (options.previewOnly) {
        if (state.preview && request.kind === 'damage' && request.critical) {
          const strikeWeapon = rollItem(rollingActor, request);
          const cs = detectCriticalSpecialization(actor, strikeWeapon, performed.target);
          if (cs) state.preview.critSpec = cs;
        }
        if (state.preview && (request.kind === 'spell-attack' || request.kind === 'spell-damage') && spellObj) {
          const castRank = Math.max(1, Number(request.rank ?? spellObj.rank ?? 1) || 1);
          const variants = await spellVariantsOf(spellObj, castRank);
          if (variants.length) {
            state.preview.variants = variants;
            const autoUndeadVariant = (() => {
              if (!performed.target || variants.length <= 1) return null;
              const slug = String(spellObj.slug ?? spellObj.system?.slug ?? '').toLowerCase();
              if (!['positive-attunement', 'heal', 'harm'].includes(slug)) return null;
              const targetIsUndead = isVoidHealingOrUndead(performed.target);
              if (slug === 'harm') {
                return targetIsUndead ? variants.find((v) => v.healing) : variants.find((v) => !v.healing);
              }
              return targetIsUndead ? variants.find((v) => !v.healing) : variants.find((v) => v.healing);
            })();
            const chosen =
              (request.variantId ? variants.find((v) => v.id === request.variantId) : null) ??
              (request.actions ? variants.find((v) => v.actions === request.actions && (!request.overlayId || v.overlayId === request.overlayId)) : null) ??
              (request.overlayId ? variants.find((v) => v.overlayId === request.overlayId) : null) ??
              autoUndeadVariant ??
              variants[0]!;
            state.preview.selectedVariantId = chosen?.id ?? null;
          }
          if (forceBarrageInfo) state.preview.shardDistribution = forceBarrageInfo;
          const fixedMaxTargets = spellFixedMaxTargets(spellObj);
          if (fixedMaxTargets) state.preview.maxTargets = fixedMaxTargets;
        }
        if (state.preview && ammoWarning) {
          state.preview.ammoWarning = ammoWarning;
        }
        return { ok: true, preview: state.preview };
      }
      if (state.cancelled) return { ok: false, cancelled: true };
      if (state.flatCheckFailed) {
        const isSpellKind = request.kind === 'spell-attack' || request.kind === 'spell-damage';
        const failedRes = makeFlatCheckFailedResult(
          actor,
          title || performed.title || state.preview?.title || '',
          state.flatCheckFailed,
          state.flatCheckOutcomes ?? [state.flatCheckFailed],
          isSpellKind,
          performed.target ? { id: performed.target.id, name: performed.target.name } : target ? { id: target.id, name: target.name } : null,
        );
        return {
          ok: true,
          result: failedRes,
          flatCheckFailed: state.flatCheckFailed,
          flatCheckRemaining: state.flatCheckRemaining ?? [],
        };
      }
      const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
      let roll = performed.roll ?? message?.rolls?.[0] ?? null;
      if (!roll) return { ok: false, error: 'Бросок не состоялся: у этого действия нет такого броска или не выполнены его условия' };
      const isDamage = request.kind === 'damage' || request.kind === 'spell-damage';
      if (request.kind === 'spell-damage' && request.critical && typeof roll.alter === 'function') {
        const critRoll = roll.alter(2, 0);
        if (critRoll) {
          if (critRoll.options) critRoll.options.degreeOfSuccess = 3;
          roll = critRoll;
          if (message) {
            await message.update({
              rolls: [JSON.stringify(critRoll.toJSON())],
              'flags.pf2e.context.outcome': 'criticalSuccess',
            });
          }
        }
      }
      const result = isDamage ? damageResult(message, roll, actor, performed.title || state.preview?.title || '', performed.target) : checkResult(message, roll, actor, performed.strike, performed.target);
      if(request.kind==='strike' && result.kind==='check' && result.outcome==='criticalSuccess' && request.targetId){
        const defender=this.#actors().get(request.targetId);
        const guard=armorProperty(defender,'greaterFortification','fortification');
        if(guard){
          const dc=guard==='greaterFortification'?14:17;
          const specified=options.input?.fortificationDie;
          const die=Number.isInteger(specified) && specified!>=1 && specified!<=20?specified!:1+Math.floor(Math.random()*20);
          const reduced=die>=dc;
          if(reduced){
            result.unadjustedOutcome??=result.outcome;
            result.outcome='success';result.outcomeLabel='Успех';
            await message?.update?.({'flags.pf2e.context.outcome':'success'});
          }
          result.notes.push({title:'Укрепление',text:defender.name+' · '+die+' против КС '+dc+(reduced?' · обычное попадание':' · критическое попадание')});
        }
      }
      if (forceBarrageShards !== null && title) result.title = title;
      else if (!result.title) result.title = performed.title || state.preview?.title || '';
      // «Позитивная настройка» и аналогичные заклинания с повторяющимся тиком на лечении/уроне:
      // сохраняем метаданные в сообщении (чтобы при нажатии «Лечение» из журнала эффект и поддержание вешались
      // даже без заранее выбранной цели) и, если цель уже выбрана, вешаем сразу через общий каркас.
      if (
        !options.previewOnly &&
        request.kind === 'spell-damage' &&
        result.kind === 'damage' &&
        spellObj
      ) {
        const castRank = Math.max(1, Number(request.rank ?? spellObj.rank ?? 1) || 1);
        const mechDmg = resolveSpellMechanics(spellObj, castRank);
        const vampDmg = mechDmg.tempHpFromDamage;
        if (vampDmg && message && typeof message.update === 'function') {
          await message.update({
            'flags.lodge.vampiricTempHp': {
              casterId: actor.id,
              casterName: actor.name,
              spellName: String(spellObj.name ?? mechDmg.name),
              ratio: vampDmg.ratio,
              duration: vampDmg.duration,
              livingOnly: Boolean(vampDmg.livingOnly),
            },
          });
        }
        const healTick = mechDmg.recurring.find((r) => r.action === 'healing' && r.trigger === 'caster-turn-end');
        if (healTick && mechDmg.dualLivingUndead) {
          const tickFormula = healTick.formula ?? '1d8';
          const stableSpellId = String(spellObj.id ?? '').startsWith('itemspell_')
            ? String(spellObj.uuid ?? spellObj._stats?.compendiumSource ?? spellObj.id)
            : String(spellObj.id);
          if (message && typeof message.update === 'function') {
            await message.update({
              'flags.lodge.positiveAttunementHeal': {
                casterId: actor.id,
                spellId: stableSpellId,
                spellName: String(spellObj.name ?? mechDmg.name),
                rank: castRank,
                tickFormula,
                img: typeof spellObj.img === 'string' && spellObj.img ? spellObj.img : null,
                uuid: typeof spellObj.uuid === 'string' ? spellObj.uuid : null,
              },
            });
          }
          if (result.healing && performed.target && !isVoidHealingOrUndead(performed.target)) {
            const effCreated = await this.#attachPositiveAttunementEffect(actor, performed.target, spellObj, castRank, 'healing', tickFormula, false);
            await ensureSustainedSpell(
              actor,
              {
                spellId: stableSpellId,
                name: String(spellObj.name ?? mechDmg.name),
                rank: castRank,
                durationRounds: healTick.durationRounds ?? 10,
                mode: healTick.mode ?? 'mandatory',
                spellSlug: mechDmg.slug || null,
                resetExisting: true,
                recurring: {
                  kind: 'healing',
                  trigger: 'caster-turn-end',
                  formula: tickFormula,
                  targetIds: [performed.target.id],
                  linkedTargetEffects: effCreated ? [{ actorId: performed.target.id, effectId: effCreated }] : [],
                },
              },
              this.worldTime,
            );
            result.notes = [
              ...result.notes,
              { title: String(spellObj.name ?? mechDmg.name), text: `Поддержание: +${tickFormula} ОЗ в конце каждого твоего хода (до 1 мин.)` },
            ];
          }
        }
      }
      if (request.kind === 'spell-damage' && request.halve && result.kind === 'damage') {
        this.#halveDamageResult(result);
        result.title = `${result.title} (половина)`;
      }
      if (result.kind === 'check' && request.kind === 'spell-attack' && spellObj) {
        const castRank = Math.max(1, Number(request.rank ?? spellObj.rank ?? 1) || 1);
        const variants = await spellVariantsOf(spellObj, castRank);
        const matchedVariant =
          (request.variantId ? variants.find((v) => v.id === request.variantId) : null) ??
          (request.actions ? variants.find((v) => v.actions === request.actions && (!request.overlayId || v.overlayId === request.overlayId)) : null) ??
          (request.overlayId ? variants.find((v) => v.overlayId === request.overlayId) : null);
        const hasDamage =
          matchedVariant ? matchedVariant.hasDamage : Object.keys(spellObj.system?.damage ?? {}).length > 0 || variants.some((v) => v.hasDamage);
        const halfOnFailure = spellHasHalfOnFailure(spellObj, request.actions ?? matchedVariant?.actions ?? null, matchedVariant?.id ?? null);
        const mechAtk = resolveSpellMechanics(spellObj, castRank, {
          actions: request.actions ?? matchedVariant?.actions,
          overlayId: request.overlayId ?? matchedVariant?.overlayId,
        });
        const atkOutcome = result.outcome ?? null;
        const atkTier = atkOutcome ? mechAtk.attackOutcomes[atkOutcome] : undefined;
        result.spell = {
          id: spellObj.id,
          name: spellObj.name,
          rank: castRank,
          overlayId: request.overlayId ?? matchedVariant?.overlayId ?? null,
          actions: request.actions ?? matchedVariant?.actions ?? null,
          variantId: request.variantId ?? matchedVariant?.id ?? null,
          hasDamage,
          ...(halfOnFailure ? { halfOnFailure: true } : {}),
          ...(itemCast ? { itemCast } : {}),
          ...(atkTier?.secondarySave ? { secondarySave: atkTier.secondarySave } : {}),
        };
        // Автоматическое наложение состояний, эффектов и продолж. урона при попадании / крите атаки заклинанием (v0.5.4).
        if (!options.previewOnly && performed.target && atkTier && (atkTier.syntheticEffect || atkTier.conditions?.length || atkTier.effectUuids?.length || atkTier.persistent?.length)) {
          const targetAlive = !(performed.target.type === 'npc' && Number(performed.target.system?.attributes?.hp?.value ?? 0) <= 0);
          if (targetAlive) {
            if (atkTier.syntheticEffect) {
              const source: Any = { type: 'effect', name: spellObj.name, img: spellObj.img, system: {
                slug: 'lodge-attack-' + mechAtk.slug, level: { value: castRank }, rules: structuredClone(atkTier.syntheticEffect.rules),
              } };
              applyDuration(source, atkTier.syntheticEffect.duration ?? { unit: 'rounds', value: 1 });
              const before = effectIds(performed.target);
              await performed.target.createEmbeddedDocuments('Item', [source]);
              await replaceRepeatedEffects(performed.target, before);
            }
            const appliedAtk = await applySpellSaveTier(
              performed.target,
              actor,
              spellObj,
              castRank,
              {
                conditions: atkTier.conditions ?? [],
                effectUuids: atkTier.effectUuids ?? [],
                persistent: atkTier.persistent ?? [],
              },
              mechAtk.sustained,
              { nowSeconds: this.worldTime },
            );
            if (appliedAtk.length) {
              result.notes = [...result.notes, { title: 'Эффект атаки', text: appliedAtk.join(', ') }];
            }
          }
        }
        if (!options.previewOnly && mechAtk.tabletopHint) {
          result.notes = [...result.notes, { title: 'За столом', text: mechAtk.tabletopHint.text }];
        }
        if (!options.previewOnly) {
          await this.#registerSpellSustained(actor, spellObj, castRank, null, { createAuraIfMissing: true });
        }
      }
      if (!options.previewOnly && request.kind === 'strike' && bombItemForRoll) {
        const liveBomb = actor.items.get(bombItemForRoll.id);
        if (liveBomb) {
          const curQty = Math.max(1, Math.trunc(Number(liveBomb.quantity ?? liveBomb.system?.quantity ?? 1) || 1));
          const keepZero = Boolean(this.options.shouldKeepSpentBombs?.(actorId));
          const nextQty = curQty - 1;
          const deletedWeaponSnapshot = nextQty <= 0 && !keepZero ? (structuredClone(liveBomb.toObject()) as Record<string, unknown>) : null;
          if (nextQty > 0) {
            await liveBomb.update({ 'system.quantity': nextQty });
          } else if (keepZero) {
            await liveBomb.update({ 'system.quantity': 0 });
          } else {
            await liveBomb.delete();
          }
          if (result.kind === 'check') {
            if (result.strike && bombFallbackBeforeRoll) {
              result.strike.fallbackDamage = bombFallbackBeforeRoll;
            }
            if (result.strike && deletedWeaponSnapshot) {
              result.strike.deletedWeaponSnapshot = deletedWeaponSnapshot;
            }
            const bombDesc = plainText(String(liveBomb.system?.description?.value ?? ''));
            const riderNotes: string[] = [];
            if (/(?:flat-footed|off-guard|врасплох)/i.test(bombDesc)) riderNotes.push('При попадании: цель застигнута врасплох до начала твоего следующего хода');
            if (/(?:speed\s+penalt|-\d+\s*(?:ft|фт|foot)\s*status\s+penalty\s+to|штраф\s+к\s+скорости)/i.test(bombDesc)) riderNotes.push('При попадании: штраф к скорости цели');
            result.notes = [
              ...result.notes,
              { title: 'Бомба', text: `Потрачена «${liveBomb.name}» (осталось ${nextQty} шт.)${riderNotes.length ? ` · ${riderNotes.join(' · ')}` : ''}` },
            ];
          }
        }
      }
      if (!options.previewOnly && request.kind==='strike' && result.kind==='check' && !bombItemForRoll) {
        const notes=await onStrike(actor,rollItem(actor,request),ammoMode.enabled || Boolean(strikeWeaponForAmmo),result.outcome,this.worldTime);
        if(notes.length)result.notes.push({title:'Снаряжение',text:notes.join(' · ')});
      }
      if (!options.previewOnly && request.kind==='damage' && result.kind==='damage' && message) {
        const actual=rollItem(rollingActor,request);
        const weapon=actor.items.get(actual?.id);
        if(weapon?.type==='weapon') {
          // Запоминаем действительные брызги на момент броска, до возможной смены оружия.
          const shockwave = actual?.isMelee && actual.system.runes?.property?.includes('shockwave') && actual.baseDamage?.damageType === 'bludgeoning'
            ? Math.min(actual.baseDamage.dice, result.instances.reduce((sum, i) => sum + (i.component === 'splash' ? i.total : 0), 0)) : 0;
          const gearHit={actorId:actor.id,weaponId:weapon.id,critical:result.critical,instances:result.instances,
            ...(shockwave > 0 ? { shockwave } : {}),
            ghostOnly:weapon.flags?.lodge?.coat?.slug==='ghost-oil',dose:weapon.flags?.lodge?.coat?.id,inject:weapon.flags?.lodge?.inject?.id,shot:weapon.flags?.lodge?.shot};
          await message.update({'flags.lodge.gearHit':gearHit});
          if(gearHit.shot)await finishShot(actor,weapon);
        }
      }
      if (!options.previewOnly && request.kind === 'strike' && strikeWeaponForAmmo) {
        const liveWeapon = actor.items.get(strikeWeaponForAmmo.id);
        if (liveWeapon) {
          const ammoNotes: string[] = [];
          let specialAmmoUuid: string | null = null;
          if (ammoWarning) ammoNotes.push(`⚠ ${ammoWarning}`);
          const repeating = isRepeatingWeapon(liveWeapon);
          const cap = weaponCapacity(liveWeapon);
          const ammoToSpend = selectedAmmoItem(actor, liveWeapon);
          let magEmpty = false;
          if (ammoToSpend) {
            const ammoIdentified = ammoToSpend.isIdentified !== false;
            const spent = await spendOneAmmo(actor, ammoToSpend, { isRepeating: repeating });
            magEmpty = Boolean(spent.magazineEmpty);
            if (spent.special && ammoIdentified) {
              specialAmmoUuid =
                (typeof ammoToSpend.uuid === 'string' && ammoToSpend.uuid.startsWith('Compendium.') ? ammoToSpend.uuid : null) ??
                (typeof ammoToSpend._stats?.compendiumSource === 'string' ? ammoToSpend._stats.compendiumSource : null) ??
                (typeof ammoToSpend.sourceId === 'string' ? ammoToSpend.sourceId : null);
            }
            ammoNotes.push(
              spent.special
                ? `Боеприпас: ★ ${spent.name} (осталось ${spent.remaining})`
                : `Боеприпас: ${spent.name} (осталось ${spent.remaining})`,
            );
          }
          if (repeating && magEmpty) {
            await liveWeapon.update({ 'flags.lodge.unloaded': true });
            ammoNotes.push('Магазин пуст — нужна перезарядка');
          } else if (repeating && weaponReloadValue(liveWeapon) >= 1) {
            await liveWeapon.update({ 'flags.lodge.unloaded': true });
            ammoNotes.push('Оружие разряжено (взведите болт, перезарядка 1)');
          } else if (cap > 1) {
            const curLoaded = weaponLoadedChambers(liveWeapon);
            const nextLoaded = Math.max(0, curLoaded - 1);
            await liveWeapon.update({
              'flags.lodge.loadedChambers': nextLoaded,
              'flags.lodge.unloaded': nextLoaded <= 0,
            });
            ammoNotes.push(nextLoaded <= 0 ? `Заряды: 0/${cap} — оружие разряжено` : `Заряды: ${nextLoaded}/${cap}`);
          } else {
            const relVal = weaponReloadValue(liveWeapon);
            if (relVal >= 1) {
              await liveWeapon.update({ 'flags.lodge.unloaded': true });
              ammoNotes.push(`Оружие разряжено (перезарядка ${relVal})`);
            }
          }
          if (ammoNotes.length && result.kind === 'check') {
            result.notes = [
              ...result.notes,
              {
                title: 'Боеприпасы',
                text: ammoNotes.join(' · '),
                ...(specialAmmoUuid ? { uuid: specialAmmoUuid } : {}),
              },
            ];
          }
        }
      }
      if (!options.previewOnly && itemCast && (request.kind === 'spell-attack' || (request.kind === 'spell-damage' && !options.isFollowUpDamage))) {
        const shItem = actor.items.get(itemCast.itemId);
        if (shItem && isSpellheart(shItem)) {
          const spellDoc = fromUuidSync(itemCast.spellUuid);
          const bonusLabel = await applySpellheartCastEffects(actor, shItem, spellDoc);
          if (bonusLabel) {
            result.notes = [...result.notes, { title: 'Сердце заклинаний', text: bonusLabel }];
          }
        }
      }
      if (result.kind === 'check' && request.kind === 'strike' && !options.previewOnly && wasFinisherStrike) {
        if (result.strike) {
          result.strike.finisher = true;
          result.strike.finisherSuboption = activeFinisherSuboption;
        }
        const keepPanache = activeFinisherSuboption === 'illimitable' && (result.outcome === 'success' || result.outcome === 'criticalSuccess');
        if (!keepPanache) {
          await removePanacheEffects(actor);
          if (finisherToggleDomain) await actor.toggleRollOption(finisherToggleDomain, 'finisher', finisherToggleItemId, false);
        }
        const isConfident =
          activeFinisherSuboption === 'confident' ||
          activeFinisherSuboption === 'eternal-confidence' ||
          (activeFinisherSuboption === null &&
            (actor.itemTypes?.feat ?? []).concat(actor.itemTypes?.action ?? []).some((x: Any) => x.slug === 'confident-finisher' || x.slug === 'eternal-confidence'));
        if (result.outcome === 'failure' && isConfident) {
          const strikeItem = rollItem(actor, request);
          const itemTraits: string[] = Array.isArray(strikeItem?.system?.traits?.value) ? strikeItem.system.traits.value : [];
          const isAgileOrFinesse = itemTraits.includes('agile') || itemTraits.includes('finesse');
          const hasFlyingBlade = Boolean(actor.rollOptions?.all?.['feat:flying-blade'] || (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'flying-blade'));
          const isMeleeOrThrown = strikeItem?.isMelee !== false || (itemTraits.includes('thrown') && hasFlyingBlade);
          if (isAgileOrFinesse && isMeleeOrThrown) {
            const heroLvl = Math.max(1, Number(actor.level ?? actor.system?.details?.level?.value ?? 1) || 1);
            const diceCount = Math.max(1, Math.trunc(Number(actor.flags?.system?.swashbuckler?.preciseStrike ?? Math.ceil(heroLvl / 4) + 1) || 2));
            const hasPreciseFinisher = Boolean(
              actor.rollOptions?.all?.['feat:precise-finisher'] || (actor.itemTypes?.feat ?? []).some((f: Any) => f.slug === 'precise-finisher'),
            );
            const dmgType = String(strikeItem?.system?.damage?.damageType || 'piercing');
            result.finisherFailureDamage = {
              formula: `${diceCount}d6`,
              types: [dmgType, 'precision'],
              halve: !hasPreciseFinisher,
              title: `Уверенный финишер (провал): ${strikeItem?.name ?? 'удар'}`,
              targetId: performed.target?.id ?? null,
            };
          }
        }
      }
      if (result.kind === 'check' && request.kind === 'strike' && !options.previewOnly) {
        const skip = new Set<string>(['finisher']);
        const wasHuntersAimActive = Boolean(request.huntersAim);
        const reset = await this.#captureAndResetOneShotToggles(actor, 'strike', {
          isRangedStrike: isRangedStrikeForToggle,
          skipOptions: skip,
        });
        if ((wasHuntersAimActive || reset.rollOptions.includes('hunters-aim')) && result.strike) {
          result.strike.huntersAim = true;
        }
        const carriedOpts = [
          ...(request.consumedToggleOptions ?? []),
          ...reset.rollOptions,
        ];
        if (carriedOpts.length && result.strike) {
          result.strike.consumedToggleOptions = [...new Set(carriedOpts)];
        }
        if (reset.resetLabels.length) {
          result.notes = [
            ...result.notes,
            { title: 'Переключатели', text: `Автосброс: ${reset.resetLabels.join(', ')}` },
          ];
        }
      }
      if (request.kind === 'damage' && !options.previewOnly) {
        const reset = await this.#captureAndResetOneShotToggles(actor, 'strike', {
          skipOptions: new Set<string>(['finisher']),
        });
        if (reset.resetLabels.length) {
          result.notes = [
            ...result.notes,
            { title: 'Переключатели', text: `Автосброс: ${reset.resetLabels.join(', ')}` },
          ];
        }
      }
      if ((request.kind === 'spell-attack' || request.kind === 'spell-damage') && !options.previewOnly) {
        const reset = await this.#captureAndResetOneShotToggles(actor, 'spell');
        if (request.kind === 'spell-attack' && result.kind === 'check' && result.spell) {
          const carried = [...(request.consumedToggleOptions ?? []), ...reset.rollOptions];
          if (carried.length) result.spell.consumedToggleOptions = [...new Set(carried)];
        }
        if (reset.resetLabels.length) {
          result.notes = [
            ...result.notes,
            { title: 'Переключатели', text: `Автосброс: ${reset.resetLabels.join(', ')}` },
          ];
        }
      }
      if (result.kind === 'check' && situation && !options.ignoreMap) {
        const final = structuredClone(situation);
        addFlanking(final, message?.flags?.pf2e?.context?.options ?? null);
        result.situation = final;
      }
      if (request.kind === 'strike' && result.kind === 'check' && result.outcome === 'criticalSuccess') {
        const strikeWeapon = rollItem(actor, request);
        const cs = detectCriticalSpecialization(actor, strikeWeapon, performed.target, message?.flags?.pf2e?.context?.options ?? null);
        if (cs) result.critSpec = cs;
      }
      if (
        request.kind === 'strike' &&
        result.kind === 'check' &&
        actor.type === 'npc' &&
        !result.flatCheckFailed &&
        result.outcome !== 'failure' &&
        result.outcome !== 'criticalFailure'
      ) {
        const strikeItem = rollItem(actor, request);
        const followUps = detectStrikeFollowUps(actor, strikeItem, performed.target?.id ?? null);
        if (followUps.length) result.strikeFollowUps = followUps;
      }
      if (request.kind === 'damage' && result.kind === 'damage' && result.critical) {
        const strikeWeapon = rollItem(rollingActor, request);
        const cs = detectCriticalSpecialization(actor, strikeWeapon, performed.target, message?.flags?.pf2e?.context?.options ?? null);
        if (cs) {
          result.critSpec = cs;
          result.notes = result.notes.filter((n) => !/^критическая специализация$/i.test((n.title ?? '').trim()));
        }
      }
      if (
        request.kind === 'damage' &&
        !options.previewOnly &&
        result.kind === 'damage' &&
        result.instances.some((inst) => inst.component === 'precision') &&
        actor.flags?.lodge?.manualPrecision !== 'on' &&
        isHuntedPreyTarget(actor, performed.target)
      ) {
        const pKey = activePrecisionRoundKey();
        if (pKey) {
          const prevCount = actor.flags?.lodge?.precisionHits?.key === pKey ? Number(actor.flags.lodge.precisionHits.count ?? 0) : 0;
          await actor.update({ 'flags.lodge.precisionHits': { key: pKey, count: prevCount + 1 } });
        }
      }
      if (targetedOffGuardEff && request.kind === 'strike' && !options.previewOnly && result.kind === 'check') {
        if (result.strike) result.strike.targetedOffGuard = true;
        const info = targetedOffGuardEff.flags?.lodge?.targetedOffGuard;
        result.notes = [
          ...result.notes,
          { title: String(info?.label ?? 'Врасплох'), text: `Цель застигнута врасплох (−2 к КБ) против этой атаки` },
        ];
        if (info?.consumeOnStrike && target?.items?.has?.(targetedOffGuardEff.id)) {
          await target.deleteEmbeddedDocuments('Item', [String(targetedOffGuardEff.id)]);
        }
      }
      if (attackFromStealth && result.kind === 'check') {
        result.notes = [
          ...result.notes,
          { title: 'Скрытность', text: 'Атака из скрытности: цель застигнута врасплох (−2 к КБ)' },
        ];
      }
      if (!options.previewOnly && shouldBreakStealthOnRoll(request, rollItem(actor, request))) {
        if (hasAnySecretStealth(actor) || actor.getCondition?.('hidden') || actor.getCondition?.('undetected')) {
          await breakStealth(actor);
        }
      }
      if (state.flatCheckOutcomes?.length) {
        result.flatChecks = state.flatCheckOutcomes;
      }
      return { ok: true, result };
    } catch (error) {
      Hooks.onError('Engine.roll', error);
      return { ok: false, error: (error as Error).message };
    } finally {
      physicalDice.length = 0;
      this.#rolling = null;
    }
  }

  /**
   * Автоматическое применение эффекта критической специализации к цели (внутри отдельной транзакции
   * для независимой отмены кнопкой «Отменить» в журнале).
   */
  applyCriticalSpecialization(
    actorId: string,
    targetId: string,
    info: CritSpecInfo,
    options: { dice?: number[] } = {},
  ): Promise<{ ok: boolean; execution?: CritSpecExecution; undo?: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const attacker = this.#actor(actorId);
        const target = this.#actor(targetId);
        const { value: execution, undo } = await this.#tracked(async () => {
          return executeCriticalSpecialization(attacker, target, info, async (stat, dc, title): Promise<CritSpecSaveResult | null> => {
            if (!target.getStatistic?.(stat)) return null;
            const res = await this.#roll(
              targetId,
              { kind: 'check', statistic: stat, dc, originId: actorId, title },
              { interactive: false, ignoreMap: true, input: options.dice ? { dice: options.dice } : {} },
            );
            if (!res.ok || res.result?.kind !== 'check' || !res.result.outcome) return null;
            return {
              statistic: stat,
              label: stat === 'fortitude' ? 'Стойкость' : stat === 'reflex' ? 'Рефлекс' : 'Воля',
              dc,
              total: res.result.total,
              die: res.result.die,
              modifier: res.result.totalModifier,
              outcome: res.result.outcome,
              outcomeLabel: res.result.outcomeLabel ?? '',
            };
          });
        });
        return { ok: true, execution, undo };
      } catch (error) {
        Hooks.onError('Engine.applyCriticalSpecialization', error);
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Починка щита по правилам PF2e Remaster (действие Repair, часть 7.1 + Блок 2.3):
   * КС по уровню щита; Успех = 5 + 5 × ранг Ремесла, Крит. успех = 10 + 10 × ранг, Крит. провал = 2d6 − твёрдость урона щиту.
   * Работает для своего щита или щита союзника (shieldOwnerId).
   */
  repairShieldCheck(
    actorId: string,
    itemId: string,
    options: { input?: RollInput | null; interactive?: boolean; dc?: number; shieldOwnerId?: string | null } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null; repaired?: number; shieldDamage?: number; shieldHpAfter?: number; destroyed?: boolean }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const owner = options.shieldOwnerId ? this.#actor(options.shieldOwnerId) : actor;
        const shield = owner.items.get(itemId);
        if (!shield || shield.type !== 'shield') return { ok: false, error: 'Щит не найден' };
        const max = Number(shield.system?.hp?.max ?? 0) || 0;
        const current = Number(shield.system?.hp?.value ?? 0) || 0;
        if (current <= 0) return { ok: false, error: 'Щит уничтожен (0 ОЗ): починить нельзя' };
        if (current >= max) return { ok: false, error: 'Щит полностью цел' };
        const dc = typeof options.dc === 'number' ? Math.trunc(options.dc) : levelDc(Number(shield.level ?? shield.system?.level?.value ?? 0) || 0, String(shield.rarity ?? shield.system?.traits?.rarity ?? 'common'));
        const { value, undo } = await this.#tracked(async () => {
          const title = owner.id === actor.id ? `Починить: ${shield.name}` : `Починить: ${shield.name} (${owner.name})`;
          const rolled = await this.#roll(actorId, { kind: 'check', statistic: 'crafting', dc, title }, options);
          if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return rolled;
          const rank = Number(actor.system?.skills?.crafting?.rank ?? 0) || 0;
          const outcome = rolled.result.outcome;
          let repaired = 0;
          let shieldDamage = 0;
          let after = current;
          if (outcome === 'criticalSuccess') {
            repaired = 10 + 10 * rank;
            after = Math.min(max, current + repaired);
            await shield.update({ 'system.hp.value': after });
          } else if (outcome === 'success') {
            repaired = 5 + 5 * rank;
            after = Math.min(max, current + repaired);
            await shield.update({ 'system.hp.value': after });
          } else if (outcome === 'criticalFailure') {
            const roll = new G.foundry.dice.Roll('2d6');
            await roll.evaluate();
            const hardness = Number(shield.hardness ?? shield.system?.hardness ?? 0) || 0;
            shieldDamage = Math.max(0, (Number(roll.total) || 0) - hardness);
            after = Math.max(0, current - shieldDamage);
            await shield.update({ 'system.hp.value': after });
          }
          return { ...rolled, repaired, shieldDamage, shieldHpAfter: after, destroyed: after <= 0 };
        });
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Спасбросок от недуга с авто-продвижением стадии . */
  afflictionSave(
    actorId: string,
    afflictionId: string,
    options: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null; outcomeNote?: string; cured?: boolean }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const entry = readAfflictions(actor).find((a) => a.id === afflictionId);
        if (!entry) return { ok: false, error: 'Недуг не найден' };
        const { value, undo } = await this.#tracked(async () => {
          const rolled = await this.#roll(
            actorId,
            {
              kind: 'check',
              statistic: entry.save,
              extraRollOptions:['item:trait:affliction','item:trait:'+(entry.kind==='drug'?'poison':entry.kind)],
              dc: entry.dc,
              title: `Недуг «${entry.name}»`,
              bonus: entry.treatBonus ? { label: 'Лечение болезни', value: entry.treatBonus, type: 'circumstance' } : null,
            },
            options,
          );
          if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return rolled;
          const res = await resolveAfflictionSaveOutcome(actor, afflictionId, rolled.result.outcome, this.worldTime);
          const outcomeNote = res.cured
            ? 'излечён'
            : res.pendingVirulent
              ? `успех (заразная: нужен ещё 1 успех, стадия ${res.newStage})`
              : res.newStage !== res.oldStage
                ? `стадия ${res.oldStage} → ${res.newStage}`
                : `стадия ${res.newStage}`;
          return { ...rolled, outcomeNote, cured: res.cured };
        });
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Бросок и применение урона от стадии недуга . */
  afflictionDamage(
    actorId: string,
    afflictionId: string,
    formula: string,
    title?: string | null,
    options: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null; applied?: AppliedDamage | null }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const entry = readAfflictions(actor).find((a) => a.id === afflictionId);
        const label = title?.trim() || (entry ? `${entry.name} (стадия ${entry.stage})` : 'Урон от недуга');
        const types = [...formula.matchAll(/\[([^\]]+)\]/g)].flatMap((m) => m[1]!.split(',')).map((t) => t.trim().toLowerCase()).filter(Boolean);
        const { value, undo } = await this.#tracked(async () => {
          const ask =
            options.interactive !== false && !options.input && this.#host.askRoll
              ? (preview: RollPreview) => this.#host.askRoll!(preview)
              : options.input
                ? () => Promise.resolve(options.input!)
                : null;
          const done = await performInlineDamage(actor, { kind: 'inline-damage', formula, types, title: label, targetId: actorId }, actor, ask);
          physicalDice.length = 0;
          if (done.cancelled) return { ok: false, cancelled: true };
          const rolledResult = damageResult(done.message, done.roll, actor, done.title, actor);
          if (!rolledResult.title) rolledResult.title = done.title;
          const applied = done.message ? await applyDamage({ targetId: actorId, messageId: done.message.id }, () => this.#takeMessages()) : null;
          if (applied && applied.hp.after <= 0) await this.#removeDeadEnemyFromCombats(actor);
          return { ok: true, result: rolledResult, applied };
        });
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Лечение болезни (Medicine против КС недуга): даёт +2/+4/−2 на следующий спасбросок. */
  treatAffliction(
    actorId: string,
    afflictionId: string,
    options: { input?: RollInput | null; interactive?: boolean } = {},
  ): Promise<RollResponse & { undo?: UndoRecord | null; bonus?: number }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const entry = readAfflictions(actor).find((a) => a.id === afflictionId);
        if (!entry) return { ok: false, error: 'Недуг не найден' };
        const { value, undo } = await this.#tracked(async () => {
          const rolled = await this.#roll(
            actorId,
            { kind: 'check', statistic: 'medicine', dc: entry.dc, title: `Лечить болезнь: ${entry.name}` },
            options,
          );
          if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') return rolled;
          const bonus = await applyTreatAfflictionOutcome(actor, afflictionId, rolled.result.outcome);
          return { ...rolled, bonus };
        });
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Удаляет эффекты, привязанные к поддерживаемым заклинаниям на других целях (напр. «Позитивная настройка»). */
  async #deleteLinkedTargetEffects(linked: { actorId: string; effectId: string }[]): Promise<void> {
    for (const ref of linked) {
      const target = this.#actors().get(ref.actorId);
      if (!target || !target.items.has(ref.effectId)) continue;
      await target.deleteEmbeddedDocuments('Item', [ref.effectId]);
    }
  }

  /** Вешает отслеживаемый эффект «Позитивная настройка» (исцеление или урон жизненностью) на цель. */
  async #attachPositiveAttunementEffect(
    origin: Any,
    target: Any,
    spell: Any,
    castRank: number,
    mode: 'healing' | 'damage',
    tickFormula: string,
    doubled: boolean,
  ): Promise<string | null> {
    if (!origin || !target) return null;
    const stableSpellId = String(spell?.id ?? '').startsWith('itemspell_')
      ? String(spell?.uuid ?? spell?._stats?.compendiumSource ?? spell?.id ?? 'positive-attunement')
      : String(spell?.id ?? 'positive-attunement');
    const existing = (target.itemTypes?.effect ?? []).find(
      (e: Any) =>
        e.flags?.lodge?.sustainedFrom?.casterId === origin.id &&
        e.flags?.lodge?.sustainedFrom?.spellId === stableSpellId,
    );
    if (existing) await target.deleteEmbeddedDocuments('Item', [existing.id]);
    const label =
      mode === 'healing'
        ? `Позитивная настройка (+${tickFormula} ОЗ)`
        : `Позитивная настройка (+${tickFormula}${doubled ? ' ×2' : ''} жизненностью)`;
    const desc =
      mode === 'healing'
        ? `<p>В конце каждого хода ${origin.name} существо восстанавливает ${tickFormula} ОЗ (пока заклинание поддерживается, до 1 минуты).</p>`
        : `<p>В конце каждого хода ${origin.name} существо получает ${tickFormula}${doubled ? ' ×2' : ''} урона жизненностью (пока заклинание поддерживается, до 1 минуты).</p>`;
    const created = await target.createEmbeddedDocuments('Item', [
      {
        type: 'effect',
        name: label,
        img: typeof spell?.img === 'string' && spell.img ? spell.img : 'systems/pf2e/icons/spells/positive-attunement.webp',
        system: {
          description: { value: desc },
          level: { value: Math.max(1, Math.trunc(castRank) || 1) },
          duration: { value: 1, unit: 'minutes', expiry: 'turn-start', sustained: true },
          start: { value: this.worldTime, initiative: null },
          tokenIcon: { show: true },
          rules: [],
          context: {
            origin: { actor: origin.uuid, token: null, item: spell?.uuid ?? null, spellcasting: null, rollOptions: [] },
            target: { actor: target.uuid, token: null },
            roll: null,
          },
        },
        flags: {
          lodge: {
            sustainedFrom: { casterId: origin.id, spellId: stableSpellId },
          },
        },
      },
    ]);
    return created?.[0]?.id ? String(created[0].id) : null;
  }

  /** Возвращает уровень существа, если у указанного действия есть признак «Недееспособность», иначе null. */
  npcActionIncapacitationLevel(actorId: string, actionId: string): number | null {
    const actor = this.#actors().get(actorId);
    if (!actor) return null;
    const item = actor.items.get(actionId);
    if (!item) return null;
    const spec = parseNpcActionSaveOutcome(actor, item);
    if (spec?.incapacitation) return Number(actor.level ?? 0) || 0;
    const traits: string[] = Array.isArray(item.system?.traits?.value) ? item.system.traits.value : [];
    if (traits.includes('incapacitation')) return Number(actor.level ?? 0) || 0;
    return null;
  }

  /** Вычисляет не-мутирующий текстовый прогноз эффектов для одной цели в живом окне спасбросков. */
  previewSaveTargetOutcome(params: {
    targetId: string;
    outcome: SaveOutcomeKey;
    spell?: { actorId: string; spellId: string; rank: number; overlayId?: string | null; variantId?: string | null; itemCast?: ItemCastContext | null } | null;
    itemActivation?: { actorId: string; itemId: string; activationId: string; snapshot?:ItemActivationView } | null;
    gearTrigger?: TriggeredStrikeEffect | null;
    npcAction?: { actorId: string; actionId: string } | null;
    npcAura?: { sourceActorId: string; actionId: string } | null;
    affliction?: ParsedAffliction | null;
  }): string[] {
    const out: string[] = [];
    const target = this.#actors().get(params.targetId);
    if (!target) return out;

    if (params.spell) {
      const origin = this.#actors().get(params.spell.actorId);
      if (origin) {
        const sp = params.spell.itemCast
          ? resolveSpellForRequest(origin, { spellId: params.spell.spellId, rank: params.spell.rank, itemCast: params.spell.itemCast })
          : origin.items.get(params.spell.spellId);
        if (sp) {
          out.push(
            ...previewSpellSaveOutcomeNotes(sp, params.spell.rank, params.outcome, {
              overlayId: params.spell.overlayId,
              variantId: params.spell.variantId,
            }),
          );
        }
      }
    }
    if (params.itemActivation) {
      const origin = this.#actors().get(params.itemActivation.actorId);
      const item = origin?.items?.get?.(params.itemActivation.itemId);
      const raw = item ? findRawActivation(item, params.itemActivation.activationId) : null;
      const tier = (params.itemActivation.snapshot?.save ?? raw?.save)?.outcomes?.[params.outcome];
      if (tier) {
        const condNameRu = (s: string): string => String(G.game?.pf2e?.ConditionManager?.getCondition?.(s)?.name ?? s);
        for (const c of tier.conditions) out.push(`${condNameRu(c.slug)}${c.value ? ` ${c.value}` : ''}`);
        for (const u of tier.effectUuids) {
          const doc = fromUuidSync(u);
          if (doc?.name) out.push(String(doc.name));
        }
      }
    }
    if (params.npcAction) {
      const source = this.#actors().get(params.npcAction.actorId);
      const act = source?.items?.get?.(params.npcAction.actionId);
      const spec = source && act ? parseNpcActionSaveOutcome(source, act) : null;
      if (spec) out.push(...previewNpcSaveOutcomeNotes(spec, params.outcome));
    }
    if (params.npcAura) {
      const source = this.#actors().get(params.npcAura.sourceActorId);
      const auraSpec = source ? this.getNpcAuraSpec(params.npcAura.sourceActorId, params.npcAura.actionId) : null;
      if (auraSpec?.npcSave) {
        out.push(...previewNpcSaveOutcomeNotes(auraSpec.npcSave, params.outcome));
        if (shouldGrantAuraImmunity(auraSpec.immunityOn, params.outcome)) out.push('иммунитет к ауре');
      }
    }
    if (params.affliction && (params.outcome === 'failure' || params.outcome === 'criticalFailure')) {
      const st = params.outcome === 'criticalFailure' && params.affliction.stages.length >= 2 ? 2 : 1;
      out.push(`недуг «${params.affliction.name}» (стадия ${st})`);
    }
    return out;
  }

  /**
   * Атомарное применение последствий спасброска для ОДНОЙ цели:
   * 1) сначала УРОН/ЛЕЧЕНИЕ (с синхронизацией эйдолона и обнаружением посмертных способностей),
   * 2) затем СОСТОЯНИЯ/ЭФФЕКТЫ/НЕДУГИ/АУРА (пропуская дебаффы на погибшем без регенерации NPC
   *    и эффекты, требующие >0 урона, если урон не прошёл).
   * Всё в одной записи отмены — для индивидуальной кнопки «Отменить» в журнале.
   */
  applySaveTargetOutcome(params: {
    targetId: string;
    outcome: SaveOutcomeKey;
    damage?: ApplyDamageRequest | null;
    casterDc?: number;
    spell?: { actorId: string; spellId: string; rank: number; overlayId?: string | null; variantId?: string | null; itemCast?: ItemCastContext | null } | null;
    itemActivation?: { actorId: string; itemId: string; activationId: string; snapshot?:ItemActivationView } | null;
    gearTrigger?: TriggeredStrikeEffect | null;
    npcAction?: { actorId: string; actionId: string } | null;
    npcAura?: { sourceActorId: string; actionId: string } | null;
    affliction?: ParsedAffliction | null;
  }): Promise<{ ok: boolean; error?: string; appliedDamage: AppliedDamage | null; effectNotes: string[]; undo: UndoRecord | null }> {
    return this.#serial(async () => {
      try {
        const effectNotes: string[] = [];
        let appliedDamage: AppliedDamage | null = null;
        const { undo } = await this.#tracked(async () => {
          const targetActor = this.#actors().get(params.targetId);
          if (!targetActor) throw new Error('Цель не найдена');

          let npcDied = false;
          let damageBlocked = false;

          // 1. Урон (или лечение) применяется ПЕРВЫМ.
          if (params.damage) {
            const reqWithDrop: ApplyDamageRequest =
              params.damage.dropHeld === undefined
                ? { ...params.damage, dropHeld: Boolean(this.options.shouldDropHeldOnUnconscious?.(params.targetId)) }
                : params.damage;
            appliedDamage = await applyDamage(reqWithDrop, () => this.#takeMessages());
            await syncEidolonHp(this.#actors().contents, targetActor);
            await this.#removeDeadEnemyFromCombats(targetActor);
            if (!params.damage.heal && appliedDamage.applied <= 0) {
              damageBlocked = true;
            }
            const diedByDamage =
              targetActor.type === 'npc' &&
              !params.damage.heal &&
              appliedDamage.hp.after <= 0 &&
              !isRegenerationActive(targetActor) &&
              (appliedDamage.hp.before > 0 || appliedDamage.regenerationStatus?.state === 'died-deactivated');
            if (diedByDamage) {
              npcDied = true;
              const deaths = detectDeathAbilities(targetActor);
              if (deaths.length) appliedDamage.deathAbilities = deaths;
            } else if (
              targetActor.type === 'npc' &&
              !params.damage.heal &&
              appliedDamage.hp.after <= 0 &&
              !isRegenerationActive(targetActor)
            ) {
              npcDied = true;
            }
          }

          // 2. Затем состояния / эффекты / недуги (с проверками смерти NPC и требования >0 урона).
          const skipDebuffs = npcDied;

          if (params.spell) {
            const origin = this.#actors().get(params.spell.actorId);
            if (origin) {
              const sp = params.spell.itemCast
                ? resolveSpellForRequest(origin, { spellId: params.spell.spellId, rank: params.spell.rank, itemCast: params.spell.itemCast })
                : origin.items.get(params.spell.spellId);
              if (sp) {
                const effRank = Math.max(1, Math.trunc(Number(params.spell.rank || sp.rank || sp.baseRank || 1) || 1));
                const mech = resolveSpellMechanics(sp, effRank);
                const mechTier = mech.saveOutcomes[params.outcome];
                const casterEntryDc = params.casterDc ?? params.spell.itemCast?.dcOverride ?? origin.spellcasting?.contents
                  ?.map((e: Any) => Number(e.statistic?.dc?.value ?? 0))
                  .find((v: number) => v > 0) ?? null;

                // 2a. Единый обработчик повторяющихся тиков на степени успеха (напр. «Позитивная настройка» на нежити)
                if (mechTier?.endsSpell) {
                  effectNotes.push('заклинание завершается');
                }
                if (mechTier?.recurring) {
                  if (skipDebuffs) {
                    effectNotes.push('цель погибла — поддержание не наложено');
                  } else {
                    const rec = mechTier.recurring;
                    const tickFormula = rec.formula ?? '1d8';
                    const doubled = Boolean(rec.doubled);
                    const effId =
                      mech.dualLivingUndead
                        ? await this.#attachPositiveAttunementEffect(origin, targetActor, sp, effRank, 'damage', tickFormula, doubled)
                        : null;
                    const stableSpellId = String(sp.id ?? '').startsWith('itemspell_')
                      ? String(sp.uuid ?? sp._stats?.compendiumSource ?? sp.id)
                      : String(sp.id);
                    await ensureSustainedSpell(
                      origin,
                      {
                        spellId: stableSpellId,
                        name: String(sp.name ?? mech.name),
                        rank: effRank,
                        durationRounds: rec.durationRounds ?? 10,
                        mode: rec.mode ?? 'mandatory',
                        spellSlug: mech.slug || null,
                        resetExisting: true,
                        recurring: {
                          kind: rec.action === 'expand-aura' ? 'reminder' : rec.action,
                          trigger: rec.trigger,
                          formula: tickFormula,
                          damageType: rec.damageType ?? null,
                          doubled,
                          targetIds: [targetActor.id],
                          linkedTargetEffects: effId ? [{ actorId: targetActor.id, effectId: effId }] : [],
                          save: rec.save ?? null,
                          note: rec.note ?? null,
                        },
                      },
                      this.worldTime,
                    );
                    effectNotes.push(rec.note ?? `поддержание: +${tickFormula}${doubled ? ' ×2' : ''} в конце хода`);
                  }
                } else if (!mechTier?.endsSpell) {
                  const spec = resolvedSaveOutcomes(sp, effRank, {
                    overlayId: params.spell.overlayId,
                    variantId: params.spell.variantId,
                  });
                  const tier = spec.outcomes[params.outcome];
                  if (tier && (tier.conditions.length || tier.effectUuids.length || tier.persistent.length || tier.afflictionUuid)) {
                    if (skipDebuffs) {
                      effectNotes.push('цель погибла — состояния не наложены');
                    } else {
                      const applied = await applySpellSaveTier(targetActor, origin, sp, effRank, tier, spec.sustained, {
                        nowSeconds: this.worldTime,
                        casterDc: casterEntryDc,
                      });
                      effectNotes.push(...applied);
                    }
                  }
                  if (!skipDebuffs && !tier?.afflictionUuid && !tier?.conditions?.length && !tier?.persistent?.length && !tier?.effectUuids?.length) {
                    const note = spellTableRuling(sp, effRank, params.outcome, params.spell.overlayId);
                    if (note) effectNotes.push('За столом — ' + note);
                  }
                  if (spec.sustained || mech.expandingAura || mech.incarnate) {
                    await this.#registerSpellSustained(origin, sp, effRank, null, { createAuraIfMissing: true, itemCast: params.spell.itemCast, targetId: targetActor.id, dc: casterEntryDc });
                  }
                }

                // 2b. Вампирские временные ОЗ заклинателю от урона, нанесённого цели
                const vamp = mech.tempHpFromDamage ?? mechTier?.tempHpFromDamage ?? null;
                if (vamp && appliedDamage && appliedDamage.applied > 0 && (!vamp.livingOnly || (!isVoidHealingOrUndead(targetActor) && !isNonlivingConstruct(targetActor)))) {
                  const gain = Math.max(0, Math.floor(appliedDamage.applied * vamp.ratio));
                  if (await this.#grantSpellTempHp(origin, sp.name, gain, vamp.duration)) {
                    effectNotes.push(`${origin.name}: +${gain} врем. ОЗ`);
                  }
                }

                if (params.spell.itemCast) {
                  const item = origin.items.get(params.spell.itemCast.itemId);
                  if (item && isSpellheart(item)) {
                    const doc = fromUuidSync(params.spell.itemCast.spellUuid);
                    if (doc) {
                      const bonusLabel = await applySpellheartCastEffects(origin, item, doc);
                      if (bonusLabel) effectNotes.push(bonusLabel);
                    }
                  }
                }
              }
            }
          }

          if (params.itemActivation) {
            const origin = this.#actors().get(params.itemActivation.actorId);
            const item = origin?.items?.get?.(params.itemActivation.itemId);
            const raw = item ? findRawActivation(item, params.itemActivation.activationId) : null;
            const tier = (params.itemActivation.snapshot?.save ?? raw?.save)?.outcomes?.[params.outcome];
            const used=item??params.itemActivation.snapshot;
            if (origin && used && tier && (tier.conditions.length || tier.effectUuids.length)) {
              if (skipDebuffs) effectNotes.push('цель погибла — состояния не наложены');
              else effectNotes.push(...(await applyActivationSaveTier(targetActor, origin, used, tier)));
            }
          }

          if (params.npcAction) {
            const source = this.#actors().get(params.npcAction.actorId);
            const actionItem = source?.items?.get?.(params.npcAction.actionId);
            const spec = source && actionItem ? parseNpcActionSaveOutcome(source, actionItem) : null;
            if (source && spec) {
              if (skipDebuffs) {
                effectNotes.push('цель погибла — состояния не наложены');
              } else if (spec.requiresDamage && damageBlocked) {
                effectNotes.push('урон не прошёл — эффект не наложен');
              } else {
                effectNotes.push(...(await applyNpcSaveOutcome(targetActor, source, spec, params.outcome, this.worldTime)));
              }
            }
          }

          const trigger=params.gearTrigger;
          const gear=trigger?.gear;
          const origin=trigger && this.#actors().get(trigger.sourceActorId);
          if(gear && origin) {
            effectNotes.push(...await resolveGearTrigger(origin,targetActor,gear,params.outcome,this.worldTime));
            const dmg=gear.arc?{formula:String(gear.arc),type:'electricity'}:gear.damage;
            const multiplier=gear.arc?1:({criticalSuccess:0,success:0.5,failure:1,criticalFailure:2})[params.outcome];
            if(dmg && multiplier){
              const done=await performInlineDamage(origin,{kind:'inline-damage',formula:dmg.formula,types:[dmg.type],title:trigger.name},targetActor,null);
              if(done.message)appliedDamage=await applyDamage({targetId:targetActor.id,messageId:done.message.id,multiplier},()=>this.#takeMessages());
            }
          }
          if (params.affliction && (params.outcome === 'failure' || params.outcome === 'criticalFailure')) {
            if (skipDebuffs) {
              effectNotes.push('цель погибла — недуг не наложен');
            } else if (damageBlocked) {
              effectNotes.push('урон не прошёл — недуг не наложен');
            } else {
              const startStage = params.outcome === 'criticalFailure' && params.affliction.stages.length >= 2 ? 2 : 1;
              const state = await applyAffliction(
                targetActor,
                { ...params.affliction, ...(startStage > 1 ? { onsetStartStage: startStage } : {}) },
                this.worldTime,
              );
              if(state.kind==='poison' && state.stage>0){
                const damage=parseAfflictionStageDamage(state.stages[state.stage-1]??null);
                if(damage){
                  const done=await performInlineDamage(origin??targetActor,{kind:'inline-damage',formula:damage.formula,types:damage.types,title:state.name},targetActor,null);
                  if(done.message){
                    const stageDamage=await applyDamage({targetId:targetActor.id,messageId:done.message.id},()=>this.#takeMessages());
                    effectNotes.push(damage.label+' · '+stageDamage.text);
                    await syncEidolonHp(this.#actors().contents,targetActor);
                    await this.#removeDeadEnemyFromCombats(targetActor);
                  }
                }
              }
              effectNotes.push(
                state.stage === 0
                  ? `наложен недуг «${state.name}» (инкубация)`
                  : `наложен недуг «${state.name}» (стадия ${state.stage})`,
              );
            }
          }
          if (gear && origin && gear.dose && gear.slot && !skipDebuffs && !damageBlocked) {
            const spent = await spendGearTriggerDose(origin, gear, this.worldTime);
            if (spent) effectNotes.push(spent);
          }

          if (params.npcAura) {
            const source = this.#actors().get(params.npcAura.sourceActorId);
            const auraSpec = source ? this.getNpcAuraSpec(params.npcAura.sourceActorId, params.npcAura.actionId) : null;
            if (source && auraSpec) {
              if (skipDebuffs) {
                effectNotes.push('цель погибла — состояния не наложены');
              } else {
                effectNotes.push(...(await applyNpcSaveOutcome(targetActor, source, auraSpec.npcSave, params.outcome, this.worldTime)));
              }
              const auraUpdates: Record<string, unknown> = {};
              if (auraSpec.immunitySeconds && shouldGrantAuraImmunity(auraSpec.immunityOn, params.outcome)) {
                const curImm = { ...readAuraImmunities(targetActor) };
                curImm[auraSpec.id] = {
                  auraName: auraSpec.name,
                  sourceName: source.name,
                  until: this.worldTime + auraSpec.immunitySeconds,
                };
                auraUpdates['flags.lodge.auraImmunities'] = curImm;
                effectNotes.push(`иммунитет к «${auraSpec.name}» на ${auraSpec.immunityLabel ?? `${auraSpec.immunitySeconds} с`}`);
              }
              const auraCombat = this.world.game.combat;
              if (auraCombat?.started) {
                const prevMarks = readAuraRoundMarks(targetActor);
                const nextMarks: Record<string, { encounterId: string; round: number }> = {};
                for (const [k, v] of Object.entries(prevMarks)) {
                  if (v.encounterId === auraCombat.id && Number(v.round) === Number(auraCombat.round)) {
                    nextMarks[k] = v;
                  }
                }
                nextMarks[auraSpec.id] = { encounterId: auraCombat.id, round: auraCombat.round };
                auraUpdates['flags.lodge.auraRoundMarks'] = nextMarks;
              }
              if (Object.keys(auraUpdates).length) await targetActor.update(auraUpdates);
            }
          }
        });

        return { ok: true, appliedDamage, effectNotes, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, appliedDamage: null, effectNotes: [], undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Применяет последствия спасброска способности NPC (напр. «Споры» / «Облако спор» Лешего или недуг от удара). */
  async applyNpcSave(
    sourceActorId: string,
    actionId: string,
    targetId: string,
    outcome: SaveOutcomeKey,
  ): Promise<{ ok: boolean; error?: string; notes: string[]; undo?: UndoRecord | null }> {
    const { value, undo } = await this.#tracked(async () => {
      const target = this.#actors().get(targetId);
      const source = this.#actors().get(sourceActorId);
      if (!target || !source) return { ok: false, error: 'Актёр не найден', notes: [] as string[] };
      const actionItem = source.items.get(actionId);
      const spec = actionItem ? parseNpcActionSaveOutcome(source, actionItem) : null;
      if (!spec) return { ok: false, error: 'Способность со спасброском не найдена', notes: [] as string[] };
      const notes = await applyNpcSaveOutcome(target, source, spec, outcome, this.worldTime);
      return { ok: true, notes };
    });
    return { ...value, undo };
  }

  /**
   * Зачарованный удар Магуса (Spellstrike, Remaster / Impossible Magic):
   * один бросок атаки оружием (удар получает признак arcane) + заклинание 1–2 действия (атака заклинанием ИЛИ спасбросок сразу с 1-го уровня).
   * - Атака заклинанием: итог удара определяет и попадание/крит заклинания;
   * - Спасбросок: при крит. провале удара заклинание срывается, иначе цель (или вся область при Обширном ударе) бросает спасбросок;
   * - Списывает ячейку (если не чары), переводит Зачарованный удар в «Разряжен», сохраняет полный откат (undo).
   */
  magusSpellstrike(
    actorId: string,
    request: {
      strikeIndex: number;
      entryId?: string | null;
      spellId: string;
      rank: number;
      slotIndex?: number | null;
      targetId?: string | null;
      map?: 0 | 1 | 2;
      itemCast?: ItemCastContext | null;
    },
    options: { interactive?: boolean; input?: RollInput | null; previewOnly?: boolean; ignoreMap?: boolean; skipConsume?: boolean } = {},
  ): Promise<
    CommandResult & {
      preview?: RollPreview | null;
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
        itemCast?: ItemCastContext | null;
        spellUuid?: string | null;
      } | null;
    }
  > {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const target = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
        const magusStateRaw = actor.flags?.lodge?.magus;
        if (!options.skipConsume && magusStateRaw && magusStateRaw.charged === false) {
          throw new Error('«Зачарованный удар» разряжен — сначала перезаряди (◆ или заклинанием слияния)');
        }
        const itemCast = request.itemCast ?? null;
        const spell = itemCast
          ? resolveSpellForRequest(actor, { spellId: request.spellId, rank: request.rank, itemCast })
          : actor.items.get(request.spellId);
        if (!spell || spell.type !== 'spell') throw new Error('Заклинание не найдено у Магуса');
        const entry = itemCast ? null : (request.entryId ? actor.items.get(request.entryId) : null);
        if (!itemCast && (!entry || entry.type !== 'spellcastingEntry')) {
          throw new Error('Запись колдовства не найдена');
        }

        const spellTraits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
        const isAttackSpell = spellTraits.includes('attack') || spell.system?.defense?.passive?.statistic === 'ac';
        const saveStat = spell.system?.defense?.save?.statistic ?? null;
        if (!isAttackSpell && !saveStat) {
          throw new Error('Для «Зачарованного удара» нужно заклинание с атакой заклинанием или спасброском');
        }
        const isArea = Boolean(spell.system?.area?.type && Number(spell.system?.area?.value) > 0);
        const hasExpansive = (actor.itemTypes?.feat ?? []).some((f: Any) => String(f.slug ?? '').toLowerCase() === 'expansive-spellstrike');
        const isStarlit = (actor.itemTypes?.feat ?? []).some((f: Any) => String(f.slug ?? '').toLowerCase() === 'starlit-span');

        // Проверяем, что выбранный удар допустим (ближний, либо дальний для Starlit Span).
        // Индексируем видимые удары так же, как strikeViews в view.ts, чтобы скрытая «Безоружная атака» не сдвигала выбор.
        const rawStrikes: Any[] = actor.system?.actions ?? [];
        const visibleStrikes = rawStrikes.filter((s: Any) => s?.type === 'strike' && s.visible !== false);
        const strikeObj = visibleStrikes[request.strikeIndex] ?? rawStrikes[request.strikeIndex];
        if (!strikeObj) throw new Error('Выбранный удар не найден');
        const isRanged = Boolean(strikeObj.item?.isRanged ?? (strikeObj.item?.system?.range && Number(strikeObj.item.system.range) > 0));
        if (isRanged && !isStarlit) {
          throw new Error('Дальний «Зачарованный удар» доступен только гибридному обучению «Звёздный диапазон»');
        }

        // Проверяем, что ячейка не потрачена (до открытия окна броска, ничего не меняя!)
        if (!options.skipConsume && !itemCast && entry && !spell.isCantrip) {
          const cat = String(entry.system?.prepared?.value ?? '');
          if (cat === 'prepared') {
            const grp = Math.max(1, Math.min(10, Math.trunc(request.rank)));
            const prepared: Any[] = entry.system?.slots?.[`slot${grp}`]?.prepared ?? [];
            const idx =
              request.slotIndex !== null && request.slotIndex !== undefined && prepared[request.slotIndex]?.id === spell.id
                ? request.slotIndex
                : prepared.findIndex((s) => s?.id === spell.id && !s.expended);
            if (idx < 0 || prepared[idx]?.expended) {
              throw new Error(`Ячеек с «${spell.name}» ${grp} ранга не осталось`);
            }
          } else if (cat === 'focus' || spell.isFocusSpell) {
            const cost = Math.max(1, Number(spell.system?.cast?.focusPoints ?? 1) || 1);
            const pts = Number(actor.system?.resources?.focus?.value ?? 0) || 0;
            if (pts < cost) throw new Error('Очков фокуса не осталось');
          } else if (cat === 'spontaneous') {
            const grp = Math.max(1, Math.min(10, Math.trunc(request.rank)));
            const left = Number(entry.system?.slots?.[`slot${grp}`]?.value ?? 0) || 0;
            if (left <= 0) throw new Error(`Ячеек ${grp} ранга не осталось`);
          } else if (cat === 'innate') {
            const uses = spell.system?.location?.uses;
            if (uses && Number(uses.max) > 0 && Number(uses.value) <= 0) {
              throw new Error(`«${spell.name}» на сегодня уже сотворено`);
            }
          }
        }

        const effectiveRank = Math.max(1, Math.trunc(Number(request.rank ?? spell.rank ?? 1) || 1));
        const hasDamage = spellHasRealDamage(spell);
        const strikeTitle = `Зачарованный удар (${spell.name}): ${strikeObj.label ?? strikeObj.item?.name ?? 'Удар'}`;
        const strikeReq: RollRequest = {
          kind: 'strike',
          strike: String(strikeObj.slug ?? strikeObj.item?.slug ?? ''),
          itemId: strikeObj.item?.id ? String(strikeObj.item.id) : null,
          variant: Math.min(2, Math.max(0, Math.trunc(request.map ?? 0))) as 0 | 1 | 2,
          targetId: target ? String(target.id) : null,
          spellstrike: true,
        };

        if (options.previewOnly) {
          const prevRes = await this.#roll(actorId, strikeReq, { previewOnly: true, ignoreMap: options.ignoreMap });
          if (!prevRes.ok || !prevRes.preview) return { ok: false, error: prevRes.error ?? 'Не удалось подготовить «Зачарованный удар»' };
          prevRes.preview.title = strikeTitle;
          return { ok: true, preview: prevRes.preview };
        }

        const { value, undo } = await this.#tracked<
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
              itemCast?: ItemCastContext | null;
              spellUuid?: string | null;
            } | null;
          }
        >(async () => {
          // СНАЧАЛА бросок атаки — если пользователь отменил окно, ячейка и заряд НЕ тратятся!
          const rolled = await this.#roll(actorId, strikeReq, {
            interactive: options.interactive,
            input: options.input,
            ignoreMap: options.ignoreMap,
          });
          if (rolled.cancelled) {
            return { ok: false, cancelled: true } as CommandResult & {
              strikeOutcome?: null;
              spellDisrupted?: boolean;
              spellNeedsSave?: boolean;
              saveSpec?: null;
            };
          }
          if (!rolled.ok || rolled.result?.kind !== 'check') {
            throw new Error(rolled.error ?? 'Бросок удара не состоялся');
          }

          const checkRes = rolled.result;
          // Только ПОСЛЕ состоявшегося броска списываем ячейку/предмет и разряжаем «Зачарованный удар».
          if (!options.skipConsume) {
            if (itemCast) {
              await castFromItem(actor, itemCast.itemId, effectiveRank, false, {
                spellUuid: itemCast.spellUuid,
                staffPayMode: itemCast.staffPayMode,
                spontaneousEntryId: itemCast.spontaneousEntryId,
              });
              const shItem = actor.items.get(itemCast.itemId);
              if (shItem && isSpellheart(shItem)) {
                const sDoc = fromUuidSync(itemCast.spellUuid);
                await applySpellheartCastEffects(actor, shItem, sDoc);
              }
            } else {
              await castSpell(actor, request.entryId!, request.spellId, effectiveRank, request.slotIndex ?? null);
            }
            await setMagusCharged(actor, false);
          }

          checkRes.title = strikeTitle;
          if (!checkRes.traits.some((t) => t.slug === 'arcane')) {
            checkRes.traits = [...checkRes.traits, { slug: 'arcane', label: 'Арканный', description: null }];
          }

          const outcome = checkRes.outcome ?? null;
          const spellDisrupted = outcome === 'criticalFailure' && !isAttackSpell;
          const spellUuid = itemCast?.spellUuid ?? (typeof spell.sourceId === 'string' ? spell.sourceId : null);
          let saveSpec: {
            spellId: string;
            rank: number;
            title: string;
            statistic: 'fortitude' | 'reflex' | 'will';
            dc: number;
            basic: boolean;
            hasDamage: boolean;
            targetIds: string[];
            isArea: boolean;
            itemCast?: ItemCastContext | null;
            spellUuid?: string | null;
          } | null = null;
          if (!isAttackSpell && !spellDisrupted && saveStat) {
            const dc =
              (typeof itemCast?.dcOverride === 'number' && itemCast.dcOverride > 0 ? itemCast.dcOverride : null) ??
              (Number(entry?.statistic?.dc?.value ?? actor.system?.attributes?.spellDC?.value ?? actor.classDC?.dc?.value ?? 15) || 15);
            saveSpec = {
              spellId: String(spell.id),
              rank: effectiveRank,
              title: `${spell.name} (Зачарованный удар)`,
              statistic: (['fortitude', 'reflex', 'will'].includes(saveStat) ? saveStat : 'reflex') as 'fortitude' | 'reflex' | 'will',
              dc,
              basic: Boolean(spell.system?.defense?.save?.basic),
              hasDamage,
              targetIds: target ? [String(target.id)] : [],
              isArea: isArea && hasExpansive,
              ...(itemCast ? { itemCast } : {}),
              ...(spellUuid ? { spellUuid } : {}),
            };
          }

          checkRes.spellstrike = {
            spellId: itemCast ? itemCast.spellUuid : String(spell.id),
            spellName: String(spell.name),
            rank: effectiveRank,
            kind: isAttackSpell ? 'attack' : 'save',
            hasDamage,
            halfOnFailure: spellHasHalfOnFailure(spell, 2),
            disrupted: spellDisrupted,
            save: saveSpec
              ? { statistic: saveSpec.statistic, dc: saveSpec.dc, basic: saveSpec.basic, isArea: saveSpec.isArea }
              : null,
            ...(itemCast ? { itemCast } : {}),
            ...(spellUuid ? { spellUuid } : {}),
          };

          const noteText = spellDisrupted
            ? 'Заклинание сорвано критическим провалом удара · «Зачарованный удар» разряжен'
            : isAttackSpell
              ? outcome === 'failure' || outcome === 'criticalFailure'
                ? 'Удар и заклинание промахнулись · «Зачарованный удар» разряжен'
                : '«Зачарованный удар» разряжен · при попадании сложите урон оружия и заклинания для расчёта сопротивлений и слабостей'
              : saveSpec?.isArea
                ? '«Зачарованный удар» разряжен · спасбросок по области (Обширный удар)'
                : '«Зачарованный удар» разряжен · цель бросает спасбросок';
          checkRes.notes = [...checkRes.notes, { title: 'Зачарованный удар', text: noteText }];

          const outcomeRu =
            outcome === 'criticalSuccess'
              ? 'крит. попадание'
              : outcome === 'success'
                ? 'попадание'
                : outcome === 'criticalFailure'
                  ? 'крит. провал'
                  : outcome === 'failure'
                    ? 'промах'
                    : `итог ${checkRes.total}`;
          const suffix = spellDisrupted
            ? ' — заклинание сорвано'
            : isAttackSpell
              ? outcome === 'success' || outcome === 'criticalSuccess'
                ? ' — заклинание тоже попало!'
                : outcome === 'failure' || outcome === 'criticalFailure'
                  ? ' — заклинание промахнулось'
                  : ''
              : saveSpec?.isArea
                ? ' — спасбросок по области (Обширный удар)'
                : ' — цель бросает спасбросок';
          return {
            ok: true,
            rollResult: checkRes,
            strikeOutcome: outcome,
            spellDisrupted,
            spellNeedsSave: Boolean(saveSpec),
            saveSpec,
            note: `${actor.name}: Зачарованный удар (${spell.name}) — ${outcomeRu}${suffix} (разряжен)`,
          };
        });
        if (value.cancelled) {
          if (undo) await this.#revertUndoInline(undo);
          return { ok: false, cancelled: true, undo: null };
        }
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Основная цель уже получила брызги в составе удара. Соседи делят с ней одну отмену. */
  async #applyShockwave(actor: Any, target: Any, amount: number, applied: AppliedDamage): Promise<void> {
    const neighbors = adjacentCreatures(target, actor.id);
    const notes = applied.autoCriticalNotes ??= [];
    if (!neighbors) {
      notes.push(`Ударная волна · без карты проверьте соседей цели в 5 футах. По ${amount} дробящего урона брызгами, кроме владельца.`);
      return;
    }
    if (!neighbors.length) return;
    const { message } = await performInlineDamage(actor, {
      kind: 'inline-damage', formula: String(amount), types: ['bludgeoning', 'splash'], title: 'Ударная волна',
    }, null, null);
    for (const neighbor of neighbors) {
      const damage = await applyDamage({
        messageId: message.id, targetId: neighbor.id, dropHeld: Boolean(this.options.shouldDropHeldOnUnconscious?.(neighbor.id)),
      }, () => this.#takeMessages());
      await syncEidolonHp(this.#actors().contents, neighbor);
      await this.#removeDeadEnemyFromCombats(neighbor);
      notes.push(`Ударная волна · ${neighbor.name} · ${damage.applied} дробящего урона брызгами`);
    }
  }

  /** Применяет урон или лечение к цели: «урон / половина / двойной / блок щитом». */
  applyDamage(request: ApplyDamageRequest): Promise<{ ok: boolean; error?: string; result?: AppliedDamage; undo?: UndoRecord | null }> {
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(async () => {
          const reqWithDrop: ApplyDamageRequest =
            request.dropHeld === undefined
              ? { ...request, dropHeld: Boolean(this.options.shouldDropHeldOnUnconscious?.(request.targetId)) }
              : request;
          const targetActor = this.#actors().get(request.targetId);
          const damageMessage=request.messageId?this.world.game.messages?.get?.(request.messageId):null;
          const hit=damageMessage?.flags?.lodge?.gearHit;
          const sourceContext=damageMessage?.flags?.pf2e?.context;
          const magicalHeal=request.heal && damageMessage && targetActor && !request.sharedPoolPrior &&
            (damageMessage.item?.type==='spell'||sourceContext?.sourceType==='spell'||sourceContext?.type==='spell-damage'||
              sourceContext?.options?.includes?.('item:type:spell')||sourceContext?.options?.includes?.('origin:item:type:spell'));
          const priorHealing:string[]=targetActor?.flags?.lodge?.moonHealing??[];
          const moonBonus=magicalHeal && damageMessage.rolls?.[0]?.total>0 && !priorHealing.includes(damageMessage.id)?
            moonweaveHealing(targetActor):0;
          if(hit?.ghostOnly && !request.heal && targetActor && !targetActor.traits?.has?.('incorporeal') && !targetActor.system?.traits?.value?.includes?.('incorporeal')){
            throw new Error('Призрачное масло · оружие не причиняет вреда телесной цели');
          }
          const incoming=hit?.lifeShot?{...reqWithDrop,heal:true}:hit?.noDamage?{targetId:request.targetId,amount:0}:
            moonBonus?{...reqWithDrop,addend:(reqWithDrop.addend??0)-moonBonus}:reqWithDrop;
          const applied = await applyDamage(incoming, () => this.#takeMessages());
          if(moonBonus && applied.hp.after>applied.hp.before){
            // В запись отмены входят изменения листа. Не оставляем отметку на самом сообщении.
            const liveIds=priorHealing.filter(id=>this.world.game.messages?.has(id));
            await targetActor.update({'flags.lodge.moonHealing':[...liveIds,damageMessage.id]});
            (applied.autoCriticalNotes??=[]).push('Лунное плетение · бонус к лечению '+moonBonus+' ОЗ');
          }
          if(targetActor && applied.applied>0 && !request.heal && !hit?.lifeShot){
            const oils=targetActor.itemTypes.effect.filter((a:Any)=>a.slug?.startsWith('lodge-wait-life-boosting-oil-') && !a.isExpired);
            for(const oil of oils){
              const value=({lesser:3,moderate:6,greater:10,major:15} as Record<string,number>)[oil.slug.split('-').at(-1)];
              if(!value)continue;
              const timeLeft=Math.min(24,Number(oil.remainingDuration?.remaining??24));
              if(timeLeft<=0)continue;
              await oil.update({'system.slug':'lodge-active-life-boosting-oil','system.rules':[{key:'FastHealing',value}],
                'system.start.value':this.worldTime,'system.duration':{unit:'rounds',value:Math.ceil(timeLeft/6),expiry:'turn-end',sustained:false}});
              (applied.autoCriticalNotes??=[]).push(oil.name+' · началось быстрое исцеление '+value);
            }
          }
          if(targetActor && applied.applied>0 && !request.heal && !hit?.noDamage && hit?.instances?.some((i:Any)=>
            !i.persistent && !i.component && ['piercing','slashing'].includes(i.type) &&
            i.total+applied.adjustments.filter(a=>a.type===i.type||a.type==='physical').reduce((n,a)=>n+Math.min(0,a.adjustment),0)>0)
            && targetActor.itemTypes.effect.some((a:Any)=>a.slug?.startsWith('effect-sanguine-mutagen-') && !a.isExpired)){
            const bleeding=targetActor.itemTypes.condition.some((a:Any)=>a.system.persistent?.damageType==='bleed');
            if(!bleeding){
              const src=G.game.pf2e.ConditionManager.getCondition('persistent-damage').toObject();
              delete src._id;
              src.system.persistent={formula:'1d6',damageType:'bleed',dc:15};
              await targetActor.createEmbeddedDocuments('Item',[src]);
            }
            (applied.autoCriticalNotes??=[]).push('Кровяной мутаген · '+(bleeding?'сравните силу продолжающегося кровотечения с 1d6':'кровотечение 1d6'));
          }
          if(hit?.lifeShot && targetActor){
            const name=hit.shot.ammo;
            const bonus=({minor:1,lesser:1,moderate:2,greater:2,major:3,true:4} as Record<string,number>)[name.split('-').at(-1)]!;
            const before=effectIds(targetActor);
            await targetActor.createEmbeddedDocuments('Item',[{type:'effect',name:combatCard(name)!.name,system:{
              slug:'lodge-life-shot',duration:{unit:'minutes',value:1,expiry:'turn-start',sustained:false},
              rules:[{key:'FlatModifier',selector:'saving-throw',value:bonus,type:'item',predicate:[{or:['item:trait:disease','item:trait:poison']}]}]}}]);
            await replaceRepeatedEffects(targetActor,before);
          }
          if (targetActor) {
            await syncEidolonHp(this.#actors().contents, targetActor);
            await this.#removeDeadEnemyFromCombats(targetActor);
            const msg = request.messageId ? this.world.game.messages?.get?.(request.messageId) : null;
            // Вампирские временные ОЗ заклинателю при нанесении урона (например, «Вампирский пир», «Кровавый пир»).
            const vampMeta = !request.heal ? (msg?.flags?.lodge?.vampiricTempHp ?? null) : null;
            if (vampMeta && applied.applied > 0 && (!vampMeta.livingOnly || (!isVoidHealingOrUndead(targetActor) && !isNonlivingConstruct(targetActor)))) {
              const caster = this.#actors().get(vampMeta.casterId);
              if (caster) {
                const gain = Math.max(0, Math.floor(applied.applied * Number(vampMeta.ratio ?? 0.5)));
                if (await this.#grantSpellTempHp(caster, vampMeta.spellName, gain, vampMeta.duration ?? { value: 1, unit: 'minutes' })) {
                  applied.autoCriticalNotes = [
                    ...(applied.autoCriticalNotes ?? []),
                    `${vampMeta.spellName}: ${caster.name} получает ${gain} врем. ОЗ`,
                  ];
                }
              }
            }
            // Если «Позитивная настройка» (лечение) бросали без заранее выбранной цели,
            // подхватываем живую цель прямо при нажатии «Лечение» в журнале.
            const paMeta = request.heal ? (msg?.flags?.lodge?.positiveAttunementHeal ?? null) : null;
            if (paMeta && !isVoidHealingOrUndead(targetActor)) {
              const caster = this.#actors().get(paMeta.casterId);
              if (caster) {
                const effCreated = await this.#attachPositiveAttunementEffect(
                  caster,
                  targetActor,
                  { id: paMeta.spellId, uuid: paMeta.uuid, img: paMeta.img, name: paMeta.spellName },
                  paMeta.rank,
                  'healing',
                  paMeta.tickFormula,
                  false,
                );
                await ensureSustainedSpell(
                  caster,
                  {
                    spellId: paMeta.spellId,
                    name: paMeta.spellName,
                    rank: paMeta.rank,
                    durationRounds: 10,
                    mode: 'mandatory',
                    spellSlug: 'positive-attunement',
                    resetExisting: true,
                    recurring: {
                      kind: 'healing',
                      trigger: 'caster-turn-end',
                      formula: paMeta.tickFormula,
                      targetIds: [targetActor.id],
                      linkedTargetEffects: effCreated ? [{ actorId: targetActor.id, effectId: effCreated }] : [],
                    },
                  },
                  this.worldTime,
                );
                applied.autoCriticalNotes = [
                  ...(applied.autoCriticalNotes ?? []),
                  `Позитивная настройка: поддержание +${paMeta.tickFormula} ОЗ в конце каждого хода ${caster.name}`,
                ];
              }
            }
            // Если существо погибло (упало с >0 до 0 ОЗ или было добито при отключённой регенерации) — посмертные способности.
            const diedByDamage =
              targetActor.type === 'npc' &&
              !request.heal &&
              applied.hp.after <= 0 &&
              !isRegenerationActive(targetActor) &&
              (applied.hp.before > 0 || applied.regenerationStatus?.state === 'died-deactivated');
            // Если по цели реально прошло >0 урона ИЛИ это критическое попадание — проверяем эффекты удара и пассивные крит-способности.
            if (msg && !request.heal) {
              const attacker = msg?.actor ?? (msg?.speaker?.actor ? this.#actors().get(msg.speaker.actor) : null);
              const strikeItem = msg?.item ?? null;
              const isCriticalHit = Boolean(
                request.critical ||
                  msg?.flags?.pf2e?.context?.outcome === 'criticalSuccess' ||
                  msg?.rolls?.[0]?.options?.degreeOfSuccess === 3,
              );
              if (attacker && strikeItem && (applied.applied > 0 || isCriticalHit)) {
                const triggered = detectStrikeTriggeredEffects(attacker, strikeItem, targetActor.id, {
                  critical: isCriticalHit,
                  damageApplied: applied.applied,
                });
                if (triggered.length) applied.triggeredStrikeEffects = triggered;

                // Авто-применение пассивных критических способностей без спасброска (внутри того же undo!).
                if (isCriticalHit && !diedByDamage && (targetActor.type !== 'npc' || applied.hp.after > 0 || isRegenerationActive(targetActor))) {
                  const autoCrits = detectAutoCriticalStrikeEffects(attacker, strikeItem, {
                    critical: true,
                    damageApplied: applied.applied,
                  });
                  const autoNotes: string[] = [];
                  for (const ac of autoCrits) {
                    const actionRef = {
                      id: ac.actionId,
                      slug: ac.actionSlug,
                      name: ac.name,
                      level: Number(attacker.level ?? 0) || 0,
                      uuid: attacker.items?.get?.(ac.actionId)?.uuid ?? null,
                    };
                    const appliedParts: string[] = [];
                    if (ac.conditions.length) {
                      const cn = await applyActivationConditions(targetActor, attacker, actionRef, ac.conditions, { nowSeconds: this.worldTime });
                      appliedParts.push(...cn);
                    }
                    for (const p of ac.persistent) {
                      const existing = (targetActor.itemTypes?.condition ?? []).find(
                        (c: Any) => c.slug === 'persistent-damage' && c.system?.persistent?.damageType === p.damageType,
                      );
                      if (existing) {
                        await existing.update({ 'system.persistent.formula': p.formula, 'system.persistent.dc': p.dc });
                      } else {
                        const baseCond = G.game?.pf2e?.ConditionManager?.getCondition?.('persistent-damage');
                        if (baseCond) {
                          const src = baseCond.toObject();
                          delete src._id;
                          src.system = { ...(src.system ?? {}), persistent: { formula: p.formula, damageType: p.damageType, dc: p.dc } };
                          await targetActor.createEmbeddedDocuments('Item', [src]);
                        }
                      }
                      appliedParts.push(`продолж. урон ${p.formula} (${p.damageType})`);
                    }
                    if (appliedParts.length) {
                      autoNotes.push(`${ac.name}: ${appliedParts.join(', ')}`);
                    }
                  }
                  if (autoNotes.length) {
                    applied.autoCriticalNotes = [...(applied.autoCriticalNotes ?? []), ...autoNotes];
                  }
                }
              }
            }
            const gearHit=msg?.flags?.lodge?.gearHit;
            if(gearHit && !gearHit.lifeShot && !request.heal && request.multiplier!==0){
              const attacker=this.#actors().get(gearHit.actorId);
              if(attacker)await gearHitEffects(attacker,targetActor,gearHit,applied,this.worldTime);
              if (attacker && gearHit.shockwave > 0 && !gearHit.noDamage) {
                await this.#applyShockwave(attacker, targetActor, gearHit.shockwave, applied);
              }
              // Нервирующая руна (доспех): попавший ближним ударом получает −1 обстоятельства к следующему удару по владельцу.
              if (attacker && applied.applied > 0 && !gearHit.noDamage && armorProperty(targetActor, 'unnerving')) {
                const weapon = attacker.items?.get?.(gearHit.weaponId);
                if (!weapon?.isRanged) {
                  await attacker.createEmbeddedDocuments('Item', [{
                    type: 'effect', name: 'Нервирующая руна (−1 к следующему ближнему удару)',
                    system: {
                      slug: 'lodge-unnerving',
                      duration: { value: 1, unit: 'rounds', expiry: 'turn-end', sustained: false },
                      rules: [{ key: 'FlatModifier', selector: 'melee-attack-roll', type: 'circumstance', value: -1, predicate: ['target:id:' + targetActor.id] }],
                    },
                    flags: { lodge: { targetActorId: targetActor.id } },
                  }]);
                  applied.autoCriticalNotes = [...(applied.autoCriticalNotes ?? []), 'Нервирующая руна · −1 обстоятельства к следующему ближнему удару по владельцу'];
                }
              }
              // Мутагенный восстановитель: при получении урона другой из 5 энергий сопротивление 5 переключается на неё.
              if (applied.applied > 0 && !request.heal) {
                const renov = (targetActor.itemTypes?.effect ?? []).find((e: Any) => (e.slug === 'lodge-mutagenic-renovator' || e.system?.slug === 'lodge-mutagenic-renovator') && !e.isExpired);
                if (renov) {
                  const elems = ['acid', 'cold', 'electricity', 'fire', 'sonic'];
                  const hitElem = (gearHit.instances ?? []).find((i: Any) => elems.includes(i.type) && i.total > 0)?.type;
                  if (hitElem && renov.system?.rules?.[0]?.type !== hitElem) {
                    const elemRu: Record<string, string> = { acid: 'кислота', cold: 'холод', electricity: 'электричество', fire: 'огонь', sonic: 'звук' };
                    await renov.update({
                      name: `Мутагенный восстановитель (${elemRu[hitElem] ?? hitElem} 5)`,
                      'system.rules': [{ key: 'Resistance', type: hitElem, value: 5 }],
                    });
                    applied.autoCriticalNotes = [...(applied.autoCriticalNotes ?? []), `Мутагенный восстановитель · сопротивление переключено на ${elemRu[hitElem] ?? hitElem} 5`];
                  }
                }
              }
            }
            if (diedByDamage) {
              const deaths = detectDeathAbilities(targetActor);
              if (deaths.length) applied.deathAbilities = deaths;
            }
          }
          return applied;
        });
        return { ok: true, result: value, undo };
      } catch (error) {
        Hooks.onError('Engine.applyDamage', error);
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Блок 6.1: Продолжение удара существа (Хватание, Сбивание с ног, Толчок) — строго по Ремастеру:
   * проверка Атлетики существа БЕЗ штрафа за множественную атаку (ШМА) против Стойкости/Рефлекса цели.
   */
  runStrikeFollowUp(
    actorId: string,
    spec: StrikeFollowUpSpec,
    options: { targetId?: string | null; interactive?: boolean; input?: RollInput | null } = {},
  ): Promise<CommandResult & { notes?: string[]; targetName?: string }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const effectiveTargetId = options.targetId ?? spec.targetId;
        if (!effectiveTargetId) throw new Error('Сначала выбери цель');
        const target = this.#actor(effectiveTargetId);
        const statKey = spec.kind === 'knockdown' ? 'reflex' : 'fortitude';
        const dcStat = target.getStatistic?.(statKey) ?? target.system?.saves?.[statKey];
        const targetDc = typeof dcStat?.dc?.value === 'number'
          ? Math.trunc(dcStat.dc.value)
          : typeof dcStat?.dc === 'number'
            ? Math.trunc(dcStat.dc)
            : (typeof dcStat?.value === 'number' ? Math.trunc(dcStat.value) + 10 : 10);
        const actionLabel =
          spec.kind === 'grab'
            ? (spec.improved ? 'Улучшенное хватание' : 'Хватание')
            : spec.kind === 'knockdown'
              ? (spec.improved ? 'Улучшенное сбивание с ног' : 'Сбивание с ног')
              : (spec.improved ? 'Улучшенный толчок' : 'Толчок');
        const useInteractive = options.interactive ?? !this.options.creaturesWithoutDialog;

        const { value, undo } = await this.#tracked(async () => {
          const rolled = await this.#roll(
            actorId,
            {
              kind: 'check',
              statistic: 'athletics',
              dc: targetDc,
              title: `${actionLabel}: ${target.name}`,
              targetId: target.id,
            },
            {
              interactive: useInteractive,
              ...(options.input !== undefined ? { input: options.input } : {}),
            },
          );
          if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') {
            return { cancelled: rolled.cancelled, notes: [] as string[], rollResult: undefined };
          }
          const outcome = rolled.result.outcome ?? 'failure';
          const notes: string[] = [];
          if (spec.kind === 'grab') {
            if (outcome === 'criticalSuccess') {
              await removeConditionAndGrantingEffects(target, ['grabbed']);
              await applyTimedConditionEffect(target, actor, 'restrained', { value: 1, unit: 'rounds', expiry: 'turn-end' }, 'Хватание', 'lodge-grapple-restrained', { grapplerId: actor.id });
              notes.push(`${target.name}: Сдержан до конца следующего хода ${actor.name}`);
            } else if (outcome === 'success') {
              await applyTimedConditionEffect(target, actor, 'grabbed', { value: 1, unit: 'rounds', expiry: 'turn-end' }, 'Хватание', 'lodge-grapple-grabbed', { grapplerId: actor.id });
              notes.push(`${target.name}: Схвачен до конца следующего хода ${actor.name}`);
            } else {
              notes.push(`${target.name}: не удалось схватить`);
            }
          } else if (spec.kind === 'knockdown') {
            if (outcome === 'criticalSuccess') {
              if (!target.getCondition?.('prone')) await target.increaseCondition('prone');
              notes.push(`${target.name}: Сбит с ног (+ 1d6 дробящего урона от критического сбивания с ног)`);
            } else if (outcome === 'success') {
              if (!target.getCondition?.('prone')) await target.increaseCondition('prone');
              notes.push(`${target.name}: Сбит с ног`);
            } else if (outcome === 'criticalFailure') {
              if (!actor.getCondition?.('prone')) await actor.increaseCondition('prone');
              notes.push(`${actor.name}: Сбит с ног (критический провал)`);
            } else {
              notes.push(`${target.name}: устоял на ногах`);
            }
          } else if (spec.kind === 'push') {
            const feet = Math.max(5, Math.trunc(spec.pushFeet ?? 5));
            if (outcome === 'criticalSuccess') {
              notes.push(`Крит. успех: оттолкните ${target.name} на ${feet * 2} фт.`);
            } else if (outcome === 'success') {
              notes.push(`Успех: оттолкните ${target.name} на ${feet} фт.`);
            } else if (outcome === 'criticalFailure') {
              if (!actor.getCondition?.('prone')) await actor.increaseCondition('prone');
              notes.push(`${actor.name}: Сбит с ног (критический провал)`);
            } else {
              notes.push(`${target.name}: не сдвинулся с места`);
            }
          }
          if (notes.length) rolled.result.notes = [...rolled.result.notes, ...notes.map((text) => ({ title: actionLabel, text }))];
          return { cancelled: false, notes, rollResult: rolled.result };
        });

        if (value.cancelled) return { ok: false, cancelled: true, canceled: true, undo: null };
        return {
          ok: true,
          undo,
          notes: value.notes,
          targetName: target.name,
          note: value.notes.join(' · ') || undefined,
          ...(value.rollResult ? { rollResult: value.rollResult } : {}),
        };
      } catch (error) {
        Hooks.onError('Engine.runStrikeFollowUp', error);
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Блок 6.4: Возвращает описание боевой ауры существа по идентификатору действия (для броска урона и последствий).
   */
  getNpcAuraSpec(sourceActorId: string, actionId: string): MonsterAuraSpec | null {
    const source = this.#actors().get(sourceActorId);
    if (!source) return null;
    const found = detectMonsterSaveAuras(source).find((a) => a.actionId === actionId);
    if (found) return found;
    const item = source.items?.get?.(actionId);
    if (!item) return null;
    const npcSave = parseNpcActionSaveOutcome(source, item);
    if (!npcSave) return null;
    return {
      id: `${String(source.id)}:${String(item.id)}`,
      sourceActorId: String(source.id),
      sourceActorName: String(source.name ?? 'Существо'),
      actionId: String(item.id),
      name: String(item.name ?? npcSave.name),
      radiusFeet: 0,
      statistic: npcSave.statistic,
      dc: npcSave.dc,
      basic: npcSave.basic,
      immunitySeconds: null,
      immunityLabel: null,
      immunityOn: 'any',
      npcSave,
    };
  }

  /**
   * Блок 6.4: Применяет последствия спасброска боевой ауры существа, временный иммунитет и отметку раунда.
   * Вызывается внутри `#tracked` из `saveRoll` (так «Отменить» снимает и состояния, и иммунитет, и отметку раунда).
   */
  applyNpcAuraSaveOutcome(
    sourceActorId: string,
    actionId: string,
    targetId: string,
    outcome: SaveOutcomeKey,
  ): Promise<{ ok: boolean; notes: string[]; undo?: UndoRecord | null }> {
    return this.#serial(async () => {
      const source = this.#actors().get(sourceActorId);
      const target = this.#actors().get(targetId);
      if (!source || !target) return { ok: false, notes: [], undo: null };
      const aura = this.getNpcAuraSpec(sourceActorId, actionId);
      if (!aura) return { ok: false, notes: [], undo: null };
      const { value: notes, undo } = await this.#tracked(async () => {
        const appliedNotes = await applyNpcSaveOutcome(target, source, aura.npcSave, outcome, this.worldTime);
        const updates: Record<string, unknown> = {};
        if (aura.immunitySeconds && shouldGrantAuraImmunity(aura.immunityOn, outcome)) {
          const map = { ...readAuraImmunities(target) };
          map[aura.id] = {
            auraName: aura.name,
            sourceName: source.name,
            until: this.worldTime + aura.immunitySeconds,
          };
          updates['flags.lodge.auraImmunities'] = map;
          appliedNotes.push(`иммунитет к «${aura.name}» на ${aura.immunityLabel ?? `${aura.immunitySeconds} с`}`);
        }
        const combat = this.world.game.combat;
        if (combat?.started) {
          const prevMarks = readAuraRoundMarks(target);
          const nextMarks: Record<string, { encounterId: string; round: number }> = {};
          for (const [k, v] of Object.entries(prevMarks)) {
            if (v.encounterId === combat.id && Number(v.round) === Number(combat.round)) {
              nextMarks[k] = v;
            }
          }
          nextMarks[aura.id] = { encounterId: combat.id, round: combat.round };
          updates['flags.lodge.auraRoundMarks'] = nextMarks;
        }
        if (Object.keys(updates).length) await target.update(updates);
        return appliedNotes;
      });
      return { ok: true, notes, undo };
    });
  }

  /** Эксплуатировать уязвимость (Тауматург): проверка Эзотерических знаний против КС существа. */
  exploitVulnerability(
    actorId: string,
    targetId: string,
    prefer: 'auto' | 'mortal' | 'antithesis' = 'auto',
    options: { interactive?: boolean; input?: RollInput | null } = {},
  ): Promise<
    CommandResult & {
      applied?: 'mortal' | 'antithesis' | 'crit-fail' | 'fail';
      value?: number;
      weaknesses?: ThaumaturgeWeaknessInfo[];
    }
  > {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const target = this.#actor(targetId);
        const dc = exploitDcForTarget(target);
        const skill = findEsotericSkill(actor);
        const { value, undo } = await this.#tracked(async () => {
          const rolled = await this.#roll(
            actorId,
            { kind: 'check', statistic: skill.slug, dc, title: `Эксплуатировать уязвимость: ${target.name}`, targetId },
            options,
          );
          if (!rolled.ok || rolled.cancelled || rolled.result?.kind !== 'check') {
            return { cancelled: rolled.cancelled, applied: undefined, value: undefined, weaknesses: undefined, note: undefined, rollResult: undefined };
          }
          const degreeMap: Record<string, 0 | 1 | 2 | 3> = {
            criticalFailure: 0,
            failure: 1,
            success: 2,
            criticalSuccess: 3,
          };
          const degree = degreeMap[rolled.result.outcome ?? 'failure'] ?? 1;
          const res = await applyExploitOutcome(actor, target, degree, prefer, this.#actors().contents);
          return { cancelled: false, applied: res.applied, value: res.value, weaknesses: res.weaknesses, note: res.line, rollResult: rolled.result };
        });
        if (value.cancelled) return { ok: false, cancelled: true, canceled: true, undo: null };
        return {
          ok: true,
          undo,
          ...(value.applied ? { applied: value.applied } : {}),
          ...(typeof value.value === 'number' ? { value: value.value } : {}),
          ...(value.weaknesses ? { weaknesses: value.weaknesses } : {}),
          ...(value.note ? { note: value.note } : {}),
          ...(value.rollResult ? { rollResult: value.rollResult } : {}),
        };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Призыв существа по заклинанию («Summon...»):
   * создаёт актёра со статусом спутника `summon`, добавляет на инициативу заклинателя,
   * ставит на ближайшую свободную клетку карты и включает Поддержание на 10 раундов.
   */
  summonCreature(
    actorId: string,
    req: { spellId: string; entryId?: string; castRank: number; slot?: number | null; creatureUuid: string; spendSlot?: boolean; name?: string; itemCast?: ItemCastContext | null },
  ): Promise<CommandResult & { summonId?: string }> {
    return this.#serial(async () => {
      try {
        const caster = this.#actor(actorId);
        const spell = req.itemCast
          ? fromUuidSync(req.itemCast.spellUuid)
          : caster.items.get(req.spellId);
        if (!spell || spell.type !== 'spell') throw new Error('Заклинание призыва не найдено');
        const info = spellSummonInfo(spell, req.castRank);
        if (!info) throw new Error(`Заклинание «${spell.name}» не является призывом существа`);
        if (info.creatureUuid && info.creatureUuid !== req.creatureUuid) throw new Error('Для этого заклинания задано конкретное существо');
        const creatureDoc = fromUuidSync(req.creatureUuid);
        if (!creatureDoc || creatureDoc.documentName !== 'Actor' || creatureDoc.type !== 'npc') {
          throw new Error('Выбранное существо не найдено в бестиарии');
        }
        const creatureLvl = Math.trunc(Number(creatureDoc.level ?? creatureDoc.system?.details?.level?.value ?? 0));
        if (creatureLvl > info.maxLevel) {
          throw new Error(`Существо ${creatureLvl} уровня нельзя призвать заклинанием ${req.castRank} круга (макс. уровень ${info.maxLevel})`);
        }
        const creatureTraits = new Set<string>(
          [
            ...(Array.isArray(creatureDoc.system?.traits?.value) ? creatureDoc.system.traits.value : []),
            ...(creatureDoc.traits instanceof Set ? Array.from(creatureDoc.traits) : []),
          ].map((t) => String(t).toLowerCase()),
        );
        if (info.traits.length > 0 && !info.traits.some((t) => creatureTraits.has(t.toLowerCase()))) {
          throw new Error(`Существо «${creatureDoc.name}» не подходит по признакам для заклинания «${spell.name}»`);
        }

        const { value: summonId, undo } = await this.#tracked(async () => {
          if (req.spendSlot !== false && !req.itemCast?.alreadySpent) {
            if (req.itemCast) {
              const item = caster.items.get(req.itemCast.itemId);
              if (!item) throw new Error('Предмет не найден');
              if (req.itemCast.kind === 'activation') {
                await activateActorItem(caster, req.itemCast.itemId, req.itemCast.activationId ?? null, this.worldTime, async () => null, caster);
              } else {
                await castFromItem(caster, req.itemCast.itemId, req.itemCast.rank, false, {
                  spellUuid: req.itemCast.spellUuid,
                  staffPayMode: req.itemCast.staffPayMode,
                  spontaneousEntryId: req.itemCast.spontaneousEntryId ?? null,
                });
                if (isSpellheart(item)) {
                  await applySpellheartCastEffects(caster, item, spell);
                }
              }
            } else if (req.entryId) {
              await castSpell(caster, req.entryId, req.spellId, req.castRank, req.slot ?? null);
            }
            await this.#captureAndResetOneShotToggles(caster, 'spell');
          }

          const source = creatureDoc.toObject();
          delete source._id;
          source._stats = { ...(source._stats ?? {}), compendiumSource: req.creatureUuid };
          const customName = req.name?.trim() || `${creatureDoc.name} (призыв)`;
          source.name = customName;
          source.prototypeToken = { ...(source.prototypeToken ?? {}), name: customName };
          source.system = {
            ...(source.system ?? {}),
            details: {
              ...(source.system?.details ?? {}),
              alliance: caster.alliance === 'opposition' ? 'opposition' : 'party',
            },
          };
          source.flags = {
            ...(source.flags ?? {}),
            lodge: {
              ...((source.flags?.lodge as Record<string, unknown>) ?? {}),
              companion: {
                kind: 'summon',
                masterId: caster.id,
                subtypeUuid: req.creatureUuid,
                stage: 'standard',
                manifested: true,
                summonSpellId: req.itemCast ? req.itemCast.spellUuid : req.spellId,
                summonSpellName: String(spell.name),
                summonRank: req.castRank,
              },
            },
          };

          const createdId = await this.create(source);
          const summon = this.#actor(createdId);
          if (info.slug === 'gray-shadow') {
            const effect = fromUuidSync('Compendium.pf2e.spell-effects.Item.7tYv9lY3ksSUny2h');
            if (effect?.type === 'effect') await summon.createEmbeddedDocuments('Item', [effect.toObject()]);
          }

          const combat = G.game.combat ?? null;
          if (combat) {
            const casterComb = combat.combatants.contents.find((c: Any) => c.actorId === caster.id);
            const init = typeof casterComb?.initiative === 'number' ? casterComb.initiative : null;
            const [comb] = await combat.createEmbeddedDocuments('Combatant', [
              { actorId: summon.id, name: summon.name, hidden: false, flags: { lodge: { revealed: true } } },
            ]);
            if (comb && init !== null) await combat.setInitiative(comb.id, init);
          }

          const scene = canvasState.scene ?? this.world.game.scenes.contents[0] ?? null;
          if (scene) {
            const casterToken = scene.tokens.contents.find((t: Any) => t.actorId === caster.id);
            if (casterToken) {
              const taken = takenSquares(scene);
              const cols = Math.max(1, Math.floor((Number(scene.width) || GRID) / GRID));
              const rows = Math.max(1, Math.floor((Number(scene.height) || GRID) / GRID));
              const spots = freeSquares(scene, cols * rows, false, taken);
              let best = spots[0] ?? null;
              let bestDist = Infinity;
              for (const spot of spots) {
                const dist = Math.hypot(spot.x - casterToken.x, spot.y - casterToken.y);
                if (dist < bestDist) {
                  bestDist = dist;
                  best = spot;
                }
              }
              if (best) {
                const size = tokenSizeOf(summon);
                await scene.createEmbeddedDocuments('Token', [
                  {
                    name: summon.name,
                    actorId: summon.id,
                    actorLink: true,
                    x: best.x,
                    y: best.y,
                    width: size,
                    height: size,
                    flags: { pf2e: { linkToActorSize: true, autoscale: false } },
                  },
                ]);
              }
            }
          }

          await ensureSustainedSpell(
            caster,
            {
              spellId: summonSpellKey(summon.id),
              name: `Призыв: ${summon.name}`,
              rank: req.castRank,
              durationRounds: 10,
              mode: 'mandatory',
            },
            this.worldTime,
          );

          return summon.id;
        });

        return { ok: true, undo, summonId, note: `${caster.name}: призвано «${this.#actors().get(summonId)?.name ?? creatureDoc.name}»` };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  async #dismissSummon(actor: Any): Promise<boolean> {
    const link = companionLinkOf(actor);
    if (link?.kind !== 'summon') return false;
    for (const combat of this.#combats().contents) {
      const ids = combat.combatants.filter((c: Any) => c.actorId === actor.id).map((c: Any) => c.id);
      if (ids.length) await combat.deleteEmbeddedDocuments('Combatant', ids);
    }
    for (const scene of this.world.game.scenes.contents) {
      const tids = scene.tokens.contents.filter((t: Any) => t.actorId === actor.id).map((t: Any) => t.id);
      if (tids.length) await scene.deleteEmbeddedDocuments('Token', tids);
    }
    if (link.masterId && this.#actors().has(link.masterId)) {
      const master = this.#actor(link.masterId);
      await stopSustainedSpell(master, summonSpellKey(actor.id));
    }
    await actor.delete();
    this.#dirty.delete(`Actor:${actor.id}`);
    this.#host.onActorRemoved?.(actor.id);
    return true;
  }

  async #dismissEncounterSummons(combat: Any): Promise<void> {
    const actors = combat.combatants.contents.map((c: Any) => c.actor).filter(Boolean) as Any[];
    for (const actor of actors) {
      if (isSummonActor(actor)) await this.#dismissSummon(actor);
    }
  }

  /** Возвращает назад применённый урон (старый способ, до журнала событий): прежнее здоровье, прочность щита. */
  undoDamage(undo: AppliedDamage['undo']): Promise<CommandResult> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(undo.actorId);
        for (const id of undo.createdItems) if (actor.items.has(id)) await actor.items.get(id).delete();
        if (undo.shield && actor.items.has(undo.shield.itemId)) await actor.items.get(undo.shield.itemId).update({ 'system.hp.value': undo.shield.hp });
        await actor.update(undo.updates);
        return { ok: true };
      } catch (error) {
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  /**
   * Проверка восстановления от продолжительного урона: чистый d20 против КС (обычно 15). Успех снимает урон.
   * С окном — чтобы ввести число с настоящего кубика.
   */
  recovery(actorId: string, conditionId: string, options: boolean | { interactive?: boolean; input?: RollInput | null } = true): Promise<RollResponse & { undo?: UndoRecord | null }> {
    const opts = typeof options === 'boolean' ? { interactive: options } : options;
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(() => this.#recovery(this.#actor(actorId), conditionId, opts));
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /**
   * Проверка восстановления «При смерти» : чистая проверка против КС 10 + значение
   * (КС меняют черты — система уже учла их в attributes.dying.recoveryDC). Натуральная 20 и 1 сдвигают
   * степень успеха. Крит. успех −2, успех −1, провал +1, крит. провал +2. До 0 — «При смерти» снято,
   * «Ранен» +1 (персонаж без сознания, но стабилен); до предела — гибель.
   */
  dyingRecovery(actorId: string, options: boolean | { interactive?: boolean; input?: RollInput | null } = true): Promise<RollResponse & { undo?: UndoRecord | null }> {
    const opts = typeof options === 'boolean' ? { interactive: options } : options;
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(() => this.#dyingRecovery(this.#actor(actorId), opts));
        return { ...value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  #rollFlatD20(input: RollInput): { die: number; dice: number[] } {
    const rollOne = (preset: unknown): number =>
      typeof preset === 'number' && preset >= 1 && preset <= 20 ? Math.trunc(preset) : Math.floor(Math.random() * 20) + 1;
    if (input.rollTwice === 'keep-higher' || input.rollTwice === 'keep-lower') {
      const a = rollOne(input.dice?.[0]);
      const b = rollOne(input.dice?.[1]);
      return { die: input.rollTwice === 'keep-higher' ? Math.max(a, b) : Math.min(a, b), dice: [a, b] };
    }
    const die = rollOne(input.dice?.[0]);
    return { die, dice: [die] };
  }

  async #dyingRecovery(actor: Any, opts: { interactive?: boolean; input?: RollInput | null }): Promise<RollResponse> {
    const interactive = opts.interactive ?? !opts.input;
    const condition = actor.getCondition?.('dying');
    const current = Number(condition?.value ?? 0);
    if (!condition || current <= 0) return { ok: false, error: `${actor.name} уже не при смерти` };
    const baseDc = dyingDc(actor);
    const max = Number(actor.attributes?.dying?.max ?? 4) || 4;
    const title = `Восстановление: при смерти ${current}`;
    const preview: RollPreview = { kind: 'check', actorId: actor.id, title, modifiers: [], total: 0, formula: null, dc: baseDc, dcLabel: 'чистая проверка', target: null, rollTwice: false, dice: [{ number: 1, faces: 20, label: null }] };
    const input = opts.input ?? (interactive && this.#host.askRoll ? await this.#host.askRoll(preview) : {});
    if (input === null) return { ok: false, cancelled: true };
    const dc = typeof input.dc === 'number' && Number.isFinite(input.dc) && input.dc > 0 ? Math.trunc(input.dc) : baseDc;
    const { die, dice } = this.#rollFlatD20(input);
    let degree = die >= dc + 10 ? 3 : die >= dc ? 2 : die <= dc - 10 ? 0 : 1;
    if (die === 20) degree = Math.min(3, degree + 1);
    if (die === 1) degree = Math.max(0, degree - 1);
    const outcomes = ['criticalFailure', 'failure', 'success', 'criticalSuccess'] as const;
    const outcome = outcomes[degree]!;
    const next = current + [2, 1, -1, -2][degree]!;
    let label: string;
    if (next <= 0) {
      await condition.delete();
      await actor.increaseCondition('wounded');
      if ((actor.system?.attributes?.hp?.value ?? 0) <= 0 && !actor.hasCondition?.('unconscious')) {
        await actor.increaseCondition('unconscious');
      }
      const wounded = Number(actor.getCondition?.('wounded')?.value ?? 1);
      label = `«При смерти» снято: стабилен, без сознания · Ранен ${wounded}`;
    } else {
      const value = Math.min(max, next);
      await G.game.pf2e.ConditionManager.updateConditionValue(condition.id, actor, value);
      label = value >= max ? `При смерти ${value} — персонаж погибает` : `При смерти ${current} → ${value}`;
    }
    const names: Record<string, string> = { criticalSuccess: 'Критический успех', success: 'Успех', failure: 'Провал', criticalFailure: 'Критический провал' };
    const result: CheckResult = {
      kind: 'check',
      type: 'flat-check',
      messageId: null,
      actorId: actor.id,
      actorName: actor.name,
      title,
      total: die,
      formula: dice.length > 1 ? `2d20${input.rollTwice === 'keep-higher' ? 'kh' : 'kl'}` : '1d20',
      die,
      dice,
      totalModifier: 0,
      modifiers: [],
      dc: { value: dc, label: 'чистая проверка' },
      target: null,
      outcome,
      unadjustedOutcome: outcome,
      outcomeLabel: `${names[outcome]}: ${label}`,
      notes: [],
      traits: [],
      strike: null,
    };
    return { ok: true, result };
  }

  async #recovery(actor: Any, conditionId: string, opts: { interactive?: boolean; input?: RollInput | null }): Promise<RollResponse> {
    const interactive = opts.interactive ?? !opts.input;
    const condition = actor.items.get(conditionId);
    const persistent = condition?.system?.persistent;
    if (!condition || !persistent) return { ok: false, error: 'Продолжительного урона уже нет' };
    const baseDc = gearRecoveryDC(actor,persistent);
    const title = `Восстановление: ${condition.name}`;
    const preview: RollPreview = { kind: 'check', actorId: actor.id, title, modifiers: [], total: 0, formula: null, dc: baseDc, dcLabel: 'чистая проверка', target: null, rollTwice: false, dice: [{ number: 1, faces: 20, label: null }] };
    const input = opts.input ?? (interactive && this.#host.askRoll ? await this.#host.askRoll(preview) : {});
    if (input === null) return { ok: false, cancelled: true };
    const dc = typeof input.dc === 'number' && Number.isFinite(input.dc) && input.dc > 0 ? Math.trunc(input.dc) : baseDc;
    const { die, dice } = this.#rollFlatD20(input);
    const success = die >= dc;
    if (success) {
      await condition.delete();
      await cleanupOrphanPersistentEffects(actor);
    }
    const result: CheckResult = {
      kind: 'check',
      type: 'flat-check',
      messageId: null,
      actorId: actor.id,
      actorName: actor.name,
      title,
      total: die,
      formula: dice.length > 1 ? `2d20${input.rollTwice === 'keep-higher' ? 'kh' : 'kl'}` : '1d20',
      die,
      dice,
      totalModifier: 0,
      modifiers: [],
      dc: { value: dc, label: 'чистая проверка' },
      target: null,
      outcome: success ? 'success' : 'failure',
      unadjustedOutcome: success ? 'success' : 'failure',
      outcomeLabel: success ? 'Успех: продолжительный урон прошёл' : 'Провал: урон продолжается',
      notes: [],
      traits: [],
      strike: null,
    };
    return { ok: true, result };
  }

  // --- Действия ---

  /** Предварительная проверка требований PF2e Remaster перед броском Ремесла. */
  previewCraftRequirements(
    actorId: string,
    uuid: string,
    options: { hasFormula?: boolean; quantity?: number; spendCoins?: boolean; spellUuid?: string } = {},
  ): { name: string; craftDc: number; setupDays: number; halfPriceCp: number } {
    const actor = this.#actor(actorId);
    const doc = fromUuidSync(uuid);
    if (!doc || doc.documentName !== 'Item') throw new Error('В библиотеке нет такого предмета');
    const req = checkCraftRequirements(actor, doc, options);
    const name = req.spellName ? `${doc.name}: ${req.spellName}` : String(doc.name);
    return { name, craftDc: req.craftDc, setupDays: req.setupDays, halfPriceCp: req.halfPriceCp };
  }

  /** Базовые действия для окна «Действия» с бонусами этого актёра. */
  basicActions(actorId: string): BasicActionView[] {
    return basicActionList(this.#actor(actorId));
  }

  async #previewRecallKnowledge(actor: Any, target: Any, request: BasicActionRequest): Promise<RollPreview | null> {
    const rkTarget = target && target.type === 'npc' ? target : null;
    const rkView = rkTarget ? creatureRecallKnowledge(rkTarget) : null;
    const skills = recallKnowledgeCandidates(actor);
    const best = rkTarget ? pickBestRecallSkill(actor, rkTarget) : null;
    const mode: 'auto' | 'manual' = rkTarget && !request.statistic ? 'auto' : 'manual';
    const initialSlug =
      mode === 'manual'
        ? (request.statistic && skills.some((s) => s.slug === request.statistic) ? request.statistic : skills[0]?.slug ?? 'arcana')
        : (best?.slug ?? skills[0]?.slug ?? 'arcana');
    const isLore = Boolean(actor.skills?.[initialSlug]?.lore || initialSlug.endsWith('-lore'));
    const dc = rkView ? (isLore ? rkView.unspecificLoreDc : rkView.standardDc) : null;
    const flatChecks = this.detectBasicActionFlatChecks(actor.id, request, rkTarget ? [rkTarget.id] : []);
    const state: RollingState = {
      actor,
      expectedKind: 'check',
      input: null,
      interactive: false,
      previewOnly: true,
      cancelled: false,
      preview: null as RollPreview | null,
      title: 'Вспомнить знания',
      situation: null,
      ...(flatChecks.length ? { flatChecks } : {}),
    };
    this.#rolling = state;
    this.#takeMessages();
    try {
      await withTarget(rkTarget, () =>
        performRoll(actor, {
          kind: 'check',
          statistic: initialSlug,
          dc,
          title: 'Вспомнить знания',
          targetId: rkTarget?.id ?? null,
          extraRollOptions: ['action:recall-knowledge'],
        }),
      );
      this.#takeMessages();
      if (!state.preview) return null;
      state.preview.title = 'Вспомнить знания';
      state.preview.secret = true;
      state.preview.target = target ? { id: target.id, name: target.name } : null;
      state.preview.recallKnowledgeOptions = {
        mode,
        hasTarget: Boolean(rkTarget),
        autoSkillLabel: best ? `${best.label} (${best.mod >= 0 ? `+${best.mod}` : best.mod})` : null,
        skills,
      };
      return state.preview;
    } finally {
      physicalDice.length = 0;
      this.#rolling = null;
    }
  }

  async #runRecallKnowledge(
    actor: Any,
    target: Any,
    request: BasicActionRequest,
    options: { interactive?: boolean; input?: RollInput | null; skipFlatChecks?: boolean },
  ): Promise<
    RollResponse & {
      title?: string;
      flatCheckFailed?: FlatCheckOutcome | null;
      flatCheckRemaining?: FlatCheckPrompt[];
    }
  > {
    const rkTarget = target && target.type === 'npc' ? target : null;
    const rkView = rkTarget ? creatureRecallKnowledge(rkTarget) : null;
    const skills = recallKnowledgeCandidates(actor);
    const best = rkTarget ? pickBestRecallSkill(actor, rkTarget) : null;
    const preview = await this.#previewRecallKnowledge(actor, target, request);
    const initialSlug = preview?.recallKnowledgeOptions?.mode === 'manual'
      ? (request.statistic || skills[0]?.slug || 'arcana')
      : (best?.slug || skills[0]?.slug || 'arcana');

    let chosenInput: RollInput;
    if (options.interactive !== false && !options.input && this.#host.askRoll && preview) {
      const answer = await this.#host.askRoll(preview);
      if (answer === null) return { ok: false, cancelled: true };
      chosenInput = answer;
    } else {
      chosenInput = options.input ?? {};
    }

    const wantManual =
      chosenInput.recallMode === 'manual' ||
      !rkTarget ||
      (chosenInput.recallMode !== 'auto' && Boolean(chosenInput.recallStatistic || request.statistic));
    const chosenSlug = wantManual
      ? (chosenInput.recallStatistic || request.statistic || skills[0]?.slug || 'arcana')
      : (best?.slug || skills[0]?.slug || 'arcana');
    const chosenOption =
      skills.find((s) => s.slug === chosenSlug) ??
      best ?? { slug: chosenSlug, label: chosenSlug, mod: 0, lore: chosenSlug.endsWith('-lore'), rank: 0 };
    const autoPicked = !wantManual && Boolean(rkTarget);
    const isLore = chosenOption.lore;
    const dcForRoll =
      typeof chosenInput.dc === 'number' && Number.isFinite(chosenInput.dc)
        ? Math.trunc(chosenInput.dc)
        : rkView
          ? (isLore ? rkView.unspecificLoreDc : rkView.standardDc)
          : null;

    const sameSkill = chosenSlug === initialSlug;
    const sanitizedInput: RollInput = {
      ...(chosenInput.dice?.length ? { dice: chosenInput.dice } : {}),
      ...(chosenInput.rollTwice !== undefined ? { rollTwice: chosenInput.rollTwice } : {}),
      ...(dcForRoll !== null ? { dc: dcForRoll } : {}),
      ...(chosenInput.extra?.length ? { extra: chosenInput.extra } : {}),
      ...(sameSkill && chosenInput.disabled?.length ? { disabled: chosenInput.disabled } : {}),
      ...(sameSkill && chosenInput.enabled?.length ? { enabled: chosenInput.enabled } : {}),
      ...(chosenInput.flatChecks ? { flatChecks: chosenInput.flatChecks } : {}),
      ...(options.skipFlatChecks || chosenInput.skipFlatChecks ? { skipFlatChecks: true } : {}),
    };

    const flatChecks =
      options.skipFlatChecks || chosenInput.skipFlatChecks
        ? []
        : this.detectBasicActionFlatChecks(actor.id, request, rkTarget ? [rkTarget.id] : []);
    const state: RollingState = {
      actor,
      expectedKind: 'check',
      input: sanitizedInput,
      interactive: false,
      cancelled: false,
      preview: null as RollPreview | null,
      title: 'Вспомнить знания',
      situation: null,
      ...(flatChecks.length ? { flatChecks } : {}),
    };
    this.#rolling = state;
    this.#takeMessages();
    try {
      await withTarget(rkTarget, () =>
        performRoll(actor, {
          kind: 'check',
          statistic: chosenSlug,
          dc: dcForRoll,
          title: 'Вспомнить знания',
          targetId: rkTarget?.id ?? null,
          extraRollOptions: ['action:recall-knowledge'],
        }),
      );
      const messages = this.#takeMessages();
      if (state.cancelled) return { ok: false, cancelled: true };
      if (state.flatCheckFailed) {
        const failedRes = makeFlatCheckFailedResult(
          actor,
          'Вспомнить знания',
          state.flatCheckFailed,
          state.flatCheckOutcomes ?? [state.flatCheckFailed],
          false,
          target ? { id: target.id, name: target.name } : null,
        );
        failedRes.secret = true;
        return {
          ok: true,
          result: failedRes,
          title: 'Вспомнить знания',
          flatCheckFailed: state.flatCheckFailed,
          flatCheckRemaining: state.flatCheckRemaining ?? [],
        };
      }
      const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
      if (!message) return { ok: false, error: 'Проверка «Вспомнить знания» не состоялась' };
      const checkRes = checkResult(message, message.rolls[0], actor, null, target);
      checkRes.title = 'Вспомнить знания';
      checkRes.secret = true;
      if (state.flatCheckOutcomes?.length) checkRes.flatChecks = state.flatCheckOutcomes;
      const dcs = rkView
        ? { standard: rkView.standardDc, unspecificLore: rkView.unspecificLoreDc, specificLore: rkView.specificLoreDc }
        : null;
      const stdOut = dcs ? pf2eDegreeOfSuccess(checkRes.total, checkRes.die, dcs.standard) : null;
      const unspecOut = dcs ? pf2eDegreeOfSuccess(checkRes.total, checkRes.die, dcs.unspecificLore) : null;
      const specOut = dcs ? pf2eDegreeOfSuccess(checkRes.total, checkRes.die, dcs.specificLore) : null;
      if (dcs) {
        const primary = isLore ? unspecOut! : stdOut!;
        checkRes.dc = { value: isLore ? dcs.unspecificLore : dcs.standard, label: isLore ? 'Неспец. Знание (−2)' : 'КС Вспомнить знания' };
        checkRes.outcome = primary.outcome;
        checkRes.outcomeLabel = primary.label;
      }
      checkRes.recallKnowledge = {
        targetName: target?.name ?? null,
        skillSlug: chosenOption.slug,
        skillLabel: chosenOption.label,
        isLore,
        autoPicked,
        dcs,
        standardOutcome: stdOut,
        unspecificLoreOutcome: unspecOut,
        specificLoreOutcome: specOut,
      };
      return { ok: true, result: checkRes, title: 'Вспомнить знания' };
    } finally {
      physicalDice.length = 0;
      this.#rolling = null;
    }
  }

  /** Превью проверки базового действия (null, если действие без проверки). */
  previewBasicAction(
    actorId: string,
    request: BasicActionRequest,
    options: { ignoreMap?: boolean } = {},
  ): Promise<RollPreview | null> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const target = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
        let effectiveRequest = request;
        const [slug] = request.key.split('|');
        if (slug === 'recall-knowledge') {
          return await this.#previewRecallKnowledge(actor, target, request);
        }
        if (slug === 'treat-wounds' || slug === 'battle-medicine') {
          const cfg = treatWoundsConfig(actor, slug);
          const defaultTier =
            (request.dcTier ? cfg.tiers.find((t) => t.dc === request.dcTier && t.allowed) : null) ??
            [...cfg.tiers].reverse().find((t) => t.allowed) ??
            cfg.tiers[0]!;
          const title = slug === 'battle-medicine' ? 'Боевая медицина' : 'Лечение ран';
          const receiverList = request.targetIds?.length
            ? request.targetIds.map((tid) => this.#actors().get(tid)).filter(Boolean)
            : [target ?? actor];
          const medicineImmunity = medicineImmunityPreview(actor, receiverList.length ? receiverList : [actor], slug, this.worldTime);
          const flatChecks = this.detectBasicActionFlatChecks(actorId, request, receiverList.map((r: Any) => String(r.id)));
          const state: RollingState = {
            actor,
            input: null,
            interactive: false,
            previewOnly: true,
            cancelled: false,
            preview: null as RollPreview | null,
            situation: null,
            treatWoundsTiers: cfg.tiers.map(({ dc, label, allowed, bonus, reason }) => ({ dc, label, allowed, bonus, ...(reason ? { reason } : {}) })),
            medicineImmunity,
            ...(flatChecks.length ? { flatChecks } : {}),
          };
          this.#rolling = state;
          this.#takeMessages();
          try {
            await withTarget(target, () =>
              performRoll(actor, {
                kind: 'check',
                statistic: cfg.skill,
                dc: defaultTier.dc,
                title,
                targetId: target?.id ?? null,
                extraRollOptions: [slug === 'treat-wounds' ? 'action:treat-wounds' : 'action:battle-medicine'],
              }),
            );
            this.#takeMessages();
            return state.preview;
          } finally {
            physicalDice.length = 0;
            this.#rolling = null;
          }
        }
        if (slug === 'repair') {
          const owner = target ?? actor;
          const shields = (owner.itemTypes?.shield ?? []).filter((s: Any) => {
            const max = Number(s.system?.hp?.max ?? 0) || 0;
            const val = Number(s.system?.hp?.value ?? 0) || 0;
            return max > 0 && val > 0 && val < max;
          });
          if (!shields.length) return null;
          const repairTargets = shields.map((s: Any) => {
            const max = Number(s.system?.hp?.max ?? 0) || 0;
            const hp = Number(s.system?.hp?.value ?? 0) || 0;
            const dc = levelDc(Number(s.level ?? s.system?.level?.value ?? 0) || 0, String(s.rarity ?? s.system?.traits?.rarity ?? 'common'));
            return { ownerId: String(owner.id), ownerName: String(owner.name), itemId: String(s.id), name: String(s.name), hp, maxHp: max, dc };
          });
          const chosen = (request.repairItemId ? repairTargets.find((r: Any) => r.itemId === request.repairItemId) : null) ?? repairTargets[0]!;
          const title = owner.id === actor.id ? `Починить: ${chosen.name}` : `Починить: ${chosen.name} (${owner.name})`;
          const flatChecks = this.detectBasicActionFlatChecks(actorId, effectiveRequest, target ? [target.id] : []);
          const state: RollingState = {
            actor,
            input: null,
            interactive: false,
            previewOnly: true,
            cancelled: false,
            preview: null as RollPreview | null,
            situation: null,
            repairTargets,
            selectedRepairItemId: chosen.itemId,
            ...(flatChecks.length ? { flatChecks } : {}),
          };
          this.#rolling = state;
          this.#takeMessages();
          try {
            await performRoll(actor, { kind: 'check', statistic: 'crafting', dc: chosen.dc, title });
            this.#takeMessages();
            return state.preview;
          } finally {
            physicalDice.length = 0;
            this.#rolling = null;
          }
        }
        let aidStatistics: RollPreview['aidStatistics'];
        let selectedAidStatistic: string | null = null;
        if (slug === 'aid') {
          const candidates = aidStatisticCandidates(actor);
          aidStatistics = candidates;
          const chosenStat = request.statistic || candidates[0]?.slug || null;
          if (chosenStat) {
            effectiveRequest = { ...request, statistic: chosenStat };
            selectedAidStatistic = chosenStat;
          }
        }
        let escapeTarget = target;
        if (slug === 'escape' && !escapeTarget) {
          escapeTarget = findGrapplerOf(actor);
        }
        let actionImmunity: RollPreview['actionImmunity'] = null;
        let extraCheckModifiers: RollingState['extraCheckModifiers'];
        if (slug === 'demoralize' && target) {
          actionImmunity = demoralizeImmunityPreview(actor, [target]);
          const lang = demoralizeLanguageCheck(actor, target);
          if (lang.penalty) {
            extraCheckModifiers = [
              {
                slug: 'no-shared-language',
                label: 'Нет общего языка',
                value: -4,
                type: 'circumstance',
                enabled: true,
              },
            ];
          }
        }
        const diversionAlertness = slug === 'create-a-diversion' ? diversionAlertnessPreview(actor, target) : null;
        let performVariants: RollPreview['performVariants'];
        let selectedPerformVariant: string | null = null;
        if (slug === 'perform') {
          const chosenSlug = request.key.split('|')[1] || defaultPerformVariant(actor);
          effectiveRequest = { ...effectiveRequest, key: `perform|${chosenSlug}|performance` };
          const virtType = virtuosicPerformanceType(actor);
          performVariants = PERFORM_VARIANTS.map((v) => {
            const info = performVariantModifier(actor, v.slug);
            const sign = info.modifier >= 0 ? `+${info.modifier}` : String(info.modifier);
            const star = virtType === v.slug ? ' ★' : '';
            return { slug: v.slug, label: `${v.label}${star} (${sign})` };
          });
          selectedPerformVariant = chosenSlug;
        }
        const rollTarget = slug === 'escape' ? escapeTarget : target;
        const flatChecks = this.detectBasicActionFlatChecks(actorId, effectiveRequest, rollTarget ? [rollTarget.id] : []);
        const state: RollingState = {
          actor,
          input: null,
          interactive: false,
          previewOnly: true,
          cancelled: false,
          preview: null as RollPreview | null,
          situation: !options.ignoreMap && rollTarget ? rollSituation(actor, rollTarget, null, { attack: Boolean(request.map !== undefined) }) : null,
          ...(actionImmunity ? { actionImmunity } : {}),
          ...(diversionAlertness ? { diversionAlertness } : {}),
          ...(aidStatistics?.length ? { aidStatistics, selectedAidStatistic } : {}),
          ...(extraCheckModifiers?.length ? { extraCheckModifiers } : {}),
          ...(performVariants ? { performVariants, selectedPerformVariant } : {}),
          ...(flatChecks.length ? { flatChecks } : {}),
        };
        this.#rolling = state;
        this.#takeMessages();
        try {
          await withTarget(rollTarget, () => runBasicAction(actor, effectiveRequest, rollTarget));
          this.#takeMessages();
          return state.preview;
        } finally {
          physicalDice.length = 0;
          this.#rolling = null;
        }
      } catch {
        return null;
      }
    });
  }

  /** Запускает базовое действие: проверку по навыку против защиты цели или эффект («Поднять щит»). */
  basicAction(
    actorId: string,
    request: BasicActionRequest,
    options: { interactive?: boolean; input?: RollInput | null; ignoreMap?: boolean; skipFlatChecks?: boolean } = {},
  ): Promise<
    RollResponse & {
      undo?: UndoRecord | null;
      note?: string | null;
      notes?: string[];
      title?: string;
      bonusDamage?: { formula: string; types: string[]; title: string; targetId: string } | null;
      flatCheckFailed?: FlatCheckOutcome | null;
      flatCheckRemaining?: FlatCheckPrompt[];
    }
  > {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const target = request.targetId ? (this.#actors().get(request.targetId) ?? null) : null;
        let effectiveRequest = request;
        const [slug] = request.key.split('|');
        if (slug === 'recall-knowledge') {
          const { value, undo } = await this.#tracked(() =>
            this.#runRecallKnowledge(actor, target, request, {
              interactive: options.interactive,
              input: options.input,
              skipFlatChecks: options.skipFlatChecks,
            }),
          );
          return { ...value, undo };
        }
        if (slug === 'treat-wounds' || slug === 'battle-medicine') {
          const cfg = treatWoundsConfig(actor, slug);
          const actionTitle = slug === 'battle-medicine' ? 'Боевая медицина' : 'Лечение ран';
          if (cfg.rank < 1) {
            throw new Error(`«${actionTitle}»: требуется как минимум ранг Обучен (сейчас Необучен)`);
          }
          const requestedDc = request.dcTier ?? (typeof options.input?.dc === 'number' ? Math.trunc(options.input.dc) : undefined);
          const initialTier =
            (requestedDc ? cfg.tiers.find((t) => t.dc === requestedDc) : null) ??
            [...cfg.tiers].reverse().find((t) => t.allowed) ??
            cfg.tiers[0]!;
          if (!initialTier.allowed) {
            throw new Error(initialTier.reason ?? 'Недостаточный ранг владения навыком для выбранного КС');
          }
          const receiver = target ?? actor;
          const medicineImmunity = medicineImmunityPreview(actor, [receiver], slug, this.worldTime);
          const twFlatChecks =
            options.skipFlatChecks || options.input?.skipFlatChecks
              ? []
              : this.detectBasicActionFlatChecks(actorId, request, [receiver.id]);
          const twState: RollingState = {
            actor,
            input: options.input ?? null,
            interactive: options.interactive ?? !options.input,
            cancelled: false,
            preview: null as RollPreview | null,
            situation: null,
            treatWoundsTiers: cfg.tiers.map(({ dc, label, allowed, bonus, reason }) => ({ dc, label, allowed, bonus, ...(reason ? { reason } : {}) })),
            medicineImmunity,
            ...(twFlatChecks.length ? { flatChecks: twFlatChecks } : {}),
          };
          const { value, undo } = await this.#tracked(async () => {
            this.#rolling = twState;
            this.#takeMessages();
            let checkRes: CheckResult | null = null;
            try {
              await withTarget(target, () =>
                performRoll(actor, {
                  kind: 'check',
                  statistic: cfg.skill,
                  dc: initialTier.dc,
                  title: actionTitle,
                  targetId: target?.id ?? null,
                  extraRollOptions: [slug === 'treat-wounds' ? 'action:treat-wounds' : 'action:battle-medicine'],
                }),
              );
              const messages = this.#takeMessages();
              if (twState.cancelled) return { ok: false, cancelled: true };
              if (twState.flatCheckFailed) {
                const failedRes = makeFlatCheckFailedResult(
                  actor,
                  actionTitle,
                  twState.flatCheckFailed,
                  twState.flatCheckOutcomes ?? [twState.flatCheckFailed],
                  false,
                  receiver ? { id: receiver.id, name: receiver.name } : null,
                );
                return {
                  ok: true,
                  result: failedRes,
                  title: actionTitle,
                  flatCheckFailed: twState.flatCheckFailed,
                  flatCheckRemaining: twState.flatCheckRemaining ?? [],
                };
              }
              const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
              if (!message) return { ok: false, error: 'Проверка не состоялась' };
              checkRes = checkResult(message, message.rolls[0], actor, null, target);
              if (!checkRes.title) checkRes.title = actionTitle;
              if (twState.flatCheckOutcomes?.length) checkRes.flatChecks = twState.flatCheckOutcomes;
            } finally {
              physicalDice.length = 0;
              this.#rolling = null;
            }
            const usedDc = checkRes.dc?.value ?? initialTier.dc;
            const usedTier = cfg.tiers.find((t) => t.dc === usedDc);
            if (usedTier && !usedTier.allowed) {
              throw new Error(usedTier.reason ?? 'Недостаточный ранг владения навыком для выбранного КС');
            }
            const chosenInput = twState.input ?? options.input ?? {};
            const notes: string[] = [];
            if (slug === 'battle-medicine' && chosenInput.useMedicBypass && medicineImmunity?.medicBypassAvailable) {
              await actor.update({ 'flags.lodge.medicBypassUsedAt': this.worldTime });
              notes.push('Обход иммунитета (Посвящение врача)');
            } else if (medicineImmunity && chosenInput.ignoreImmunity) {
              notes.push('Иммунитет проигнорирован вручную');
            }
            const baseBonus = usedTier?.baseBonus ?? initialTier.baseBonus;
            const medicBonus = usedTier?.medicBonus ?? initialTier.medicBonus;
            const robustHealthBonus = hasActorFeat(receiver, 'robust-health') ? Math.max(0, Number(receiver.level ?? 0) || 0) : 0;
            const circumstanceBonus = Math.max(medicBonus, robustHealthBonus);
            const magicHandsActive = slug === 'treat-wounds' && cfg.hasMagicHands;
            const magicHandsBonus = magicHandsActive ? Math.max(0, Number(actor.level ?? 0) || 0) : 0;
            const forensicBonus =
              slug === 'battle-medicine' && hasActorFeat(actor, 'forensic-medicine-methodology')
                ? Math.max(0, Number(actor.level ?? 0) || 0)
                : 0;
            const godlessBonus = hasActorFeat(receiver, 'godless-healing') ? 5 : 0;
            const totalFlatBonus = baseBonus + circumstanceBonus + magicHandsBonus + forensicBonus + godlessBonus;
            const outcome = checkRes.outcome;
            const ask = options.interactive !== false && !options.input && this.#host.askRoll ? (p: RollPreview) => this.#host.askRoll!(p) : null;
            if (outcome === 'success' || outcome === 'criticalSuccess') {
              const diceCount = outcome === 'criticalSuccess' ? 4 : 2;
              const dieSize = magicHandsActive ? 10 : 8;
              const expr = totalFlatBonus > 0 ? `${diceCount}d${dieSize} + ${totalFlatBonus}` : `${diceCount}d${dieSize}`;
              const done = await performInlineDamage(
                actor,
                { kind: 'inline-damage', formula: expr, types: ['healing'], title: `${actionTitle}: лечение`, targetId: receiver.id },
                receiver,
                ask,
              );
              physicalDice.length = 0;
              if (!done.cancelled && done.message) {
                const applied = await applyDamage({ targetId: receiver.id, messageId: done.message.id, heal: true }, () => this.#takeMessages());
                const healed = Math.max(0, applied.hp.after - applied.hp.before);
                notes.push(`${receiver.name}: восстановлено ${healed} ОЗ (${applied.hp.before} → ${applied.hp.after}, ${expr})`);
              }
              if (slug === 'treat-wounds' && receiver.getCondition?.('wounded')) {
                await receiver.decreaseCondition('wounded', { forceRemove: true });
                notes.push(`${receiver.name}: состояние «Ранен» снято`);
              }
            } else if (outcome === 'criticalFailure') {
              const done = await performInlineDamage(
                actor,
                { kind: 'inline-damage', formula: '1d8', types: ['bludgeoning'], title: `${actionTitle}: критический провал`, targetId: receiver.id },
                receiver,
                ask,
              );
              physicalDice.length = 0;
              if (!done.cancelled && done.message) {
                const applied = await applyDamage({ targetId: receiver.id, messageId: done.message.id }, () => this.#takeMessages());
                if (applied.hp.after <= 0) await this.#removeDeadEnemyFromCombats(receiver);
                notes.push(`${receiver.name}: критический провал — урон ${applied.applied} (${applied.hp.before} → ${applied.hp.after})`);
              }
            } else if (outcome === 'failure') {
              notes.push(`${receiver.name}: лечение не удалось`);
            }
            const immunityNote = await this.#applyMedicineImmunity(actor, receiver, slug);
            if (immunityNote) notes.push(immunityNote);
            return { ok: true, result: checkRes, title: actionTitle, notes };
          });
          return { ...value, undo };
        }
        if (slug === 'repair') {
          const owner = target ?? actor;
          const allShields = owner.itemTypes?.shield ?? [];
          const damagedShields = allShields.filter((s: Any) => {
            const max = Number(s.system?.hp?.max ?? 0) || 0;
            const val = Number(s.system?.hp?.value ?? 0) || 0;
            return max > 0 && val > 0 && val < max;
          });
          if (!damagedShields.length) {
            const hasDestroyed = allShields.some((s: Any) => (Number(s.system?.hp?.max ?? 0) || 0) > 0 && (Number(s.system?.hp?.value ?? 0) || 0) <= 0);
            if (hasDestroyed) throw new Error('Щит уничтожен (0 ОЗ): починить нельзя');
            throw new Error(
              owner.id === actor.id
                ? 'Нет повреждённых щитов для починки (сейчас починка работает только для щитов)'
                : `У ${owner.name} нет повреждённых щитов для починки (сейчас починка работает только для щитов)`,
            );
          }
          const repairTargets = damagedShields.map((s: Any) => {
            const max = Number(s.system?.hp?.max ?? 0) || 0;
            const hp = Number(s.system?.hp?.value ?? 0) || 0;
            const dc = levelDc(Number(s.level ?? s.system?.level?.value ?? 0) || 0, String(s.rarity ?? s.system?.traits?.rarity ?? 'common'));
            return { ownerId: String(owner.id), ownerName: String(owner.name), itemId: String(s.id), name: String(s.name), hp, maxHp: max, dc };
          });
          const wantedId = options.input?.repairItemId ?? request.repairItemId ?? null;
          const chosen = (wantedId ? repairTargets.find((r: Any) => r.itemId === wantedId) : null) ?? repairTargets[0]!;
          const shield = owner.items.get(chosen.itemId)!;
          const max = Number(shield.system?.hp?.max ?? 0) || 0;
          const current = Number(shield.system?.hp?.value ?? 0) || 0;
          const dc = typeof options.input?.dc === 'number' && Number.isFinite(options.input.dc) && options.input.dc > 0 ? Math.trunc(options.input.dc) : chosen.dc;
          const title = owner.id === actor.id ? `Починить: ${shield.name}` : `Починить: ${shield.name} (${owner.name})`;
          const rFlatChecks =
            options.skipFlatChecks || options.input?.skipFlatChecks
              ? []
              : this.detectBasicActionFlatChecks(actorId, effectiveRequest, target ? [target.id] : []);
          const rState: RollingState = {
            actor,
            input: options.input ?? null,
            interactive: options.interactive ?? !options.input,
            cancelled: false,
            preview: null as RollPreview | null,
            situation: null,
            repairTargets,
            selectedRepairItemId: chosen.itemId,
            ...(rFlatChecks.length ? { flatChecks: rFlatChecks } : {}),
          };
          const { value, undo } = await this.#tracked(async () => {
            this.#rolling = rState;
            this.#takeMessages();
            let checkRes: CheckResult | null = null;
            try {
              await performRoll(actor, { kind: 'check', statistic: 'crafting', dc, title });
              const messages = this.#takeMessages();
              if (rState.cancelled) return { ok: false, cancelled: true };
              if (rState.flatCheckFailed) {
                const failedRes = makeFlatCheckFailedResult(actor, title, rState.flatCheckFailed, rState.flatCheckOutcomes ?? [rState.flatCheckFailed], false, null);
                return { ok: true, result: failedRes, title, flatCheckFailed: rState.flatCheckFailed, flatCheckRemaining: rState.flatCheckRemaining ?? [] };
              }
              const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
              if (!message) return { ok: false, error: 'Проверка починки не состоялась' };
              checkRes = checkResult(message, message.rolls[0], actor, null, null);
              if (!checkRes.title) checkRes.title = title;
              if (rState.flatCheckOutcomes?.length) checkRes.flatChecks = rState.flatCheckOutcomes;
            } finally {
              physicalDice.length = 0;
              this.#rolling = null;
            }
            const finalShieldId = rState.input?.repairItemId ?? chosen.itemId;
            const finalShield = owner.items.get(finalShieldId) ?? shield;
            const finalMax = Number(finalShield.system?.hp?.max ?? max) || max;
            const finalCur = Number(finalShield.system?.hp?.value ?? current) || 0;
            const rank = Number(actor.system?.skills?.crafting?.rank ?? 0) || 0;
            const outcome = checkRes.outcome;
            const notes: string[] = [];
            if (outcome === 'criticalSuccess') {
              const repaired = 10 + 10 * rank;
              const after = Math.min(finalMax, finalCur + repaired);
              await finalShield.update({ 'system.hp.value': after });
              notes.push(`${finalShield.name}: восстановлено +${repaired} ОЗ (${finalCur} → ${after})`);
            } else if (outcome === 'success') {
              const repaired = 5 + 5 * rank;
              const after = Math.min(finalMax, finalCur + repaired);
              await finalShield.update({ 'system.hp.value': after });
              notes.push(`${finalShield.name}: восстановлено +${repaired} ОЗ (${finalCur} → ${after})`);
            } else if (outcome === 'criticalFailure') {
              const roll = new G.foundry.dice.Roll('2d6');
              await roll.evaluate();
              const hardness = Number(finalShield.hardness ?? finalShield.system?.hardness ?? 0) || 0;
              const shieldDamage = Math.max(0, (Number(roll.total) || 0) - hardness);
              const after = Math.max(0, finalCur - shieldDamage);
              await finalShield.update({ 'system.hp.value': after });
              notes.push(
                shieldDamage > 0
                  ? `${finalShield.name}: критический провал — урон щиту −${shieldDamage} (${finalCur} → ${after}${after <= 0 ? ', щит уничтожен!' : ''})`
                  : `${finalShield.name}: критический провал, но твёрдость (${hardness}) поглотила урон`,
              );
            } else {
              notes.push(`${finalShield.name}: починка не удалась (${finalCur}/${finalMax} ОЗ)`);
            }
            return { ok: true, result: checkRes, title, notes };
          });
          return { ...value, undo };
        }
        let aidStatistics: RollPreview['aidStatistics'];
        let selectedAidStatistic: string | null = null;
        if (slug === 'aid') {
          const candidates = aidStatisticCandidates(actor);
          aidStatistics = candidates;
          if (options.input?.aidStatistic) {
            effectiveRequest = { ...request, statistic: options.input.aidStatistic };
            selectedAidStatistic = options.input.aidStatistic;
          } else if (!request.statistic) {
            if (options.interactive !== false && !options.input && this.#host.ask && candidates.length) {
              const answer = await this.#host.ask({
                title: 'Помощь',
                prompt: 'Какой проверкой вы помогаете?',
                item: actor.name ?? null,
                choices: candidates.map((candidate) => ({
                  label: `${candidate.label} (${candidate.mod >= 0 ? '+' : ''}${candidate.mod})`,
                  img: null,
                  uuid: null,
                })),
                allowNone: false,
              });
              if (answer === null || answer === undefined) return { ok: false, cancelled: true };
              const chosen = candidates[answer];
              if (!chosen) return { ok: false, cancelled: true };
              effectiveRequest = { ...request, statistic: chosen.slug };
              selectedAidStatistic = chosen.slug;
              aidStatistics = undefined;
            } else if (candidates.length) {
              effectiveRequest = { ...request, statistic: candidates[0]!.slug };
              selectedAidStatistic = candidates[0]!.slug;
            }
          } else {
            selectedAidStatistic = request.statistic;
          }
        }
        let escapeTarget = target;
        let escapeNote: string | null = null;
        if (slug === 'escape' && !escapeTarget) {
          escapeTarget = findGrapplerOf(actor);
          if (escapeTarget) {
            escapeNote = `Против захвата: ${escapeTarget.name} (КС Атлетики ${athleticsDcOf(escapeTarget)})`;
          }
        }
        let actionImmunity: RollPreview['actionImmunity'] = null;
        let extraCheckModifiers: RollingState['extraCheckModifiers'];
        if (slug === 'demoralize' && target) {
          actionImmunity = demoralizeImmunityPreview(actor, [target]);
          const lang = demoralizeLanguageCheck(actor, target);
          if (lang.penalty) {
            extraCheckModifiers = [
              {
                slug: 'no-shared-language',
                label: 'Нет общего языка',
                value: -4,
                type: 'circumstance',
                enabled: true,
              },
            ];
          }
        }
        const diversionAlertness = slug === 'create-a-diversion' ? diversionAlertnessPreview(actor, target) : null;
        let performVariants: RollPreview['performVariants'];
        let selectedPerformVariant: string | null = null;
        let performTargets: Any[] = [];
        if (slug === 'perform') {
          const inputVariant = options.input?.performVariant;
          const chosenSlug =
            (inputVariant && PERFORM_VARIANTS.some((v) => v.slug === inputVariant) ? inputVariant : request.key.split('|')[1]) ||
            defaultPerformVariant(actor);
          effectiveRequest = { ...effectiveRequest, key: `perform|${chosenSlug}|performance` };
          const virtType = virtuosicPerformanceType(actor);
          performVariants = PERFORM_VARIANTS.map((v) => {
            const info = performVariantModifier(actor, v.slug);
            const sign = info.modifier >= 0 ? `+${info.modifier}` : String(info.modifier);
            const star = virtType === v.slug ? ' ★' : '';
            return { slug: v.slug, label: `${v.label}${star} (${sign})` };
          });
          selectedPerformVariant = chosenSlug;
          const seenIds = new Set<string>();
          for (const tid of request.targetIds ?? (target ? [target.id] : [])) {
            if (!tid || seenIds.has(tid)) continue;
            const resolved = this.#actors().get(tid);
            if (resolved) {
              seenIds.add(tid);
              performTargets.push(resolved);
            }
          }
        }
        const rollTarget = slug === 'perform' ? (performTargets[0] ?? target) : slug === 'escape' ? escapeTarget : target;
        const baFlatChecks =
          options.skipFlatChecks || options.input?.skipFlatChecks
            ? []
            : this.detectBasicActionFlatChecks(actorId, effectiveRequest, rollTarget ? [rollTarget.id] : []);
        const state: RollingState = {
          actor,
          input: options.input ?? null,
          interactive: options.interactive ?? !options.input,
          cancelled: false,
          preview: null as RollPreview | null,
          situation: !options.ignoreMap && rollTarget ? rollSituation(actor, rollTarget, null, { attack: Boolean(request.map !== undefined) }) : null,
          ...(actionImmunity ? { actionImmunity } : {}),
          ...(diversionAlertness ? { diversionAlertness } : {}),
          ...(aidStatistics?.length ? { aidStatistics, selectedAidStatistic } : {}),
          ...(extraCheckModifiers?.length ? { extraCheckModifiers } : {}),
          ...(performVariants ? { performVariants, selectedPerformVariant } : {}),
          ...(baFlatChecks.length ? { flatChecks: baFlatChecks } : {}),
        };
        const { value, undo } = await this.#tracked(async () => {
          this.#rolling = state;
          this.#takeMessages();
          try {
            const done = await withTarget(rollTarget, () => runBasicAction(actor, effectiveRequest, rollTarget));
            const messages = this.#takeMessages();
            if (state.cancelled) {
              return { ok: false, cancelled: true } as RollResponse & {
                note?: string | null;
                notes?: string[];
                title?: string;
                bonusDamage?: { formula: string; types: string[]; title: string; targetId: string } | null;
                flatCheckFailed?: FlatCheckOutcome | null;
                flatCheckRemaining?: FlatCheckPrompt[];
              };
            }
            if (state.flatCheckFailed) {
              const failedRes = makeFlatCheckFailedResult(
                actor,
                done.title || state.preview?.title || '',
                state.flatCheckFailed,
                state.flatCheckOutcomes ?? [state.flatCheckFailed],
                false,
                rollTarget ? { id: rollTarget.id, name: rollTarget.name } : null,
              );
              return {
                ok: true,
                result: failedRes,
                title: done.title,
                flatCheckFailed: state.flatCheckFailed,
                flatCheckRemaining: state.flatCheckRemaining ?? [],
              };
            }
            if (slug === 'point-out') {
              const explicitTargets = (request.targetIds ?? (target ? [target.id] : []))
                .map((tid) => this.#actors().get(tid))
                .filter(Boolean);
              const applied = await resolvePointOut(actor, explicitTargets, this.#actors().contents);
              return { ok: true, note: applied.notes[0] ?? done.note, notes: applied.notes, title: done.title };
            }
            const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
            if (!message) return { ok: true, note: done.note, title: done.title };
            const result = checkResult(message, message.rolls[0], actor, null, rollTarget);
            if (!result.title) result.title = done.title;
            if (state.flatCheckOutcomes?.length) result.flatChecks = state.flatCheckOutcomes;
            const rollOptions: string[] = message?.flags?.pf2e?.context?.options ?? [];
            let notes: string[] = escapeNote ? [escapeNote] : [];
            let bonusDamage: { formula: string; types: string[]; title: string; targetId: string } | null = null;
            if (slug === 'perform') {
              const hasFascinating = Boolean(fascinatingPerformanceConfig(actor));
              let bravadoOutcome: CheckOutcome | null = (result.outcome as CheckOutcome | null) ?? null;
              if (hasFascinating && performTargets.length > 0 && typeof result.total === 'number') {
                const combat = this.world.game.combat ?? this.world.game.combats?.active;
                const inCombat = Boolean(combat?.started);
                const bestRaw = await resolveFascinatingPerformance(actor, performTargets, result.total, result.die ?? null, inCombat, notes);
                if (bestRaw) bravadoOutcome = bestRaw;
              }
              if (bravadoOutcome && isBravadoActionForActor(actor, 'perform', rollOptions)) {
                await applyBravadoPanache(actor, bravadoOutcome, notes);
              }
            } else if (slug === 'hide' || slug === 'sneak') {
              result.secret = true;
              const explicitTargets = (request.targetIds ?? (target ? [target.id] : []))
                .map((tid) => this.#actors().get(tid))
                .filter(Boolean);
              const observers = defaultStealthObservers(actor, explicitTargets);
              const applied = await resolveSecretStealthCheck(
                actor,
                slug,
                result.total,
                result.die ?? null,
                observers,
                result.outcome ?? null,
              );
              notes = applied.notes;
            } else if (slug === 'seek') {
              result.secret = true;
              const explicitTargets = (request.targetIds ?? (target ? [target.id] : []))
                .map((tid) => this.#actors().get(tid))
                .filter(Boolean);
              const applied = await resolveSeekAgainstHidden(actor, result.total, result.die ?? null, explicitTargets);
              notes = applied.notes;
            } else if (result.outcome) {
              const stat = done.skillUsed ? actor.getStatistic?.(done.skillUsed) : null;
              const aidRank = stat ? Number(stat.rank ?? (stat.proficient ? 1 : 0)) : 0;
              const applied = await applyBasicActionOutcome({
                actor,
                target: rollTarget,
                slug: done.slug,
                variant: done.variant,
                outcome: result.outcome,
                aidRank,
                interactive: options.interactive ?? true,
                rollOptions,
              });
              notes.push(...applied.notes);
              bonusDamage = applied.bonusDamage ?? null;
              if (applied.assistedRecovery) {
                const ar = applied.assistedRecovery;
                const bleedTarget = this.#actors().get(ar.targetId);
                const cond = bleedTarget?.items?.get?.(ar.conditionId) ?? null;
                if (bleedTarget && cond) {
                  let die: number | null =
                    typeof options.input?.assistedFlatDie === 'number' && options.input.assistedFlatDie >= 1 && options.input.assistedFlatDie <= 20
                      ? Math.trunc(options.input.assistedFlatDie)
                      : null;
                  let cancelledFlat = false;
                  if (die === null && options.interactive !== false && !options.input && this.#host.askRoll) {
                    const flatPreview: RollPreview = {
                      kind: 'check',
                      actorId: bleedTarget.id,
                      title: `Остановка кровотечения (${bleedTarget.name}): чистая проверка`,
                      modifiers: [],
                      total: 0,
                      formula: null,
                      dc: ar.dc,
                      dcLabel: `чистая проверка (помощь: КС ${ar.baseDc} → ${ar.dc})`,
                      target: null,
                      rollTwice: false,
                      dice: [{ number: 1, faces: 20, label: null }],
                    };
                    const ans = await this.#host.askRoll(flatPreview);
                    if (ans !== null) {
                      die = this.#rollFlatD20(ans).die;
                    } else {
                      cancelledFlat = true;
                    }
                  }
                  if (!cancelledFlat && die === null && typeof options.input?.assistedFlatDie !== 'number') {
                    die = this.#rollFlatD20({}).die;
                  }
                  if (die !== null) {
                    const passed = die >= ar.dc;
                    if (passed) {
                      await cond.delete();
                      notes.push(`Чистая проверка восстановления КС ${ar.dc}: выпало ${die} — кровотечение остановлено!`);
                    } else {
                      notes.push(`Чистая проверка восстановления КС ${ar.dc}: выпало ${die} — провал (кровотечение остаётся, в конце хода КС ${ar.baseDc})`);
                    }
                  }
                }
              }
            }
            if (done.slug && shouldBreakStealthOnBasicAction(done.slug)) {
              if (hasAnySecretStealth(actor) || actor.getCondition?.('hidden') || actor.getCondition?.('undetected')) {
                await breakStealth(actor);
                notes.push(`${actor.name}: скрытность спала`);
              }
            }
            return { ok: true, result, title: done.title, note: done.note, notes, bonusDamage };
          } finally {
            physicalDice.length = 0;
            this.#rolling = null;
          }
        });
        return { ...value, undo };
      } catch (error) {
        Hooks.onError('Engine.basicAction', error);
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Накладывает эффект временного иммунитета к Лечению ран или Боевой медицине с учётом черт целителя и цели. */
  async #applyMedicineImmunity(healer: Any, receiver: Any, kind: 'treat-wounds' | 'battle-medicine'): Promise<string | null> {
    const uuid = kind === 'battle-medicine' ? BATTLE_MEDICINE_IMMUNITY_UUID : TREAT_WOUNDS_IMMUNITY_UUID;
    const dur = medicineImmunityDuration(healer, receiver, kind);
    const doc = fromUuidSync(uuid);
    let source: Any;
    if (doc && doc.documentName === 'Item') {
      source = doc.toObject();
      delete source._id;
      source._stats = { ...(source._stats ?? {}), compendiumSource: uuid };
    } else {
      source = {
        type: 'effect',
        name: kind === 'battle-medicine' ? 'Эффект: Иммунитет к боевой медицине' : 'Эффект: Иммунитет к лечению ран',
        img: 'icons/magic/life/heart-cross-strong-green.webp',
        system: {
          slug: kind === 'battle-medicine' ? 'effect-battle-medicine-immunity' : 'effect-treat-wounds-immunity',
          level: { value: 1 },
          description: { value: '' },
          duration: { value: dur.value, unit: dur.unit, expiry: 'turn-start', sustained: false },
          rules: [],
          tokenIcon: { show: true },
        },
        _stats: { compendiumSource: uuid },
      };
    }
    if (kind === 'battle-medicine') {
      source.name = `${source.name} (${healer.name})`;
    }
    source.system = {
      ...(source.system ?? {}),
      context: {
        origin: { actor: healer.uuid, token: null, item: null, spellcasting: null, rollOptions: [] },
        target: { actor: receiver.uuid, token: null },
        roll: null,
      },
    };
    applyDuration(source, { value: dur.value, unit: dur.unit });
    if (kind === 'battle-medicine') {
      source.flags = {
        ...(source.flags ?? {}),
        lodge: {
          ...(source.flags?.lodge ?? {}),
          healerId: healer.id,
          perHealerImmunity: true,
        },
      };
    }
    const before = effectIds(receiver);
    await receiver.createEmbeddedDocuments('Item', [source]);
    await replaceRepeatedEffects(receiver, before);
    const what = kind === 'battle-medicine' ? `боевой медицине (${healer.name})` : 'лечению ран';
    return `${receiver.name}: иммунитет к ${what} на ${dur.label}${dur.reason ? ` (${dur.reason})` : ''}`;
  }

  /** «Использовать» действие или реакцию из листа: тратит использование, вешает эффект (доспех, стойка, бафф/дебафф). */
  useAction(
    actorId: string,
    itemId: string,
    options: { targetIds?: string[]; createShield?: boolean | null; interactive?: boolean; unstableDie?: number } = {},
  ): Promise<ActionUseResult> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const targetItem = actor.items.get(itemId);
        const itemTraits: string[] = Array.isArray(targetItem?.system?.traits?.value) ? targetItem.system.traits.value : [];
        const hasUnstable =
          Boolean(targetItem) && (itemTraits.includes('unstable') || Boolean(targetItem.traits?.has?.('unstable')));
        let unstableDie: number | null = null;
        if (hasUnstable) {
          if (isInventorUnstableFailed(actor)) {
            throw new Error('Нестабильность провалена: требуется 10-минутный ремонт');
          }
          if (typeof options.unstableDie === 'number') {
            unstableDie = Math.max(1, Math.min(20, Math.trunc(options.unstableDie)));
          } else if (options.interactive !== false && this.#host.askRoll) {
            const preview: RollPreview = {
              kind: 'check',
              actorId: actor.id,
              title: `Нестабильность (${targetItem.name})`,
              modifiers: [],
              total: 0,
              formula: null,
              dc: 15,
              dcLabel: 'чистая проверка',
              target: null,
              rollTwice: false,
              dice: [{ number: 1, faces: 20, label: null }],
            };
            const flatInput = await this.#host.askRoll(preview);
            if (flatInput === null) {
              return {
                ok: false,
                cancelled: true,
                use: { name: String(targetItem.name), frequency: null, selfEffect: null, hint: null, cancelled: true },
                undo: null,
              };
            }
            const typed = flatInput.dice?.[0];
            unstableDie =
              typeof typed === 'number' && typed >= 1 && typed <= 20
                ? Math.trunc(typed)
                : Math.floor(Math.random() * 20) + 1;
          } else {
            unstableDie = Math.floor(Math.random() * 20) + 1;
          }
        }
        const { value, undo } = await this.#tracked(async () => {
          this.#choiceCancelled = false;
          const preItem = actor.items.get(itemId);
          if (preItem && String(preItem.slug ?? '').toLowerCase() === 'arcane-cascade' && isMagusActor(actor)) {
            const entered = await enterArcaneCascade(actor, null);
            return {
              name: String(preItem.name ?? 'Арканный каскад'),
              frequency: null,
              selfEffect: 'Арканный каскад',
              hint: entered.free ? 'Свободный вход (◇), тип урона: ' + entered.damageType : `Тип урона: ${entered.damageType}`,
              cancelled: false,
            };
          }
          const used = await useItemAction(actor, itemId, { ...options, ask: this.#host.ask ?? null });
          if (used.cancelled || this.#choiceCancelled) {
            this.#choiceCancelled = false;
            return { ...used, cancelled: true };
          }
          if (hasUnstable && unstableDie !== null) {
            const outcome = await applyUnstableCheckOutcome(actor, unstableDie, 15);
            used.hint = used.hint ? `${used.hint} · ${outcome.summary}` : outcome.summary;
          }
          // Когда потратили: от этого времени часы кампании вернут использование (#rechargeByTime).
          const item = actor.items.get(itemId);
          if (item && String(item.slug ?? '').toLowerCase() === 'running-recharge' && isMagusActor(actor)) {
            await setMagusCharged(actor, true);
            used.hint = used.hint ? `${used.hint} · «Зачарованный удар» перезаряжен` : '«Зачарованный удар» перезаряжен';
          }
          // Блок 6.3: автозапуск перезарядки дыханий и особых способностей существ.
          if (item && actor.type === 'npc') {
            const rechargeFormula = parseAbilityRechargeFormula(item);
            if (rechargeFormula) {
              const map = { ...readAbilityRecharges(actor) };
              if (!map[item.id] || map[item.id]!.remaining <= 0) {
                let rounds = 1;
                if (/^\d+$/.test(rechargeFormula)) {
                  rounds = Math.max(1, Math.trunc(Number(rechargeFormula)));
                } else {
                  const rolled = await performInlineDamage(
                    actor,
                    { kind: 'inline-damage', formula: rechargeFormula, types: [], title: `Перезарядка: ${item.name}`, plain: true },
                    null,
                    this.options.creaturesWithoutDialog ? null : (this.#host.askRoll ? (p) => this.#host.askRoll!(p) : null),
                  );
                  physicalDice.length = 0;
                  if (!rolled.cancelled) rounds = Math.max(1, Math.trunc(Number(rolled.roll?.total) || 1));
                  else rounds = 0;
                }
                if (rounds > 0) {
                  map[item.id] = { name: String(item.name), formula: rechargeFormula, remaining: rounds };
                  await actor.update({ 'flags.lodge.abilityRecharges': map });
                  const note = `Перезарядка: ${rounds} раунд.`;
                  used.hint = used.hint ? `${used.hint} · ${note}` : note;
                }
              }
            }
          }
          const frequency = item?.frequency;
          if (frequency && Number(frequency.value) < Number(frequency.max) && typeof item.flags?.lodge?.frequencySpentAt !== 'number') await item.update({ 'flags.lodge.frequencySpentAt': this.worldTime });
          if (item?.slug === 'hunt-prey') {
            if (actor.flags?.lodge?.manualPrecision !== undefined) {
              await actor.update({ 'flags.lodge.-=manualPrecision': null });
            }
            for (const domain of Object.values(actor.synthetics?.toggles ?? {}) as Any[]) {
              for (const toggle of Object.values(domain) as Any[]) {
                if (toggle?.option === 'precision-hunters-edge' && toggle.checked) {
                  await actor.toggleRollOption(String(toggle.domain), 'precision-hunters-edge', toggle.itemId ?? null, false);
                }
              }
            }
          }
          return used;
        });
        if (value.cancelled) {
          if (undo) await this.#revertUndoInline(undo);
          return { ok: false, cancelled: true, use: value, undo: null };
        }
        return { ok: true, use: value, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  // --- Встречи ---

  encounters(): EncounterBrief[] {
    return this.#combats().contents.map((combat: Any) => encounterBrief(combat));
  }

  /** Встреча для экрана; без id — идущая (активная). */
  encounter(id?: string | null): EncounterView | null {
    const combat = id ? this.#combats().get(id) : G.game.combat;
    return combat ? encounterView(combat) : null;
  }

  encounterCommand(command: EncounterCommand): Promise<EncounterResult> {
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(() => this.#encounterCommand(command));
        if (value.report && undo) value.report.items.push(...this.#expired(undo));
        return { ok: true, ...value, undo };
      } catch (error) {
        Hooks.onError('Engine.encounter', error);
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Существа из библиотеки (несколько одинаковых) — в кампанию и сразу в идущую встречу; одно событие журнала. */
  addToEncounter(uuid: string, count: number): Promise<EncounterResult & { actorIds?: string[] }> {
    return this.#serial(async () => {
      try {
        const { value, undo } = await this.#tracked(async () => {
          const ids = await this.createCopies(uuid, count);
          if (G.game.combat) await this.#encounterCommand({ type: 'add', actorIds: ids });
          return ids;
        });
        return { ok: true, undo, actorIds: value };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  #combat(id?: string | null): Any {
    const combat = id ? this.#combats().get(id) : G.game.combat;
    if (!combat) throw new Error(id ? 'Такой встречи нет' : 'Нет идущей встречи: создай встречу во вкладке «Бой»');
    return combat;
  }

  #combatant(id: string): { combat: Any; combatant: Any } {
    for (const combat of this.#combats().contents) {
      const combatant = combat.combatants.get(id);
      if (combatant) return { combat, combatant };
    }
    throw new Error('Такого участника во встрече уже нет');
  }

  async #encounterCommand(command: EncounterCommand): Promise<Omit<EncounterResult, 'ok' | 'undo'>> {
    switch (command.type) {
      case 'create': {
        const Combat = this.world.CONFIG.Combat.documentClass;
        const count = this.#combats().size + 1;
        const combat = await Combat.create({ name: command.name?.trim() || `Встреча ${count}`, active: false, round: 0, turn: null });
        if (!combat) throw new Error('Встреча не создалась');
        await combat.activate();
        return { encounterId: combat.id };
      }
      case 'activate':
        await this.#combat(command.encounterId).activate();
        return { encounterId: command.encounterId };
      case 'rename': {
        const name = command.name.trim();
        if (!name) throw new Error('У встречи должно быть название');
        await this.#combat(command.encounterId).update({ name });
        return {};
      }
      case 'delete':
      case 'end': {
        const combat = this.#combat(command.type === 'delete' ? command.encounterId : null);
        await this.#expireTurnGear(combat.id);
        for (const combatant of combat.combatants.contents) {
          if (combatant.actor) {
            const susCombatEnd = await advanceSustainedSpells(combatant.actor, this.worldTime, true);
            if (susCombatEnd.linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(susCombatEnd.linkedTargetEffects);
            if (combatant.actor.flags?.lodge?.precisionHits !== undefined) {
              await combatant.actor.update({ 'flags.lodge.-=precisionHits': null });
            }
            await clearSecretStealth(combatant.actor);
            await resetMagusCombatEnd(combatant.actor);
            await setReactionUsed(combatant.actor, false);
            if (combatant.actor.flags?.lodge?.abilityRecharges) {
              await combatant.actor.update({ 'flags.lodge.-=abilityRecharges': null });
            }
            if (combatant.actor.flags?.lodge?.regenerationDeactivated) {
              await combatant.actor.update({ 'flags.lodge.-=regenerationDeactivated': null });
            }
            if (combatant.actor.flags?.lodge?.auraRoundMarks) {
              await combatant.actor.update({ 'flags.lodge.-=auraRoundMarks': null });
            }
          }
        }
        await this.#dismissEncounterSummons(combat);
        await combat.delete();
        for (const actor of this.#actors().contents) {
          if (['character', 'npc'].includes(actor.type)) await reconcileConjuredEquipment(actor);
        }
        return { encounterId: combat.id };
      }
      case 'add': {
        const combat = this.#combat(command.encounterId);
        const present = new Set(combat.combatants.map((combatant: Any) => combatant.actorId));
        const data = command.actorIds
          .filter((id) => !present.has(id))
          .map((id) => this.#actor(id))
          .filter((actor: Any) => !['loot', 'party', 'vehicle'].includes(actor.type))
          .map((actor: Any) => ({ actorId: actor.id, name: actor.name, hidden: Boolean(command.hidden), flags: { lodge: { revealed: true } } }));
        if (data.length) await combat.createEmbeddedDocuments('Combatant', data);
        return { encounterId: combat.id };
      }
      case 'remove': {
        const { combat, combatant } = this.#combatant(command.combatantId);
        const removedActorId = String(combatant.actorId ?? '');
        await combat.deleteEmbeddedDocuments('Combatant', [combatant.id]);
        await this.#clearDeadHuntedPrey(removedActorId);
        return {};
      }
      case 'initiative': {
        const { combat, combatant } = this.#combatant(command.combatantId);
        if (command.value === null || !Number.isFinite(command.value)) await combatant.update({ initiative: null });
        else {
          await combat.setInitiative(combatant.id, Math.trunc(command.value));
          const scoutIds = this.#scoutEffectsOf(combatant.actor).map((effect: Any) => String(effect.id));
          if (scoutIds.length && combatant.actor) await combatant.actor.deleteEmbeddedDocuments('Item', scoutIds);
        }
        return {};
      }
      case 'rollInitiative': {
        const combat = this.#combat();
        const all: Any[] = combat.combatants.contents;
        const chosen = command.combatantIds?.length
          ? all.filter((combatant) => command.combatantIds!.includes(combatant.id))
          : all.filter((combatant) => (command.which === 'npc' ? !combatant.actor?.hasPlayerOwner : command.which === 'unrolled' ? typeof combatant.initiative !== 'number' : true));
        const rolls: CheckResult[] = [];
        const values: { id: string; value: number; statistic: string | null }[] = [];
        for (const combatant of chosen) {
          const actor = combatant.actor;
          if (!actor?.initiative) continue;
          const hasPreInput = command.inputs && Object.prototype.hasOwnProperty.call(command.inputs, combatant.id);
          const preInput = hasPreInput ? command.inputs![combatant.id] : undefined;
          if (hasPreInput && preInput === null) continue;
          const rolled = await this.#rollInitiative(
            combatant,
            hasPreInput ? false : this.interactiveFor(actor.id),
            preInput ?? null,
          );
          if (!rolled) continue;
          rolls.push(rolled.result);
          values.push({ id: combatant.id, value: rolled.result.total, statistic: rolled.statistic });
        }
        if (values.length) await combat.setMultipleInitiatives(values);
        return { rolls };
      }
      case 'start': {
        const combat = this.#combat();
        if (!combat.combatants.size) throw new Error('Во встрече никого нет');
        for (const combatant of combat.combatants.contents) {
          if (combatant.actor?.flags?.lodge?.auraRoundMarks) {
            await combatant.actor.update({ 'flags.lodge.-=auraRoundMarks': null });
          }
        }
        const report = await this.#advance(combat, 'start');
        return { report, ...(report.sustainReminder ? { sustainReminder: report.sustainReminder } : {}) };
      }
      case 'next': {
        const combat = this.#combat();
        const report = await this.#advance(combat, combat.started ? 'next' : 'start');
        return { report, ...(report.sustainReminder ? { sustainReminder: report.sustainReminder } : {}) };
      }
      case 'previous':
        await this.#combat().previousTurn();
        return {};
      case 'cancel': {
        const combat = this.#combat();
        if (!combat.started) return {};
        await this.#expireTurnGear(combat.id);
        await combat.update({ round: 0, turn: null });
        for (const combatant of combat.combatants.contents) {
          if (combatant.flags?.lodge?.delayed) {
            await combatant.update({ 'flags.lodge.delayed': false });
          }
          const actor = combatant.actor;
          if (actor?.flags?.lodge?.precisionHits !== undefined) {
            await actor.update({ 'flags.lodge.-=precisionHits': null });
          }
          if (actor) {
            await clearSecretStealth(actor);
            await setReactionUsed(actor, false);
            if (actor.flags?.lodge?.auraRoundMarks) {
              await actor.update({ 'flags.lodge.-=auraRoundMarks': null });
            }
          }
        }
        return {};
      }
      case 'delay': {
        const { combat, combatant } = this.#combatant(command.combatantId);
        const current = combat.combatant?.id === combatant.id;
        await combatant.update({ 'flags.lodge.delayed': true });
        if (current && combat.started) return { report: await this.#advance(combat, 'next', combatant) };
        return {};
      }
      case 'return': {
        const { combat, combatant } = this.#combatant(command.combatantId);
        const current = combat.combatant;
        if (!combat.started || !current || typeof current.initiative !== 'number') {
          await combatant.update({ 'flags.lodge.delayed': false });
          return {};
        }
        // Вернувшийся встаёт в порядок сразу за тем, чей сейчас ход, и ходит следующим.
        const priority = Number(current.overridePriority?.(current.initiative) ?? current.actor?.initiative?.tiebreakPriority ?? 3) + 0.5;
        await combatant.update({ 'flags.lodge.delayed': false });
        await combat.setMultipleInitiatives([{ id: combatant.id, value: current.initiative, overridePriority: priority }]);
        return { report: await this.#advance(combat, 'next') };
      }
      case 'hidden':
        await this.#combatant(command.combatantId).combatant.update({ hidden: command.value });
        return {};
      case 'defeated':
        await this.#combatant(command.combatantId).combatant.update({ defeated: command.value });
        return {};
      case 'reveal':
        await this.#combatant(command.combatantId).combatant.update({ 'flags.lodge.revealed': command.value });
        return {};
      case 'move': {
        const { combat, combatant } = this.#combatant(command.combatantId);
        if (combatant.flags?.lodge?.delayed) return {};
        const turns: Any[] = (combat.turns?.length ? combat.turns : combat.combatants.contents).filter((c: Any) => !c.flags?.lodge?.delayed);
        const index = turns.findIndex((c) => c.id === combatant.id);
        const target = command.direction === 'up' ? index - 1 : index + 1;
        if (index < 0 || target < 0 || target >= turns.length) return {};
        const neighbor = turns[target];
        const newOrder = [...turns];
        newOrder.splice(index, 1);
        newOrder.splice(target, 0, combatant);

        const initOf = (c: Any): number | null => (typeof c?.initiative === 'number' ? c.initiative : null);
        const curInit = initOf(combatant);
        const neighborInit = initOf(neighbor);
        if (curInit === null && neighborInit === null) {
          await combat.setMultipleInitiatives(
            newOrder.map((c, i) => ({
              id: c.id,
              value: newOrder.length - i,
              overridePriority: i,
              ...(c.flags?.pf2e?.initiativeStatistic ? { statistic: c.flags.pf2e.initiativeStatistic } : {}),
            })),
          );
          return {};
        }

        const aboveInit = initOf(newOrder[target - 1] ?? null);
        const belowInit = initOf(newOrder[target + 1] ?? null);
        let newInit: number;
        if (curInit !== null && curInit === neighborInit) newInit = curInit;
        else if (aboveInit !== null && belowInit !== null) {
          if (aboveInit === belowInit) newInit = belowInit;
          else if (command.direction === 'up') newInit = belowInit + 1;
          else newInit = aboveInit - 1;
        } else if (belowInit !== null) newInit = belowInit + 1;
        else if (aboveInit !== null) newInit = aboveInit - 1;
        else newInit = curInit ?? 0;

        const sameInit = newOrder.filter((c) => c.id === combatant.id || initOf(c) === newInit);
        await combat.setMultipleInitiatives(
          sameInit.map((c, priority) => ({
            id: c.id,
            value: newInit,
            overridePriority: priority,
            ...(c.flags?.pf2e?.initiativeStatistic ? { statistic: c.flags.pf2e.initiativeStatistic } : {}),
          })),
        );
        return {};
      }
      case 'awardXp': {
        const combat = this.#combat();
        const view = encounterView(combat);
        const xp = Math.trunc(command.xp ?? view.metrics?.xpPerPlayer ?? 0);
        if (xp <= 0) throw new Error('За эту встречу опыта не положено: нет врагов или группы');
        const party = combat.combatants.contents.map((combatant: Any) => combatant.actor).filter((actor: Any) => actor?.type === 'character' && actor.alliance === 'party');
        if (!party.length) throw new Error('Во встрече нет персонажей группы');
        for (const actor of party) await actor.update({ 'system.details.xp.value': (actor.system.details.xp?.value ?? 0) + xp });
        return {};
      }
    }
  }

  /** Отмечает реакцию актёра потраченной до начала следующего хода (или сбрасывает). */
  setReactionUsed(actorId: string, used: boolean): Promise<boolean> {
    return this.#serial(async () => {
      const actor = this.#actors().get(actorId);
      if (!actor) return false;
      await setReactionUsed(actor, used);
      return true;
    });
  }

  /** Проверяет, сработали ли напоминания о реакциях после броска проверки/атаки/спасброска. */
  detectCheckReactions(
    actorId: string,
    result: CheckResult,
    context: { targetId?: string | null; statistic?: string | null; saveLabel?: string | null } = {},
  ): ReactionReminder[] {
    const out: ReactionReminder[] = [];
    const actor = this.#actors().get(actorId) ?? null;
    const target = context.targetId ? (this.#actors().get(context.targetId) ?? null) : (result.target?.id ? (this.#actors().get(result.target.id) ?? null) : null);

    const riposte = detectOpportuneRiposte(actor, target, result);
    if (riposte) out.push(riposte);

    const persistence = detectElvenPersistence(actor, context.statistic ?? null, result);
    if (persistence) out.push(persistence);

    const knot = detectRedThreadKnot(actor, result, context.saveLabel ?? undefined);
    if (knot) out.push(knot);

    return out;
  }

  /** Снимок состояния щита и HP до получения урона (для напоминания о Блоке щитом при смертельном ударе). */
  snapshotShieldBlockState(targetId: string): ShieldBlockPreState | null {
    const target = this.#actors().get(targetId) ?? null;
    return snapshotShieldBlockState(target);
  }

  /** Возвращает объединённый список признаков (traits) актёра в нижнем регистре. */
  actorTraits(actorId: string): string[] {
    const actor = this.#actors().get(actorId) ?? null;
    if (!actor) return [];
    const set = new Set<string>();
    const sysTraits = actor.system?.traits?.value;
    if (Array.isArray(sysTraits)) {
      for (const t of sysTraits) {
        const s = String(t ?? '').trim().toLowerCase();
        if (s) set.add(s);
      }
    }
    if (actor.traits && typeof actor.traits[Symbol.iterator] === 'function') {
      for (const t of actor.traits) {
        const s = String(t ?? '').trim().toLowerCase();
        if (s) set.add(s);
      }
    }
    return [...set];
  }

  /** Проверяет напоминание «Блок щитом» / «Стеклянный щит» после получения урона. */
  detectDamageReactions(
    targetId: string,
    applied: AppliedDamage,
    context: { damageTypes?: string[]; fromSpellOrMagic?: boolean; fromPersistent?: boolean; preState?: ShieldBlockPreState | null } = {},
  ): ReactionReminder[] {
    const target = this.#actors().get(targetId) ?? null;
    const hit = detectShieldBlock(target, applied, context);
    return hit ? [hit] : [];
  }

  /** Проверяет напоминание «Корневые сапоги» при попытке принудительного перемещения. */
  detectForcedMoveReactions(targetIds: string[], sourceName: string, actionLabel: string): ReactionReminder[] {
    const out: ReactionReminder[] = [];
    const seen = new Set<string>();
    for (const tid of targetIds) {
      if (!tid || seen.has(tid)) continue;
      seen.add(tid);
      const target = this.#actors().get(tid) ?? null;
      const hit = detectRootBoots(target, sourceName, actionLabel);
      if (hit) out.push(hit);
    }
    return out;
  }

  /** Превью броска инициативы участника (для отправки на телефон игрока). */
  previewInitiative(combatantId: string): Promise<RollPreview | null> {
    return this.#serial(async () => {
      try {
        const { combatant } = this.#combatant(combatantId);
        const actor = combatant.actor;
        if (!actor?.initiative) return null;
        const state: RollingState = { actor, expectedKind: 'check', input: null, interactive: false, previewOnly: true, cancelled: false, preview: null as RollPreview | null };
        this.#rolling = state;
        this.#takeMessages();
        try {
          await actor.initiative.roll({ combatant, updateTracker: false });
          this.#takeMessages();
          return state.preview;
        } finally {
          physicalDice.length = 0;
          this.#rolling = null;
        }
      } catch {
        return null;
      }
    });
  }

  /** Бросок инициативы одного участника — через окно броска (если нужно), строго по одному. */
  async #rollInitiative(combatant: Any, interactive: boolean, preInput: RollInput | null = null): Promise<{ result: CheckResult; statistic: string | null } | null> {
    const actor = combatant.actor;
    const state: RollingState = { actor, expectedKind: 'check', input: preInput, interactive: preInput ? false : interactive, cancelled: false, preview: null as RollPreview | null };
    this.#rolling = state;
    this.#takeMessages();
    try {
      const rolled = await actor.initiative.roll({ combatant, updateTracker: false });
      const messages = this.#takeMessages();
      if (state.cancelled || !rolled?.roll) return null;
      const message = [...messages].reverse().find((entry: Any) => (entry.rolls?.length ?? 0) > 0) ?? null;
      const result = checkResult(message, rolled.roll, actor);
      result.title = result.title || 'Инициатива';
      const domains: string[] = rolled.roll.options?.domains ?? [];
      const statistic = domains.find((slug) => slug in (G.CONFIG.PF2E.skills ?? {}) || slug === 'perception') ?? null;
      return { result, statistic };
    } finally {
      physicalDice.length = 0;
      this.#rolling = null;
    }
  }

  /** Смена хода завершает защиту и при равной инициативе, и у получателя вне очереди. */
  async #expireTurnGear(combatId: string): Promise<void> {
    for (const actor of this.#actors().contents) {
      const ids = (actor.itemTypes.effect ?? []).filter((e: Any) => e.flags?.lodge?.untilTurnEnd === combatId).map((e: Any) => e.id);
      if (ids.length) await actor.deleteEmbeddedDocuments('Item', ids);
    }
  }

  /**
   * Следующий ход (или начало боя) и всё, что случается на стыке ходов: продолжительный урон и быстрое лечение
   * (сообщения системы), снижение испуга в конце хода, напоминания о поддержании.
   */
  async #advance(combat: Any, how: 'start' | 'next', ending: Any = null): Promise<TurnReport> {
    const endedCombatant = how === 'next' ? (ending ?? combat.combatant) : null;
    const endedActor = endedCombatant?.actor ?? null;
    this.#takeMessages();
    if (how === 'start') {
      await combat.startCombat();
      for (const combatant of combat.combatants.contents) {
        if (combatant.actor) {
          await setReactionUsed(combatant.actor, false);
          await this.#resetUnloadedWeapons(combatant.actor);
          if (isMagusActor(combatant.actor)) {
            await setMagusCharged(combatant.actor, true);
            await clearMagusTurnState(combatant.actor);
            await resetMagusAloofToggle(combatant.actor);
          }
        }
      }
    } else {
      await combat.nextTurn();
      await this.#expireTurnGear(combat.id);
      if (endedActor) {
        await resetMagusTurnEnd(endedActor);
      }
      const startedActor = combat.combatant?.actor ?? null;
      if (startedActor) {
        await setReactionUsed(startedActor, false);
        await clearMagusTurnState(startedActor);
        await applyInexorableIronTempHp(startedActor);
      }
    }
    await this.#settle();
    for (const combatant of combat.combatants.contents) {
      if (combatant.actor) await reconcileConjuredEquipment(combatant.actor);
    }
    const messages = this.#takeMessages();
    const auto = true;
    const items: TurnItem[] = [];
    const handledRegenFor = new Set<string>();
    for (const message of messages) {
      const roll = message.rolls?.[0];
      if (!roll) continue;
      const actor = message.actor ?? (message.speaker?.actor ? this.#actors().get(message.speaker.actor) : null);
      if (!actor) continue;
      const originUuid = message.flags?.pf2e?.origin?.uuid;
      const origin = typeof originUuid === 'string' ? fromUuidSync(originUuid) : null;
      const kinds: Set<string> = roll.kinds instanceof Set ? roll.kinds : new Set();
      if (origin?.system?.persistent) {
        const item: TurnItem = { kind: 'persistent', actorId: actor.id, actorName: actor.name, text: `${origin.name}: ${roll.total} урона`, done: false, action: { type: 'apply', messageId: message.id } };
        items.push(item);
        const dc = gearRecoveryDC(actor,origin.system.persistent);
        const recoveryPrompt: TurnItem = { kind: 'recovery', actorId: actor.id, actorName: actor.name, text: `Проверка восстановления от «${origin.name}», КС ${dc}`, done: false, action: { type: 'recovery', conditionId: origin.id, dc } };
        // Пошагово : и урон, и проверку восстановления Ведущий делает сам — кнопками, у всех.
        if (!auto) {
          items.push(recoveryPrompt);
          continue;
        }
        const applied = await applyDamage({ targetId: actor.id, messageId: message.id }, () => this.#takeMessages());
        const removedDead = applied.hp.after <= 0 && (await this.#removeDeadEnemyFromCombats(actor));
        item.done = true;
        delete item.action;
        item.text = `${origin.name}: ${applied.text || `${applied.applied} урона`}`;
        if (removedDead) {
          continue;
        }
        if (!this.options.deferAutoFlatChecks && !actor.hasPlayerOwner && this.options.creaturesWithoutDialog) {
          const recovery = await this.#recovery(actor, origin.id, { interactive: false });
          if (recovery.ok && recovery.result?.kind === 'check') items.push({ kind: 'recovery', actorId: actor.id, actorName: actor.name, text: `Проверка восстановления: ${recovery.result.total} против КС ${dc} — ${recovery.result.outcome === 'success' ? 'урон прошёл' : 'урон продолжается'}`, done: true });
        } else {
          items.push(recoveryPrompt);
        }
      } else if (kinds.has('healing') && !kinds.has('damage')) {
        const regen = detectRegenerationInfo(actor);
        const deact = regen ? readRegenerationDeactivation(actor) : null;
        if (regen && deact) {
          handledRegenFor.add(actor.id);
          items.push({
            kind: 'healing',
            actorId: actor.id,
            actorName: actor.name,
            text: `Регенерация отключена (${deact.byLabel}) — в этот ход не лечится`,
            done: true,
          });
          continue;
        }
        const label = regen ? 'Регенерация' : 'Быстрое лечение';
        const item: TurnItem = { kind: 'healing', actorId: actor.id, actorName: actor.name, text: `${label}: ${roll.total}`, done: false, action: { type: 'apply', messageId: message.id, heal: true } };
        items.push(item);
        if (!auto) continue;
        const beforeHpVal = Number(actor.system?.attributes?.hp?.value ?? 0) || 0;
        const applied = await applyDamage({ targetId: actor.id, messageId: message.id, heal: true }, () => this.#takeMessages());
        if (regen) {
          handledRegenFor.add(actor.id);
          if (beforeHpVal <= 0 && applied.hp.after > 0 && actor.hasCondition?.('unconscious')) {
            await actor.decreaseCondition?.('unconscious', { forceRemove: true });
          }
        }
        item.done = true;
        delete item.action;
        const wokeUp = regen && beforeHpVal <= 0 && applied.hp.after > 0 ? ' (приходит в себя)' : '';
        item.text = `${label}: +${Math.max(0, -applied.applied)} ОЗ${wokeUp}`;
      }
    }
    const afflictionPrompts: TurnAfflictionPrompt[] = [];
    if(endedActor){
      const temporary=endedActor.inventory.contents.filter((i:Any)=>i.flags?.lodge?.rubyCharges);
      if(temporary.length)await endedActor.updateEmbeddedDocuments('Item',temporary.map((i:Any)=>({_id:i.id,'flags.lodge.-=rubyCharges':null})));
    }
    if (endedActor && !endedActor.isDead) {
      const frightened = endedActor.getCondition?.('frightened');
      const frightenedFloor = activeAfflictionConditionFloors(endedActor).get('frightened') ?? 0;
      if (frightened && !frightened.isLocked && (frightened.value ?? 0) > frightenedFloor) {
        const value = frightened.value;
        if (auto) {
          await endedActor.decreaseCondition('frightened');
          items.push({ kind: 'frightened', actorId: endedActor.id, actorName: endedActor.name, text: `Испуг снижается: ${value} → ${value - 1}`, done: true });
        } else {
          items.push({ kind: 'frightened', actorId: endedActor.id, actorName: endedActor.name, text: `Конец хода: снизить испуг ${value} → ${value - 1}`, done: false, action: { type: 'frightened' } });
        }
      }

      const aff = await tickAfflictionsOnTurnEnd(endedActor, this.worldTime);
      for (const exp of aff.expired) {
        items.push({ kind: 'expired', actorId: endedActor.id, actorName: endedActor.name, text: `Недуг «${exp.name}»: максимальная длительность истекла`, done: true, afflictionId: exp.id, ...(exp.revealed ? {} : { hidden: true }) });
      }
      for (const onset of aff.onsetStarted) {
        items.push({ kind: 'affliction', actorId: endedActor.id, actorName: endedActor.name, text: `Недуг «${onset.name}»: инкубационный период завершён, началась стадия ${onset.stage} (${onset.stageText})`, done: true, afflictionId: onset.id, ...(onset.revealed ? {} : { hidden: true }) });
      }
      const isPlayer = endedActor.type === 'character' || Boolean(endedActor.hasPlayerOwner);
      for (const due of aff.due) {
        const hiddenFlag = due.revealed ? { afflictionId: due.id } : { afflictionId: due.id, hidden: true };
        if (auto && !isPlayer) {
          if (due.damage) {
            const done = await performInlineDamage(
              endedActor,
              { kind: 'inline-damage', formula: due.damage.formula, types: due.damage.types, title: `${due.name} (стадия ${due.stage})`, targetId: endedActor.id },
              endedActor,
              null,
            );
            physicalDice.length = 0;
            if (done.message) {
              const applied = await applyDamage({ targetId: endedActor.id, messageId: done.message.id }, () => this.#takeMessages());
              if (applied.hp.after <= 0) await this.#removeDeadEnemyFromCombats(endedActor);
              items.push({
                kind: 'affliction',
                actorId: endedActor.id,
                actorName: endedActor.name,
                text: `${due.name} (стадия ${due.stage}): урон ${applied.applied} (ОЗ ${applied.hp.before} → ${applied.hp.after})`,
                done: true,
                ...hiddenFlag,
              });
            }
          }
          const hpNow = Number(endedActor.system?.attributes?.hp?.value ?? 1);
          if (hpNow <= 0) {
            items.push({ kind: 'affliction', actorId: endedActor.id, actorName: endedActor.name, text: `${due.name}: существо погибло от урона`, done: true, ...hiddenFlag });
            continue;
          }
          const rolled = await this.#roll(
            endedActor.id,
            {
              kind: 'check',
              statistic: due.save,
              extraRollOptions:['item:trait:affliction','item:trait:'+(due.kind==='drug'?'poison':due.kind)],
              dc: due.dc,
              title: `Недуг «${due.name}»`,
              bonus: due.treatBonus ? { label: 'Лечение болезни', value: due.treatBonus, type: 'circumstance' } : null,
            },
            { interactive: false },
          );
          if (rolled.ok && rolled.result?.kind === 'check') {
            const res = await resolveAfflictionSaveOutcome(endedActor, due.id, rolled.result.outcome, this.worldTime);
            const transition = res.cured
              ? 'излечён'
              : res.pendingVirulent
                ? `успех — нужен ещё 1 успех (стадия ${res.newStage})`
                : res.newStage !== res.oldStage
                  ? `стадия ${res.oldStage} → ${res.newStage}`
                  : `стадия ${res.newStage}`;
            items.push({
              kind: 'affliction',
              actorId: endedActor.id,
              actorName: endedActor.name,
              text: `${due.name}: ${due.saveLabel} ${rolled.result.total} против КС ${due.dc} — ${rolled.result.outcomeLabel} (${transition})`,
              done: true,
              ...hiddenFlag,
            });
          } else {
            items.push({
              kind: 'affliction',
              actorId: endedActor.id,
              actorName: endedActor.name,
              text: `Недуг «${due.name}» (стадия ${due.stage}): испытание ${due.saveLabel} КС ${due.dc}`,
              done: false,
              action: { type: 'affliction', afflictionId: due.id },
              ...hiddenFlag,
            });
          }
          continue;
        }

        let damageItemIndex: number | null = null;
        if (due.damage) {
          damageItemIndex = items.length;
          items.push({
            kind: 'affliction',
            actorId: endedActor.id,
            actorName: endedActor.name,
            text: `${due.name} (стадия ${due.stage}): урон ${due.damage.label}`,
            done: false,
            action: { type: 'affliction-damage', afflictionId: due.id, formula: due.damage.formula, title: `${due.name} (стадия ${due.stage})` },
            ...hiddenFlag,
          });
        }
        const saveItemIndex = items.length;
        items.push({
          kind: 'affliction',
          actorId: endedActor.id,
          actorName: endedActor.name,
          text: `${due.name} (стадия ${due.stage}): испытание (${due.saveLabel} КС ${due.dc})`,
          done: false,
          action: { type: 'affliction', afflictionId: due.id },
          ...hiddenFlag,
        });
        if (auto && isPlayer) {
          afflictionPrompts.push({
            actorId: endedActor.id,
            actorName: endedActor.name,
            afflictionId: due.id,
            name: due.name,
            kindLabel: due.kindLabel,
            stage: due.stage,
            stageCount: due.stageCount,
            stageText: due.stageText,
            save: due.save,
            saveLabel: due.saveLabel,
            dc: due.dc,
            damageFormula: due.damage?.formula ?? null,
            damageLabel: due.damage?.label ?? null,
            damageItemIndex,
            saveItemIndex,
          });
        }
      }
      // Периодические тики поддерживаемых заклинаний в конце хода кастера и в конце хода цели (v0.5.4).
      for (const susEntry of readSustained(endedActor)) {
        const rec = susEntry.recurring;
        if (!rec || rec.trigger !== 'caster-turn-end') continue;
        if (rec.kind === 'reminder' && susEntry.expiresAt !== null && susEntry.expiresAt - this.worldTime > 6) continue;
        if (rec.kind !== 'reminder' && !susEntry.sustainedThisRound) continue;
        for (const tid of rec.targetIds) {
          const tActor = this.#actors().get(tid);
          if (!tActor) continue;
          if (tActor.type === 'npc' && rec.kind === 'damage' && Number(tActor.system?.attributes?.hp?.value ?? 0) <= 0 && !isRegenerationActive(tActor)) continue;
          const linkedForTarget = (rec.linkedTargetEffects ?? []).filter((le) => le.actorId === tid);
          if (linkedForTarget.length && linkedForTarget.every((le) => !tActor.items.has(le.effectId))) continue;
          if (rec.kind === 'reminder') {
            items.push({
              kind: 'note',
              actorId: tid,
              actorName: tActor.name,
              text: `${susEntry.name}: ${rec.note || 'напоминание (конец хода)'}`,
              done: true,
            });
            continue;
          }
          items.push({
            kind: rec.kind === 'healing' ? 'healing' : rec.kind === 'temp-hp' ? 'temp-hp' : 'persistent',
            actorId: tid,
            actorName: tActor.name,
            text:
              rec.kind === 'healing'
                ? `${susEntry.name}: лечение ${rec.formula} (конец хода)`
                : rec.kind === 'temp-hp'
                  ? `${susEntry.name}: временные ОЗ ${rec.formula} (конец хода)`
                  : `${susEntry.name}: урон${rec.damageType === 'vitality' ? ' жизненностью' : ''} ${rec.formula}${rec.doubled ? ' (×2)' : ''} (конец хода)`,
            done: false,
            action: {
              type: 'recurring-tick',
              casterId: endedActor.id,
              casterName: endedActor.name,
              targetId: tid,
              targetName: tActor.name,
              spellId: susEntry.spellId,
              spellName: susEntry.name,
              kind: rec.kind,
              formula: rec.formula,
              damageType: rec.damageType ?? null,
              doubled: Boolean(rec.doubled),
              ...(rec.note ? { note: rec.note } : {}),
            },
          });
        }
      }
      // Периодические тики, привязанные к концу хода цели (target-turn-end).
      for (const casterActor of this.#actors().contents) {
        if (!casterActor) continue;
        for (const susEntry of readSustained(casterActor)) {
          const rec = susEntry.recurring;
          if (!rec || rec.trigger !== 'target-turn-end' || !rec.targetIds.includes(endedActor.id)) continue;
          if (endedActor.type === 'npc' && rec.kind === 'damage' && Number(endedActor.system?.attributes?.hp?.value ?? 0) <= 0 && !isRegenerationActive(endedActor)) continue;
          const linkedForTarget = (rec.linkedTargetEffects ?? []).filter((le) => le.actorId === endedActor.id);
          if (linkedForTarget.length && linkedForTarget.every((le) => !endedActor.items.has(le.effectId))) continue;
          if (rec.kind === 'reminder') {
            items.push({
              kind: 'note',
              actorId: endedActor.id,
              actorName: endedActor.name,
              text: `${susEntry.name}: ${rec.note || 'напоминание (конец хода цели)'}`,
              done: true,
            });
            continue;
          }
          items.push({
            kind: rec.kind === 'healing' ? 'healing' : rec.kind === 'temp-hp' ? 'temp-hp' : 'persistent',
            actorId: endedActor.id,
            actorName: endedActor.name,
            text:
              rec.kind === 'healing'
                ? `${susEntry.name}: лечение ${rec.formula} (конец хода цели)`
                : rec.kind === 'temp-hp'
                  ? `${susEntry.name}: временные ОЗ ${rec.formula} (конец хода цели)`
                  : `${susEntry.name}: урон ${rec.formula}${rec.doubled ? ' (×2)' : ''} (конец хода цели)`,
            done: false,
            action: {
              type: 'recurring-tick',
              casterId: casterActor.id,
              casterName: casterActor.name,
              targetId: endedActor.id,
              targetName: endedActor.name,
              spellId: susEntry.spellId,
              spellName: susEntry.name,
              kind: rec.kind,
              formula: rec.formula,
              damageType: rec.damageType ?? null,
              doubled: Boolean(rec.doubled),
              ...(rec.note ? { note: rec.note } : {}),
            },
          });
        }
      }
      const susEnded = await advanceSustainedSpells(endedActor, this.worldTime);
      if (susEnded.linkedEffectIds.length) {
        const toDel = susEnded.linkedEffectIds.filter((id) => endedActor.items.has(id));
        if (toDel.length) await endedActor.deleteEmbeddedDocuments('Item', toDel);
      }
      if (susEnded.linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(susEnded.linkedTargetEffects);
      for (const expName of susEnded.names) {
        items.push({ kind: 'expired', actorId: endedActor.id, actorName: endedActor.name, text: `Закончилось заклинание: ${expName}`, done: true });
      }
      for (const missed of unmaintainedMandatorySpells(endedActor)) {
        items.push({
          kind: 'sustain-missed',
          actorId: endedActor.id,
          actorName: endedActor.name,
          text: `Не поддержано в этот ход: «${missed.name}»`,
          done: false,
          hidden: true,
          action: { type: 'sustain-missed', spellId: missed.spellId, name: missed.name, rank: missed.rank },
        });
      }
      // Блок 6.2: в конце хода существа регенерация снова включается (или пропускается текущий ход, если отключили в свой же ход).
      const endedRegenDeact = readRegenerationDeactivation(endedActor);
      if (endedRegenDeact) {
        if (endedRegenDeact.skipCurrentTurnEnd) {
          await endedActor.update({ 'flags.lodge.regenerationDeactivated': { ...endedRegenDeact, skipCurrentTurnEnd: false } });
        } else {
          await endedActor.update({ 'flags.lodge.-=regenerationDeactivated': null });
          items.push({
            kind: 'healing',
            actorId: endedActor.id,
            actorName: endedActor.name,
            text: 'Регенерация снова активна',
            done: true,
          });
        }
      }
    }
    const started = combat.combatant?.actor ?? null;
    // Блок 6.2: если у существа на 0 ОЗ система PF2e не сгенерировала сообщение регенерации — лечим вручную.
    if (started && started.type === 'npc' && !handledRegenFor.has(started.id)) {
      const regen = detectRegenerationInfo(started);
      if (regen) {
        const deact = readRegenerationDeactivation(started);
        if (deact) {
          items.push({
            kind: 'healing',
            actorId: started.id,
            actorName: started.name,
            text: `Регенерация отключена (${deact.byLabel}) — в этот ход не лечится`,
            done: true,
          });
        } else {
          const hpObj = started.system?.attributes?.hp;
          const beforeVal = Number(hpObj?.value ?? 0) || 0;
          const maxVal = Number(hpObj?.max ?? 0) || 0;
          if (maxVal > 0 && beforeVal < maxVal) {
            const nextVal = Math.min(maxVal, beforeVal + regen.value);
            await started.update({ 'system.attributes.hp.value': nextVal });
            const wokeUp = beforeVal <= 0 && nextVal > 0;
            if (wokeUp && started.hasCondition?.('unconscious')) {
              await started.decreaseCondition?.('unconscious', { forceRemove: true });
            }
            items.push({
              kind: 'healing',
              actorId: started.id,
              actorName: started.name,
              text: `Регенерация: +${nextVal - beforeVal} ОЗ${wokeUp ? ' (приходит в себя)' : ''}`,
              done: true,
            });
          }
        }
      }
    }
    // Блок 6.3: уменьшение счётчиков перезарядки дыханий и особых способностей в начале хода.
    if (started && started.type === 'npc') {
      const recharges = readAbilityRecharges(started);
      const keys = Object.keys(recharges);
      if (keys.length) {
        const nextMap: Record<string, { name: string; formula: string; remaining: number }> = {};
        for (const id of keys) {
          const entry = recharges[id]!;
          const nextRem = entry.remaining - 1;
          if (nextRem <= 0) {
            items.push({
              kind: 'note',
              actorId: started.id,
              actorName: started.name,
              text: `♻ Способность «${entry.name}» снова готова!`,
              done: true,
            });
          } else {
            nextMap[id] = { ...entry, remaining: nextRem };
            items.push({
              kind: 'note',
              actorId: started.id,
              actorName: started.name,
              text: `⏳ Перезарядка «${entry.name}»: осталось ${nextRem} раунд.`,
              done: true,
            });
          }
        }
        await started.update({ 'flags.lodge.abilityRecharges': Object.keys(nextMap).length ? nextMap : null });
      }
    }
    // Блок 6.4: если герой начинает ход внутри боевой ауры врага на карте — подсказка с кнопкой спасброска.
    const startedHp = started?.system?.attributes?.hp;
    const startedAlive = !startedHp || (Number(startedHp.max) || 0) <= 0 || (Number(startedHp.value) || 0) > 0;
    if (started && started.alliance === 'party' && startedAlive && canvasState.scene) {
      const targetToken = canvasState.scene.tokens.find((t: Any) => t.actorId === started.id);
      if (targetToken && !targetToken.flags?.lodge?.parked) {
        const saveNames: Record<string, string> = { fortitude: 'Стойкость', reflex: 'Рефлекс', will: 'Воля' };
        for (const otherToken of canvasState.scene.tokens.contents) {
          if (otherToken.actorId === started.id || otherToken.hidden || otherToken.flags?.lodge?.parked) continue;
          const enemy = otherToken.actor;
          if (!enemy || enemy.type !== 'npc' || enemy.alliance !== 'opposition') continue;
          if (combat.combatants.find((c: Any) => c.actorId === enemy.id)?.defeated) continue;
          for (const aura of detectMonsterSaveAuras(enemy)) {
            if (hasAuraImmunity(started, aura.id, this.worldTime)) continue;
            if (hasRolledAuraThisRound(started, aura.id, combat.id, combat.round)) continue;
            if (!isTokenWithinAura(otherToken, targetToken, aura.radiusFeet)) continue;
            items.push({
              kind: 'aura',
              actorId: started.id,
              actorName: started.name,
              text: `Аура «${aura.name}» (${aura.sourceActorName}): ${saveNames[aura.statistic] ?? aura.statistic} КС ${aura.dc}`,
              done: false,
              action: {
                type: 'aura-save',
                sourceActorId: aura.sourceActorId,
                actionId: aura.actionId,
                name: aura.name,
                statistic: aura.statistic,
                dc: aura.dc,
                basic: aura.basic,
                targetId: started.id,
              },
            });
          }
        }
      }
    }
    // Начало хода того, кто при смерти: проверка восстановления . Кнопкой у всех —
    // после броска ход сам переходит дальше (это делает Ложа, engine-service.turnItem).
    const dyingNow = started ? Number(started.getCondition?.('dying')?.value ?? 0) : 0;
    if (started && dyingNow > 0) {
      const dc = dyingDc(started);
      items.push({ kind: 'dying', actorId: started.id, actorName: started.name, text: `При смерти ${dyingNow}: проверка восстановления, КС ${dc}`, done: false, action: { type: 'dying', dc } });
    }
    if (started && !started.isDead && dyingNow === 0 && !started.hasCondition?.('unconscious')) {
      const stunned = started.getCondition?.('stunned');
      if (stunned && !stunned.isLocked && typeof stunned.value === 'number' && stunned.value > 0) {
        const val = Math.trunc(stunned.value);
        const lost = Math.min(3, val);
        const rem = val - lost;
        const slowedConds = (started.itemTypes?.condition ?? []).filter((c: Any) => c.slug === 'slowed');
        const slowedVal = slowedConds.reduce((max: number, c: Any) => Math.max(max, Number(c.value ?? 0) || 0), 0);
        if (rem <= 0) {
          await started.decreaseCondition('stunned', { forceRemove: true });
        } else {
          await G.game.pf2e.ConditionManager.updateConditionValue(stunned.id, started, rem);
        }
        const actionWord = lost === 1 ? 'действие' : 'действия';
        const baseText =
          rem <= 0
            ? `Оглушён ${val} → снято (потеряно ${lost} ${actionWord})`
            : `Оглушён ${val} → ${rem} (потеряно 3 действия)`;
        const slowedNote = slowedVal > 0 ? ` · перекрывает Замедлен ${slowedVal} (действия не складываются)` : '';
        items.push({ kind: 'stunned', actorId: started.id, actorName: started.name, text: `${baseText}${slowedNote}`, done: true });
      }
    }
    let sustainReminder: SustainReminder | null = null;
    if (started) {
      await resetSustainedTurnFlags(started);
      const susStarted = await advanceSustainedSpells(started, this.worldTime);
      if (susStarted.linkedEffectIds.length) {
        const toDel = susStarted.linkedEffectIds.filter((id) => started.items.has(id));
        if (toDel.length) await started.deleteEmbeddedDocuments('Item', toDel);
      }
      if (susStarted.linkedTargetEffects.length) await this.#deleteLinkedTargetEffects(susStarted.linkedTargetEffects);
      for (const expName of susStarted.names) {
        items.push({ kind: 'expired', actorId: started.id, actorName: started.name, text: `Закончилось заклинание: ${expName}`, done: true });
      }
      // Периодические тики в начале хода кастера (caster-turn-start).
      for (const susEntry of readSustained(started)) {
        const rec = susEntry.recurring;
        if (!rec || rec.trigger !== 'caster-turn-start') continue;
        for (const tid of rec.targetIds) {
          const tActor = this.#actors().get(tid);
          if (!tActor) continue;
          if (tActor.type === 'npc' && rec.kind === 'damage' && Number(tActor.system?.attributes?.hp?.value ?? 0) <= 0 && !isRegenerationActive(tActor)) continue;
          const linkedForTarget = (rec.linkedTargetEffects ?? []).filter((le) => le.actorId === tid);
          if (linkedForTarget.length && linkedForTarget.every((le) => !tActor.items.has(le.effectId))) continue;
          if (rec.kind === 'reminder') {
            items.push({
              kind: 'note',
              actorId: tid,
              actorName: tActor.name,
              text: `${susEntry.name}: ${rec.note || 'напоминание (начало хода)'}`,
              done: true,
            });
            continue;
          }
          items.push({
            kind: rec.kind === 'healing' ? 'healing' : rec.kind === 'temp-hp' ? 'temp-hp' : 'persistent',
            actorId: tid,
            actorName: tActor.name,
            text:
              rec.kind === 'healing'
                ? `${susEntry.name}: лечение ${rec.formula} (начало хода)`
                : rec.kind === 'temp-hp'
                  ? `${susEntry.name}: временные ОЗ ${rec.formula} (начало хода)`
                  : `${susEntry.name}: урон ${rec.formula}${rec.doubled ? ' (×2)' : ''} (начало хода)`,
            done: false,
            action: {
              type: 'recurring-tick',
              casterId: started.id,
              casterName: started.name,
              targetId: tid,
              targetName: tActor.name,
              spellId: susEntry.spellId,
              spellName: susEntry.name,
              kind: rec.kind,
              formula: rec.formula,
              damageType: rec.damageType ?? null,
              doubled: Boolean(rec.doubled),
              ...(rec.note ? { note: rec.note } : {}),
            },
          });
        }
      }
      // Периодические тики в начале хода цели (target-turn-start).
      for (const casterActor of this.#actors().contents) {
        if (!casterActor) continue;
        for (const susEntry of readSustained(casterActor)) {
          const rec = susEntry.recurring;
          if (!rec || rec.trigger !== 'target-turn-start' || !rec.targetIds.includes(started.id)) continue;
          if (started.type === 'npc' && rec.kind === 'damage' && Number(started.system?.attributes?.hp?.value ?? 0) <= 0 && !isRegenerationActive(started)) continue;
          const linkedForTarget = (rec.linkedTargetEffects ?? []).filter((le) => le.actorId === started.id);
          if (linkedForTarget.length && linkedForTarget.every((le) => !started.items.has(le.effectId))) continue;
          if (rec.kind === 'reminder') {
            items.push({
              kind: 'note',
              actorId: started.id,
              actorName: started.name,
              text: `${susEntry.name}: ${rec.note || 'напоминание (начало хода цели)'}`,
              done: true,
            });
            continue;
          }
          items.push({
            kind: rec.kind === 'healing' ? 'healing' : rec.kind === 'temp-hp' ? 'temp-hp' : 'persistent',
            actorId: started.id,
            actorName: started.name,
            text:
              rec.kind === 'healing'
                ? `${susEntry.name}: лечение ${rec.formula} (начало хода цели)`
                : rec.kind === 'temp-hp'
                  ? `${susEntry.name}: временные ОЗ ${rec.formula} (начало хода цели)`
                  : `${susEntry.name}: урон ${rec.formula}${rec.doubled ? ' (×2)' : ''} (начало хода цели)`,
            done: false,
            action: {
              type: 'recurring-tick',
              casterId: casterActor.id,
              casterName: casterActor.name,
              targetId: started.id,
              targetName: started.name,
              spellId: susEntry.spellId,
              spellName: susEntry.name,
              kind: rec.kind,
              formula: rec.formula,
              damageType: rec.damageType ?? null,
              doubled: Boolean(rec.doubled),
              ...(rec.note ? { note: rec.note } : {}),
            },
          });
        }
      }
      const activeSus = sustainedSpellViews(started, this.worldTime);
      const mandatorySpells = activeSus.filter((s) => s.mode === 'mandatory');
      for (const sus of mandatorySpells) {
        items.push({
          kind: 'sustain',
          actorId: started.id,
          actorName: started.name,
          text: `Поддержать: ${sus.name}${sus.remaining ? ` (${sus.remaining})` : ''}`,
          done: false,
        });
      }
      for (const effect of started.itemTypes?.effect ?? []) {
        if (
          effect.system?.duration?.sustained &&
          !effect.isExpired &&
          !items.some((item) => item.kind === 'sustain' && item.text.includes(effect.name))
        ) {
          items.push({ kind: 'sustain', actorId: started.id, actorName: started.name, text: `Поддержать: ${effect.name}`, done: false });
        }
      }
      if (mandatorySpells.length > 0 && !started.isDead && dyingNow === 0 && !started.hasCondition?.('unconscious')) {
        sustainReminder = {
          id: `sustain:${started.id}:${combat.round}:${Date.now()}`,
          actorId: started.id,
          actorName: started.name,
          round: Number(combat.round) || 1,
          spells: mandatorySpells.map((s) => ({
            id: s.id,
            spellId: s.spellId,
            name: s.name,
            rank: s.rank,
            remaining: s.remaining,
            auraRadius: s.auraRadius,
            expandStep: s.expandStep,
            canExpand: s.canExpand,
          })),
        };
      }
    }
    await this.#settle();
    return {
      round: combat.round,
      ended: endedActor ? { actorId: endedActor.id, name: endedActor.name } : null,
      started: started ? { actorId: started.id, name: started.name } : null,
      items,
      ...(afflictionPrompts.length ? { afflictionPrompts } : {}),
      ...(sustainReminder ? { sustainReminder } : {}),
    };
  }

  /** Эффекты, истёкшие на стыке ходов, — для отчёта о ходе. */
  #expired(undo: UndoRecord): TurnItem[] {
    const items: TurnItem[] = [];
    for (const change of undo.docs) {
      if (change.documentName !== 'Actor') continue;
      for (const child of change.embedded) {
        if (child.removed && child.type === 'effect') items.push({ kind: 'expired', actorId: change.id, actorName: change.name, text: `Закончился эффект: ${child.name}`, done: true });
      }
    }
    return items;
  }

  // --- Карты ---

  /** Загружает карты кампании (после актёров: жетоны ссылаются на них) и открывает ту, что была открыта. */
  loadScenes(sources: Json[], activeId: string | null = null): { loaded: number; failed: { name: string; error: string }[] } {
    const Scene = this.world.CONFIG.Scene.documentClass;
    const failed: { name: string; error: string }[] = [];
    let loaded = 0;
    for (const source of sources) {
      try {
        const scene = new Scene(source, { strict: false });
        this.world.game.scenes.set(scene.id, scene);
        loaded++;
      } catch (error) {
        failed.push({ name: String(source['name'] ?? 'карта'), error: (error as Error).message });
      }
    }
    const active = (activeId && this.world.game.scenes.get(activeId)) || null;
    this.#openScene(active);
    return { loaded, failed };
  }

  #openScene(scene: Any): void {
    setCanvasScene(scene ?? null);
    this.#auraSignatures.clear();
    if (!scene) return;
    for (const token of scene.tokens.contents) {
      const actor = token.actor;
      if (actor) this.#auraSignatures.set(actor.id, [...(actor.auras?.entries?.() ?? [])].map(([slug, aura]: Any) => `${slug}:${aura.radius}`).sort().join('|'));
    }
    // Жетоны пересобираются уже «на холсте»: система пересчитает ауры.
    scene.reset();
  }

  /** Открытая карта. */
  get activeSceneId(): string | null {
    return canvasState.scene?.id ?? null;
  }

  scenes(): SceneBrief[] {
    return this.world.game.scenes.contents
      .map((scene: Any) => ({ id: scene.id, name: scene.name, active: scene === canvasState.scene, sort: Number(scene.sort) || 0 }))
      .sort((a: Any, b: Any) => a.sort - b.sort || a.name.localeCompare(b.name, 'ru'))
      .map(({ sort: _sort, ...rest }: Any) => rest);
  }

  scene(id?: string | null): SceneView | null {
    const scene = id ? this.world.game.scenes.get(id) : canvasState.scene;
    return scene ? sceneView(scene) : null;
  }

  sceneSource(id: string): Json | null {
    return this.world.game.scenes.get(id)?.toObject() ?? null;
  }

  /** Команда карты: создать, подогнать сетку, поставить или передвинуть жетон, стены, шаблоны. */
  sceneCommand(command: SceneCommand): Promise<SceneResult> {
    return this.#serial(async () => {
      try {
        const result = await this.#sceneCommand(command);
        await this.#settleAuras();
        return { ok: true, ...result };
      } catch (error) {
        Hooks.onError('Engine.sceneCommand', error);
        return { ok: false, error: (error as Error).message };
      }
    });
  }

  /** Ауры система пересчитывает с задержкой (после передвижения жетона): ждём, чтобы эффекты успели лечь. */
  async #settleAuras(): Promise<void> {
    const scene = canvasState.scene;
    if (!scene) return;
    const auras = scene.tokens.contents.some((token: Any) => (token.auras?.size ?? 0) > 0);
    const fromAuras = scene.tokens.contents.some((token: Any) => token.actor?.itemTypes?.effect?.some((effect: Any) => effect.flags?.pf2e?.aura || effect.fromAura));
    if (!auras && !fromAuras) return;
    for (const pause of [140, 80]) {
      await new Promise((resolve) => setTimeout(resolve, pause));
      await this.#settle();
    }
  }

  #sceneOf(id: string): Any {
    const scene = this.world.game.scenes.get(id);
    if (!scene) throw new Error('Этой карты уже нет');
    return scene;
  }

  async #sceneCommand(command: SceneCommand): Promise<Omit<SceneResult, 'ok'>> {
    const snap = (value: number): number => Math.round((Number(value) || 0) / GRID) * GRID;
    const randomId = (): string => G.foundry.utils.randomID(16);
    switch (command.type) {
      case 'create': {
        const Scene = this.world.CONFIG.Scene.documentClass;
        const source = newSceneSource(command.name, command.cols, command.rows);
        source['sort'] = this.world.game.scenes.size;
        const scene = await Scene.create(source);
        if (!scene) throw new Error('Карта не создана');
        this.#openScene(scene);
        this.#host.onSceneChanged?.(scene.id);
        return { sceneId: scene.id };
      }
      case 'rename': {
        const scene = this.#sceneOf(command.sceneId);
        const name = command.name.trim().slice(0, 80);
        if (!name) throw new Error('У карты должно быть название');
        await scene.update({ name });
        return { sceneId: scene.id };
      }
      case 'remove': {
        const scene = this.#sceneOf(command.sceneId);
        if (canvasState.scene === scene) this.#openScene(null);
        await scene.delete();
        return {};
      }
      case 'activate': {
        const scene = command.sceneId ? this.#sceneOf(command.sceneId) : null;
        this.#openScene(scene);
        return { sceneId: scene?.id };
      }
      case 'grid': {
        const scene = this.#sceneOf(command.sceneId);
        const changes: Json = {};
        const clamp = (value: unknown, min: number, max: number): number => Math.min(max, Math.max(min, Math.round(Number(value))));
        if (command.cols !== undefined && Number.isFinite(Number(command.cols))) changes['width'] = clamp(command.cols, 2, 200) * GRID;
        if (command.rows !== undefined && Number.isFinite(Number(command.rows))) changes['height'] = clamp(command.rows, 2, 200) * GRID;
        const background = scene._source.background ?? {};
        if (background.src) {
          const next = { ...background };
          if (command.cell !== undefined && Number.isFinite(Number(command.cell))) next.cell = Math.min(1000, Math.max(4, Number(command.cell)));
          if (command.offsetX !== undefined && Number.isFinite(Number(command.offsetX))) next.offsetX = Number(command.offsetX);
          if (command.offsetY !== undefined && Number.isFinite(Number(command.offsetY))) next.offsetY = Number(command.offsetY);
          changes['background'] = next;
        }
        if (command.gridColor !== undefined || command.gridOpacity !== undefined) {
          const currentGrid = gridStyleOf(scene);
          const color = typeof command.gridColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(command.gridColor) ? command.gridColor.toLowerCase() : currentGrid.color;
          const opacity =
            command.gridOpacity !== undefined && Number.isFinite(Number(command.gridOpacity))
              ? Math.round(Math.min(1, Math.max(0, Number(command.gridOpacity))) * 100) / 100
              : currentGrid.opacity;
          changes['flags.lodge.grid'] = { color, opacity };
        }
        if (Object.keys(changes).length) await scene.update(changes);
        return { sceneId: scene.id };
      }
      case 'background': {
        const scene = this.#sceneOf(command.sceneId);
        if (!command.src) {
          // Пустой объект при записи сливается со старым, поэтому имя файла стираем явно.
          await scene.update({ background: { src: '' } });
          return { sceneId: scene.id };
        }
        const width = Math.max(1, Math.round(Number(command.width) || 0));
        const height = Math.max(1, Math.round(Number(command.height) || 0));
        const cell = 100;
        const fitCols = Math.min(200, Math.max(2, Math.ceil(width / cell)));
        const fitRows = Math.min(200, Math.max(2, Math.ceil(height / cell)));
        // На карте уже что-то стоит — картинка её только увеличивает: иначе жетоны и шаблоны окажутся за краем.
        const busy = scene.tokens.size > 0 || wallsOf(scene).length > 0 || templatesOf(scene).length > 0;
        const cols = busy ? Math.max(fitCols, Math.round((Number(scene.width) || 0) / GRID)) : fitCols;
        const rows = busy ? Math.max(fitRows, Math.round((Number(scene.height) || 0) / GRID)) : fitRows;
        await scene.update({ background: { src: command.src, width, height, cell, offsetX: 0, offsetY: 0, opacity: 1 }, width: cols * GRID, height: rows * GRID });
        return { sceneId: scene.id };
      }
      case 'backgroundOpacity': {
        const scene = this.#sceneOf(command.sceneId);
        const background = scene._source.background ?? {};
        if (!background.src) return { sceneId: scene.id };
        const opacity = Math.round(Math.min(1, Math.max(0, Number(command.opacity) || 0)) * 100) / 100;
        await scene.update({ background: { ...background, opacity } });
        return { sceneId: scene.id };
      }
      case 'placeToken': {
        const scene = this.#sceneOf(command.sceneId);
        const actor = this.#actor(command.actorId);
        const existing = scene.tokens.find((token: Any) => token.actorId === actor.id);
        const parked = Boolean(command.parked);
        if (existing) {
          await existing.update({ x: snap(command.x), y: snap(command.y), 'flags.lodge.parked': parked, 'flags.lodge.parkSlot': null });
          return { sceneId: scene.id, tokenId: existing.id };
        }
        const size = tokenSizeOf(actor);
        const [token] = await scene.createEmbeddedDocuments('Token', [{ name: actor.name, actorId: actor.id, actorLink: true, x: snap(command.x), y: snap(command.y), width: size, height: size, flags: { pf2e: { linkToActorSize: true, autoscale: false }, lodge: { parked, parkSlot: null } } }]);
        return { sceneId: scene.id, tokenId: token?.id };
      }
      case 'moveToken': {
        const scene = this.#sceneOf(command.sceneId);
        const token = scene.tokens.get(command.tokenId);
        if (!token) throw new Error('Этого жетона на карте уже нет');
        const wasParked = Boolean(token.flags?.lodge?.parked);
        const nowParked = command.parked === true;
        const oldPos = { x: Number(token._source?.x ?? token.x) || 0, y: Number(token._source?.y ?? token.y) || 0, width: Number(token.width) || 1, height: Number(token.height) || 1 };
        const maxX = (Number(scene.width) || GRID) - GRID;
        const maxY = (Number(scene.height) || GRID) - GRID;
        const allowOutside = nowParked || command.allowOutside === true;
        const newX = allowOutside ? Math.min(maxX + 20 * GRID, Math.max(-10 * GRID, snap(command.x))) : Math.min(maxX, Math.max(0, snap(command.x)));
        const newY = allowOutside ? Math.min(maxY + 20 * GRID, Math.max(-10 * GRID, snap(command.y))) : Math.min(maxY, Math.max(0, snap(command.y)));
        const parkSlot = nowParked ? (typeof command.parkSlot === 'number' && Number.isFinite(command.parkSlot) ? Math.max(0, Math.round(command.parkSlot)) : 0) : null;
        await token.update({ x: newX, y: newY, 'flags.lodge.parked': nowParked, 'flags.lodge.parkSlot': parkSlot });
        const newPos = { x: newX, y: newY, width: oldPos.width, height: oldPos.height };
        const auraPrompts: MapAuraPrompt[] = [];
        // Блок 6.4: подсказка срабатывает только во время активного боя при входе жетона героя в ауру врага.
        const combat = this.world.game.combat;
        const movedActor = token.actor;
        const movedHp = movedActor?.system?.attributes?.hp;
        const movedAlive = !movedHp || (Number(movedHp.max) || 0) <= 0 || (Number(movedHp.value) || 0) > 0;
        if (!nowParked && combat?.started && movedActor && movedActor.alliance === 'party' && movedAlive) {
          for (const otherToken of scene.tokens.contents) {
            if (otherToken.id === token.id || otherToken.hidden || otherToken.flags?.lodge?.parked) continue;
            const enemy = otherToken.actor;
            if (!enemy || enemy.type !== 'npc' || enemy.alliance !== 'opposition') continue;
            if (combat.combatants.find((c: Any) => c.actorId === enemy.id)?.defeated) continue;
            for (const aura of detectMonsterSaveAuras(enemy)) {
              if (hasAuraImmunity(movedActor, aura.id, this.worldTime)) continue;
              if (hasRolledAuraThisRound(movedActor, aura.id, combat.id, combat.round)) continue;
              const wasIn = wasParked ? false : isTokenWithinAura(otherToken, oldPos, aura.radiusFeet);
              const nowIn = isTokenWithinAura(otherToken, newPos, aura.radiusFeet);
              if (!wasIn && nowIn) {
                auraPrompts.push({
                  id: `${aura.id}:${movedActor.id}`,
                  sourceActorId: aura.sourceActorId,
                  sourceActorName: aura.sourceActorName,
                  actionId: aura.actionId,
                  name: aura.name,
                  targetId: movedActor.id,
                  targetName: movedActor.name,
                  statistic: aura.statistic,
                  dc: aura.dc,
                  basic: aura.basic,
                  radiusFeet: aura.radiusFeet,
                });
              }
            }
          }
        }
        return { sceneId: scene.id, tokenId: token.id, ...(auraPrompts.length ? { auraPrompts } : {}) };
      }
      case 'removeToken': {
        const scene = this.#sceneOf(command.sceneId);
        if (scene.tokens.has(command.tokenId)) await scene.deleteEmbeddedDocuments('Token', [command.tokenId]);
        return { sceneId: scene.id };
      }
      case 'placeEncounter': {
        const scene = this.#sceneOf(command.sceneId);
        const combat = this.world.game.combat ?? this.#combats().contents[0];
        if (!combat) throw new Error('Нет встречи: сначала создай бой справа');
        const onMap = new Set(scene.tokens.contents.map((token: Any) => token.actorId));
        const actors = combat.combatants.contents.map((combatant: Any) => combatant.actor).filter((actor: Any) => actor && !onMap.has(actor.id));
        if (!actors.length) throw new Error('Все участники встречи уже на карте');
        const taken = takenSquares(scene);
        const party = actors.filter((actor: Any) => actor.alliance === 'party');
        const others = actors.filter((actor: Any) => actor.alliance !== 'party');
        const spots = [...freeSquares(scene, party.length, false, taken), ...freeSquares(scene, others.length, true, taken)];
        const data = [...party, ...others].map((actor: Any, index: number) => {
          const size = tokenSizeOf(actor);
          const spot = spots[index] ?? { x: 0, y: 0 };
          return { name: actor.name, actorId: actor.id, actorLink: true, x: spot.x, y: spot.y, width: size, height: size, flags: { pf2e: { linkToActorSize: true, autoscale: false } } };
        });
        await scene.createEmbeddedDocuments('Token', data);
        return { sceneId: scene.id };
      }
      case 'addWall': {
        const scene = this.#sceneOf(command.sceneId);
        const c = command.c.map((value) => Math.round(Number(value) || 0)) as [number, number, number, number];
        if (c[0] === c[2] && c[1] === c[3]) throw new Error('Стена нулевой длины');
        await scene.update({ 'flags.lodge.walls': [...wallsOf(scene), { id: randomId(), c }] });
        return { sceneId: scene.id };
      }
      case 'removeWall': {
        const scene = this.#sceneOf(command.sceneId);
        await scene.update({ 'flags.lodge.walls': wallsOf(scene).filter((wall) => wall.id !== command.wallId) });
        return { sceneId: scene.id };
      }
      case 'clearWalls': {
        const scene = this.#sceneOf(command.sceneId);
        await scene.update({ 'flags.lodge.walls': [] });
        return { sceneId: scene.id };
      }
      case 'addTemplate': {
        const scene = this.#sceneOf(command.sceneId);
        const t = command.template;
        const size = Math.min(1000, Math.max(5, Math.round((Number(t.size) || 5) / 5) * 5));
        const template: TemplateData = {
          id: randomId(),
          type: ['burst', 'cone', 'line', 'emanation'].includes(t.type) ? t.type : 'burst',
          x: Number(t.x) || 0,
          y: Number(t.y) || 0,
          size,
          direction: ((Number(t.direction) || 0) % 360 + 360) % 360,
          width: Math.max(5, Math.round((Number(t.width) || 5) / 5) * 5),
          tokenId: typeof t.tokenId === 'string' ? t.tokenId : null,
          label: String(t.label ?? '').slice(0, 80),
          origin: t.origin ? { actorId: String(t.origin.actorId), spellId: String(t.origin.spellId), rank: typeof t.origin.rank === 'number' ? t.origin.rank : null, ...(typeof t.origin.save === 'boolean' ? { save: t.origin.save } : {}), ...(typeof t.origin.effect === 'boolean' ? { effect: t.origin.effect } : {}) } : null,
        };
        await scene.update({ 'flags.lodge.templates': [...templatesOf(scene), template] });
        return { sceneId: scene.id, templateId: template.id };
      }
      case 'removeTemplate': {
        const scene = this.#sceneOf(command.sceneId);
        await scene.update({ 'flags.lodge.templates': templatesOf(scene).filter((template) => template.id !== command.templateId) });
        return { sceneId: scene.id };
      }
      case 'clearTemplates': {
        const scene = this.#sceneOf(command.sceneId);
        await scene.update({ 'flags.lodge.templates': [] });
        return { sceneId: scene.id };
      }
      case 'setElevation': {
        const scene = this.#sceneOf(command.sceneId);
        const token = scene.tokens.get(command.tokenId);
        if (!token) throw new Error('Этого жетона на карте уже нет');
        const elevation = Math.max(-500, Math.min(1000, Math.round(Number(command.elevation) || 0)));
        // Храним отдельно от token.elevation, чтобы не вмешиваться в расчёт дальности/аур/досягаемости PF2e.
        await token.update({ 'flags.lodge.elevation': elevation });
        return { sceneId: scene.id, tokenId: token.id };
      }
    }
  }

  // --- Настройки системы ---

  /** Меняет настройку системы PF2e, например «freeArchetypeVariant». Актёры пересчитываются. */
  async setSetting(key: string, value: unknown): Promise<void> {
    await this.world.game.settings.set('pf2e', key, value);
    for (const actor of this.#actors().contents) actor.reset();
  }

  getSetting(key: string): unknown {
    return this.world.game.settings.get('pf2e', key);
  }

  // --- Внутреннее ---

  #onChanged(document: Any, info: Any): void {
    this.#changes++;
    let root = document;
    while (root?.parent) root = root.parent;
    if (!root?.id) return;
    // Карта: сохранить, но в журнал не писать — перемещения жетонов и так видны на карте.
    if (root.documentName === 'Scene') {
      this.#dirty.add(`Scene:${root.id}`);
      this.#scheduleFlush();
      return;
    }
    if (!KINDS.has(root.documentName)) return;
    const tx = this.#tx;
    // Созданные «с нуля» (актёр, встреча) записываем как появившиеся: отмена их уберёт.
    if (tx && info?.action === 'create' && !document?.parent) {
      for (const created of info.documents ?? []) {
        if (KINDS.has(created?.documentName) && created.id && !tx.captured.has(`${created.documentName}:${created.id}`)) tx.captured.set(`${created.documentName}:${created.id}`, { documentName: created.documentName, id: created.id, before: null });
      }
    }
    this.#dirty.add(`${root.documentName}:${root.id}`);
    this.#scheduleFlush();
  }

  #scheduleFlush(): void {
    if (this.#flushing) return;
    this.#flushing = true;
    // Одна команда порождает цепочку изменений (эффект → предметы → пересчёт): сообщаем один раз в конце.
    setTimeout(() => {
      this.#flushing = false;
      const keys = [...this.#dirty];
      this.#dirty.clear();
      for (const key of keys) {
        const [kind, id] = key.split(':') as [string, string];
        if (kind === 'Actor') {
          if (this.#actors().has(id)) {
            this.#host.onActorChanged?.(id);
            this.#syncMapToken(id);
          }
        } else if (kind === 'Scene') {
          if (this.world.game.scenes.has(id)) this.#host.onSceneChanged?.(id);
          else this.#host.onSceneRemoved?.(id);
        } else if (this.#combats().has(id)) this.#host.onCombatChanged?.(id);
        else this.#host.onCombatRemoved?.(id);
      }
    }, 0);
  }

  /**
   * Актёр на открытой карте изменился: размер жетона — по размеру существа (например, после «Увеличения»),
   * а если у него появилась или пропала аура — система пересчитывает, кого она накрывает.
   */
  #syncMapToken(actorId: string): void {
    const scene = canvasState.scene;
    const actor = this.#actors().get(actorId);
    const token = scene?.tokens?.find?.((entry: Any) => entry.actorId === actorId);
    if (!scene || !actor || !token) return;
    try {
      const size = tokenSizeOf(actor);
      if (token.flags?.pf2e?.linkToActorSize !== false && (Number(token.width) !== size || Number(token.height) !== size)) {
        void token.update({ width: size, height: size });
        return;
      }
      const signature = [...(actor.auras?.entries?.() ?? [])].map(([slug, aura]: Any) => `${slug}:${aura.radius}`).sort().join('|');
      if ((this.#auraSignatures.get(actorId) ?? '') !== signature) {
        this.#auraSignatures.set(actorId, signature);
        scene.reset();
      }
    } catch (error) {
      Hooks.onError('Engine.syncMapToken', error);
    }
  }

  /**
   * Система открыла окно модификаторов перед броском. Показываем своё окно броска (или берём готовый ответ)
   * и отвечаем системе: бросать или нет.
   */
  async #onRollWindow(app: Any, kind: 'check' | 'damage'): Promise<void> {
    // Окно урона ждёт ответа через close: его обработчик появляется сразу после открытия, поэтому пауза.
    await Promise.resolve();
    const state = this.#rolling;
    const finish = async (rolled: boolean): Promise<void> => {
      if (kind === 'check') {
        app.isResolved = true;
        app.resolve(rolled);
      } else {
        app.isRolled = rolled;
        await app.close();
      }
    };
    try {
      const ctxOptions = app.context?.options;
      const isSheetFormula =
        (ctxOptions instanceof Set && ctxOptions.has('lodge:sheet-formula')) ||
        (Array.isArray(ctxOptions) && ctxOptions.includes('lodge:sheet-formula')) ||
        (kind === 'damage' && app.context?.createMessage === false);
      if (isSheetFormula || !state) return await finish(true);
      if(kind==='check' && (ctxOptions?.has?.('lodge:gear-fortune') || ctxOptions?.includes?.('lodge:gear-fortune')) && !app.context.rollTwice)
        app.context.rollTwice='keep-higher';
      const appActorId: string | null =
        kind === 'check'
          ? (app.context?.actor?.id ?? null)
          : (app.context?.self?.actor?.id ?? app.context?.actor?.id ?? null);
      if (state.expectedKind && state.expectedKind !== kind) return await finish(true);
      if (appActorId && state.actor?.id && appActorId !== state.actor.id) return await finish(true);
      if (kind === 'damage' && state.forceBarrageShards && state.forceBarrageShards > 1 && Array.isArray(app?.formulaData?.base)) {
        for (const basePart of app.formulaData.base) {
          if (Array.isArray(basePart.terms)) {
            for (const term of basePart.terms) {
              if (term?.dice && typeof term.dice.number === 'number') term.dice.number *= state.forceBarrageShards;
              if (typeof term?.modifier === 'number') term.modifier *= state.forceBarrageShards;
            }
          }
          if (typeof basePart.diceNumber === 'number') basePart.diceNumber *= state.forceBarrageShards;
          if (typeof basePart.modifier === 'number') basePart.modifier *= state.forceBarrageShards;
        }
      }
      if (kind === 'check' && state.extraCheckModifiers?.length && G.game.pf2e?.Modifier && G.game.pf2e?.Predicate && Array.isArray(app.check?.modifiers)) {
        for (const extraMod of state.extraCheckModifiers) {
          if (app.check.modifiers.some((m: Any) => m?.slug === extraMod.slug)) continue;
          const modObj = new G.game.pf2e.Modifier({
            slug: extraMod.slug,
            label: extraMod.label,
            modifier: extraMod.value,
            type: extraMod.type,
            predicate: new G.game.pf2e.Predicate(extraMod.enabled ? [] : ['lodge:never']),
          });
          if (typeof app.check.push === 'function') app.check.push(modObj);
          else app.check.modifiers.push(modObj);
        }
        app.check.calculateTotal?.(app.context?.options);
      }
      const preview = kind === 'check' ? checkPreview(app, state.actor) : damagePreview(app, state.actor);
      if (state.title && (!preview.title || preview.title === 'Бросок урона' || preview.title === 'Проверка')) preview.title = kind === 'damage' ? `Урон: ${state.title}` : state.title;
      if (kind === 'check' && state.situation) {
        const situation = structuredClone(state.situation);
        addFlanking(situation, app.context?.options ?? null);
        preview.situation = situation;
      }
      if (kind === 'check' && state.treatWoundsTiers) {
        preview.treatWoundsTiers = state.treatWoundsTiers;
      }
      if (kind === 'check' && state.medicineImmunity) {
        preview.medicineImmunity = state.medicineImmunity;
      }
      if (kind === 'check' && state.actionImmunity) {
        preview.actionImmunity = state.actionImmunity;
      }
      if (kind === 'check' && state.diversionAlertness) {
        preview.diversionAlertness = state.diversionAlertness;
      }
      if (kind === 'check' && state.aidStatistics?.length) {
        preview.aidStatistics = state.aidStatistics;
        preview.selectedAidStatistic = state.selectedAidStatistic ?? null;
      }
      if (kind === 'check' && state.repairTargets?.length) {
        preview.repairTargets = state.repairTargets;
        preview.selectedRepairItemId = state.selectedRepairItemId ?? null;
      }
      if (kind === 'check' && state.performVariants) {
        preview.performVariants = state.performVariants;
        preview.selectedPerformVariant = state.selectedPerformVariant ?? null;
      }
      if (kind === 'damage' && state.critSpec) {
        preview.critSpec = state.critSpec;
      }
      if (state.flatChecks?.length) {
        preview.flatChecks = state.flatChecks;
      }
      state.preview = preview;
      if (state.previewOnly) return await finish(false);
      const input = state.interactive && this.#host.askRoll ? await this.#host.askRoll(preview) : (state.input ?? {});
      if (input === null) {
        state.cancelled = true;
        return await finish(false);
      }
      state.input = input;
      if (state.flatChecks?.length && !input.skipFlatChecks) {
        const evaluated = evaluateFlatChecks(state.flatChecks, input.flatChecks);
        state.flatCheckOutcomes = evaluated.outcomes;
        const failed = evaluated.casterFailed ?? [...evaluated.failedTargets.values()][0] ?? null;
        if (failed) {
          state.flatCheckFailed = failed;
          state.flatCheckRemaining = evaluated.remainingAfterCasterFail;
          return await finish(false);
        }
      }
      if (kind === 'check') applyCheckInput(app, input);
      else applyDamageInput(app, input);
      await finish(true);
    } catch (error) {
      Hooks.onError('Engine.rollWindow', error);
      if (state) state.cancelled = true;
      await finish(false);
    }
  }

  /** Предпросмотр на телефоне использует тот же навык, что и сам бросок. */
  activationRollRequest(actorId:string,itemId:string,itemName:string,roll:NonNullable<ItemActivationView['roll']>,targetId?:string|null):RollRequest{
    if(roll.skillCheck){
      const {statistic,action,title,value,type,fortune}=roll.skillCheck;
      const item=this.#actor(actorId).items.get(itemId);
      return {kind:'check',statistic,title:itemName+' · '+title,
        extraRollOptions:[...(action?['action:'+action]:[]),...(fortune?['lodge:gear-fortune']:[]),
          ...(item?.slug==='venomous-cure-fulu'?['item:trait:affliction','item:trait:poison']:[])],
        bonus:value?{label:itemName,value,type:type??'item'}:null};
    }
    const label=roll.checkHint?roll.plainLabel??'противодействие':roll.kind==='healing'?'лечение':'урон';
    return {kind:'inline-damage',formula:roll.formula,types:roll.kind==='healing'?['healing']:[roll.damageType||'untyped'],
      plain:!!roll.checkHint,title:itemName+' · '+label,...(targetId?{targetId}:{})};
  }

  /** Возвращает активацию предмета актёра по itemId + activationId (вкл. встроенные заклинания). */
  getItemActivation(actorId: string, itemId: string, activationId: string): ItemActivationView | null {
    const actor = this.#actors().get(actorId);
    if (!actor) return null;
    return actorActivations(actor).find((a) => a.itemId === itemId && a.activationId === activationId) ?? null;
  }

  /** Асинхронная версия активации с полными боевыми метаданными встроенного заклинания (Блок 3.1). */
  async getItemActivationAsync(actorId: string, itemId: string, activationId: string): Promise<ItemActivationView | null> {
    const actor = this.#actors().get(actorId);
    if (!actor) return null;
    return (await actorActivationsAsync(actor)).find((a) => a.itemId === itemId && a.activationId === activationId) ?? null;
  }

  /** Сбрасывает статус «разряжено» и счётчик патронов у всего оружия актёра (при начале боя и ночном отдыхе). */
  async #resetUnloadedWeapons(actor: Any): Promise<void> {
    const updates: Json[] = [];
    for (const item of actor?.inventory?.contents ?? []) {
      if (item.type !== 'weapon') continue;
      const patch: Json = {};
      if (item.flags?.lodge?.unloaded) patch['flags.lodge.unloaded'] = false;
      if (item.flags?.lodge?.loadedChambers !== undefined) patch['flags.lodge.-=loadedChambers'] = null;
      if (Object.keys(patch).length) updates.push({ _id: item.id, ...patch });
    }
    if (updates.length) await actor.updateEmbeddedDocuments('Item', updates);
  }

  /** Списывает ресурс предмета (свиток, палочка, посох, сердце, активация) и активирует бонусы сердца/поддержание. */
  async consumeItemCast(
    actorId: string,
    itemCast: ItemCastContext,
  ): Promise<{ ok: boolean; note?: string; undo: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        let note = '';
        const { undo } = await this.#tracked(async () => {
          const item = actor.items.get(itemCast.itemId);
          if (itemCast.alreadySpent) {
            note = `${item?.name ?? 'Палочка'}: сотворено заклинание (перегрузка)`;
          } else if (!item) {
            throw new Error('Предмет не найден');
          } else if (itemCast.kind === 'activation') {
            const used = await activateActorItem(
              actor,
              itemCast.itemId,
              itemCast.activationId ?? null,
              this.worldTime,
              async () => null,
              actor,
            );
            note = used.note ?? `${item.name}: активировано`;
          } else {
            await castFromItem(actor, itemCast.itemId, itemCast.rank, false, {
              spellUuid: itemCast.spellUuid,
              staffPayMode: itemCast.staffPayMode,
              spontaneousEntryId: itemCast.spontaneousEntryId ?? null,
            });
            note = `${item.name}: сотворено заклинание`;
            if (isSpellheart(item)) {
              const spellDoc = fromUuidSync(itemCast.spellUuid);
              const bonusLabel = await applySpellheartCastEffects(actor, item, spellDoc);
              if (bonusLabel) note += ` · ${bonusLabel}`;
            }
          }
          const spellDoc = fromUuidSync(itemCast.spellUuid);
          if (spellDoc && (spellDoc.system?.duration?.sustained || detectExpandingAuraSpell(spellDoc))) {
            await this.#registerSpellSustained(actor, spellDoc, itemCast.rank, null, { createAuraIfMissing: true, itemCast });
          }
          await this.#captureAndResetOneShotToggles(actor, 'spell');
        });
        return { ok: true, note, undo };
      } catch (error) {
        return { ok: false, undo: null, error: (error as Error).message };
      }
    });
  }

  /** Применяет последствия спасброска заклинания с предмета (Блок 3.1 и 3.5). */
  async applyItemSpellSaveOutcomes(
    casterId: string,
    itemId: string,
    spellUuid: string,
    castRank: number,
    entries: { targetId: string; outcome: SaveOutcomeKey }[],
    opts: { kind?: ItemCastContext['kind']; overlayId?: string | null; variantId?: string | null; dcOverride?: number | null } = {},
  ): Promise<{ ok: boolean; notes: string[]; undo: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const origin = this.#actor(casterId);
        const item = origin.items.get(itemId) ?? null;
        const doc = fromUuidSync(spellUuid);
        if (!doc || doc.type !== 'spell') return { ok: true, notes: [], undo: null };
        const stats = resolveItemSpellStats(origin, item, String(item?.system?.description?.value ?? ''), doc, opts.kind ?? 'activation');
        if (typeof opts.dcOverride === 'number' && opts.dcOverride > 0) stats.dc = opts.dcOverride;
        const ephemeral = createEphemeralItemSpell(origin, doc.uuid ?? spellUuid, castRank, stats, item ? String(item.name) : String(doc.name));
        if (!ephemeral) return { ok: true, notes: [], undo: null };
        const effectiveRank = Math.max(1, Math.trunc(Number(castRank || ephemeral.rank || ephemeral.baseRank || 1) || 1));
        const spec = resolvedSaveOutcomes(ephemeral, effectiveRank, opts);
        const notes: string[] = [];
        const { undo } = await this.#tracked(async () => {
          for (const entry of entries) {
            const target = this.#actors().get(entry.targetId);
            if (!target) continue;
            const tier = spec.outcomes[entry.outcome];
            if (!tier || (!tier.conditions.length && !tier.effectUuids.length && !tier.persistent.length && !tier.afflictionUuid)) continue;
            const applied = await applySpellSaveTier(target, origin, ephemeral, effectiveRank, tier, spec.sustained, {
              nowSeconds: this.worldTime,
              casterDc: stats.dc,
            });
            if (applied.length) notes.push(`${target.name}: ${applied.join(', ')}`);
          }
          if (item && isSpellheart(item)) {
            const bonusLabel = await applySpellheartCastEffects(origin, item, doc);
            if (bonusLabel) notes.push(bonusLabel);
          }
          await this.#registerSpellSustained(origin, ephemeral, effectiveRank, null, { createAuraIfMissing: true });
          await this.#captureAndResetOneShotToggles(origin, 'spell');
        });
        return { ok: true, notes, undo };
      } catch (error) {
        return { ok: false, notes: [], undo: null, error: (error as Error).message };
      }
    });
  }

  /** Перегрузка потраченной палочки (чистая проверка КС 10: успех — сломана, провал — уничтожена; с откатом и Очком Героя). */
  async overchargeWand(
    actorId: string,
    itemId: string,
    opts: { die?: number; input?: RollInput | null } = {},
  ): Promise<{
    ok: boolean;
    outcome?: 'success' | 'failure';
    die?: number;
    broken?: boolean;
    destroyed?: boolean;
    spellUuid?: string | null;
    rank?: number;
    itemName?: string;
    note?: string;
    result?: CheckResult;
    wandSnapshot?: Json;
    spellView?: ItemSpellFullView | null;
    itemCast?: ItemCastContext | null;
    undo: UndoRecord | null;
    error?: string;
  }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const item = actor.items.get(itemId);
        if (!item) throw new Error('Палочка не найдена');
        const specialtyWand=item.system?.traits?.value?.includes('wand') && !item.system.spell && !item.flags?.lodge?.embeddedSpell && specialtyWandSpellRef(item);
        if (String(item.system?.category ?? '') !== 'wand' && !specialtyWand && item.flags?.lodge?.embeddedSpell?.kind!=='wand') throw new Error('Перегрузить можно только палочку');
        const wandUsesMax = specialtyWand?1:Number(item.flags?.lodge?.embeddedSpell?.max ?? item.system?.uses?.max ?? 0) || 0;
        const wandUsesVal = specialtyWand?Number(item.flags?.lodge?.wandUses??1):Number(item.flags?.lodge?.embeddedSpell?.uses ?? item.system?.uses?.value ?? 0) || 0;
        if (wandUsesMax > 0 && wandUsesVal > 0) throw new Error('Дневной заряд палочки ещё не потрачен — сначала сотворите заклинание обычно');
        if (item.isIdentified === false) throw new Error('Неопознанную палочку нельзя перегрузить');
        if (item.flags?.lodge?.wandBroken) throw new Error('Эта палочка уже сломана — сначала почини её');
        const itemName = String(item.name ?? 'Палочка');
        const wandSnapshot = structuredClone(item.toObject()) as Json;
        const embedded = item.flags?.lodge?.embeddedSpell;
        const specialty = specialtyWandSpellRef(item);
        let spellUuid: string | null = null;
        let rank = 1;
        if (item.system?.spell) {
          spellUuid = typeof item.system.spell._stats?.compendiumSource === 'string' ? item.system.spell._stats.compendiumSource : null;
          rank = Math.max(1, Number(item.system.spell.system?.location?.heightenedLevel ?? item.system.spell.system?.level?.value ?? 1) || 1);
        }
        if (!spellUuid && embedded && typeof embedded === 'object') {
          spellUuid = typeof embedded.uuid === 'string' ? embedded.uuid : null;
          if (!item.system?.spell) rank = Math.max(1, Number(embedded.rank ?? 1) || 1);
        }
        if (!spellUuid && specialty) {
          spellUuid = specialty.uuid;
          if (!item.system?.spell) rank = Math.max(1, specialty.rank || 1);
        }
        if (!spellUuid) {
          const m = /@UUID\[(Compendium\.[\w-]+\.spells-srd\.Item\.[^\]]+)\]/i.exec(String(item.system?.description?.value ?? ''));
          if (m) spellUuid = m[1]!;
          if (!item.system?.spell) rank = Math.max(1, Math.floor((Number(item.level ?? 3) - 1) / 2) || 1);
        }

        const spellView = spellUuid
          ? await buildItemSpellView(actor, item, spellUuid, rank, 0, 'wand', { blockHtml: String(item.system?.description?.value ?? ''), spent: false })
          : null;
        const itemCast: ItemCastContext | null = spellUuid
          ? {
              kind: 'wand',
              itemId,
              spellUuid,
              rank,
              alreadySpent: true,
              dcOverride: spellView?.dc ?? null,
              attackOverride: spellView?.attackMod ?? null,
            }
          : null;

        const rawDie =
          typeof opts.die === 'number' && Number.isFinite(opts.die)
            ? Math.max(1, Math.min(20, Math.trunc(opts.die)))
            : opts.input?.dice?.[0] && Number.isFinite(opts.input.dice[0])
              ? Math.max(1, Math.min(20, Math.trunc(opts.input.dice[0]!)))
              : Math.floor(Math.random() * 20) + 1;
        const success = rawDie >= 10;

        const { undo } = await this.#tracked(async () => {
          if (success) {
            await item.update({ 'flags.lodge.wandBroken': true });
          } else {
            await item.delete();
          }
        });

        const note = success
          ? `Перегрузка «${itemName}»: чистая проверка d20 = ${rawDie} vs КС 10 — успех, палочка сломана (починить Ремеслом)`
          : `Перегрузка «${itemName}»: чистая проверка d20 = ${rawDie} vs КС 10 — провал, палочка уничтожена!`;
        const result: CheckResult = {
          kind: 'check',
          type: 'flat-check',
          messageId: null,
          actorId: actor.id,
          actorName: actor.name,
          title: `Перегрузка: ${itemName}`,
          total: rawDie,
          formula: '1d20',
          die: rawDie,
          dice: [rawDie],
          totalModifier: 0,
          modifiers: [],
          dc: { value: 10, label: 'Перегрузка палочки' },
          target: null,
          outcome: success ? 'success' : 'failure',
          unadjustedOutcome: success ? 'success' : 'failure',
          outcomeLabel: success ? 'Успех' : 'Провал',
          notes: [{ title: 'Перегрузка', text: success ? 'Палочка сломана (можно починить Ремеслом)' : 'Палочка уничтожена!' }],
          traits: [],
          strike: null,
        };
        return {
          ok: true,
          outcome: success ? 'success' : 'failure',
          die: rawDie,
          broken: success,
          destroyed: !success,
          spellUuid,
          rank,
          itemName,
          note,
          result,
          wandSnapshot,
          spellView,
          itemCast,
          undo,
        };
      } catch (error) {
        return { ok: false, undo: null, error: (error as Error).message };
      }
    });
  }

  /** Переброс чистой проверки перегрузки палочки (за Очко Героя; переключает broken <-> destroyed одним Undo). */
  async rerollOverchargeWand(
    actorId: string,
    itemId: string,
    wandSnapshot: Json,
    opts: { die?: number; input?: RollInput | null; spendHeroPoint?: boolean } = {},
  ): Promise<{
    ok: boolean;
    outcome?: 'success' | 'failure';
    die?: number;
    broken?: boolean;
    destroyed?: boolean;
    spellUuid?: string | null;
    rank?: number;
    itemName?: string;
    note?: string;
    result?: CheckResult;
    spellView?: ItemSpellFullView | null;
    itemCast?: ItemCastContext | null;
    undo: UndoRecord | null;
    error?: string;
  }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const itemName = String(wandSnapshot?.['name'] ?? actor.items.get(itemId)?.name ?? 'Палочка');
        if (opts.spendHeroPoint !== false) {
          const hp = Math.max(0, Math.trunc(Number(actor.system?.resources?.heroPoints?.value ?? 0) || 0));
          if (hp < 1) throw new Error('Недостаточно Очков Героя для переброса');
        }
        const rawDie =
          typeof opts.die === 'number' && Number.isFinite(opts.die)
            ? Math.max(1, Math.min(20, Math.trunc(opts.die)))
            : opts.input?.dice?.[0] && Number.isFinite(opts.input.dice[0])
              ? Math.max(1, Math.min(20, Math.trunc(opts.input.dice[0]!)))
              : Math.floor(Math.random() * 20) + 1;
        const success = rawDie >= 10;

        const { undo } = await this.#tracked(async () => {
          if (opts.spendHeroPoint !== false) {
            const cur = Math.max(0, Math.trunc(Number(actor.system?.resources?.heroPoints?.value ?? 0) || 0));
            const curPerm = Math.max(0, Math.trunc(Number(actor.flags?.lodge?.heroPointsPermanent ?? 0) || 0));
            const nextVal = Math.max(0, cur - 1);
            await actor.update({
              'system.resources.heroPoints.value': nextVal,
              'flags.lodge.heroPointsPermanent': Math.min(curPerm, nextVal),
            });
          }
          const existing = actor.items.get(itemId);
          if (success) {
            if (existing) {
              await existing.update({ 'flags.lodge.wandBroken': true });
            } else {
              const restored = structuredClone(wandSnapshot) as Any;
              restored._id = itemId;
              restored.flags = restored.flags ?? {};
              restored.flags.lodge = { ...(restored.flags.lodge ?? {}), wandBroken: true };
              await actor.createEmbeddedDocuments('Item', [restored], { keepId: true });
            }
          } else if (existing) {
            await existing.delete();
          }
        });

        const note = success
          ? `Переброс перегрузки «${itemName}»: чистая проверка d20 = ${rawDie} vs КС 10 — успех, палочка сломана (починить Ремеслом)`
          : `Переброс перегрузки «${itemName}»: чистая проверка d20 = ${rawDie} vs КС 10 — провал, палочка уничтожена!`;
        const result: CheckResult = {
          kind: 'check',
          type: 'flat-check',
          messageId: null,
          actorId: actor.id,
          actorName: actor.name,
          title: `Перегрузка: ${itemName}`,
          total: rawDie,
          formula: '1d20',
          die: rawDie,
          dice: [rawDie],
          totalModifier: 0,
          modifiers: [],
          dc: { value: 10, label: 'Перегрузка палочки' },
          target: null,
          outcome: success ? 'success' : 'failure',
          unadjustedOutcome: success ? 'success' : 'failure',
          outcomeLabel: success ? 'Успех' : 'Провал',
          notes: [{ title: 'Перегрузка', text: success ? 'Палочка сломана (можно починить Ремеслом)' : 'Палочка уничтожена!' }],
          traits: [],
          strike: null,
        };
        const wandForSpell = (actor.items.get(itemId) ?? {
          id: itemId,
          name: itemName,
          level: Number((wandSnapshot as Any)?.system?.level?.value ?? (wandSnapshot as Any)?.level ?? 3) || 3,
          system: (wandSnapshot as Any)?.system ?? {},
          flags: (wandSnapshot as Any)?.flags ?? {},
        }) as Any;
        const embedded = wandForSpell.flags?.lodge?.embeddedSpell;
        const specialty = specialtyWandSpellRef(wandForSpell);
        let spellUuid: string | null = null;
        let rank = 1;
        if (wandForSpell.system?.spell) {
          spellUuid = typeof wandForSpell.system.spell._stats?.compendiumSource === 'string' ? wandForSpell.system.spell._stats.compendiumSource : null;
          rank = Math.max(1, Number(wandForSpell.system.spell.system?.location?.heightenedLevel ?? wandForSpell.system.spell.system?.level?.value ?? 1) || 1);
        }
        if (!spellUuid && embedded && typeof embedded === 'object') {
          spellUuid = typeof embedded.uuid === 'string' ? embedded.uuid : null;
          if (!wandForSpell.system?.spell) rank = Math.max(1, Number(embedded.rank ?? 1) || 1);
        }
        if (!spellUuid && specialty) {
          spellUuid = specialty.uuid;
          if (!wandForSpell.system?.spell) rank = Math.max(1, specialty.rank || 1);
        }
        if (!spellUuid) {
          const m = /@UUID\[(Compendium\.[\w-]+\.spells-srd\.Item\.[^\]]+)\]/i.exec(String(wandForSpell.system?.description?.value ?? ''));
          if (m) spellUuid = m[1]!;
          if (!wandForSpell.system?.spell) rank = Math.max(1, Math.floor((Number(wandForSpell.level ?? 3) - 1) / 2) || 1);
        }
        const spellView = spellUuid
          ? await buildItemSpellView(actor, wandForSpell, spellUuid, rank, 0, 'wand', { blockHtml: String(wandForSpell.system?.description?.value ?? ''), spent: false })
          : null;
        const itemCast: ItemCastContext | null = spellUuid
          ? {
              kind: 'wand',
              itemId,
              spellUuid,
              rank,
              alreadySpent: true,
              dcOverride: spellView?.dc ?? null,
              attackOverride: spellView?.attackMod ?? null,
            }
          : null;

        return {
          ok: true,
          outcome: success ? 'success' : 'failure',
          die: rawDie,
          broken: success,
          destroyed: !success,
          spellUuid,
          rank,
          itemName,
          note,
          result,
          spellView,
          itemCast,
          undo,
        };
      } catch (error) {
        return { ok: false, undo: null, error: (error as Error).message };
      }
    });
  }

  /** Починка сломанной палочки проверкой Ремесла по КС уровня предмета (без требования ремонтного набора). */
  async repairWandCheck(
    actorId: string,
    itemId: string,
    opts: { interactive?: boolean; input?: RollInput | null } = {},
  ): Promise<{ ok: boolean; cancelled?: boolean; repaired?: boolean; result?: RollResult; note?: string; undo: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const wand = actor.items.get(itemId);
        if (!wand) throw new Error('Палочка не найдена');
        if (wand.isIdentified === false) throw new Error('Неопознанную палочку нельзя починить');
        if (!wand.flags?.lodge?.wandBroken) return { ok: true, repaired: false, note: `Палочка «${wand.name}» не сломана`, undo: null };
        const dc = levelDc(Number(wand.level ?? 1) || 1, String(wand.rarity ?? 'common'));
        const rolled = await this.#roll(
          actorId,
          { kind: 'check', statistic: 'crafting', dc, title: `Починка палочки: ${wand.name}` },
          { interactive: opts.interactive, input: opts.input },
        );
        if (rolled.cancelled) return { ok: false, cancelled: true, undo: null };
        if (!rolled.ok || rolled.result?.kind !== 'check') return { ok: false, error: rolled.error ?? 'Проверка не состоялась', undo: null };
        const success = rolled.result.outcome === 'success' || rolled.result.outcome === 'criticalSuccess';
        let undo: UndoRecord | null = null;
        if (success) {
          const tracked = await this.#tracked(async () => {
            await wand.update({ 'flags.lodge.-=wandBroken': null });
          });
          undo = tracked.undo;
        }
        return {
          ok: true,
          repaired: success,
          result: rolled.result,
          note: success
            ? `Палочка «${wand.name}» успешно починена`
            : `Починить «${wand.name}» не удалось (${rolled.result.outcomeLabel ?? 'провал'})`,
          undo,
        };
      } catch (error) {
        return { ok: false, undo: null, error: (error as Error).message };
      }
    });
  }

  /** Активация препарата (drug, Блок 3.2): списывает дозу, кидает Стойкость (или добровольный провал), уважает onset и поддерживает переброс Очком Героя. */
  async applyDrugActivation(
    actorId: string,
    itemId: string,
    activationId: string | null,
    targetId: string | null = null,
    opts: {
      interactive?: boolean;
      input?: RollInput | null;
      skipConsume?: boolean;
      voluntaryFail?: boolean;
      drugAfflictionSnapshot?: AfflictionInput | null;
      itemName?: string | null;
      itemLevel?: number | null;
      itemRarity?: string | null;
      itemDescription?: string | null;
      replaceAfflictionId?: string | null;
      spendHeroPoint?: boolean;
    } = {},
  ): Promise<{
    ok: boolean;
    cancelled?: boolean;
    result?: RollResult;
    note?: string;
    createdAfflictionId?: string | null;
    drugAfflictionSnapshot?: AfflictionInput | null;
    itemName?: string;
    itemLevel?: number;
    itemRarity?: string;
    itemDescription?: string;
    undo: UndoRecord | null;
    error?: string;
  }> {
    return this.#serial(async () => {
      try {
        const actor = this.#actor(actorId);
        const item = actor.items.get(itemId) ?? null;
        if (!item && !opts.skipConsume) throw new Error('Препарат не найден');
        if (item && !opts.skipConsume) {
          if (item.isIdentified === false) throw new Error('Сначала опознай предмет');
          if ((Number(item.quantity ?? item.system?.quantity ?? 1) || 0) <= 0) throw new Error('Закончились (0 шт.)');
          const carry = String(item.system?.equipped?.carryType ?? 'worn');
          if (carry === 'dropped') throw new Error('Предмет брошен на землю');
          if (carry === 'stowed') throw new Error('Достань из сумки');
        }
        const act = item ? actorActivations(actor).find((a) => a.itemId === itemId && (!activationId || a.activationId === activationId)) : null;
        const existingAff = opts.replaceAfflictionId ? readAfflictions(actor).find((a) => a.id === opts.replaceAfflictionId) ?? null : null;
        const drugAff: AfflictionInput | null = (act?.drugAffliction ?? opts.drugAfflictionSnapshot ?? existingAff ?? null)
          ? structuredClone((act?.drugAffliction ?? opts.drugAfflictionSnapshot ?? existingAff) as AfflictionInput)
          : null;
        if (!drugAff) throw new Error(`У предмета «${item?.name ?? opts.itemName ?? itemId}» нет испытания препарата`);
        const receiver = targetId ? (this.#actors().get(targetId) ?? actor) : actor;
        const itemLevel = Number(item?.level ?? opts.itemLevel ?? 1) || 1;
        const itemRarity = String(item?.rarity ?? opts.itemRarity ?? 'common');
        const itemDescription = String(item?.system?.description?.value ?? opts.itemDescription ?? '');
        const dc = drugAff.dc ?? levelDc(itemLevel, itemRarity);
        const itemName = String(item?.name ?? opts.itemName ?? drugAff.name);

        let rolledResult: RollResult | undefined;
        let outcome: 'criticalSuccess' | 'success' | 'failure' | 'criticalFailure' = 'failure';

        if (opts.voluntaryFail) {
          outcome = 'failure';
          rolledResult = {
            kind: 'check',
            type: 'saving-throw',
            messageId: null,
            actorId: receiver.id,
            actorName: receiver.name,
            title: `Препарат: ${itemName}`,
            total: 0,
            formula: 'добровольный провал',
            die: null,
            dice: [],
            totalModifier: 0,
            modifiers: [],
            dc: { value: dc, label: `Препарат «${itemName}»` },
            target: null,
            outcome: 'failure',
            unadjustedOutcome: 'failure',
            outcomeLabel: 'Добровольный провал (Стадия 1)',
            notes: [{ title: 'Препарат', text: 'Добровольный провал — Стадия 1' }],
            traits: [{ slug: 'drug', label: 'Препарат', description: null }],
            strike: null,
          };
        } else {
          if (opts.spendHeroPoint) {
            const hp = Math.max(0, Math.trunc(Number(receiver.system?.resources?.heroPoints?.value ?? 0) || 0));
            if (hp < 1) throw new Error('Недостаточно Очков Героя для переброса');
          }
          const rolled = await this.#roll(
            receiver.id,
            { kind: 'check', statistic: drugAff.save,extraRollOptions:['item:trait:affliction','item:trait:poison','item:trait:drug'], dc, title: `Препарат: ${itemName}` },
            { interactive: opts.interactive, input: opts.input },
          );
          if (rolled.cancelled) return { ok: false, cancelled: true, undo: null };
          if (!rolled.ok || rolled.result?.kind !== 'check') return { ok: false, error: rolled.error ?? 'Спасбросок не состоялся', undo: null };
          rolledResult = rolled.result;
          outcome = rolled.result.outcome ?? 'failure';
        }

        const drugEffectUuids = [...itemDescription.matchAll(/@UUID\[(Compendium\.[\w-]+\.equipment-effects\.Item\.[^\]]+)\]/gi)].map((m) => m[1]!);
        const uniqueDrugEffectUuids = [...new Set(drugEffectUuids)];

        const appliedNotes: string[] = [];
        let createdAfflictionId: string | null = opts.replaceAfflictionId ?? null;
        const { undo } = await this.#tracked(async () => {
          if (opts.spendHeroPoint) {
            const cur = Math.max(0, Math.trunc(Number(receiver.system?.resources?.heroPoints?.value ?? 0) || 0));
            const curPerm = Math.max(0, Math.trunc(Number(receiver.flags?.lodge?.heroPointsPermanent ?? 0) || 0));
            const nextVal = Math.max(0, cur - 1);
            await receiver.update({
              'system.resources.heroPoints.value': nextVal,
              'flags.lodge.heroPointsPermanent': Math.min(curPerm, nextVal),
            });
          }
          if (!opts.skipConsume) {
            const liveItem = actor.items.get(itemId);
            if (liveItem) {
              const qty = Math.max(1, Math.trunc(Number(liveItem.quantity ?? liveItem.system?.quantity ?? 1) || 1));
              if (qty <= 1) await liveItem.delete();
              else await liveItem.update({ 'system.quantity': qty - 1 });
            }
          }
          const hasOnset = Boolean(drugAff.onsetSeconds && drugAff.onsetSeconds > 0);
          const startStage = outcome === 'criticalFailure' && drugAff.stages.length >= 2 ? 2 : 1;
          const drugEffectTag = `drug:${itemId}`;

          if(drugAff.stages.length===0 && (item?.slug==='matsukis-medicinal-wine' || drugAff.sourceUuid===combatCard('matsukis-medicinal-wine')?.uuid)){
            const effect=fromUuidSync('Compendium.pf2e.equipment-effects.Item.tsxBwSRFqMoorMJ3');
            const source=effect.toObject();delete source._id;
            applyDuration(source,{unit:'hours',value:24});
            const before=effectIds(receiver);
            await receiver.createEmbeddedDocuments('Item',[source]);await replaceRepeatedEffects(receiver,before);
            appliedNotes.push('+2 к Стойкости против болезней и ядов на сутки');
            const duration={unit:'minutes' as const,value:10};
            if(outcome==='failure'||outcome==='criticalFailure')appliedNotes.push(...await applyActivationConditions(receiver,actor,item,[{slug:'off-guard',duration},...(outcome==='criticalFailure'?[{slug:'clumsy',value:1,duration}]:[])]));
          } else if (outcome === 'failure' || outcome === 'criticalFailure') {
            if (opts.replaceAfflictionId && readAfflictions(receiver).some((a) => a.id === opts.replaceAfflictionId)) {
              if (hasOnset) {
                const list = readAfflictions(receiver);
                const existing = list.find((a) => a.id === opts.replaceAfflictionId);
                if (existing) {
                  existing.stage = 0;
                  existing.onsetStartStage = startStage;
                  existing.nextSaveAt = this.worldTime + drugAff.onsetSeconds!;
                  existing.combatCountdown = drugAff.onsetSeconds!;
                  await receiver.update({ 'flags.lodge.afflictions': list });
                }
                appliedNotes.push(`${receiver.name}: «${itemName}» — инкубационный период (${drugAff.onsetText || `${drugAff.onsetSeconds} с`}), далее стадия ${startStage}`);
              } else {
                await setAfflictionStageManual(receiver, opts.replaceAfflictionId, startStage, this.worldTime);
                appliedNotes.push(`${receiver.name}: «${itemName}» (стадия ${startStage})`);
              }
            } else {
              const created = await applyAffliction(
                receiver,
                {
                  ...drugAff,
                  dc,
                  revealed: true,
                  ...(hasOnset && startStage > 1 ? { onsetStartStage: startStage } : {}),
                },
                this.worldTime,
              );
              createdAfflictionId = created?.id ?? null;
              if (!hasOnset && startStage > 1 && created?.id) {
                await setAfflictionStageManual(receiver, created.id, startStage, this.worldTime);
              }
              appliedNotes.push(
                hasOnset
                  ? `${receiver.name}: наложен «${itemName}» (инкубация ${drugAff.onsetText || `${drugAff.onsetSeconds} с`}, затем стадия ${startStage})`
                  : `${receiver.name}: наложен «${itemName}» (стадия ${startStage})`,
              );
            }
            // Эффекты оборудования, привязанные к конкретным стадиям, теперь управляются автоматически в syncStageEffects
            // (не вешаются во время инкубации и снимаются при смене стадии / излечении).
            const hasPerStageEffects = drugAff.stages.some((st) => (st.effectUuids?.length ?? 0) > 0);
            if (!hasPerStageEffects && !hasOnset) {
              for (const effUuid of uniqueDrugEffectUuids) {
                const doc = fromUuidSync(effUuid);
                if (!doc || doc.documentName !== 'Item' || doc.type !== 'effect') continue;
                const already = (receiver.itemTypes?.effect ?? []).some((e: Any) => e._stats?.compendiumSource === effUuid || e.sourceId === effUuid);
                if (already) continue;
                const src = structuredClone(doc.toObject()) as Any;
                delete src._id;
                src._stats = { ...(src._stats ?? {}), compendiumSource: effUuid };
                src.flags = { ...(src.flags ?? {}), lodge: { ...(src.flags?.lodge ?? {}), drugEffectTag } };
                const before = effectIds(receiver);
                await receiver.createEmbeddedDocuments('Item', [src]);
                await replaceRepeatedEffects(receiver, before);
                appliedNotes.push(`эффект: ${doc.name}`);
              }
            }
          } else {
            if (opts.replaceAfflictionId) {
              await removeAffliction(receiver, opts.replaceAfflictionId);
              createdAfflictionId = null;
              const toRemove = (receiver.itemTypes?.effect ?? [])
                .filter((e: Any) => e.flags?.lodge?.drugEffectTag === drugEffectTag || uniqueDrugEffectUuids.includes(String(e._stats?.compendiumSource ?? '')))
                .map((e: Any) => String(e.id));
              if (toRemove.length) await receiver.deleteEmbeddedDocuments('Item', toRemove);
            }
            appliedNotes.push(`${receiver.name}: устоял против побочных стадий «${itemName}»`);
          }
        });
        return {
          ok: true,
          result: rolledResult,
          note: appliedNotes.join(' · '),
          createdAfflictionId,
          drugAfflictionSnapshot: { ...drugAff, dc },
          itemName,
          itemLevel,
          itemRarity,
          itemDescription,
          undo,
        };
      } catch (error) {
        return { ok: false, undo: null, error: (error as Error).message };
      }
    });
  }

  /** Уровень актёра (для расчёта Недееспособности). */
  actorLevel(actorId: string): number {
    const actor = this.#actors().get(actorId);
    return Math.max(0, Math.trunc(Number(actor?.level ?? actor?.system?.details?.level?.value ?? 0) || 0));
  }

  /** Эффективный ранг заклинания, если у него есть признак «Недееспособность», иначе null. */
  spellIncapacitationRank(actorId: string, spellId: string, castRank?: number | null, spellUuid?: string | null): number | null {
    const actor = this.#actors().get(actorId);
    let spell = actor?.items?.get?.(spellId);
    if ((!spell || spell.type !== 'spell') && spellUuid) {
      spell = fromUuidSync(spellUuid);
    }
    if (!spell || spell.type !== 'spell') return null;
    const traits: string[] = Array.isArray(spell.system?.traits?.value) ? spell.system.traits.value : [];
    if (!traits.includes('incapacitation')) return null;
    return Math.max(1, Math.trunc(Number(castRank ?? spell.rank ?? spell.baseRank ?? spell.system?.level?.value ?? 1) || 1));
  }

  /** Вычисляет множители урона по 4 степеням успеха спасброска заклинания (для не-простых спасбросков вроде «Взрыва звука»). */
  spellNeedsInitialRoll(actorId: string, spellId: string, spellUuid?: string) {
    const spell = spellUuid ? fromUuidSync(spellUuid) : this.#actors().get(actorId)?.items?.get?.(spellId);
    if (!spell) return true;
    const parts = Object.values(spell.system?.damage ?? {});
    return !delayedSpellDamage(spell) && !(parts.length && parts.every((d: Any) => d.category === 'persistent'));
  }

  /** Один бросок жизненности или пустоты. Союз/вражда не меняют природу цели. */
  vitalityCast(actorId: string, spellId: string, spellUuid: string | null, actions: 1 | 2 | 3, ids: string[]) {
    const spell = spellUuid ? fromUuidSync(spellUuid) : this.#actors().get(actorId)?.items?.get?.(spellId);
    const slug = spell?.slug ?? spell?.system?.slug;
    if (slug !== 'heal' && slug !== 'harm') return null;
    const healing: string[] = [], damage: string[] = [], immune: string[] = [];
    for (const id of ids) {
      const actor = this.#actors().get(id);
      if (!actor || isNonlivingConstruct(actor)) immune.push(id);
      else if (isVoidHealingOrUndead(actor) === (slug === 'harm')) healing.push(id);
      else damage.push(id);
    }
    return { healing, damage, immune, overlayId: vitalityOverlay(spell, actions, healing.length > 0) };
  }

  async #grantSpellTempHp(actor: Any, name: string, value: number, duration: EffectDuration) {
    if (value <= Number(actor.system.attributes.hp.temp ?? 0)) return false;
    const source: Any = { name, type: 'effect', img: 'icons/magic/life/heart-red-blue.webp',
      system: { slug: 'lodge-vampiric-vitality', level: { value: 1 }, rules: [{ key: 'TempHP', value }] } };
    applyDuration(source, duration);
    const before = effectIds(actor);
    await actor.createEmbeddedDocuments('Item', [source]);
    await replaceRepeatedEffects(actor, before);
    return true;
  }

  spellSaveDamageMultipliers(
    actorId: string,
    spellId: string,
    castRank?: number | null,
    opts: { overlayId?: string | null; variantId?: string | null; spellUuid?: string | null } = {},
  ): Partial<Record<SaveOutcomeKey, number>> | null {
    const actor = this.#actors().get(actorId);
    let spell = actor?.items?.get?.(spellId);
    if ((!spell || spell.type !== 'spell') && opts.spellUuid) {
      spell = fromUuidSync(opts.spellUuid);
    }
    if (!spell || spell.type !== 'spell') return null;
    const effectiveRank = Math.max(1, Math.trunc(Number(castRank ?? spell.rank ?? spell.baseRank ?? spell.system?.level?.value ?? 1) || 1));
    return parseSpellSaveDamageMultipliers(spell, effectiveRank, {
      overlayId: opts.overlayId ?? null,
      variantId: opts.variantId ?? null,
    });
  }

  /** Выполняет периодический тик поддерживаемого заклинания (лечение, урон, временные ОЗ, напоминание) с заданными кубиками. */
  async applyRecurringTick(params: {
    casterId: string;
    targetId: string;
    spellName: string;
    kind: 'healing' | 'damage' | 'temp-hp' | 'save' | 'attack' | 'reminder';
    formula: string;
    damageType?: string | null;
    doubled?: boolean;
    dice?: number[];
    note?: string | null;
  }): Promise<{ ok: boolean; error?: string; note?: string; roll?: RollResult; applied?: AppliedDamage; undo?: UndoRecord | null }> {
    return this.#serial(async () => {
      try {
        const caster = this.#actors().get(params.casterId);
        const target = this.#actors().get(params.targetId);
        if (!caster || !target) return { ok: false, error: 'Участник не найден' };
        if (params.kind === 'reminder') {
          return { ok: true, note: params.note || `${params.spellName}: напоминание`, undo: null };
        }
        if (params.kind === 'save' || params.kind === 'attack') {
          return { ok: true, note: params.note || `${params.spellName}: выполните проверку`, undo: null };
        }
        if (params.kind === 'temp-hp') {
          const { value, undo } = await this.#tracked(async () => {
            const amount = evalRankExpr(params.formula, 1, 1);
            const m = /^(\d+)d(\d+)$/i.exec(params.formula.trim());
            let gain = amount;
            if (m) {
              const diceCount = Math.max(1, Number(m[1]));
              const faces = Math.max(2, Number(m[2]));
              const manualDice = (params.dice ?? []).filter((d) => Number.isFinite(d) && d >= 1 && d <= faces).map(Math.trunc);
              const rolled = manualDice.length >= diceCount ? manualDice.slice(0, diceCount) : Array.from({ length: diceCount }, () => 1 + Math.floor(Math.random() * faces));
              gain = rolled.reduce((a, b) => a + b, 0);
            }
            const curTemp = Math.max(0, Number(target.system?.attributes?.hp?.temp ?? 0) || 0);
            if (gain > curTemp) {
              await target.update({ 'system.attributes.hp.temp': gain });
            }
            return { gain, applied: gain > curTemp };
          });
          return {
            ok: true,
            note: value.applied
              ? `${params.spellName}: ${target.name} получает ${value.gain} врем. ОЗ`
              : `${params.spellName}: у ${target.name} уже больше временных ОЗ`,
            undo,
          };
        }
        const { value, undo } = await this.#tracked(async () => {
          const DamageRoll = this.world.CONFIG.Dice?.rolls?.find((cls: Any) => cls?.name === 'DamageRoll') ?? G.foundry.dice.Roll;
          const m = /^(\d+)d(\d+)$/i.exec(params.formula.trim());
          const diceCount = m ? Math.max(1, Number(m[1])) : 1;
          const faces = m ? Math.max(2, Number(m[2])) : 8;
          const manualDice = (params.dice ?? []).filter((d) => Number.isFinite(d) && d >= 1 && d <= faces).map(Math.trunc);
          const rolled =
            manualDice.length >= diceCount
              ? manualDice.slice(0, diceCount)
              : Array.from({ length: diceCount }, () => 1 + Math.floor(Math.random() * faces));
          const sum = rolled.reduce((a, b) => a + b, 0);
          const baseExpr = params.doubled ? `2 * (${sum})` : String(sum);
          const expr = params.kind === 'damage' && params.damageType ? `(${baseExpr})[${params.damageType}]` : baseExpr;
          const tickRoll = new DamageRoll(expr);
          await tickRoll.evaluate();
          const tickMsg = await G.ChatMessage.create({
            speaker: G.ChatMessage.getSpeaker({ actor: caster }),
            rolls: [tickRoll],
            flavor: `${params.spellName} (конец хода: ${params.formula}${params.doubled ? ' ×2' : ''}, кубики: ${rolled.join('+')})`,
            flags: { pf2e: { context: { target: { actor: target.uuid } } } },
          });
          const rollRes = damageResult(
            tickMsg,
            tickRoll,
            caster,
            `${params.spellName} (${params.kind === 'healing' ? 'лечение' : 'урон жизненностью'}, ${params.formula}${params.doubled ? ' ×2' : ''})`,
            target,
          );
          if (params.kind === 'healing') rollRes.healing = true;
          const applied = await applyDamage(
            {
              targetId: target.id,
              messageId: String(tickMsg.id),
              multiplier: 1,
              heal: params.kind === 'healing',
              dropHeld: Boolean(this.options.shouldDropHeldOnUnconscious?.(target.id)),
            },
            () => this.#takeMessages(),
          );
          await syncEidolonHp(this.#actors().contents, target);
          await this.#removeDeadEnemyFromCombats(target);
          return { roll: rollRes, applied };
        });
        return { ok: true, roll: value.roll, applied: value.applied, undo };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Наносит/накладывает заклинание прямым каналом (эффекты, BattleForm, TempHP, выборы, Incarnate, сюжетные с tabletopHint) без броска атаки/спасброска. */
  async applySpellDirect(
    actorId: string,
    params: {
      spellId?: string | null;
      spellUuid?: string | null;
      entryId?: string | null;
      slot?: number | null;
      rank?: number | null;
      targetIds?: string[];
      spendSlot?: boolean;
      itemCast?: ItemCastContext | null;
    },
  ): Promise<{ ok: boolean; cancelled?: boolean; error?: string; notes: string[]; tabletopHint?: string | null; undo: UndoRecord | null }> {
    return this.#serial(async () => {
      try {
        const caster = this.#actor(actorId);
        let spellDoc: Any = null;
        if (params.itemCast) {
          spellDoc = resolveSpellForRequest(caster, {
            spellId: params.spellId ?? params.itemCast.spellUuid,
            rank: params.rank ?? params.itemCast.rank,
            itemCast: params.itemCast,
          });
        } else if (params.spellId) {
          spellDoc = caster.items.get(params.spellId) ?? null;
        }
        if (!spellDoc && params.spellUuid) {
          spellDoc = fromUuidSync(params.spellUuid);
        }
        if (!spellDoc || spellDoc.type !== 'spell') {
          return { ok: false, error: 'Заклинание не найдено', notes: [], undo: null };
        }
        const effectiveRank = Math.max(1, Math.trunc(Number(params.rank ?? spellDoc.rank ?? spellDoc.baseRank ?? spellDoc.system?.level?.value ?? 1) || 1));
        const mech = resolveSpellMechanics(spellDoc, effectiveRank);
        const notes: string[] = [];
        const { undo } = await this.#tracked(async () => {
          // 1. Списание ресурса (ячейка / фокус / предмет)
          if (params.spendSlot !== false) {
            if (params.itemCast && !params.itemCast.alreadySpent) {
              const item = caster.items.get(params.itemCast.itemId);
              if (!item) throw new Error('Вещи уже нет в снаряжении');
              {
                if (params.itemCast.kind === 'activation') {
                  await activateActorItem(caster, params.itemCast.itemId, params.itemCast.activationId ?? null, this.worldTime, async () => null, caster);
                } else {
                  await castFromItem(caster, params.itemCast.itemId, params.itemCast.rank, false, {
                    spellUuid: params.itemCast.spellUuid,
                    staffPayMode: params.itemCast.staffPayMode,
                    spontaneousEntryId: params.itemCast.spontaneousEntryId ?? null,
                  });
                }
                if (isSpellheart(item)) {
                  const rawDoc = fromUuidSync(params.itemCast.spellUuid);
                  if (rawDoc) {
                    const bonusLabel = await applySpellheartCastEffects(caster, item, rawDoc);
                    if (bonusLabel) notes.push(bonusLabel);
                  }
                }
              }
            } else if (params.entryId && params.spellId) {
              const isCantrip = Boolean(spellDoc.isCantrip || (spellDoc.system?.traits?.value ?? []).includes('cantrip'));
              if (!isCantrip) {
                await castSpell(caster, params.entryId, params.spellId, effectiveRank, params.slot ?? null);
              }
            }
          }

          // 2. Скрытность (если нет признака subtle)
          const spellTraits: string[] = Array.isArray(spellDoc.system?.traits?.value) ? spellDoc.system.traits.value : [];
          if (!spellTraits.includes('subtle') && (hasAnySecretStealth(caster) || caster.getCondition?.('hidden') || caster.getCondition?.('undetected'))) {
            await breakStealth(caster);
          }

          // 3. Получатели прямого эффекта
          const wantsSelf =
            mech.directEffects.targetSide === 'self' ||
            Boolean(mech.directEffects.conjuredShield) ||
            Boolean(mech.incarnate) ||
            (!params.targetIds?.length);
          const receivers = wantsSelf
            ? [caster]
            : (params.targetIds ?? []).map((id) => this.#actors().get(id)).filter(Boolean);

          // 4. Incarnate (Прибытие + автоматический Уход в конце след. хода)
          if (mech.slug === 'nullify') {
            const index = await this.#host.ask?.({
              title: spellDoc.name, item: spellDoc.name, prompt: 'Ранг заклинания противника. Вы потеряете 1d8 ОЗ за ранг.',
              choices: Array.from({ length: 9 }, (_, i) => ({ label: (i + 1) + '-й ранг', img: null })), allowNone: false,
            });
            if (index == null || index < 0 || index > 8) throw new Error('Наложение эффекта отменено');
            const dice = index + 1;
            const loss = await performInlineDamage(caster, { kind: 'inline-damage', formula: dice + 'd8', types: [],
              title: spellDoc.name + ' — неизбежная потеря ОЗ', plain: true }, null,
              this.#host.askRoll ? (preview) => this.#host.askRoll!(preview) : null);
            physicalDice.length = 0;
            if (loss.cancelled) throw new Error('Наложение эффекта отменено');
            const hp = caster.system.attributes.hp;
            const value = Number(loss.roll?.total);
            if (!Number.isFinite(value)) throw new Error('Не удалось определить потерю ОЗ');
            await caster.update({ 'system.attributes.hp.value': Math.max(0, hp.value - value) });
            notes.push('Заклинание ' + dice + '-го ранга отменено без проверки. Потеряно ' + value + ' ОЗ (' + dice + 'd8).');
          } else if (mech.incarnate) {
            const stableId = String(spellDoc.id ?? '').startsWith('itemspell_')
              ? String(spellDoc.uuid ?? spellDoc._stats?.compendiumSource ?? spellDoc.id)
              : String(spellDoc.id);
            await ensureSustainedSpell(
              caster,
              {
                spellId: stableId,
                name: `${spellDoc.name} (${mech.incarnate.depart.label})`,
                rank: effectiveRank,
                durationRounds: mech.incarnate.durationRounds,
                mode: 'mandatory',
                spellSlug: mech.slug || null,
                resetExisting: true,
                recurring: {
                  kind: 'reminder',
                  trigger: 'caster-turn-end',
                  formula: '',
                  targetIds: [caster.id],
                  note: `${mech.incarnate.depart.label}: ${mech.incarnate.depart.note}`,
                },
              },
              this.worldTime,
            );
            notes.push(`${mech.incarnate.arrive.label}: ${mech.incarnate.arrive.note}`);
          } else if (
            mech.directEffects.effectUuids.length ||
            mech.directEffects.syntheticEffect ||
            mech.directEffects.conjuredShield ||
            mech.directEffects.tempHp ||
            mech.choices.length
          ) {
            const spellUuidForApply = String(params.itemCast?.spellUuid ?? spellDoc.uuid ?? spellDoc._stats?.compendiumSource ?? '');
            for (const rec of receivers) {
              if (spellUuidForApply) {
                const res = await this.#run(rec, {
                  type: 'applyEffect',
                  uuid: spellUuidForApply,
                  originId: caster.id,
                  rank: effectiveRank,
                  spellId: spellDoc.id ?? null,
                });
                if (res && typeof res === 'object' && 'note' in res && res.note) notes.push(String(res.note));
              } else if (mech.directEffects.tempHp) {
                const amount = evalRankExpr(mech.directEffects.tempHp.formula, effectiveRank, mech.baseRank);
                const curTemp = Math.max(0, Number(rec.system?.attributes?.hp?.temp ?? 0) || 0);
                if (amount > curTemp) {
                  await rec.update({ 'system.attributes.hp.temp': amount });
                  notes.push(`${rec.name}: +${amount} врем. ОЗ`);
                }
              }
            }
            if (mech.directEffects.tempHp && mech.directEffects.tempHp.target === 'self' && !receivers.includes(caster)) {
              const amount = evalRankExpr(mech.directEffects.tempHp.formula, effectiveRank, mech.baseRank);
              const curTemp = Math.max(0, Number(caster.system?.attributes?.hp?.temp ?? 0) || 0);
              if (amount > curTemp) {
                await caster.update({ 'system.attributes.hp.temp': amount });
                notes.push(`${caster.name}: +${amount} врем. ОЗ`);
              }
            }
            notes.push(`Эффект наложен: ${receivers.map((r: Any) => r.name).join(', ')}`);
          }

          if (!notes.length && !mech.tabletopHint) {
            notes.push('Примените описание заклинания за столом. Автоматических изменений на листе нет.');
          }
          // 5. Поддержание / расширяемая аура
          if (mech.sustained || mech.expandingAura) {
            await this.#registerSpellSustained(caster, spellDoc, effectiveRank, null, { createAuraIfMissing: true, itemCast: params.itemCast, preserveLinks: true });
          }

          await this.#captureAndResetOneShotToggles(caster, 'spell');
        });

        return {
          ok: true,
          notes,
          ...(mech.tabletopHint ? { tabletopHint: mech.tabletopHint.text } : {}),
          undo,
        };
      } catch (error) {
        const rollback = (error as { undo?: UndoRecord }).undo;
        if (rollback) await this.#restore(rollback);
        const msg = (error as Error).message;
        if (msg === 'Наложение эффекта отменено') {
          return { ok: false, cancelled: true, notes: [], undo: null };
        }
        return { ok: false, error: msg, notes: [], undo: null };
      }
    });
  }

  /** Возвращает активное описание повторяющегося тика для поддерживаемого заклинания кастера (если оно есть). */
  getSustainedRecurringItems(casterId: string, spellId: string): NonNullable<TurnItem['action']>[] {
    const caster = this.#actors().get(casterId);
    if (!caster) return [];
    const entry = readSustained(caster).find((s) => s.spellId === spellId);
    if (entry?.recurring?.trigger !== 'on-sustain' || (entry.recurring.kind !== 'healing' && entry.recurring.kind !== 'damage')) return [];
    const rec = entry.recurring;
    const out: NonNullable<TurnItem['action']>[] = [];
    for (const tid of rec.targetIds) {
      const tActor = this.#actors().get(tid);
      if (!tActor) continue;
      if (tActor.type === 'npc' && rec.kind === 'damage' && Number(tActor.system?.attributes?.hp?.value ?? 0) <= 0 && !isRegenerationActive(tActor)) continue;
      const linkedForTarget = (rec.linkedTargetEffects ?? []).filter((le) => le.actorId === tid);
      if (linkedForTarget.length && linkedForTarget.every((le) => !tActor.items.has(le.effectId))) continue;
      out.push({
        type: 'recurring-tick',
        casterId: caster.id,
        casterName: caster.name,
        targetId: tid,
        targetName: tActor.name,
        spellId: entry.spellId,
        spellName: entry.name,
        kind: rec.kind,
        formula: rec.formula,
        damageType: rec.damageType ?? null,
        doubled: Boolean(rec.doubled),
      });
    }
    return out;
  }

  /** Применяет состояния, эффекты и продолжительный урон после спасброска заклинания к каждой цели. */
  async applySpellSaveOutcomes(
    casterId: string,
    spellId: string,
    castRank: number,
    entries: { targetId: string; outcome: SaveOutcomeKey }[],
    opts: { overlayId?: string | null; variantId?: string | null } = {},
  ): Promise<{ ok: boolean; notes: string[]; undo: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const origin = this.#actor(casterId);
        const spell = origin.items.get(spellId);
        if (!spell || spell.type !== 'spell') return { ok: true, notes: [], undo: null };
        const effectiveRank = Math.max(1, Math.trunc(Number(castRank || spell.rank || spell.baseRank || 1) || 1));
        const spec = resolvedSaveOutcomes(spell, effectiveRank, opts);
        const hasAnyOutcome = Object.values(spec.outcomes).some(
          (tier) => tier && (tier.conditions.length > 0 || tier.effectUuids.length > 0 || tier.persistent.length > 0),
        );
        const shouldTrackSustain = spec.sustained || Boolean(detectExpandingAuraSpell(spell));
        if (!hasAnyOutcome && !shouldTrackSustain) return { ok: true, notes: [], undo: null };
        const notes: string[] = [];
        const { undo } = await this.#tracked(async () => {
          for (const entry of entries) {
            const target = this.#actors().get(entry.targetId);
            if (!target) continue;
            const tier = spec.outcomes[entry.outcome];
            if (!tier || (!tier.conditions.length && !tier.effectUuids.length && !tier.persistent.length)) continue;
            const applied = await applySpellSaveTier(target, origin, spell, effectiveRank, tier, spec.sustained);
            if (applied.length) {
              notes.push(`${target.name}: ${applied.join(', ')}`);
            }
          }
          await this.#registerSpellSustained(origin, spell, effectiveRank, null, { createAuraIfMissing: true });
          await this.#captureAndResetOneShotToggles(origin, 'spell');
        });
        return { ok: true, notes, undo };
      } catch (error) {
        return { ok: false, notes: [], undo: null, error: (error as Error).message };
      }
    });
  }

  /** Вычисляет длительность поддерживаемого заклинания в раундах (null — без жёсткого лимита). */
  #spellSustainedDurationRounds(spell: Any): number | null {
    const raw = String(spell?.system?.duration?.value ?? '').trim().toLowerCase();
    if (!raw) return null;
    const m = /(\d+)\s*(round|раунд|min|мин|hour|час)/i.exec(raw);
    if (!m) return null;
    const val = Math.max(1, Number(m[1]));
    const u = m[2]!.toLowerCase();
    if (u.startsWith('round') || u.startsWith('раунд')) return val;
    if (u.startsWith('min') || u.startsWith('мин')) return val * 10;
    if (u.startsWith('hour') || u.startsWith('час')) return val * 600;
    return null;
  }

  /** Регистрирует поддерживаемое заклинание или расширяемую ауру и при необходимости вешает ауру кастера. */
  async #registerSpellSustained(
    actor: Any,
    spell: Any,
    rank: number,
    linkedEffectId: string | null = null,
    opts: { createAuraIfMissing?: boolean; preserveLinks?: boolean; itemCast?: ItemCastContext | null; targetId?: string; dc?: number | null } = {},
  ): Promise<void> {
    if (!actor || !spell) return;
    const isSustained = Boolean(spell.system?.duration?.sustained);
    const expandSpec = detectExpandingAuraSpell(spell);
    if (!isSustained && !expandSpec) return;

    const slug = String(spell.slug ?? spell.system?.slug ?? '').toLowerCase() || null;
    const rounds = this.#spellSustainedDurationRounds(spell);
    let effId = linkedEffectId;

    // Если это расширяемая аура (напр. Благословение / Благодарение / Защитные чары) и эффект-аура ещё не висит —
    // для дружественных аур при касте сразу вешаем ауру на кастера, чтобы кнопка «Поддержать» сразу работала на карте.
    if (expandSpec && !effId) {
      const existingEff = this.#findExpandingAuraEffect(actor, spell, slug, expandSpec.effectUuids ?? []);
      if (existingEff) {
        effId = String(existingEff.id);
      } else if (opts.createAuraIfMissing && expandSpec.effectUuids?.[0] && ['bless', 'benediction', 'protective-wards'].includes(slug ?? '')) {
        const doc = fromUuidSync(expandSpec.effectUuids[0]);
        if (doc && doc.documentName === 'Item' && doc.type === 'effect') {
          const source = structuredClone(doc.toObject());
          delete source._id;
          source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
          source.system = {
            ...(source.system ?? {}),
            level: { value: Math.max(1, Math.trunc(rank) || 1) },
            context: { origin: { actor: actor.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null },
          };
          const before = effectIds(actor);
          const created = await actor.createEmbeddedDocuments('Item', [source]);
          await replaceRepeatedEffects(actor, before);
          effId = created?.[0]?.id ? String(created[0].id) : null;
          await this.#settleAuras();
        }
      }
    }

    const stableSpellId = opts.itemCast?.spellUuid ?? (actor.items?.has?.(spell.id)
      ? String(spell.id) : String(spell._stats?.compendiumSource ?? spell.uuid ?? spell.id));
    const rec = resolveSpellMechanics(spell, rank).recurring.find((r) => r.trigger === 'on-sustain' && r.action === 'save');
    const current = readSustained(actor).find((s) => s.spellId === stableSpellId);
    await ensureSustainedSpell(
      actor,
      {
        spellId: stableSpellId,
        name: String(spell.name ?? 'Заклинание'),
        rank: Math.max(1, Math.trunc(rank) || 1),
        durationRounds: rounds,
        mode: isSustained ? 'mandatory' : 'optional',
        spellSlug: slug,
        linkedEffectId: effId,
        resetExisting: (!opts.preserveLinks && !opts.targetId) || current?.rank !== rank,
        ...(rec && rec.save ? { recurring: {
          kind: 'save' as const, trigger: 'on-sustain' as const, formula: rec.formula ?? '', save: rec.save,
          targetIds: opts.targetId ? [opts.targetId] : [],
          ...(opts.dc ? { dc: opts.dc } : {}),
          ...(opts.itemCast ? { itemCast: { ...opts.itemCast, alreadySpent: true } } : {}),
        } } : {}),
        expandAura: expandSpec
          ? {
              stepFeet: expandSpec.stepFeet,
              maxFeet: expandSpec.maxFeet,
              currentFeet: expandSpec.initialFeet,
              triggerSave: Boolean(expandSpec.triggerSave),
            }
          : null,
      },
      this.worldTime,
    );
  }

  #findExpandingAuraEffects(actor: Any, spell: Any | null, slug: string | null, expandEffectUuids: string[] = []): Any[] {
    const spellKey = spell ? String(spell.sourceId ?? spell.slug ?? spell.uuid) : null;
    const spellUuid = spell?.uuid ? String(spell.uuid) : null;
    const uuidSet = new Set(expandEffectUuids.filter(Boolean));
    const singularSlug = slug ? slug.replace(/s$/, '') : null;
    const matches: Any[] = [];
    for (const eff of actor.itemTypes?.effect ?? []) {
      const rules = Array.isArray(eff.system?.rules) ? eff.system.rules : [];
      const hasAura = rules.some((r: Any) => r?.key === 'Aura');
      if (!hasAura) continue;
      const src = String(eff._stats?.compendiumSource ?? eff.sourceId ?? eff.flags?.core?.sourceId ?? '');
      const originItem = String(eff.system?.context?.origin?.item ?? '');
      const eSlug = String(eff.slug ?? eff.system?.slug ?? '').toLowerCase();
      const matched =
        Boolean(spellKey && eff.flags?.lodge?.spellAura?.spell === spellKey) ||
        Boolean(src && uuidSet.has(src)) ||
        Boolean(spellUuid && originItem === spellUuid) ||
        Boolean(
          slug &&
            (eSlug === `spell-effect-${slug}` ||
              eSlug === `aura-${slug}` ||
              eSlug === `effect-${slug}` ||
              eSlug.endsWith(`-${slug}`) ||
              (singularSlug && (eSlug === `aura-${singularSlug}` || eSlug === `spell-effect-${singularSlug}` || eSlug === `effect-${singularSlug}`))),
        );
      if (matched) matches.push(eff);
    }
    return matches;
  }

  #findExpandingAuraEffect(actor: Any, spell: Any | null, slug: string | null, expandEffectUuids: string[] = []): Any | null {
    return this.#findExpandingAuraEffects(actor, spell, slug, expandEffectUuids)[0] ?? null;
  }

  async #sustainActiveSpell(
    actor: Any,
    command: Extract<EngineCommand, { type: 'sustainSpell' }>,
  ): Promise<{ note: string; sustainSavePrompt?: CommandResult['sustainSavePrompt'] }> {
    const existing = readSustained(actor).find((item) => item.spellId === command.spellId) ?? null;
    const spell = actor.items?.get?.(command.spellId) ?? (command.spellId.startsWith('Compendium.') ? fromUuidSync(command.spellId) : null);
    const slug = existing?.spellSlug ?? (spell ? String(spell.slug ?? spell.system?.slug ?? '').toLowerCase() : null);
    const expandSpec = existing?.expandAura ?? (spell ? (() => {
      const d = detectExpandingAuraSpell(spell);
      return d ? { stepFeet: d.stepFeet, maxFeet: d.maxFeet, currentFeet: d.initialFeet, triggerSave: Boolean(d.triggerSave) } : null;
    })() : null);

    if (!existing) {
      await ensureSustainedSpell(
        actor,
        {
          spellId: command.spellId,
          name: command.name,
          rank: command.rank ?? 1,
          durationRounds: command.durationRounds ?? (spell ? this.#spellSustainedDurationRounds(spell) : null),
          mode: spell && !spell.system?.duration?.sustained ? 'optional' : 'mandatory',
          spellSlug: slug,
          expandAura: expandSpec,
        },
        this.worldTime,
      );
    }

    let nextRadius: number | undefined;
    let newLinkedEffectId: string | undefined;
    let sustainSavePrompt: CommandResult['sustainSavePrompt'] = null;

    if (expandSpec) {
      const curFeet = expandSpec.currentFeet;
      const maxFeet = expandSpec.maxFeet;
      const targetFeet = maxFeet !== null ? Math.min(maxFeet, curFeet + expandSpec.stepFeet) : curFeet + expandSpec.stepFeet;
      if (targetFeet > curFeet) {
        nextRadius = targetFeet;
        const specFull = spell ? detectExpandingAuraSpell(spell) : null;
        const expandUuids = specFull?.effectUuids ?? [];
        const matchedAuras = this.#findExpandingAuraEffects(actor, spell, slug, expandUuids);
        let auraEff =
          (existing?.linkedEffectIds ?? []).map((id) => actor.items.get(id)).find((e: Any) => Boolean(e)) ??
          matchedAuras[0] ??
          null;
        // Схлопываем возможные старые дубли той же ауры, оставляя одну живую.
        if (auraEff && matchedAuras.length > 1) {
          const dupIds = matchedAuras.filter((e) => e.id !== auraEff.id).map((e) => String(e.id));
          if (dupIds.length) await actor.deleteEmbeddedDocuments('Item', dupIds);
        }

        if (!auraEff && spell) {
          if (expandSpec.triggerSave) {
            const key = String(spell.sourceId ?? spell.slug ?? spell.uuid);
            const parsedDur = parseSpellEffectDuration(spell.system?.duration);
            const created = await actor.createEmbeddedDocuments('Item', [
              {
                type: 'effect',
                name: `Аура: ${command.name}`,
                img: spell.img,
                system: {
                  description: { value: `<p>Аура «${command.name}» вокруг заклинателя, радиус ${curFeet} фт.</p>` },
                  level: { value: Math.max(1, Math.trunc(command.rank ?? Number(spell.rank ?? 1)) || 1) },
                  duration: parsedDur
                    ? { ...parsedDur.duration, expiry: 'turn-start', sustained: Boolean(parsedDur.sustained) }
                    : { value: 1, unit: 'minutes', expiry: 'turn-start', sustained: false },
                  tokenIcon: { show: false },
                  rules: [{ key: 'Aura', slug: `lodge-${String(slug ?? 'spell')}`, radius: curFeet, effects: [] }],
                  context: { origin: { actor: actor.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] }, target: null, roll: null },
                },
                flags: { lodge: { spellAura: { spell: key } } },
              },
            ]);
            auraEff = created?.[0] ?? null;
            if (auraEff?.id) newLinkedEffectId = String(auraEff.id);
          } else {
            const effUuid = specFull?.effectUuids?.[0];
            const doc = effUuid ? fromUuidSync(effUuid) : null;
            if (doc && doc.documentName === 'Item' && doc.type === 'effect') {
              const areaKind = spellAreaKind(spell, doc);
              if (areaKind.kind === 'aura' && areaKind.side !== 'self') {
                await this.#spellAura(actor, spell, doc, command.rank ?? Number(spell.rank ?? 1), areaKind.side);
                auraEff = this.#findExpandingAuraEffect(actor, spell, slug, expandUuids);
              } else {
                const source = structuredClone(doc.toObject());
                delete source._id;
                source._stats = { ...(source._stats ?? {}), compendiumSource: doc.uuid };
                source.system = {
                  ...(source.system ?? {}),
                  level: { value: Math.max(1, Math.trunc(command.rank ?? Number(spell.rank ?? 1)) || 1) },
                  context: { origin: { actor: actor.uuid, token: null, item: spell.uuid, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: null }, roll: null },
                };
                const created = await actor.createEmbeddedDocuments('Item', [source]);
                auraEff = created?.[0] ?? null;
              }
              if (auraEff?.id) newLinkedEffectId = String(auraEff.id);
            }
          }
        }

        if (auraEff) {
          const badge = auraEff.system?.badge;
          if (badge && badge.type === 'counter') {
            const nextVal = Math.max(1, Math.trunc(Number(badge.value ?? 1)) + 1);
            await auraEff.update({ 'system.badge.value': nextVal });
          } else {
            const rules: Any[] = Array.isArray(auraEff.system?.rules) ? structuredClone(auraEff.system.rules) : [];
            let updatedRule = false;
            for (const rule of rules) {
              if (rule?.key === 'Aura') {
                rule.radius = targetFeet;
                updatedRule = true;
              }
            }
            if (updatedRule) {
              await auraEff.update({
                'system.rules': rules,
                ...(auraEff.flags?.lodge?.spellAura
                  ? { 'system.description.value': `<p>Аура «${command.name}» вокруг заклинателя, радиус ${targetFeet} фт.</p>` }
                  : {}),
              });
            }
          }
          if (canvasState.scene) {
            canvasState.scene.reset();
          }
          await this.#settleAuras();
        }

        // Для «Проклятия» / «Злословия» / «Фонаря жнеца» находим врагов в новой зоне без дебаффа этого заклинания.
        if (expandSpec.triggerSave && spell && canvasState.scene) {
          const casterToken = canvasState.scene.tokens.contents.find((t: Any) => t.actorId === actor.id);
          if (casterToken) {
            const cx = Number(casterToken.x) + (Number(casterToken.width) || 1) * GRID * 0.5;
            const cy = Number(casterToken.y) + (Number(casterToken.height) || 1) * GRID * 0.5;
            const debuffSlug = slug ? `spell-effect-${slug}` : '';
            const enemyIds: string[] = [];
            for (const t of canvasState.scene.tokens.contents) {
              const target = t.actor;
              if (!target || target.id === actor.id || target.isDead) continue;
              if (actor.alliance && target.alliance === actor.alliance) continue;
              if (!target.alliance && target.type === 'character') continue;
              const alreadyAffected = (target.itemTypes?.effect ?? []).some(
                (e: Any) =>
                  (debuffSlug && String(e.slug ?? '').toLowerCase() === debuffSlug) ||
                  (e.system?.context?.origin?.item && e.system.context.origin.item === spell.uuid),
              );
              if (alreadyAffected) continue;
              const tx = Number(t.x) + (Number(t.width) || 1) * GRID * 0.5;
              const ty = Number(t.y) + (Number(t.height) || 1) * GRID * 0.5;
              const distFeet = (Math.hypot(tx - cx, ty - cy) / GRID) * 5;
              if (distFeet <= targetFeet + 2.5) {
                enemyIds.push(String(target.id));
              }
            }
            if (enemyIds.length > 0) {
              const entry = spell.spellcasting ?? actor.spellcasting?.contents?.find((e: Any) => e.id === spell.system?.location?.value);
              const dc = Number(entry?.statistic?.dc?.value ?? actor.classDC?.dc?.value ?? 15) || 15;
              const stat = (['fortitude', 'reflex', 'will'].includes(String(spell.system?.defense?.save?.statistic ?? ''))
                ? String(spell.system.defense.save.statistic)
                : 'will') as 'fortitude' | 'reflex' | 'will';
              sustainSavePrompt = {
                spellId: String(spell.id),
                title: String(spell.name ?? command.name),
                statistic: stat,
                dc,
                basic: Boolean(spell.system?.defense?.save?.basic),
                targetIds: enemyIds,
              };
            }
          }
        }
      }
    }

    await markSustainedThisTurn(actor, command.spellId, {
      ...(nextRadius !== undefined ? { newRadius: nextRadius } : {}),
      ...(newLinkedEffectId ? { linkedEffectId: newLinkedEffectId } : {}),
    });

    const extraNotes: string[] = [];
    const onSustainRec = existing?.recurring?.trigger === 'on-sustain' ? existing.recurring : null;
    if (onSustainRec) {
      if (onSustainRec.kind === 'save' && onSustainRec.save && existing) {
        const dc = onSustainRec.dc ?? onSustainRec.itemCast?.dcOverride ?? spell?.spellcasting?.statistic?.dc?.value ?? actor.classDC?.dc?.value;
        sustainSavePrompt = {
          spellId: command.spellId, title: existing.name, rank: existing.rank, hasDamage: Boolean(onSustainRec.formula),
          statistic: onSustainRec.save.statistic, basic: onSustainRec.save.basic, dc: Number(dc ?? 0),
          targetIds: onSustainRec.targetIds.filter((id) => this.#actors().has(id)),
          ...(onSustainRec.itemCast ? { itemCast: onSustainRec.itemCast } : {}),
        };
      } else if (onSustainRec.kind === 'temp-hp') {
        const gain = evalRankExpr(onSustainRec.formula, command.rank ?? existing?.rank ?? 1, 1);
        for (const tid of onSustainRec.targetIds) {
          const tActor = this.#actors().get(tid);
          if (!tActor) continue;
          const curTemp = Math.max(0, Number(tActor.system?.attributes?.hp?.temp ?? 0) || 0);
          if (gain > curTemp) {
            await tActor.update({ 'system.attributes.hp.temp': gain });
            extraNotes.push(`${tActor.name}: +${gain} врем. ОЗ`);
          }
        }
      } else if (onSustainRec.kind === 'reminder') {
        if (onSustainRec.note) extraNotes.push(onSustainRec.note);
      } else if (onSustainRec.kind === 'healing' || onSustainRec.kind === 'damage') {
        extraNotes.push(`${onSustainRec.kind === 'healing' ? 'лечение' : 'урон'} ${onSustainRec.formula}`);
      }
    }

    const baseNote =
      nextRadius !== undefined && expandSpec
        ? `«${command.name}»: поддержано · радиус ауры ${expandSpec.currentFeet} → ${nextRadius} фт`
        : `«${command.name}»: поддержано (1 действ.)`;
    const note = extraNotes.length ? `${baseNote} · ${extraNotes.join('; ')}` : baseNote;
    return { note, ...(sustainSavePrompt ? { sustainSavePrompt } : {}) };
  }

  /** Список активных эффектов и недугов цели, которым можно противодействовать. */
  counteractTargets(actorId: string): CounteractTargetEntry[] {
    const actor = this.#actors().get(actorId);
    if (!actor) return [];
    return counteractTargetsOf(actor, this.#actors().contents);
  }

  /** Превью проверки Противодействия (модификатор, ранг противодействия, КС и ранг выбранного эффекта). */
  previewCounteract(
    casterId: string,
    req: CounteractRequest,
  ): {
    title: string;
    statisticLabel: string;
    modifier: number;
    counteractRank: number;
    dc: number | null;
    targetRank: number | null;
    targetName: string | null;
    canSpendSlot: boolean;
  } {
    const caster = this.#actor(casterId);
    let mod = 0;
    let statLabel = 'Проверка противодействия';
    let counteractRank = Math.max(1, Math.trunc(Number(req.rank ?? 1) || 1));
    let canSpendSlot = false;

    const spell = req.itemCast
      ? resolveSpellForRequest(caster, { spellId: req.spellId ?? '', rank: req.rank ?? req.itemCast.rank, itemCast: req.itemCast })
      : (req.spellId ? caster.items.get(req.spellId) : null);
    if (spell && spell.type === 'spell') {
      if (req.itemCast) {
        const item = caster.items.get(req.itemCast.itemId) ?? null;
        const stats = resolveItemSpellStats(caster, item, String(item?.system?.description?.value ?? ''), spell, req.itemCast.kind);
        mod = typeof req.itemCast.attackOverride === 'number' ? req.itemCast.attackOverride : stats.attack;
        statLabel = `Предмет (${item?.name ?? spell.name})`;
        counteractRank = Math.max(1, Math.trunc(Number(req.rank ?? req.itemCast.rank ?? spell.rank ?? 1) || 1));
        canSpendSlot = req.itemCast.kind === 'spellheart' ? !Boolean(spell.isCantrip) : true;
      } else {
        const entry = caster.spellcasting?.contents?.find((e: Any) => e.id === (req.entryId || spell.system?.location?.value)) ?? caster.spellcasting?.contents?.[0];
        const checkMod = Number(entry?.statistic?.check?.mod ?? entry?.statistic?.mod ?? 0);
        mod = Number.isFinite(checkMod) ? checkMod : 0;
        statLabel = `Колдовство (${entry?.name ?? spell.name})`;
        counteractRank = Math.max(1, Math.trunc(Number(req.rank ?? spell.rank ?? spell.baseRank ?? 1) || 1));
        canSpendSlot = Boolean(entry && !spell.isCantrip);
      }
    } else if (typeof req.fixedMod === 'number' && Number.isFinite(req.fixedMod)) {
      mod = Math.trunc(req.fixedMod);
      statLabel = `Противодействие (${mod >= 0 ? `+${mod}` : mod})`;
      if (req.rankSpec && /^\d+$/.test(req.rankSpec)) counteractRank = Math.max(1, Number(req.rankSpec));
      else counteractRank = Math.max(1, Math.ceil((Number(caster.level) || 1) / 2));
    } else if (req.statistic) {
      const s = req.statistic.toLowerCase();
      if (['arcane', 'divine', 'occult', 'primal'].includes(s)) {
        const entry = caster.spellcasting?.contents?.find((e: Any) => e.tradition === s) ?? caster.spellcasting?.contents?.[0];
        mod = Number(entry?.statistic?.check?.mod ?? 0) || 0;
        statLabel = `Колдовство (${s})`;
      } else {
        const statObj = caster.getStatistic?.(s) ?? caster.skills?.[s];
        mod = Number(statObj?.check?.mod ?? statObj?.mod ?? 0) || 0;
        statLabel = String(statObj?.label ?? s);
      }
      if (req.rankSpec === 'actor-rank-floor') {
        counteractRank = Math.max(1, Math.floor((Number(caster.level) || 1) / 2));
      } else if (req.rankSpec && /^\d+$/.test(req.rankSpec)) {
        counteractRank = Math.max(1, Number(req.rankSpec));
      } else {
        counteractRank = Math.max(1, Math.ceil((Number(caster.level) || 1) / 2));
      }
    } else {
      const entry = caster.spellcasting?.contents?.[0];
      if (entry) {
        mod = Number(entry.statistic?.check?.mod ?? 0) || 0;
        statLabel = `Колдовство (${entry.name})`;
      }
      counteractRank = Math.max(1, Math.ceil((Number(caster.level) || 1) / 2));
    }

    let dc: number | null = typeof req.manualDc === 'number' && Number.isFinite(req.manualDc) && req.manualDc > 0 ? Math.trunc(req.manualDc) : null;
    let targetRank: number | null = null;
    let targetName: string | null = null;

    if (req.targetActorId && req.targetEffect) {
      const list = this.counteractTargets(req.targetActorId);
      const found = list.find((t) => t.kind === req.targetEffect!.kind && t.id === req.targetEffect!.id);
      if (found) {
        if (dc === null && found.dc !== null) dc = found.dc;
        targetRank = found.rank;
        targetName = found.name;
      }
    }

    return { title: req.title, statisticLabel: statLabel, modifier: mod, counteractRank, dc, targetRank, targetName, canSpendSlot };
  }

  /** Выполняет проверку Противодействия (с тратой ячейки, броском d20, расчётом макс. ранга и автоснятием эффекта/недуга при успехе). */
  performCounteract(
    casterId: string,
    req: CounteractRequest,
    options: { interactive?: boolean; input?: RollInput | null; skipFlatChecks?: boolean } = {},
  ): Promise<{
    ok: boolean;
    cancelled?: boolean;
    result?: RollResult;
    counteract?: CounteractResult;
    removedTarget?: string | null;
    secretDc?: boolean;
    flatCheckFailed?: FlatCheckOutcome | null;
    flatCheckRemaining?: FlatCheckPrompt[];
    undo?: UndoRecord | null;
    error?: string;
  }> {
    return this.#serial(async () => {
      try {
        const caster = this.#actor(casterId);
        const previewInfo = this.previewCounteract(casterId, req);
        let input: RollInput | null = options.input ?? null;
        if (!input && options.interactive !== false && this.#host.askRoll) {
          const rp: RollPreview = {
            kind: 'check',
            actorId: caster.id,
            title: `Противодействие: ${req.title}`,
            modifiers: [{ slug: 'counteract-base', label: previewInfo.statisticLabel, value: previewInfo.modifier, type: 'untyped', enabled: true, itemId: null }],
            total: previewInfo.modifier,
            formula: null,
            dc: previewInfo.dc,
            dcLabel: previewInfo.targetName ? `КС (${previewInfo.targetName})` : null,
            target: req.targetActorId && this.#actors().has(req.targetActorId)
              ? { id: req.targetActorId, name: this.#actor(req.targetActorId).name }
              : null,
            rollTwice: false,
            dice: [{ number: 1, faces: 20, label: null }],
          };
          input = await this.#host.askRoll(rp);
          if (input === null) return { ok: false, cancelled: true, undo: null };
        }
        const effectiveInput = input ?? {};
        if (!options.skipFlatChecks && !effectiveInput.skipFlatChecks && (req.spellId || req.itemCast)) {
          const spellDoc = req.itemCast
            ? resolveSpellForRequest(caster, { spellId: req.spellId ?? '', rank: req.rank ?? req.itemCast.rank, itemCast: req.itemCast })
            : (req.spellId ? caster.items.get(req.spellId) : null);
          const spellTraits: string[] = Array.isArray(spellDoc?.system?.traits?.value) ? spellDoc.system.traits.value : [];
          const fcPrompts = detectFlatChecks(caster, {
            kind: 'spell-cast',
            isSpellCast: true,
            traits: spellTraits,
            targets: [],
          });
          if (fcPrompts.length) {
            const fcRes = evaluateFlatChecks(fcPrompts, effectiveInput.flatChecks);
            if (fcRes.casterFailed) {
              const failedRes = makeFlatCheckFailedResult(
                caster,
                `Противодействие: ${req.title}`,
                fcRes.casterFailed,
                fcRes.outcomes,
                true,
                req.targetActorId && this.#actors().has(req.targetActorId)
                  ? { id: req.targetActorId, name: this.#actor(req.targetActorId).name }
                  : null,
              );
              return {
                ok: true,
                result: failedRes,
                flatCheckFailed: fcRes.casterFailed,
                flatCheckRemaining: fcRes.remainingAfterCasterFail,
                undo: null,
              };
            }
          }
        }
        const effectiveDc =
          typeof effectiveInput.dc === 'number' && Number.isFinite(effectiveInput.dc) && effectiveInput.dc > 0
            ? Math.trunc(effectiveInput.dc)
            : previewInfo.dc;

        const { value, undo } = await this.#tracked(async () => {
          if (req.spendSlot && req.itemCast && !req.itemCast.alreadySpent) {
            if (req.itemCast.kind === 'activation') {
              await activateActorItem(
                caster,
                req.itemCast.itemId,
                req.itemCast.activationId ?? null,
                this.worldTime,
                async () => null,
                caster,
              );
            } else {
              await castFromItem(caster, req.itemCast.itemId, req.itemCast.rank, false, {
                spellUuid: req.itemCast.spellUuid,
                staffPayMode: req.itemCast.staffPayMode,
                spontaneousEntryId: req.itemCast.spontaneousEntryId ?? null,
              });
              const shItem = caster.items.get(req.itemCast.itemId);
              if (shItem && isSpellheart(shItem)) {
                const sDoc = fromUuidSync(req.itemCast.spellUuid);
                await applySpellheartCastEffects(caster, shItem, sDoc);
              }
            }
          } else if (req.spendSlot && req.spellId && req.entryId) {
            const spell = caster.items.get(req.spellId);
            if (spell && !spell.isCantrip) {
              await castSpell(caster, req.entryId, req.spellId, req.rank ?? previewInfo.counteractRank, req.slot ?? null);
            }
          }

          const { die, dice } = this.#rollFlatD20(effectiveInput);
          const extraMods = (effectiveInput.extra ?? []).filter((e) => typeof e.value === 'number' && Number.isFinite(e.value) && Math.trunc(e.value) !== 0);
          const customBonus = extraMods.reduce((sum, e) => sum + Math.trunc(e.value), 0);
          const totalModifier = previewInfo.modifier + customBonus;
          const total = die + totalModifier;

          let outcome: SaveOutcomeKey | null = null;
          let outcomeLabel: string | null = null;
          let counteractRes: CounteractResult | null = null;
          let removedTarget: string | null = null;

          if (effectiveDc !== null) {
            const diff = total - effectiveDc;
            let idx = diff >= 10 ? 3 : diff >= 0 ? 2 : diff >= -9 ? 1 : 0;
            if (die === 20) idx = Math.min(3, idx + 1);
            else if (die === 1) idx = Math.max(0, idx - 1);
            const order: SaveOutcomeKey[] = ['criticalFailure', 'failure', 'success', 'criticalSuccess'];
            const labels: Record<SaveOutcomeKey, string> = {
              criticalFailure: 'Критический провал',
              failure: 'Провал',
              success: 'Успех',
              criticalSuccess: 'Критический успех',
            };
            outcome = order[idx]!;
            outcomeLabel = labels[outcome];
            counteractRes = evaluateCounteract(previewInfo.counteractRank, outcome, previewInfo.targetRank);

            if (counteractRes.succeeded === true && req.targetActorId && req.targetEffect && this.#actors().has(req.targetActorId)) {
              const targetActor = this.#actor(req.targetActorId);
              if (req.targetEffect.kind === 'effect') {
                const eff = targetActor.items.get(req.targetEffect.id);
                if (eff) {
                  const effName = String(eff.name ?? 'Эффект');
                  await targetActor.deleteEmbeddedDocuments('Item', [eff.id]);
                  await this.#settleAuras();
                  removedTarget = effName;
                }
              } else if (req.targetEffect.kind === 'affliction') {
                const removed = await removeAffliction(targetActor, req.targetEffect.id);
                if (removed) removedTarget = removed.name;
              }
            }
          } else {
            const succRank = previewInfo.counteractRank + 1;
            const critRank = previewInfo.counteractRank + 3;
            counteractRes = {
              counteractRank: previewInfo.counteractRank,
              maxRank: null,
              succeeded: null,
              summary: `Противодействие (ранг ${previewInfo.counteractRank}): успех рассеит до ${succRank}-го ранга, крит. успех — до ${critRank}-го`,
            };
          }

          const notes: { title: string; text: string }[] = [{ title: 'Противодействие', text: counteractRes.summary }];
          if (removedTarget) {
            notes.push({ title: 'Снято', text: `${removedTarget} снято с цели` });
          }

          const rollResult: CheckResult = {
            kind: 'check',
            type: 'skill-check',
            messageId: null,
            actorId: caster.id,
            actorName: caster.name,
            title: `Противодействие: ${req.title}`,
            total,
            formula: dice.length > 1 ? `2d20${effectiveInput.rollTwice === 'keep-higher' ? 'kh' : 'kl'}` : '1d20',
            die,
            dice,
            totalModifier,
            modifiers: [
              { slug: 'counteract-base', label: previewInfo.statisticLabel, value: previewInfo.modifier, type: 'untyped', enabled: true, itemId: null },
              ...extraMods.map((e, idx) => ({
                slug: `extra-${idx}`,
                label: e.label || 'Поправка',
                value: Math.trunc(e.value),
                type: e.type || 'untyped',
                enabled: true,
                itemId: null,
              })),
            ],
            dc: effectiveDc !== null ? { value: effectiveDc, label: previewInfo.targetName ?? 'Противодействие' } : null,
            target: req.targetActorId && this.#actors().has(req.targetActorId)
              ? { id: req.targetActorId, name: this.#actor(req.targetActorId).name }
              : null,
            outcome,
            unadjustedOutcome: outcome,
            outcomeLabel,
            notes,
            traits: [],
            strike: null,
          };

          return {
            result: rollResult,
            counteract: counteractRes,
            removedTarget,
            secretDc: Boolean(req.targetEffect),
          };
        });

        return { ok: true, undo, ...value };
      } catch (error) {
        return { ok: false, error: (error as Error).message, undo: (error as Any).undo ?? null };
      }
    });
  }

  /** Применяет последствия спасброска активации предмета (состояния/эффекты по степени успеха) к каждой цели. */
  async applyItemActivationSaveOutcomes(
    originId: string,
    itemId: string,
    activationId: string,
    entries: { targetId: string; outcome: SaveOutcomeKey }[],
  ): Promise<{ ok: boolean; notes: string[]; undo: UndoRecord | null; error?: string }> {
    return this.#serial(async () => {
      try {
        const origin = this.#actor(originId);
        const item = origin.items.get(itemId);
        if (!item) return { ok: true, notes: [], undo: null };
        const raw = findRawActivation(item, activationId);
        const saveSpec: ActivationSaveSpec | null = raw?.save ?? null;
        if (!saveSpec) return { ok: true, notes: [], undo: null };
        const notes: string[] = [];
        const { undo } = await this.#tracked(async () => {
          for (const entry of entries) {
            const target = this.#actors().get(entry.targetId);
            if (!target) continue;
            const tier = saveSpec.outcomes[entry.outcome];
            if (!tier || (!tier.conditions.length && !tier.effectUuids.length)) continue;
            const applied = await applyActivationSaveTier(target, origin, item, tier);
            if (applied.length) {
              notes.push(`${target.name}: ${applied.join(', ')}`);
            }
          }
        });
        return { ok: true, notes, undo };
      } catch (error) {
        return { ok: false, notes: [], undo: null, error: (error as Error).message };
      }
    });
  }

  /** Система «открыла окно». Если это вопрос с вариантами — задаём его через экран Ложи. */
  async #onWindow(app: Any): Promise<void> {
    // Проверяем строго: у окон-пустышек «есть» любое свойство, но списком оно не будет.
    if (Array.isArray(app?.check?.modifiers) && typeof app.resolve === 'function') return this.#onRollWindow(app, 'check');
    if (Array.isArray(app?.formulaData?.modifiers) && Array.isArray(app.formulaData.dice)) return this.#onRollWindow(app, 'damage');
    if (!Array.isArray(app?.choices) || typeof app.prompt !== 'string') return;
    const choices: Any[] = app.choices;
    let answer: number | null = null;
    try {
      if (this.#answer) {
        // Окно ждёт ответа через close, а его обработчик появляется сразу после открытия: сначала пауза.
        await new Promise((resolve) => setTimeout(resolve, 0));
        answer = this.#answer(
          String(app.prompt ?? ''),
          app.item?.name ?? null,
          choices.map((choice) => ({ label: String(choice.label ?? choice.value ?? ''), value: choice.value })),
          typeof app.item?.slug === 'string' ? app.item.slug : null,
        );
      } else if (this.#host.ask) {
        answer = await this.#host.ask({
          title: String(app.options?.window?.title ?? app.item?.name ?? ''),
          prompt: app.prompt,
          item: app.item?.name ?? null,
          choices: choices.map((choice) => ({ label: String(choice.label ?? choice.value ?? ''), img: typeof choice.img === 'string' ? choice.img : null, uuid: choiceUuid(choice.value) })),
          allowNone: Boolean(app.allowNoSelection),
        });
      }
    } catch (error) {
      Hooks.onError('Engine.ask', error);
    }
    app.selection = answer === null || answer === undefined ? null : (choices[answer] ?? null);
    if (!app.selection && !app.allowNoSelection && choices.length > 0) {
      this.#choiceCancelled = true;
    }
    await app.close();
  }
}

export type { ActionUse, ActorSummary, ActivationUseResult, AppliedDamage, ApplyDamageRequest, BasicActionRequest, BasicActionView, EncounterBrief, EncounterCommand, EncounterView, ItemActivationView, RollInput, RollPreview, RollRequest, RollResponse, SheetView, TurnItem, TurnReport, UndoRecord };

/**
 * Запись библиотеки за вариантом вопроса правил: у школы волшебника, учения жреца, ордена
 * друида, божества значение — ссылка на запись, по ней показывается описание. Навык, тип урона — без записи.
 */
function choiceUuid(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('Compendium.')) return null;
  const document = G.fromUuidSync?.(value);
  return document ? value : null;
}

/** Длительность ISO 8601 («PT1H», «PT10M», «P1W») в секундах; 0 — не длительность. */
export function isoSeconds(text: string): number {
  const value = text.trim();
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match || value === 'P' || value === 'PT') return 0;
  const [w, d, h, m, sec] = match.slice(1).map((part) => Number(part ?? 0) || 0) as [number, number, number, number, number];
  return w * 604800 + d * 86400 + h * 3600 + m * 60 + sec;
}

function plainText(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

/** КС проверки восстановления «При смерти»: 10 (или как поменяли черты) + значение «При смерти». */
function dyingDc(actor: Any): number {
  const base = Number(actor.attributes?.dying?.recoveryDC ?? actor.system?.attributes?.dying?.recoveryDC ?? 10) || 10;
  return base + Number(actor.getCondition?.('dying')?.value ?? 0);
}

/** Руны и материал вещи — русскими подписями для карточки (их таблицы система держит внутри, см. build-pf2e.mjs). */
/** Монеты в медных: 1 пм = 10 зм = 100 см = 1000 мм. */
export function coinCopper(coins: CoinSet | Record<string, unknown>): number {
  const n = (key: string): number => Math.max(0, Number((coins as Record<string, unknown>)[key] ?? 0) || 0);
  return n('pp') * 1000 + n('gp') * 100 + n('sp') * 10 + n('cp');
}

/** Вещь для чужих рук: без хозяйской раскладки (в руках, в сумке, вложена), столько-то штук. */
function looseCopy(source: Json, quantity: number): Json {
  const data = structuredClone(source) as Any;
  delete data._id;
  data.system ??= {};
  data.system.quantity = quantity;
  data.system.containerId = null;
  data.system.equipped = { carryType: 'worn', handsHeld: 0, invested: data.system.equipped?.invested === undefined ? undefined : false };
  if (data.system.equipped.invested === undefined) delete data.system.equipped.invested;
  return data;
}

function physicalCardFacts(item: Any): { runes: string[]; material: string | null; materialType: string | null; materialGrade: string | null } {
  const G = globalThis as Any;
  const t = (key: unknown): string => (typeof key === 'string' && key ? String(G.game?.i18n?.localize?.(key) ?? key) : '');
  let runes: string[] = [];
  try {
    runes = (G.__PF2E_EXTRA__?.getRuneValuationData?.(item) ?? []).map((rune: Any) => t(rune?.name)).filter(Boolean);
  } catch {
    runes = [];
  }
  const material = item.system?.material ?? {};
  const type = material.type ? t(G.CONFIG?.PF2E?.preciousMaterials?.[material.type] ?? material.type) : '';
  const grade = material.grade ? t(G.CONFIG?.PF2E?.preciousMaterialGrades?.[material.grade] ?? material.grade) : '';
  return { runes, material: type ? (grade ? `${type} (${grade.toLowerCase()})` : type) : null, materialType: material.type || null, materialGrade: material.grade || null };
}

const NPC_PLACEHOLDER_RE = /(?:^|[^\d])0\s*(?:фут|фт|feet|ft)|dc:\s*(?:0\b|[\|\]])/i;

/**
 * Автопочинка уже сохранённых NPC/ловушек, если в их способностях остались старые заглушки перевода
 * («0 футов», «dc:», «dc:0») или ауры с нулевым радиусом при известном радиусе в тексте/библиотеке.
 */
function repairNpcPlaceholdersInSource(source: Json): Json {
  if ((source?.['type'] !== 'npc' && source?.['type'] !== 'hazard') || !Array.isArray(source['items'])) return source;
  const items = source['items'] as Json[];
  const needsRepair = items.some((item) => {
    const sys = item?.['system'] as Json | undefined;
    const desc = String((sys?.['description'] as Json | undefined)?.['value'] ?? '');
    const zeroAura = Array.isArray(sys?.['rules']) && (sys['rules'] as Json[]).some((r) => r?.['key'] === 'Aura' && Number(r['radius']) === 0);
    return NPC_PLACEHOLDER_RE.test(desc) || zeroAura;
  });
  if (!needsRepair) return source;

  const stats = source['_stats'] as Json | undefined;
  const coreFlags = (source['flags'] as Json | undefined)?.['core'] as Json | undefined;
  const actorUuid = String(stats?.['compendiumSource'] ?? coreFlags?.['sourceId'] ?? '');
  const libDoc = actorUuid.startsWith('Compendium.') ? fromUuidSync(actorUuid) : null;
  const libItems: Json[] = Array.isArray(libDoc?.toObject?.()?.items) ? libDoc.toObject().items : [];

  for (const item of items) {
    const sys = item?.['system'] as Json | undefined;
    if (!sys) continue;
    const descObj = sys['description'] as Json | undefined;
    const desc = String(descObj?.['value'] ?? '');
    const matchLib = libItems.find(
      (li) =>
        (item['_id'] && li['_id'] === item['_id']) ||
        (sys['slug'] && (li['system'] as Json | undefined)?.['slug'] === sys['slug']) ||
        (item['name'] && li['name'] === item['name']),
    );
    if (descObj && NPC_PLACEHOLDER_RE.test(desc) && matchLib) {
      const libDesc = String(((matchLib['system'] as Json | undefined)?.['description'] as Json | undefined)?.['value'] ?? '');
      if (libDesc && !NPC_PLACEHOLDER_RE.test(libDesc)) {
        descObj['value'] = libDesc;
      }
    }
    if (Array.isArray(sys['rules'])) {
      const updatedDesc = String(descObj?.['value'] ?? '');
      const textFeetMatch = /^\s*(?:<p>)?\s*(\d+)\s*(?:фут|фт|feet|ft)\b/i.exec(updatedDesc);
      const libRules = Array.isArray((matchLib?.['system'] as Json | undefined)?.['rules']) ? ((matchLib!['system'] as Json)['rules'] as Json[]) : [];
      for (const rule of sys['rules'] as Json[]) {
        if (rule?.['key'] === 'Aura' && Number(rule['radius']) === 0) {
          const libAura = libRules.find((r) => r?.['key'] === 'Aura' && Number(r['radius']) > 0);
          if (libAura) rule['radius'] = Number(libAura['radius']);
          else if (textFeetMatch && Number(textFeetMatch[1]) > 0) rule['radius'] = Number(textFeetMatch[1]);
        }
      }
    }
  }
  return source;
}
