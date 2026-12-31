/**
 * Типы модели данных для генерации PDF-листа персонажа PF2e
 * в стилях «Новички» и «Смешарики» на базе русской терминологии Foundry.
 */
import type { PdfActionGlyph } from '@lodge/core';

export type PdfStyleMode = 'novichki' | 'smeshariki';
export type AbilityKey = 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
export type ProficiencyRank = 0 | 1 | 2 | 3 | 4;
export type CardGroup = 'З' | 'И' | 'Ф' | 'Ч' | 'Д' | 'С';
export type TrackerShape = 'sq' | 'ci';
export type TrackerCategory = 'hero' | 'focus' | 'slot' | 'class' | 'cons';

export interface PdfExportOptions {
  /** Стиль: 'novichki' (полный пульт и справочник) или 'smeshariki' (сокращённый) */
  style: PdfStyleMode;
  /** true = сплошной поток карточек (по умолчанию), false = карточки целиком без разрыва */
  cardSplit: boolean;
  /** true = включать раздел «Справочник» (по умолчанию), false = только сам лист */
  includeReference: boolean;
}

export interface PdfHeader {
  name: string;
  className: string;
  level: number;
  subline: string[];
  accentHex: string;
  /** Имя файла кириллицей без расширения, например «Герой_магус_3_пример» */
  fileName: string;
}

export interface PdfHealth {
  maxHp: number;
  dyingMax: 4 | 5;
  woundedMax: 3;
}

export interface PdfClassDcEntry {
  label: string;
  value: number;
}

export interface PdfStatsGrid {
  ac: number;
  acNote: string;
  perception: number;
  perceptionRank: ProficiencyRank;
  speedFeet: number;
  speedNote?: string;
  classDcs: PdfClassDcEntry[];
  saves: {
    fort: { value: number; rank: ProficiencyRank; note?: string };
    ref: { value: number; rank: ProficiencyRank; note?: string };
    will: { value: number; rank: ProficiencyRank; note?: string };
  };
  fourthCell: {
    label: string;
    value: string;
    note?: string;
  };
  abilities: Record<AbilityKey, number>;
}

export interface PdfSkillRow {
  slug: string;
  name: string;
  ability: AbilityKey;
  rank: ProficiencyRank;
  total: number;
  cardKey: string | null;
}

export interface PdfTrackerItem {
  label: string;
  count: number;
  shape: TrackerShape;
  category: TrackerCategory;
}

export interface PdfActionRow {
  cost: PdfActionGlyph;
  name: string;
  kind: string;
  rangeAndTargets: string;
  check: string;
  effect: string;
  cardKey: string | null;
}

export interface PdfActionGroup {
  title: string;
  icon?: PdfActionGlyph;
  rows: PdfActionRow[];
}

export interface PdfGearItem {
  name: string;
  location: string;
  bulkLabel: string;
  summary?: string;
  cardKey: string | null;
}

export interface PdfInlinePlateItem {
  text: string;
  cardKey: string | null;
}

export interface PdfInfoLine {
  label: string;
  value: string | PdfInlinePlateItem[];
}

export interface PdfCompanionStatCell {
  label: string;
  value: string;
}

export interface PdfCompanionData {
  /** 'familiar' — компактный мини-блок (стр. 1 справа, если влезает, иначе стр. 2); 'combat' — расширенный блок на стр. 2 */
  mode: 'familiar' | 'combat';
  title: string;
  maxHp: number;
  /** Для Эйдолона: общие ОЗ с хозяином (без отдельного поля текущих ОЗ) */
  sharedHp: boolean;
  stats: PdfCompanionStatCell[];
  lines: PdfInfoLine[];
  /** Удары и боевые действия (для зверя, конструкта, эйдолона) */
  strikes: PdfActionRow[];
}

export interface PdfFeatEntry {
  name: string;
  level: number;
  indent?: number;
  cardKey: string | null;
}

export interface PdfFeatGroup {
  source: string;
  items: PdfFeatEntry[];
}

export interface PdfReferenceCard {
  key: string;
  group: CardGroup;
  ru: string;
  en?: string;
  act?: PdfActionGlyph;
  sortRank?: number;
  levelLabel?: string;
  traits: string[];
  paragraphs: string[];
  /** Строка внизу карточки без префикса «Для персонажа: » */
  characterNumbers?: string;
}

export interface PdfSheetData {
  options: PdfExportOptions;
  header: PdfHeader;
  health: PdfHealth;
  stats: PdfStatsGrid;
  skills: PdfSkillRow[];
  trackers: PdfTrackerItem[];
  combatActions: PdfActionRow[];
  spellTable?: PdfActionGroup[];
  gearBrief: PdfGearItem[];
  gearDetailed: PdfGearItem[];
  backpackMisc: string;
  bulkCurrent: string;
  bulkLimit: number;
  investedCount?: number;
  coins: { pp: number; gp: number; sp: number; cp: number };
  languages: string;
  senses: string;
  proficiencies: [PdfInfoLine, PdfInfoLine];
  infoLines: PdfInfoLine[];
  companions: PdfCompanionData[];
  dailyPrep: string[];
  feats: PdfFeatGroup[];
  spellReferenceNote?: string;
  cantripRank?: number;
  cards: PdfReferenceCard[];
}

export interface PdfFontsData {
  loraBold: Uint8Array;
  sansRegular: Uint8Array;
  sansBold: Uint8Array;
  sansItalic: Uint8Array;
  sansBoldItalic: Uint8Array;
  serifBoldItalic: Uint8Array;
}

export interface PdfBuildResult {
  bytes: Uint8Array;
  fileName: string;
  pageCount: number;
  droppedTrackers: string[];
  warnings: string[];
}
