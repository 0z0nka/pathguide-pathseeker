import { analyzeMapFrame, type AnalyzeOptions, type FrameAnalysisResult } from '@lodge/core/vision';

export interface VisionWorkerRequest {
  id: number;
  dataUrl?: string;
  frame?: { width: number; height: number; buffer: ArrayBuffer };
  options: AnalyzeOptions;
}

export interface VisionWorkerResponse {
  id: number;
  ok: boolean;
  result?: FrameAnalysisResult;
  error?: string;
}

let offCanvas: OffscreenCanvas | null = null;
let offCtx: OffscreenCanvasRenderingContext2D | null = null;

function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new Error('Некорректный формат изображения');
  const header = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
  const mime = mimeMatch ? mimeMatch[1]! : 'image/jpeg';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

async function decodeDataUrlInWorker(dataUrl: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const blob = dataUrlToBlob(dataUrl);
  const bitmap = await createImageBitmap(blob);
  try {
    if (!offCanvas || !offCtx) {
      offCanvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
    } else if (offCanvas.width !== bitmap.width || offCanvas.height !== bitmap.height) {
      offCanvas.width = bitmap.width;
      offCanvas.height = bitmap.height;
    }
    if (!offCtx) throw new Error('Не удалось создать контекст OffscreenCanvas');
    offCtx.clearRect(0, 0, bitmap.width, bitmap.height);
    offCtx.drawImage(bitmap, 0, 0);
    const imgData = offCtx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: imgData.width, height: imgData.height, data: imgData.data };
  } finally {
    bitmap.close();
  }
}

self.onmessage = async (event: MessageEvent<VisionWorkerRequest>) => {
  const req = event.data;
  try {
    const frame = req.frame
      ? { width: req.frame.width, height: req.frame.height, data: new Uint8ClampedArray(req.frame.buffer) }
      : req.dataUrl
        ? await decodeDataUrlInWorker(req.dataUrl)
        : null;
    if (!frame) throw new Error('Не передан кадр для анализа');
    const result = analyzeMapFrame(frame, req.options);
    const transfers: Transferable[] = [];
    if (result.rectified?.data?.buffer instanceof ArrayBuffer) {
      transfers.push(result.rectified.data.buffer);
    }
    const resp: VisionWorkerResponse = { id: req.id, ok: true, result };
    (self as unknown as Worker).postMessage(resp, transfers);
  } catch (err) {
    const resp: VisionWorkerResponse = {
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    (self as unknown as Worker).postMessage(resp);
  }
};
