/**
 * Прослойка вместо Foundry: броски кубиков (в Foundry — foundry.dice).
 * Формула вида «1d20 + 7», «2d6kh1 + (1d4 + 2) * 2», «floor(7 / 2)» разбирается на части и считается.
 * Формулы урона PF2e разбирает собственным разбором (roll-grammar.peggy) — здесь только общая основа.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { getProperty, getType, type Any } from './utils.ts';

const G = globalThis as Any;

/** Источник случайных чисел: его можно подменить (ввод числа с физического кубика, проверки). */
export const randomSource = { uniform: (): number => Math.random() };

/**
 * Числа с настоящих кубиков. Ведущий вводит, что выпало за столом, — следующие броски берут значения отсюда
 * по порядку, а когда очередь кончается, снова бросает программа. Значение не из диапазона кубика пропускается.
 */
export const physicalDice: number[] = [];

export class RollTerm {
  options: Any;
  _evaluated = false;
  isIntermediate = false;
  [key: string]: Any;

  static FLAVOR_REGEXP_STRING = '(?:\\[([^\\]]+)\\])';
  static FLAVOR_REGEXP = new RegExp(RollTerm.FLAVOR_REGEXP_STRING, 'g');
  static REGEXP: RegExp | undefined = undefined;
  static SERIALIZE_ATTRIBUTES: string[] = [];

  constructor(data: Any = {}) {
    this.options = data.options ?? {};
  }

  get expression(): string {
    throw new Error(`The ${this.constructor.name} class must implement the expression attribute`);
  }

  get formula(): string {
    let formula = this.expression;
    if (this.flavor) formula += `[${this.flavor}]`;
    return formula;
  }

  get total(): Any {
    throw new Error(`The ${this.constructor.name} class must implement the total attribute`);
  }

  get flavor(): string {
    return this.options.flavor || '';
  }

  get isDeterministic(): boolean {
    return true;
  }

  get resolver(): Any {
    return null;
  }

  evaluate(options: Any = {}): Any {
    if (this._evaluated) throw new Error(`The ${this.constructor.name} has already been evaluated and is now immutable`);
    this._evaluated = true;
    return this._evaluate(options);
  }

  _evaluate(_options?: Any): Any {
    return this;
  }

  static isFunction(term: Any): boolean {
    return term instanceof FunctionTerm;
  }

  static fromData(data: Any): Any {
    let cls = G.CONFIG?.Dice?.termTypes?.[data.class];
    if (!cls) cls = Object.values(G.CONFIG?.Dice?.terms ?? {}).find((item: Any) => item.name === data.class) ?? Die;
    return (cls as Any)._fromData(data);
  }

  static _fromData(data: Any): Any {
    if (data.roll && !(data.roll instanceof Roll)) data.roll = Roll.fromData(data.roll);
    const term = new (this as Any)(data);
    term._evaluated = data.evaluated ?? true;
    return term;
  }

  static fromJSON(json: string): Any {
    return this.fromData(JSON.parse(json));
  }

  toJSON(): Any {
    const data: Any = { class: this.constructor.name, options: this.options, evaluated: this._evaluated };
    for (const attribute of (this.constructor as Any).SERIALIZE_ATTRIBUTES) data[attribute] = this[attribute];
    return data;
  }
}

export class NumericTerm extends RollTerm {
  number: number;

  static override REGEXP = new RegExp(`^([0-9]+(?:\\.[0-9]+)?)${RollTerm.FLAVOR_REGEXP_STRING}?$`);
  static override SERIALIZE_ATTRIBUTES = ['number'];

  constructor(data: Any = {}) {
    super(data);
    this.number = Number(data.number);
  }

  override get expression(): string {
    return String(this.number);
  }

  override get total(): number {
    return this.number;
  }

  static matchTerm(expression: string): RegExpMatchArray | null {
    return expression.match(this.REGEXP);
  }

  static fromMatch(match: RegExpMatchArray): NumericTerm {
    return new this({ number: Number(match[1]), options: match[2] ? { flavor: match[2] } : {} });
  }
}

