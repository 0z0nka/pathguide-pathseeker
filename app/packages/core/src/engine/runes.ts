/**
 * Руны и драгоценные материалы оружия, доспехов и щитов .
 *
 * Вся механика расчёта (бонус к атаке и КБ, кости урона «разящей», спасброски «стойкости»,
 * твёрдость и ОЗ щита от «упрочнения» и материала, доп. урон и признаки свойственных рун,
 * ячейка от орихалка, итоговые уровень, редкость, цена и название) уже работает внутри движка PF2e.
 * Здесь — проверка правил (GM Core / Player Core), подбор записей библиотеки для окна «Настроить»
 * и применение изменений к предмету персонажа.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { combatCard } from './combat-cards.ts';
import { baneChoice, banePredicate } from './bane.ts';
import type { BuildOption, BuilderCatalog, CatalogEntry } from './builder.ts';

type Any = any;
type Json = Record<string, unknown>;
const G = globalThis as Any;

export type CustomizeItemKind = 'weapon' | 'armor' | 'shield';
export type MaterialGrade = 'low' | 'standard' | 'high';
export type RuneTabKind = 'potency' | 'striking' | 'resilient' | 'reinforcing' | 'property';

export interface ItemCustomizeInput {
  potency?: number;
  striking?: number;
  resilient?: number;
  reinforcing?: number;
  property?: string[];
  materialType?: string | null;
  materialGrade?: MaterialGrade | null;
  /** Своё название; пусто или null — автоматическое (по рунам и материалу). */
  customName?: string | null;
  /** Списать разницу цены из монет персонажа. По умолчанию false. */
  spendCoins?: boolean;
}

export interface MaterialGradeOption {
  grade: MaterialGrade;
  label: string;
  level: number;
  price: number;
  /** Итоговая цена материала с учётом массы вещи (для щита — без наценки за массу). */
  totalPriceGp: number;
  rarity: string;
  /** Максимальный уровень рун для этого сорта: 8 / 15 / null (без предела). */
  maxRuneLevel: number | null;
  hardness: number | null;
  maxHP: number | null;
}

export interface MaterialOption {
  type: string;
  label: string;
  rarity: string;
  description: string;
  uuid: string | null;
  isMetal: boolean;
  grades: MaterialGradeOption[];
}

export interface ItemCustomizeInfo {
  kind: CustomizeItemKind;
  name: string;
  /** Базовое имя типа предмета для автогенерации названия; null — нет базового словаря. */
  baseName: string | null;
  /** Своё имя, если отличается от автоматического; иначе null. */
  customName: string | null;
  isSpecific: boolean;
  specificRunes: { potency: number; striking: number; resilient: number; reinforcing: number; property: string[] } | null;
  specificMaterial: { type: string | null; grade: MaterialGrade | null } | null;
  potency: number;
  striking: number;
  resilient: number;
  reinforcing: number;
  property: string[];
  maxPropertySlots: number;
  materialType: string | null;
  materialGrade: MaterialGrade | null;
  level: number;
  baseLevel: number;
  priceCopper: number;
  basePriceCopper: number;
  quantity: number;
  /** Множитель массы для цены драгоценного материала (0 для щита, max(bulk, 1) для оружия/доспеха). */
  priceBulk: number;
  weapon?: {
    baseDice: number;
    die: string;
    damageType: string;
    isMelee: boolean;
    isThrown: boolean;
    damageTypes: string[];
    isClanDagger: boolean;
    isMonk: boolean;
    traits: string[];
  };
  armor?: {
    acBonusBase: number;
    category: string;
    group: string | null;
    isMetalBase: boolean;
  };
  shield?: {
    acBonus: number;
    baseHardness: number;
    baseMaxHP: number;
    hpValue: number;
    shieldKind: 'buckler' | 'towerShield' | 'shield';
  };
  materials: MaterialOption[];
  violations: string[];
}

export const MATERIAL_GRADE_MAX_RUNE_LEVEL: Record<MaterialGrade, number | null> = {
  low: 8,
  standard: 15,
  high: null,
};

const GRADES: readonly MaterialGrade[] = ['low', 'standard', 'high'];

const METAL_MATERIALS = new Set([
  'abysium',
  'adamantine',
  'cold-iron',
  'dawnsilver',
  'djezet',
  'inubrix',
  'noqual',
  'orichalcum',
  'siccatite',
  'silver',
  'sovereign-steel',
]);

const NONMETAL_PLATE_SLUGS = new Set([
  'ceramic-plate',
  'bone-dreadnought-plate',
  'bakuwa-lizardfolk-bony-plates',
  'hardshell-surki-carapace',
  'titan-nagaji-scales',
  'tough-skin',
  'leather-lamellar',
]);

/** Соответствие служебных ключей рун PF2e и записей компендиума (включая переименования ремастера). */
const PROPERTY_DOC_OVERRIDES: Record<string, string> = {
  dancing: 'animated',
  disrupting: 'vitalizing',
  greaterDisrupting: 'vitalizing-greater',
  speed: 'quickstrike',
  spellStoring: 'spell-reservoir',
  acidResistant: 'energy-resistant',
  coldResistant: 'energy-resistant',
  electricityResistant: 'energy-resistant',
  fireResistant: 'energy-resistant',
  greaterAcidResistant: 'energy-resistant-greater',
  greaterColdResistant: 'energy-resistant-greater',
  greaterElectricityResistant: 'energy-resistant-greater',
  greaterFireResistant: 'energy-resistant-greater',
  glamered: 'raiment',
};

