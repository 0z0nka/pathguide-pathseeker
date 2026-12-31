import type { BuildCommand, BuildOptionsRequest, Engine } from '@lodge/core';
import type { ReportFacts } from '@lodge/sync';
import { newCharacterId } from './characters';
import { characters } from './characters-db';
import { rules } from './rules.svelte';

/**
 * Проба движка правил на телефоне: запуск и сборка персонажа с нуля до 5 уровня
 * с замером времени и памяти. Результат уходит Ведущему в отчёте — по нему видно, тянет ли телефон конструктор.
 */
export interface EngineProbeStep {
  label: string;
  ms: number;
}

export interface EngineProbeResult {
  ok: boolean;
  error?: string;
  /** Запуск движка: всего и по шагам. Ноль — движок уже был запущен. */
  bootMs: number;
  boot: Record<string, number>;
  steps: EngineProbeStep[];
  /** Все шаги сборки персонажа вместе. */
  buildMs: number;
  /** Самый долгий шаг. */
  worst: EngineProbeStep | null;
  /** Память страницы после пробы, МБ (если браузер её сообщает). */
  heapMb: number | null;
  heapBeforeMb: number | null;
  character: string;
  /** Сколько занимает персонаж пробы в базе телефона, КБ. */
  storedKb: number | null;
}

function heapMb(): number | null {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  return memory ? Math.round(memory.usedJSHeapSize / 1e6) : null;
}

export async function runEngineProbe(): Promise<EngineProbeResult> {
  const result: EngineProbeResult = { ok: false, bootMs: 0, boot: {}, steps: [], buildMs: 0, worst: null, heapMb: null, heapBeforeMb: heapMb(), character: '', storedKb: null };
  let engine: Engine | null = null;
  let id: string | null = null;
  const prevOnAsk = rules.onAsk;
  rules.onAsk = null;
  try {
    const wasReady = rules.state === 'ready';
    const started = performance.now();
    engine = await rules.start();
    rules.onAsk = null;
    result.bootMs = wasReady ? 0 : Math.round(performance.now() - started);
    result.boot = { ...rules.timings };

    const step = async <T>(label: string, action: () => Promise<T> | T): Promise<T> => {
      const from = performance.now();
      const value = await action();
      result.steps.push({ label, ms: Math.round(performance.now() - from) });
      // Даём экрану перерисоваться: проба не должна выглядеть зависшей.
      await new Promise((resolve) => setTimeout(resolve, 0));
      return value;
    };
    const command = async (label: string, build: BuildCommand): Promise<void> => {
      const answer = await step(label, () => engine!.buildCommand(id!, build));
      if (!answer.ok) throw new Error(`${label}: ${answer.error}`);
    };
    const pick = (request: BuildOptionsRequest, nameEn: string): string => {
      const found = engine!.buildOptions(id!, request).find((option) => option.nameEn === nameEn);
      if (!found) throw new Error(`В данных правил нет «${nameEn}»`);
      return found.uuid;
    };

    id = await step('Новый персонаж', () => engine!.createCharacter('Проба движка'));
    await command('Родословная', { type: 'pick', what: 'ancestry', uuid: await step('Список родословных', () => pick({ what: 'ancestry' }, 'Dwarf')) });
    await command('Наследие', { type: 'pick', what: 'heritage', uuid: pick({ what: 'heritage' }, 'Forge Dwarf') });
    await command('Предыстория', { type: 'pick', what: 'background', uuid: await step('Список предысторий', () => pick({ what: 'background' }, 'Acolyte')) });
    await command('Класс (жрец: божество, учение)', { type: 'pick', what: 'class', uuid: pick({ what: 'class' }, 'Cleric') });
    await command('Повышение атрибута', { type: 'boost', group: 'level-1', attribute: 'wis' });
    await command('Навык', { type: 'trainSkill', key: 'medicine', value: true });
    await command('Уровень 5', { type: 'level', value: 5 });
    const feat = await step('Список черт навыков', () => pick({ what: 'feat', groupId: 'skill', slotId: 'skill-2' }, 'Battle Medicine'));
    await command('Черта', { type: 'feat', groupId: 'skill', slotId: 'skill-2', uuid: feat });
    await step('Список черт класса (с архетипами)', () => engine!.buildOptions(id!, { what: 'feat', groupId: 'class', slotId: 'class-4' }).length);
    const view = await step('Что осталось выбрать', () => engine!.build(id!));
    const sheet = await step('Лист', () => engine!.sheet(id!));
    result.character = `${sheet.name}: уровень ${view.level}, ОЗ ${view.hp}, осталось выборов ${view.todo.length}`;

    // Хранилище своих персонажей: записать, прочитать, сверить, убрать.
    const storedId = newCharacterId();
    const source = { ...engine.source(id), _id: storedId };
    try {
      const saved = await step('Сохранить персонажа в базу телефона', () => characters.save({ id: storedId, name: 'Проба движка', level: view.level, summary: engine!.summary(id!).line }, source));
      const loaded = await step('Прочитать персонажа из базы', () => characters.load(storedId));
      if (!loaded || JSON.stringify(loaded).length !== saved.bytes) throw new Error('Персонаж прочитался из базы не таким, каким записан');
      result.storedKb = Math.round(saved.bytes / 1024);
    } finally {
      await characters.remove(storedId).catch(() => undefined);
    }

    result.buildMs = result.steps.reduce((sum, item) => sum + item.ms, 0);
    result.worst = [...result.steps].sort((a, b) => b.ms - a.ms)[0] ?? null;
    result.heapMb = heapMb();
    const problems = engine.takeProblems();
    if (problems.length) throw new Error(`Замечания движка: ${problems.map((problem) => problem.message).join('; ')}`);
    result.ok = true;
  } catch (error) {
    result.error = (error as Error).message;
    result.heapMb = heapMb();
  } finally {
    rules.onAsk = prevOnAsk;
    if (engine && id && engine.has(id)) await engine.remove(id).catch(() => undefined);
  }
  return result;
}

/** Проба — строками для отчёта Ведущему. */
export function probeFacts(result: EngineProbeResult | null): ReportFacts {
  if (!result) return { 'Проба движка правил': 'не запускалась' };
  const half = Math.ceil(result.steps.length / 2);
  const facts: ReportFacts = {
    'Проба движка правил': result.ok ? 'прошла' : `не прошла: ${result.error}`,
    'Движок: запуск, мс': result.bootMs || 'уже был запущен',
    'Движок: запуск по шагам, мс': Object.entries(result.boot).map(([label, ms]) => `${label} ${ms}`).join(', '),
    'Движок: сборка персонажа до 5 уровня, мс': result.buildMs,
    'Движок: самый долгий шаг': result.worst ? `${result.worst.label} — ${result.worst.ms} мс` : null,
    // Значение в отчёте не длиннее 400 знаков: шаги — двумя строками.
    'Движок: шаги, мс (1)': result.steps.slice(0, half).map((item) => `${item.label} ${item.ms}`).join('; '),
    'Движок: шаги, мс (2)': result.steps.slice(half).map((item) => `${item.label} ${item.ms}`).join('; '),
    'Движок: память страницы до и после, МБ': `${result.heapBeforeMb ?? '?'} → ${result.heapMb ?? '?'}`,
    'Движок: персонаж пробы': result.character || null,
    'База персонажей: персонаж пробы, КБ': result.storedKb,
  };
  return facts;
}
