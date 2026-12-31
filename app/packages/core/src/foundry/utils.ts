/**
 * Прослойка вместо Foundry: вспомогательные функции (в Foundry — foundry.utils).
 *
 * Код системы PF2e написан в расчёте на программу Foundry. Самой Foundry у нас нет и её код закрыт,
 * поэтому всё, что системе нужно от неё для расчётов, написано здесь заново — по открытому описанию
 * её интерфейса (папка types/foundry в исходниках PF2e) и по поведению, которого ждёт код PF2e.
 * Слияние и сравнение объектов сверены со вспомогательным файлом самой PF2e (build/lib/foundry-utils.ts, Apache 2.0).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

export type Any = any;

// --- Операторы изменения данных (Foundry 14): «удалить ключ» и «заменить целиком» -------------------

export class DataFieldOperator {
  value: Any;

  constructor(value?: Any) {
    this.value = value;
  }

  static create(value?: Any): Any {
    return new (this as Any)(value);
  }

  /** Значение внутри оператора; для обычного значения — оно само. */
  static get(operator: Any): Any {
    return operator instanceof DataFieldOperator ? operator.value : operator;
  }

  static set(operator: Any, value: Any): Any {
    operator.value = value;
    return operator;
  }

  toJSON(): Any {
    return { __operator__: this.constructor.name, value: this.value };
  }
}

export class ForcedDeletion extends DataFieldOperator {}

export class ForcedReplacement extends DataFieldOperator {}

export const _del = new ForcedDeletion();
export const _replace = (value: Any): ForcedReplacement => new ForcedReplacement(value);

const isDeletionKey = (key: string): boolean => typeof key === 'string' && key[1] === '=' && (key[0] === '=' || key[0] === '-');

// --- Типы и копирование -----------------------------------------------------------------------------