/** Дополнительные руны из библиотеки, отсутствующие в таблице базовой системы. */
export function addArmorRunes() {
  const dict=G.__PF2E_EXTRA__?.RUNE_DATA?.armor?.property;
  if(!dict)return;
  // Для конструкции критический удар заменяет кубик длительного урона, а не удваивает его.
  const demolition=G.__PF2E_EXTRA__?.RUNE_DATA?.weapon?.property?.demolishing?.damage;
  const die=demolition?.additional?.[0];
  if(demolition?.additional?.length===1 && die?.dieSize==='d6' && die.category==='persistent'){
    demolition.additional=[
      {...die,predicate:[...die.predicate,{not:'lodge:critical-weapon-damage'}]},
      {...die,dieSize:'d12',critical:true}
    ];
  }
  const weapon=G.CONFIG?.PF2E?.Item?.documentClasses?.weapon?.prototype;
  if(weapon?.prepareRuleElements && !weapon.__lodgeSpeedRune){
    const original=weapon.prepareRuleElements;
    weapon.prepareRuleElements=function(...args:Any[]){
      const props:string[]=this.system.runes?.property??[];
      const quick=props.includes('speed')||this.flags?.lodge?.coat?.rune==='speed';
      const bane = baneChoice(this);
      const coatBane = !bane && this.flags?.lodge?.coat?.slug === 'bane-oil' ? baneChoice({ slug: 'bane-oil', flags: { lodge: { bane: this.flags.lodge.coat.bane } } }) : null;
      const activeBane = bane ?? coatBane;
      const impossible = props.includes('impossible') && (this.system.range > 0 || this.system.traits?.value?.some((t:string)=>t==='thrown'||t.startsWith('thrown-')));
      const conducting = props.includes('conducting');
      const grievous = props.includes('grievous');
      const ancestral = props.includes('ancestralEchoing');
      if(this.system.equipped?.carryType!=='held'||(!quick && !activeBane && !impossible && !conducting && !grievous && !ancestral))return original.apply(this,args);
      const old=this.system.rules;
      this.system.rules=[...old];
      if (quick) this.system.rules.push({key:'GrantItem',uuid:'Compendium.pf2e.conditionitems.Item.nlCjDvLMf2EkV2dl',inMemoryOnly:true});
      if (activeBane) this.system.rules.push({
        key: 'DamageDice', selector: this.id + '-damage', diceNumber: 1, dieSize: 'd6', slug: 'lodge-bane',
        label: (bane ? 'Руна погибели · ' : 'Масло погибели · ') + activeBane.label + ' · проверьте маскировку', predicate: banePredicate(activeBane.id),
      });
      if (impossible) this.system.rules.push({
        key: 'ItemAlteration', itemId: this.id, mode: 'multiply', property: 'range-increment', value: 2,
      });
      if (conducting && !this.system.traits?.value?.includes('resonant')) this.system.rules.push({
        key: 'ItemAlteration', itemId: this.id, mode: 'add', property: 'traits', value: 'resonant',
      });
      if (grievous) this.system.rules.push({
        key: 'Note', selector: this.id + '-damage', outcome: ['criticalSuccess'],
        title: 'Мучающая руна', text: 'Усиливает эффект критической специализации группы оружия.',
      });
      if (ancestral) this.system.rules.push({
        key: 'Note', selector: this.id + '-attack',
        title: 'Руна эха предков', text: 'Владение этим оружием выше на ступень (до макс. владения оружием героя), Эксперт в связанном Знании.',
      });
      try{return original.apply(this,args)}finally{this.system.rules=old}
    };
    weapon.__lodgeSpeedRune=true;
  }
  const armor=G.CONFIG?.PF2E?.Item?.documentClasses?.armor?.prototype;
  if(armor?.prepareRuleElements && !armor.__lodgeRuneRules){
    const original=armor.prepareRuleElements;
    armor.prepareRuleElements=function(...args:Any[]){
      const old=this.system.rules;
      const extra:Any[]=[];
      for(const key of this.system.runes?.property??[]){
        const energy=/^(greater)?(acid|cold|electricity|fire)(?:Resistant|Absorbing)$/i.exec(key);
        if(energy)extra.push({key:'Resistance',type:energy[2]!.toLowerCase(),value:energy[1]?10:5});
        if(key==='soaring')extra.push({key:'FlatModifier',selector:'fly-speed',type:'item',value:10});
        if(key==='mobile')extra.push({key:'Note',selector:'all',title:'Подвижная руна',text:'Раз за ход при Шаге можно пройти дополнительные 5 футов.'});
        if(key==='implacable')extra.push({key:'Note',selector:'all',title:'Неумолимая руна',text:'При эффекте, требующем Высвобождения, даёт Ускорен 1 (только Шаг или Высвобождение).'});
        if(key==='unnerving')extra.push({key:'Note',selector:'ac',title:'Нервирующая руна',text:'Враг, попавший в ближнем бою, получает −1 обстоятельства к следующему ближнему удару по вам до конца вашего следующего хода.'});
        if(key==='bitter')extra.push({key:'Note',selector:'all',title:'Горькая руна',text:'Поглотивший вас враг получает Тошноту 1; при его попытке срыгнуть доступна реакция Высвобождения.'});
        if(key==='misleading')extra.push({key:'Note',selector:'ac',title:'Обманчивая руна',text:'Пока вы Скрыты, КС чистой проверки повышена с 5 до 6.'});
        if(key==='ready'||key==='readyGreater')extra.push({key:'Note',selector:'ac',title:key==='readyGreater'?'Руна готовности (Отличная)':'Руна готовности',text:key==='readyGreater'?'Любой доспех надевается за 1 действие.':'Лёгкий доспех надевается за 1 действие, средний и тяжёлый — за 2 действия.'});
        if(key==='selfSealing')extra.push({key:'Note',selector:'ac',title:'Самоуплотняющаяся руна',text:'При опасной среде герметизируется: 1 минута воздуха и сопротивление 10 урону от среды. После распечатывания перерыв 1 час.'});
        if(key==='spellwatch')extra.push({key:'Note',selector:'saving-throw',title:'Руна караула заклинаний',text:'В начале каждого хода можно повторить спасбросок против одного действующего враждебного заклинания.'});
        if(key==='assisting')for(const path of ['inventory.bulk.encumberedAfterAddend','inventory.bulk.maxAddend'])
          extra.push({key:'ActiveEffectLike',mode:'add',path,value:1});
        const other=/^(greater|major)?(convincing|sunweave)$/i.exec(key);
        if(other){
          const diplomacy=other[2]!.toLowerCase()==='convincing';
          extra.push({key:'FlatModifier',selector:diplomacy?'diplomacy':'perception',type:'item',value:other[1]==='major'?3:other[1]?2:1,
            ...(diplomacy?{predicate:[{or:['action:make-an-impression','action:request']}]}:{})});
        }
        const skill=/^(greater|major)?(shadow|slick)$/i.exec(key);
        if(skill){
          const slick=skill[2]!.toLowerCase()==='slick';
          extra.push({key:'FlatModifier',selector:slick?'acrobatics':'stealth',type:'item',value:skill[1]==='major'?3:skill[1]?2:1,
            ...(slick?{predicate:[{or:['action:escape','action:squeeze']}]}:{})});
        }
      }
      if(!extra.length)return original.apply(this,args);
      this.system.rules=[...old,...extra];
      try{return original.apply(this,args)}finally{this.system.rules=old}
    };
    armor.__lodgeRuneRules=true;
  }
  function add(key:string,slug:string,element=''){
    const c=combatCard(slug)!;
    const source=G.fromUuidSync?.(c.uuid);
    if(!source || dict[key])return;
    dict[key]={slug:key,name:source.name+element,level:c.level,rarity:source.system.traits.rarity,
      price:source.system.price.value.gp??0,traits:source.system.traits.value};
    PROPERTY_DOC_OVERRIDES[key]=slug;
    if(element)SHARED_DOC_KEYS.add(key);
  }
  add('cavernsHeart','caverns-heart');
  add('forgefathersSeal','forgefathers-seal');
  for(const [kind,label] of Object.entries({fire:'огонь',acid:'кислота',cold:'холод',electricity:'электричество'})){
    add(kind+'Absorbing','energy-absorbing',' · '+label);
    add('greater'+kind.charAt(0).toUpperCase()+kind.slice(1)+'Absorbing','energy-absorbing-greater',' · '+label);
  }
}

/** Руны, делящие одну запись библиотеки (4 стихии сопротивления): название берём из словаря PF2e. */
const SHARED_DOC_KEYS = new Set([
  'acidResistant',
  'coldResistant',
  'electricityResistant',
  'fireResistant',
  'greaterAcidResistant',
  'greaterColdResistant',
  'greaterElectricityResistant',
  'greaterFireResistant',
]);

const MATERIAL_DOC_SLUGS: Record<string, string> = {
  abysium: 'abysium-chunk',
  adamantine: 'adamantine-chunk',
  'cold-iron': 'cold-iron-chunk',
  dawnsilver: 'dawnsilver-chunk',
  djezet: 'djezet-dose',
  duskwood: 'duskwood-branch',
  inubrix: 'inubrix-chunk',
  'keep-stone': 'keep-stone-chunk',
  noqual: 'noqual-chunk',
  orichalcum: 'orichalcum-chunk',
  peachwood: 'peachwood-branch',
  siccatite: 'siccatite-chunk',
  silver: 'silver-chunk',
  'sisterstone-dusk': 'sisterstone-chunk',
  'sisterstone-scarlet': 'sisterstone-chunk',
  'sovereign-steel': 'sovereign-steel-chunk',
  throneglass: 'throneglass-shard',
};

const WEAPON_POTENCY_SLUGS: Record<number, string> = {
  1: 'weapon-potency-1',
  2: 'weapon-potency-2',
  3: 'weapon-potency-3',
  4: 'mythic-weapon-potency',
};
const STRIKING_SLUGS: Record<number, string> = {
  1: 'striking',
  2: 'striking-greater',
  3: 'striking-major',
  4: 'mythic-striking',
};
const ARMOR_POTENCY_SLUGS: Record<number, string> = {
  1: 'armor-potency-1',
  2: 'armor-potency-2',
  3: 'armor-potency-3',
  4: 'mythic-armor-potency',
};
const RESILIENT_SLUGS: Record<number, string> = {
  1: 'resilient',
  2: 'resilient-greater',
  3: 'resilient-major',
  4: 'mythic-resilient',
};
const REINFORCING_SLUGS: Record<number, string> = {
  1: 'reinforcing-rune-minor',
  2: 'reinforcing-rune-lesser',
  3: 'reinforcing-rune-moderate',
  4: 'reinforcing-rune-greater',
  5: 'reinforcing-rune-major',
  6: 'reinforcing-rune-supreme',
};

const loc = (key: unknown): string => (typeof key === 'string' && key ? String(G.game?.i18n?.localize?.(key) ?? key) : '');
const fail = (message: string): never => {
  throw new Error(message);
};