export class OperatorTerm extends RollTerm {
  operator: string;

  static PRECEDENCE: Record<string, number> = { '+': 10, '-': 10, '*': 20, '/': 20, '%': 20 };
  static OPERATORS = Object.keys(OperatorTerm.PRECEDENCE);
  static override REGEXP = new RegExp(OperatorTerm.OPERATORS.map((operator) => `\\${operator}`).join('|'), 'g');
  static override SERIALIZE_ATTRIBUTES = ['operator'];

  constructor(data: Any = {}) {
    super(data);
    this.operator = data.operator;
  }

  override get flavor(): string {
    return '';
  }

  override get expression(): string {
    return ` ${this.operator} `;
  }

  override get total(): string {
    return ` ${this.operator} `;
  }
}

export class StringTerm extends RollTerm {
  term: string;

  static override SERIALIZE_ATTRIBUTES = ['term'];

  constructor(data: Any = {}) {
    super(data);
    this.term = data.term;
  }

  override get expression(): string {
    return this.term;
  }

  override get total(): string {
    return this.term;
  }

  override get isDeterministic(): boolean {
    return true;
  }
}

export class DiceTerm extends RollTerm {
  number: Any;
  faces: Any;
  method: Any;
  modifiers: string[];
  results: Any[];

  static DENOMINATION = '';
  static MODIFIERS: Record<string, string> = {};
  static MODIFIERS_REGEXP_STRING = '([^ (){}[\\]+\\-*/]+)';
  static MODIFIER_REGEXP = /([A-z]+)([^A-z\s()+\-*/]+)?/g;
  static REGEXP_STRING = `^([0-9]+)?[dD]([A-z]|[0-9]+)${DiceTerm.MODIFIERS_REGEXP_STRING}?${RollTerm.FLAVOR_REGEXP_STRING}?$`;
  static override REGEXP = new RegExp(DiceTerm.REGEXP_STRING);
  static override SERIALIZE_ATTRIBUTES = ['number', 'faces', 'modifiers', 'results', 'method'];

  constructor(data: Any = {}) {
    super(data);
    this.number = data.number ?? 1;
    this.faces = data.faces ?? 6;
    this.method = data.method;
    this.modifiers = data.modifiers ?? [];
    this.results = data.results ?? [];
    if (this.results.length) this._evaluated = true;
  }

  get denomination(): string {
    return (this.constructor as Any).DENOMINATION;
  }

  get dice(): DiceTerm[] {
    return [this];
  }

  override get expression(): string {
    return `${this.number}${this.denomination || 'd'}${this.denomination ? '' : this.faces}${this.modifiers.join('')}`;
  }

  override get total(): Any {
    if (!this._evaluated) return undefined;
    let total = 0;
    for (const result of this.results) {
      if (!result.active) continue;
      if (result.count !== undefined) total += result.count;
      else total += result.result;
    }
    return total;
  }

  get values(): number[] {
    return this.results.filter((result) => result.active).map((result) => result.result);
  }

  override get isDeterministic(): boolean {
    return false;
  }

  override _evaluate(options: Any = {}): Any {
    if (typeof this.number !== 'number') this.number = Number(this.number) || 0;
    if (typeof this.faces !== 'number') this.faces = Number(this.faces) || 0;
    if (Math.abs(this.number) > 999) throw new Error('You may not evaluate a DiceTerm with more than 999 requested results');
    for (let count = this.results.length; count < this.number; count++) this.roll(options);
    this._evaluateModifiers();
    return this;
  }

  /** Число на одном кубике: случайное, наименьшее или наибольшее. */
  roll(options: Any = {}): Any {
    const roll: Any = { result: undefined, active: true };
    if (options.minimize) roll.result = Math.min(1, this.faces);
    else if (options.maximize) roll.result = this.faces;
    else roll.result = this.randomFace();
    this.results.push(roll);
    return roll;
  }