export class Color extends Number {
  static from(color: Any): Color {
    if (color === null || color === undefined) return new Color(NaN);
    if (color instanceof Color) return color;
    if (typeof color === 'string') return new Color(parseInt(color.replace(/^#/, ''), 16));
    if (Array.isArray(color)) return new Color((Math.round(color[0] * 255) << 16) + (Math.round(color[1] * 255) << 8) + Math.round(color[2] * 255));
    return new Color(Number(color));
  }

  static fromString(color: string): Color {
    return Color.from(color);
  }

  get valid(): boolean {
    return !Number.isNaN(this.valueOf());
  }

  get css(): string {
    return `#${this.valueOf().toString(16).padStart(6, '0')}`;
  }

  get rgb(): [number, number, number] {
    const value = this.valueOf();
    return [((value >> 16) & 0xff) / 255, ((value >> 8) & 0xff) / 255, (value & 0xff) / 255];
  }

  override toString(): string {
    return this.valid ? this.css : '';
  }

  toJSON(): string | null {
    return this.valid ? this.css : null;
  }

  equals(other: Any): boolean {
    return this.valueOf() === Number(other);
  }
}

export function getType(variable: Any): string {
  const typeOf = typeof variable;
  if (typeOf !== 'object') return typeOf;
  if (variable === null) return 'null';
  if (!variable.constructor) return 'Object';
  if (variable.constructor === Object) return 'Object';
  if (Array.isArray(variable)) return 'Array';
  if (variable instanceof Set) return 'Set';
  if (variable instanceof Map) return 'Map';
  if (variable instanceof Promise) return 'Promise';
  if (variable instanceof Error) return 'Error';
  if (variable instanceof Color) return 'number';
  const element = (globalThis as Any).HTMLElement;
  if (element && variable instanceof element) return 'HTMLElement';
  return 'Object';
}

const isPlain = (value: Any): boolean => typeof value === 'object' && value !== null && (value.constructor === Object || !value.constructor) && !Array.isArray(value);

export function deepClone(original: Any, options: { strict?: boolean; _d?: number } = {}): Any {
  const depth = options._d ?? 0;
  if (depth > 100) throw new Error('Maximum depth exceeded. Be sure your object does not contain cyclical data structures.');
  if (typeof original !== 'object' || original === null) return original;
  if (Array.isArray(original)) return original.map((item) => deepClone(item, { strict: options.strict, _d: depth + 1 }));
  if (original instanceof Date) return new Date(original);
  if (original.constructor && original.constructor !== Object) {
    if (options.strict) throw new Error('deepClone cannot clone advanced objects');
    return original;
  }
  const clone: Any = {};
  for (const key of Object.keys(original)) clone[key] = deepClone(original[key], { strict: options.strict, _d: depth + 1 });
  return clone;
}

export function duplicate(original: Any): Any {
  return JSON.parse(JSON.stringify(original));
}

export function isEmpty(value: Any): boolean {
  switch (getType(value)) {
    case 'undefined':
    case 'null':
      return true;
    case 'Array':
      return value.length === 0;
    case 'Object':
      return Object.keys(value).length === 0;
    case 'Set':
    case 'Map':
      return value.size === 0;
    default:
      return false;
  }
}

// --- Доступ по пути «a.b.c» -------------------------------------------------------------------------

export function getProperty(object: Any, key: string): Any {
  if (!key || object === null || object === undefined) return undefined;
  if (key in Object(object)) return object[key];
  let target = object;
  for (const part of key.split('.')) {
    if (target === null || target === undefined) return undefined;
    const type = typeof target;
    if (type !== 'object' && type !== 'function') return undefined;
    if (part in target) target = target[part];
    else return undefined;
  }
  return target;
}

export function hasProperty(object: Any, key: string): boolean {
  if (!key || object === null || object === undefined) return false;
  if (key in Object(object)) return true;
  let target = object;
  for (const part of key.split('.')) {
    if (target === null || target === undefined) return false;
    const type = typeof target;
    if (type !== 'object' && type !== 'function') return false;
    if (part in target) target = target[part];
    else return false;
  }
  return true;
}

export function setProperty(object: Any, key: string, value: Any): boolean {
  if (!key) return false;
  let target = object;
  if (key.includes('.')) {
    const parts = key.split('.');
    key = parts.pop()!;
    for (const part of parts) {
      if (!Object.prototype.hasOwnProperty.call(target, part) || target[part] === null || typeof target[part] !== 'object') target[part] = {};
      target = target[part];
    }
  }
  if (!(key in target) || target[key] !== value) {
    target[key] = value;
    return true;
  }
  return false;
}

export function deleteProperty(object: Any, key: string): boolean {
  if (!key || !object) return false;
  const parts = key.split('.');
  const last = parts.pop()!;
  let target = object;
  for (const part of parts) {
    if (target === null || typeof target !== 'object' || !(part in target)) return false;
    target = target[part];
  }
  if (target === null || typeof target !== 'object' || !(last in target)) return false;
  delete target[last];
  return true;
}

export function expandObject(obj: Any, depth = 0): Any {
  if (depth > 32) throw new Error('Maximum object expansion depth exceeded');
  const expand = (value: Any, d: number): Any => {
    if (Array.isArray(value)) return value.map((item) => expand(item, d + 1));
    if (!isPlain(value)) return value;
    return expandObject(value, d + 1);
  };
  const expanded: Any = {};
  for (const [key, value] of Object.entries(obj)) setProperty(expanded, key, expand(value, depth));
  return expanded;
}

export function flattenObject(obj: Any, depth = 0): Any {
  const flat: Any = {};
  if (depth > 100) throw new Error('Maximum depth exceeded');
  for (const [key, value] of Object.entries(obj)) {
    if (isPlain(value)) {
      if (isEmpty(value)) flat[key] = value;
      const inner = flattenObject(value, depth + 1);
      for (const [innerKey, innerValue] of Object.entries(inner)) flat[`${key}.${innerKey}`] = innerValue;
    } else {
      flat[key] = value;
    }
  }
  return flat;
}

// --- Слияние и сравнение ----------------------------------------------------------------------------

export interface MergeOptions {
  insertKeys?: boolean;
  insertValues?: boolean;
  overwrite?: boolean;
  recursive?: boolean;
  inplace?: boolean;
  enforceTypes?: boolean;
  /** Обрабатывать удаления и замены: ключи «-=имя», «==имя» и операторы _del, _replace. */
  performDeletions?: boolean;
  applyOperators?: boolean;
}

/** Убирает из значения служебные записи: удалённые ключи пропадают, замены раскрываются. */
export function applyDataOperators(value: Any): Any {
  if (value instanceof ForcedReplacement) return applyDataOperators(value.value);
  if (Array.isArray(value)) return value.map(applyDataOperators);
  if (!isPlain(value)) return value;
  const clone: Any = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (item instanceof ForcedDeletion) continue;
    if (isDeletionKey(key)) {
      if (key[0] === '=') clone[key.slice(2)] = applyDataOperators(item);
      continue;
    }
    clone[key] = applyDataOperators(item);
  }
  return clone;
}

export function mergeObject(original: Any, other: Any = {}, options: MergeOptions = {}, depth = 0): Any {
  other = other || {};
  if (!(original instanceof Object) || !(other instanceof Object)) throw new Error('One of original or other are not Objects!');
  const settings = {
    insertKeys: options.insertKeys ?? true,
    insertValues: options.insertValues ?? true,
    overwrite: options.overwrite ?? true,
    recursive: options.recursive ?? true,
    inplace: options.inplace ?? true,
    enforceTypes: options.enforceTypes ?? false,
    operators: (options.performDeletions ?? false) || (options.applyOperators ?? false),
  };

  if (depth === 0) {
    if (Object.keys(other).some((key) => key.includes('.'))) other = expandObject(other);
    if (Object.keys(original).some((key) => key.includes('.'))) {
      const expanded = expandObject(original);
      if (settings.inplace) {
        for (const key of Object.keys(original)) delete original[key];
        Object.assign(original, expanded);
      } else {
        original = expanded;
      }
    } else if (!settings.inplace) {
      original = deepClone(original);
    }
  }

  for (const key of Object.keys(other)) {
    const value = other[key];
    // Операторы Foundry 14 и их старая запись ключами.
    if (settings.operators) {
      if (value instanceof ForcedDeletion) {
        delete original[key];
        continue;
      }
      if (value instanceof ForcedReplacement) {
        original[key] = applyDataOperators(value.value);
        continue;
      }
      if (key.startsWith('-=')) {
        delete original[key.slice(2)];
        continue;
      }
      if (key.startsWith('==')) {
        original[key.slice(2)] = applyDataOperators(value);
        continue;
      }
    }
    if (Object.prototype.hasOwnProperty.call(original, key)) mergeUpdate(original, key, value, settings, depth + 1);
    else mergeInsert(original, key, value, settings, depth + 1);
  }
  return original;
}

type MergeSettings = { insertKeys: boolean; insertValues: boolean; overwrite: boolean; recursive: boolean; inplace: boolean; enforceTypes: boolean; operators: boolean };

function mergeInsert(original: Any, key: string, value: Any, settings: MergeSettings, depth: number): void {
  const canInsert = (depth <= 1 && settings.insertKeys) || (depth > 1 && settings.insertValues);
  if (!canInsert) return;
  if (isPlain(value)) {
    original[key] = mergeObject({}, value, { insertKeys: true, inplace: true, performDeletions: settings.operators });
    return;
  }
  original[key] = value;
}

function mergeUpdate(original: Any, key: string, value: Any, settings: MergeSettings, depth: number): void {
  const existing = original[key];
  if (isPlain(value) && isPlain(existing) && settings.recursive) {
    mergeObject(existing, value, { ...settings, performDeletions: settings.operators, inplace: true }, depth);
    return;
  }
  if (settings.overwrite) {
    if (existing !== undefined && getType(value) !== getType(existing) && settings.enforceTypes) throw new Error('Mismatched data types encountered during object merge.');
    original[key] = settings.operators ? applyDataOperators(value) : value;
  }
}

export function objectsEqual(a: Any, b: Any): boolean {
  if (a === null || b === null) return a === b;
  if (getType(a) !== 'Object' || getType(b) !== 'Object') return a === b;
  if (Object.keys(a).length !== Object.keys(b).length) return false;
  return Object.entries(a).every(([key, v0]: [string, Any]) => {
    const v1 = b[key];
    const t0 = getType(v0);
    if (t0 !== getType(v1)) return false;
    if (typeof v0?.equals === 'function') return v0.equals(v1);
    if (t0 === 'Object') return objectsEqual(v0, v1);
    return v0 === v1;
  });
}

function arrayEquals(array: Any[], other: Any): boolean {
  if (!Array.isArray(other) || other.length !== array.length) return false;
  return array.every((v0, index) => {
    const v1 = other[index];
    const t0 = getType(v0);
    if (t0 !== getType(v1)) return false;
    if (typeof v0?.equals === 'function') return v0.equals(v1);
    if (t0 === 'Object') return objectsEqual(v0, v1);
    return v0 === v1;
  });
}

/** Равны ли два значения: массивы и простые объекты сравниваются по содержимому. */
export function equals(a: Any, b: Any): boolean {
  const type = getType(a);
  if (type !== getType(b)) return false;
  if (type === 'Array') return arrayEquals(a, b);
  if (type === 'Object') return objectsEqual(a, b);
  if (type === 'Set') return a.size === b.size && [...a].every((item) => b.has(item));
  if (a !== null && a !== undefined && typeof a.equals === 'function') return a.equals(b);
  return a === b;
}

export function diffObject(original: Any, other: Any, options: { inner?: boolean; deletionKeys?: boolean } = {}): Any {
  const inner = options.inner ?? false;
  const deletionKeys = options.deletionKeys ?? false;
  const difference = (v0: Any, v1: Any): [boolean, Any] => {
    if (v1 instanceof DataFieldOperator) return [true, v1];
    const t0 = getType(v0);
    const t1 = getType(v1);
    if (t0 !== t1) return [true, v1];
    if (t0 === 'null' || t0 === 'undefined') return [v0 !== v1, v1];
    if (typeof v0.equals === 'function') return [!v0.equals(v1), v1];
    if (Array.isArray(v0)) return [!arrayEquals(v0, v1), v1];
    if (t0 === 'Object') {
      if (isEmpty(v1)) return [!isEmpty(v0) && false, {}];
      if (isEmpty(v0)) return [true, v1];
      const diff = diffObject(v0, v1, { inner, deletionKeys });
      return [!isEmpty(diff), diff];
    }
    return [v0.valueOf() !== v1.valueOf(), v1];
  };
  const result: Any = {};
  for (const key of Object.keys(other)) {
    if (isDeletionKey(key) && key[0] === '-') {
      if (deletionKeys && key.slice(2) in original) result[key] = other[key];
      continue;
    }
    if (other[key] instanceof ForcedDeletion) {
      if (key in original) result[key] = other[key];
      continue;
    }
    if (inner && !(key in original)) continue;
    const [isDifferent, value] = difference(original[key], other[key]);
    if (isDifferent) result[key] = value;
  }
  return result;
}

export function filterObject(source: Any, template: Any, options: { deletionKeys?: boolean; templateValues?: boolean } = {}): Any {
  const filtered: Any = {};
  for (const [key, value] of Object.entries(source)) {
    const has = Object.prototype.hasOwnProperty.call(template, key);
    if (options.deletionKeys && key.startsWith('-=')) filtered[key] = value;
    else if (has) {
      if (isPlain(value) && isPlain(template[key])) filtered[key] = filterObject(value, template[key], options);
      else filtered[key] = options.templateValues ? template[key] : value;
    }
  }
  return filtered;
}

export function invertObject(obj: Any): Any {
  const inverted: Any = {};
  for (const [key, value] of Object.entries(obj)) {
    if ((value as Any) in inverted) throw new Error('The values of the provided object must be unique in order to invert it.');
    inverted[value as Any] = key;
  }
  return inverted;
}

// --- Разное -----------------------------------------------------------------------------------------

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function randomID(length = 16): string {
  let id = '';
  for (let index = 0; index < length; index++) id += ID_CHARS[Math.floor(Math.random() * ID_CHARS.length)];
  return id;
}

export function isNewerVersion(v1: Any, v0: Any): boolean {
  if (typeof v1 === 'number' && typeof v0 === 'number') return v1 > v0;
  const a = String(v1).split('.');
  const b = String(v0).split('.');
  for (let index = 0; index < Math.max(a.length, b.length); index++) {
    const x = a[index] ?? '0';
    const y = b[index] ?? '0';
    const nx = Number(x);
    const ny = Number(y);
    if (!Number.isNaN(nx) && !Number.isNaN(ny)) {
      if (nx !== ny) return nx > ny;
    } else if (x !== y) {
      return x > y;
    }
  }
  return false;
}

export function debounce(callback: (...args: Any[]) => Any, delay: number): (...args: Any[]) => void {
  let timer: Any;
  return function (this: Any, ...args: Any[]) {
    clearTimeout(timer);
    timer = setTimeout(() => callback.apply(this, args), delay);
  };
}

export function throttle(callback: (...args: Any[]) => Any, delay: number): (...args: Any[]) => void {
  let last = 0;
  return function (this: Any, ...args: Any[]) {
    const now = Date.now();
    if (now - last < delay) return;
    last = now;
    callback.apply(this, args);
  };
}

export function isSubclass(cls: Any, parent: Any): boolean {
  if (typeof cls !== 'function') return false;
  if (cls === parent) return true;
  return parent.isPrototypeOf(cls);
}

export function getDefiningClass(obj: Any, property: string): Any {
  let target = typeof obj === 'function' ? obj : obj?.constructor;
  while (target && target !== Object) {
    if (Object.prototype.hasOwnProperty.call(target.prototype ?? {}, property) || Object.prototype.hasOwnProperty.call(target, property)) return target;
    target = Object.getPrototypeOf(target);
  }
  return undefined;
}

export function getParentClasses(cls: Any): Any[] {
  const parents: Any[] = [];
  let parent = Object.getPrototypeOf(cls);
  while (parent && parent !== Function.prototype) {
    parents.push(parent);
    parent = Object.getPrototypeOf(parent);
  }
  return parents;
}

export function escapeHTML(value: Any): string {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#x27;' })[char]!);
}

export function unescapeHTML(value: Any): string {
  return String(value).replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" })[name]!);
}

export function encodeURL(path: string): string {
  try {
    return encodeURI(decodeURI(path));
  } catch {
    return path;
  }
}

/** Упорядочение соседей при перетаскивании: возвращает, кому какое значение sort поставить. */
export function performIntegerSort(source: Any, options: { target?: Any; siblings?: Any[]; sortKey?: string; sortBefore?: boolean } = {}): { target: Any; update: Any }[] {
  const sortKey = options.sortKey ?? 'sort';
  const siblings = [...(options.siblings ?? [])].sort((a, b) => a[sortKey] - b[sortKey]);
  const target = options.target ?? null;
  const index = target ? siblings.findIndex((item) => item === target) : siblings.length - 1;
  const before = options.sortBefore ?? (target ? source[sortKey] > target[sortKey] : false);
  const order = siblings.filter((item) => item !== source);
  const at = Math.max(0, Math.min(order.length, order.findIndex((item) => item === target) + (before ? 0 : 1)));
  void index;
  order.splice(target ? at : order.length, 0, source);
  return order.map((item, position) => ({ target: item, update: { [sortKey]: (position + 1) * 100000 } }));
}

export function isElementInstanceOf(element: Any, tagOrClass: Any): boolean {
  if (!element || typeof element !== 'object') return false;
  if (typeof tagOrClass === 'string') return String(element.tagName ?? '').toLowerCase() === tagOrClass.toLowerCase();
  return typeof tagOrClass === 'function' && element instanceof tagOrClass;
}

export const iterateEntries = (obj: Any): Any => Object.entries(obj ?? {}).values();
export const iterateKeys = (obj: Any): Any => Object.keys(obj ?? {}).values();
export const iterateValues = (obj: Any): Any => Object.values(obj ?? {}).values();
export const objectEntries = iterateEntries;
export const objectKeys = iterateKeys;
export const objectValues = iterateValues;

export function logCompatibilityWarning(): void {}

/** Ориентация трёх точек: больше нуля — против часовой, меньше — по часовой, ноль — на одной прямой. */
export function orient2dFast(a: Any, b: Any, c: Any): number {
  return (a.y - c.y) * (b.x - c.x) - (a.x - c.x) * (b.y - c.y);
}

/** Пересекает ли отрезок AB отрезок CD (касание концом — тоже). Так система проверяет фланкирование. */
export function lineSegmentIntersects(a: Any, b: Any, c: Any, d: Any): boolean {
  if (!a || !b || !c || !d) return false;
  const xa = orient2dFast(a, b, c);
  const xb = orient2dFast(a, b, d);
  if (!xa && !xb) return false;
  const xab = xa * xb <= 0;
  const xcd = orient2dFast(c, d, a) * orient2dFast(c, d, b) <= 0;
  return xab && xcd;
}

// --- Коллекция --------------------------------------------------------------------------------------

/** Словарь с удобствами массива: в Foundry так хранятся все наборы документов. */
export class Collection<V = Any> extends Map<string, V> {
  constructor(entries?: Iterable<readonly [string, V]> | null) {
    super(entries ?? undefined);
  }

  override [Symbol.iterator](): Any {
    return this.values();
  }

  get contents(): V[] {
    return Array.from(this.values());
  }

  find(condition: (value: V, index: number, collection: this) => Any): V | undefined {
    let index = 0;
    for (const value of this.values()) {
      if (condition(value, index++, this)) return value;
    }
    return undefined;
  }

  filter(condition: (value: V, index: number, collection: this) => Any): V[] {
    const result: V[] = [];
    let index = 0;
    for (const value of this.values()) {
      if (condition(value, index++, this)) result.push(value);
    }
    return result;
  }

  // Порядок аргументов как у массива, а не как у Map: так ждёт код, написанный под Foundry.
  // @ts-expect-error намеренно другая подпись
  override forEach(fn: (value: V) => void): void {
    for (const value of this.values()) fn(value);
  }

  override get(key: string, options: { strict?: boolean } = {}): Any {
    const entry = super.get(key);
    if (options.strict && entry === undefined) throw new Error(`The key ${key} does not exist in the ${this.constructor.name} Collection`);
    return entry;
  }

  getName(name: string, options: { strict?: boolean } = {}): Any {
    const entry = this.find((item: Any) => item.name === name);
    if (options.strict && entry === undefined) throw new Error(`An entry with name ${name} does not exist in the collection`);
    return entry ?? undefined;
  }

  map<T>(transformer: (value: V, index: number, collection: this) => T): T[] {
    const result: T[] = [];
    let index = 0;
    for (const value of this.values()) result.push(transformer(value, index++, this));
    return result;
  }

  reduce<T>(reducer: (accumulator: T, value: V, index: number, collection: this) => T, initial: T): T {
    let accumulator = initial;
    let index = 0;
    for (const value of this.values()) accumulator = reducer(accumulator, value, index++, this);
    return accumulator;
  }

  some(condition: (value: V, index: number, collection: this) => Any): boolean {
    let index = 0;
    for (const value of this.values()) {
      if (condition(value, index++, this)) return true;
    }
    return false;
  }

  every(condition: (value: V, index: number, collection: this) => Any): boolean {
    return !this.some((value, index, collection) => !condition(value, index, collection));
  }

  toJSON(): Any[] {
    return this.map((item: Any) => (typeof item?.toJSON === 'function' ? item.toJSON() : item));
  }
}

export class IterableWeakMap<K extends object = object, V = Any> extends Map<K, V> {}
export class IterableWeakSet<V extends object = object> extends Set<V> {}

export class Semaphore {
  add(fn: (...args: Any[]) => Any, ...args: Any[]): Promise<Any> {
    return Promise.resolve(fn(...args));
  }
}

// --- Дополнения к встроенным типам, которые Foundry добавляет при запуске ---------------------------

let primitivesInstalled = false;

export function installPrimitives(): void {
  if (primitivesInstalled) return;
  primitivesInstalled = true;
  const define = (target: Any, name: string, value: Any): void => {
    if (!(name in target)) Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
  };

  define(Math, 'clamp', (value: number, min: number, max: number) => Math.min(Math.max(value, min), max));
  define(Math, 'clamped', (value: number, min: number, max: number) => Math.min(Math.max(value, min), max));
  define(Math, 'mix', (a: number, b: number, w: number) => a * (1 - w) + b * w);
  define(Math, 'roundDecimals', (value: number, places: number) => Number(Math.round(Number(`${value}e${places}`)) + `e-${places}`));
  define(Math, 'toDegrees', (angle: number) => (angle * 180) / Math.PI);
  define(Math, 'toRadians', (angle: number) => (angle * Math.PI) / 180);
  define(Math, 'normalizeDegrees', (degrees: number, base = 0) => {
    const d = degrees % 360;
    return d < base ? d + 360 : d;
  });

  define(Number, 'isNumeric', (value: Any) => {
    if (typeof value === 'string') return value.trim() !== '' && !Number.isNaN(Number(value));
    return typeof value === 'number' && !Number.isNaN(value);
  });
  define(Number, 'fromString', (value: Any) => (typeof value === 'string' ? Number(value.replace(/,/g, '')) : Number(value)));
  define(Number.prototype, 'between', function (this: number, a: number, b: number, inclusive = true) {
    const min = Math.min(a, b);
    const max = Math.max(a, b);
    return inclusive ? this >= min && this <= max : this > min && this < max;
  });
  define(Number.prototype, 'signedString', function (this: number) {
    return (this < 0 ? '' : '+') + this;
  });
  define(Number.prototype, 'paddedString', function (this: number, digits: number) {
    return this.toString().padStart(digits, '0');
  });
  define(Number.prototype, 'ordinalString', function (this: number) {
    const suffixes = ['th', 'st', 'nd', 'rd'];
    const value = this % 100;
    return this + (suffixes[(value - 20) % 10] ?? suffixes[value] ?? suffixes[0]!);
  });
  define(Number.prototype, 'toNearest', function (this: number, interval = 1, method = 'round') {
    if (interval < 0) throw new Error('Number#toNearest interval must be positive');
    const q = 1 / interval;
    const fn = (Math as Any)[method] as (value: number) => number;
    return fn(this * q) / q;
  });
  define(Number.prototype, 'almostEqual', function (this: number, other: number, epsilon = 1e-8) {
    return Math.abs(this - other) < epsilon;
  });

  define(String.prototype, 'capitalize', function (this: string) {
    return this.length ? this.charAt(0).toUpperCase() + this.slice(1) : this;
  });
  define(String.prototype, 'titleCase', function (this: string) {
    if (!this.length) return this;
    return this.toLowerCase()
      .split(' ')
      .map((word) => (word.length > 3 || !word.length ? word.charAt(0).toUpperCase() + word.slice(1) : word))
      .join(' ')
      .replace(/^./, (char) => char.toUpperCase());
  });
  define(String.prototype, 'stripScripts', function (this: string) {
    return this.replace(/<script[\s\S]*?<\/script>/gi, '');
  });
  define(String.prototype, 'slugify', function (this: string, options: { replacement?: string; strict?: boolean } = {}) {
    const replacement = options.replacement ?? '-';
    let slug = this.split(/(?=[A-Z])/)
      .join(replacement)
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9\s_-]+/g, options.strict ? '' : replacement)
      .trim()
      .replace(/[\s_]+/g, replacement);
    slug = slug.replace(new RegExp(`${replacement}{2,}`, 'g'), replacement);
    return slug.replace(new RegExp(`^${replacement}+|${replacement}+$`, 'g'), '');
  });

