/**
 * Полифилл ES2025 Iterator Helpers для старых версий Android WebView (Chrome < 122,
 * например Huawei EBG-AN10 с WebView 114): pf2e.mjs вызывает.values.toArray,
 * .map,.filter,.flatMap,.some,.find у итераторов Map/Set.
 */

type AnyFn = (...args: any[]) => any;

function define(proto: object, name: string, value: AnyFn): void {
  if (typeof (proto as Record<string, unknown>)[name] === 'function') return;
  Object.defineProperty(proto, name, { value, writable: true, configurable: true, enumerable: false });
}

function asNumber(value: unknown): number {
  const num = Number(value);
  if (Number.isNaN(num) || num < 0) throw new RangeError('Iterator limit must be a non-negative number');
  return Math.trunc(num);
}

/** Ставит недостающие методы Iterator.prototype на общий прототип итераторов движка JS. */
export function installIteratorPolyfill(): void {
  const iterProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as object | null;
  if (!iterProto || typeof iterProto !== 'object') return;

  if (typeof (globalThis as Record<string, unknown>)['Iterator'] !== 'function') {
    function Iterator(this: unknown) {
      if (new.target === Iterator) throw new TypeError('Abstract class Iterator not directly constructible');
    }
    Iterator.prototype = iterProto;
    Object.defineProperty(iterProto, 'constructor', { value: Iterator, writable: true, configurable: true });
    Object.defineProperty(globalThis, 'Iterator', { value: Iterator, writable: true, configurable: true });
  }

  define(iterProto, 'toArray', function toArray(this: Iterable<unknown>) {
    const out: unknown[] = [];
    for (const item of this) out.push(item);
    return out;
  });

  define(iterProto, 'map', function* map(this: Iterable<unknown>, mapper: (value: unknown, index: number) => unknown) {
    if (typeof mapper !== 'function') throw new TypeError('Iterator.prototype.map requires a function');
    let index = 0;
    for (const item of this) yield mapper(item, index++);
  });

  define(iterProto, 'filter', function* filter(this: Iterable<unknown>, predicate: (value: unknown, index: number) => unknown) {
    if (typeof predicate !== 'function') throw new TypeError('Iterator.prototype.filter requires a function');
    let index = 0;
    for (const item of this) if (predicate(item, index++)) yield item;
  });

  define(iterProto, 'flatMap', function* flatMap(this: Iterable<unknown>, mapper: (value: unknown, index: number) => Iterable<unknown>) {
    if (typeof mapper !== 'function') throw new TypeError('Iterator.prototype.flatMap requires a function');
    let index = 0;
    for (const item of this) {
      const inner = mapper(item, index++);
      if (inner == null || typeof (inner as Iterable<unknown>)[Symbol.iterator] !== 'function') {
        throw new TypeError('Iterator.prototype.flatMap callback must return an iterable');
      }
      for (const nested of inner) yield nested;
    }
  });

  define(iterProto, 'take', function* take(this: Iterable<unknown>, limit: number) {
    const max = asNumber(limit);
    let count = 0;
    for (const item of this) {
      if (count >= max) break;
      yield item;
      count++;
    }
  });

  define(iterProto, 'drop', function* drop(this: Iterable<unknown>, limit: number) {
    const skip = asNumber(limit);
    let count = 0;
    for (const item of this) {
      if (count++ < skip) continue;
      yield item;
    }
  });

  define(iterProto, 'forEach', function forEach(this: Iterable<unknown>, fn: (value: unknown, index: number) => void) {
    if (typeof fn !== 'function') throw new TypeError('Iterator.prototype.forEach requires a function');
    let index = 0;
    for (const item of this) fn(item, index++);
  });

  define(iterProto, 'some', function some(this: Iterable<unknown>, predicate: (value: unknown, index: number) => unknown) {
    if (typeof predicate !== 'function') throw new TypeError('Iterator.prototype.some requires a function');
    let index = 0;
    for (const item of this) if (predicate(item, index++)) return true;
    return false;
  });

  define(iterProto, 'every', function every(this: Iterable<unknown>, predicate: (value: unknown, index: number) => unknown) {
    if (typeof predicate !== 'function') throw new TypeError('Iterator.prototype.every requires a function');
    let index = 0;
    for (const item of this) if (!predicate(item, index++)) return false;
    return true;
  });

  define(iterProto, 'find', function find(this: Iterable<unknown>, predicate: (value: unknown, index: number) => unknown) {
    if (typeof predicate !== 'function') throw new TypeError('Iterator.prototype.find requires a function');
    let index = 0;
    for (const item of this) if (predicate(item, index++)) return item;
    return undefined;
  });

  define(iterProto, 'reduce', function reduce(this: Iterable<unknown>, reducer: (acc: unknown, value: unknown, index: number) => unknown, ...rest: unknown[]) {
    if (typeof reducer !== 'function') throw new TypeError('Iterator.prototype.reduce requires a function');
    let hasAcc = rest.length > 0;
    let acc = rest[0];
    let index = 0;
    for (const item of this) {
      if (!hasAcc) {
        acc = item;
        hasAcc = true;
      } else {
        acc = reducer(acc, item, index);
      }
      index++;
    }
    if (!hasAcc) throw new TypeError('Reduce of empty iterator with no initial value');
    return acc;
  });
}
