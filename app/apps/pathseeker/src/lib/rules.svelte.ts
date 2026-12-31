import type { ChoiceQuestion, Engine } from '@lodge/core';
import { log } from './diagnostics';
import { openRulesDb, rulesDbAvailable } from './rules-db';

type RulesState = 'idle' | 'starting' | 'ready' | 'error';

/**
 * Движок правил на телефоне : тот же код системы PF2e, что считает листы в Ложе.
 * Нужен конструктору персонажа — подключённый лист по-прежнему считает ноутбук .
 *
 * Запускается только когда понадобился: код системы (3 МБ) и подмена Foundry лежат отдельными
 * частями приложения и до первого запуска не грузятся.
 */
class Rules {
  state = $state<RulesState>('idle');
  error = $state('');
  /** Сколько занял запуск, мс: всего и по шагам. */
  bootMs = $state<number | null>(null);
  timings = $state<Record<string, number>>({});

  private starting: Promise<Engine> | null = null;
  private engine: Engine | null = null;
  /** Кто отвечает на вопросы правил («выбери божество»): ставит экран конструктора. Без него берётся первый вариант. */
  onAsk: ((question: ChoiceQuestion) => Promise<number | null>) | null = null;

  get available(): boolean {
    return rulesDbAvailable();
  }

  /** Запускает движок (один раз) и возвращает его. */
  start(): Promise<Engine> {
    if (this.engine) return Promise.resolve(this.engine);
    return (this.starting ??= this.boot().finally(() => (this.starting = null)));
  }

  // Движок берётся по отдельному адресу «@lodge/core/engine»: так он не попадает в основную часть приложения
  // и не замедляет запуск Путеискателя тем, кто конструктор не открывает.
  private async boot(): Promise<Engine> {
    this.state = 'starting';
    this.error = '';
    const started = performance.now();
    try {
      if (!this.available) throw new Error('База правил движку недоступна: обнови Путеискатель');
      const [{ Engine }, { createEngineSource }, { createBuilderCatalog }, env] = await Promise.all([import('@lodge/core/engine'), import('@lodge/data/engine-source'), import('@lodge/data/builder-catalog'), import('../../../../packages/core/vendor/pf2e-env.json')]);
      const db = openRulesDb();
      const source = createEngineSource(db, { language: 'ru' });
      const engine = await Engine.start({
        env: (env as unknown as { default: { system: unknown; template: unknown } }).default,
        strings: source.strings(),
        language: 'ru',
        compendium: source.compendium,
        conditions: source.conditions(),
        uuidRedirects: source.uuidRedirects(),
        catalog: createBuilderCatalog(db),
        // @ts-expect-error собранный код системы PF2e: описаний типов у него нет
        loadSystem: () => import('../../../../packages/core/vendor/pf2e.mjs'),
        ask: (question) => (this.onAsk ? this.onAsk(question) : Promise.resolve(0)),
        log: (level, message) => {
          if (level !== 'info') log.add(level === 'error' ? 'error' : 'warn', `Движок правил: ${message}`);
        },
      });
      this.engine = engine;
      this.bootMs = Math.round(performance.now() - started);
      this.timings = { ...engine.world.timings };
      this.state = 'ready';
      log.add('info', `Движок правил запущен за ${this.bootMs} мс (система PF2e ${engine.version})`);
      return engine;
    } catch (error) {
      this.state = 'error';
      this.error = (error as Error).message;
      log.add('error', `Движок правил не запустился: ${this.error}`);
      throw error;
    }
  }
}

export const rules = new Rules();