  define(Array, 'fromRange', (n: number, min = 0) => Array.from({ length: n }, (_, index) => index + min));
  define(Array.prototype, 'deepFlatten', function (this: Any[]) {
    return this.flat(Infinity);
  });
  define(Array.prototype, 'equals', function (this: Any[], other: Any) {
    return arrayEquals(this, other);
  });
  define(Array.prototype, 'partition', function (this: Any[], rule: (value: Any) => boolean) {
    const result: [Any[], Any[]] = [[], []];
    for (const item of this) result[rule(item) ? 1 : 0].push(item);
    return result;
  });
  define(Array.prototype, 'filterJoin', function (this: Any[], separator: string) {
    return this.filter(Boolean).join(separator);
  });
  define(Array.prototype, 'findSplice', function (this: Any[], find: (value: Any) => boolean, replace?: Any) {
    const index = this.findIndex(find);
    if (index === -1) return null;
    const [item] = replace !== undefined ? this.splice(index, 1, replace) : this.splice(index, 1);
    return item;
  });

  define(Set.prototype, 'equals', function (this: Set<Any>, other: Any) {
    if (!(other instanceof Set) || other.size !== this.size) return false;
    for (const item of this) if (!other.has(item)) return false;
    return true;
  });
  define(Set.prototype, 'first', function (this: Set<Any>) {
    return this.values().next().value;
  });
  define(Set.prototype, 'intersects', function (this: Set<Any>, other: Set<Any>) {
    for (const item of this) if (other.has(item)) return true;
    return false;
  });
  define(Set.prototype, 'isSubset', function (this: Set<Any>, other: Set<Any>) {
    for (const item of this) if (!other.has(item)) return false;
    return true;
  });
  define(Set.prototype, 'toObject', function (this: Set<Any>) {
    return Array.from(this);
  });
  define(Set.prototype, 'every', function (this: Set<Any>, test: (value: Any, index: number, set: Set<Any>) => boolean) {
    let index = 0;
    for (const item of this) if (!test(item, index++, this)) return false;
    return true;
  });
  define(Set.prototype, 'some', function (this: Set<Any>, test: (value: Any, index: number, set: Set<Any>) => boolean) {
    let index = 0;
    for (const item of this) if (test(item, index++, this)) return true;
    return false;
  });
  define(Set.prototype, 'filter', function (this: Set<Any>, test: (value: Any, index: number, set: Set<Any>) => boolean) {
    const result = new Set<Any>();
    let index = 0;
    for (const item of this) if (test(item, index++, this)) result.add(item);
    return result;
  });
  define(Set.prototype, 'find', function (this: Set<Any>, test: (value: Any, index: number, set: Set<Any>) => boolean) {
    let index = 0;
    for (const item of this) if (test(item, index++, this)) return item;
    return undefined;
  });
  define(Set.prototype, 'map', function (this: Set<Any>, transform: (value: Any, index: number, set: Set<Any>) => Any) {
    const result = new Set<Any>();
    let index = 0;
    for (const item of this) result.add(transform(item, index++, this));
    return result;
  });
  define(Set.prototype, 'reduce', function (this: Set<Any>, reducer: (acc: Any, value: Any, index: number, set: Set<Any>) => Any, initial: Any) {
    let accumulator = initial;
    let index = 0;
    for (const item of this) accumulator = reducer(accumulator, item, index++, this);
    return accumulator;
  });

  define(RegExp, 'escape', (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  define(Date.prototype, 'isValid', function (this: Date) {
    return !Number.isNaN(this.getTime());
  });
  define(Date.prototype, 'toDateInputString', function (this: Date) {
    return this.toISOString().slice(0, 10);
  });
}