  randomFace(): number {
    while (physicalDice.length) {
      const value = Math.trunc(Number(physicalDice.shift()));
      if (value >= 1 && value <= this.faces) return value;
    }
    return Math.ceil(randomSource.uniform() * this.faces) || 1;
  }

  getResultLabel(result: Any): string {
    return String(result.result);
  }

  getResultCSS(): string[] {
    return [];
  }

  getTooltipData(): Any {
    return { formula: this.expression, total: this.total, faces: this.faces, flavor: this.flavor, rolls: this.results.map((result) => ({ result: this.getResultLabel(result), classes: '' })) };
  }

  /** Поддержаны самые ходовые добавки: kh/k (оставить старшие), kl (младшие), dl/d (убрать младшие), dh (убрать старшие). */
  _evaluateModifiers(): void {
    for (const modifier of this.modifiers) {
      const match = /^(kh|kl|k|dh|dl|d)(\d+)?$/i.exec(modifier);
      if (!match) continue;
      const kind = match[1]!.toLowerCase();
      const count = Number(match[2] ?? 1);
      const active = this.results.filter((result) => result.active).sort((a, b) => a.result - b.result);
      let drop: Any[] = [];
      if (kind === 'kh' || kind === 'k') drop = active.slice(0, Math.max(0, active.length - count));
      else if (kind === 'kl') drop = active.slice(count);
      else if (kind === 'dl' || kind === 'd') drop = active.slice(0, count);
      else if (kind === 'dh') drop = active.slice(Math.max(0, active.length - count));
      for (const result of drop) {
        result.active = false;
        result.discarded = true;
      }
    }
  }

  static matchTerm(expression: string, options: { imputeNumber?: boolean } = {}): RegExpMatchArray | null {
    const match = expression.match(this.REGEXP);
    if (!match) return null;
    if (match[1] === undefined && !(options.imputeNumber ?? true)) return null;
    return match;
  }

  static fromMatch(match: RegExpMatchArray): DiceTerm {
    const [number, denomination, modifiers, flavor] = match.slice(1);
    const numeric = Number(denomination);
    const isNumeric = !Number.isNaN(numeric) && denomination !== undefined && denomination !== '';
    const cls: Any = isNumeric ? (G.CONFIG?.Dice?.terms?.d ?? Die) : (G.CONFIG?.Dice?.terms?.[String(denomination).toLowerCase()] ?? Die);
    return new cls({
      number: number === undefined ? 1 : Number(number),
      faces: isNumeric ? numeric : undefined,
      modifiers: Array.from((modifiers ?? '').matchAll(this.MODIFIER_REGEXP)).map((item) => item[0]),
      options: flavor ? { flavor } : {},
    });
  }
}

export class Die extends DiceTerm {
  static override DENOMINATION = 'd';
  static override MODIFIERS = { k: 'keep', kh: 'keep', kl: 'keep', d: 'drop', dh: 'drop', dl: 'drop' };

  override get expression(): string {
    return `${this.number}d${this.faces}${this.modifiers.join('')}`;
  }
}

export class Coin extends DiceTerm {
  static override DENOMINATION = 'c';

  constructor(data: Any = {}) {
    super({ ...data, faces: 2 });
  }

  override get expression(): string {
    return `${this.number}dc${this.modifiers.join('')}`;
  }

  override roll(options: Any = {}): Any {
    const roll: Any = { result: undefined, active: true };
    if (options.minimize) roll.result = 0;
    else if (options.maximize) roll.result = 1;
    else roll.result = Math.round(randomSource.uniform());
    this.results.push(roll);
    return roll;
  }
}

export class FateDie extends DiceTerm {
  static override DENOMINATION = 'f';

  constructor(data: Any = {}) {
    super({ ...data, faces: 3 });
  }

  override get expression(): string {
    return `${this.number}df${this.modifiers.join('')}`;
  }

