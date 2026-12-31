import type { BuildCommand, BuildOption, BuildOptionsRequest, BuildView } from '@lodge/core';

/**
 * Через что экран конструктора говорит с движком правил. В Ложе за этим стоит главный процесс,
 * в Путеискателе — движок на той же странице; сам экран один и тот же .
 */
export interface BuilderApi {
  view(): Promise<BuildView>;
  options(request: BuildOptionsRequest): Promise<BuildOption[]>;
  command(command: BuildCommand): Promise<{ ok: boolean; error?: string }>;
}

/** Вопрос правил («выбери божество»), на который отвечает игрок прямо в конструкторе. */
export interface BuilderQuestion {
  title: string;
  prompt: string;
  /** uuid — запись библиотеки за вариантом: по ней «i» открывает описание. */
  choices: { label: string; img: string | null; uuid?: string | null }[];
}

/** Описание варианта на весь экран (телефон): что показать над описанием и кнопки вверху справа. */
export interface BuilderDetail {
  notes: { text: string; kind: 'fact' | 'met' | 'unmet' | 'unknown' }[];
  actions: { label: string; primary?: boolean; disabled?: boolean; run: () => void }[];
}
