/**
 * Каталог для конструктора персонажа: из чего можно выбирать на каждом шаге.
 * Работает поверх той же базы правил, что и библиотека, — одинаково в Ложе и в Путеискателе.
 *
 * Отбор делает база (вид записи, категория черты, признак, уровень): конструктору приходят десятки и сотни
 * строк, а не вся библиотека. Тексты для показа — русские, а предпосылки приходят ещё и по-английски:
 * проверяются они по английскому тексту, он единообразнее.
 */
import type { SqlReader } from './engine-source.ts';
import { ftsQuery } from './query.ts';
import { detectSpellContainer } from './spell-containers.ts';

type Json = Record<string, unknown>;

export type CatalogKind =
  | 'ancestry'
  | 'heritage'
  | 'background'
  | 'class'
  | 'deity'
  | 'feat'
  | 'equipment'
  | 'spell'
  | 'companion-animal'
  | 'companion-construct'
  | 'companion-eidolon'
  | 'companion-feat'
  | 'familiar-ability'
  | 'specific-familiar';

export interface CatalogQuery {
  kind: CatalogKind;
  /** Черты: категории («class», «skill», «general», «ancestry»). */
  categories?: string[];
  /** Черты: подходит запись хотя бы с одним из признаков. */
  traits?: string[];
  /** Черты: не выше этого уровня. */
  maxLevel?: number;
  /** Наследия: служебное имя родословной; универсальные наследия добавляются всегда. */
  ancestry?: string | null;
  /** Только эти записи (по ссылкам). */
  uuids?: string[];
  /** Только записи с этими служебными именами (например, список рун в окне «Настроить»). */
  slugs?: string[];
  /** Снаряжение: часть названия, по-русски или по-английски. */
  text?: string;
  /** Не больше стольких строк. */
  limit?: number;
  /** Точные английские названия (импорт из Pathbuilder), без учёта регистра. */
  namesEn?: string[];
  /** Заклинания: обычай магии. */
  traditions?: string[];
  /** Заклинания: вид — cantrip, focus, ritual, spell. */
  spellKinds?: string[];
  /** Заклинания: не выше этого ранга. */
  maxRank?: number;
  /** Поиск по названию и описанию (полнотекстовый): только подходящие записи. */
  search?: string;
}

export interface CatalogEntry {
  uuid: string;
  pack: string;
  slug: string | null;
  type: string;
  name: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  img: string | null;
  remaster: boolean;
  source: string | null;
  /** Категория черты. */
  category: string | null;
  traits: string[];
  /** Признаки по-русски — для поиска по признаку («огонь», «яд», «руна»). */
  traitLabels: string[];
  /** Предпосылки: английский текст — для проверки, русский — для показа. */
  prerequisites: { en: string; text: string }[];
  /** Сколько раз можно взять черту (обычно 1). */
  maxTakable: number;
  /** Короткие сведения для строки списка: зависят от вида записи. */
  summary: Json;
}

export interface BuilderCatalog {
  list(query: CatalogQuery): CatalogEntry[];
  /** Служебные имена всего, на что могут ссылаться предпосылки: имя → вид записи. */
  slugs(): Map<string, string>;
}

/** Откуда конструктор берёт записи каждого вида: спутники и последователи из модулей игроку не предлагаются. */
const PACKS: Record<CatalogKind, string[]> = {
  ancestry: ['pf2e.ancestries'],
  heritage: ['pf2e.heritages'],
  background: ['pf2e.backgrounds'],
  class: ['pf2e.classes'],
  deity: ['pf2e.deities'],
  feat: ['pf2e.feats-srd'],
  equipment: ['pf2e.equipment-srd'],
  spell: ['pf2e.spells-srd'],
  'companion-animal': ['pf2e-animal-companions.AC-Ancestries-and-Class'],
  'companion-construct': ['pf2e-animal-companions.AC-Construct-Companions'],
  'companion-eidolon': ['pf2e-animal-companions.AC-Eidolons'],
  'companion-feat': [
    'pf2e-animal-companions.AC-Feats',
    'pf2e-animal-companions.AC-Construct-Companions',
    'pf2e-animal-companions.AC-Construct-Breakthroughs',
    'pf2e-animal-companions.AC-Evolution-Feats',
  ],
  'familiar-ability': ['pf2e.familiar-abilities'],
  'specific-familiar': ['pf2e-specific-familiars.specific-familiars'],
};