  override roll(options: Any = {}): Any {
    const roll: Any = { result: undefined, active: true };
    if (options.minimize) roll.result = -1;
    else if (options.maximize) roll.result = 1;
    else roll.result = Math.ceil(randomSource.uniform() * 3) - 2;
    this.results.push(roll);
    return roll;
  }
}

export class ParentheticalTerm extends RollTerm {
  term: string;
  roll: Any;

  static override SERIALIZE_ATTRIBUTES = ['term', 'roll'];

  constructor(data: Any = {}) {
    super(data);
    this.term = data.term;
    this.roll = data.roll;
    if (this.roll) {
      this.term = this.roll.formula;
      this._evaluated = this.roll._evaluated;
    }
  }

  get dice(): DiceTerm[] {
    return this.roll?.dice ?? [];
  }

  override get expression(): string {
    return `(${this.term})`;
  }

  override get total(): Any {
    return this.roll?.total;
  }

  override get isDeterministic(): boolean {
    return Roll.create(this.term).isDeterministic;
  }

  override _evaluate(options: Any = {}): Any {
    const roll = this.roll ?? Roll.create(this.term);
    this.roll = roll.evaluateSync(options);
    this.term = roll.formula;
    return this;
  }
}

export class FunctionTerm extends RollTerm {
  fn: string;
  terms: string[];
  rolls: Any[];
  result: Any;

  static override SERIALIZE_ATTRIBUTES = ['fn', 'terms', 'rolls', 'result'];

  constructor(data: Any = {}) {
    super(data);
    this.fn = data.fn;
    this.terms = data.terms ?? [];
    this.rolls = data.rolls ?? [];
    this.result = data.result;
  }

  get dice(): DiceTerm[] {
    return this.rolls.flatMap((roll) => roll.dice);
  }

  override get expression(): string {
    return `${this.fn}(${this.terms.join(',')})`;
  }

  override get total(): Any {
    return this.result;
  }

  override get isDeterministic(): boolean {
    return this.terms.every((term) => Roll.create(term).isDeterministic);
  }

  override _evaluate(options: Any = {}): Any {
    this.rolls = this.terms.map((term) => Roll.create(term).evaluateSync({ ...options, allowStrings: true }));
    const args = this.rolls.map((roll) => roll.total);
    const fn = (Roll.MATH_PROXY as Any)[this.fn] ?? (Math as Any)[this.fn];
    if (typeof fn !== 'function') throw new Error(`Неизвестная функция в формуле: ${this.fn}`);
    this.result = fn(...args);
    return this;
  }
}

export class PoolTerm extends RollTerm {
  terms: string[];
  modifiers: string[];
  rolls: Any[];
  results: Any[];

  static override REGEXP = new RegExp(`^{([^}]+)}${DiceTerm.MODIFIERS_REGEXP_STRING}?${RollTerm.FLAVOR_REGEXP_STRING}?$`);
  static override SERIALIZE_ATTRIBUTES = ['terms', 'modifiers', 'rolls', 'results'];

  constructor(data: Any = {}) {
    super(data);
    this.terms = data.terms ?? [];
    this.modifiers = data.modifiers ?? [];
    this.rolls = data.rolls ?? [];
    this.results = data.results ?? [];
    if (this.results.length) this._evaluated = true;
  }

  get dice(): DiceTerm[] {
    return this.rolls.flatMap((roll) => roll.dice);
  }

  override get expression(): string {
    return `{${this.terms.join(',')}}${this.modifiers.join('')}`;
  }

  override get total(): Any {
    if (!this._evaluated) return undefined;
    return this.results.reduce((total, result) => (result.active ? total + (result.count ?? result.result) : total), 0);
  }

  get values(): number[] {
    return this.results.filter((result) => result.active).map((result) => result.result);
  }

  override get isDeterministic(): boolean {
    return this.terms.every((term) => Roll.create(term).isDeterministic);
  }

