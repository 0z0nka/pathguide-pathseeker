import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isNative } from './device';
import { log } from './diagnostics';

/** Сведения о Wi-Fi телефона. */
export interface NetworkState {
  wifi: boolean;
  /** Соединения приложения привязаны к Wi-Fi. */
  bound: boolean;
  ip?: string;
  prefix?: number;
  gateway?: string;
  /** Адрес взят у точки доступа: телефон сам раздаёт сеть. */
  hotspot?: boolean;
}

/** Свой модуль Android (LodgeLinkPlugin.java): служба для работы в фоне, Wi-Fi, разрешения. */
interface LodgeLinkPlugin {
  start(options: { title: string; text: string }): Promise<void>;
  update(options: { title: string; text: string }): Promise<void>;
  stop(): Promise<void>;
  alert(options: { title: string; text: string }): Promise<void>;
  clearAlert(): Promise<void>;
  bindWifi(options: { enable: boolean }): Promise<NetworkState>;
  networkInfo(): Promise<NetworkState>;
  battery(): Promise<{ unrestricted: boolean }>;
  requestBattery(): Promise<void>;
  notifications(): Promise<{ granted: boolean }>;
  requestNotifications(): Promise<{ granted: boolean }>;
  saveFile(options: { name: string; data: string; type: string }): Promise<{ saved: boolean; name?: string }>;
  saveBinaryFile(options: { name: string; data: string; type: string }): Promise<{ saved: boolean; name?: string }>;
  shareBinaryFile(options: { name: string; data: string; type: string }): Promise<{ shared: boolean }>;
  keepScreenOn(options: { enable: boolean }): Promise<void>;
  exitApp(): Promise<void>;
  addListener(event: 'network', listener: (state: NetworkState) => void): Promise<PluginListenerHandle>;
  addListener(event: 'back', listener: () => void): Promise<PluginListenerHandle>;
}

const plugin = registerPlugin<LodgeLinkPlugin>('LodgeLink');

/** Вызов модуля Android; в браузере (при разработке) — ничего не делает и возвращает запасной ответ. */
async function call<T>(name: string, run: () => Promise<T>, fallback: T): Promise<T> {
  if (!isNative) return fallback;
  try {
    return await run();
  } catch (error) {
    log.add('warn', `Android «${name}»: ${(error as Error).message}`);
    return fallback;
  }
}

let serviceOn = false;
let lastText = '';

/**
 * Работа в фоне: пока служба запущена, Android не усыпляет приложение
 * и связь с Ложей держится при свёрнутом окне и выключенном экране.
 */
export const background = {
  async start(title: string, text: string): Promise<boolean> {
    if (serviceOn) return true;
    serviceOn = await call('служба', () => plugin.start({ title, text }).then(() => true), false);
    if (serviceOn) {
      lastText = `${title}|${text}`;
      log.add('info', 'Служба связи в фоне запущена');
    }
    return serviceOn;
  },
  async update(title: string, text: string): Promise<void> {
    if (!serviceOn || `${title}|${text}` === lastText) return;
    lastText = `${title}|${text}`;
    await call('уведомление', () => plugin.update({ title, text }), undefined);
  },
  async stop(): Promise<void> {
    if (!serviceOn) return;
    serviceOn = false;
    await call('служба', () => plugin.stop(), undefined);
    log.add('info', 'Служба связи в фоне остановлена');
  },
  get running(): boolean {
    return serviceOn;
  },
  alert: (title: string, text: string): Promise<void> => call('оповещение', () => plugin.alert({ title, text }), undefined),
  clearAlert: (): Promise<void> => call('оповещение', () => plugin.clearAlert(), undefined),
};

export const network = {
  bindWifi: (enable = true): Promise<NetworkState | null> => call('Wi-Fi', () => plugin.bindWifi({ enable }), null),
  info: (): Promise<NetworkState | null> => call('сеть', () => plugin.networkInfo(), null),
  onChange(listener: (state: NetworkState) => void): void {
    if (isNative) void plugin.addListener('network', listener).catch(() => undefined);
  },
};

/**
 * Сохранить файл туда, куда укажет игрок : на телефоне — системное окно «Сохранить как»,
 * в браузере при разработке — обычная загрузка. true — файл записан; false — игрок отменил.
 */
export async function saveFile(name: string, data: string, type = 'application/json'): Promise<boolean> {
  if (isNative) {
    const result = await plugin.saveFile({ name, data, type });
    return result.saved;
  }
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}

function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

function downloadBlobBrowser(name: string, bytes: Uint8Array, type: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const url = URL.createObjectURL(new Blob([copy], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Сохранить произвольный двоичный файл (картинку, PDF и т. п.) через системное окно «Сохранить как…» (SAF). */
export async function saveBinary(name: string, bytes: Uint8Array, type: string): Promise<boolean> {
  if (isNative) {
    const result = await plugin.saveBinaryFile({ name, data: bytesToBase64(bytes), type });
    return result.saved;
  }
  downloadBlobBrowser(name, bytes, type);
  return true;
}

/** Сохранить готовый PDF в выбранную папку телефона (SAF). */
export async function savePdf(name: string, bytes: Uint8Array): Promise<boolean> {
  return saveBinary(name, bytes, 'application/pdf');
}

/** Поделиться готовым PDF через системное меню Android (Telegram, печать, PDF-читалка). */
export async function sharePdf(name: string, bytes: Uint8Array): Promise<boolean> {
  if (isNative) {
    const result = await plugin.shareBinaryFile({ name, data: bytesToBase64(bytes), type: 'application/pdf' });
    return result.shared;
  }
  downloadBlobBrowser(name, bytes, 'application/pdf');
  return true;
}

/**
 * Кнопка «Назад» телефона: Android больше не закрывает приложение сам, а спрашивает страницу.
 * В браузере при разработке «Назад» — клавиша Esc.
 */
export function onBackButton(listener: () => void): () => void {
  if (!isNative) {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') listener();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }
  let handle: PluginListenerHandle | null = null;
  let gone = false;
  void plugin
    .addListener('back', listener)
    .then((value) => {
      handle = value;
      if (gone) void value.remove();
    })
    .catch((error: Error) => log.add('warn', `Android «назад»: ${error.message}`));
  return () => {
    gone = true;
    void handle?.remove();
  };
}

/** Выйти из приложения (после «Действительно выйти?»). */
export const exitApp = (): Promise<void> => call('выход', () => plugin.exitApp(), undefined);

/** Удерживать экран включённым (например, в режиме «Камера карты» на стойке над столом). */
export const keepScreenOn = (enable: boolean): Promise<void> =>
  call('экран', () => plugin.keepScreenOn({ enable }), undefined);

export const permissions = {
  battery: (): Promise<boolean | null> => call('батарея', () => plugin.battery().then((result) => result.unrestricted), null),
  requestBattery: (): Promise<void> => call('батарея', () => plugin.requestBattery(), undefined),
  notifications: (): Promise<boolean | null> => call('уведомления', () => plugin.notifications().then((result) => result.granted), null),
  requestNotifications: (): Promise<boolean | null> => call('уведомления', () => plugin.requestNotifications().then((result) => result.granted), null),
};
