/**
 * Подписи на русском для значений из данных: навыки, типы урона, размеры, виды предметов.
 * Берутся из слов интерфейса системы в переводе pf2e-ru (таблица strings) — так термины везде одни и те же.
 * Чего там нет (или что там неудачно), задано здесь.
 */

export interface TraitInfo {
  slug: string;
  label: string;
  description: string | null;
}

export interface GlossarySource {
  /** Перевод слова интерфейса по ключу ('PF2E.Skill.Athletics'); нет перевода — английский; нет ключа — undefined. */
  string(key: string): string | undefined;
  trait(slug: string): TraitInfo | undefined;
}

const SIZES: Record<string, string> = { tiny: 'Tiny', sm: 'Small', med: 'Medium', lg: 'Large', huge: 'Huge', grg: 'Gargantuan' };
const SAVES: Record<string, string> = { fortitude: 'PF2E.SavesFortitude', reflex: 'PF2E.SavesReflex', will: 'PF2E.SavesWill' };
const SPELL_KINDS: Record<string, string> = { cantrip: 'Чары', focus: 'Фокусное заклинание', ritual: 'Ритуал', spell: 'Заклинание' };
const KINDS: Record<string, string> = {
  spell: 'Заклинание',
  feat: 'Черта',
  action: 'Действие',
  equipment: 'Предмет',
  creature: 'Существо',
  hazard: 'Ловушка',
  vehicle: 'Транспорт',
  character: 'Персонаж',
  familiar: 'Фамильяр',
  ancestry: 'Родословная',
  heritage: 'Наследие',
  background: 'Предыстория',
  class: 'Класс',
  deity: 'Божество',
  condition: 'Состояние',
  effect: 'Эффект',
  journal: 'Журнал',
  table: 'Таблица',
};
/** Старые признаки мировоззрения и служебный «class»: в словаре системы их уже нет. */
const EXTRA_TRAITS: Record<string, string> = { chaotic: 'Хаотичный', evil: 'Злой', good: 'Добрый', lawful: 'Законный', class: 'Класс' };
const CLASS_KINDS: Record<string, string> = { player: 'Класс игрока', companion: 'Класс спутника', follower: 'Класс последователя' };
const ACTION_TYPES: Record<string, string> = { action: 'Действие', reaction: 'Реакция', free: 'Свободное действие', passive: 'Пассивное' };
const COINS: [string, string][] = [
  ['pp', 'пм'],
  ['gp', 'зм'],
  ['sp', 'см'],
  ['cp', 'мм'],
];

export class Glossary {
  private readonly source: GlossarySource;

  constructor(source: GlossarySource) {
    this.source = source;
  }

  /** Слово интерфейса по ключу; нет — запасной текст. */
  t(key: string, fallback = ''): string {
    return this.source.string(key) ?? fallback;
  }

  trait(slug: string): TraitInfo {
    const found = this.source.trait(slug);
    if (found && !(slug in EXTRA_TRAITS && found.label === humanize(slug))) return found;
    return { slug, label: EXTRA_TRAITS[slug] ?? found?.label ?? humanize(slug), description: found?.description ?? null };
  }

  kind(kind: string): string {
    return KINDS[kind] ?? humanize(kind);
  }

  rarity(rarity: string): string {
    return this.t(`PF2E.Trait${pascal(rarity)}`, humanize(rarity));
  }

  size(size: string): string {
    return this.t(`PF2E.ActorSize${SIZES[size] ?? pascal(size)}`, humanize(size));
  }

  skill(slug: string): string {
    if (slug === 'perception') return this.t('PF2E.PerceptionLabel', 'Восприятие');
    return this.t(`PF2E.Skill.${pascal(slug)}`, humanize(slug));
  }

  save(slug: string): string {
    return this.t(SAVES[slug] ?? '', humanize(slug));
  }

  /** Вид проверки из @Check: спасбросок, навык, восприятие или чистая проверка. */
  check(slug: string): string {
    if (slug === 'flat') return this.t('PF2E.FlatCheck', 'Чистая проверка');
    if (slug in SAVES) return this.save(slug);
    if (slug.endsWith('-lore')) return humanize(slug);
    return this.skill(slug);
  }

  ability(slug: string): string {
    return this.t(`PF2E.AbilityId.${slug}`, slug);
  }

  abilityFull(slug: string): string {
    return this.t(`PF2E.Ability${pascal(slug)}`, slug);
  }

  damageType(slug: string): string {
    if (slug === 'healing') return 'исцеление';
    if (slug === 'persistent') return 'продолжительный';
    return this.t(`PF2E.Damage.RollFlavor.${slug}`) || this.trait(slug).label.toLowerCase();
  }

  /** Тип иммунитета, слабости или сопротивления. */
  iwr(slug: string): string {
    return this.t(`PF2E.Damage.IWR.Type.${slug}`) || this.t(`PF2E.Damage.RollFlavor.${slug}`) || this.trait(slug).label.toLowerCase();
  }

  areaShape(shape: string): string {
    return this.t(`PF2E.Area.Shape.${shape}`, shape);
  }

  tradition(slug: string): string {
    return this.t(`PF2E.Trait${pascal(slug)}`, humanize(slug));
  }

  spellKind(kind: string): string {
    return SPELL_KINDS[kind] ?? humanize(kind);
  }

  itemType(type: string): string {
    return this.t(`TYPES.Item.${type}`, humanize(type));
  }