const DOC_TYPE: Partial<Record<CatalogKind, string>> = {
  'companion-animal': 'ancestry',
  'companion-construct': 'ancestry',
  'companion-eidolon': 'ancestry',
  'companion-feat': 'feat',
  'familiar-ability': 'action',
  'specific-familiar': 'action',
};

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const marks = (count: number): string => new Array(count).fill('?').join(', ');

function boostsOf(value: unknown): string[][] {
  if (!isObject(value)) return [];
  return Object.values(value)
    .map((slot) => (isObject(slot) ? strings(slot['value']) : []))
    .filter((slot) => slot.length > 0);
}

function summaryOf(kind: CatalogKind, system: Json): Json {
  switch (kind) {
    case 'ancestry':
      return {
        hp: system['hp'] ?? null,
        size: system['size'] ?? null,
        speed: system['speed'] ?? null,
        vision: system['vision'] ?? null,
        boosts: boostsOf(system['boosts']),
        flaws: boostsOf(system['flaws']),
        languages: strings((system['languages'] as Json | undefined)?.['value']),
      };
    case 'heritage':
      return { ancestry: isObject(system['ancestry']) ? (system['ancestry']['slug'] ?? null) : null };
    case 'background': {
      const trained = isObject(system['trainedSkills']) ? system['trainedSkills'] : {};
      const feats = isObject(system['items']) ? Object.values(system['items']).map((item) => (isObject(item) ? String(item['name'] ?? '') : '')) : [];
      return { boosts: boostsOf(system['boosts']), skills: strings(trained['value']), lore: strings(trained['lore']), feats: feats.filter(Boolean) };
    }
    case 'class': {
      const trained = isObject(system['trainedSkills']) ? system['trainedSkills'] : {};
      return {
        hp: system['hp'] ?? null,
        keyAbility: strings((system['keyAbility'] as Json | undefined)?.['value']),
        perception: system['perception'] ?? 0,
        saves: system['savingThrows'] ?? {},
        skills: strings(trained['value']),
        additionalSkills: Number(trained['additional'] ?? 0) || 0,
        attacks: system['attacks'] ?? {},
        defenses: system['defenses'] ?? {},
        spellcasting: Number(system['spellcasting'] ?? 0) > 0,
      };
    }
    case 'deity':
      return {
        category: system['category'] ?? null,
        font: strings(system['font']),
        sanctification: system['sanctification'] ?? null,
        domains: isObject(system['domains']) ? strings(system['domains']['primary']) : [],
        skill: system['skill'] ?? null,
        attribute: strings(system['attribute']),
      };
    case 'feat':
      return {
        actionType: isObject(system['actionType']) ? (system['actionType']['value'] ?? null) : null,
        actions: isObject(system['actions']) ? (system['actions']['value'] ?? null) : null,
      };
    case 'spell': {
      const traits = isObject(system['traits']) ? system['traits'] : {};
      const defense = isObject(system['defense']) && isObject(system['defense']['save']) ? system['defense']['save'] : null;
      return {
        rank: isObject(system['level']) ? (system['level']['value'] ?? null) : null,
        time: isObject(system['time']) ? (system['time']['value'] ?? null) : null,
        traditions: strings(traits['traditions']),
        save: defense ? (defense['statistic'] ?? null) : null,
        cantrip: strings(traits['value']).includes('cantrip'),
        focus: strings(traits['value']).includes('focus'),
        ritual: isObject(system['ritual']),
      };
    }
    case 'equipment': {
      const price = isObject(system['price']) ? system['price'] : {};
      return {
        price: isObject(price['value']) ? price['value'] : {},
        per: Number(price['per'] ?? 1) || 1,
        quantity: Number(system['quantity'] ?? 1) || 1,
        bulk: isObject(system['bulk']) ? (system['bulk']['value'] ?? null) : null,
      };
    }
    default:
      return {};
  }
}

/**
 * Раздел снаряжения для вкладок окна покупки: оружие, броня, снаряжение,
 * расходуемое, магические предметы — и подраздел внутри. Один предмет бывает в двух местах:
 * бомба — и оружие, и алхимическое; магический посох — и оружие, и «Посохи».
 */