  /**
   * Вложенные броски считаются по очереди и с ожиданием: части формулы урона PF2e (например, удвоение при
   * критическом попадании) вычисляются асинхронно, а числа с настоящих кубиков должны идти строго по порядку.
   */
  override async _evaluate(options: Any = {}): Promise<Any> {
    this.rolls = this.terms.map((term, index) => this.rolls[index] ?? Roll.create(term));
    for (const roll of this.rolls) {
      if (!roll._evaluated) await roll.evaluate(options);
      this.results.push({ result: roll.total, active: true });
    }
    for (const modifier of this.modifiers) {
      const match = /^(kh|kl|k|dh|dl|d)(\d+)?$/i.exec(modifier);
      if (!match) continue;
      const kind = match[1]!.toLowerCase();
      const count = Number(match[2] ?? 1);
      const active = this.results.filter((result) => result.active).sort((a, b) => a.result - b.result);
      let drop: Any[] = [];
      if (kind === 'kh' || kind === 'k') drop = active.slice(0, Math.max(0, active.length - count));
      else if (kind === 'kl') drop = active.slice(count);
      else if (kind === 'dl' || kind === 'd') drop = active.slice(0, count);
      else if (kind === 'dh') drop = active.slice(Math.max(0, active.length - count));
      for (const result of drop) result.active = false;
    }
    return this;
  }

  static override _fromData(data: Any): Any {
    data.rolls = (data.rolls ?? []).map((roll: Any) => (roll instanceof Roll ? roll : Roll.fromData(roll)));
    return super._fromData(data);
  }
}

// --- Бросок -----------------------------------------------------------------------------------------

export class Roll {
  data: Any;
  options: Any;
  terms: Any[];
  _dice: Any[] = [];
  _formula: string;
  _evaluated = false;
  _total: Any = undefined;
  _root: Any = undefined;
  _resolver: Any = undefined;
  [key: string]: Any;

  static MATH_PROXY: Any = new Proxy(Math, {
    has: () => true,
    get: (target: Any, name: string) => target[name],
  });
  static CHAT_TEMPLATE = 'templates/dice/roll.html';
  static TOOLTIP_TEMPLATE = 'templates/dice/tooltip.html';
  static RESOLVERS = new Map();

  constructor(formula: string, data: Any = {}, options: Any = {}) {
    this.data = this._prepareData(data);
    this.options = options;
    this.terms = (this.constructor as Any).parse(formula, this.data);
    this._formula = this.resetFormula();
  }

  _prepareData(data: Any): Any {
    return data;
  }

  get dice(): Any[] {
    return this._dice.concat(
      this.terms.reduce((dice: Any[], term: Any) => {
        if (term instanceof DiceTerm) dice.push(term);
        else if (Array.isArray(term?.dice)) dice.push(...term.dice);
        return dice;
      }, []),
    );
  }

  get formula(): string {
    return (this.constructor as Any).getFormula(this.terms);
  }

  get result(): string {
    return this.terms.map((term) => term.total).join('');
  }

  get total(): Any {
    return this._total;
  }

  get product(): Any {
    return this._total;
  }

  get isDeterministic(): boolean {
    return this.terms.every((term) => term.isDeterministic);
  }

  clone(): Any {
    return new (this.constructor as Any)(this._formula, this.data, this.options);
  }

  async evaluate(options: Any = {}): Promise<this> {
    if (this._evaluated) throw new Error(`The ${this.constructor.name} has already been evaluated and is now immutable`);
    this._evaluated = true;
    await this._evaluate(options);
    return this;
  }

  evaluateSync(options: Any = {}): this {
    if (this._evaluated) throw new Error(`The ${this.constructor.name} has already been evaluated and is now immutable`);
    this._evaluated = true;
    for (const term of this.terms) if (!term._evaluated) term.evaluate(options);
    this._total = this._evaluateTotal();
    return this;
  }

  async _evaluate(options: Any = {}): Promise<this> {
    for (const term of this.terms) if (!term._evaluated) await term.evaluate(options);
    this._total = await this._evaluateASTAsync(null, options);
    return this;
  }

