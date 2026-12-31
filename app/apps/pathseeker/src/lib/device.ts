import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';
import { Haptics } from '@capacitor/haptics';

/** Приложение запущено на телефоне (а не в браузере при разработке). */
export const isNative = Capacitor.isNativePlatform();

/** Название телефона для списка у Ведущего: «Redmi Note 8 Pro». */
export async function deviceName(): Promise<string> {
  try {
    const info = await Device.getInfo();
    return info.name || [info.manufacturer, info.model].filter(Boolean).join(' ') || 'Телефон';
  } catch {
    return 'Браузер';
  }
}

/**
 * Вибрация: число — одна короткая (мс), список — «вибрация, пауза, вибрация…».
 * Короткая — «на ноутбуке что-то изменилось», двойная — «твой ход».
 */
export function buzz(pattern: number | number[] = 60): void {
  const steps = Array.isArray(pattern) ? pattern : [pattern];
  let at = 0;
  steps.forEach((ms, index) => {
    if (index % 2 === 0) {
      setTimeout(() => {
        void Haptics.vibrate({ duration: ms }).catch(() => {
          // в браузере вибрации может не быть — не страшно
        });
      }, at);
    }
    at += ms;
  });
}
