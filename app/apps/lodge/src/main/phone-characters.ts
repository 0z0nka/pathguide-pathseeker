/**
 * Свои персонажи игроков с телефонов.
 *
 * Телефон присылает персонажа целиком. Первый раз в кампании появляется его копия. Если игрок изменил
 * персонажа у себя и прислал снова, копия сама не меняется: Ведущий решает — принять изменения или оставить
 * прежнюю.
 *
 * «Принять» берёт с телефона сборку (уровень, черты, навыки, заклинания, атрибуты), а то, что накопилось
 * за игрой на ноутбуке, оставляет: здоровье, состояния и эффекты, очки героизма, опыт, инвентарь
 * (по умолчанию). «Принять всё с телефона» берёт персонажа с телефона целиком.
 */

type Json = Record<string, unknown>;

/** Виды предметов инвентаря: их во время игры ведёт Ведущий. */
const PHYSICAL = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'treasure', 'backpack', 'kit', 'book']);
/** Что накопилось за игрой: состояния и эффекты. */
const STATE = new Set(['condition', 'effect', 'affliction']);

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const items = (data: Json): Json[] => (Array.isArray(data['items']) ? (data['items'] as unknown[]).filter(isObject) : []);
const get = (data: unknown, path: string): unknown => path.split('.').reduce<unknown>((value, key) => (isObject(value) ? value[key] : undefined), data);

/** Это персонаж в виде Foundry: тот же приём, что «Из файла…». */
export function isCharacterData(data: unknown): data is Json {
  return isObject(data) && data['type'] === 'character' && isObject(data['system']) && Array.isArray(data['items']);
}

/** Откуда копия: какой телефон, какой персонаж на нём, какая версия принята последней. */
export interface PhoneOrigin {
  deviceId: string;
  deviceName: string;
  ownId: string;
  /** Отпечаток последней принятой версии с телефона: прислали ту же — «ничего не изменилось». */
  hash: string;
  at: number;
}

export function originOf(value: unknown): PhoneOrigin | null {
  if (!isObject(value) || typeof value['deviceId'] !== 'string' || typeof value['ownId'] !== 'string') return null;
  return { deviceId: value['deviceId'], deviceName: String(value['deviceName'] ?? ''), ownId: value['ownId'], hash: String(value['hash'] ?? ''), at: Number(value['at'] ?? 0) || 0 };
}