  /**
   * В Foundry итог броска считается здесь, и система PF2e его переопределяет: урон после штрафов
   * не бывает меньше 1 (DamageRoll ставит 1 и запоминает options.increasedFrom). Своего дерева
   * выражения у нас нет — узел не нужен, итог тот же, что у _evaluateTotal.
   */
  async _evaluateASTAsync(_node: Any, _options: Any = {}): Promise<Any> {
    return this._evaluateTotal();
  }

  _evaluateTotal(): Any {
    const expression = this.terms.map((term) => term.total).join(' ');
    const total = (this.constructor as Any).safeEval(expression);
    if (typeof total !== 'number' || Number.isNaN(total)) throw new Error(`Формула «${this.formula}» дала не число`);
    return total;
  }

  async roll(options: Any = {}): Promise<this> {
    return this.evaluate(options);
  }

  async reroll(options: Any = {}): Promise<Any> {
    return this.clone().evaluate(options);
  }

  alter(multiply: number, add: number, options: { multiplyNumeric?: boolean } = {}): this {
    if (this._evaluated) throw new Error('You may not alter a Roll which has already been evaluated');
    this.terms = this.terms.map((term) => {
      if (term instanceof DiceTerm) {
        term.number = Math.max(0, term.number * multiply + add);
      } else if (term instanceof NumericTerm && options.multiplyNumeric) {
        term.number *= multiply;
      }
      return term;
    });
    this.resetFormula();
    return this;
  }

  resetFormula(): string {
    return (this._formula = (this.constructor as Any).getFormula(this.terms));
  }

  static get defaultImplementation(): Any {
    return G.CONFIG?.Dice?.rolls?.[0] ?? Roll;
  }

  static create(formula: string, data: Any = {}, options: Any = {}): Any {
    const cls = this.defaultImplementation;
    return new cls(formula, data, options);
  }

  static getFormula(terms: Any[]): string {
    return terms.map((term) => term.formula).join('');
  }

  /** Считает арифметическое выражение из чисел, скобок и функций Math — без выполнения произвольного кода. */
  static safeEval(expression: string): Any {
    if (!/^[\s\d.+\-*/%(),a-zA-Z_]*$/.test(expression)) throw new Error(`Недопустимое выражение: ${expression}`);
    const names = [...new Set(expression.match(/[a-zA-Z_][a-zA-Z0-9_]*/g) ?? [])];
    for (const name of names) {
      if (typeof (Math as Any)[name] === 'undefined') throw new Error(`Неизвестное имя в выражении: ${name}`);
    }
    const evaluator = new Function(...names, `"use strict"; return (${expression || 0});`);
    return evaluator(...names.map((name) => (Math as Any)[name]));
  }

  static replaceFormulaData(formula: string, data: Any, options: { missing?: Any; warn?: boolean } = {}): string {
    return formula.replace(/@([a-z.0-9_-]+)/gi, (match, term: string) => {
      const value = getProperty(data, term);
      if (value === null || value === undefined) return options.missing !== undefined ? String(options.missing) : match;
      switch (getType(value)) {
        case 'string':
          return value.trim();
        case 'number':
        case 'boolean':
          return String(value);
        case 'Object':
          return value.constructor?.name !== 'Object' ? value.toString() : '0';
        case 'Set':
          return Array.from(value).join(', ');
        case 'Array':
          return value.join(', ');
        default:
          return String(value);
      }
    });
  }

  static validate(formula: string): boolean {
    try {
      const terms = this.parse(formula, {});
      return terms.length > 0 && !terms.some((term: Any) => term instanceof StringTerm);
    } catch {
      return false;
    }
  }

  static parse(formula: string, data: Any): Any[] {
    if (formula === null || formula === undefined) return [];
    let text = this.replaceFormulaData(String(formula), data ?? {}, { missing: '0' }).trim();
    if (!text) return [];
    text = text.replace(/\s+/g, ' ');
    return parseFormula(text);
  }

  static simplifyTerms(terms: Any[]): Any[] {
    return terms;
  }

