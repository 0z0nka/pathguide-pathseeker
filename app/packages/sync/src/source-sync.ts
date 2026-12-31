/**
 * Синхронизация персонажа Ложа ↔ телефон .
 *
 * Персонаж хранится одинаково у обоих — данными в виде Foundry (то, что отдаёт движок: engine.source).
 * Изменения ходят разницей этих данных: поля, которые поменялись, и вложенные предметы — добавленные,
 * убранные, изменённые. Разница накладывается на любую версию поле за полем, поэтому одновременные правки
 * Ведущего и игрока в разных местах не затирают друг друга. Отпечаток (sourceHash) — чтобы понять,
 * одинаковы ли две копии, не пересылая их целиком.
 *
 * Чистые функции без движка: телефону они нужны и тогда, когда движок правил не запущен.
 */
type Json = Record<string, unknown>;

/** Изменения одного документа: новые значения по путям «system.attributes.hp.value» и убранные пути. */
export interface FieldDiff {
  set: Record<string, unknown>;
  unset: string[];
}

/** Разница двух версий персонажа. */
export interface SourceDiff extends FieldDiff {
  items: {
    /** Новые предметы целиком. */
    add: Json[];
    /** Идентификаторы убранных. */
    remove: string[];
    /** Изменённые: идентификатор → поля. */
    change: Record<string, FieldDiff>;
  };
}

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Поля, которые в сравнении не участвуют: отметки времени и служебные пометки самой связи. Идентификатор
 * персонажа у каждой стороны свой (в кампании — свой, в «Героях» телефона — свой), предметы же совпадают.
 */
const SKIP_TOP = new Set(['_stats', '_id', 'items']);
const SKIP_LODGE_FLAGS = new Set(['phoneOrigin', 'freeArchetype', 'secretStealth', 'reactionUsedRound']);

/** Нормализует упакованного спутника из flags.lodge.ownedCompanions для стабильного сравнения между Ложей и телефоном. */
function comparableCompanion(raw: Json): Json {
  const copy = comparable(raw, false);
  const flags = isObject(copy['flags']) ? { ...(copy['flags'] as Json) } : null;
  if (flags && isObject(flags['lodge'])) {
    const lodge: Json = { ...(flags['lodge'] as Json) };
    delete lodge['ownedCompanions'];
    if (isObject(lodge['companion'])) {
      const comp: Json = { ...(lodge['companion'] as Json) };
      delete comp['masterId'];
      lodge['companion'] = comp;
    }
    flags['lodge'] = lodge;
    copy['flags'] = flags;
  }
  if (copy['type'] === 'familiar' && isObject(copy['system']) && isObject(copy['system']['master'])) {
    const sys: Json = { ...(copy['system'] as Json) };
    const master: Json = { ...(sys['master'] as Json) };
    delete master['id'];
    sys['master'] = master;
    copy['system'] = sys;
  }
  if (Array.isArray(copy['items'])) {
    copy['items'] = (copy['items'] as unknown[])
      .filter(isObject)
      .map((item) => comparable(item))
      .sort((a, b) => String(a['_id'] ?? '').localeCompare(String(b['_id'] ?? '')));
  }
  return copy;
}

/** Копия без служебных полей — то, что сравнивается и от чего считается отпечаток. top — сам персонаж, не предмет. */
function comparable(data: Json, top = false): Json {
  const copy: Json = {};
  for (const [key, value] of Object.entries(data)) {
    if (key === '_stats' || (top && key === '_id')) continue;
    if (key === 'flags' && isObject(value)) {
      const flags: Json = { ...value };
      if (isObject(flags['lodge'])) {
        const lodge: Json = {};
        for (const [name, flag] of Object.entries(flags['lodge'])) {
          if (SKIP_LODGE_FLAGS.has(name)) continue;
          if (name === 'ownedCompanions') {
            if (!Array.isArray(flag)) continue;
            const normalized = flag
              .filter(isObject)
              .map((entry) => comparableCompanion(entry))
              .sort((a, b) => {
                const ka = String(a['_id'] ?? '') || `${String(a['type'] ?? '')}:${String(a['name'] ?? '')}`;
                const kb = String(b['_id'] ?? '') || `${String(b['type'] ?? '')}:${String(b['name'] ?? '')}`;
                return ka.localeCompare(kb);
              });
            if (normalized.length > 0) lodge[name] = normalized;
            continue;
          }
          lodge[name] = flag;
        }
        flags['lodge'] = lodge;
      }
      copy[key] = flags;
      continue;
    }
    copy[key] = value;
  }
  return copy;
}