/** Отпечаток персонажа: без служебных отметок времени и без пометок Ложи. */
export function characterHash(data: Json): string {
  const copy = structuredClone(data);
  delete copy['_stats'];
  delete copy['_id'];
  const flags = isObject(copy['flags']) ? copy['flags'] : null;
  if (flags && isObject(flags['lodge'])) {
    const lodge = { ...flags['lodge'] };
    delete lodge['phoneOrigin'];
    flags['lodge'] = lodge;
  }
  for (const item of items(copy)) delete item['_stats'];
  const text = JSON.stringify(copy);
  // FNV-1a, 32 бита — достаточно, чтобы заметить «то же самое».
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${hash.toString(16)}-${text.length}`;
}

/**
 * Метка телефона в имени: в кампании уже есть персонаж с таким именем —
 * пришедший с телефона получает после имени «Т.» и первую букву названия телефона: «Бронн Т.R».
 */
export function phoneTaggedName(name: string, deviceName: string, taken: string[]): string {
  const clean = name.trim();
  const same = (other: string): boolean => other.trim().toLocaleLowerCase('ru') === clean.toLocaleLowerCase('ru');
  if (!taken.some(same)) return clean;
  const letter = (/[\p{L}\p{N}]/u.exec(deviceName)?.[0] ?? '?').toLocaleUpperCase('ru');
  return `${clean} Т.${letter}`;
}

/** Данные для новой копии: свой идентификатор кампании и пометка, откуда она. */
export function withOrigin(data: Json, origin: PhoneOrigin, id?: string): Json {
  const copy = structuredClone(data);
  if (id) copy['_id'] = id;
  else delete copy['_id'];
  const flags = isObject(copy['flags']) ? copy['flags'] : {};
  const lodge = isObject(flags['lodge']) ? flags['lodge'] : {};
  copy['flags'] = { ...flags, lodge: { ...lodge, phoneOrigin: { ...origin } } };
  return copy;
}

/**
 * «Принять»: сборка — с телефона, накопленное за игрой — из копии.
 * Здоровье, временное здоровье, очки героизма, опыт, состояния и эффекты, весь инвентарь с монетами.
 */
export function mergeKeepingState(copy: Json, phone: Json): Json {
  const merged = structuredClone(phone);
  merged['_id'] = copy['_id'];
  const system = isObject(merged['system']) ? merged['system'] : {};
  merged['system'] = system;
  const copySystem = isObject(copy['system']) ? copy['system'] : {};
  const hp = get(copySystem, 'attributes.hp');
  if (isObject(hp)) {
    const attributes = isObject(system['attributes']) ? system['attributes'] : {};
    attributes['hp'] = { ...(isObject(attributes['hp']) ? attributes['hp'] : {}), value: hp['value'], temp: hp['temp'] ?? 0 };
    system['attributes'] = attributes;
  }
  const heroPoints = get(copySystem, 'resources.heroPoints');
  if (isObject(heroPoints)) {
    const resources = isObject(system['resources']) ? system['resources'] : {};
    resources['heroPoints'] = { ...heroPoints };
    system['resources'] = resources;
  }
  const copyPerm = get(copy['flags'], 'lodge.heroPointsPermanent');
  if (typeof copyPerm === 'number') {
    const flags = isObject(merged['flags']) ? merged['flags'] : {};
    const lodge = isObject(flags['lodge']) ? flags['lodge'] : {};
    lodge['heroPointsPermanent'] = copyPerm;
    flags['lodge'] = lodge;
    merged['flags'] = flags;
  }
  const xp = get(copySystem, 'details.xp');
  if (isObject(xp)) {
    const details = isObject(system['details']) ? system['details'] : {};
    details['xp'] = { ...xp };
    system['details'] = details;
  }
  const kept = items(copy).filter((item) => PHYSICAL.has(String(item['type'])) || STATE.has(String(item['type'])));
  const keptIds = new Set(kept.map((item) => String(item['_id'])));
  const fromPhone = items(phone).filter((item) => !PHYSICAL.has(String(item['type'])) && !STATE.has(String(item['type'])) && !keptIds.has(String(item['_id'])));
  merged['items'] = [...fromPhone, ...structuredClone(kept)];
  const flags = isObject(merged['flags']) ? merged['flags'] : {};
  const copyLodge = isObject(get(copy, 'flags.lodge')) ? (get(copy, 'flags.lodge') as Json) : {};
  flags['lodge'] = { ...(isObject(flags['lodge']) ? flags['lodge'] : {}), ...(copyLodge['phoneOrigin'] ? { phoneOrigin: copyLodge['phoneOrigin'] } : {}) };
  merged['flags'] = flags;
  return merged;
}

/** «Принять всё с телефона»: персонаж с телефона целиком, идентификатор и пометка — от копии. */
export function takeAll(copy: Json, phone: Json): Json {
  const merged = structuredClone(phone);
  merged['_id'] = copy['_id'];
  const flags = isObject(merged['flags']) ? merged['flags'] : {};
  const origin = get(copy, 'flags.lodge.phoneOrigin');
  flags['lodge'] = { ...(isObject(flags['lodge']) ? flags['lodge'] : {}), ...(origin ? { phoneOrigin: origin } : {}) };
  merged['flags'] = flags;
  return merged;
}

const NAMED = new Set(['feat', 'spell', 'ancestry', 'heritage', 'background', 'class', 'deity', 'lore']);

/** Что изменилось у персонажа: для оповещения Ведущему. «Уровень 3 → 4», «+ черта: Блок щитом». */
export function characterChanges(before: Json, after: Json): string[] {
  const lines: string[] = [];
  const level = (data: Json): number => Number(get(data, 'system.details.level.value') ?? 1) || 1;
  if (level(before) !== level(after)) lines.push(`Уровень ${level(before)} → ${level(after)}`);
  if (String(before['name'] ?? '') !== String(after['name'] ?? '')) lines.push(`Имя: ${String(before['name'] ?? '')} → ${String(after['name'] ?? '')}`);
  const names = (data: Json, physical: boolean): Map<string, number> => {
    const map = new Map<string, number>();
    for (const item of items(data)) {
      const type = String(item['type']);
      if (physical ? !PHYSICAL.has(type) : !NAMED.has(type)) continue;
      const key = `${type === 'spell' ? 'заклинание' : type === 'lore' ? 'знание' : physical ? 'предмет' : type === 'feat' ? 'черта' : 'выбор'}: ${String(item['name'] ?? '')}`;
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  };
  for (const physical of [false, true]) {
    const a = names(before, physical);
    const b = names(after, physical);
    const added = [...b.keys()].filter((key) => (b.get(key) ?? 0) > (a.get(key) ?? 0));
    const removed = [...a.keys()].filter((key) => (a.get(key) ?? 0) > (b.get(key) ?? 0));
    for (const key of added.slice(0, 12)) lines.push(`+ ${key}`);
    for (const key of removed.slice(0, 12)) lines.push(`− ${key}`);
    if (added.length > 12 || removed.length > 12) lines.push(`… и ещё ${Math.max(0, added.length - 12) + Math.max(0, removed.length - 12)}`);
  }
  const abilities = (data: Json): string => JSON.stringify(get(data, 'system.build.attributes') ?? null);
  if (abilities(before) !== abilities(after)) lines.push('Повышения атрибутов изменились');
  const skills = (data: Json): string => JSON.stringify(get(data, 'system.skills') ?? null) + JSON.stringify(get(data, 'flags.lodge.build') ?? null);
  if (skills(before) !== skills(after)) lines.push('Навыки изменились');
  return lines.length ? lines : ['Мелкие изменения (без смены уровня, черт и вещей)'];
}

/**
 * Чем версия телефона отличается от версии Ложи: для окна выбора Ведущего.
 * Сборка (уровень, черты, вещи, заклинания) и то, что меняется за игрой: здоровье, героизм, опыт, состояния.
 */
export function versionDifferences(lodge: Json, phone: Json): string[] {
  const lines: string[] = [];
  const num = (data: Json, path: string): number | null => {
    const value = Number(get(data, path));
    return Number.isFinite(value) ? value : null;
  };
  const pair = (label: string, path: string): void => {
    const a = num(lodge, path);
    const b = num(phone, path);
    if (a !== b) lines.push(`${label}: в Ложе ${a ?? '—'}, на телефоне ${b ?? '—'}`);
  };
  pair('ОЗ', 'system.attributes.hp.value');
  pair('Временные ОЗ', 'system.attributes.hp.temp');
  pair('Очки героизма', 'system.resources.heroPoints.value');
  pair('Очки фокуса', 'system.resources.focus.value');
  pair('Опыт', 'system.details.xp.value');
  const states = (data: Json): string[] =>
    items(data)
      .filter((item) => STATE.has(String(item['type'])))
      .map((item) => `${String(item['name'] ?? '')}${typeof get(item, 'system.value.value') === 'number' ? ` ${String(get(item, 'system.value.value'))}` : ''}`)
      .sort();
  const a = states(lodge).join(', ');
  const b = states(phone).join(', ');
  if (a !== b) lines.push(`Состояния и эффекты: в Ложе — ${a || 'нет'}; на телефоне — ${b || 'нет'}`);
  const build = characterChanges(lodge, phone);
  // «Мелкие изменения» — только если других отличий нет вовсе.
  if (!build[0]?.startsWith('Мелкие')) for (const line of build) lines.push(`на телефоне ${line}`);
  if (!lines.length) lines.push('Отличия мелкие: потраченные ячейки, переключатели, вещи в руках и т. п.');
  return lines;
}
