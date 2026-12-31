/**
 * Ядро: движок правил и модель данных.
 * Здесь не должно быть ничего про экраны, Electron или Android.
 */

export { APP_VERSION, PF2E_DATA_VERSION } from './version.ts';
export { installIteratorPolyfill } from './foundry/iterator-polyfill.ts';

export { coinCopper, Engine, type ActionUseResult, type ActivationUseResult, type ChoiceQuestion, type CoinSet, type CommandResult, type EffectDuration, type EncounterResult, type EngineCommand, type EngineHost, type EngineOptions, type ExchangeDeal, type ItemActivationView, type LooseItemView, type SceneResult } from './engine/engine.ts';
export { lightToggleOptionsOf, actorActivationsAsync, type ActivationConditionDuration, type ActivationConditionEffect, type ActivationLightToggle, type ActivationRollSpec, type ActivationSaveSpec, type ActivationSaveTier, type SaveOutcomeKey } from './engine/activations.ts';
export { isAlchemicalBomb, weaponReloadValue, weaponUsesAmmo, compatibleAmmoForWeapon, selectedAmmoItem, spendOneAmmo, isSpecialAmmo, type AmmoReloadMode, type AmmoOptionView, type WeaponAmmoControlView } from './engine/ammo.ts';
export { buildItemSpellView, createEphemeralItemSpell, resolveActorSpellcastingStats, resolveItemSpellStats, type ItemCastContext, type ItemSpellFullView, type ItemSpellSourceKind, type ResolvedItemSpellStats } from './engine/item-spells.ts';
export { isSpellheart, isSpellheartActive, affixedTargetId, compatibleAffixHosts, parseSpellheartData, reconcileSpellheartArmorEffects, applySpellheartWeaponBonus, type ParsedSpellheart, type SpellheartArmorResistance, type SpellheartSpellRef, type SpellheartWeaponBonus } from './engine/spellhearts.ts';
export type { AfflictionInput, AfflictionState, AfflictionView, SustainedSpellView } from './engine/afflictions.ts';
export {
  counteractMaxRank,
  counteractTargetsOf,
  detectSpellCounteract,
  evaluateCounteract,
  toPhoneCounteractTargets,
  type CounteractRequest,
  type CounteractResult,
  type CounteractTargetEntry,
  type PhoneCounteractTarget,
} from './engine/counteract.ts';
export { parseSpellSaveOutcomes, parseSpellSaveDamageMultipliers, applySpellSaveTier, isVoidHealingOrUndead, spellSaveDamageMultiplier, previewSpellSaveOutcomeNotes, type SpellSaveOutcomeSpec, type SpellSavePersistentSpec, type SpellSaveTier } from './engine/spell-save-outcomes.ts';
export {
  applyNpcSaveOutcome,
  cleanupOrphanPersistentEffects,
  detectAutoCriticalStrikeEffects,
  detectDeathAbilities,
  detectStrikeTriggeredEffects,
  parseNpcActionSaveOutcome,
  previewNpcSaveOutcomeNotes,
  type AutoCriticalStrikeEffect,
  type DeathAbilitySpec,
  type NpcPersistentSpec,
  type NpcSaveOutcomeSpec,
  type TriggeredStrikeEffect,
} from './engine/npc-save-outcomes.ts';
export {
  deactivateLabelRu,
  detectMonsterSaveAuras,
  detectRegenerationInfo,
  detectStrikeFollowUps,
  extractDamageDeactivationMatches,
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
  type AbilityRechargeEntry,
  type AbilityRechargeView,
  type AuraImmunityEntry,
  type AuraImmunityOn,
  type AuraRoundMark,
  type MapAuraPrompt,
  type MonsterAuraSpec,
  type RegenerationDeactivationFlag,
  type RegenerationInfo,
  type StrikeFollowUpKind,
  type StrikeFollowUpSpec,
} from './engine/npc-creature-auto.ts';
export type { CompanionKind, CompanionStage, CompanionView } from './engine/companions.ts';
export { embedSpellIntoItem, type BasicKind, type BoostGroupView, type BoostSlotView, type BuildCommand, type ChoiceRowView, type BuildOption, type BuildOptionsRequest, type BuildPick, type BuildView, type BuilderCatalog, type CatalogEntry, type CatalogKind, type CatalogQuery, type CustomEquipment, type CustomWeapon, type CustomizeItemKind, type EquipmentBuildView, type FeatBuildView, type FeatGroupBuildView, type FeatSlotBuildView, type FeatureBuildView, type ItemCustomizeInfo, type ItemCustomizeInput, type LevelPlanView, type MaterialGrade, type MaterialGradeOption, type MaterialOption, type PrerequisiteView, type RuneTabKind, type SkillBuildView, type TodoView } from './engine/builder.ts';
export { checkPrerequisite, type PrerequisiteContext, type PrerequisiteStatus } from './engine/prerequisites.ts';
export type { ImportNote } from './engine/pathbuilder.ts';
export { chargeStaffSlot, itemCastingViewAsync, prepareStaffForDay, type BookBucketView, type BookSpellView, type BookView, type ItemCastingView, type ItemSpellView, type PreparedSlotOption, type SpellEntryBuildView, type SpellPickView, type SpellRankBuildView, type SpellsBuildView, type SpontaneousStaffEntryOption } from './engine/spellcasting.ts';
export { resolveSpellMechanics, resolveSpellMechanicsUncached, CURATED_EXCEPTION_SPELLS } from './engine/spell-catalog.ts';
export { evalRankExpr, resolveRankDiceFormula, type ResolvedSpellMechanics, type SpellAuditStatus, type SpellCastChannel, type SpellTabletopHint } from './engine/spell-mechanics.ts';
export type { AreaKind, AreaSide, ExpandingAuraSpec, SpellAreaKind } from './engine/spell-areas.ts';
export { detectExpandingAuraSpell } from './engine/spell-areas.ts';
export type { SceneBackground, SceneBrief, SceneCommand, SceneView, TemplateData, TokenView, WallData } from './engine/scene.ts';
export type { RollSituation } from './engine/situation.ts';
export { creatureRecallKnowledge, PERFORM_VARIANTS, pf2eDegreeOfSuccess, pickBestRecallSkill, recallKnowledgeCandidates, type ActionUse, type BasicActionRequest, type BasicActionView, type FascinatingPerformanceConfig, type RecallKnowledgeSkillOption, type RecallKnowledgeView } from './engine/actions.ts';
export { ANIMIST_APPARITIONS, type AnimistApparitionDef, type AnimistAttunedView, type AnimistView, type ThaumaturgeExploitView, type ThaumaturgeImplementView, type ThaumaturgeView, type ThaumaturgeWeaknessInfo } from './engine/special-classes.ts';
export {
  ARCANE_CASCADE_DAMAGE_TYPES,
  BARD_MUSE_SPELLS,
  MAGUS_CONFLUX_SPELLS,
  isCompositionSpell,
  isConfluxSpell,
  isStudiousSpell,
  lingeringCompositionDc,
  type BardCompositionOption,
  type BardView,
  type MagusSpellstrikeOption,
  type MagusState,
  type MagusView,
} from './engine/bard-magus.ts';
export { craftDcFor, formatCopper, formulaPriceCp, type AlchemistCraftingView, type CraftPendingInfo, type CraftingView, type FormulaEntryView, type InfusedItemView, type InventorCraftingView } from './engine/crafting.ts';
export { isSummonActor, spellSummonInfo, SUMMON_SPELLS, summonMaxLevel, summonSpellKey, type SpellSummonView, type SummonSpellSpec } from './engine/summons.ts';
export type { CombatantView, EncounterBrief, EncounterCommand, EncounterMetricsView, EncounterView, SustainReminder, SustainReminderSpell, TurnAfflictionPrompt, TurnItem, TurnReport } from './engine/encounter.ts';
export type { UndoRecord } from './engine/journal.ts';
export { basicSaveMultiplier, formatDamageFormulaRu, isHuntedPreyTarget } from './engine/rolls.ts';
export { classifyOneShotToggle, type OneShotToggleKind } from './engine/one-shot-toggles.ts';
export {
  detectFlatChecks,
  evaluateFlatChecks,
  flatCheckFailureMessage,
  formatFlatCheckLine,
  makeFlatCheckFailedResult,
  rollFlatD20,
  type DetectFlatChecksOptions,
  type EvaluatedFlatChecks,
  type FlatCheckInputEntry,
  type FlatCheckInputMap,
  type FlatCheckKind,
  type FlatCheckOutcome,
  type FlatCheckPrompt,
} from './engine/flat-checks.ts';
export { detectCriticalSpecialization, resolveClassDc, type CritSpecExecution, type CritSpecInfo, type CritSpecSaveResult } from './engine/crit-spec.ts';
export {
  breakStealth,
  clearSecretStealth,
  hasAnySecretStealth,
  readSecretStealth,
  secretStealthAgainst,
  stealthStateAgainst,
  type SecretStealthMap,
  type SecretStealthState,
} from './engine/stealth.ts';
export {
  canTriggerReaction,
  detectElvenPersistence,
  detectOpportuneRiposte,
  detectRedThreadKnot,
  detectRootBoots,
  detectShieldBlock,
  isReactionUsed,
  setReactionUsed,
  snapshotShieldBlockState,
  type ReactionReminder,
  type ReactionReminderSlug,
  type ShieldBlockPreState,
} from './engine/reactions.ts';
export {
  applyChaseProgress,
  applyResearchProgress,
  clampReputation,
  createDefaultSubsystem,
  infiltrationAwarenessDelta,
  infiltrationCurrentDcMod,
  REPUTATION_TIERS,
  reputationTierOf,
  SUBSYSTEM_KIND_LABELS,
  subsystemLevelDc,
  subsystemOutcomePoints,
  toPhoneSubsystem,
  upgradeOutcomeOneStep,
  type ChaseObstacle,
  type ChaseParticipant,
  type ChaseSubsystemData,
  type InfiltrationAwarenessThreshold,
  type InfiltrationObjective,
  type InfiltrationSubsystemData,
  type InfluenceModifierEntry,
  type InfluenceNpc,
  type InfluenceSubsystemData,
  type InfluenceThreshold,
  type PhoneSubsystem,
  type ReputationFaction,
  type ReputationLogEntry,
  type ReputationSubsystemData,
  type ReputationTier,
  type ResearchSource,
  type ResearchSubsystemData,
  type ResearchThreshold,
  type SubsystemCheckSpec,
  type SubsystemKind,
  type SubsystemScene,
  type VictoryCounter,
  type VictorySubsystemData,
  type VictoryThreshold,
} from './engine/subsystems.ts';
export { defaultShardAllocation, defaultSpellVariant, forceBarrageTotalShards, spellFixedMaxTargets, spellHasHalfOnFailure, spellVariantsOf } from './engine/view.ts';
export type {
  PdfActionGlyph,
  PdfActorSnapshot,
  PdfBasicActionDoc,
  PdfCompanionSnapshot,
  PdfDeityInfo,
  PdfEmbeddedSpellSnapshot,
  PdfRawItem,
} from './engine/pdf-snapshot.ts';
export { AR_ERA, AR_OFFSET, IC_ERA, IC_OFFSET, campaignDayOf, clockView, durationText, epochDayOf, epochDayOfGolarion, eraConfig, golarionDate, golarionMonthDays, GOLARION_MONTHS, GOLARION_WEEKDAYS, isoOfEpochDay, localIsoDate, SEASON_LABELS, worldTimeAt, DAY_START_SECONDS, type CalendarEra, type ClockView, type GolarionDate, type Season } from './engine/clock.ts';
export type { AppliedDamage, ApplyDamageRequest, CheckResult, DamageInstance, DamageResult, Outcome, RollInput, RollNote, RollPreview, RollRequest, RollResponse, RollResult } from './engine/rolls.ts';
export type {
  ActionView,
  ActorSummary,
  EffectView,
  FeatSlotView,
  InventoryView,
  ItemRowView,
  ModifierView,
  SheetView,
  SpellEntryView,
  SpellVariantView,
  SpellView,
  StatView,
  StrikeView,
  ToggleView,
  TraitView,
} from './engine/view.ts';
