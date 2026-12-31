/**
 * Изменения листа по частям: Ложа шлёт телефону не весь лист, а только то, что поменялось.
 * Путь — список ключей и номеров от корня («hp», «value»). Операция без значения — поле удалено.
 * По тем же путям телефон понимает, какое место листа подсветить.
 */

export type PatchPath = (string | number)[];
/** [путь, новое значение] или [путь] — поле удалено. */
export type PatchOp = [PatchPath] | [PatchPath, unknown];

type Json = unknown;

const isObject = (value: Json): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Разница двух простых объектов (как после JSON). Массивы одной длины сравниваются по элементам,
 * разной длины — заменяются целиком: так проще и почти всегда короче.
 */
export function diff(before: Json, after: Json, path: PatchPath = [], out: PatchOp[] = []): PatchOp[] {
  if (before === after) return out;
  if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length !== after.length) {
      out.push([path, after]);
      return out;
    }
    for (let i = 0; i < after.length; i++) diff(before[i], after[i], [...path, i], out);
    return out;
  }
  if (isObject(before) && isObject(after)) {
    for (const key of Object.keys(before)) {
      if (!(key in after) || after[key] === undefined) {
        if (before[key] !== undefined) out.push([[...path, key]]);
      }
    }
    for (const key of Object.keys(after)) {
      if (after[key] === undefined) continue;
      if (!(key in before) || before[key] === undefined) out.push([[...path, key], after[key]]);
      else diff(before[key], after[key], [...path, key], out);
    }
    return out;
  }
  // Число, строка, null или смена вида (объект ↔ массив).
  if (Number.isNaN(before) && Number.isNaN(after)) return out;
  out.push([path, after]);
  return out;
}

/** Применяет изменения к копии объекта. Негодный путь — исключение: телефон тогда просит лист целиком. */
export function applyPatch<T>(target: T, ops: PatchOp[]): T {
  let root: Json = structuredClone(target);
  for (const op of ops) {
    const [path] = op;
    if (!Array.isArray(path)) throw new Error('Негодный путь в изменениях');
    if (path.length === 0) {
      root = op.length > 1 ? structuredClone(op[1]) : null;
      continue;
    }
    let node: Json = root;
    for (let i = 0; i < path.length - 1; i++) {
      const key = path[i]!;
      const next: Json = (node as Record<string | number, Json>)?.[key];
      if (typeof next !== 'object' || next === null) throw new Error(`Нет поля ${path.slice(0, i + 1).join('.')}`);
      node = next;
    }
    const last = path[path.length - 1]!;
    if (typeof node !== 'object' || node === null) throw new Error(`Нет поля ${path.join('.')}`);
    if (op.length > 1) (node as Record<string | number, Json>)[last] = structuredClone(op[1]);
    else if (Array.isArray(node) && typeof last === 'number') node.splice(last, 1);
    else delete (node as Record<string | number, Json>)[last];
  }
  return root as T;
}

/** Ключ места в листе для подсветки: первые две части пути — «skills.5», «hp.value» → «hp». */
export function patchPlaces(ops: PatchOp[]): string[] {
  const places = new Set<string>();
  for (const [path] of ops) {
    if (!path.length) continue;
    places.add(String(path[0]));
    if (path.length > 1) places.add(`${path[0]}.${path[1]}`);
  }
  return [...places];
}
