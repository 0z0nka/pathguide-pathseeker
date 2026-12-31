/**
 * Доводка записей до вида, в котором они лежат в компендиумах Foundry.
 *
 * В исходниках PF2e записи хранятся «сырыми»: без служебного имени (slug), со ссылками по названию.
 * Перед выпуском сборка системы их доводит (build/lib/compendium-pack.ts). Движок правил рассчитан на
 * доведённые записи, поэтому загрузчик делает то же самое.
 */

type Json = Record<string, unknown>;

/** Версия устройства данных PF2e 8.7.0: записи с ней считаются свежими и не требуют переноса. */
export const PF2E_SCHEMA_VERSION = 0.961;

const PHYSICAL_TYPES = new Set(['ammo', 'armor', 'backpack', 'book', 'consumable', 'equipment', 'shield', 'treasure', 'weapon']);

const WORD = String.raw`[\p{Alphabetic}\p{Mark}\p{Decimal_Number}\p{Join_Control}]`;
const NON_WORD = String.raw`[^\p{Alphabetic}\p{Mark}\p{Decimal_Number}\p{Join_Control}]`;
const NON_WORD_RE = new RegExp(NON_WORD, 'gu');
const LOWER_THEN_UPPER_RE = new RegExp(String.raw`(\p{Lowercase_Letter})(\p{Uppercase_Letter}(?=^|$|${WORD}))`, 'gu');

/** Служебное имя записи: «Power Attack» → «power-attack». Повторяет правило системы PF2e (src/util/misc.ts). */
export function sluggify(text: string): string {
  if (typeof text !== 'string') return '';
  if (text === '-') return text;
  return text
    .replace(LOWER_THEN_UPPER_RE, '$1-$2')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(NON_WORD_RE, ' ')
    .trim()
    .replace(/[-\s]+/g, '-');
}

export interface FinalizeContext {
  /** 'Compendium.pf2e.feats-srd.Item.<id>' */
  uuid: string;
  docType: string;
  systemVersion: string;
  coreVersion: string;
}

/** Доводит запись на месте. Ссылки по названию переводятся в идентификаторы отдельным проходом (convertLinks). */
export function finalizeDocument(doc: Json, context: FinalizeContext): void {
  const stats = { coreVersion: context.coreVersion, systemId: 'pf2e', systemVersion: context.systemVersion };
  const migration = (): Json => ({ version: PF2E_SCHEMA_VERSION, previous: null });

  if (context.docType === 'Actor') {
    doc['effects'] = [];
    const system = object(doc['system']);
    if (system) system['_migration'] = migration();
    for (const item of Array.isArray(doc['items']) ? (doc['items'] as Json[]) : []) {
      const itemStats = object(item['_stats']);
      item['_stats'] = { ...stats, compendiumSource: itemStats?.['compendiumSource'] ?? null };
      item['effects'] = [];
      const itemSystem = object(item['system']);
      if (itemSystem) {
        itemSystem['_migration'] = migration();
        // Сборка системы оставляет вложенным предметам пустое служебное имя, и код выводит его из названия.
        // У нас название переведено, поэтому имя фиксируется по английскому названию заранее.
        if (!itemSystem['slug'] && typeof item['name'] === 'string') itemSystem['slug'] = sluggify(item['name']);
      }
    }
    doc['_stats'] = { ...stats, compendiumSource: context.uuid };
  } else if (context.docType === 'Item') {
    doc['effects'] = [];
    const system = object(doc['system']);
    if (system) {
      // У записей из модулей служебное имя уже может быть своим — его не трогаем.
      if (context.uuid.startsWith('Compendium.pf2e.') || !system['slug']) system['slug'] = sluggify(String(doc['name'] ?? ''));
      system['_migration'] = migration();
      if (PHYSICAL_TYPES.has(String(doc['type'])) && context.uuid.startsWith('Compendium.pf2e.')) system['equipped'] = { carryType: 'worn' };
    }
    doc['_stats'] = { ...stats, compendiumSource: context.uuid };
  } else if (context.docType === 'JournalEntry') {
    doc['_stats'] = { ...stats };
    for (const page of Array.isArray(doc['pages']) ? (doc['pages'] as Json[]) : []) page['_stats'] = { ...stats };
  } else {
    doc['_stats'] = { ...stats };
  }
}

const LINK_RE = /Compendium\.pf2e\.([a-z0-9-]+)\.(Actor|Item|JournalEntry|Macro|RollTable)\.([^\]"\\{}|#]+)/g;

export interface LinkMaps {
  /** Компендиум ('pf2e.feats-srd') → идентификатор → английское название. */
  names: Map<string, Map<string, string>>;
  /** Компендиум → английское название → идентификатор. */
  ids: Map<string, Map<string, string>>;
}

/**
 * В тексте записи (JSON) заменяет ссылки по названию — «Compendium.pf2e.feats-srd.Item.Power Attack» —
 * ссылками по идентификатору. Возвращает новый текст и названия, которым не нашлось пары.
 */
export function convertLinks(json: string, maps: LinkMaps, unresolved?: Set<string>): string {
  if (!json.includes('Compendium.pf2e.')) return json;
  return json.replace(LINK_RE, (whole, packName: string, docType: string, key: string) => {
    const pack = `pf2e.${packName}`;
    const known = maps.names.get(pack);
    if (!known) return whole;
    // Уже идентификатор: «<id>», «<id>.Item.<id>» или «<id> inline» внутри @Embed[…].
    const head = key.split(/[.\s]/)[0]!;
    // Шестнадцать букв и цифр — тоже идентификатор (например, предмета внутри существа), а не название.
    if (known.has(head) || (/^[A-Za-z0-9]{16}$/.test(head) && !maps.ids.get(pack)?.has(key)) || key.includes('.JournalEntryPage.')) return whole;
    // В тексте JSON кавычка внутри названия записана как \" и обрывает разбор — такие ссылки остаются как есть.
    const id = maps.ids.get(pack)?.get(key) ?? maps.ids.get(pack)?.get(key.trim());
    if (!id) {
      unresolved?.add(`${pack}: ${key}`);
      return whole;
    }
    return `Compendium.pf2e.${packName}.${docType}.${id}`;
  });
}

function object(value: unknown): Json | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : null;
}
