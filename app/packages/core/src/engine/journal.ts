/**
 * Отмена любого действия (журнал событий).
 *
 * Перед изменением движок запоминает прежний вид затронутых документов (актёров и встреч), после — сравнивает
 * с новым и хранит только разницу: какие поля стали другими и какие предметы появились или исчезли.
 * Отмена возвращает прежние значения только тем полям, которые с тех пор никто не трогал, — так отмена старого
 * события не сотрёт то, что сделали позже.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

type Json = Record<string, any>;

/** Изменённое поле: путь и значения до и после. Нет ключа before (after) — поля до (после) не было. */
export interface FieldChange {
  path: string[];
  before?: unknown;
  after?: unknown;
}

export interface EmbeddedChange {
  id: string;
  name: string;
  type: string | null;
  /** Появился в этом событии: отмена его убирает. */
  added?: boolean;
  /**
   * Отпечаток появившегося сразу после события. Если с тех пор его меняли («Испуган 1» стал «Испуган 2»),
   * отмена старого события его не трогает и считает это пропуском. У старых записей отпечатка нет.
   */
  addedHash?: string;
  /** Исчез в этом событии: отмена возвращает его целиком. */
  removed?: Json;
  /** Служебный эффект (не показывать в строках журнала). */
  internal?: boolean;
  fields?: FieldChange[];
}

export interface DocumentChange {
  documentName: 'Actor' | 'Combat';
  id: string;
  name: string;
  /** Документ создан событием: отмена его удаляет. */
  created?: boolean;
  /** Отпечаток созданного сразу после события: если его потом меняли, отмена его не удаляет. */
  createdHash?: string;
  /** Документ удалён событием: отмена возвращает его. */
  removed?: Json;
  fields: FieldChange[];
  embedded: EmbeddedChange[];
}

/** Всё, что нужно, чтобы отменить событие. Простой объект: хранится в файле кампании. */
export interface UndoRecord {
  docs: DocumentChange[];
  worldTime: { before: number; after: number } | null;
}

/** Где у документа лежат вложенные: у актёра — предметы, у встречи — участники. */
export const EMBEDDED_KEY: Record<DocumentChange['documentName'], string> = { Actor: 'items', Combat: 'combatants' };

/** Служебные поля, которые меняются сами и откатывать их не нужно. */
const SKIPPED = new Set(['_stats']);

