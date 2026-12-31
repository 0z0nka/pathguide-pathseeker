import { analyzeMapFrame, type AnalyzeOptions, type FrameAnalysisResult, type FrameRgba } from '@lodge/core/vision';
import VisionWorker from './vision.worker?worker&inline';
import type { VisionWorkerRequest, VisionWorkerResponse } from './vision.worker';

/** Типизированная ошибка отмены запроса при штатном закрытии фонового распознавателя. */
export class VisionDisposedError extends Error {
  constructor(message = 'Распознаватель закрыт') {
    super(message);
    this.name = 'VisionDisposedError';
  }
}

interface PendingCall {
  resolve: (value: FrameAnalysisResult) => void;
  reject: (err: Error) => void;
}

/** Клонирует опции анализа в чистый объект без реактивных Proxy из Svelte 5. */
function sanitizeOptions(options: AnalyzeOptions): AnalyzeOptions {
  return {
    ...(options.cols !== undefined ? { cols: options.cols } : {}),
    ...(options.rows !== undefined ? { rows: options.rows } : {}),
    ...(options.calibratedPads
      ? {
          calibratedPads: Object.fromEntries(
            Object.entries(options.calibratedPads)
              .filter(([, v]) => Boolean(v))
              .map(([k, v]) => [k, { ...v! }]),
          ),
        }
      : {}),
    ...(options.customTokens ? { customTokens: options.customTokens.map((t) => ({ ...t })) } : {}),
    ...(options.fallbackHomography !== undefined
      ? {
          fallbackHomography: options.fallbackHomography
            ? {
                mmToSrc: [...options.fallbackHomography.mmToSrc] as AnalyzeOptions['fallbackHomography'] extends infer F
                  ? F extends { mmToSrc: infer M }
                    ? M
                    : never
                  : never,
                srcToMm: [...options.fallbackHomography.srcToMm] as AnalyzeOptions['fallbackHomography'] extends infer F
                  ? F extends { srcToMm: infer M }
                    ? M
                    : never
                  : never,
                fieldWidthMm: options.fallbackHomography.fieldWidthMm,
                fieldHeightMm: options.fallbackHomography.fieldHeightMm,
                cols: options.fallbackHomography.cols,
                rows: options.fallbackHomography.rows,
                ...(options.fallbackHomography.corners
                  ? {
                      corners: options.fallbackHomography.corners.map((c) => ({
                        ...c,
                        quadSrc: c.quadSrc.map((p) => ({ x: p.x, y: p.y })) as typeof c.quadSrc,
                        aimerSrc: { x: c.aimerSrc.x, y: c.aimerSrc.y },
                        centerSrc: { x: c.centerSrc.x, y: c.centerSrc.y },
                      })),
                    }
                  : {}),
              }
            : null,
        }
      : {}),
    ...(options.includeRectified !== undefined ? { includeRectified: options.includeRectified } : {}),
    ...(options.rectifiedMaxWidth !== undefined ? { rectifiedMaxWidth: options.rectifiedMaxWidth } : {}),
    ...(options.detectPads !== undefined ? { detectPads: options.detectPads } : {}),
    ...(options.detectSizeMarkers !== undefined ? { detectSizeMarkers: options.detectSizeMarkers } : {}),
    ...(options.enabledClassIcons !== undefined
      ? { enabledClassIcons: options.enabledClassIcons === null ? null : [...options.enabledClassIcons] }
      : {}),
    ...(options.enabledEnemyIds !== undefined
      ? { enabledEnemyIds: options.enabledEnemyIds === null ? null : [...options.enabledEnemyIds] }
      : {}),
    ...(options.boundTokenIds !== undefined
      ? { boundTokenIds: options.boundTokenIds === null ? null : [...options.boundTokenIds] }
      : {}),
  };
}

function decodeDataUrlFallback(dataUrl: string): Promise<FrameRgba> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Нет холста для декодирования кадра'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      const id = ctx.getImageData(0, 0, c.width, c.height);
      resolve({ width: id.width, height: id.height, data: id.data });
    };
    img.onerror = () => reject(new Error('Не удалось прочитать кадр с камеры'));
    img.src = dataUrl;
  });
}

/**
 * Фоновый клиент распознавания кадров в отдельном потоке (Web Worker):
 * не блокирует главный интерфейс Ложи при декодировании JPEG и поиске меток.
 */
export class VisionClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private disposed = false;

  constructor() {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new VisionWorker();
        this.worker.onmessage = (event: MessageEvent<VisionWorkerResponse>) => {
          const msg = event.data;
          const call = this.pending.get(msg.id);
          if (!call) return;
          this.pending.delete(msg.id);
          if (msg.ok && msg.result) {
            call.resolve(msg.result);
          } else {
            call.reject(new Error(msg.error ?? 'Ошибка распознавания кадра'));
          }
        };
        this.worker.onerror = (event) => {
          const err = new Error(event.message || 'Сбой фонового распознавателя');
          for (const call of this.pending.values()) call.reject(err);
          this.pending.clear();
        };
      } catch {
        this.worker = null;
      }
    }
  }

  analyzeDataUrl(dataUrl: string, options: AnalyzeOptions): Promise<FrameAnalysisResult> {
    if (this.disposed) return Promise.reject(new VisionDisposedError());
    const cleanOpts = sanitizeOptions(options);
    if (!this.worker) {
      return decodeDataUrlFallback(dataUrl).then((frame) => analyzeMapFrame(frame, cleanOpts));
    }
    const id = this.nextId++;
    return new Promise<FrameAnalysisResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const req: VisionWorkerRequest = { id, dataUrl, options: cleanOpts };
      this.worker!.postMessage(req);
    });
  }

  analyzeFrame(frame: FrameRgba, options: AnalyzeOptions): Promise<FrameAnalysisResult> {
    if (this.disposed) return Promise.reject(new VisionDisposedError());
    const cleanOpts = sanitizeOptions(options);
    if (!this.worker) {
      return Promise.resolve(analyzeMapFrame(frame, cleanOpts));
    }
    const copy = new Uint8ClampedArray(frame.data);
    const id = this.nextId++;
    return new Promise<FrameAnalysisResult>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      const req: VisionWorkerRequest = {
        id,
        frame: { width: frame.width, height: frame.height, buffer: copy.buffer },
        options: cleanOpts,
      };
      this.worker!.postMessage(req, [copy.buffer]);
    });
  }

  dispose(): void {
    this.disposed = true;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    const err = new VisionDisposedError();
    for (const call of this.pending.values()) call.reject(err);
    this.pending.clear();
  }
}
