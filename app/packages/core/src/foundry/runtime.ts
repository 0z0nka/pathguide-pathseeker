/**
 * Прослойка вместо Foundry: «мир», в котором запускается код системы PF2e.
 * Здесь собираются глобальные объекты, которых ждёт система (foundry, game, CONFIG, Hooks, ui, canvas…),
 * после чего загружается сам код PF2e и проходят те же шаги запуска, что и в Foundry: init → setup → ready.
 *
 * Всё, что касается окон и рисования карты Foundry, заменено пустышками: у нас свои экраны.
 * Сетка и жетоны открытой сцены — настоящие (canvas.ts): по ним система считает расстояния, фланкирование, ауры.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createTokenClass, GRID_DISTANCE, GRID_SIZE, Point, polygonBackends, Ray, Rectangle, SHAPES, SquareGrid } from './canvas.ts';
import * as dice from './dice.ts';
import { installDom } from './dom.ts';
import { installIteratorPolyfill } from './iterator-polyfill.ts';
import { ClientDatabaseBackend, CompendiumCollection, Document, DocumentCollection, DocumentSocketResponse, EmbeddedCollection, modifyBatch, type CompendiumProvider } from './document.ts';
import * as documents from './documents.ts';
import * as fields from './fields.ts';
import { DataModel, TypeDataModel } from './model.ts';
import { TOGGLE_I18N_FALLBACK_RU } from '../engine/toggle-labels.ts';
import * as utils from './utils.ts';
import { Collection, deepClone, expandObject, mergeObject, type Any } from './utils.ts';

const G = globalThis as Any;

/** Открытая сцена — та карта, что видна в Ложе. По ней система находит жетоны («canvas.scene»). */
export const canvasState: { scene: Any } = { scene: null };

/** Делает сцену открытой (или закрывает карту — null). */
export function setCanvasScene(scene: Any): void {
  canvasState.scene = scene ?? null;
}

// --- Пустышки ---------------------------------------------------------------------------------------

/** Имена пустышек, к которым обращались: помогает понять, не попала ли пустышка в расчёты. */
export const stubUsage = new Map<string, number>();

/**
 * Пустышка: объект, у которого есть любое свойство, который можно вызвать и от которого можно наследоваться.
 * Ею заменяется всё оконное хозяйство Foundry — код PF2e объявляет свои окна, но мы их никогда не открываем.
 */
export function makeStub(name: string, own: Record<string, Any> = {}): Any {
  const target: Any = function LodgeStub() {};
  Object.defineProperty(target, 'name', { value: name, configurable: true });
  for (const [key, value] of Object.entries(own)) target[key] = value;
  const children = new Map<string, Any>();
  // Объекты классов-наследников пустышки тоже «пустые»: любое их неизвестное свойство — пустышка.
  // Так окно PF2e можно создать (система делает это при запуске), хотя показывать его некому.
  const members = new Map<string, Any>();
  target.prototype = new Proxy(
    {},
    {
      get(_t, key) {
        if (typeof key === 'symbol' || key === 'then' || key === 'toJSON' || key === 'constructor') return undefined;
        let member = members.get(key);
        if (!member) {
          member = makeStub(`${name}#${key}`);
          members.set(key, member);
        }
        return member;
      },
    },
  );
  // У функции есть собственные свойства «length», «name» и т. п. — они не должны заслонять пустышки.
  const reserved = new Set(['length', 'name', 'arguments', 'caller', 'prototype', 'apply', 'call', 'bind', 'toString', 'constructor']);
  const proxy: Any = new Proxy(target, {
    get(t, key, receiver) {
      if (typeof key === 'symbol') {
        if (key === Symbol.toPrimitive) return () => '';
        if (key === Symbol.iterator) return undefined;
        return Reflect.get(t, key, receiver);
      }
      if (key === 'prototype') return t.prototype;
      if (key === 'then' || key === 'toJSON' || key === '__esModule') return undefined;
      if (Object.prototype.hasOwnProperty.call(t, key) && !(reserved.has(key) && !(key in own))) return t[key];
      if (key === 'name') return name;
      if (key === 'toString') return () => '';
      if (key === 'apply' || key === 'call' || key === 'bind') return Reflect.get(t, key, receiver);
      let child = children.get(key);
      if (!child) {
        child = makeStub(`${name}.${key}`);
        children.set(key, child);
      }
      return child;
    },
    set(t, key, value) {
      t[key] = value;
      return true;
    },
    has(t, key) {
      return typeof key === 'string' ? true : key in t;
    },
    apply(_t, _self, args) {
      stubUsage.set(name, (stubUsage.get(name) ?? 0) + 1);
      // Вызов вида Mixin(Base) должен вернуть класс, от которого можно наследоваться.
      if (args.length >= 1 && typeof args[0] === 'function') return args[0];
      return makeStub(`${name}()`);
    },
    construct(t, args, newTarget) {
      stubUsage.set(`new ${name}`, (stubUsage.get(`new ${name}`) ?? 0) + 1);
      return Reflect.construct(t, args, newTarget);
    },
  });
  return proxy;
}

/** Объект с настоящими свойствами; всё остальное — пустышки. */
function withStubs(name: string, real: Record<string, Any>): Any {
  const children = new Map<string, Any>();
  return new Proxy(real, {
    get(target, key, receiver) {
      if (typeof key === 'symbol' || key in target) return Reflect.get(target, key, receiver);
      if (key === 'then' || key === 'toJSON') return undefined;
      let child = children.get(key);
      if (!child) {
        child = makeStub(`${name}.${key}`);
        children.set(key, child);
      }
      return child;
    },
  });
}

/** Пустышка вместо стороннего пакета, который нужен только окнам: любое имя из него — тоже пустышка. */
function packageStub(name: string): Any {
  const names = makeStub(`${name}.*`);
  const prototype = new Proxy(
    {},
    {
      get(_target, key) {
        if (typeof key === 'symbol' || key === '__esModule' || key === 'then') return undefined;
        return names[key];
      },
    },
  );
  const target: Any = class LodgePackageStub {};
  return new Proxy(target, {
    getPrototypeOf: () => prototype,
    get(t, key, receiver) {
      if (typeof key === 'symbol' || key === 'prototype') return Reflect.get(t, key, receiver);
      if (key === '__esModule' || key === 'then') return undefined;
      return names[key];
    },
  });
}

// --- Шаблоны ----------------------------------------------------------------------------------------

/**
 * Шаблоны Handlebars системы мы не исполняем: экраны у нас свои. Но данные, которые система готовит для шаблона
 * (разбивка урона, применённые сопротивления, строка «получает 14 урона»), нужны журналу событий.
 * Поэтому «отрисовка» возвращает пустой элемент-метку, а сами данные запоминаются под её номером.
 */
export const templateData = new Map<string, { path: string; data: Any }>();
let templateCounter = 0;

