import type { ModifierView } from '@lodge/core';
import type { PhoneCard } from '@lodge/sync';
import { backStack, type BuilderDetail } from '@lodge/ui';
import { connection } from './connection.svelte';
import { dice, type DiceRoll } from './dice.svelte';

export type Screen = 'sheet' | 'combat' | 'dice' | 'chars' | 'link' | 'loot' | 'subsystems';

/** Карточка поверх экрана: стопка, чтобы по ссылке из карточки можно было уйти и вернуться. */
interface CardLayer {
  id: number;
  title: string;
  loading: boolean;
  card: PhoneCard | null;
  /** Ранг заклинания, с которым открыли карточку (палочка/свиток/усиление). */
  rank?: number | null;
  /** Идентификатор предмета/заклинания на листе, если открыто из листа. */
  itemId?: string | null;
  /** Окно выбора конструктора: сведения над описанием и «Выбрать» вверху справа. */
  detail: BuilderDetail | null;
  /** Полоска запуска базового действия прямо внутри карточки правил. */
  basicAction?: { label: string; map?: boolean; onRun: (map: 0 | 1 | 2) => void } | null;
}

/** Число из листа, нажатое игроком: разбивка и бросок. */
export interface StatPick {
  label: string;
  value: number;
  dc?: number | null;
  breakdown?: string;
  modifiers?: ModifierView[];
  note?: string | null;
  /** Бросок урона по формуле («1d8 + 4 рубящий»), а не d20 + значение. */
  formula?: string | null;
  /** Полная формула для вычисления (если отличается от отображаемой — например, с тегами [precision]). */
  rollFormula?: string | null;
  /** Бросить сразу, как окно открылось (нажатие на атаку или урон удара). */
  autoRoll?: boolean;
  /** Число не бросают (КБ, КС класса): без «Бросить d20» и своего бонуса, значение без знака. */
  noRoll?: boolean;
}

class Ui {
  screen = $state<Screen>('sheet');
  cards = $state<CardLayer[]>([]);
  stat = $state<StatPick | null>(null);
  /** Бросок из окна разбивки: итог показывается там же . */
  statRoll = $state<DiceRoll | null>(null);
  /** Свой бонус к броску: держится, пока окно открыто; закрыл — сброшен. */
  statBonus = $state(0);
  /** С каким своим бонусом сделан показанный бросок. */
  statRollBonus = $state(0);
  /** Галочки модификаторов в окне разбивки: номер строки → действует ли; нет — как в листе. */
  statToggled = $state<Record<number, boolean>>({});
  private nextCard = 1;
  private releases = new Map<number, () => void>();
  private statRelease: (() => void) | null = null;
  /** Кто собирает карточки на экране «Персонажи»: там описания берутся из самого телефона, без Ложи. */
  localCards: ((request: { itemId?: string; uuid?: string; slug?: string; rank?: number; actorId?: string }) => PhoneCard | null) | null = null;

  /** rank — заклинание открывается сразу на этом ранге . */
  async openCard(
    title: string,
    request: { itemId?: string; uuid?: string; slug?: string; rank?: number; actorId?: string },
    detail: BuilderDetail | null = null,
    basicAction: { label: string; map?: boolean; onRun: (map: 0 | 1 | 2) => void } | null = null,
    fallback?: () => PhoneCard | null,
  ): Promise<void> {
    const id = this.nextCard++;
    const rank = typeof request.rank === 'number' && request.rank > 0 ? request.rank : null;
    const itemId = typeof request.itemId === 'string' && request.itemId ? request.itemId : null;
    this.cards = [...this.cards, { id, title, loading: true, card: null, rank, itemId, detail, basicAction }];
    // «Назад» закрывает карточки по одной, от верхней.
    this.releases.set(id, backStack.push(() => this.dropCard(id)));
    const local = this.localCards;
    const hasLookup = Boolean(request.itemId || request.uuid || request.slug);
    // Свой персонаж: карточка собирается на телефоне; кадр паузы — чтобы «Открываю…» успело показаться.
    let card: PhoneCard | null = null;
    if (hasLookup) {
      card = local ? await new Promise<PhoneCard | null>((resolve) => setTimeout(() => resolve(local(request)), 0)) : await connection.card(request);
    }
    if (!card && fallback) card = fallback();
    // Пока ждали, карточку могли закрыть.
    const index = this.cards.findIndex((item) => item.id === id);
    if (index < 0) return;
    const next = [...this.cards];
    next[index] = { id, title, loading: false, card, rank, itemId, detail, basicAction };
    this.cards = next;
  }