export function equipmentFacets(info: { type: string; subtype: string | null; usage: string | null; traits: string[]; level: number | null }): string[] {
  const traits = new Set(info.traits);
  const usage = info.usage ?? '';
  const magical = traits.has('magical') || traits.has('invested') || ['arcane', 'divine', 'occult', 'primal'].some((trait) => traits.has(trait));
  const facets: string[] = [];
  switch (info.type) {
    case 'weapon':
      facets.push('weapon', magical ? 'weapon:magic' : 'weapon:plain');
      if (info.subtype && ['simple', 'martial', 'advanced', 'unarmed'].includes(info.subtype)) facets.push(`weapon:${info.subtype}`);
      if (traits.has('bomb') || (traits.has('consumable') && traits.has('alchemical'))) facets.push('consumable', 'consumable:alchemical');
      if (traits.has('staff') && magical) facets.push('magic', 'magic:staff');
      return facets;
    case 'armor':
      facets.push('armor', magical ? 'armor:magic' : 'armor:plain');
      if (info.subtype && ['light', 'medium', 'heavy', 'unarmored'].includes(info.subtype)) facets.push(`armor:${info.subtype}`);
      return facets;
    case 'shield':
      return ['armor', magical ? 'armor:magic' : 'armor:plain', 'armor:shield'];
    case 'ammo':
      return ['gear', 'gear:ammo'];
    case 'consumable': {
      const sub = info.subtype ?? 'other';
      if (sub === 'wand') return ['magic', 'magic:wand'];
      if (sub === 'scroll') return ['magic', 'magic:scroll'];
      facets.push('consumable');
      if (traits.has('ammunition')) facets.push('gear', 'gear:ammo');
      if (sub === 'potion') facets.push('consumable:potion');
      else if (sub === 'snare' || traits.has('snare')) facets.push('consumable:snare');
      else if (sub === 'talisman' || sub === 'fulu' || traits.has('talisman') || traits.has('fulu')) facets.push('consumable:talisman');
      else if (sub === 'oil') facets.push('consumable:oil');
      else if (['elixir', 'mutagen', 'poison'].includes(sub) || traits.has('alchemical')) facets.push('consumable:alchemical');
      else facets.push('consumable:other');
      return facets;
    }
    case 'treasure':
      return ['gear', 'gear:misc'];
    default: {
      // equipment, backpack, kit, book
      if (traits.has('artifact')) return ['magic', 'magic:artifact'];
      if (usage.startsWith('etched-onto') || traits.has('rune')) return ['magic', 'magic:rune'];
      if (usage.startsWith('attached-to') || traits.has('attached')) return magical ? ['gear', 'gear:attachment', 'magic', 'magic:other'] : ['gear', 'gear:attachment'];
      if (magical) {
        if (traits.has('staff')) return ['magic', 'magic:staff'];
        if (usage.startsWith('held')) return ['magic', 'magic:held'];
        if (usage.startsWith('worn')) return ['magic', 'magic:worn'];
        return ['magic', 'magic:other'];
      }
      if (usage === 'other' || usage === '' || usage.startsWith('affixed') || usage.startsWith('applied')) return ['gear', 'gear:misc'];
      return ['gear', 'gear:adventuring'];
    }
  }
}

interface EquipmentRow {
  uuid: string;
  pack: string;
  slug: string | null;
  type: string;
  name: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  img: string | null;
  remaster: number;
  category: string | null;
  source: string | null;
  itemType: string | null;
  subtype: string | null;
  grp: string | null;
  baseItem: string | null;
  usage: string | null;
  bulk: number | null;
  price: string | null;
  quantity: number | null;
  damage: string | null;
  range: number | null;
  traits: string | null;
  hasSpell: number;
}

interface Row {
  uuid: string;
  pack: string;
  slug: string | null;
  type: string;
  name: string;
  nameEn: string;
  level: number | null;
  rarity: string | null;
  img: string | null;
  remaster: number;
  category: string | null;
  data: string;
  ru: string | null;
  source: string | null;
}

