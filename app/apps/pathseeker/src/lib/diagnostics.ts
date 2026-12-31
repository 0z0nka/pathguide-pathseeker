import { Device } from '@capacitor/device';
import { APP_VERSION } from '@lodge/core/version';
import { DiagnosticLog, type DiagnosticEvent, type PhoneReport, type ReportFacts } from '@lodge/sync';

const LOG_KEY = 'pathseeker.log';

/**
 * Журнал приложения: подключения, обрывы, ошибки. Переживает перезапуск —
 * так в отчёт попадает и то, что случилось до того, как приложение закрыли или оно упало.
 */
export const log = new DiagnosticLog(300, loadSaved(), (items) => {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(items));
  } catch {
    // память телефона переполнена — журнал останется только до закрытия приложения
  }
});

function loadSaved(): unknown[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LOG_KEY) ?? '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Ловит ошибки, которые иначе никто бы не увидел. Вызывается один раз при запуске. */
export function watchErrors(): void {
  log.add('info', `Запуск Путеискателя ${APP_VERSION}`);
  window.addEventListener('error', (event) => {
    log.add('error', `Сбой: ${event.message} (${shortSource(event.filename)}:${event.lineno})`);
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason: unknown = event.reason;
    log.add('error', `Сбой: ${reason instanceof Error ? reason.message : String(reason)}`);
  });
  document.addEventListener('visibilitychange', () => {
    log.add('info', document.hidden ? 'Приложение свёрнуто' : 'Приложение снова на экране');
  });
}

function shortSource(url: string): string {
  return url.split('/').pop() ?? url;
}

export interface ReportParts {
  link: ReportFacts;
  metrics: ReportFacts;
  dbProbe: unknown;
}

/** Собирает отчёт: что за телефон, как работает связь, замеры и журнал. */
export async function buildReport(parts: ReportParts): Promise<PhoneReport> {
  return {
    createdAt: Date.now(),
    appVersion: APP_VERSION,
    device: await deviceFacts(),
    link: parts.link,
    metrics: parts.metrics,
    dbProbe: parts.dbProbe ?? null,
    events: log.list() satisfies DiagnosticEvent[],
  };
}

async function deviceFacts(): Promise<ReportFacts> {
  const facts: ReportFacts = {};
  try {
    const info = await Device.getInfo();
    facts['Телефон'] = [info.manufacturer, info.model].filter(Boolean).join(' ');
    facts['Имя устройства'] = info.name ?? null;
    facts['Система'] = `${info.operatingSystem} ${info.osVersion}`;
    facts['Уровень Android (SDK)'] = info.androidSDKVersion ?? null;
    facts['Встроенный браузер (WebView)'] = info.webViewVersion;
    facts['Платформа'] = info.platform;
    facts['Эмулятор'] = info.isVirtual;
  } catch (err) {
    facts['Сведения о телефоне'] = `не получены: ${(err as Error).message}`;
  }

  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { type?: string; effectiveType?: string };
  };
  facts['Экран, точек'] = `${screen.width}×${screen.height}, плотность ${Math.round(window.devicePixelRatio * 100) / 100}`;
  facts['Окно приложения, точек'] = `${window.innerWidth}×${window.innerHeight}`;
  facts['Память (оценка браузера), ГБ'] = nav.deviceMemory ?? null;
  facts['Ядер процессора'] = navigator.hardwareConcurrency ?? null;
  facts['Тип сети'] = nav.connection?.type ?? nav.connection?.effectiveType ?? null;
  facts['Тёмная тема системы'] = window.matchMedia('(prefers-color-scheme: dark)').matches;
  facts['Язык'] = navigator.language;
  facts['User-Agent'] = navigator.userAgent;
  return facts;
}
