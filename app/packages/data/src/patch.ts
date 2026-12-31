/**
 * Перевод записи хранится отдельно от оригинала — «накладкой»: объектом той же формы,
 * в котором есть только переведённые строки. Оригинал на английском не меняется:
 * по нему считает движок правил и ищет английский поиск. Для показа накладка кладётся поверх.
 *
 * Списки в накладке записаны объектом: ключ — `_id` элемента (встроенные предметы существа)
 * или его номер в списке (правила, предпосылки).
 */
export type Patch = { [key: string]: Patch | string };

/** Возвращает запись с наложенным переводом. Исходную запись не меняет. */
export function applyPatch<T>(data: T, patch: unknown): T {
  if (patch === undefined || patch === null) return data;

  if (typeof patch === 'string') {
    // Строка перевода заменяет только текст (или пустое место), но не число и не объект.
    return (typeof data === 'string' || data === null || data === undefined ? patch : data) as T;
  }
  if (typeof patch !== 'object') return data;
  const layer = patch as Record<string, unknown>;

  if (Array.isArray(data)) {
    return data.map((item: unknown, index) => {
      const id = typeof item === 'object' && item !== null ? (item as { _id?: unknown })._id : undefined;
      const part = typeof id === 'string' && id in layer ? layer[id] : layer[String(index)];
      return applyPatch(item, part);
    }) as T;
  }

  if (typeof data === 'object' && data !== null) {
    const result: Record<string, unknown> = { ...(data as Record<string, unknown>) };
    for (const [key, part] of Object.entries(layer)) {
      if (key in result) result[key] = applyPatch(result[key], part);
      else if (typeof part === 'string') result[key] = part;
      else result[key] = applyPatch({}, part);
    }
    return result as T;
  }

  return data;
}
