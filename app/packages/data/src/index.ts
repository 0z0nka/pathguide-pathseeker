/**
 * Библиотека правил и контента PF2e.
 *
 * Здесь — то, что нужно и Ложе, и Путеискателю при работе: устройство базы, наложение перевода,
 * запросы навигатора и сборка карточек. Загрузчик (папка import) работает только на ноутбуке
 * при сборке базы и сюда не входит.
 */
export { SCHEMA_VERSION, SCHEMA_SQL } from './schema.ts';
export { applyPatch, type Patch } from './patch.ts';
export { plainText } from './text.ts';
export { tokenizeInline, type InlineToken } from './inline.ts';
export { Glossary, humanize, inlineLabels, signed, type GlossarySource, type TraitInfo } from './glossary.ts';
export { buildCard, cardTexts, isUnidentifiedDoc, spellHeightenMeta, unidentifiedCard, type CardBlock, type CardEntry, type CardMeta, type CardView, type Fact, type HeightenRowView } from './card.ts';
export {
  extractSpeedPenalty,
  looksLikeAffliction,
  parseAfflictionFromHtml,
  parseDurationDice,
  parseDurationSeconds,
  type AfflictionCondition,
  type AfflictionKind,
  type AfflictionSave,
  type AfflictionSpeedPenalty,
  type DurationDice,
  type ParsedAffliction,
  type ParsedAfflictionStage,
} from './affliction-parse.ts';
export { filterListTraits, HIDDEN_LIST_TRAITS, isHiddenListTrait } from './trait-filter.ts';
export { BUILTIN_AFFLICTIONS, queryAfflictions, type AfflictionCatalogEntry } from './affliction-catalog.ts';
export { detectSpellContainer, type SpellContainerSpec } from './spell-containers.ts';
export { fixActorSpells, fixDocument, SPELL_FIXES } from './spell-fixes.ts';
export {
  addHeightenFormula,
  expandLocalizeTags,
  heightenState,
  levelScalingState,
  persistentRolls,
  resolveActorFormulas,
  scaleHeightenText,
  simplifyFormulas,
  splitHeightened,
  splitLevelScaling,
  withRank,
  type FormulaContext,
  type HeightenRow,
  type HeightenState,
} from './spell-text.ts';
export {
  buildListQuery,
  ftsQuery,
  parseUuid,
  plainName,
  LIBRARY_TABS,
  ROW_COLUMNS,
  type BuiltQuery,
  type LibraryQuery,
  type LibraryRow,
  type LibraryTab,
  type ParsedUuid,
} from './query.ts';
export { createEngineSource, type CompendiumFilter, type EngineIndexEntry, type EnginePack, type EngineSource, type SqlReader } from './engine-source.ts';
export { createBuilderCatalog, type BuilderCatalog, type CatalogEntry, type CatalogKind, type CatalogQuery } from './builder-catalog.ts';
