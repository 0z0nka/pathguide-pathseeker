import { Device } from '@capacitor/device';
import { log } from './diagnostics';

/**
 * Отступ от системных полос (часы сверху, кнопки снизу) должен быть один.
 *
 * На Android 15 и новее окно приложения всегда идёт «от края до края», под полосы, и страница отступает
 * от них сама. На Android постарше система обычно уже ставит окно между полосами — но встроенный браузер
 * всё равно сообщает странице высоту полос, и отступ получался двойным: тёмная полоса под часами
 * на Redmi Note 8 Pro (Android 10). Здесь по размерам экрана и окна решается, нужен ли странице свой отступ.
 */
export interface InsetFacts {
  /** Высота экрана и окна приложения, точек CSS. */
  screenHeight: number;
  windowHeight: number;
  /** Высота полос сверху и снизу, как её сообщает браузер. */
  top: number;
  bottom: number;
  /** Уровень Android (SDK); null — ещё не известен. */
  sdk: number | null;
}

/** Окно приложения лежит под системными полосами — странице нужен свой отступ. */
export function barsOverlap(facts: InsetFacts): boolean {
  if (facts.sdk !== null && facts.sdk >= 35) return true;
  const bars = facts.top + facts.bottom;
  if (bars <= 0) return true; // отступать не от чего
  // Сколько от полос приходится на окно: окно во весь экран — все, окно между полосами — ничего.
  const covered = facts.windowHeight - (facts.screenHeight - bars);
  return covered > bars / 2;
}

/** Следит за размерами и ставит странице класс framed, когда свой отступ не нужен. Вызывается один раз. */
export function watchInsets(): void {
  const root = document.documentElement;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)';
  root.appendChild(probe);

  let sdk: number | null = null;
  // Клавиатура уменьшает окно: решаем по самому высокому окну, какое было при этом повороте экрана.
  let tallest = { key: '', height: 0 };
  let last: boolean | null = null;

  const check = (): void => {
    const key = `${screen.width}x${screen.height}`;
    if (tallest.key !== key) tallest = { key, height: 0 };
    tallest.height = Math.max(tallest.height, window.innerHeight);
    const style = getComputedStyle(probe);
    const facts: InsetFacts = { screenHeight: screen.height, windowHeight: tallest.height, top: parseFloat(style.paddingTop) || 0, bottom: parseFloat(style.paddingBottom) || 0, sdk };
    const framed = !barsOverlap(facts);
    root.classList.toggle('framed', framed);
    if (framed !== last) {
      last = framed;
      if (framed) log.add('info', `Окно стоит между системными полосами — свой отступ не нужен (полосы ${facts.top}+${facts.bottom}, окно ${facts.windowHeight} из ${facts.screenHeight})`);
    }
  };

  check();
  // Высоту полос браузер узнаёт не сразу после запуска — перепроверяем.
  for (const ms of [50, 200, 600, 1500, 4000]) setTimeout(check, ms);
  // Высота полос изменилась — меняется и высота пробного элемента.
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(check).observe(probe);
  window.addEventListener('resize', check);
  document.addEventListener('visibilitychange', check);
  void Device.getInfo()
    .then((info) => {
      sdk = info.androidSDKVersion ?? null;
      check();
    })
    .catch(() => undefined);
}