const isPlain = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Отпечаток документа (без служебных полей): по нему видно, менялся ли он после события. */
export function documentHash(source: Json): string {
  const text = JSON.stringify(source, (key, value) => (SKIPPED.has(key) ? undefined : value));
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16)}-${text.length}`;
}

export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Плоский список листьев объекта: массивы и простые значения — листья, обычные объекты раскрываются. */
function leaves(source: Json, skip: Set<string>, prefix: string[] = [], out = new Map<string, { path: string[]; value: unknown }>()): Map<string, { path: string[]; value: unknown }> {
  for (const [key, value] of Object.entries(source)) {
    if (prefix.length === 0 && skip.has(key)) continue;
    const path = [...prefix, key];
    if (isPlain(value) && Object.keys(value).length > 0) leaves(value, skip, path, out);
    else out.set(JSON.stringify(path), { path, value });
  }
  return out;
}

function fieldChanges(before: Json, after: Json, skip: Set<string>): FieldChange[] {
  const a = leaves(before, skip);
  const b = leaves(after, skip);
  const changes: FieldChange[] = [];
  for (const [key, entry] of a) {
    const next = b.get(key);
    if (!next) changes.push({ path: entry.path, before: entry.value });
    else if (!same(entry.value, next.value)) changes.push({ path: entry.path, before: entry.value, after: next.value });
  }
  for (const [key, entry] of b) if (!a.has(key)) changes.push({ path: entry.path, after: entry.value });
  return changes;
}

/** Разница между прежним и новым видом документа. null — ничего не изменилось. */
export function diffDocument(documentName: DocumentChange['documentName'], before: Json | null, after: Json | null): DocumentChange | null {
  const id = String((after ?? before)?.['_id'] ?? '');
  const name = String((after ?? before)?.['name'] ?? '');
  if (!before && !after) return null;
  if (!before) return { documentName, id, name, created: true, createdHash: documentHash(after!), fields: [], embedded: [] };
  if (!after) return { documentName, id, name, removed: before, fields: [], embedded: [] };
  const key = EMBEDDED_KEY[documentName];
  const fields = fieldChanges(before, after, new Set([...SKIPPED, key]));
  const embedded: EmbeddedChange[] = [];
  const oldList: Json[] = Array.isArray(before[key]) ? before[key] : [];
  const newList: Json[] = Array.isArray(after[key]) ? after[key] : [];
  const oldById = new Map(oldList.map((entry) => [String(entry['_id']), entry]));
  const newById = new Map(newList.map((entry) => [String(entry['_id']), entry]));
  for (const [childId, entry] of oldById) {
    const next = newById.get(childId);
    const label = { id: childId, name: String(entry['name'] ?? ''), type: typeof entry['type'] === 'string' ? entry['type'] : null };
    if (!next) embedded.push({ ...label, removed: entry, ...(entry['flags']?.lodge?.internalAfflictionSpeed ? { internal: true } : {}) });
    else {
      const changes = fieldChanges(entry, next, SKIPPED);
      if (changes.length) embedded.push({ ...label, name: String(next['name'] ?? label.name), fields: changes, ...(next['flags']?.lodge?.internalAfflictionSpeed ? { internal: true } : {}) });
    }
  }
  for (const [childId, entry] of newById) {
    if (!oldById.has(childId)) embedded.push({ id: childId, name: String(entry['name'] ?? ''), type: typeof entry['type'] === 'string' ? entry['type'] : null, added: true, addedHash: documentHash(entry), ...(entry['flags']?.lodge?.internalAfflictionSpeed ? { internal: true } : {}) });
  }
  if (!fields.length && !embedded.length) return null;
  return { documentName, id, name, fields, embedded };
}

function getPath(source: Json, path: string[]): { found: boolean; value: unknown } {
  let target: any = source;
  for (const key of path) {
    if (!isPlain(target) || !(key in target)) return { found: false, value: undefined };
    target = target[key];
  }
  return { found: true, value: target };
}

function setPath(source: Json, path: string[], change: FieldChange): void {
  const parents: { obj: any; key: string }[] = [];
  let target: any = source;
  for (const key of path.slice(0, -1)) {
    if (!isPlain(target[key])) target[key] = {};
    parents.push({ obj: target, key });
    target = target[key];
  }
  const last = path[path.length - 1]!;
  if ('before' in change) {
    target[last] = structuredClone(change.before);
    return;
  }
  delete target[last];
  // Подчищаем опустевшие вложенные объекты (напр. flags.lodge.regenerationDeactivated = {}), не трогая корни.
  for (let i = parents.length - 1; i >= 1; i--) {
    const { obj, key } = parents[i]!;
    if (isPlain(obj[key]) && Object.keys(obj[key]).length === 0) {
      delete obj[key];
    } else {
      break;
    }
  }
}

/** Возвращает полям прежние значения, если с события их никто не менял. Возвращает число пропущенных полей. */
function revertFields(source: Json, changes: FieldChange[]): number {
  let conflicts = 0;
  for (const change of changes) {
    const current = getPath(source, change.path);
    // Пустой объект — лишь место для вложенных полей: их вернут собственные строки разницы.
    const emptyBefore = isPlain(change.before) && Object.keys(change.before).length === 0;
    const emptyAfter = isPlain(change.after) && Object.keys(change.after).length === 0;
    if ((emptyBefore && !('after' in change)) || (emptyAfter && !('before' in change))) {
      if (emptyBefore && !current.found) setPath(source, change.path, change);
      continue;
    }
    const untouched = 'after' in change ? current.found && same(current.value, change.after) : !current.found;
    if (!untouched) {
      conflicts++;
      continue;
    }
    setPath(source, change.path, change);
  }
  return conflicts;
}

/** Применяет отмену к нынешнему виду документа. Возвращает новый вид и сколько полей пришлось оставить как есть. */
export function revertDocument(current: Json, change: DocumentChange): { source: Json; conflicts: number } {
  const source = structuredClone(current);
  let conflicts = revertFields(source, change.fields);
  const key = EMBEDDED_KEY[change.documentName];
  const list: Json[] = Array.isArray(source[key]) ? source[key] : (source[key] = []);
  for (const child of change.embedded) {
    const index = list.findIndex((entry) => String(entry['_id']) === child.id);
    if (child.added) {
      if (index < 0) continue;
      // Появившееся потом меняли — оставляем как есть: отмена старого события не сотрёт позднее.
      if (child.addedHash && documentHash(list[index]!) !== child.addedHash) {
        conflicts++;
        continue;
      }
      list.splice(index, 1);
    } else if (child.removed) {
      if (index < 0) list.push(structuredClone(child.removed));
    } else if (child.fields) {
      if (index >= 0) conflicts += revertFields(list[index]!, child.fields);
      else conflicts++;
    }
  }
  return { source, conflicts };
}

/** Короткое описание изменений для журнала: «ОЗ 94 → 80», «+ Испуган 2», «− Поднять щит». */
export function describeChange(change: DocumentChange): string[] {
  const out: string[] = [];
  if (change.created) return [`появился: ${change.name}`];
  if (change.removed) return [`убран: ${change.name}`];
  if (change.documentName === 'Actor') {
    const hp = change.fields.find((field) => field.path.join('.') === 'system.attributes.hp.value');
    if (hp && typeof hp.before === 'number' && typeof hp.after === 'number') out.push(`ОЗ ${hp.before} → ${hp.after}`);
    const temp = change.fields.find((field) => field.path.join('.') === 'system.attributes.hp.temp');
    if (temp && (typeof temp.before === 'number' || typeof temp.after === 'number')) out.push(`временные ОЗ ${Number(temp.before ?? 0)} → ${Number(temp.after ?? 0)}`);
    for (const child of change.embedded) {
      // Служебный эффект штрафа скорости от недуга не должен светить название нераскрытого недуга в строках журнала.
      if (child.internal || Boolean(child.removed?.flags?.lodge?.internalAfflictionSpeed)) continue;
      if (child.added) out.push(`+ ${child.name}`);
      else if (child.removed) out.push(`− ${child.name}`);
      else if (child.type === 'condition') {
        const value = child.fields?.find((field) => field.path.join('.') === 'system.value.value');
        if (value) out.push(`${child.name}: ${String(value.before ?? '—')} → ${String(value.after ?? '—')}`);
      }
    }
  }
  return out;
}
