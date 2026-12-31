import type { PdfFontsData } from '@lodge/pdf';
import type { PdfDialogAction, PdfDialogOptions } from '@lodge/ui';
import { characters } from './characters-db';
import { log } from './diagnostics';
import { savePdf, sharePdf } from './native';
import { rules } from './rules.svelte';
import { workshop } from './workshop.svelte';

let cachedFonts: PdfFontsData | null = null;

async function fetchFont(fileName: string): Promise<Uint8Array> {
  const res = await fetch(`./fonts/pdf/${fileName}`);
  if (!res.ok) throw new Error(`Не загрузился шрифт PDF (${fileName})`);
  return new Uint8Array(await res.arrayBuffer());
}

async function loadMobilePdfFonts(files: Record<keyof PdfFontsData, string>): Promise<PdfFontsData> {
  if (cachedFonts) return cachedFonts;
  const [loraBold, sansRegular, sansBold, sansItalic, sansBoldItalic, serifBoldItalic] = await Promise.all([
    fetchFont(files.loraBold),
    fetchFont(files.sansRegular),
    fetchFont(files.sansBold),
    fetchFont(files.sansItalic),
    fetchFont(files.sansBoldItalic),
    fetchFont(files.serifBoldItalic),
  ]);
  cachedFonts = { loraBold, sansRegular, sansBold, sansItalic, sansBoldItalic, serifBoldItalic };
  return cachedFonts;
}

export interface MobilePdfResult {
  ok: boolean;
  canceled?: boolean;
  fileName?: string;
  pageCount?: number;
  error?: string;
}

/**
 * Генерирует чистый интерактивный PDF персонажа полностью офлайн на телефоне
 * (работает и в «Героях», и в «Игре») и либо сохраняет в папку, либо открывает системное «Поделиться».
 */
export async function exportCharacterPdfOnPhone(
  targetId: string,
  options: PdfDialogOptions,
  action: PdfDialogAction,
): Promise<MobilePdfResult> {
  try {
    const engine = await rules.start();
    let snapshot = null;
    if (workshop.openId === targetId && engine.has(targetId)) {
      snapshot = await engine.pdfSnapshot(targetId);
    } else {
      const saved = await characters.load(targetId);
      if (!saved) return { ok: false, error: 'Этого персонажа нет в памяти телефона' };
      snapshot = await engine.pdfSnapshotFromSource(saved);
    }
    if (!snapshot) return { ok: false, error: 'Экспорт в PDF доступен только для персонажей игроков' };

    const { generateCharacterPdf, PDF_FONT_FILES } = await import('@lodge/pdf');
    const fonts = await loadMobilePdfFonts(PDF_FONT_FILES);
    const built = await generateCharacterPdf(
      snapshot,
      {
        style: options.style,
        cardSplit: options.cardSplit,
        includeReference: options.includeReference,
      },
      fonts,
    );

    if (action === 'share') {
      await sharePdf(built.fileName, built.bytes);
      log.add('info', `PDF (поделиться): ${built.fileName} (${built.pageCount} стр.)`);
      return { ok: true, fileName: built.fileName, pageCount: built.pageCount };
    }
    const saved = await savePdf(built.fileName, built.bytes);
    if (!saved) return { ok: false, canceled: true };
    log.add('info', `PDF (сохранён): ${built.fileName} (${built.pageCount} стр.)`);
    return { ok: true, fileName: built.fileName, pageCount: built.pageCount };
  } catch (error) {
    const msg = (error as Error).message;
    log.add('error', `Экспорт PDF на телефоне: ${msg}`);
    return { ok: false, error: `Не удалось создать PDF: ${msg}` };
  }
}