  static fromTerms(terms: Any[], options: Any = {}): Any {
    const formula = this.getFormula(terms);
    // Через конструктор, как в Foundry: наследники (урон PF2e) заполняют в нём свои поля — тип урона, материалы.
    const roll: Any = new (this as Any)(formula, {}, options);
    roll.terms = terms;
    roll._dice = [];
    roll._formula = formula;
    roll._evaluated = terms.length > 0 && terms.every((term) => term._evaluated);
    roll._total = roll._evaluated ? roll._evaluateTotal() : undefined;
    return roll;
  }

  static fromData(data: Any): Any {
    const cls: Any = (G.CONFIG?.Dice?.rolls ?? []).find((item: Any) => item.name === data.class) ?? this;
    const roll = new cls(data.formula, data.data ?? {}, data.options ?? {});
    roll._total = data.total;
    roll._dice = (data.dice ?? []).map((term: Any) => (term instanceof RollTerm ? term : DiceTerm.fromData(term)));
    roll.terms = (data.terms ?? []).map((term: Any) => (term instanceof RollTerm ? term : term.class ? RollTerm.fromData(term) : term));
    roll._evaluated = data.evaluated ?? true;
    return roll;
  }

  static fromJSON(json: string): Any {
    return this.fromData(JSON.parse(json));
  }

  toJSON(): Any {
    return {
      class: this.constructor.name,
      options: this.options,
      dice: this._dice,
      formula: this._formula,
      terms: this.terms.map((term) => (typeof term.toJSON === 'function' ? term.toJSON() : term)),
      total: this._total,
      evaluated: this._evaluated,
    };
  }

  toAnchor(): Any {
    return null;
  }

  async getTooltip(): Promise<string> {
    return '';
  }

  async render(): Promise<string> {
    return String(this.total ?? '');
  }

  /**
   * Превращает бросок в сообщение журнала. create: false — вернуть только данные сообщения, не создавая его
   * (так система собирает сообщение об уроне, чтобы дополнить и создать самой).
   */
  async toMessage(messageData: Any = {}, options: Any = {}): Promise<Any> {
    if (!this._evaluated) await this.evaluate();
    const cls = G.CONFIG?.ChatMessage?.documentClass;
    if (!cls) return null;
    const data = { author: G.game?.user?.id ?? null, content: String(this.total ?? ''), ...messageData, rolls: [this.toJSON()] };
    if (options.create === false) return new cls(data).toObject();
    return cls.create(data, { messageMode: options.messageMode ?? options.rollMode });
  }
}

// --- Разбор формулы ---------------------------------------------------------------------------------