export async function renderTemplate(path: string, data: Any = {}): Promise<string> {
  const key = String(++templateCounter);
  templateData.set(key, { path: String(path), data });
  // Держим только свежие записи: метка живёт столько, сколько идёт один бросок.
  if (templateData.size > 300) for (const old of templateData.keys()) if (templateData.size > 200) templateData.delete(old);
  const name = String(path).split('/').pop()?.replace(/\.hbs$/, '') ?? '';
  // Подпись «КС и результат»: система ищет в ней свои метки (<dc>, <adjusted>…), когда КС изменён обстоятельствами
  // (цель застигнута врасплох, укрытие). Отдаём ей ту же разметку, что и шаблон, иначе бросок обрывается.
  if (name === 'target-dc-result') {
    return `<div class="lodge-template" data-template="${name}" data-key="${key}"><div class="target-dc">${String(data?.dc?.markup ?? '')}</div><div class="result">${String(data?.result?.markup ?? '')}</div></div>`;
  }
  return `<div class="lodge-template" data-template="${name}" data-key="${key}"></div>`;
}

/** Данные шаблонов, метки которых есть в этом HTML: имя шаблона → данные (последние, если шаблон встретился дважды). */
export function templatesIn(html: Any): Record<string, Any> {
  const result: Record<string, Any> = {};
  if (typeof html !== 'string') return result;
  for (const match of html.matchAll(/data-template="([^"]*)" data-key="(\d+)"/g)) {
    const entry = templateData.get(match[2]!);
    if (entry) result[match[1]!] = entry.data;
  }
  return result;
}

// --- События ----------------------------------------------------------------------------------------

export class Hooks {
  static events: Record<string, { id: number; fn: (...args: Any[]) => Any; once: boolean }[]> = {};
  static #nextId = 1;
  /** Ошибки обработчиков: запуск их не прерывает, но мы их запоминаем для отчёта. */
  static problems: { where: string; message: string; stack?: string }[] = [];

  static on(hook: string, fn: (...args: Any[]) => Any, options: { once?: boolean } = {}): number {
    const id = Hooks.#nextId++;
    (Hooks.events[hook] ??= []).push({ id, fn, once: Boolean(options.once) });
    return id;
  }

  static once(hook: string, fn: (...args: Any[]) => Any): number {
    return Hooks.on(hook, fn, { once: true });
  }

  static off(hook: string, fn: Any): void {
    const list = Hooks.events[hook];
    if (!list) return;
    Hooks.events[hook] = list.filter((entry) => entry.id !== fn && entry.fn !== fn);
  }

  static #run(hook: string, args: Any[], stopOnFalse: boolean): boolean {
    const list = Hooks.events[hook];
    if (!list?.length) return true;
    for (const entry of [...list]) {
      if (entry.once) Hooks.off(hook, entry.id);
      try {
        const result = entry.fn(...args);
        if (result instanceof Promise) result.catch((error) => Hooks.onError(`Hooks.${hook}`, error));
        if (stopOnFalse && result === false) return false;
      } catch (error) {
        Hooks.onError(`Hooks.${hook}`, error);
      }
    }
    return true;
  }

  static callAll(hook: string, ...args: Any[]): boolean {
    Hooks.#run(hook, args, false);
    return true;
  }

  static call(hook: string, ...args: Any[]): boolean {
    return Hooks.#run(hook, args, true);
  }

  static onError(location: string, error: Any, _options: Any = {}): void {
    const message = error instanceof Error ? error.message : String(error);
    Hooks.problems.push({ where: location, message, stack: error instanceof Error ? error.stack : undefined });
    if (Hooks.problems.length > 500) Hooks.problems.shift();
    G.__LODGE_LOG__?.('error', `${location}: ${message}`, error);
  }
}

// --- Перевод слов интерфейса ------------------------------------------------------------------------

export class Localization {
  lang: string;
  #strings: Map<string, string>;
  #tree: Any = null;

  constructor(lang: string, strings: Map<string, string>) {
    this.lang = lang;
    this.#strings = strings;
  }

  get translations(): Any {
    return (this.#tree ??= expandObject(Object.fromEntries(this.#strings)));
  }

  get _fallback(): Any {
    return this.translations;
  }

  localize(stringId: Any): string {
    if (typeof stringId !== 'string') return stringId;
    return this.#strings.get(stringId) ?? stringId;
  }

  has(stringId: string): boolean {
    return this.#strings.has(stringId);
  }

  format(stringId: string, data: Any = {}): string {
    return this.localize(stringId).replace(/{([^}]+)}/g, (match, key: string) => (key in data ? String(data[key]) : match));
  }

  getListFormatter(options: { style?: string; type?: string } = {}): Any {
    return new Intl.ListFormat(this.lang, { style: (options.style ?? 'long') as Any, type: (options.type ?? 'conjunction') as Any });
  }

  sortObjects(objects: Any[], key: string): Any[] {
    const collator = new Intl.Collator(this.lang);
    return objects.sort((a, b) => collator.compare(String(a[key] ?? ''), String(b[key] ?? '')));
  }

  static localizeDataModel(): void {}

  static localizeSchema(): void {}
}

// --- Настройки --------------------------------------------------------------------------------------

export class ClientSettings {
  settings = new Map<string, Any>();
  menus = new Map<string, Any>();
  #values = new Map<string, Any>();
  #models = new Map<string, Any>();