  /** Карточку закрыли «Назад»: из стопки «Назад» она уже вынута. */
  private dropCard(id: number): void {
    this.releases.delete(id);
    this.cards = this.cards.filter((item) => item.id !== id);
  }

  closeCard(): void {
    const last = this.cards[this.cards.length - 1];
    if (!last) return;
    this.releases.get(last.id)?.();
    this.dropCard(last.id);
  }

  /** Кнопка над описанием («Выбрать», «Купить»): описание закрывается, выбор делается в окне выбора под ним. */
  runAction(run: () => void): void {
    this.closeCard();
    run();
  }

  closeAll(): void {
    for (const release of this.releases.values()) release();
    this.releases.clear();
    this.cards = [];
    this.closeStat();
  }

  /** Открыть разбивку числа из листа (прошлый бросок в ней не показывается). */
  openStat(stat: StatPick): void {
    this.statRoll = null;
    this.statBonus = 0;
    this.statRollBonus = 0;
    this.statToggled = {};
    if (!this.statRelease) {
      this.statRelease = backStack.push(() => {
        this.statRelease = null;
        this.closeStat();
      });
    }
    this.stat = stat;
    if (stat.autoRoll) this.rollStat();
  }

  closeStat(): void {
    this.statRelease?.();
    this.statRelease = null;
    this.stat = null;
    this.statRoll = null;
    this.statBonus = 0;
    this.statRollBonus = 0;
    this.statToggled = {};
  }

  /** Действует ли строка разбивки: отметка игрока или как в листе. */
  statOn(index: number): boolean {
    return this.statToggled[index] ?? this.stat?.modifiers?.[index]?.enabled ?? false;
  }

  /** Значение с учётом галочек: включённое прибавляется, выключенное вычитается. */
  get statValue(): number {
    const stat = this.stat;
    if (!stat) return 0;
    let value = stat.value;
    (stat.modifiers ?? []).forEach((modifier, index) => {
      const now = this.statOn(index);
      if (now !== modifier.enabled) value += now ? modifier.value : -modifier.value;
    });
    return value;
  }

  /**
   * Бросок из окна разбивки — на месте, без перехода на «Кубики»; бросок попадает в их историю.
   * d20 + значение + свой бонус, у урона — формула + свой бонус.
   */
  rollStat(): void {
    const stat = this.stat;
    if (!stat) return;
    const bonus = this.statBonus;
    this.statRollBonus = bonus;
    const tail = bonus ? ` ${signed(bonus)} свой` : '';
    if (stat.formula) {
      this.statRoll = dice.rollFormula(stat.rollFormula ?? stat.formula, `${stat.label}: ${stat.formula}${tail}`, bonus, { damage: true });
      return;
    }
    const value = this.statValue;
    this.statRoll = dice.roll(20, 1, value + bonus, `${stat.label} ${signed(value)}${tail}`);
  }
}

export const ui = new Ui();

/**
 * Подсветка изменённого места: когда метка времени меняется, элемент на секунду вспыхивает золотом.
 * Использование: <div use:flash={game.fresh['hp']}>.
 */
export function flash(node: HTMLElement, stamp: number | undefined): { update(next: number | undefined): void } {
  let last = stamp;
  return {
    update(next) {
      if (!next || next === last) return;
      last = next;
      node.classList.remove('flash');
      void node.offsetWidth;
      node.classList.add('flash');
    },
  };
}

export const signed = (value: number): string => (value < 0 ? `−${Math.abs(value)}` : `+${value}`);

/** Уступить кадр браузеру, чтобы спиннер загрузки успел нарисоваться до синхронной работы движка. */
export const nextPaint = (): Promise<void> =>
  new Promise((resolve) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => setTimeout(resolve, 0)) : setTimeout(resolve, 0)));