/** Строка с ключами по порядку: одинаковые данные дают одинаковую строку, как бы ни шли ключи. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

/** Отпечаток персонажа: одинаковый у одинаковых данных (FNV-1a, 32 бита, плюс длина). */
export function sourceHash(data: Json): string {
  const items = Array.isArray(data['items']) ? (data['items'] as unknown[]).filter(isObject) : [];
  const text = stable({ ...comparable(data, true), items: items.map((item) => comparable(item)).sort((a, b) => String(a['_id']).localeCompare(String(b['_id']))) });
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16)}-${text.length}`;
}

/** Разница полей двух объектов: вложенные объекты — по полям, массивы и значения — целиком. */
function fieldDiff(before: Json, after: Json, prefix = '', out: FieldDiff = { set: {}, unset: [] }, top = false): FieldDiff {
  for (const key of Object.keys(after)) {
    if (top && SKIP_TOP.has(key)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const a = before[key];
    const b = after[key];
    if (b === undefined) continue;
    if (isObject(a) && isObject(b)) fieldDiff(a, b, path, out);
    else if (stable(a) !== stable(b)) out.set[path] = structuredClone(b);
  }
  for (const key of Object.keys(before)) {
    if (top && SKIP_TOP.has(key)) continue;
    if (before[key] !== undefined && after[key] === undefined) out.unset.push(prefix ? `${prefix}.${key}` : key);
  }
  return out;
}

/** Что изменилось от before к after. Служебные пометки связи (откуда копия) не переносятся. */
export function sourceDiff(before: Json, after: Json): SourceDiff {
  const fields = fieldDiff(comparable(before, true), comparable(after, true), '', { set: {}, unset: [] }, true);
  const itemsOf = (data: Json): Map<string, Json> => new Map((Array.isArray(data['items']) ? (data['items'] as unknown[]).filter(isObject) : []).map((item) => [String(item['_id']), item]));
  const was = itemsOf(before);
  const now = itemsOf(after);
  const items: SourceDiff['items'] = { add: [], remove: [], change: {} };
  for (const [id, item] of now) {
    const old = was.get(id);
    if (!old) {
      items.add.push(structuredClone(item));
      continue;
    }
    const change = fieldDiff(comparable(old), comparable(item));
    if (Object.keys(change.set).length || change.unset.length) items.change[id] = change;
  }
  for (const id of was.keys()) if (!now.has(id)) items.remove.push(id);
  return { ...fields, items };
}

/** Пустая ли разница: копии одинаковы. */
export function diffIsEmpty(diff: SourceDiff): boolean {
  return !Object.keys(diff.set).length && !diff.unset.length && !diff.items.add.length && !diff.items.remove.length && !Object.keys(diff.items.change).length;
}

function setPath(target: Json, path: string, value: unknown): void {
  const keys = path.split('.');
  let node: Json = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node[key])) node[key] = {};
    node = node[key] as Json;
  }
  node[keys[keys.length - 1]!] = structuredClone(value);
}

function unsetPath(target: Json, path: string): void {
  const keys = path.split('.');
  let node: unknown = target;
  for (const key of keys.slice(0, -1)) {
    if (!isObject(node)) return;
    node = node[key];
  }
  if (isObject(node)) delete node[keys[keys.length - 1]!];
}

function applyFields(target: Json, diff: FieldDiff): void {
  for (const path of diff.unset) unsetPath(target, path);
  for (const [path, value] of Object.entries(diff.set)) setPath(target, path, value);
}

/** Накладывает разницу на персонажа и возвращает новую копию (исходные данные не трогает). */
export function applySourceDiff(data: Json, diff: SourceDiff): Json {
  const next = structuredClone(data);
  applyFields(next, diff);
  const items = (Array.isArray(next['items']) ? (next['items'] as unknown[]).filter(isObject) : []).filter((item) => !diff.items.remove.includes(String(item['_id'])));
  for (const item of items) {
    const change = diff.items.change[String(item['_id'])];
    if (change) applyFields(item, change);
  }
  const known = new Set(items.map((item) => String(item['_id'])));
  for (const item of diff.items.add) if (!known.has(String(item['_id']))) items.push(structuredClone(item));
  next['items'] = items;
  return next;
}