function gpText(gp: number): string {
  const copper = Math.max(0, Math.round(gp * 100));
  const parts = [
    [Math.floor(copper / 100), 'зм'],
    [Math.floor((copper % 100) / 10), 'см'],
    [copper % 10, 'мм'],
  ] as const;
  return parts.filter(([n]) => n > 0).map(([n, u]) => `${n} ${u}`).join(' ') || '0 зм';
}

function camelToKebab(text: string): string {
  return text.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

/** Базовое семейство свойственной руны: greaterFlaming и flaming — одно семейство (заменяют друг друга). */
export function runeFamily(key: string): string {
  const match = /^(greater|major|true|lesser|moderate|minor)([A-Z].*)$/.exec(key);
  return match ? `${match[2]![0]!.toLowerCase()}${match[2]!.slice(1)}` : key;
}

/** Возможные slug записи библиотеки для свойственной руны. */
function propertyDocCandidates(key: string): string[] {
  const override = PROPERTY_DOC_OVERRIDES[key];
  if (override) return [override];
  const kebab = camelToKebab(key);
  const match = /^(greater|major|true|lesser|moderate|minor)-(.*)$/.exec(kebab);
  return match ? [`${match[2]}-${match[1]}`, kebab] : [kebab];
}

/** Можно ли настраивать руны/материалы на этом предмете. */
export function isCustomizableItem(item: Any): boolean {
  if (!item || !['weapon', 'armor', 'shield'].includes(item.type)) return false;
  if (item.system?.grade) return false; // SF2e tech gear
  if (item.type === 'weapon') {
    if (item.group === 'bomb' || item.system?.group === 'bomb') return false;
    const traits: string[] = item._source?.system?.traits?.value ?? item.system?.traits?.value ?? [];
    if (traits.includes('alchemical') || traits.includes('bomb') || traits.includes('consumable')) return false;
  }
  return true;
}

function shieldKindOf(item: Any): 'buckler' | 'towerShield' | 'shield' {
  if (item.isBuckler || item.baseType === 'buckler' || item.slug === 'buckler') return 'buckler';
  if (item.isTowerShield || item.baseType === 'tower-shield' || item.slug === 'tower-shield') return 'towerShield';
  return 'shield';
}

function materialTableFor(item: Any): Record<string, Record<MaterialGrade, Any>> {
  const data = G.__PF2E_EXTRA__?.MATERIAL_DATA;
  if (!data) return {};
  if (item.type === 'weapon') return data.weapon ?? {};
  if (item.type === 'armor') return data.armor ?? {};
  if (item.type === 'shield') return data.shield?.[shieldKindOf(item)] ?? {};
  return {};
}

function priceBulkOf(item: Any): number {
  if (item.type === 'shield') return 0;
  const raw = Number(item.system?.bulk?.heldOrStowed ?? item._source?.system?.bulk?.value ?? 0) || 0;
  return Math.max(Math.floor(raw), 1);
}

function baseNameOf(item: Any): string | null {
  if (item.isSpecific) return null;
  const baseType = item.baseType ?? item.system?.baseItem ?? null;
  if (!baseType) return null;
  const dict =
    item.type === 'armor'
      ? G.CONFIG?.PF2E?.baseArmorTypes
      : item.type === 'shield'
        ? G.CONFIG?.PF2E?.baseShieldTypes
        : { ...(G.CONFIG?.PF2E?.baseWeaponTypes ?? {}), ...(G.CONFIG?.PF2E?.baseShieldTypes ?? {}) };
  if (!dict || !(baseType in dict)) return null;
  return loc(dict[baseType]) || null;
}

function isArmorMetalBase(item: Any): boolean {
  const group = String(item.group ?? item.system?.group ?? '');
  const slug = String(item.baseType ?? item.slug ?? '');
  if (NONMETAL_PLATE_SLUGS.has(slug)) return false;
  return group === 'plate' || group === 'chain' || group === 'composite';
}

function isArmorMetalEffective(item: Any, materialType: string | null): boolean {
  if (materialType) return METAL_MATERIALS.has(materialType);
  return isArmorMetalBase(item);
}

function weaponFacts(item: Any) {
  const traits: string[] = [...(item._source?.system?.traits?.value ?? item.system?.traits?.value ?? [])];
  const baseDamageType = String(item._source?.system?.damage?.damageType ?? item.system?.damage?.damageType ?? '');
  const damageTypes = new Set<string>(baseDamageType ? [baseDamageType] : []);
  for (const trait of traits) {
    if (trait === 'versatile-b') damageTypes.add('bludgeoning');
    else if (trait === 'versatile-p') damageTypes.add('piercing');
    else if (trait === 'versatile-s') damageTypes.add('slashing');
    else if (trait === 'modular') {
      damageTypes.add('bludgeoning');
      damageTypes.add('piercing');
      damageTypes.add('slashing');
    }
  }
  const isThrown = Boolean(item.isThrown || item.isThrowable || traits.some((t) => t === 'thrown' || /^thrown-\d+$/.test(t)));
  const isMelee = Boolean(item.isMelee ?? (item.system?.range === null || item.system?.range === undefined));
  const baseItem = String(item.baseType ?? item.system?.baseItem ?? '');
  const slug = String(item.slug ?? '');
  return {
    baseDice: Math.max(1, Number(item._source?.system?.damage?.dice ?? 1) || 1),
    die: String(item._source?.system?.damage?.die ?? item.system?.damage?.die ?? 'd4'),
    damageType: baseDamageType,
    isMelee,
    isThrown,
    damageTypes: [...damageTypes],
    isClanDagger: baseItem === 'clan-dagger' || slug === 'clan-dagger',
    isMonk: traits.includes('monk'),
    traits,
  };
}

/** Проверка совместимости руны (usage из библиотеки + конфликты святой/нечестивой) с этим предметом. */
export function checkRuneUsage(
  item: Any,
  runeKey: string,
  usage: string | null,
  selectedProperty: string[],
  materialType: string | null,
): string | null {
  const others = new Set(selectedProperty.filter((r) => r !== runeKey));

  // Явные конфликты рун (в базе PF2e у holy и unholy перепутаны usage-строки — проверяем явно).
  if (runeKey === 'holy') {
    const traits: string[] = item._source?.system?.traits?.value ?? [];
    if (others.has('unholy') || traits.includes('unholy')) return 'Нельзя сочетать с руной или признаком «нечестивое»';
    return null;
  }
  if (runeKey === 'unholy') {
    const traits: string[] = item._source?.system?.traits?.value ?? [];
    if (others.has('holy') || traits.includes('holy')) return 'Нельзя сочетать с руной или признаком «святое»';
    return null;
  }
  if (runeKey === 'anarchic' && others.has('axiomatic')) return 'Нельзя сочетать с аксиоматической руной';
  if (runeKey === 'axiomatic' && others.has('anarchic')) return 'Нельзя сочетать с анархической руной';

  if (!usage) return null;

  if (item.type === 'weapon') {
    const w = weaponFacts(item);
    switch (usage) {
      case 'etched-onto-a-weapon':
        return null;
      case 'etched-onto-melee-weapon':
        return w.isMelee ? null : 'Только на оружии ближнего боя';
      case 'etched-onto-thrown-weapon':
        return w.isThrown ? null : 'Только на метательном оружии';
      case 'etched-onto-bludgeoning-weapon':
        return w.damageTypes.includes('bludgeoning') ? null : 'Только на дробящем оружии';
      case 'etched-onto-piercing-or-slashing-weapon':
        return w.damageTypes.includes('piercing') || w.damageTypes.includes('slashing') ? null : 'Только на колющем или рубящем оружии';
      case 'etched-onto-piercing-or-slashing-melee-weapon':
        if (!w.isMelee) return 'Только на оружии ближнего боя (колющем или рубящем)';
        return w.damageTypes.includes('piercing') || w.damageTypes.includes('slashing') ? null : 'Только на колющем или рубящем оружии ближнего боя';
      case 'etched-onto-slashing-melee-weapon':
        if (!w.isMelee) return 'Только на рубящем оружии ближнего боя';
        return w.damageTypes.includes('slashing') ? null : 'Только на рубящем оружии ближнего боя';
      case 'etched-onto-clan-dagger':
        return w.isClanDagger ? null : 'Только на клановом кинжале';
      case 'etched-onto-melee-weapon-monk':
        return w.isMelee && w.isMonk ? null : 'Только на оружии ближнего боя с признаком «монах»';
      default:
        return null;
    }
  }

  if (item.type === 'armor') {
    const category = String(item.category ?? item.system?.category ?? '');
    const metal = isArmorMetalEffective(item, materialType);
    switch (usage) {
      case 'etched-onto-armor':
        return null;
      case 'etched-onto-light-armor':
        return category === 'light' ? null : 'Только на лёгком доспехе';
      case 'etched-onto-heavy-armor':
        return category === 'heavy' ? null : 'Только на тяжёлом доспехе';
      case 'etched-onto-med-heavy-armor':
        return category === 'medium' || category === 'heavy' ? null : 'Только на среднем или тяжёлом доспехе';
      case 'etched-onto-metal-armor':
        return metal ? null : 'Только на металлическом доспехе';
      case 'etched-onto-medium-heavy-metal-armor':
        return (category === 'medium' || category === 'heavy') && metal ? null : 'Только на среднем или тяжёлом металлическом доспехе';
      case 'etched-onto-lm-nonmetal-armor':
        return (category === 'light' || category === 'medium') && !metal ? null : 'Только на лёгком или среднем неметаллическом доспехе';
      default:
        return null;
    }
  }

  return null;
}

function usageLabelOf(usage: string | null): string | null {
  if (!usage) return null;
  const key = G.CONFIG?.PF2E?.usages?.[usage];
  return key ? loc(key) : null;
}

/** Получить данные каталога для всех нужных рун за один лёгкий SQL-запрос. */
function loadRuneCatalogEntries(kind: CustomizeItemKind, catalog: BuilderCatalog | null, search?: string): Map<string, CatalogEntry> {
  if (!catalog) return new Map();
  const slugs = new Set<string>();
  const RUNE_DATA = G.__PF2E_EXTRA__?.RUNE_DATA;
  if (kind === 'weapon') {
    for (const s of Object.values(WEAPON_POTENCY_SLUGS)) slugs.add(s);
    for (const s of Object.values(STRIKING_SLUGS)) slugs.add(s);
    for (const key of Object.keys(RUNE_DATA?.weapon?.property ?? {})) {
      for (const cand of propertyDocCandidates(key)) slugs.add(cand);
    }
  } else if (kind === 'armor') {
    for (const s of Object.values(ARMOR_POTENCY_SLUGS)) slugs.add(s);
    for (const s of Object.values(RESILIENT_SLUGS)) slugs.add(s);
    for (const key of Object.keys(RUNE_DATA?.armor?.property ?? {})) {
      for (const cand of propertyDocCandidates(key)) slugs.add(cand);
    }
  } else {
    for (const s of Object.values(REINFORCING_SLUGS)) slugs.add(s);
  }
  const rows = catalog.list({ kind: 'equipment', slugs: [...slugs], search: search?.trim() || undefined });
  const bySlug = new Map<string, CatalogEntry>();
  for (const row of rows) if (row.slug) bySlug.set(row.slug, row);
  return bySlug;
}

function lookupPropertyEntry(key: string, bySlug: Map<string, CatalogEntry>): CatalogEntry | undefined {
  for (const cand of propertyDocCandidates(key)) {
    const found = bySlug.get(cand);
    if (found) return found;
  }
  return undefined;
}

function gradeRank(grade: MaterialGrade | null | undefined): number {
  if (grade === 'low') return 1;
  if (grade === 'standard') return 2;
  if (grade === 'high') return 3;
  return 0;
}

function collectRuneDataEntries(
  kind: CustomizeItemKind,
  RUNE_DATA: Any,
  st: { potency?: number; striking?: number; resilient?: number; reinforcing?: number; property?: string[] },
): Any[] {
  const list: Any[] = [];
  const potency = Number(st.potency ?? 0) || 0;
  const striking = Number(st.striking ?? 0) || 0;
  const resilient = Number(st.resilient ?? 0) || 0;
  const reinforcing = Number(st.reinforcing ?? 0) || 0;
  const property = Array.isArray(st.property) ? st.property : [];
  if (kind === 'weapon') {
    if (potency > 0 && RUNE_DATA?.weapon?.potency?.[potency]) list.push(RUNE_DATA.weapon.potency[potency]);
    if (striking > 0 && RUNE_DATA?.weapon?.striking?.[striking]) list.push(RUNE_DATA.weapon.striking[striking]);
    for (const p of property) if (RUNE_DATA?.weapon?.property?.[p]) list.push(RUNE_DATA.weapon.property[p]);
  } else if (kind === 'armor') {
    if (potency > 0 && RUNE_DATA?.armor?.potency?.[potency]) list.push(RUNE_DATA.armor.potency[potency]);
    if (resilient > 0 && RUNE_DATA?.armor?.resilient?.[resilient]) list.push(RUNE_DATA.armor.resilient[resilient]);
    for (const p of property) if (RUNE_DATA?.armor?.property?.[p]) list.push(RUNE_DATA.armor.property[p]);
  } else if (kind === 'shield') {
    if (reinforcing > 0 && RUNE_DATA?.shield?.reinforcing?.[reinforcing]) list.push(RUNE_DATA.shield.reinforcing[reinforcing]);
  }
  return list;
}

/** Расчёт цены и уровня вещи с заданными рунами и материалом (по формуле physical/helpers.ts PF2e). */
function computeCustomizedValuation(
  item: Any,
  state: { potency: number; striking: number; resilient: number; reinforcing: number; property: string[]; materialType: string | null; materialGrade: MaterialGrade | null },
): { level: number; priceCopper: number; runesGp: number } {
  const RUNE_DATA = G.__PF2E_EXTRA__?.RUNE_DATA;
  const matTable = materialTableFor(item);
  const matData = state.materialType && state.materialGrade ? (matTable[state.materialType]?.[state.materialGrade] ?? null) : null;
  const priceBulk = priceBulkOf(item);
  const matPriceGp = matData ? matData.price + (priceBulk * matData.price) / 10 : 0;

  const runeList = collectRuneDataEntries(item.type as CustomizeItemKind, RUNE_DATA, state);
  const runesGp = runeList.reduce((sum, r) => sum + (Number(r.price) || 0), 0);
  const basePriceObj = item._source?.system?.price?.value ?? {};
  const basePriceCopper =
    (Number(basePriceObj.pp ?? 0) || 0) * 1000 +
    (Number(basePriceObj.gp ?? 0) || 0) * 100 +
    (Number(basePriceObj.sp ?? 0) || 0) * 10 +
    (Number(basePriceObj.cp ?? 0) || 0);
  const baseLevel = Number(item._source?.system?.level?.value ?? 0) || 0;
  const level = Math.max(baseLevel, matData?.level ?? 0, ...runeList.map((r) => Number(r.level) || 0));

  if (item.isSpecific) {
    const specRunes = item._source?.system?.specific?.runes ?? {};
    const specEntries = collectRuneDataEntries(item.type as CustomizeItemKind, RUNE_DATA, specRunes);
    const specRunesGp = specEntries.reduce((sum, r) => sum + (Number(r.price) || 0), 0);
    const extraRunesCopper = Math.max(0, Math.round((runesGp - specRunesGp) * 100));
    return { level, priceCopper: basePriceCopper + extraRunesCopper, runesGp };
  }

  const reinforcingGp = item.type === 'shield' ? runesGp : 0;
  const nonReinforcingRunesGp = item.type === 'shield' ? 0 : runesGp;
  const combinedGp = nonReinforcingRunesGp + matPriceGp;
  const baseOrCombined = combinedGp > 0 ? Math.max(Math.round(combinedGp * 100), basePriceCopper) : basePriceCopper;
  let totalCopper = baseOrCombined + Math.round(reinforcingGp * 100);
  if (item.isShoddy) totalCopper = Math.floor(totalCopper * 0.5);

  return { level, priceCopper: totalCopper, runesGp };
}

function currentStateOf(item: Any) {
  const runes = item._source?.system?.runes ?? item.system?.runes ?? {};
  const mat = item._source?.system?.material ?? item.system?.material ?? {};
  return {
    potency: Number(runes.potency ?? 0) || 0,
    striking: Number(runes.striking ?? 0) || 0,
    resilient: Number(runes.resilient ?? 0) || 0,
    reinforcing: Number(runes.reinforcing ?? 0) || 0,
    property: Array.isArray(runes.property) ? runes.property.filter((r: unknown): r is string => typeof r === 'string' && Boolean(r)) : [],
    materialType: typeof mat.type === 'string' && mat.type ? mat.type : null,
    materialGrade: (['low', 'standard', 'high'].includes(mat.grade) ? mat.grade : null) as MaterialGrade | null,
  };
}

/**
 * Сумма к списанию из монет при настройке предмета: стоимость добавленных рун и материала без вычитания
 * цены самого обычного предмета; при улучшении фундаментальной руны, свойственной руны того же семейства
 * или сорта того же материала списывается доплата (разница между новой и прежней).
 */
function computeCustomizeDeltaCopper(
  item: Any,
  cur: ReturnType<typeof currentStateOf>,
  next: ReturnType<typeof currentStateOf>,
  RUNE_DATA: Any,
  matTable: Record<string, Any>,
): number {
  const kind = item.type as CustomizeItemKind;
  const qty = Math.max(1, Number(item.system?.quantity ?? item.quantity ?? 1) || 1);
  let totalDeltaGp = 0;

  const fundamentalDelta = (dict: Record<number, Any> | undefined, curVal: number, nextVal: number): number => {
    const nextGp = nextVal > 0 ? Number(dict?.[nextVal]?.price ?? 0) || 0 : 0;
    const curGp = curVal > 0 ? Number(dict?.[curVal]?.price ?? 0) || 0 : 0;
    return nextVal > 0 && nextVal !== curVal ? Math.max(0, nextGp - curGp) : 0;
  };

  if (kind === 'weapon') {
    totalDeltaGp += fundamentalDelta(RUNE_DATA?.weapon?.potency, cur.potency, next.potency);
    totalDeltaGp += fundamentalDelta(RUNE_DATA?.weapon?.striking, cur.striking, next.striking);
  } else if (kind === 'armor') {
    totalDeltaGp += fundamentalDelta(RUNE_DATA?.armor?.potency, cur.potency, next.potency);
    totalDeltaGp += fundamentalDelta(RUNE_DATA?.armor?.resilient, cur.resilient, next.resilient);
  } else if (kind === 'shield') {
    totalDeltaGp += fundamentalDelta(RUNE_DATA?.shield?.reinforcing, cur.reinforcing, next.reinforcing);
  }

  if (kind !== 'shield') {
    const propDict = kind === 'weapon' ? (RUNE_DATA?.weapon?.property ?? {}) : (RUNE_DATA?.armor?.property ?? {});
    const oldByFamily = new Map<string, number>();
    for (const key of cur.property) {
      oldByFamily.set(runeFamily(key), Number(propDict[key]?.price ?? 0) || 0);
    }
    for (const key of next.property) {
      if (cur.property.includes(key)) continue;
      const nextPrice = Number(propDict[key]?.price ?? 0) || 0;
      const oldFamPrice = oldByFamily.get(runeFamily(key));
      totalDeltaGp += oldFamPrice !== undefined ? Math.max(0, nextPrice - oldFamPrice) : nextPrice;
    }
  }

  const priceBulk = priceBulkOf(item);
  const matGp = (type: string | null, grade: MaterialGrade | null): number => {
    const data = type && grade ? (matTable[type]?.[grade] ?? null) : null;
    return data ? data.price + (priceBulk * data.price) / 10 : 0;
  };
  if (next.materialType && (next.materialType !== cur.materialType || next.materialGrade !== cur.materialGrade)) {
    const nextMatGp = matGp(next.materialType, next.materialGrade);
    if (next.materialType === cur.materialType) {
      totalDeltaGp += Math.max(0, nextMatGp - matGp(cur.materialType, cur.materialGrade));
    } else {
      totalDeltaGp += nextMatGp;
    }
  }

  return Math.max(0, Math.round(totalDeltaGp * 100)) * qty;
}

/**
 * Проверка конфигурации предмета по правилам PF2e (GM Core / Player Core).
 * hardErrors — технически невозможные или нарушающие физический предел движка ошибки;
 * violations — нарушения правил книги (в строгом режиме запрещены, без строгого — «проверь сам»).
 */
export function validateCustomize(
  item: Any,
  input: ItemCustomizeInput,
  catalog: BuilderCatalog | null,
  entriesCache?: Map<string, CatalogEntry>,
): {
  hardErrors: string[];
  violations: string[];
  state: ReturnType<typeof currentStateOf>;
  maxSlots: number;
  deltaCopper: number;
} {
  const hardErrors: string[] = [];
  const violations: string[] = [];
  const RUNE_DATA = G.__PF2E_EXTRA__?.RUNE_DATA;
  const cur = currentStateOf(item);
  const kind = item.type as CustomizeItemKind;

  const potency = kind === 'shield' ? 0 : Math.max(0, Math.min(4, Math.trunc(input.potency ?? cur.potency)));
  const striking = kind === 'weapon' ? Math.max(0, Math.min(4, Math.trunc(input.striking ?? cur.striking))) : 0;
  const resilient = kind === 'armor' ? Math.max(0, Math.min(4, Math.trunc(input.resilient ?? cur.resilient))) : 0;
  const reinforcing = kind === 'shield' ? Math.max(0, Math.min(6, Math.trunc(input.reinforcing ?? cur.reinforcing))) : 0;
  const rawProperty = kind === 'shield' ? [] : [...(input.property ?? cur.property)];
  const materialType = input.materialType !== undefined ? (input.materialType || null) : cur.materialType;
  const materialGrade = (input.materialGrade !== undefined ? (input.materialGrade || null) : cur.materialGrade) as MaterialGrade | null;

  // Проверка материала и сорта.
  const matTable = materialTableFor(item);
  let matData: Any = null;
  if (materialType) {
    if (!(materialType in matTable)) {
      hardErrors.push(`Материал «${materialType}» не подходит для этого типа снаряжения`);
    } else if (!materialGrade || !GRADES.includes(materialGrade) || !matTable[materialType]?.[materialGrade]) {
      const valid = GRADES.filter((g) => Boolean(matTable[materialType]?.[g])).map((g) => loc(G.CONFIG?.PF2E?.preciousMaterialGrades?.[g] ?? g));
      hardErrors.push(`Для этого материала нужно выбрать сорт (${valid.join(', ')})`);
    } else {
      matData = matTable[materialType][materialGrade];
    }
  }

  // Проверка свойственных рун: валидность, дубликаты, семейства, лимит ячеек.
  const validPropDict = kind === 'weapon' ? (RUNE_DATA?.weapon?.property ?? {}) : kind === 'armor' ? (RUNE_DATA?.armor?.property ?? {}) : {};
  const seen = new Set<string>();
  const seenFamilies = new Map<string, string>();
  const property: string[] = [];
  for (const key of rawProperty) {
    if (!(key in validPropDict)) {
      hardErrors.push(`Неизвестная свойственная руна: ${key}`);
      continue;
    }
    if (seen.has(key)) {
      hardErrors.push(`Одинаковые руны не складываются: «${loc(validPropDict[key].name)}»`);
      continue;
    }
    const fam = runeFamily(key);
    if (seenFamilies.has(fam)) {
      hardErrors.push(`Нельзя совмещать разные ступени одной руны: «${loc(validPropDict[seenFamilies.get(fam)!].name)}» и «${loc(validPropDict[key].name)}»`);
      continue;
    }
    seen.add(key);
    seenFamilies.set(fam, key);
    property.push(key);
  }

  const maxSlots = kind === 'shield' ? 0 : potency + (materialType === 'orichalcum' ? 1 : 0);
  if (kind !== 'shield' && property.length > maxSlots) {
    hardErrors.push(
      maxSlots === 0
        ? 'Для свойственных рун нужна руна мощи (+1/+2/+3)'
        : `Свойственных рун ${property.length}, а свободных ячеек ${maxSlots} (по руне мощи${materialType === 'orichalcum' ? ' и орихалку' : ''})`,
    );
  }

  // Особый магический предмет (GM Core).
  if (item.isSpecific) {
    const specRunes = item._source?.system?.specific?.runes ?? {};
    const specMat = item._source?.system?.specific?.material ?? {};
    if (kind !== 'shield') {
      const baseProps: string[] = Array.isArray(specRunes.property) ? specRunes.property : [];
      const sameProps = property.length === baseProps.length && property.every((p) => baseProps.includes(p));
      if (!sameProps) violations.push('Особый магический предмет: по правилам свойственные руны не добавляются и не снимаются');
      if (potency < (Number(specRunes.potency ?? 0) || 0)) violations.push(`Особый магический предмет: мощь нельзя опустить ниже +${specRunes.potency}`);
      if (kind === 'weapon' && striking < (Number(specRunes.striking ?? 0) || 0)) violations.push('Особый магический предмет: разящую руну нельзя опустить ниже базовой');
      if (kind === 'armor' && resilient < (Number(specRunes.resilient ?? 0) || 0)) violations.push('Особый магический предмет: руну стойкости нельзя опустить ниже базовой');
    } else if (reinforcing < (Number(specRunes.reinforcing ?? 0) || 0)) {
      violations.push('Особый магический щит: руну упрочнения нельзя опустить ниже базовой');
    }
    if ((specMat.type || null) !== materialType) {
      violations.push('Особый магический предмет: материал закреплён правилами предмета');
    } else if (specMat.type && specMat.grade && gradeRank(materialGrade) < gradeRank(specMat.grade as MaterialGrade)) {
      violations.push('Особый магический предмет: сорт материала нельзя понизить ниже базового');
    }
  }

  // Ограничение уровня рун сортом драгоценного материала (GM Core: low ≤ 8, standard ≤ 15, high — любые).
  if (matData && materialGrade) {
    const maxRuneLevel = MATERIAL_GRADE_MAX_RUNE_LEVEL[materialGrade];
    if (maxRuneLevel !== null) {
      const gradeLabel = loc(G.CONFIG?.PF2E?.preciousMaterialGrades?.[materialGrade] ?? materialGrade).toLowerCase();
      const checkLevel = (runeData: Any) => {
        if (runeData && Number(runeData.level) > maxRuneLevel) {
          violations.push(`Сорт материала «${gradeLabel}» держит руны не выше ${maxRuneLevel} уровня («${loc(runeData.name)}» — ${runeData.level} ур.)`);
        }
      };
      if (kind === 'weapon') {
        if (potency > 0) checkLevel(RUNE_DATA?.weapon?.potency?.[potency]);
        if (striking > 0) checkLevel(RUNE_DATA?.weapon?.striking?.[striking]);
        for (const p of property) checkLevel(RUNE_DATA?.weapon?.property?.[p]);
      } else if (kind === 'armor') {
        if (potency > 0) checkLevel(RUNE_DATA?.armor?.potency?.[potency]);
        if (resilient > 0) checkLevel(RUNE_DATA?.armor?.resilient?.[resilient]);
        for (const p of property) checkLevel(RUNE_DATA?.armor?.property?.[p]);
      } else if (kind === 'shield' && reinforcing > 0) {
        checkLevel(RUNE_DATA?.shield?.reinforcing?.[reinforcing]);
      }
    }
  }

  // Применение (usage) каждой свойственной руны.
  if (property.length > 0) {
    const entries = entriesCache ?? loadRuneCatalogEntries(kind, catalog);
    for (const p of property) {
      const doc = lookupPropertyEntry(p, entries);
      const usage = (doc?.summary as Json | undefined)?.['usage'] as string | null | undefined;
      const reason = checkRuneUsage(item, p, usage ?? null, property, materialType);
      if (reason) violations.push(`«${loc(validPropDict[p]?.name ?? p)}»: ${reason}`);
    }
  }

  const nextState = { potency, striking, resilient, reinforcing, property, materialType, materialGrade };
  const deltaCopper = computeCustomizeDeltaCopper(item, cur, nextState, RUNE_DATA, matTable);

  return { hardErrors, violations, state: nextState, maxSlots, deltaCopper };
}

/** Сведения о предмете для окна «Настроить» в конструкторе. */
export function itemCustomizeInfo(item: Any, catalog: BuilderCatalog | null): ItemCustomizeInfo | null {
  if (!isCustomizableItem(item)) return null;
  const kind = item.type as CustomizeItemKind;
  const state = currentStateOf(item);
  const baseName = baseNameOf(item);
  const storedName = String(item._source?.name ?? item.name ?? '');
  const normName = (text: string): string => text.toLowerCase().replace(/ё/g, 'е');
  const customName = baseName && normName(storedName) === normName(baseName) ? null : storedName;
  const priceBulk = priceBulkOf(item);
  const matTable = materialTableFor(item);
  const rarityOrder: Record<string, number> = { common: 0, uncommon: 1, rare: 2, unique: 3 };

  // Подгрузим UUID записей материалов для кнопки «i», если есть каталог.
  const matSlugs = [...new Set(Object.keys(matTable).map((k) => MATERIAL_DOC_SLUGS[k]).filter((slug): slug is string => Boolean(slug)))];
  const matDocs = new Map<string, string>();
  if (catalog && matSlugs.length) {
    for (const entry of catalog.list({ kind: 'equipment', slugs: matSlugs })) {
      if (entry.slug) matDocs.set(entry.slug, entry.uuid);
    }
  }

  const materials: MaterialOption[] = [];
  for (const [type, gradesObj] of Object.entries(matTable)) {
    if (!type) continue;
    const grades: MaterialGradeOption[] = [];
    let bestRarity = 'common';
    for (const grade of GRADES) {
      const data = gradesObj?.[grade];
      if (!data) continue;
      if ((rarityOrder[data.rarity] ?? 0) > (rarityOrder[bestRarity] ?? 0)) bestRarity = data.rarity;
      const totalPriceGp = Math.round((data.price + (priceBulk * data.price) / 10) * 100) / 100;
      grades.push({
        grade,
        label: loc(G.CONFIG?.PF2E?.preciousMaterialGrades?.[grade] ?? grade),
        level: Number(data.level) || 0,
        price: Number(data.price) || 0,
        totalPriceGp,
        rarity: String(data.rarity ?? 'common'),
        maxRuneLevel: MATERIAL_GRADE_MAX_RUNE_LEVEL[grade],
        hardness: typeof data.hardness === 'number' ? data.hardness : null,
        maxHP: typeof data.maxHP === 'number' ? data.maxHP : null,
      });
    }
    if (!grades.length) continue;
    const label = loc(G.CONFIG?.PF2E?.preciousMaterials?.[type] ?? type);
    const descKey = G.CONFIG?.PF2E?.traitDescriptions?.[type];
    const description = descKey ? loc(descKey) : '';
    const docSlug = MATERIAL_DOC_SLUGS[type];
    materials.push({
      type,
      label,
      rarity: bestRarity,
      description,
      uuid: docSlug ? (matDocs.get(docSlug) ?? null) : null,
      isMetal: METAL_MATERIALS.has(type),
      grades,
    });
  }
  materials.sort((a, b) => (rarityOrder[a.rarity] ?? 0) - (rarityOrder[b.rarity] ?? 0) || a.label.localeCompare(b.label, 'ru'));

  const specRunesRaw = item._source?.system?.specific?.runes;
  const specMatRaw = item._source?.system?.specific?.material;
  const validation = validateCustomize(item, {}, catalog);
  const currentVal = computeCustomizedValuation(item, state);
  const basePriceObj = item._source?.system?.price?.value ?? {};
  const basePriceCopper =
    (Number(basePriceObj.pp ?? 0) || 0) * 1000 +
    (Number(basePriceObj.gp ?? 0) || 0) * 100 +
    (Number(basePriceObj.sp ?? 0) || 0) * 10 +
    (Number(basePriceObj.cp ?? 0) || 0);

  return {
    kind,
    name: String(item.name ?? storedName),
    baseName,
    customName,
    isSpecific: Boolean(item.isSpecific),
    specificRunes: item.isSpecific && specRunesRaw
      ? {
          potency: Number(specRunesRaw.potency ?? 0) || 0,
          striking: Number(specRunesRaw.striking ?? 0) || 0,
          resilient: Number(specRunesRaw.resilient ?? 0) || 0,
          reinforcing: Number(specRunesRaw.reinforcing ?? 0) || 0,
          property: Array.isArray(specRunesRaw.property) ? [...specRunesRaw.property] : [],
        }
      : null,
    specificMaterial: item.isSpecific && specMatRaw
      ? {
          type: typeof specMatRaw.type === 'string' && specMatRaw.type ? specMatRaw.type : null,
          grade: (['low', 'standard', 'high'].includes(specMatRaw.grade) ? specMatRaw.grade : null) as MaterialGrade | null,
        }
      : null,
    ...state,
    maxPropertySlots: kind === 'shield' ? 0 : state.potency + (state.materialType === 'orichalcum' ? 1 : 0),
    level: Number(item.level ?? currentVal.level) || 0,
    baseLevel: Number(item._source?.system?.level?.value ?? 0) || 0,
    priceCopper: currentVal.priceCopper,
    basePriceCopper,
    quantity: Math.max(1, Number(item.system?.quantity ?? item.quantity ?? 1) || 1),
    priceBulk,
    weapon: kind === 'weapon' ? weaponFacts(item) : undefined,
    armor:
      kind === 'armor'
        ? {
            acBonusBase: Number(item._source?.system?.acBonus ?? 0) || 0,
            category: String(item.category ?? item.system?.category ?? ''),
            group: item.group ? String(item.group) : null,
            isMetalBase: isArmorMetalBase(item),
          }
        : undefined,
    shield:
      kind === 'shield'
        ? {
            acBonus: Number(item.system?.acBonus ?? 0) || 0,
            baseHardness: Number(item._source?.system?.hardness ?? 0) || 0,
            baseMaxHP: Number(item._source?.system?.hp?.max ?? 0) || 0,
            hpValue: Number(item.system?.hp?.value ?? 0) || 0,
            shieldKind: shieldKindOf(item),
          }
        : undefined,
    materials,
    violations: [...validation.hardErrors, ...validation.violations],
  };
}

/** Список всех рун для окна «Настроить» (основные + свойственные), с поиском по описанию. */
export function runeOptionsForItem(item: Any, catalog: BuilderCatalog, search?: string): BuildOption[] {
  if (!item || !isCustomizableItem(item)) fail('Эту вещь нельзя настроить рунами');
  const kind = item.type as CustomizeItemKind;
  const RUNE_DATA = G.__PF2E_EXTRA__?.RUNE_DATA;
  if (!RUNE_DATA) fail('Таблицы рун не загружены');

  const cur = currentStateOf(item);
  const querySearch = search?.trim() || undefined;
  const bySlug = loadRuneCatalogEntries(kind, catalog, querySearch);
  const result: BuildOption[] = [];

  const pushFundamental = (runeKind: Exclude<RuneTabKind, 'property'>, value: number, runeData: Any, slug: string, isCurrent: boolean, extra: Json = {}) => {
    const doc = bySlug.get(slug);
    if (querySearch && !doc) return;
    const localizedName = loc(runeData.name);
    const name = doc?.name || localizedName;
    const nameEn = doc?.nameEn || localizedName;
    const traits: string[] = doc?.traits ?? (Array.isArray(runeData.traits) ? [...runeData.traits] : []);
    const traitLabels: string[] = doc?.traitLabels ?? [];
    const price = Number(runeData.price) || 0;
    result.push({
      uuid: doc?.uuid ?? `rune:${kind}:${runeKind}:${value}`,
      name,
      nameEn,
      level: Number(runeData.level) || 0,
      rarity: String(runeData.rarity ?? doc?.rarity ?? 'common'),
      img: doc?.img ?? null,
      remaster: doc ? doc.remaster : true,
      source: doc?.source ?? null,
      traits,
      traitLabels,
      prerequisites: [],
      summary: {
        runeKind,
        runeValue: value,
        shortName: localizedName,
        price,
        priceText: gpText(price),
        ...extra,
      },
      available: true,
      reasons: [],
      current: isCurrent,
    });
  };

  const pushProperty = (key: string, runeData: Any) => {
    // Legacy glamered скрываем, если уже не стоит на доспехе — в ремастере её заменила raiment.
    if (kind === 'armor' && key === 'glamered' && !cur.property.includes('glamered')) return;
    const doc = lookupPropertyEntry(key, bySlug);
    if (querySearch && !doc) return;
    const localizedName = loc(runeData.name);
    const name = SHARED_DOC_KEYS.has(key) ? localizedName : (doc?.name || localizedName);
    const nameEn = SHARED_DOC_KEYS.has(key) ? key : (doc?.nameEn || localizedName);
    const usage = ((doc?.summary as Json | undefined)?.['usage'] as string | null | undefined) ?? null;
    const usageReason = checkRuneUsage(item, key, usage, cur.property, cur.materialType);
    const price = Number(runeData.price) || 0;
    const reasons: string[] = [];
    if (usageReason) reasons.push(usageReason);
    result.push({
      uuid: doc?.uuid ?? `rune:${kind}:property:${key}`,
      name,
      nameEn,
      level: Number(runeData.level) || 0,
      rarity: String(runeData.rarity ?? doc?.rarity ?? 'common'),
      img: doc?.img ?? null,
      remaster: doc ? doc.remaster : false,
      source: doc?.source ?? null,
      traits: doc?.traits ?? (Array.isArray(runeData.traits) ? [...runeData.traits] : []),
      traitLabels: doc?.traitLabels ?? [],
      prerequisites: [],
      summary: {
        runeKind: 'property' as const,
        runeValue: key,
        shortName: localizedName,
        family: runeFamily(key),
        price,
        priceText: gpText(price),
        usage,
        usageLabel: usageLabelOf(usage),
        usageReason,
      },
      available: !usageReason,
      reasons,
      current: cur.property.includes(key),
    });
  };

  if (kind === 'weapon') {
    const maxPot = cur.potency === 4 ? 4 : 3;
    for (let v = 1; v <= maxPot; v++) {
      const rd = RUNE_DATA.weapon.potency[v];
      if (rd) pushFundamental('potency', v, rd, WEAPON_POTENCY_SLUGS[v]!, cur.potency === v);
    }
    const maxStr = cur.striking === 4 ? 4 : 3;
    for (let v = 1; v <= maxStr; v++) {
      const rd = RUNE_DATA.weapon.striking[v];
      if (rd) pushFundamental('striking', v, rd, STRIKING_SLUGS[v]!, cur.striking === v, { dice: v + 1 });
    }
    for (const [key, rd] of Object.entries(RUNE_DATA.weapon.property as Record<string, Any>)) {
      pushProperty(key, rd);
    }
  } else if (kind === 'armor') {
    const maxPot = cur.potency === 4 ? 4 : 3;
    for (let v = 1; v <= maxPot; v++) {
      const rd = RUNE_DATA.armor.potency[v];
      if (rd) pushFundamental('potency', v, rd, ARMOR_POTENCY_SLUGS[v]!, cur.potency === v);
    }
    const maxRes = cur.resilient === 4 ? 4 : 3;
    for (let v = 1; v <= maxRes; v++) {
      const rd = RUNE_DATA.armor.resilient[v];
      if (rd) pushFundamental('resilient', v, rd, RESILIENT_SLUGS[v]!, cur.resilient === v);
    }
    for (const [key, rd] of Object.entries(RUNE_DATA.armor.property as Record<string, Any>)) {
      pushProperty(key, rd);
    }
  } else {
    for (let v = 1; v <= 6; v++) {
      const rd = RUNE_DATA.shield.reinforcing[v];
      if (rd) {
        pushFundamental('reinforcing', v, rd, REINFORCING_SLUGS[v]!, cur.reinforcing === v, {
          hardness: rd.hardness,
          maxHP: rd.maxHP,
        });
      }
    }
  }

  return result;
}

export function runeOptions(actor: Any, itemId: string, catalog: BuilderCatalog, search?: string): BuildOption[] {
  const item = actor.items.get(itemId);
  if (!item || !isCustomizableItem(item)) fail('Эту вещь нельзя настроить рунами');
  return runeOptionsForItem(item, catalog, search);
}

/** Применить настройки рун, материала и названия к предмету персонажа. */
export async function customizeItem(
  actor: Any,
  itemId: string,
  input: ItemCustomizeInput,
  catalog: BuilderCatalog | null,
  strict: boolean,
): Promise<void> {
  const item = actor.items.get(itemId);
  if (!item || !isCustomizableItem(item)) fail('Эту вещь нельзя настроить рунами');
  const kind = item.type as CustomizeItemKind;

  const { hardErrors, violations, state, deltaCopper } = validateCustomize(item, input, catalog);
  if (hardErrors.length) fail(hardErrors[0]!);
  if (strict && violations.length) fail(violations[0]!);

  if (input.spendCoins && deltaCopper > 0) {
    const have = Number(actor.inventory?.coins?.copperValue ?? 0) || 0;
    if (deltaCopper > have) fail(`Не хватает монет: нужно ${gpText(deltaCopper / 100)}, есть ${gpText(have / 100)}`);
    if ((await actor.inventory.removeCoins({ cp: deltaCopper }, { byValue: true })) === false) fail('Монеты не списались');
  }

  const oldShieldMaxHP = kind === 'shield' ? Number(item.system?.hp?.max ?? 0) || 0 : 0;
  const oldShieldHpValue = kind === 'shield' ? Number(item.system?.hp?.value ?? 0) || 0 : 0;

  const update: Record<string, unknown> = {
    'system.material.type': state.materialType,
    'system.material.grade': state.materialType ? state.materialGrade : null,
  };

  if (kind === 'weapon') {
    update['system.runes.potency'] = state.potency;
    update['system.runes.striking'] = state.striking;
    if (!state.property.includes('bane') && item.flags?.lodge?.bane) update['flags.lodge.-=bane'] = null;
    update['system.runes.property'] = state.property;
  } else if (kind === 'armor') {
    update['system.runes.potency'] = state.potency;
    update['system.runes.resilient'] = state.resilient;
    update['system.runes.property'] = state.property;
  } else {
    update['system.runes.reinforcing'] = state.reinforcing;
  }

  // Название: своё или автоматическое (через базовое имя словаря PF2e).
  if (input.customName !== undefined) {
    const trimmed = (input.customName ?? '').trim();
    const baseName = baseNameOf(item);
    if (trimmed) {
      update['name'] = trimmed;
    } else if (baseName) {
      update['name'] = baseName;
    }
  } else {
    // Даже если имя не трогали: для предметов с мелким расхождением «е/ё» в базе
    // нормализуем базовое имя, если оно ещё не переименовано игроком, чтобы заработал generateItemName.
    const baseName = baseNameOf(item);
    const stored = String(item._source?.name ?? '');
    if (baseName && stored.toLowerCase().replace(/ё/g, 'е') === baseName.toLowerCase().replace(/ё/g, 'е') && stored !== baseName) {
      update['name'] = baseName;
    }
  }

  // Сбрасываем кэш опознанного имени, чтобы generateItemName сразу пересобрал название по новым рунам.
  if (item._source?.system?.identification?.identified) {
    update['system.identification.-=identified'] = null;
  }

  // Если надетый доспех (или повязки могучих ударов) получил руны и стал вкладываемым —
  // вкладываем автоматически при наличии свободного места, чтобы бонусы КБ/спасбросков/ударов заработали сразу.
  const gainsInvested =
    (kind === 'armor' && (state.potency > 0 || state.resilient > 0) && item.isEquipped) ||
    (kind === 'weapon' && item.slug === 'handwraps-of-mighty-blows' && item.system?.equipped?.carryType === 'worn' && (state.potency > 0 || state.striking > 0 || state.property.length > 0));
  if (gainsInvested && item.system?.equipped?.invested !== true) {
    const inv = actor.inventory?.invested;
    if (!inv || inv.value < inv.max) update['system.equipped.invested'] = true;
  }

  await item.update(update);

  // Щит: сохраняем полученный урон при росте/снижении максимальных ОЗ (но уничтоженный щит с 0 ОЗ не воскрешается).
  if (kind === 'shield') {
    const refreshed = actor.items.get(itemId);
    const newMaxHP = Number(refreshed?.system?.hp?.max ?? 0) || 0;
    if (refreshed && newMaxHP !== oldShieldMaxHP) {
      const nextHp = oldShieldHpValue <= 0 ? 0 : Math.max(0, Math.min(newMaxHP, oldShieldHpValue + (newMaxHP - oldShieldMaxHP)));
      if (nextHp !== Number(refreshed.system?.hp?.value ?? 0)) {
        await refreshed.update({ 'system.hp.value': nextHp });
      }
    }
  }
}

/** Список нарушений правил рун и материалов по всему снаряжению персонажа (для блока проблем конструктора). */
export function equipmentRuneProblems(actor: Any, catalog: BuilderCatalog | null): string[] {
  const problems: string[] = [];
  for (const item of (actor.inventory?.contents ?? []) as Any[]) {
    if (!isCustomizableItem(item)) continue;
    const { hardErrors, violations } = validateCustomize(item, {}, catalog);
    for (const msg of [...hardErrors, ...violations]) problems.push(`«${item.name}»: ${msg}`);
  }
  return problems;
}

function buildLooseItemDoc(ItemClass: Any, source: Json): Any {
  return new ItemClass(structuredClone(source));
}

export function looseItemCustomizeInfo(ItemClass: Any, source: Json, catalog: BuilderCatalog | null): ItemCustomizeInfo | null {
  const item = buildLooseItemDoc(ItemClass, source);
  return itemCustomizeInfo(item, catalog);
}

export function looseItemRuneOptions(ItemClass: Any, source: Json, catalog: BuilderCatalog, search?: string): BuildOption[] {
  const item = buildLooseItemDoc(ItemClass, source);
  return runeOptionsForItem(item, catalog, search);
}

export function customizeLooseItemSource(
  ItemClass: Any,
  source: Json,
  input: ItemCustomizeInput,
  catalog: BuilderCatalog | null,
  strict: boolean,
): { source: Json; name: string } {
  const item = buildLooseItemDoc(ItemClass, source);
  if (!item || !isCustomizableItem(item)) fail('Эту вещь нельзя настроить рунами');
  const kind = item.type as CustomizeItemKind;

  const { hardErrors, violations, state } = validateCustomize(item, input, catalog);
  if (hardErrors.length) fail(hardErrors[0]!);
  if (strict && violations.length) fail(violations[0]!);

  const oldShieldMaxHP = kind === 'shield' ? Number(item.system?.hp?.max ?? 0) || 0 : 0;
  const oldShieldHpValue = kind === 'shield' ? Number(item.system?.hp?.value ?? 0) || 0 : 0;

  const next = item.toObject();
  const sys = (next.system = (next.system ?? {}) as Record<string, any>);
  sys.material = { ...(sys.material ?? {}), type: state.materialType, grade: state.materialType ? state.materialGrade : null };

  if (kind === 'weapon') {
    sys.runes = { ...(sys.runes ?? {}), potency: state.potency, striking: state.striking, property: state.property };
  } else if (kind === 'armor') {
    sys.runes = { ...(sys.runes ?? {}), potency: state.potency, resilient: state.resilient, property: state.property };
  } else {
    sys.runes = { ...(sys.runes ?? {}), reinforcing: state.reinforcing };
  }

  if (input.customName !== undefined) {
    const trimmed = (input.customName ?? '').trim();
    const baseName = baseNameOf(item);
    if (trimmed) next.name = trimmed;
    else if (baseName) next.name = baseName;
  } else {
    const baseName = baseNameOf(item);
    const stored = String(item._source?.name ?? '');
    if (baseName && stored.toLowerCase().replace(/ё/g, 'е') === baseName.toLowerCase().replace(/ё/g, 'е') && stored !== baseName) {
      next.name = baseName;
    }
  }

  if (sys.identification && typeof sys.identification === 'object') {
    delete sys.identification.identified;
  }

  const refreshed = buildLooseItemDoc(ItemClass, next);
  if (kind === 'shield') {
    const newMaxHP = Number(refreshed.system?.hp?.max ?? 0) || 0;
    if (newMaxHP !== oldShieldMaxHP) {
      const nextHp = oldShieldHpValue <= 0 ? 0 : Math.max(0, Math.min(newMaxHP, oldShieldHpValue + (newMaxHP - oldShieldMaxHP)));
      const out = refreshed.toObject();
      if (out.system?.hp && typeof out.system.hp === 'object') out.system.hp.value = nextHp;
      const finalDoc = buildLooseItemDoc(ItemClass, out);
      return { source: finalDoc.toObject(), name: String(finalDoc.name ?? out.name ?? '') };
    }
  }

  return { source: refreshed.toObject(), name: String(refreshed.name ?? next.name ?? '') };
}
