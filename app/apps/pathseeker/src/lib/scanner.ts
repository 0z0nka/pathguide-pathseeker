import jsQR from 'jsqr';

export interface Scanner {
  stop(): void;
}

/**
 * Сканер QR-кодов через камеру телефона. Распознаёт прямо в приложении, без интернета и сервисов Google.
 * @param video  элемент, в котором показывается картинка с камеры
 * @param onText вызывается с текстом каждого распознанного кода; верни true, чтобы остановить сканер
 */
export async function startScanner(video: HTMLVideoElement, onText: (text: string) => boolean): Promise<Scanner> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Камера недоступна в этом приложении.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (err) {
    const name = (err as DOMException).name;
    throw new Error(
      name === 'NotAllowedError'
        ? 'Нет разрешения на камеру. Разреши её в настройках приложения или введи адрес вручную.'
        : `Камера не запустилась (${name}). Введи адрес вручную.`,
    );
  }

  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  await video.play();

  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const stop = (): void => {
    stopped = true;
    if (timer) clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };

  const tick = (): void => {
    if (stopped) return;
    if (context && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth > 0) {
      // Уменьшаем кадр: распознавание быстрее, а крупному коду на экране ноутбука этого хватает.
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      context.drawImage(video, 0, 0, canvas.width, canvas.height);
      const image = context.getImageData(0, 0, canvas.width, canvas.height);
      const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'attemptBoth' });
      if (found?.data && onText(found.data)) return stop();
    }
    timer = setTimeout(tick, 120);
  };
  tick();

  return { stop };
}
