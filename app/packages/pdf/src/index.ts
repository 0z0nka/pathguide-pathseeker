/**
 * Пакет @lodge/pdf — генерация интерактивных PDF-листов персонажей PF2e
 * («Новички» и «Смешарики») на основе русской базы Foundry.
 */
import type { PdfActorSnapshot } from '@lodge/core';
import { buildPdfSheetData } from './adapter.ts';
import { renderSheetPdf } from './renderer.ts';
import type { PdfBuildResult, PdfExportOptions, PdfFontsData } from './types.ts';

export { buildPdfSheetData, assignCardCodes, CLASS_ACCENTS, CARD_GROUP_ORDER, CARD_GROUP_TITLES } from './adapter.ts';
export { renderSheetPdf } from './renderer.ts';
export { generateMarkerSheetPdf, type MarkerSheetPdfResult } from './markers.ts';
export { cleanFoundryDescription, createEmphasisEngine, makePdfFileName, signedPdf } from './text.ts';
export type {
  AbilityKey,
  CardGroup,
  PdfActionGroup,
  PdfActionRow,
  PdfBuildResult,
  PdfCompanionData,
  PdfExportOptions,
  PdfFeatEntry,
  PdfFeatGroup,
  PdfFontsData,
  PdfGearItem,
  PdfHeader,
  PdfHealth,
  PdfInfoLine,
  PdfReferenceCard,
  PdfSheetData,
  PdfSkillRow,
  PdfStatsGrid,
  PdfStyleMode,
  PdfTrackerItem,
  ProficiencyRank,
  TrackerCategory,
  TrackerShape,
} from './types.ts';

export const PDF_FONT_FILES = {
  loraBold: 'Lora-Bold.ttf',
  sansRegular: 'DejaVuSansCondensed.ttf',
  sansBold: 'DejaVuSansCondensed-Bold.ttf',
  sansItalic: 'DejaVuSansCondensed-Oblique.ttf',
  sansBoldItalic: 'DejaVuSansCondensed-BoldOblique.ttf',
  serifBoldItalic: 'DejaVuSerif-BoldItalic.ttf',
} as const;

export const DEFAULT_PDF_OPTIONS: PdfExportOptions = {
  style: 'smeshariki',
  cardSplit: true,
  includeReference: true,
};

/** Полный конвейер: чистый снимок персонажа + настройки + шрифты → готовый интерактивный PDF. */
export async function generateCharacterPdf(
  snapshot: PdfActorSnapshot,
  options: PdfExportOptions,
  fonts: PdfFontsData,
): Promise<PdfBuildResult> {
  const sheetData = buildPdfSheetData(snapshot, options);
  return renderSheetPdf(sheetData, fonts, snapshot.labels.conditions);
}