  get storage(): Any {
    return new Map([
      ['world', { getSetting: (key: string) => (this.#values.has(key) ? { key, value: this.#values.get(key) } : undefined), getItem: (key: string) => this.#values.get(key) ?? null }],
      ['client', { getItem: (key: string) => this.#values.get(key) ?? null, setItem: (key: string, value: Any) => this.#values.set(key, value) }],
    ]);
  }

  register(namespace: string, key: string, data: Any): void {
    this.settings.set(`${namespace}.${key}`, { ...data, namespace, key, id: `${namespace}.${key}` });
  }

  registerMenu(namespace: string, key: string, data: Any): void {
    this.menus.set(`${namespace}.${key}`, data);
  }

  /** Значение настройки, заданное хозяином движка до запуска (настройки кампании). */
  preset(id: string, value: Any): void {
    this.#values.set(id, value);
    this.#models.delete(id);
  }

  get(namespace: string, key: string): Any {
    const id = `${namespace}.${key}`;
    const config = this.settings.get(id);
    if (!config) {
      if (namespace === 'core') return this.#values.get(id);
      throw new Error(`"${id}" is not a registered game setting`);
    }
    const raw = this.#values.has(id) ? this.#values.get(id) : config.default;
    const type = config.type;
    if (typeof type === 'function' && type.prototype instanceof DataModel) {
      if (!this.#models.has(id)) this.#models.set(id, type.fromSource(deepClone(raw ?? {}), { strict: false }));
      return this.#models.get(id);
    }
    if (type instanceof fields.DataField) {
      const cleaned = type.clean(deepClone(raw), {});
      return type.initialize(cleaned, null);
    }
    if (type === Number) return raw === null || raw === undefined ? raw : Number(raw);
    if (type === Boolean) return typeof raw === 'string' ? raw === 'true' : Boolean(raw);
    if (type === String) return raw === null || raw === undefined ? raw : String(raw);
    return raw !== null && typeof raw === 'object' ? deepClone(raw) : raw;
  }

  async set(namespace: string, key: string, value: Any, options: Any = {}): Promise<Any> {
    const id = `${namespace}.${key}`;
    const config = this.settings.get(id);
    if (!config && namespace !== 'core') throw new Error(`"${id}" is not a registered game setting`);
    if (value instanceof DataModel) value = value.toObject();
    this.#values.set(id, value);
    this.#models.delete(id);
    const current = config ? this.get(namespace, key) : value;
    // В Foundry настройка сохраняется через сервер, и обработчик срабатывает уже после возврата из вызова.
    await Promise.resolve();
    try {
      config?.onChange?.(current, options, G.game?.user?.id);
    } catch (error) {
      Hooks.onError(`settings.${id}.onChange`, error);
    }
    Hooks.callAll('lodge.setting', id, value);
    return current;
  }
}

// --- Константы --------------------------------------------------------------------------------------

const invert = (obj: Record<string, Any>): Record<string, string> => Object.fromEntries(Object.entries(obj).map(([key, value]) => [String(value), key]));

function makeConst(): Any {
  const real: Any = {
    BASE_DOCUMENT_TYPE: 'base',
    vtt: 'Foundry VTT',
    ACTIVE_EFFECT_MODES: { CUSTOM: 0, MULTIPLY: 1, ADD: 2, DOWNGRADE: 3, UPGRADE: 4, OVERRIDE: 5 },
    ACTIVE_EFFECT_CHANGE_PHASES: ['initial', 'final'],
    ACTIVE_EFFECT_CHANGE_TYPES: { custom: 0, multiply: 10, add: 20, subtract: 20, downgrade: 30, upgrade: 40, override: 50 },
    ACTIVE_EFFECT_DURATION_UNITS: ['years', 'months', 'days', 'hours', 'minutes', 'seconds', 'rounds', 'turns'],
    ACTIVE_EFFECT_EXPIRY_EVENTS: ['combatStart', 'roundStart', 'turnStart', 'combatEnd', 'roundEnd', 'turnEnd'],
    ACTIVE_EFFECT_SHOW_ICON: { NEVER: 0, CONDITIONAL: 1, ALWAYS: 2 },
    CHAT_MESSAGE_STYLES: { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 },
    CHAT_MESSAGE_TYPES: { OTHER: 0, OOC: 1, IC: 2, EMOTE: 3 },
    COMPENDIUM_DOCUMENT_TYPES: ['Actor', 'Adventure', 'Cards', 'Item', 'JournalEntry', 'Macro', 'Playlist', 'RollTable', 'Scene'],
    WORLD_DOCUMENT_TYPES: ['Actor', 'Cards', 'ChatMessage', 'Combat', 'FogExploration', 'Folder', 'Item', 'JournalEntry', 'Macro', 'Playlist', 'RollTable', 'Scene', 'Setting', 'User'],
    DEFAULT_TOKEN: 'icons/svg/mystery-man.svg',
    DICE_ROLL_MODES: { PUBLIC: 'publicroll', PRIVATE: 'gmroll', BLIND: 'blindroll', SELF: 'selfroll' },
    DOCUMENT_OWNERSHIP_LEVELS: { INHERIT: -1, NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3 },
    DOCUMENT_META_OWNERSHIP_LEVELS: { DEFAULT: -20, NOCHANGE: -10 },
    GRID_TYPES: { GRIDLESS: 0, SQUARE: 1, HEXODDR: 2, HEXEVENR: 3, HEXODDQ: 4, HEXEVENQ: 5 },
    GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, APPROXIMATE: 2, RECTILINEAR: 3, ALTERNATING_1: 4, ALTERNATING_2: 5, ILLEGAL: 6 },
    GRID_SNAPPING_MODES: { CENTER: 0x1, EDGE_MIDPOINT: 0x2, TOP_LEFT_VERTEX: 0x10, TOP_RIGHT_VERTEX: 0x20, BOTTOM_LEFT_VERTEX: 0x40, BOTTOM_RIGHT_VERTEX: 0x80, VERTEX: 0xf0, TOP_LEFT_CORNER: 0x100, TOP_RIGHT_CORNER: 0x200, BOTTOM_LEFT_CORNER: 0x400, BOTTOM_RIGHT_CORNER: 0x800, CORNER: 0xf00, TOP_SIDE_MIDPOINT: 0x1000, BOTTOM_SIDE_MIDPOINT: 0x2000, LEFT_SIDE_MIDPOINT: 0x4000, RIGHT_SIDE_MIDPOINT: 0x8000, SIDE_MIDPOINT: 0xf000 },
    KEYBINDING_PRECEDENCE: { PRIORITY: 0, NORMAL: 1, DEFERRED: 2 },
    MOVEMENT_DIRECTIONS: { UP: 0x1, DOWN: 0x2, LEFT: 0x4, RIGHT: 0x8, DESCEND: 0x10, ASCEND: 0x20 },
    REGION_VISIBILITY: { LAYER: 0, GAMEMASTER: 1, ALWAYS: 2 },
    SORT_INTEGER_DENSITY: 100000,
    TEXT_ANCHOR_POINTS: { CENTER: 0, BOTTOM: 1, TOP: 2, LEFT: 3, RIGHT: 4 },
    TOKEN_DISPLAY_MODES: { NONE: 0, CONTROL: 10, OWNER_HOVER: 20, HOVER: 30, OWNER: 40, ALWAYS: 50 },
    TOKEN_DISPOSITIONS: { SECRET: -2, HOSTILE: -1, NEUTRAL: 0, FRIENDLY: 1 },
    TOKEN_TURN_MARKER_MODES: { DISABLED: 0, DEFAULT: 1, CUSTOM: 2 },
    USER_ROLES: { NONE: 0, PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_SENSE_TYPES: { NONE: 0, LIMITED: 10, NORMAL: 20, PROXIMITY: 30, DISTANCE: 40 },
    IMAGE_FILE_EXTENSIONS: { apng: 'image/apng', avif: 'image/avif', bmp: 'image/bmp', gif: 'image/gif', jpeg: 'image/jpeg', jpg: 'image/jpeg', png: 'image/png', svg: 'image/svg+xml', tiff: 'image/tiff', webp: 'image/webp' },
    VIDEO_FILE_EXTENSIONS: { m4v: 'video/mp4', mp4: 'video/mp4', ogv: 'video/ogg', webm: 'video/webm' },
    TIMEOUTS: { FOUNDRY_WEBSITE: 10000, PACKAGE_REPOSITORY: 5000, IP_DISCOVERY: 5000, REMOTE_PACKAGE: 5000 },
    SHOWDOWN_OPTIONS: {},
  };
  real.USER_ROLE_NAMES = invert(real.USER_ROLES);
  real.CHAT_MESSAGE_MODES = real.DICE_ROLL_MODES;
  return withStubs('CONST', real);
}

// --- Хозяин движка ----------------------------------------------------------------------------------

export interface FoundryHost {
  /** Сведения о системе и шаблон данных: файл vendor/pf2e-env.json. */
  env: { system: Any; template: Any };
  /** Слова интерфейса: ключ → [английский, русский или null]. */
  strings: Iterable<[key: string, en: string, ru: string | null]>;
  language: 'ru' | 'en';
  compendium: CompendiumProvider;
  /** Состояния (ошеломлён, испуган…) в виде записей компендиума. */
  conditions: Any[];
  uuidRedirects: Record<string, string>;
  /** Загружает собранный код системы: import('…/vendor/pf2e.mjs'). */
  loadSystem: () => Promise<unknown>;
  /** Значения настроек системы, заданные заранее: «pf2e.freeArchetypeVariant» → true. */
  settings?: Record<string, unknown>;
  log?: (level: 'info' | 'warn' | 'error', message: string, detail?: unknown) => void;
}

export interface World {
  game: Any;
  CONFIG: Any;
  Hooks: typeof Hooks;
  settings: ClientSettings;
  problems: typeof Hooks.problems;
  /** Сколько миллисекунд занял каждый шаг запуска. */
  timings: Record<string, number>;
}

let world: World | null = null;

export function getWorld(): World {
  if (!world) throw new Error('Движок правил ещё не запущен');
  return world;
}

/** Разбор ссылки вида «Compendium.pf2e.feats-srd.Item.<id>» или «Actor.<id>.Item.<id>». */
export function parseUuid(uuid: Any): Any {
  if (typeof uuid !== 'string' || !uuid) return null;
  const parts = uuid.split('.');
  let collection: Any;
  let rest: string[];
  if (parts[0] === 'Compendium') {
    if (parts.length < 4) return null;
    collection = G.game?.packs?.get(`${parts[1]}.${parts[2]}`);
    rest = parts.slice(3);
    // Старый вид без слова «Item»: Compendium.pf2e.feats-srd.<id>
    if (rest.length === 1) rest = [collection?.documentName ?? 'Item', rest[0]!];
  } else {
    rest = parts;
    collection = G.game?.collections?.get(parts[0]);
  }
  if (rest.length < 2) return null;
  const [primaryType, primaryId, ...embedded] = rest as [string, string, ...string[]];
  const deepType = embedded.length >= 2 ? embedded[embedded.length - 2]! : primaryType;
  const deepId = embedded.length >= 2 ? embedded[embedded.length - 1]! : primaryId;
  return {
    uuid,
    type: deepType,
    id: deepId,
    collection,
    embedded,
    primaryType: embedded.length ? primaryType : undefined,
    primaryId: embedded.length ? primaryId : undefined,
    documentType: primaryType,
    documentId: primaryId,
  };
}

export function fromUuidSync(uuid: Any, _options: Any = {}): Any {
  if (typeof uuid !== 'string') return null;
  uuid = G.CONFIG?.compendium?.uuidRedirects?.[uuid] ?? uuid;
  const parsed = parseUuid(uuid);
  if (!parsed?.collection) return null;
  let doc = parsed.collection.get(parsed.documentId) ?? null;
  for (let index = 0; doc && index + 1 < parsed.embedded.length; index += 2) {
    doc = doc.getEmbeddedDocument?.(parsed.embedded[index], parsed.embedded[index + 1]) ?? null;
  }
  return doc;
}

// --- Сборка мира ------------------------------------------------------------------------------------

function buildModel(template: Any): Any {
  const model: Any = {};
  for (const documentName of Object.keys(template)) {
    const section = template[documentName];
    const templates = section.templates ?? {};
    model[documentName] = {};
    for (const type of section.types ?? []) {
      const own = deepClone(section[type] ?? {});
      const merged: Any = {};
      for (const name of own.templates ?? []) mergeObject(merged, deepClone(templates[name] ?? {}));
      delete own.templates;
      model[documentName][type] = mergeObject(merged, own);
    }
  }
  return model;
}

function defineGlobal(name: string, value: Any, force = false): void {
  if (!force && name in G && G[name] !== undefined) return;
  Object.defineProperty(G, name, { value, writable: true, configurable: true, enumerable: false });
}

function installBrowserStandIns(): void {
  // В окне программы и на телефоне всё это настоящее; в Node.js (главный процесс Ложи, проверки) — пустышки.
  defineGlobal('window', G);
  defineGlobal('self', G);
  // Разметка страницы: своя лёгкая замена (dom.ts). Подписи бросков и сообщения код PF2e собирает через неё.
  installDom(G);
  for (const name of ['HTMLElement', 'Element', 'Node', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'HTMLButtonElement', 'HTMLAnchorElement', 'HTMLImageElement', 'HTMLFormElement', 'HTMLTemplateElement', 'HTMLDivElement', 'HTMLSpanElement', 'HTMLLIElement', 'HTMLCanvasElement', 'HTMLVideoElement', 'DocumentFragment', 'ShadowRoot', 'MouseEvent', 'KeyboardEvent', 'PointerEvent', 'DragEvent', 'ClipboardEvent', 'FocusEvent', 'InputEvent', 'WheelEvent', 'SubmitEvent', 'DOMParser', 'MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'Image', 'FormData', 'Text', 'Range', 'DOMRect', 'CSSStyleSheet', 'FileReader', 'Audio']) {
    if (!(name in G)) defineGlobal(name, makeStub(name));
  }
  // Свои теги страницы системе не нужны (окон у нас нет), а настоящий браузер её классы-пустышки не примет:
  // на странице Путеискателя регистрация тегов подменяется так же, как вне браузера.
  defineGlobal('customElements', { define() {}, get: () => undefined, whenDefined: async () => undefined, upgrade() {}, getName: () => null }, true);
  if (!('localStorage' in G)) {
    const store = new Map<string, string>();
    defineGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, String(value)), removeItem: (key: string) => store.delete(key), clear: () => store.clear() });
  }
  if (!('sessionStorage' in G)) defineGlobal('sessionStorage', G.localStorage);
  if (!('requestAnimationFrame' in G)) defineGlobal('requestAnimationFrame', (fn: () => void) => setTimeout(fn, 0));
  if (!('cancelAnimationFrame' in G)) defineGlobal('cancelAnimationFrame', (id: Any) => clearTimeout(id));
  if (!('matchMedia' in G)) defineGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  if (!('getComputedStyle' in G)) defineGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  if (!('CSS' in G)) defineGlobal('CSS', { escape: (value: string) => value, supports: () => false });
  if (!('location' in G)) defineGlobal('location', { href: 'lodge://engine/', origin: 'lodge://engine', pathname: '/', search: '', hash: '', reload() {} });
  if (!('addEventListener' in G)) {
    defineGlobal('addEventListener', () => undefined);
    defineGlobal('removeEventListener', () => undefined);
    defineGlobal('dispatchEvent', () => true);
  }
}

function makeFoundry(settings: ClientSettings): Any {
  class TextEditor {
    static async enrichHTML(content: Any): Promise<string> {
      return String(content ?? '');
    }

    static decodeHTML(html: string): string {
      return utils.unescapeHTML(html);
    }

    static truncateText(text: string, options: { maxLength?: number } = {}): string {
      const max = options.maxLength ?? 50;
      return text.length > max ? `${text.slice(0, max - 1)}…` : text;
    }

    static previewHTML(html: string): string {
      return String(html ?? '').replace(/<[^>]+>/g, ' ');
    }

    static getContentLink(): Any {
      return null;
    }

    static async getDragEventData(): Promise<Any> {
      return {};
    }

    static implementation = TextEditor;
  }

  class LightData extends DataModel {
    static override defineSchema(): Any {
      return {
        negative: new fields.BooleanField(),
        priority: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        alpha: new fields.AlphaField({ initial: 0.5 }),
        angle: new fields.AngleField({ initial: 360, normalize: false }),
        bright: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        color: new fields.ColorField(),
        coloration: new fields.NumberField({ required: true, initial: 1 }),
        dim: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        attenuation: new fields.AlphaField({ initial: 0.5 }),
        luminosity: new fields.NumberField({ required: true, nullable: false, initial: 0.5 }),
        saturation: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        contrast: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        shadows: new fields.NumberField({ required: true, nullable: false, initial: 0 }),
        animation: new fields.ObjectField(),
        darkness: new fields.ObjectField(),
      };
    }
  }

  class RegionBehaviorType extends TypeDataModel {
    static events: Any = {};
  }

  class TerrainData extends DataModel {
    static override defineSchema(): Any {
      return { difficulty: new fields.NumberField({ required: true, nullable: true, initial: 1 }) };
    }

    static resolveTerrainEffects(): Any {
      return undefined;
    }
  }

  /**
   * Основа окон Foundry. Окна PF2e мы не показываем, но некоторые из них задают вопрос и ждут ответа
   * (например, выбор варианта при добавлении черты). Поэтому открытие и закрытие окна — настоящие события:
   * движок ловит их и передаёт вопрос своему экрану.
   */
  class ApplicationV2 extends makeStub('foundry.applications.api.ApplicationV2~') {
    static DEFAULT_OPTIONS: Any = {};
    static PARTS: Any = {};
    declare options: Any;

    constructor(options: Any = {}) {
      super();
      const chain: Any[] = [];
      for (let cls: Any = this.constructor; cls && cls !== Function.prototype; cls = Object.getPrototypeOf(cls)) {
        if (Object.prototype.hasOwnProperty.call(cls, 'DEFAULT_OPTIONS') && cls.DEFAULT_OPTIONS?.constructor === Object) chain.unshift(cls.DEFAULT_OPTIONS);
      }
      const merged: Any = {};
      for (const defaults of chain) mergeObject(merged, deepClone(defaults));
      if (options && options.constructor === Object) {
        for (const [key, value] of Object.entries(options)) {
          if (value && (value as Any).constructor === Object && merged[key]?.constructor === Object) Object.assign(merged[key], value);
          else merged[key] = value;
        }
      }
      merged.window ??= {};
      merged.position ??= {};
      merged.classes ??= [];
      merged.actions ??= {};
      Object.defineProperty(this, 'options', { value: merged, writable: true, configurable: true, enumerable: true });
    }

    get rendered(): boolean {
      return false;
    }

    async render(...args: Any[]): Promise<this> {
      Hooks.callAll('lodge.appRender', this, args);
      return this;
    }

    async close(options: Any = {}): Promise<this> {
      (this as Any)._onClose?.(options);
      Hooks.callAll('lodge.appClose', this);
      return this;
    }

    _onClose(_options?: Any): void {}
  }

  /**
   * Окна старого образца (Application). Из них нам нужны два: окно модификаторов проверки и окно урона —
   * система открывает их перед броском и ждёт. Открытие — событие «lodge.appRender»: движок ловит его,
   * показывает своё окно броска и отвечает системе.
   */
  class ApplicationV1 extends makeStub('foundry.appv1.api.Application~') {
    declare options: Any;

    static get defaultOptions(): Any {
      return { classes: [], popOut: true, width: null, height: null, title: '', template: null, tabs: [], dragDrop: [], filters: [], scrollY: [] };
    }

    constructor(options: Any = {}) {
      super();
      const merged = mergeObject(deepClone((this.constructor as Any).defaultOptions ?? {}), options && options.constructor === Object ? options : {});
      Object.defineProperty(this, 'options', { value: merged, writable: true, configurable: true, enumerable: true });
    }

    get rendered(): boolean {
      return false;
    }

    get title(): string {
      return String(this.options?.title ?? '');
    }

    render(...args: Any[]): this {
      Hooks.callAll('lodge.appRender', this, args);
      return this;
    }

    async close(_options: Any = {}): Promise<void> {
      Hooks.callAll('lodge.appClose', this);
    }
  }

  class FormApplicationV1 extends ApplicationV1 {
    declare object: Any;

    constructor(object: Any = {}, options: Any = {}) {
      super(options);
      Object.defineProperty(this, 'object', { value: object, writable: true, configurable: true, enumerable: true });
    }
  }

  /** Вопросы «да/нет» от системы: отвечаем согласием, уточняющие окна — без ответа. */
  class DialogV2 extends ApplicationV2 {
    static async confirm(): Promise<boolean> {
      return true;
    }

    static async prompt(): Promise<Any> {
      return null;
    }

    static async wait(): Promise<Any> {
      return null;
    }

    static async input(): Promise<Any> {
      return null;
    }

    static async query(): Promise<Any> {
      return null;
    }
  }

  const collectionClasses = { ...documents.collections, CompendiumCollection, DocumentCollection, WorldCollection: DocumentCollection };

  const foundry: Any = {
    CONST: G.CONST,
    utils: withStubs('foundry.utils', { ...utils, parseUuid, fromUuid: async (uuid: Any, options: Any) => fromUuidSync(uuid, options), fromUuidSync }),
    abstract: withStubs('foundry.abstract', { DataModel, TypeDataModel, Document, EmbeddedCollection, DocumentSocketResponse, DatabaseBackend: ClientDatabaseBackend }),
    data: withStubs('foundry.data', {
      fields,
      validation: { DataModelValidationFailure: fields.DataModelValidationFailure, DataModelValidationError: fields.DataModelValidationError },
      operators: { DataFieldOperator: utils.DataFieldOperator, ForcedDeletion: utils.ForcedDeletion, ForcedReplacement: utils.ForcedReplacement },
      validators: { isValidId: (id: Any) => typeof id === 'string' && /^[a-zA-Z0-9]{16}$/.test(id) },
      ClientDatabaseBackend,
      PrototypeToken: documents.PrototypeToken,
      LightData,
      TerrainData,
      regionBehaviors: withStubs('foundry.data.regionBehaviors', { RegionBehaviorType }),
    }),
    documents: withStubs('foundry.documents', {
      ...documents,
      modifyBatch,
      collections: withStubs('foundry.documents.collections', collectionClasses),
      abstract: withStubs('foundry.documents.abstract', { DocumentCollection, WorldCollection: DocumentCollection, ClientDocumentMixin: (base: Any) => base }),
    }),
    dice: withStubs('foundry.dice', {
      Roll: dice.Roll,
      MersenneTwister: dice.MersenneTwister,
      terms: { RollTerm: dice.RollTerm, DiceTerm: dice.DiceTerm, Die: dice.Die, Coin: dice.Coin, FateDie: dice.FateDie, NumericTerm: dice.NumericTerm, OperatorTerm: dice.OperatorTerm, ParentheticalTerm: dice.ParentheticalTerm, PoolTerm: dice.PoolTerm, FunctionTerm: dice.FunctionTerm, MathTerm: dice.FunctionTerm, StringTerm: dice.StringTerm },
    }),
    helpers: withStubs('foundry.helpers', {
      Hooks,
      Localization,
      ClientSettings,
      SocketInterface: { dispatch: async () => ({ result: [] }) },
      media: withStubs('foundry.helpers.media', {
        ImageHelper: { hasImageExtension: (path: Any) => typeof path === 'string' && /\.(apng|avif|bmp|gif|jpe?g|png|svg|tiff|webp)(\?.*)?$/i.test(path) },
        VideoHelper: { hasVideoExtension: (path: Any) => typeof path === 'string' && /\.(m4v|mp4|ogv|webm)(\?.*)?$/i.test(path) },
      }),
    }),
    applications: withStubs('foundry.applications', {
      instances: new Map(),
      handlebars: { renderTemplate, getTemplate: async (path: string) => (data: Any) => renderTemplate(path, data), loadTemplates: async () => undefined },
      api: withStubs('foundry.applications.api', { ApplicationV2, DialogV2 }),
      ux: withStubs('foundry.applications.ux', { TextEditor }),
    }),
    appv1: withStubs('foundry.appv1', { api: withStubs('foundry.appv1.api', { Application: ApplicationV1, FormApplication: FormApplicationV1 }) }),
    canvas: withStubs('foundry.canvas', {
      placeables: withStubs('foundry.canvas.placeables', { Token: createTokenClass(makeStub('foundry.canvas.placeables.PlaceableObject')) }),
      geometry: withStubs('foundry.canvas.geometry', { Ray }),
    }),
    grid: withStubs('foundry.grid', { SquareGrid }),
    audio: makeStub('foundry.audio'),
    prosemirror: makeStub('foundry.prosemirror'),
    packages: makeStub('foundry.packages'),
    nue: makeStub('foundry.nue'),
    Game: class {},
  };
  void settings;
  return foundry;
}

function documentConfig(documentClass: Any, collection?: Any): Any {
  return withStubs(`CONFIG.${documentClass.documentName}`, {
    documentClass,
    collection,
    dataModels: {},
    typeLabels: {},
    typeIcons: {},
    sheetClasses: {},
    compendiumIndexFields: [],
    trackableAttributes: {},
    defaultType: undefined,
  });
}

function makeConfig(): Any {
  const c = documents.collections;
  const real: Any = {
    debug: {},
    DatabaseBackend: new ClientDatabaseBackend(),
    Actor: documentConfig(documents.Actor, c.Actors),
    Item: documentConfig(documents.Item, c.Items),
    ActiveEffect: documentConfig(documents.ActiveEffect),
    ChatMessage: documentConfig(documents.ChatMessage, c.Messages),
    Combat: Object.assign(documentConfig(documents.Combat, c.CombatEncounters), { initiative: { formula: null, decimals: 2 }, sounds: {} }),
    Combatant: documentConfig(documents.Combatant),
    CombatantGroup: documentConfig(documents.CombatantGroup),
    Scene: documentConfig(documents.Scene, c.Scenes),
    Token: Object.assign(documentConfig(documents.TokenDocument), { movement: { actions: makeStub('CONFIG.Token.movement.actions'), defaultAction: 'walk', TerrainData: null } }),
    User: documentConfig(documents.User, c.Users),
    Macro: documentConfig(documents.Macro, c.Macros),
    Folder: documentConfig(documents.Folder, c.Folders),
    JournalEntry: documentConfig(documents.JournalEntry, c.Journal),
    JournalEntryPage: documentConfig(documents.JournalEntryPage),
    RollTable: documentConfig(documents.RollTable, c.RollTables),
    TableResult: documentConfig(documents.TableResult),
    Setting: documentConfig(documents.Setting, c.WorldSettings),
    Region: documentConfig(documents.RegionDocument),
    RegionBehavior: documentConfig(documents.RegionBehavior),
    Wall: documentConfig(documents.WallDocument),
    AmbientLight: documentConfig(documents.AmbientLightDocument),
    Tile: documentConfig(documents.TileDocument),
    Drawing: documentConfig(documents.DrawingDocument),
    Note: documentConfig(documents.NoteDocument),
    MeasuredTemplate: documentConfig(documents.MeasuredTemplateDocument),
    AmbientSound: documentConfig(documents.AmbientSoundDocument),
    Playlist: documentConfig(documents.Playlist, c.Playlists),
    PlaylistSound: documentConfig(documents.PlaylistSound),
    Cards: documentConfig(documents.Cards, c.CardStacks),
    Card: documentConfig(documents.Card),
    Adventure: documentConfig(documents.Adventure),
    FogExploration: documentConfig(documents.FogExploration),
    ActorDelta: documentConfig(documents.ActorDelta),
    Level: documentConfig(documents.Level),
    Dice: {
      rolls: [dice.Roll],
      types: [dice.Die, dice.FateDie],
      terms: { c: dice.Coin, d: dice.Die, f: dice.FateDie },
      termTypes: { DiceTerm: dice.DiceTerm, Die: dice.Die, Coin: dice.Coin, FateDie: dice.FateDie, FunctionTerm: dice.FunctionTerm, NumericTerm: dice.NumericTerm, OperatorTerm: dice.OperatorTerm, ParentheticalTerm: dice.ParentheticalTerm, PoolTerm: dice.PoolTerm, StringTerm: dice.StringTerm },
      rollModes: {},
      randomUniform: () => dice.randomSource.uniform(),
      fulfillment: { defaultMethod: '', methods: {}, dice: {} },
      functions: {},
    },
    time: { roundTime: 0, turnTime: 0, worldCalendarConfig: {}, worldCalendarClass: null, earthCalendarClass: null, formatters: {} },
    ui: {},
    ux: {},
    TextEditor: { enrichers: [] },
    compendium: { uuidRedirects: {} },
    specialStatusEffects: { DEFEATED: 'dead', INVISIBLE: 'invisible', BLIND: 'blind', BURROW: 'burrow', HOVER: 'hover', FLY: 'fly' },
    statusEffects: [],
    queries: {},
    sounds: {},
    fontDefinitions: {},
    controlIcons: {},
    defaultFontFamily: 'sans-serif',
    Canvas: withStubs('CONFIG.Canvas', { polygonBackends }),
  };
  return withStubs('CONFIG', real);
}

/** Запускает прослойку и код системы PF2e. Повторный вызов возвращает уже запущенный мир. */
export async function bootFoundry(host: FoundryHost): Promise<World> {
  if (world) return world;
  installIteratorPolyfill();
  const log = host.log ?? (() => undefined);
  G.__LODGE_LOG__ = log;
  const timings: Record<string, number> = {};
  let lap = performance.now();
  const mark = (label: string): void => {
    const now = performance.now();
    timings[label] = Math.round(now - lap);
    lap = now;
  };
  utils.installPrimitives();
  installBrowserStandIns();

  const strings = new Map<string, string>();
  const english = new Map<string, string>();
  for (const [key, en, ru] of host.strings) {
    english.set(key, en);
    strings.set(key, host.language === 'ru' ? (ru ?? en) : en);
  }
  if (host.language === 'ru') {
    for (const [key, ru] of Object.entries(TOGGLE_I18N_FALLBACK_RU)) {
      const existing = strings.get(key);
      if (!existing || !/[\u0400-\u04FF]/.test(existing)) {
        strings.set(key, ru);
      }
    }
  }

  // То, что код системы получает от сборки (см. scripts/build-pf2e.mjs).
  G.__PF2E_ENV__ = { EN_JSON: expandObject(Object.fromEntries(english)), CONDITION_SOURCES: host.conditions, UUID_REDIRECTS: host.uuidRedirects };
  G.__LODGE_STUB__ = packageStub;

  const settings = new ClientSettings();
  // Настройки самой Foundry, на которые опирается система.
  const core: Record<string, Any> = {
    language: host.language,
    rollMode: 'publicroll',
    messageMode: 'public',
    combatTrackerConfig: {},
    defaultToken: {},
    chatBubbles: true,
    chatBubblesPan: false,
    dynamicTokenRing: 'coreBronze',
    dynamicTokenRingFitMode: 'grid',
    tokenAutoRotate: false,
    noCanvas: true,
    time: 0,
    compendiumConfiguration: {},
    tokenDragPreview: false,
    visionAnimation: false,
    scrollingStatusText: false,
    leftClickRelease: false,
    combatTheme: 'none',
    uiConfig: {},
    fontSize: 5,
  };
  for (const [key, value] of Object.entries(core)) settings.register('core', key, { name: key, scope: 'world', config: false, default: value });
  for (const [id, value] of Object.entries(host.settings ?? {})) settings.preset(id, value);

  defineGlobal('CONST', makeConst(), true);
  const foundry = makeFoundry(settings);
  defineGlobal('foundry', foundry, true);
  const CONFIG = makeConfig();
  defineGlobal('CONFIG', CONFIG, true);
  defineGlobal('Hooks', Hooks, true);

  const model = buildModel(host.env.template);
  const system = {
    ...host.env.system,
    id: 'pf2e',
    documentTypes: {
      Actor: { ...Object.fromEntries(Object.keys(model.Actor ?? {}).map((type) => [type, {}])), ...(host.env.system.documentTypes?.Actor ?? {}) },
      Item: { ...Object.fromEntries(Object.keys(model.Item ?? {}).map((type) => [type, {}])), ...(host.env.system.documentTypes?.Item ?? {}) },
    },
    flags: host.env.system.flags ?? {},
    template: host.env.template,
    strictDataCleaning: false,
  };

  const collectionMap = new Collection<Any>();
  const game: Any = {
    _documentsReady: false,
    ready: false,
    system,
    world: { id: 'lodge', title: 'Ложа Путеводителя', system: 'pf2e', flags: {} },
    release: { generation: 14, build: 370, version: '14.370', isNewer: () => false, isGenerationalChange: () => false },
    version: '14.370',
    userId: 'LodgeGameMaster0',
    data: { files: { s3: null } },
    model,
    documentTypes: {},
    settings,
    i18n: new Localization(host.language, strings),
    collections: collectionMap,
    packs: new Collection<Any>(),
    modules: new Collection<Any>(),
    time: {
      worldTime: 0,
      components: {},
      calendar: makeStub('game.time.calendar'),
      /** Двигает мировое время: по нему истекают эффекты (раунд — 6 секунд). */
      async advance(seconds: number): Promise<number> {
        const delta = Number(seconds) || 0;
        if (!delta) return this.worldTime;
        this.worldTime = Math.max(0, this.worldTime + delta);
        Hooks.callAll('updateWorldTime', this.worldTime, delta);
        return this.worldTime;
      },
      async set(value: number): Promise<number> {
        return this.advance((Number(value) || 0) - this.worldTime);
      },
    },
    socket: { on() {}, off() {}, emit() {}, once() {} },
    keybindings: makeStub('game.keybindings'),
    keyboard: makeStub('game.keyboard', { isModifierActive: () => false, downKeys: new Set() }),
    tooltip: makeStub('game.tooltip'),
    audio: makeStub('game.audio'),
    video: makeStub('game.video'),
    clipboard: makeStub('game.clipboard'),
    tours: makeStub('game.tours'),
    issues: makeStub('game.issues'),
    nue: makeStub('game.nue'),
    canvas: undefined,
    combat: null,
    paused: false,
    view: 'game',
    activeTool: 'select',
    permissions: {},
    documentIndex: makeStub('game.documentIndex'),
    togglePause() {},
    getPackageScopes: () => ['core', 'pf2e', 'lodge', 'world'],
  };
  // Текущий бой — встреча, отмеченная как идущая (в Foundry — «просматриваемая»).
  delete game.combat;
  Object.defineProperty(game, 'combat', { get: () => game.combats?.find?.((combat: Any) => combat.active) ?? null, configurable: true });
  defineGlobal('game', game, true);

  // Уведомление Foundry возвращает объект: у «полосы загрузки» система потом зовёт update и читает pct.
  const notice = (level: 'info' | 'warn' | 'error', message: Any): Any => {
    if (message) log(level, String(message));
    return { id: 0, pct: 0, active: false, update() {}, remove() {} };
  };
  const ui = withStubs('ui', {
    notifications: {
      info: (message: Any) => notice('info', message),
      warn: (message: Any) => notice('warn', message),
      error: (message: Any) => notice('error', message),
      notify: (message: Any) => notice('info', message),
      success: (message: Any) => notice('info', message),
      remove() {},
      clear() {},
    },
    windows: {},
  });
  defineGlobal('ui', ui, true);
  // «Холст»: открытая сцена (карта) с жетонами. Пока сцены нет, система считает, что карты нет (canvas.ready).
  const grid = new SquareGrid(GRID_SIZE, GRID_DISTANCE);
  const placeablesOf = (): Any[] => (canvasState.scene ? canvasState.scene.tokens.contents.map((token: Any) => token.object).filter(Boolean) : []);
  const tokensLayer = {
    get placeables(): Any[] {
      return placeablesOf();
    },
    get controlled(): Any[] {
      return [];
    },
    get ownedTokens(): Any[] {
      return placeablesOf();
    },
    get: (id: string) => placeablesOf().find((token) => token.id === id),
    objects: null,
    turnMarkers: new Set(),
    // Панель кнопок над жетоном в Foundry: у нас её нет, система только спрашивает, открыта ли она.
    hud: { rendered: false, object: null, render() {}, close() {}, clear() {} },
  };
  const canvas = makeStub('canvas', {
    perception: { update() {}, initialize() {} },
    templates: { placeables: [] },
    regions: { placeables: [] },
    tokens: tokensLayer,
  });
  Object.defineProperties(canvas, {
    ready: { get: () => Boolean(canvasState.scene), configurable: true },
    initialized: { get: () => Boolean(canvasState.scene), configurable: true },
    scene: { get: () => canvasState.scene, configurable: true },
    grid: { get: () => grid, configurable: true },
    dimensions: {
      get: () => {
        const scene = canvasState.scene;
        if (!scene) return null;
        const width = Number(scene.width) || GRID_SIZE * 30;
        const height = Number(scene.height) || GRID_SIZE * 20;
        const rect = new Rectangle(0, 0, width, height);
        return { size: GRID_SIZE, distance: GRID_DISTANCE, width, height, sceneWidth: width, sceneHeight: height, sceneX: 0, sceneY: 0, rect, sceneRect: rect, uiScale: 1, distancePixels: GRID_SIZE / GRID_DISTANCE };
      },
      configurable: true,
    },
  });
  defineGlobal('canvas', canvas, true);
  game.canvas = canvas;

  // Классы, от которых наследуется код системы.
  const documentGlobals: Record<string, Any> = {
    Actor: documents.Actor,
    Item: documents.Item,
    ActiveEffect: documents.ActiveEffect,
    ChatMessage: documents.ChatMessage,
    Combat: documents.Combat,
    Combatant: documents.Combatant,
    Scene: documents.Scene,
    TokenDocument: documents.TokenDocument,
    User: documents.User,
    Macro: documents.Macro,
    JournalEntry: documents.JournalEntry,
    JournalEntryPage: documents.JournalEntryPage,
    RollTable: documents.RollTable,
    TableResult: documents.TableResult,
    Folder: documents.Folder,
    RegionDocument: documents.RegionDocument,
    RegionBehavior: documents.RegionBehavior,
    WallDocument: documents.WallDocument,
    AmbientLightDocument: documents.AmbientLightDocument,
    TileDocument: documents.TileDocument,
    DrawingDocument: documents.DrawingDocument,
    NoteDocument: documents.NoteDocument,
    MeasuredTemplateDocument: documents.MeasuredTemplateDocument,
    AmbientSoundDocument: documents.AmbientSoundDocument,
    Playlist: documents.Playlist,
    PlaylistSound: documents.PlaylistSound,
    Cards: documents.Cards,
    Card: documents.Card,
    Adventure: documents.Adventure,
    Setting: documents.Setting,
    FogExploration: documents.FogExploration,
    ActorDelta: documents.ActorDelta,
    CombatantGroup: documents.CombatantGroup,
    Roll: dice.Roll,
    Collection,
    Color: utils.Color,
  };
  for (const [name, value] of Object.entries(documentGlobals)) defineGlobal(name, value, true);
  defineGlobal('fromUuid', async (uuid: Any, options: Any) => fromUuidSync(uuid, options), true);
  defineGlobal('fromUuidSync', fromUuidSync, true);
  defineGlobal('getDocumentClass', (name: string) => G.CONFIG[name]?.documentClass, true);
  defineGlobal('_loc', (key: string, data?: Any) => (data ? game.i18n.format(key, data) : game.i18n.localize(key)), true);
  defineGlobal('_del', utils._del, true);
  defineGlobal('_replace', utils._replace, true);
  // Руны Svelte встречаются в файлах окон системы; без её сборщика это обычные вызовы.
  const rune = Object.assign((value: Any) => value, { raw: (value: Any) => value, snapshot: (value: Any) => value, by: (fn: () => Any) => fn(), root: () => () => undefined, pre: () => undefined });
  // Ставим поверх того, что есть: на странице Путеискателя при разработке Svelte сам заводит эти имена —
  // как ловушки, которые бросают ошибку «руна вне файла Svelte». Экранам приложения глобальные руны не нужны.
  for (const name of ['$state', '$derived', '$props', '$bindable']) defineGlobal(name, rune, true);
  defineGlobal('$effect', Object.assign(() => undefined, { pre: () => undefined, root: () => () => undefined, tracking: () => false }), true);
  // Из PIXI системе нужны только прямоугольник и точка — для жетонов и аур; остальное — пустышки.
  defineGlobal('PIXI', withStubs('PIXI', { Rectangle, Point, SHAPES }), true);
  defineGlobal('Ray', Ray, true);
  for (const name of ['Handlebars', 'PIXI', '$', 'jQuery', 'Dialog', 'Application', 'FormApplication', 'DocumentSheet', 'ActorSheet', 'ItemSheet', 'Token', 'Canvas', 'MeasuredTemplate', 'Ray', 'SearchFilter', 'TextEditor', 'ContextMenu', 'Tabs', 'DragDrop', 'FilePicker', 'gsap', 'CodeMirror', 'tinymce', 'ProseMirror', 'Tagify', 'socketlib', 'libWrapper', 'Sortable', 'showdown']) {
    defineGlobal(name, makeStub(name));
  }

  mark('подготовка');
  // --- Код системы ---
  log('info', 'Загружается код системы PF2e…');
  await host.loadSystem();
  mark('загрузка кода');

  Hooks.callAll('init');
  mark('init');
  game.documentTypes = {
    Actor: [...new Set(['base', ...Object.keys(model.Actor ?? {}), ...Object.keys(CONFIG.Actor.dataModels)])],
    Item: [...new Set(['base', ...Object.keys(model.Item ?? {}), ...Object.keys(CONFIG.Item.dataModels)])],
  };
  Hooks.callAll('i18nInit');

  for (const pack of host.compendium.packs()) {
    game.packs.set(pack.id, new CompendiumCollection({ id: pack.id, name: pack.name, label: pack.label, type: pack.type, packageName: pack.packageName, packageType: 'system', system: 'pf2e' }, host.compendium));
  }

  // Наборы документов мира.
  const worldNames: [string, string][] = [
    ['Actor', 'actors'],
    ['Item', 'items'],
    ['User', 'users'],
    ['ChatMessage', 'messages'],
    ['Scene', 'scenes'],
    ['Folder', 'folders'],
    ['Macro', 'macros'],
    ['JournalEntry', 'journal'],
    ['RollTable', 'tables'],
    ['Combat', 'combats'],
    ['Playlist', 'playlists'],
    ['Cards', 'cards'],
  ];
  for (const [documentName, key] of worldNames) {
    const cls = CONFIG[documentName]?.collection;
    const collection = typeof cls === 'function' ? new cls() : new DocumentCollection();
    collectionMap.set(documentName, collection);
    game[key] = collection;
  }
  mark('компендиумы');
  // С этого момента документы готовят свои данные сразу при создании.
  game._documentsReady = true;
  const gm = new CONFIG.User.documentClass({ _id: game.userId, name: 'Ведущий', role: 4 });
  game.users.set(gm.id, gm);
  game.user = gm;

  Hooks.callAll('setup');
  mark('setup');
  game.ready = true;
  Hooks.callAll('ready');
  mark('ready');
  // Обработчики «ready» в системе асинхронные: даём им доработать.
  await new Promise((resolve) => setTimeout(resolve, 0));
  log('info', `Система PF2e ${system.version} запущена; замечаний при запуске: ${Hooks.problems.length}`);

  world = { game, CONFIG, Hooks, settings, problems: Hooks.problems, timings };
  return world;
}