export function createBuilderCatalog(db: SqlReader): BuilderCatalog {
  let slugs: Map<string, string> | null = null;
  let traitNames: Map<string, string> | null = null;
  const traitLabels = (traits: string[]): string[] => {
    if (!traitNames) {
      traitNames = new Map();
      try {
        for (const row of db.prepare('SELECT slug, label FROM traits').all() as { slug: string; label: string }[]) traitNames.set(row.slug, row.label);
      } catch {
        // в старой базе таблицы признаков нет — ищется только по названию и тексту
      }
    }
    return traits.map((slug) => traitNames!.get(slug) ?? slug);
  };

  /**
   * Снаряжение — лёгким запросом, без записей целиком (их шесть тысяч, 12 МБ): только то, что нужно строке
   * и вкладкам окна покупки. На телефоне строки идут через мост Android — тяжёлое тянуть нельзя.
   */
  /**
   * Цена, количество, урон и дальность у снаряжения — откуда их взять. Встроенная SQLite Android (мост
   * LibraryBridge.java) не знает функций JSON, поэтому у базы телефона они разложены заранее, при сборке,
   * в таблицу equipment_summary (player-db.ts). У библиотеки Ложи таблицы нет — там работает json_extract.
   * Нет ни того, ни другого (старая база на телефоне) — записи читаются целиком и разбираются здесь.
   */
  let summaryMode: 'table' | 'json' | 'raw' | null = null;
  const equipmentRows = (where: string[], params: (string | number)[], limit: number | undefined): EquipmentRow[] => {
    const head = `SELECT d.uuid, d.pack, d.slug, d.type, d.name, d.name_en AS nameEn, d.level, d.rarity, d.img, d.remaster, d.category, s.title AS source,
                e.item_type AS itemType, e.subtype, e.grp, e.base_item AS baseItem, e.usage, e.bulk,
                (SELECT group_concat(t.value, ',') FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait') AS traits`;
    const tail = `WHERE ${where.join(' AND ')}
         ORDER BY d.level, d.sort_name < 'а', d.sort_name${typeof limit === 'number' ? ` LIMIT ${Math.max(1, Math.trunc(limit))}` : ''}`;
    const from = 'FROM documents d LEFT JOIN sources s ON s.id = d.source_id LEFT JOIN equipment_index e ON e.doc_id = d.id';
    if (summaryMode === null) {
      try {
        summaryMode = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'equipment_summary'").get() ? 'table' : 'json';
      } catch {
        summaryMode = 'json';
      }
    }
    if (summaryMode === 'table') {
      return db
        .prepare(`${head}, m.price, m.quantity, m.damage, m.range, m.has_spell AS hasSpell ${from} LEFT JOIN equipment_summary m ON m.doc_id = d.id ${tail}`)
        .all(...params) as unknown as EquipmentRow[];
    }
    if (summaryMode === 'json') {
      try {
        return db
          .prepare(
            `${head}, json_extract(d.data, '$.system.price') AS price, json_extract(d.data, '$.system.quantity') AS quantity,
                CASE WHEN d.type = 'weapon' THEN json_extract(d.data, '$.system.damage') END AS damage,
                CASE WHEN d.type = 'weapon' THEN json_extract(d.data, '$.system.range') END AS range,
                json_extract(d.data, '$.system.spell') IS NOT NULL AS hasSpell ${from} ${tail}`,
          )
          .all(...params) as unknown as EquipmentRow[];
      } catch (error) {
        if (!/json_extract/.test((error as Error).message)) throw error;
        summaryMode = 'raw';
      }
    }
    const raw = db.prepare(`${head}, d.data AS data ${from} ${tail}`).all(...params) as unknown as (EquipmentRow & { data: string })[];
    return raw.map(({ data, ...row }) => {
      let system: Json = {};
      try {
        system = ((JSON.parse(data) as Json)['system'] ?? {}) as Json;
      } catch {
        // повреждённая запись: без цены
      }
      const weapon = row.type === 'weapon';
      const range = weapon ? system['range'] : null;
      return {
        ...row,
        price: system['price'] === undefined ? null : JSON.stringify(system['price']),
        quantity: typeof system['quantity'] === 'number' ? system['quantity'] : null,
        damage: weapon && system['damage'] !== undefined ? JSON.stringify(system['damage']) : null,
        range: typeof range === 'number' ? range : null,
        hasSpell: system['spell'] !== undefined && system['spell'] !== null ? 1 : 0,
      };
    });
  };

  const equipment = (query: CatalogQuery): CatalogEntry[] => {
    const where = ["d.pack = 'pf2e.equipment-srd'", "d.kind = 'equipment'"];
    const params: (string | number)[] = [];
    const text = (query.text ?? '').trim().toLowerCase().replace(/ё/g, 'е');
    if (text) {
      where.push("(d.sort_name LIKE ? ESCAPE '\\' OR d.name_en LIKE ? ESCAPE '\\')");
      const like = `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      params.push(like, like);
    }
    if (typeof query.maxLevel === 'number') {
      where.push('(d.level IS NULL OR d.level <= ?)');
      params.push(query.maxLevel);
    }
    if (query.uuids) {
      if (query.uuids.length === 0) return [];
      where.push(`d.uuid IN (${marks(query.uuids.length)})`);
      params.push(...query.uuids);
    }
    if (query.slugs) {
      if (query.slugs.length === 0) return [];
      where.push(`d.slug IN (${marks(query.slugs.length)})`);
      params.push(...query.slugs);
    }
    if (query.namesEn) {
      if (query.namesEn.length === 0) return [];
      where.push(`LOWER(d.name_en) IN (${marks(query.namesEn.length)})`);
      params.push(...query.namesEn.map((name) => name.toLowerCase()));
    }
    const match = ftsQuery(query.search ?? '');
    if (match) {
      where.push('d.id IN (SELECT rowid FROM search WHERE search MATCH ?)');
      params.push(match);
    }
    const rows = equipmentRows(where, params, query.limit);
    return rows.map((row) => {
      const traits = row.traits ? row.traits.split(',').filter(Boolean) : [];
      let price: Json = {};
      let damage: Json | null = null;
      try {
        price = row.price ? (JSON.parse(row.price) as Json) : {};
        damage = row.damage ? (JSON.parse(row.damage) as Json) : null;
      } catch {
        // повреждённая запись: без цены
      }
      const type = row.itemType ?? row.type;
      // «Свиток 2 ранга», «Палочка (заклинание 1 ранга)», «Колода чар»: заклинание выбирается при покупке.
      const container = detectSpellContainer({
        slug: row.slug,
        type,
        subtype: row.subtype,
        level: row.level,
        hasSpell: Boolean(row.hasSpell),
      });
      const spellSlot = container ? container.maxRank : null;
      return {
        uuid: row.uuid,
        pack: row.pack,
        slug: row.slug,
        type: row.type,
        name: row.name,
        nameEn: row.nameEn,
        level: row.level,
        rarity: row.rarity,
        img: row.img,
        remaster: Boolean(row.remaster),
        source: row.source,
        category: row.subtype,
        traits,
        traitLabels: traitLabels(traits),
        prerequisites: [],
        maxTakable: 1,
        summary: {
          price: isObject(price['value']) ? price['value'] : {},
          per: Number(price['per'] ?? 1) || 1,
          quantity: Number(row.quantity ?? 1) || 1,
          bulk: row.bulk,
          itemType: type,
          subtype: row.subtype,
          group: row.grp,
          baseItem: row.baseItem,
          usage: row.usage,
          range: row.range,
          damage: damage ? { die: damage['die'] ?? null, dice: damage['dice'] ?? 1, type: damage['damageType'] ?? null } : null,
          facets: equipmentFacets({ type, subtype: row.subtype, usage: row.usage, traits, level: row.level }),
          spellSlot,
        },
      };
    });
  };

  const entry = (kind: CatalogKind, row: Row): CatalogEntry => {
    const system = ((JSON.parse(row.data) as Json)['system'] ?? {}) as Json;
    const ruSystem = row.ru ? (((JSON.parse(row.ru) as Json)['system'] ?? {}) as Json) : {};
    const traits = isObject(system['traits']) ? strings(system['traits']['value']) : [];
    const english = isObject(system['prerequisites']) && Array.isArray(system['prerequisites']['value']) ? (system['prerequisites']['value'] as unknown[]) : [];
    // Перевод списка лежит объектом «номер → запись» (см. patch.ts).
    const russian = isObject(ruSystem['prerequisites']) && isObject(ruSystem['prerequisites']['value']) ? ruSystem['prerequisites']['value'] : {};
    const prerequisites = english
      .map((item, index) => {
        const en = isObject(item) ? String(item['value'] ?? '').trim() : '';
        const translated = russian[String(index)];
        const text = isObject(translated) && typeof translated['value'] === 'string' && translated['value'].trim() ? translated['value'].trim() : en;
        return { en, text };
      })
      .filter((item) => item.en !== '');
    return {
      uuid: row.uuid,
      pack: row.pack,
      slug: row.slug,
      type: row.type,
      name: row.name,
      nameEn: row.nameEn,
      level: row.level,
      rarity: row.rarity,
      img: row.img,
      remaster: Boolean(row.remaster),
      source: row.source,
      category: row.category,
      traits,
      traitLabels: traitLabels(traits),
      prerequisites,
      maxTakable: system['maxTakable'] === null ? 999 : Math.max(1, Number(system['maxTakable'] ?? 1) || 1),
      summary: summaryOf(kind, system),
    };
  };

  /** Заклинания — тоже лёгким запросом (все, без предела): ранг, время, спасбросок — из указателя заклинаний. */
  const spells = (query: CatalogQuery): CatalogEntry[] => {
    const where = ["d.pack = 'pf2e.spells-srd'", "d.type = 'spell'"];
    const params: (string | number)[] = [];
    if (query.spellKinds?.length) {
      where.push(`si.spell_kind IN (${marks(query.spellKinds.length)})`);
      params.push(...query.spellKinds);
    }
    if (typeof query.maxRank === 'number') {
      where.push('si.rank <= ?');
      params.push(query.maxRank);
    }
    if (query.traditions?.length) {
      where.push(`d.id IN (SELECT doc_id FROM document_tags WHERE tag = 'tradition' AND value IN (${marks(query.traditions.length)}))`);
      params.push(...query.traditions);
    }
    const text = (query.text ?? '').trim().toLowerCase().replace(/ё/g, 'е');
    if (text) {
      where.push("(d.sort_name LIKE ? ESCAPE '\\' OR d.name_en LIKE ? ESCAPE '\\')");
      const like = `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
      params.push(like, like);
    }
    if (query.uuids) {
      if (query.uuids.length === 0) return [];
      where.push(`d.uuid IN (${marks(query.uuids.length)})`);
      params.push(...query.uuids);
    }
    if (query.slugs) {
      if (query.slugs.length === 0) return [];
      where.push(`d.slug IN (${marks(query.slugs.length)})`);
      params.push(...query.slugs);
    }
    if (query.namesEn) {
      if (query.namesEn.length === 0) return [];
      where.push(`LOWER(d.name_en) IN (${marks(query.namesEn.length)})`);
      params.push(...query.namesEn.map((name) => name.toLowerCase()));
    }
    const match = ftsQuery(query.search ?? '');
    if (match) {
      where.push('d.id IN (SELECT rowid FROM search WHERE search MATCH ?)');
      params.push(match);
    }
    const rows = db
      .prepare(
        `SELECT d.uuid, d.pack, d.slug, d.type, d.name, d.name_en AS nameEn, d.level, d.rarity, d.img, d.remaster, d.category, s.title AS source,
                si.rank, si.spell_kind AS spellKind, si.time, si.save,
                (SELECT group_concat(t.value, ',') FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'trait') AS traits,
                (SELECT group_concat(t.value, ',') FROM document_tags t WHERE t.doc_id = d.id AND t.tag = 'tradition') AS traditions
         FROM documents d JOIN spell_index si ON si.doc_id = d.id LEFT JOIN sources s ON s.id = d.source_id
         WHERE ${where.join(' AND ')}
         ORDER BY d.level, d.sort_name < 'а', d.sort_name${typeof query.limit === 'number' ? ` LIMIT ${Math.max(1, Math.trunc(query.limit))}` : ''}`,
      )
      .all(...params) as unknown as (Omit<Row, 'data' | 'ru'> & { rank: number; spellKind: string; time: string | null; save: string | null; traits: string | null; traditions: string | null })[];
    return rows.map((row) => {
      const traits = row.traits ? row.traits.split(',').filter(Boolean) : [];
      return {
        uuid: row.uuid,
        pack: row.pack,
        slug: row.slug,
        type: row.type,
        name: row.name,
        nameEn: row.nameEn,
        level: row.level,
        rarity: row.rarity,
        img: row.img,
        remaster: Boolean(row.remaster),
        source: row.source,
        category: row.category,
        traits,
        traitLabels: traitLabels(traits),
        prerequisites: [],
        maxTakable: 1,
        summary: {
          rank: row.rank,
          time: row.time,
          traditions: row.traditions ? row.traditions.split(',').filter(Boolean) : [],
          save: row.save,
          cantrip: row.spellKind === 'cantrip',
          focus: row.spellKind === 'focus',
          ritual: row.spellKind === 'ritual',
        },
      };
    });
  };

  return {
    list(query) {
      if (query.kind === 'equipment') return equipment(query);
      if (query.kind === 'spell') return spells(query);
      const packs = PACKS[query.kind];
      const docType = DOC_TYPE[query.kind] ?? query.kind;
      const where = [`d.pack IN (${marks(packs.length)})`, 'd.type = ?'];
      const params: (string | number)[] = [...packs, docType];
      const match = ftsQuery(query.search ?? '');
      if (match) {
        where.push('d.id IN (SELECT rowid FROM search WHERE search MATCH ?)');
        params.push(match);
      }
      if (query.namesEn) {
        if (query.namesEn.length === 0) return [];
        where.push(`LOWER(d.name_en) IN (${marks(query.namesEn.length)})`);
        params.push(...query.namesEn.map((name) => name.toLowerCase()));
      }
      if (query.uuids) {
        if (query.uuids.length === 0) return [];
        where.push(`d.uuid IN (${marks(query.uuids.length)})`);
        params.push(...query.uuids);
      }
      if (query.slugs) {
        if (query.slugs.length === 0) return [];
        where.push(`d.slug IN (${marks(query.slugs.length)})`);
        params.push(...query.slugs);
      }
      if (query.kind === 'feat') {
        if (query.categories?.length) {
          where.push(`d.category IN (${marks(query.categories.length)})`);
          params.push(...query.categories);
        }
        if (query.traits?.length) {
          where.push(`d.id IN (SELECT doc_id FROM document_tags WHERE tag = 'trait' AND value IN (${marks(query.traits.length)}))`);
          params.push(...query.traits);
        }
        if (typeof query.maxLevel === 'number') {
          where.push('d.level <= ?');
          params.push(query.maxLevel);
        }
      }
      if (query.kind === 'heritage' && query.ancestry !== undefined) {
        where.push(
          query.ancestry
            ? "(d.id IN (SELECT doc_id FROM document_tags WHERE tag = 'ancestry' AND value = ?) OR d.id NOT IN (SELECT doc_id FROM document_tags WHERE tag = 'ancestry'))"
            : "d.id NOT IN (SELECT doc_id FROM document_tags WHERE tag = 'ancestry')",
        );
        if (query.ancestry) params.push(query.ancestry);
      }
      const rows = db
        .prepare(
          `SELECT d.uuid, d.pack, d.slug, d.type, d.name, d.name_en AS nameEn, d.level, d.rarity, d.img, d.remaster, d.category, d.data, d.ru, s.title AS source
           FROM documents d LEFT JOIN sources s ON s.id = d.source_id
           WHERE ${where.join(' AND ')}
           ORDER BY d.level, d.sort_name < 'а', d.sort_name${typeof query.limit === 'number' ? ` LIMIT ${Math.max(1, Math.trunc(query.limit))}` : ''}`,
        )
        .all(...params) as Row[];
      return rows.map((row) => entry(query.kind, row));
    },

    slugs() {
      if (!slugs) {
        slugs = new Map();
        const rows = db.prepare("SELECT slug, type FROM documents WHERE doc_type = 'Item' AND slug IS NOT NULL AND type IN ('feat', 'action', 'heritage', 'ancestry', 'class', 'background', 'deity', 'spell')").all() as { slug: string; type: string }[];
        for (const row of rows) if (!slugs.has(row.slug)) slugs.set(row.slug, row.type);
      }
      return slugs;
    },
  };
}