function parseFormula(text: string): Any[] {
  const terms: Any[] = [];
  let index = 0;
  const peekFlavor = (): string | undefined => {
    if (text[index] !== '[') return undefined;
    const end = text.indexOf(']', index);
    if (end < 0) return undefined;
    const flavor = text.slice(index + 1, end);
    index = end + 1;
    return flavor;
  };
  const matching = (open: string, close: string): number => {
    let depth = 0;
    for (let at = index; at < text.length; at++) {
      if (text[at] === open) depth++;
      else if (text[at] === close && --depth === 0) return at;
    }
    throw new Error(`Непарная скобка в формуле: ${text}`);
  };
  const splitArgs = (inner: string): string[] => {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const char of inner) {
      if (char === '(' || char === '{') depth++;
      if (char === ')' || char === '}') depth--;
      if (char === ',' && depth === 0) {
        parts.push(current.trim());
        current = '';
      } else current += char;
    }
    if (current.trim()) parts.push(current.trim());
    return parts;
  };

  while (index < text.length) {
    const char = text[index]!;
    if (char === ' ') {
      index++;
      continue;
    }
    const previous = terms[terms.length - 1];
    const expectValue = !previous || previous instanceof OperatorTerm;

    if ('+-*/%'.includes(char)) {
      // Знак перед значением: «-5» или «+ -2».
      if (expectValue && (char === '-' || char === '+')) {
        if (char === '-') {
          terms.push(new NumericTerm({ number: 0 }));
          terms.push(new OperatorTerm({ operator: '-' }));
        }
        index++;
        continue;
      }
      terms.push(new OperatorTerm({ operator: char }));
      index++;
      continue;
    }

    if (char === '(') {
      const end = matching('(', ')');
      const inner = text.slice(index + 1, end);
      index = end + 1;
      // Скобка сразу перед «d»: «(2)d6» — число кубиков задано выражением.
      const diceTail = /^d(\d+)([a-z0-9<>=]*)/i.exec(text.slice(index));
      if (diceTail) {
        index += diceTail[0].length;
        const count = Number(Roll.safeEval(inner));
        const flavor = peekFlavor();
        terms.push(new Die({ number: count, faces: Number(diceTail[1]), modifiers: diceTail[2] ? [diceTail[2]] : [], options: flavor ? { flavor } : {} }));
        continue;
      }
      const flavor = peekFlavor();
      terms.push(new ParentheticalTerm({ term: inner, options: flavor ? { flavor } : {} }));
      continue;
    }

    if (char === '{') {
      const end = matching('{', '}');
      const inner = text.slice(index + 1, end);
      index = end + 1;
      const modifiers = /^[a-z]+\d*/i.exec(text.slice(index));
      if (modifiers) index += modifiers[0].length;
      const flavor = peekFlavor();
      terms.push(new PoolTerm({ terms: splitArgs(inner), modifiers: modifiers ? [modifiers[0]] : [], options: flavor ? { flavor } : {} }));
      continue;
    }

    const rest = text.slice(index);
    const dice = /^(\d+)?d(\d+|[cf])((?:[a-z]+\d*|[<>=]+\d+)*)/i.exec(rest);
    if (dice && (dice[1] !== undefined || expectValue)) {
      index += dice[0].length;
      const flavor = peekFlavor();
      const denomination = dice[2]!.toLowerCase();
      const options = flavor ? { flavor } : {};
      const number = dice[1] === undefined ? 1 : Number(dice[1]);
      const modifiers = dice[3] ? (dice[3].match(/[a-z]+\d*|[<>=]+\d+/gi) ?? []) : [];
      if (denomination === 'c') terms.push(new Coin({ number, modifiers, options }));
      else if (denomination === 'f') terms.push(new FateDie({ number, modifiers, options }));
      else terms.push(new Die({ number, faces: Number(denomination), modifiers, options }));
      continue;
    }

    const number = /^\d+(?:\.\d+)?/.exec(rest);
    if (number) {
      index += number[0].length;
      const flavor = peekFlavor();
      terms.push(new NumericTerm({ number: Number(number[0]), options: flavor ? { flavor } : {} }));
      continue;
    }

    const name = /^[a-zA-Z_][a-zA-Z0-9_.]*/.exec(rest);
    if (name) {
      index += name[0].length;
      if (text[index] === '(') {
        const end = matching('(', ')');
        const inner = text.slice(index + 1, end);
        index = end + 1;
        const flavor = peekFlavor();
        terms.push(new FunctionTerm({ fn: name[0], terms: splitArgs(inner), options: flavor ? { flavor } : {} }));
      } else {
        terms.push(new StringTerm({ term: name[0] }));
      }
      continue;
    }

    // Непонятный знак: сохраняем как текст, чтобы формула считалась неверной, а не падала.
    terms.push(new StringTerm({ term: char }));
    index++;
  }
  return terms;
}

/** Генератор случайных чисел с зерном: для повторяемых проверок. */
export class MersenneTwister {
  #state: number;

  constructor(seed = Date.now()) {
    this.#state = seed >>> 0;
  }

  random(): number {
    // Простой повторяемый генератор (mulberry32): статистического качества для проверок достаточно.
    this.#state = (this.#state + 0x6d2b79f5) >>> 0;
    let t = this.#state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  static random(): number {
    return Math.random();
  }
}