  featCategory(category: string): string {
    const special: Record<string, string> = { classfeature: 'ClassFeature', ancestryfeature: 'AncestryFeature', pfsboon: 'PfsBoon', deityboon: 'DeityBoon' };
    return this.t(`PF2E.Item.Feat.Category.${special[category] ?? pascal(category)}`, humanize(category));
  }

  actionType(type: string): string {
    return ACTION_TYPES[type] ?? humanize(type);
  }

  weaponCategory(category: string): string {
    return this.t(`PF2E.WeaponType${pascal(category)}`, humanize(category));
  }

  armorCategory(category: string): string {
    return this.t(`PF2E.ArmorType${pascal(category)}`, humanize(category));
  }

  weaponGroup(group: string): string {
    return this.t(`PF2E.WeaponGroup${pascal(group)}`, humanize(group));
  }

  armorGroup(group: string): string {
    return this.t(`PF2E.ArmorGroup${pascal(group)}`, humanize(group));
  }

  speedType(type: string): string {
    return this.t(`PF2E.Actor.Speed.Type.${pascal(type)}`, humanize(type)).toLowerCase();
  }

  sense(type: string): string {
    return this.t(`PF2E.Actor.Creature.Sense.Type.${pascal(type)}`, humanize(type)).toLowerCase();
  }

  language(slug: string): string {
    return this.t(`PF2E.Actor.Creature.Language.${slug}`, humanize(slug));
  }

  /** Категория записи для фильтра: зависит от раздела. */
  category(kind: string, category: string): string {
    switch (kind) {
      case 'spell':
        return this.spellKind(category);
      case 'feat':
        return this.featCategory(category);
      case 'equipment':
        return this.itemType(category);
      case 'action':
        return this.actionType(category);
      case 'creature':
      case 'hazard':
      case 'vehicle':
      case 'character':
      case 'familiar':
        return this.size(category);
      case 'class':
        return CLASS_KINDS[category] ?? humanize(category);
      default:
        return humanize(category);
    }
  }

  /** Способ ношения или удержания предмета. */
  usage(usage: string): string {
    if (usage === 'held-in-one-hand') return 'в одной руке';
    if (usage === 'held-in-two-hands') return 'в двух руках';
    if (usage === 'held-in-one-plus-hands') return 'в одной или двух руках';
    if (usage === 'worn') return 'носимое';
    if (usage.startsWith('worn')) return `носимое: ${this.t(`PF2E.Item.Physical.Usage.WornSlot.${usage.slice(4)}`, usage.slice(4)).toLowerCase()}`;
    return this.t(`PF2E.Trait${pascal(usage)}`, humanize(usage)).toLowerCase();
  }

  /** Цена: { gp: 1, sp: 5 } → «1 зм 5 см». */
  price(value: unknown): string | null {
    if (typeof value !== 'object' || value === null) return null;
    const coins = value as Record<string, unknown>;
    const parts = COINS.filter(([key]) => typeof coins[key] === 'number' && (coins[key] as number) > 0).map(([key, label]) => `${coins[key] as number} ${label}`);
    return parts.length ? parts.join(' ') : null;
  }

  /** Масса: 0.1 → «Л» (лёгкий), 0 → «—». */
  bulk(value: unknown): string {
    if (typeof value !== 'number' || value === 0) return '—';
    return value < 1 ? 'Л' : String(value);
  }
}

/** «low-light-vision» → «LowLightVision». */
/**
 * Подписи для вставок в текстах (проверки, типы урона, формы областей, признаки) — одни и те же в Ложе и на телефоне.
 * strings — слова интерфейса (ключ → перевод), traitSlugs — признаки библиотеки.
 */
export function inlineLabels(strings: Iterable<[string, string]>, glossary: Glossary, traitSlugs: Iterable<string>): {
  checks: Record<string, string>;
  damage: Record<string, string>;
  shapes: Record<string, string>;
  traits: Record<string, { label: string; description: string | null }>;
} {
  const list = [...strings];
  const byPrefix = (prefix: string): Record<string, string> => {
    const result: Record<string, string> = {};
    for (const [key, value] of list) {
      if (key.startsWith(prefix) && !key.slice(prefix.length).includes('.')) result[key.slice(prefix.length).toLowerCase()] = value;
    }
    return result;
  };
  const checks: Record<string, string> = { ...byPrefix('PF2E.Skill.') };
  for (const slug of ['fortitude', 'reflex', 'will', 'perception', 'flat']) checks[slug] = glossary.check(slug);
  const traits: Record<string, { label: string; description: string | null }> = {};
  for (const slug of traitSlugs) {
    const trait = glossary.trait(slug);
    traits[slug] = { label: trait.label, description: trait.description };
  }
  return { checks, damage: { ...byPrefix('PF2E.Damage.RollFlavor.'), healing: 'исцеление', persistent: 'продолжительный' }, shapes: byPrefix('PF2E.Area.Shape.'), traits };
}

export function pascal(slug: string): string {
  return slug
    .split(/[-_\s]+/)
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : ''))
    .join('');
}

/** «versatile-p» → «Versatile P»: запасной вариант, когда подписи нет. */
export function humanize(slug: string): string {
  return slug
    .split(/[-_]+/)
    .map((word) => (word ? word[0]!.toUpperCase() + word.slice(1) : ''))
    .join(' ');
}

/** Число со знаком: 5 → «+5», -1 → «−1». */
export function signed(value: number): string {
  return value < 0 ? `−${Math.abs(value)}` : `+${value}`;
}
